import { isAdmin } from './permissions.ts';
import {PgPersonalPayloads,type PersonalScope} from './personal-payloads.ts';
import {scopedRecordStore,memoReadPort} from './read-scope.ts';
import {SpaceSourceBody} from '../../contracts/src/spaces.ts';
// Source artifacts (B02): content-addressed bytes plus a `source_artifact@1` record with provenance, author, capture time,
// provenance type, read tier, visibility and the credential scan conclusion. An upload with a credential hit is refused
// whole (B02 R[4]); a read or generated artifact with a hit is kept at read tier retain_only, unless an admin accepted
// exactly these findings of exactly these bytes (a resource configuration, README decision 18), which lifts only bytes
// the Hub read or made, never what a person supplied. Readers get bytes only through source(), which applies the read tier
// (B02 F[5]): retain_only bytes are never handed out, function_bytes_only bytes only to functions. A request freezes the
// reader's permissions; outside a request each read checks the current account. A share names one record (B04 R[3]).
import { RunRecord } from '../../contracts/src/run.ts';
import { runIsSharedWith } from './authorizations.ts';
import { captureRequestPermissions, requestPermissions } from './request-permissions.ts';
import { PackId, RunId, UserId, Versioned } from '../../contracts/src/common.ts';
import { ExternalObjectId } from '../../contracts/src/reference.ts';
import { PROTOCOL_CODES, type ProtocolCode } from '../../contracts/generated/protocol.ts';
import { isProducerKind, isProvenanceType, isReadTier, labelOf } from '../../contracts/generated/vocabulary.ts';
import type { PermissionKind, PermissionRole, ProducerKind, ReadTier } from '../../contracts/generated/vocabulary.ts';
import type {
  ActionBody,
  ArtifactAuthor,
  ArtifactOrigin,
  ArtifactSource,
  ArtifactText,
  Artifacts,
  AuthorizationRecord,
  Authorizations,
  ArtifactMasking,
  CredentialScan,
  DerivedScanAcceptance,
  DerivedCoverage,
  DerivedCoverageInput,
  DerivedScanInput,
  EffectiveScanAcceptance,
  IndexEntry,
  IngestInput,
  ObjectStore,
  Page,
  Principal,
  RecordStore,
  ScanAcceptance,
  SourceArtifact,
  SourceArtifactBody,
  Visibility,
  Transaction,
} from './api.ts';
import { RECORD_SCHEMAS, WHOLE_HUB, artifactShareKey, scanAcceptanceKey } from './constants.ts';
import { normalizeTime } from './db.ts';
import type { Database } from './db.ts';
import { digestOf, isSha256, sha256Hex } from './digest.ts';
import { AccessError, ConflictError, IntegrityError, LimitError, RecordsError } from './errors.ts';
import { RECORD_COPY_ENVELOPE_BYTES, isMediaType } from './objects.ts';
export { RECORD_COPY_ENVELOPE_BYTES };
import { CONTENT_SCANNER, scanContent } from './content-scan.ts';
import { scanAllCredentials } from './scan.ts';
import { CoverageContext } from './coverage.ts';
import { MAX_INDEX_VALUE_BYTES, validateIndex } from './store.ts';
import { textPreview } from './text.ts';


const SHORT = /^[\x21-\x7e]{1,200}$/;
const USER_ID = /^usr_[0-9a-z]{26}$/;
/** Named readers and packs per artifact; with the other entries this stays inside the store's 200 index entries. */
const MAX_AUDIENCE = 64;
/** Namespace of the per-content advisory locks that make a repeated ingest return the first record. */
const INGEST_LOCK_SPACE = 730_157;
const MODEL_READABLE: ReadTier = 'model_readable';
const FUNCTION_BYTES_ONLY: ReadTier = 'function_bytes_only';
const RETAIN_ONLY: ReadTier = 'retain_only';
const MODEL: ProducerKind = 'model';
const FUNCTION: ProducerKind = 'function';
const RESOURCE_CONFIG: PermissionKind = 'resource_config';
/** The scans kept by digest (RecordArtifacts.#scan): offsets and detector names only, so a few hundred cost next to nothing. */
const KEPT_SCANS = 512;

function text(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > max || /\p{Cc}/u.test(value) || !value.isWellFormed()) {
    throw new TypeError(`${field} must be 1 to ${max} characters without control characters`);
  }
  return value;
}

function short(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !SHORT.test(value)) throw new TypeError(`${field} must be printable ASCII, at most 200 characters`);
  return value;
}

/** What the dictionary replaced (B02 R[11]): only on an answer read from a business system, and only when something was replaced. */
function validMasking(masking: ArtifactMasking | undefined, origin: ArtifactOrigin): ArtifactMasking | null {
  if (masking === undefined) return null;
  if (!('read' in origin)) throw new TypeError('masking is recorded on a read of a business system only');
  if (!isSha256(masking.dictionary)) throw new TypeError('masking.dictionary must be the digest of the dictionary in force');
  if (!Array.isArray(masking.rules) || masking.rules.length === 0) throw new TypeError('masking.rules names at least one rule that matched');
  return { dictionary: masking.dictionary, rules: masking.rules.map((row) => {
    if (typeof row?.rule !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(row.rule) || !Number.isSafeInteger(row.count) || row.count < 1) throw new TypeError('masking.rules holds a rule name and how often it matched');
    return { rule: row.rule, count: row.count };
  }) };
}

/** How many inputs the origin of a generated artifact names at most: what was made from more names them through artifacts that list them. */
export const MAX_GENERATED_INPUTS = 200;

function validOrigin(origin: ArtifactOrigin): ArtifactOrigin {
  const members = typeof origin === 'object' && origin !== null ? Object.keys(origin) : [];
  if (members.length !== 1) throw new TypeError('origin must have exactly one of read, upload or generated');
  if ('read' in origin) {
    const read = origin.read;
    if (!ExternalObjectId.safeParse(read?.object).success) throw new TypeError('origin.read.object must be system:type:id[@revision]');
    // The object id is an index value (artifact.object).
    if (Buffer.byteLength(read.object, 'utf8') > MAX_INDEX_VALUE_BYTES) throw new TypeError(`origin.read.object is at most ${MAX_INDEX_VALUE_BYTES} bytes`);
    const action = read.action ?? null;
    if (action !== null && !isSha256(action)) throw new TypeError('origin.read.action must be a record digest');
    return { read: { object: read.object, resource: short(read.resource, 'origin.read.resource'), action } };
  }
  if ('upload' in origin) {
    const upload = origin.upload;
    return { upload: { session: short(upload?.session, 'origin.upload.session'), message: short(upload?.message, 'origin.upload.message') } };
  }
  if ('generated' in origin) {
    const generated = origin.generated;
    if (!Versioned.safeParse(generated?.generator).success) throw new TypeError('origin.generated.generator must be name@major (contracts Versioned)');
    if (!Array.isArray(generated.inputs) || generated.inputs.length > MAX_GENERATED_INPUTS || generated.inputs.some((input) => typeof input !== 'string' || input.length === 0 || input.length > 600)) {
      throw new TypeError('origin.generated.inputs must be references');
    }
    const readBack = generated.read_back ?? null;
    if (readBack !== null && !isSha256(readBack)) throw new TypeError('origin.generated.read_back must be a digest');
    return { generated: { generator: generated.generator, inputs: [...generated.inputs], read_back: readBack } };
  }
  throw new TypeError('origin must have exactly one of read, upload or generated');
}


/** Bytes the Hub read or made: not an upload, and no person as author (B02 F[2]). Everything else a person supplied. */
function fromHub(origin: ArtifactOrigin, author: ArtifactAuthor | undefined): boolean {
  return !('upload' in origin) && author?.user === null;
}

/** A source_artifact record of bytes a person supplied: an upload, or a record with a person as author. */
function personSupplied(artifact: SourceArtifact): boolean {
  return !fromHub(artifact.body.origin, artifact.body.author);
}

/**
 * The member whose own an ordinary upload is: what `upload_file` stores for a run, a `declared` upload of a person, kept outside
 * a personal space and made shareable for administrators (B04 R[3]). An administrator does not read it until a run he may see
 * binds it (B02 R[3], R[7]; decision 206 and the owner's ruling of 2026-11-30). The other uploads keep the audience they were
 * stored with: an operation capture (`client_captured`) feeds the team's knowledge, and the Hub's own uploads (a bed's
 * observation, a copy held for the team) are made for administrators to read.
 */
export function ordinaryUploaderOf(artifact: SourceArtifact): string | null {
  const body = artifact.body;
  if (!('upload' in body.origin) || body.author.user === null || body.personal_scope !== undefined || !body.visibility.shareable) return null;
  return artifact.provenance === 'declared' && body.provenance_type === 'declared' ? body.author.user : null;
}

/** The record a read is pinned to (`options.record`), or null. */
function pinned(record: unknown): string | null {
  if (record === undefined || record === null) return null;
  if (!isSha256(record)) throw new TypeError('record must be the digest of a source_artifact record');
  return record;
}

function validAuthor(author: ArtifactAuthor): ArtifactAuthor {
  const user = author?.user ?? null;
  if (user !== null && !UserId.safeParse(user).success) throw new TypeError('author.user must be a user id');
  return { user, declared: text(author?.declared, 'author.declared', 200) };
}

function validVisibility(visibility: Visibility, origin: ArtifactOrigin): Visibility {
  const readers = visibility?.readers;
  const packs = visibility?.packs;
  if (!Array.isArray(readers) || readers.length > MAX_AUDIENCE || readers.some((reader) => !UserId.safeParse(reader).success)) {
    throw new TypeError(`visibility.readers must be at most ${MAX_AUDIENCE} user ids`);
  }
  if (!Array.isArray(packs) || packs.length > MAX_AUDIENCE || packs.some((pack) => !PackId.safeParse(pack).success)) {
    throw new TypeError(`visibility.packs must be at most ${MAX_AUDIENCE} pack ids`);
  }
  if (typeof visibility.admins !== 'boolean' || typeof visibility.shareable !== 'boolean') throw new TypeError('visibility.admins and visibility.shareable are booleans');
  // B04 R[3]: what a connector read can never be shared; and nothing admins may not read can be shared by them.
  if (visibility.shareable && 'read' in origin) throw new TypeError('artifacts read through a connector are never shareable');
  if (visibility.shareable && !visibility.admins) throw new TypeError('only artifacts admins may read can be shareable');
  return { readers: [...new Set(readers)].sort(), admins: visibility.admins, packs: [...new Set(packs)].sort(), shareable: visibility.shareable };
}

function scannerVersion(scan: CredentialScan): number {
  const match = /@([0-9]+)$/.exec(scan.scanner);
  return match === null ? 0 : Number(match[1]);
}

/**
 * Credential hits belong to the bytes: the scans of the newest scanner version among their records decide (B02 R[4]).
 * Callers hand in only records scanned with the detectors (decision 161): the content scan finds nothing by design.
 */
function newestHits(records: readonly SourceArtifact[]): SourceArtifact[] {
  let newest = -1;
  for (const record of records) newest = Math.max(newest, scannerVersion(record.body.scan));
  return records.filter((record) => scannerVersion(record.body.scan) === newest && record.body.scan.findings.length > 0);
}

interface Viewer {
  id: string;
  role: PermissionRole;
}

interface Choice {
  artifact: SourceArtifact;
  tier: ReadTier;
  /** The tier is retain_only because of a credential hit no acceptance in force lifts for this record. */
  credential: boolean;
  acceptance?: EffectiveScanAcceptance;
}

export interface ArtifactsOptions {
  maxBytes: number;
  /** The limit of IngestInput.recordCopy bytes: the record limit and the envelope; without it they have the upload limit. */
  maxRecordCopyBytes?: number;
  now: () => Date;
  onCredentialScan?: (byteLength: number) => void;
}

export class RecordArtifacts implements Artifacts {
  readonly #db: Database;
  readonly #personal:PgPersonalPayloads;
  readonly #rawStore: RecordStore;
  get #store():RecordStore{return scopedRecordStore(this.#rawStore);}
  readonly #readView={
    viewer:(id:string):Promise<Viewer|null>=>this.#viewer({id,name:id,role:'user'}),
    source:(by:Principal,sha:string,options:{consumer?:ProducerKind;record?:string}):Promise<Choice|null>=>this.#source(by,sha,options),
    readable:(by:Principal,sha:string):Promise<SourceArtifact|null>=>this.#readable(by,sha),
  };
  get #reads(){return memoReadPort(this.#readView,['viewer','source','readable']);}
  #readViewer(by:Principal):Promise<Viewer|null>{return typeof by?.id==='string'&&USER_ID.test(by.id)?this.#reads.viewer(by.id):Promise.resolve(null);}
  readonly #objects: ObjectStore;
  readonly #authorizations: Authorizations;
  readonly #options: ArtifactsOptions;
  readonly #scans = new Map<string, CredentialScan>();
  readonly #coverage = new WeakMap<DerivedCoverage,{origin:string;author:string}>();

  constructor(db: Database, store: RecordStore, objects: ObjectStore, authorizations: Authorizations, options: ArtifactsOptions) {
    this.#db = db;
    this.#personal=new PgPersonalPayloads(db,(key,tx)=>store.lock(key,tx));
    this.#rawStore = store;
    this.#objects = objects;
    this.#authorizations = authorizations;
    this.#options = options;
  }

  /**
   * The upload limit; for the copy of a record (which only the Hub generates) the record limit with its envelope; for an answer
   * of a business system (origin `read`) the limit of its route, which the connector read it under.
   */
  #limitOf(input:IngestInput):number{
    if(input.recordCopy&&'generated'in input.origin)return Math.max(this.#options.maxBytes,this.#options.maxRecordCopyBytes??0);
    if(input.answerLimit!==undefined&&'read'in input.origin)return Math.max(this.#options.maxBytes,input.answerLimit);
    return this.#options.maxBytes;
  }

  capturePermissionSnapshot(principal: Principal, tx?: Transaction) { return captureRequestPermissions(this.#db,principal,this.#options.now(),tx); }

  ingest(input: IngestInput,tx?:Transaction): Promise<SourceArtifact> {
    return this.#owned(input,false,tx).then(snapshot=>snapshot.personalOwner?this.#personalIngest(snapshot,true,tx):this.#ingest(snapshot,true,tx));
  }

  async #owned(input:IngestInput,consume:boolean,tx?:Transaction):Promise<IngestInput>{
    if(!(input.bytes instanceof Uint8Array))throw new TypeError('bytes must be a Uint8Array');
    if(!isMediaType(input.mediaType))throw new TypeError(`invalid media type ${JSON.stringify(input.mediaType)}`);
    const origin=validOrigin(input.origin),author=validAuthor(input.author),visibility=validVisibility(input.visibility,origin);
    const limit=this.#limitOf(input);
    if(input.bytes.length>limit)throw new LimitError(`文件 ${input.bytes.length} 字节，超过上限 ${limit} 字节；不会截断保存`,{detail:{size:input.bytes.length,limit}});
    let bytes:Uint8Array;if(consume&&input.bytes.buffer instanceof ArrayBuffer&&input.bytes.byteOffset===0&&input.bytes.byteLength===input.bytes.buffer.byteLength){try{bytes=structuredClone(input.bytes,{transfer:[input.bytes.buffer]});}catch(error){if((error as Error).name!=='DataCloneError')throw error;bytes=Uint8Array.from(input.bytes);}}else bytes=Uint8Array.from(input.bytes);
    const snapshot={...input,bytes,origin,author,visibility,...(input.capturedAt!==undefined?{capturedAt:normalizeTime(input.capturedAt,'capturedAt')}:{})};
    if(input.personalOwner)return snapshot;
    const owner='upload'in origin&&!visibility.admins?author.user:'read'in origin&&!visibility.admins&&visibility.readers.length===1?visibility.readers[0]:null;
    // External asserted identities without a local account are not silently made into Hub members.
    const account=owner?(await this.#db.query('SELECT id FROM users WHERE id=$1',[owner],tx)).rows[0]:null;
    return account?{...snapshot,personalOwner:owner!,accountOwned:true}:snapshot;
  }
  async #personalIngest(input:IngestInput,consume:boolean,outer?:Transaction):Promise<SourceArtifact>{
    const snapshot={...input,bytes:consume?input.bytes:Uint8Array.from(input.bytes)};
    try{return await this.#store.withTransaction(async tx=>{
      if(!input.accountOwned)await this.#store.lock('knowledge-space:'+input.personalOwner,tx);
      return this.#ingest(snapshot,true,tx,await (input.accountOwned?this.#personal.account(input.personalOwner!,tx):this.#personal.scope(input.personalOwner!,tx)));
    },outer);}catch(error){
      throw error;
    }
  }

  ingestTransferred(input: IngestInput): Promise<SourceArtifact> { return this.#owned(input,true).then(snapshot=>snapshot.personalOwner?this.#personalIngest(snapshot,true):this.#ingest(snapshot,true)); }

  async #ingest(input: IngestInput, consume: boolean,outer?:Transaction,personalScope?:PersonalScope): Promise<SourceArtifact> {
    if (!(input.bytes instanceof Uint8Array)) throw new TypeError('bytes must be a Uint8Array');
    if (!isMediaType(input.mediaType)) throw new TypeError(`invalid media type ${JSON.stringify(input.mediaType)}`);
    const origin = validOrigin(input.origin);
    if(outer&&!('upload' in origin)&&!(personalScope&&'read'in origin))throw new TypeError('transactional ingestion requires an upload');
    const author = validAuthor(input.author);
    if (!isProvenanceType(input.provenanceType)) throw new TypeError('unknown provenance type');
    const requestedTier = input.readTier ?? MODEL_READABLE;
    if (!isReadTier(requestedTier)) throw new TypeError('unknown read tier');
    const masking = validMasking(input.masking, origin);
    const visibility = validVisibility(input.visibility, origin);
    const name = text(input.name, 'name', 300);
    const run = input.run ?? null;
    if (run !== null && !RunId.safeParse(run).success) throw new TypeError('run must be a run id');
    const capturedAt = normalizeTime(input.capturedAt ?? this.#options.now(), 'capturedAt');
    const size = input.bytes.byteLength;
    const limit = this.#limitOf(input);
    if (size > limit) {
      throw new LimitError(`文件 ${size} 字节，超过上限 ${limit} 字节；不会截断保存`, { detail: { size, limit } });
    }
    // Admission facts must describe the exact immutable snapshot written after asynchronous source checks.
    let bytes: Uint8Array;
    if (consume && input.bytes.buffer instanceof ArrayBuffer && input.bytes.byteOffset === 0 && input.bytes.byteLength === input.bytes.buffer.byteLength) {
      try { bytes = structuredClone(input.bytes, { transfer: [input.bytes.buffer] }); }
      catch (error) { if ((error as Error).name !== 'DataCloneError') throw error; bytes = Uint8Array.from(input.bytes); }
    } else bytes = Uint8Array.from(input.bytes);
    const sha256 = sha256Hex(bytes);
    let coverage = input.derivedCoverage;
    let prepared = coverage === undefined ? undefined : this.#coverage.get(coverage);
    if (coverage !== undefined && (!prepared || prepared.origin !== digestOf(origin) || prepared.author !== digestOf(author))) throw new TypeError('derivedCoverage must be prepared by these records for this origin and author');
    // Decisions 154 and 161 (issue 194): content is not scanned for credentials, so nothing new is held, refused or covered
    // for looking like one; the scan written into the record says so under its own scanner version. Records stored under
    // credential-scan@3 keep what they stored, and an acceptance recorded for one of them before is still honoured at read.
    const scan = this.#scan(bytes, sha256);
    const readTier = requestedTier;
    const body: SourceArtifactBody = {
      sha256,
      size,
      media_type: input.mediaType,
      name,
      origin,
      author,
      captured_at: capturedAt,
      ...(personalScope&&!input.accountOwned?{personal_scope:personalScope}:{}),
      // An upload says whether its client declared the capture time. Any other artifact has no client capture to declare
      // and keeps exactly the record it had before the field existed, so its identity and every view built on it do not move.
      ...('upload' in origin ? { captured_at_declared: input.capturedAt !== undefined } : {}),
      provenance_type: input.provenanceType,
      read_tier: readTier,
      requested_read_tier:requestedTier,
      visibility,
      scan,
      ...(masking === null ? {} : { masking }),
    };
    // The acceptance takes part only when there is one, so the dedupe key of every other ingest is what it always was.
    // An upload's explicit capture time distinguishes its captures; an upload without one keeps the legacy idempotency.
    // Every other origin (a connector read, a projection) passes a time too, but keeps the key it always had, so reading
    // the same answer again reuses its record (round-four review, item 7).
    const dedupe = digestOf({
      sha256,
      ...(personalScope&&!input.accountOwned?{personal_scope:personalScope}:{}),
      ...('upload' in origin && input.capturedAt !== undefined ? { captured_at: capturedAt } : {}),
      media_type: input.mediaType,
      name,
      origin,
      author,
      provenance_type: input.provenanceType,
      read_tier: readTier,
      visibility,
      requested_read_tier:requestedTier === RETAIN_ONLY ? requestedTier : undefined,
      // Only a masked answer carries it, so the key of every other ingest is what it always was.
      masking: masking ?? undefined,
    });
    // Every check that can refuse runs before the bytes are written: objects are never deleted.
    const index = validateIndex([
      { key: 'artifact.sha256', value: sha256 },
      { key: 'artifact.dedupe', value: dedupe },
      ...visibility.readers.map((reader) => ({ key: 'artifact.reader', value: reader })),
      ...visibility.packs.map((pack) => ({ key: 'artifact.pack', value: pack })),
      ...('read' in origin ? [{ key: 'artifact.object', value: origin.read.object }] : []),
      ...(author.user === null ? [] : [{ key: 'artifact.author', value: author.user }]),
    ]);
    await this.#objects.put(bytes, input.mediaType,outer,input.personalOwner,input.accountOwned,limit>this.#options.maxBytes?limit:undefined);
    return this.#store.withTransaction(async (tx) => {
      await this.#db.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [INGEST_LOCK_SPACE, dedupe], tx);
      const existing = await this.#store.find<SourceArtifactBody>({ key: 'artifact.dedupe', value: dedupe, kind: 'source_artifact', limit: 1 }, tx);
      if (existing.items[0] !== undefined) return existing.items[0];
      return this.#store.put<SourceArtifactBody>(
        { personalOwner:input.personalOwner,accountOwned:input.accountOwned,kind: 'source_artifact', schema: RECORD_SCHEMAS.source_artifact, provenance: input.provenanceType, body, created_at: this.#options.now().toISOString(), index },
        tx,
      );
    },outer);
  }

  async records(sha256: string): Promise<SourceArtifact[]> {
    if (!isSha256(sha256)) return [];
    const out: SourceArtifact[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<SourceArtifact> = await this.#store.find<SourceArtifactBody>({ key: 'artifact.sha256', value: sha256, kind: 'source_artifact', limit: 500, cursor });
      out.push(...page.items);
      cursor = page.next;
    } while (cursor !== null);
    return out;
  }

  async canRead(principal: Principal, artifact: SourceArtifact): Promise<boolean> {
    const viewer = await this.#viewer(principal);
    return viewer !== null && (await this.#mayRead(viewer, artifact));
  }

  readable(principal: Principal, sha256: string): Promise<SourceArtifact | null> {return this.#reads.readable({...principal},sha256);}
  async #readable(principal: Principal, sha256: string): Promise<SourceArtifact | null> {
    const viewer = await this.#readViewer(principal);
    return viewer === null ? null : ((await this.#choose(viewer, sha256, null))?.artifact ?? null);
  }

  async source(principal: Principal, sha256: string, options: { consumer?: ProducerKind; record?: string } = {}): Promise<ArtifactSource | null> {
    // Validate before memo identity serialization: invalid values must never alias an ordinary unpinned/model read.
    const consumer=options.consumer??MODEL;
    if(!isProducerKind(consumer))throw new TypeError('consumer must be a producer kind');
    const record=pinned(options.record);
    const choice=await this.#reads.source({...principal},sha256,{consumer,...(record===null?{}:{record})});
    return choice===null?null:this.#sourceChoice(choice,consumer);
  }
  async #source(principal: Principal, sha256: string, options: { consumer?: ProducerKind; record?: string }): Promise<Choice | null> {
    const consumer = options.consumer ?? MODEL;
    if (!isProducerKind(consumer)) throw new TypeError('consumer must be a producer kind');
    const record = pinned(options.record);
    const viewer = await this.#readViewer(principal);
    const choice = viewer === null ? null : await this.#choose(viewer, sha256, record);
    if (choice === null) return null;
    return choice;
  }

  async mayDeclareUpload(principal:Principal,artifact:string):Promise<boolean>{
    const viewer=await this.#viewer(principal);if(!viewer)return false;
    const row=await this.#store.get<SourceArtifactBody>(artifact);
    if(row?.kind!=='source_artifact'||row.schema!==RECORD_SCHEMAS.source_artifact||!('upload' in row.body.origin)||row.body.author.user!==viewer.id||row.body.provenance_type!=='declared')return false;
    if(row.body.personal_scope)return false;
    const matches=await this.#store.findMany({kind:'knowledge_space_source',key:'knowledge.space.source_hash',values:[row.body.sha256]});
    for(const record of matches){const body=SpaceSourceBody.parse(record.body);if(body.space!=='team'&&body.artifact===artifact)return false;}
    return true;
  }
  /**
   * Whether a run, as it was frozen, is visible to this reader (R02): a private member run to its runner alone whatever his role,
   * the run of a team pack to administrators, a run of his own that the Hub did not run, and a run shared with him. `stored` is
   * false for the prospective snapshot of a run that is not written yet.
   */
  async #runVisible(viewer: Viewer, snapshot: RunRecord, stored: boolean): Promise<boolean> {
    if (snapshot.private_member_run === true && snapshot.runner !== viewer.id) return false;
    if (snapshot.pack_space && snapshot.pack_space !== 'team' && snapshot.runner !== viewer.id && !await this.#viewer({ id: snapshot.pack_space, name: '', role: 'user' })) {
      const owner = (await this.#db.query('SELECT deleted_at FROM users WHERE id=$1', [snapshot.pack_space])).rows[0];
      if (!owner?.deleted_at || !stored || !(await this.#db.query('SELECT 1 FROM run_pack_records WHERE owner=$1 AND digest=$2', [snapshot.pack_space, snapshot.pack_digest])).rowCount) return false;
    }
    return (!snapshot.pack_space || snapshot.pack_space === 'team') && isAdmin(viewer) || snapshot.host !== 'hub' && snapshot.runner === viewer.id || await runIsSharedWith(this.#store, viewer.id, snapshot, this.#options.now(), viewer.role);
  }

  /**
   * The uploader of an ordinary upload that no run this reader may see has bound, else null (B02 R[3]). Until a run binds it
   * the upload is its uploader's alone; a run that binds it with his declaration (R[7]) lends it to those who may see that run:
   * that is what "the run's visibility applies" comes to. A private run lends it to nobody but its runner.
   */
  async #looseUploader(viewer: Viewer, artifact: SourceArtifact): Promise<string | null> {
    const uploader = ordinaryUploaderOf(artifact);
    if (uploader === null) return null;
    const declared = await this.#db.query<{ run_record: string }>('SELECT run_record FROM run_upload_declarations WHERE artifact = $1 AND uploader = $2', [artifact.digest, uploader]);
    for (const row of declared.rows) {
      const stored = await this.#store.get(String(row.run_record));
      const snapshot = stored?.kind === 'run' && stored.schema === 'run@1' ? RunRecord.safeParse(stored.body) : null;
      if (snapshot?.success && await this.#runVisible(viewer, snapshot.data, true)) return null;
    }
    return uploader;
  }

  async #runSources(principal: Principal, sha256: string, run: string, options: {consumer?: ProducerKind;record?:string;pending?:import('../../contracts/src/run.ts').RunRecord} = {}): Promise<SourceArtifact[] | null> {
    const consumer = options.consumer ?? MODEL;
    if (!isProducerKind(consumer)) throw new TypeError('consumer must be a producer kind');
    if (!RunId.safeParse(run).success || !isSha256(sha256)) return null;
    const viewer = await this.#viewer(principal);
    if (viewer === null) return null;
    const record = (await this.#store.find({kind:'run',key:'runs.id',value:run,limit:1})).items[0];
    if(record&&record.schema!=='run@1')return null;
    // Only the engine supplies a prospective snapshot, before an automatic result and its run commit together.
    const parsed = RunRecord.safeParse(record?.body??options.pending);
    if (!parsed.success || parsed.data.run !== run) return null;
    const snapshot = parsed.data;
    const visible = await this.#runVisible(viewer, snapshot, record!==undefined);
    if (!visible || ![...snapshot.sources.map(binding=>binding.reference),...snapshot.items.map(item=>item.location)].some(reference => /^src:([0-9a-f]{64})(?:\/|$)/.exec(reference)?.[1] === sha256)) return null;
    const captures=[...new Set(snapshot.sources.filter(binding=>binding.artifact!==undefined&&/^src:([0-9a-f]{64})(?:\/|$)/.exec(binding.reference)?.[1]===sha256).map(binding=>binding.artifact!))];
    const requested=pinned(options.record);if(requested&&!captures.includes(requested))return null;
    if(captures.length){
      const sources:SourceArtifact[]=[];
      for(const digest of requested?[requested]:captures){
        const stored=await this.#store.get<SourceArtifactBody>(digest);if(stored?.kind!=='source_artifact'||stored.schema!==RECORD_SCHEMAS.source_artifact||stored.body.sha256!==sha256)return null;
        if(await this.canRead(principal,stored as SourceArtifact)){sources.push(stored as SourceArtifact);continue;}
        const binding=snapshot.sources.find(binding=>binding.artifact===digest&&/^src:([0-9a-f]{64})(?:\/|$)/.exec(binding.reference)?.[1]===sha256);
        const declaration=binding?.upload_declaration;
        const declared=!!declaration&&declaration.by===(snapshot.runner??snapshot.configurer)&&stored.body.author.user===declaration.by&&'upload'in stored.body.origin&&stored.provenance==='declared'&&stored.body.provenance_type==='declared'&&!stored.body.personal_scope&&(record?!!(await this.#db.query('SELECT 1 FROM run_upload_declarations WHERE run_record=$1 AND artifact=$2 AND uploader=$3',[record.digest,digest,declaration.by])).rowCount:await this.mayDeclareUpload({id:declaration.by,name:'',role:'user'},digest));
        const teamRead='read' in stored.body.origin&&stored.body.visibility.admins&&stored.body.provenance_type==='observed';
        if(!declared&&!teamRead&&!('generated'in stored.body.origin))return null;
        sources.push(stored as SourceArtifact);
      }
      return sources;
    }
    const all = await this.records(sha256);
    const generated = [...all].reverse().find(artifact => 'generated' in artifact.body.origin);
    if (!generated) return null;
    return [generated];
  }

  async canReadForRun(principal:Principal,sha256:string,run:string,options:{record?:string;pending?:import('../../contracts/src/run.ts').RunRecord}={}):Promise<boolean>{return (await this.#runSources(principal,sha256,run,options))!==null;}
  async sourceForRun(principal:Principal,sha256:string,run:string,options:{consumer?:ProducerKind;record?:string;pending?:import('../../contracts/src/run.ts').RunRecord}={}):Promise<ArtifactSource|null>{
    const sources=await this.#runSources(principal,sha256,run,options);if(!sources?.length)return null;
    if(await this.canRead(principal,sources[0]))return this.source(principal,sha256,{consumer:options.consumer??MODEL,record:sources[0].digest});
    return this.#sourceChoice(await this.#effectiveChoice(sources[0],await this.records(sha256)),options.consumer??MODEL);
  }

  async #sourceChoice(choice: Choice, consumer: ProducerKind): Promise<ArtifactSource> {
    const sha256 = choice.artifact.body.sha256;
    const body = choice.artifact.body;
    const given = choice.tier === MODEL_READABLE || (choice.tier === FUNCTION_BYTES_ONLY && consumer === FUNCTION);
    const base = { ...(choice.acceptance === undefined ? {} : {acceptance:choice.acceptance}), artifact: choice.artifact, sha256: body.sha256, size: body.size, mediaType: body.media_type, readTier: choice.tier };
    if (!given) return { ...base, bytes: null, note: this.#note(choice) };
    const bytes = await this.#objects.get(sha256);
    if (bytes === null) throw new IntegrityError('有源文件记录，但原件字节丢失', { detail: { sha256 } });
    return { ...base, bytes };
  }

  async trustedBytes(sha256: string): Promise<Uint8Array | null> {
    return this.#objects.get(sha256);
  }

  async text(principal: Principal, sha256: string, options: { maxBytes?: number; record?: string } = {}): Promise<ArtifactText | null> {
    const record = pinned(options.record);
    const viewer = await this.#viewer(principal);
    const choice = viewer === null ? null : await this.#choose(viewer, sha256, record);
    if (choice === null) return null;
    if (choice.tier !== MODEL_READABLE) return { artifact: choice.artifact, readable: false, truncated: false, note: this.#note(choice) };
    const bytes = await this.#objects.get(sha256);
    if (bytes === null) throw new IntegrityError('有源文件记录，但原件字节丢失', { detail: { sha256 } });
    const preview = textPreview(bytes, options.maxBytes);
    return { artifact: choice.artifact, readable: true, text: preview.text, truncated: preview.truncated };
  }


  /**
   * A scan depends on nothing but the bytes and this scanner, and a large answer holds the event loop for seconds: 2.8 MB took
   * 3.5 s. A connector reads the same answer again and again, so the last scans are kept by digest; they hold no matched text.
   */
  #scan(bytes: Uint8Array, sha256 = sha256Hex(bytes)): CredentialScan {
    const known = this.#scans.get(sha256);
    if (known !== undefined) return structuredClone(known);
    this.#options.onCredentialScan?.(bytes.byteLength);
    const scan = scanContent(bytes);
    if (this.#scans.size >= KEPT_SCANS) this.#scans.delete(this.#scans.keys().next().value!);
    this.#scans.set(sha256, scan);
    return structuredClone(scan);
  }

  #context(): CoverageContext {
    return new CoverageContext({store:this.#store,objects:this.#objects,authorizations:this.#authorizations,scan:bytes => {
      this.#options.onCredentialScan?.(bytes.byteLength);
      return scanAllCredentials(bytes);
    }});
  }

  /**
   * The handle a generated view is assessed with. A view is content like its sources (B02 R[4], decisions 154 and 161):
   * nothing in it is flagged, left out or covered for looking like a credential, so the assessment is the content scan's.
   * The handle stays bound to one origin and author, as ingest checks.
   */
  async prepareDerived(input: DerivedCoverageInput): Promise<DerivedCoverage> {
    const origin = validOrigin(input.origin), author = validAuthor(input.author);
    if (!Array.isArray(input.derivedSources) || input.derivedSources.some(sha => !isSha256(sha))) throw new TypeError('derivedSources must be source byte digests');
    const assess: DerivedCoverage['assess'] = bytes => {
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > this.#options.maxBytes) throw new TypeError('coverage bytes exceed the artifact limit');
      return { scan: scanContent(bytes), derived: null };
    };
    const checked: DerivedCoverage = {assess};
    this.#coverage.set(checked,{origin:digestOf(origin),author:digestOf(author)});
    return checked;
  }


  async #requireAdmin(by: Principal, message: string): Promise<void> {
    const viewer = await this.#viewer(by);
    if (viewer === null || !isAdmin(viewer)) throw new AccessError(message);
  }

  #note(choice: Choice): string {
    return choice.credential ? labelOf('validity_status', 'credential_unreadable') : labelOf('read_tier', choice.tier);
  }

  /** A request uses its captured account; outside it a disabled or unknown account reads nothing. */
  async #viewer(principal: Principal): Promise<Viewer | null> {
    const id = typeof principal?.id === 'string' && USER_ID.test(principal.id) ? principal.id : null;
    if (id === null) return null;
    const snapshot = requestPermissions(id);
    if (snapshot) return snapshot.user === null || snapshot.user.disabled ? null : {id,role:snapshot.user.role};
    const row = (await this.#db.query<{id: string; role: PermissionRole; disabled: boolean}>('SELECT id, role, disabled FROM users WHERE id = $1', [id])).rows[0];
    if (row === undefined || row.disabled === true) return null;
    return { id: String(row.id), role: isAdmin(row) ? 'admin' : 'user' };
  }

  async markPrivateMember(owner: string, runId: string, artifactDigests: readonly string[], at: string, tx?: Transaction): Promise<void> {
    if (!USER_ID.test(owner)) throw new TypeError('private member owner must be a user id');
    const unique = [...new Set(artifactDigests.filter((d) => isSha256(d)))];
    for (const digest of unique) {
      const packScoped = await this.#db.query(
        "SELECT 1 FROM records WHERE digest = $1 AND kind = 'source_artifact' AND jsonb_array_length(COALESCE((body::jsonb)->'visibility'->'packs', '[]'::jsonb)) > 0 LIMIT 1",
        [digest],
        tx,
      );
      if (packScoped.rows.length > 0) continue;
      await this.#db.query(
        'INSERT INTO private_member_artifacts (artifact, owner, run_id, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (artifact) DO NOTHING',
        [digest, owner, runId, at],
        tx,
      );
    }
  }

  async isPrivateMemberArtifact(digest: string): Promise<boolean> {
    if (!isSha256(digest)) return false;
    return (await this.#privateOwner(digest)) !== null;
  }

  async #privateOwner(digest: string): Promise<string | null> {
    const row = (await this.#db.query<{ owner: string }>('SELECT owner FROM private_member_artifacts WHERE artifact = $1', [digest])).rows[0];
    return row ? String(row.owner) : null;
  }

  async #isTeamSharedSource(artifact: SourceArtifact, owner: string): Promise<boolean> {
    const hit = await this.#db.query(
      "SELECT 1 FROM records WHERE kind = 'knowledge_space_source' AND (body::jsonb)->>'space' = 'team' AND (body::jsonb)->>'sha256' = $1 AND ((body::jsonb)->>'artifact' = $2 OR (body::jsonb)->>'by' = $3) LIMIT 1",
      [artifact.body.sha256, artifact.digest, owner],
    );
    return hit.rows.length > 0;
  }

  /** B02 R[3] for one record; a share names this record, not the bytes, so other uploads of the same bytes stay private. */
  async #mayRead(viewer: Viewer, artifact: SourceArtifact): Promise<boolean> {
    const visibility = artifact.body.visibility;
    const isAuthorOrPersonal = artifact.body.author.user === viewer.id || artifact.body.personal_scope?.owner === viewer.id;
    // Author uploads, personal-space files, and non-admin connector reads cannot be hidden by private_member_artifacts; avoid per-read SQL on the hot path.
    if (visibility.readers.includes(viewer.id) && (isAuthorOrPersonal || (!isAdmin(viewer) && 'read' in artifact.body.origin))) {
      return true;
    }
    let checkedPrivate = false;
    const isPrivateRestricted = async (): Promise<boolean> => {
      checkedPrivate = true;
      if (isAuthorOrPersonal || visibility.packs.length > 0) return false;
      // An administrator reads a member's ordinary upload only when a run he may see binds it, or the member shared it.
      const privateOwner = (await this.#privateOwner(artifact.digest)) ?? (isAdmin(viewer) ? await this.#looseUploader(viewer, artifact) : null);
      if (privateOwner === null || privateOwner === viewer.id) return false;
      if (visibility.shareable && (await this.#authorizations.isSharedWith(viewer.id, artifactShareKey(artifact)))) return false;
      return !(await this.#isTeamSharedSource(artifact, privateOwner));
    };
    if (visibility.readers.includes(viewer.id)) return !(await isPrivateRestricted());
    if (visibility.admins && isAdmin(viewer)) return !(await isPrivateRestricted());
    for (const pack of visibility.packs) if (await this.#authorizations.canUse(viewer.id, pack)) return true;
    if (visibility.shareable && (await this.#authorizations.isSharedWith(viewer.id, artifactShareKey(artifact)))) return true;
    if (artifact.body.personal_scope === undefined && !checkedPrivate && visibility.packs.length === 0) {
      const privateOwner = await this.#privateOwner(artifact.digest);
      if (privateOwner !== null) return this.#isTeamSharedSource(artifact, privateOwner);
    }
    return false;
  }

  /**
   * The record of these bytes that decides for this reader: the pinned record when the read names one (and the reader may
   * read it), else the newest record the reader may read, except that a record another person supplied never outranks one
   * the Hub read or made or one of the reader's own; it decides only when the reader may read nothing else. A credential
   * hit on the bytes makes the tier retain_only whatever that record says, unless an acceptance in force lifts it; it never
   * lifts what a person supplied (B02 R[4]).
   */
  async #choose(viewer: Viewer, sha256: string, record: string | null): Promise<Choice | null> {
    const all = await this.records(sha256);
    const chosen = record === null ? await this.#deciding(viewer, all) : await this.#pinned(viewer, all, record);
    if (chosen === null) return null;
    return this.#effectiveChoice(chosen, all);
  }

  async #effectiveChoice(chosen: SourceArtifact, all: readonly SourceArtifact[]): Promise<Choice> {
    // Decision 161 (issue 194): a record made under the content scan is read at the tier it stored. A record an older Hub
    // scanned with the detectors is decided as it was then: by the newest of those scans among the records of its bytes,
    // and by an acceptance recorded for it. A later read of the bytes changes neither: it does not lift a held record and
    // does not take an acceptance back.
    const detected = chosen.body.scan.scanner === CONTENT_SCANNER ? [] : all.filter((record) => record.body.scan.scanner !== CONTENT_SCANNER);
    const hits = newestHits(detected);
    let acceptance: EffectiveScanAcceptance | null = null;
    let tier = chosen.body.read_tier;
    if (hits.length > 0 && fromHub(chosen.body.origin,chosen.body.author)) {
      const context = this.#context();
      await context.load([chosen.body.origin],detected);
      acceptance = context.acceptance(chosen);
      if (acceptance !== null) tier = context.tier(chosen,acceptance);
    }
    const credential = hits.length > 0 && acceptance === null;
    return {artifact:chosen,tier:credential ? RETAIN_ONLY : tier,credential,...(acceptance === null ? {} : {acceptance})};
  }

  /** Newest first; another person's upload or record is only the fallback, so no user changes what governs someone else's reads. */
  async #deciding(viewer: Viewer, all: readonly SourceArtifact[]): Promise<SourceArtifact | null> {
    let fallback: SourceArtifact | null = null;
    for (let index = all.length - 1; index >= 0; index--) {
      const artifact = all[index];
      const others = personSupplied(artifact) && artifact.body.author?.user !== viewer.id;
      if (others && fallback !== null) continue;
      if (!(await this.#mayRead(viewer, artifact))) continue;
      if (!others) return artifact;
      fallback = artifact;
    }
    return fallback;
  }

  async #pinned(viewer: Viewer, all: readonly SourceArtifact[], record: string): Promise<SourceArtifact | null> {
    const named = all.find((artifact) => artifact.digest === record);
    return named !== undefined && (await this.#mayRead(viewer, named)) ? named : null;
  }

}
