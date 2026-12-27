import {scopedRecordStore,memoReadPort,memoReadValue,withReadScope} from '../../records/api.ts';
import {defaultParsers} from '../../refs/api.ts';
import { PersonalPacks } from './personal.ts';
import { embeddedProblems, type EmbeddedSkill } from './embedded.ts';
import { createRequestService } from '../../requests/api.ts';
// The pack registry (T01 T02 B04 R01): publication by the owner of a pack id holding a publish right, the publish check,
// content-addressed storage of every file, assignment of workflow packs to users, activation of product packs for the whole
// Hub, withdrawal by an admin through the authorization chain, listings, and extraction into read-only directories.
//
// A version is published when a publication (authorization record, B04) binds its pack digest; the pack_version record
// holds its manifest and publish-check report, and is written before the publication, so a version becomes visible at
// once when its publication commits. A record without a publication is never shown.
//
// Two active product packs never claim one product line id or one name: every version that is not withdrawn can become the
// version in use (a withdrawal falls back to the next one), so activation and the publication of a version of an active
// product pack compare every such version with every such version of the other active product packs. The in-process lock
// serializes this inside one process; across processes the check runs again after the decision, which is undone on a
// collision.
import { extname } from 'node:path';
import { labelOf, type PackKind } from '../../../contracts/generated/vocabulary.ts';
import type { ProductDeclaration } from '../../../contracts/src/product.ts';
import { PACK_ENGLISH, PackEnglish, type Catalogue } from '../../../contracts/src/sentences.ts';
import {
  AccessError,
  ConflictError,
  IntegrityError,
  RecordsError,
  WHOLE_HUB,
  isSha256,
  canonicalize,
  type Transaction,
  type AuthorizationRecord,
  type Page,
  type Principal,
  type RecordsKit,
  type StoredRecord,
} from '../../records/api.ts';
import type { SandboxOptions } from '../../rules/api.ts';
import type { PackHandle } from '../../ports.ts';
import { manifestDigest, readPackDirectory } from './directory.ts';
import { Extractor, type Extraction, type StagedTree, type TamperEvent } from './extract.ts';
import type { ImportPolicy } from './imports.ts';
import { packJsonReader, parseDeclarations } from './load.ts';
import { outOfDateText } from '../engine/old-pack.ts';
import { retiredVocabularyInPackFile } from '../../../contracts/src/stored-vocabulary.ts';
import { problem } from './problems.ts';
import { needsSandbox, refusalsOf, runPublishCheck } from './samples.ts';
import { removeTree } from './tree.ts';
import type {
  AssignmentInfo,
  PackDeclarations,
  PackInfo,
  PackLimits,
  PackProblem,
  PackVersionBody,
  PackVersionInfo,
  ProductDeclarations,
  PublishCheck,
  PublishOutcome,
  PublishReport,
} from './types.ts';
import { validatePack, versionProblems } from './validate.ts';
import { allPages, findActiveCompile, type HeldLeases } from './active-compiles.ts';
import { compareVersions, packVersionKey, parsePackRef } from './versions.ts';

export const PACK_VERSION_SCHEMA = 'pack_version@1';

export type RegistryRecords = Pick<RecordsKit, 'store' | 'objects' | 'authorizations' | 'principals'> & Partial<Pick<RecordsKit,'artifacts'|'memberDeletions'|'personalPayloads'>>;

export interface PackRegistryOptions {
  records: RegistryRecords;
  /** Trusted deployment-name check; called under the variable-name lock in the publication transaction. */
  variableNameAvailable?: (name: string, tx: Transaction) => Promise<boolean>;
  /** Absolute directory for extracted packs (created 0700). */
  extractDir: string;
  /** Clock for pack_version records; default the system clock. */
  now?: () => Date;
  /** Sandbox options for samples that exercise pack functions (requireOsIsolation). */
  sandbox?: SandboxOptions;
  /** Runs the samples of a pack at its publication: runPublishCheck, which the test Hub wraps to run those of an unchanged pack once for all test files (hub/testing/pack-reports.ts). */
  publishCheck?: typeof runPublishCheck;
  limits?: Partial<PackLimits>;
  /** Import policy of the static scan; default the sandbox's. */
  policy?: ImportPolicy;
  /**
   * For the admin log: the error behind an unknown sample outcome, and a product name or line id that several active product
   * packs claim (context `packs.product_ambiguous`; the lookup answers null).
   */
  onError?: (error: unknown, context: string) => void;
  /** An extracted tree that did not match its digests (it was moved aside and rebuilt), for the admin log. */
  onTamper?: (event: TamperEvent) => void;
  /** Given the English that a pack has for what its functions say (tables/english.json), when the declarations of a version are read. */
  onEnglish?: (pack: string, sentences: Catalogue) => void;
  /** Whether a booking a compile was started under still stands; without it a booked compile counts as going on until its deadline. */
  heldLeases?: HeldLeases;
}

/** A published version opened for use: its handle on the verified extracted directory, its declarations, readJson. */
export interface OpenedPack {
  info: PackVersionInfo;
  handle: PackHandle;
  declarations: PackDeclarations;
  readJson(path: string): unknown;
}

export interface ActiveProduct {
  info: PackVersionInfo;
  product: ProductDeclaration;
}

export interface PackRegistry {
  readonly personal?: PersonalPacks;
  readonly extractDir: string;
  /** Publishes the pack in `directory` for its owner (T02); every refusal comes back as problems, never half a publication. */
  publish(owner: Principal, directory: string, options?:{answerRequests?:readonly string[]}): Promise<PublishOutcome>;
  /** Runs every check and refusal of publish for the pack in `directory` and stores nothing (pack publish --dry-run). */
  check(owner: Principal, directory: string, options?:{answerRequests?:readonly string[];deferCredentials?:boolean;stagedSkills?:ReadonlyMap<string,EmbeddedSkill>}): Promise<PublishCheck>;
  /** Admin: assigns a workflow pack to a user; WHOLE_HUB as the user activates a product pack. */
  assign(by: Principal, userId: string, packId: string, options?: { expiresAt?: string | null; note?: string | null }): Promise<AuthorizationRecord>;
  unassign(by: Principal, userId: string, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  assignTeam(by: Principal, teamId: string, packId: string, options?: { expiresAt?: string | null; note?: string | null }): Promise<AuthorizationRecord>;
  unassignTeam(by: Principal, teamId: string, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  /** Admin: a product pack is inert until it is assigned to the whole Hub; names colliding with an active one are refused. */
  activate(by: Principal, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  install(by: Principal, ref: string, note?: string | null): Promise<AuthorizationRecord>;
  uninstall(by: Principal, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  /** Every installed skill, opened: its files are checked, and the handle is one to use them by. */
  installedSkills(): Promise<OpenedPack[]>;
  /**
   * The version each installed skill is pinned to, or that of the installed ones among `packIds`, from the installation and the publication records
   * alone. No file of a skill is opened, so this says what is installed and nothing of its files: whoever uses a skill opens it.
   */
  installedVersions(packIds?: readonly string[]): Promise<PackVersionInfo[]>;
  embeddedSkill(packId: string, version: string): Promise<EmbeddedSkill | null>;
  deactivate(by: Principal, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  isActive(packId: string): Promise<boolean>;
  listPacks(): Promise<PackInfo[]>;
  getPack(packId: string): Promise<PackInfo | null>;
  /** The current published version when it matches `version`; null otherwise. */
  getVersion(packId: string, version: string): Promise<PackVersionInfo | null>;
  /** The current active published version of `packId`. */
  latestVersion(packId: string): Promise<PackVersionInfo | null>;
  /** `id` or `id@x.y.z`, only when matching the current active published version. */
  resolve(ref: string): Promise<PackVersionInfo | null>;
  /** True when `packOrVersion` carries an explicit historical revocation record without a newer publish. */
  hasRevoked?(packOrVersion: string): Promise<boolean>;
  /** The current version a pack digest names, when currently published. */
  byDigest(digest: string): Promise<PackVersionInfo | null>;
  /** Current publications with their sample counts, newest first. */
  publications(packId?: string): Promise<PackVersionInfo[]>;
  /** Admin: explicitly transfers ownership of the current team pack to another enabled user. */
  transferOwner(by: Principal, packId: string, toUserId: string, reason?: string | null): Promise<AuthorizationRecord>;
  /** Admins see every assignment, a user only their own. */
  assignments(by: Principal): Promise<AssignmentInfo[]>;
  usersOf(packId: string): Promise<string[]>;
  usersOfMany?(packIds:readonly string[]):Promise<Map<string,string[]>>;
  /** The packs assigned to a user, and for an administrator every workflow in use; with `packIds`, those among them, and nothing of another pack is read. */
  packsFor(userId: string, packIds?: readonly string[]): Promise<string[]>;
  /** Whether the user may use the pack now: a workflow by its assignment or as an administrator, a skill by its own installation. */
  canUse(userId: string, packId: string): Promise<boolean>;
  /** Those of these packs that `canUse` answers yes for, read together. */
  usable(userId: string, packIds: readonly string[]): Promise<Set<string>>;
  /** The ids of the workflows in use that the user may not use. They are for a count: no version is read. */
  unassignedWorkflows(userId: string): Promise<string[]>;
  /** Every active product pack in the version it is used in (the highest that is not withdrawn). */
  activeProducts(): Promise<ActiveProduct[]>;
  /** Permanent declarations, including withdrawn versions; only committed publications claim names. */
  variableDeclarations(tx?: Transaction): Promise<Array<{pack:string;version:string;product:ProductDeclaration}>>;
  /**
   * The active product pack that declares this name (NFC, case-insensitive) or this product line id; null when none, and
   * null when several do (reported to onError: the registry refuses such states, so one slipped past it).
   */
  productNamed(name: string): Promise<ActiveProduct | null>;
  productWithId(id: string): Promise<ActiveProduct | null>;
  /** Declarations of a version ever published, parsed from verified objects. */
  declarations(digest: string): Promise<PackDeclarations | null>;
  /** A version ever published, extracted and verified for this use. */
  open(digest: string): Promise<OpenedPack | null>;
  /**
   * The absolute read-only directory <extractDir>/<digest> (directories 0500, files 0400) of a pack version that has a
   * pack_version record, verified against the object digests on every call. Unknown digests are a ConflictError.
   */
  extractPack(digest: string): Promise<string>;
  /** The account as stored now: null when absent or disabled; its current role. */
  account(principal: Principal): Promise<Principal | null>;
}

const PRODUCTS_LOCK = '#products';
const LIST_BATCH = 64;
const DECLARATION_FILES: Readonly<Record<PackKind, readonly string[]>> = {
  workflow: ['workflow.json', 'requirements.json', 'checks.json', 'slots.schema.json', 'knowledge.json', 'SKILL.md'],
  product: ['product.json'],
  system: ['system.json'],
  skill: ['skill.json', 'SKILL.md', 'workflow.json', 'requirements.json', 'checks.json', 'slots.schema.json', 'knowledge.json', 'ledger.json'],
};
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.ts': 'text/x-typescript',
  '.mts': 'text/x-typescript',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.xml': 'application/xml',
  '.html': 'text/html',
};

const mediaTypeOf = (path: string): string => MEDIA_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
/** Product names compare as ProductDeclaration compares them: NFC, lower case. */
export const productNameKey = (name: string): string => name.normalize('NFC').toLowerCase();

interface Publication {
  owner: string;
  digest: string;
  /** The first publication decision: when and by which record the version was published. */
  grant: AuthorizationRecord;
  withdrawn: boolean;
  withdrawnAt: string | null;
}

/** A product pack version that is, or can become, the version in use: what it claims. */
interface Claim {
  id: string;
  version: string;
  product: ProductDeclaration;
  /** The version in use: the highest that is not withdrawn (for a version being published: once it is). */
  inUse: boolean;
}

/** Where a collision is found, for its fix. */
type CollisionAt = 'activate' | 'publish';

class Registry implements PackRegistry {
  readonly personal: PersonalPacks;
  readonly extractDir: string;
  readonly #rawRecords: RegistryRecords;
  get #records():RegistryRecords {const raw=this.#rawRecords;return {...raw,store:scopedRecordStore(raw.store),principals:memoReadPort(raw.principals,['get','list'])};}
  readonly #now: () => Date;
  readonly #options: PackRegistryOptions;
  readonly #extractor: Extractor;
  readonly #recordCache = new Map<string, StoredRecord<PackVersionBody>>();
  readonly #declarationCache = new Map<string, PackDeclarations>();
  readonly #locks = new Map<string, Promise<void>>();

  constructor(options: PackRegistryOptions) {
    this.#options = options;
    this.#rawRecords = options.records;
    this.#now = options.now ?? (() => new Date());
    this.#extractor = new Extractor({ root: options.extractDir, onTamper: options.onTamper });
    this.extractDir = this.#extractor.root;
    this.personal = new PersonalPacks(options,this);
  }

  // ---------------------------------------------------------------- accounts and locks

  async account(principal: Principal): Promise<Principal | null> {
    if (typeof principal?.id !== 'string') return null;
    const user = await this.#records.principals.get(principal.id);
    if (user === null || user.disabled) return null;
    return { id: user.id, name: user.name, role: user.role };
  }

  async #exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.#locks.get(key) ?? Promise.resolve();
    let release = (): void => {};
    const current = new Promise<void>((resolve) => (release = resolve));
    const chained = previous.then(() => current);
    this.#locks.set(key, chained);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.#locks.get(key) === chained) this.#locks.delete(key);
    }
  }

  async #admin(by: Principal, message: string): Promise<Principal> {
    const account = await this.account(by);
    if (account === null || account.role !== 'admin') throw new AccessError(message);
    return account;
  }

  /** To the admin log; the log never changes what happens. */
  #report(error: unknown, context: string): void {
    try {
      this.#options.onError?.(error, context);
    } catch {
      // ignored
    }
  }

  // ---------------------------------------------------------------- records and publications

  #checked(record: StoredRecord<PackVersionBody>): StoredRecord<PackVersionBody> {
    const body = record.body;
    if (record.schema !== PACK_VERSION_SCHEMA || !isSha256(body?.digest) || manifestDigest(body.manifest) !== body.digest || body.manifest.id !== body.pack || body.manifest.version !== body.version) {
      throw new IntegrityError('包版本记录与它的清单不符', { detail: { record: record.digest } });
    }
    return record;
  }

  async #recordByDigest(digest: string): Promise<StoredRecord<PackVersionBody> | null> {
    if (!isSha256(digest)) return null;
    const cached = this.#recordCache.get(digest);
    if (cached !== undefined) return cached;
    const page = await this.#records.store.find<PackVersionBody>({ key: 'pack.digest', value: digest, kind: 'pack_version', limit: 1 });
    const record = page.items[0];
    if (record === undefined) return null;
    this.#recordCache.set(digest, this.#checked(record));
    return record;
  }

  /** Every id that a version, or a version of this kind, was ever stored under. The index has it: the record of a version holds its whole manifest and report. */
  async #packIds(kind?: PackKind): Promise<string[]> {
    return [...await this.#records.store.indexValues({ kind: 'pack_version', key: 'pack.id', ...(kind === undefined ? {} : { beside: { key: 'pack.kind', value: kind } }) })].sort();
  }

  /** The workflows that have a version in use, of these ids or of all: from the index and the decisions that publish them. No version is read. */
  #workflowsInUse(packIds?: readonly string[]): Promise<string[]> {
    return withReadScope(async () => {
      const published = await Promise.all((packIds ?? await this.#packIds('workflow')).map(async (id) => [...(await this.#publications(id)).values()].map((publication) => ({ id, digest: publication.digest }))));
      const inUse = published.flat();
      // The kind of the version in use decides: an id whose workflow was withdrawn may name a pack of another kind since.
      const workflows = new Set(await this.#records.store.indexValues({ kind: 'pack_version', key: 'pack.digest', values: inUse.map((version) => version.digest), beside: { key: 'pack.kind', value: 'workflow' } }));
      return inUse.filter((version) => workflows.has(version.digest)).map((version) => version.id);
    });
  }

  /** The active decision for a pack id. Selecting a version for use checks isPublished again. */
  #publications(packId: string): Promise<Map<string, Publication>> {
    return memoReadValue(this, ['publications', packId], () => this.#readPublications(packId));
  }

  async #readPublications(packId: string): Promise<Map<string, Publication>> {
    const out = new Map<string, Publication>();
    if (parsePackRef(packId) === null) return out;
    const authorizations = this.#records.authorizations;
    const decision = await authorizations.currentPublication(packId);
    if (decision === null || decision.body.bound === null) return out;
    const ref = parsePackRef(decision.body.object);
    if (ref === null || ref.id !== packId || ref.version === null) return out;
    // currentPublication follows the same latest publication (including transfers) as ownerOf.
    out.set(ref.version, {
      owner: decision.body.subject,
      digest: decision.body.bound,
      grant: decision,
      withdrawn: false,
      withdrawnAt: null,
    });
    return out;
  }

  async hasRevoked(packOrVersion: string): Promise<boolean> {
    return this.#records.authorizations.hasRevokedPublication(packOrVersion);
  }

  async #versionInfo(packId: string, version: string, publication: Publication): Promise<PackVersionInfo | null> {
    const record = await this.#recordByDigest(publication.digest);
    if (record === null || record.body.pack !== packId || record.body.version !== version) return null;
    return this.#info(record, publication);
  }

  #info(record: StoredRecord<PackVersionBody>, publication: Publication): PackVersionInfo {
    const b = record.body;
    return {
      id: b.pack,
      version: b.version,
      kind: b.kind,
      title: b.title,
      description: b.description,
      digest: b.digest,
      owner: publication.owner,
      // The publication decides who published; the record keeps who first ran the publish check.
      publisher: publication.grant.body.decided_by,
      published_at: publication.grant.body.decided_at,
      withdrawn: publication.withdrawn,
      withdrawn_at: publication.withdrawnAt,
      record: record.digest,
      publication: publication.grant.digest,
      samples: { ...b.report.samples.sources },
      report: b.report,
      manifest: b.manifest,
    };
  }

  async embeddedSkill(packId: string, version: string): Promise<EmbeddedSkill | null> {
    const info = await this.getVersion(packId, version);
    if (info === null || info.kind !== 'skill') return null;
    const declarations = info.withdrawn ? null : (await this.open(info.digest))?.declarations;
    const skill = declarations?.kind === 'skill' ? declarations.skill : null;
    return { manifest: info.manifest, withdrawn: info.withdrawn, modules: (skill?.modules ?? []).map((m) => m.id), declared: skill?.modules ?? [], parsers: skill?.parsers.length ?? 0 };
  }

  async getVersion(packId: string, version: string): Promise<PackVersionInfo | null> {
    const ref = parsePackRef(`${packId}@${version}`);
    if (ref === null || ref.id !== packId) return null;
    const publication = (await this.#publications(packId)).get(version);
    return publication === undefined ? null : this.#versionInfo(packId, version, publication);
  }

  async #versions(packId: string): Promise<PackVersionInfo[]> {
    const publications = await this.#publications(packId);
    const infos = await Promise.all([...publications].map(([version, publication]) => this.#versionInfo(packId, version, publication)));
    return infos.filter((i): i is PackVersionInfo => i !== null).sort((a, b) => compareVersions(b.version, a.version));
  }

  async latestVersion(packId: string): Promise<PackVersionInfo | null> {
    return (await this.#versions(packId)).find((v) => !v.withdrawn) ?? null;
  }

  async resolve(ref: string): Promise<PackVersionInfo | null> {
    const parsed = parsePackRef(ref);
    if (parsed === null) return null;
    const info = parsed.version === null ? await this.latestVersion(parsed.id) : await this.getVersion(parsed.id, parsed.version);
    if (info === null || info.withdrawn) return null;
    // The version selected for use is confirmed with the publication itself (B04 R[1], R[2]).
    return (await this.#records.authorizations.isPublished(packVersionKey(info.id, info.version), info.digest)) ? info : null;
  }

  async byDigest(digest: string): Promise<PackVersionInfo | null> {
    const record = await this.#recordByDigest(digest);
    if (record === null) return null;
    const publications = await this.#publications(record.body.pack);
    const current = publications.get(record.body.version);
    if (current !== undefined && current.digest === digest) return this.#info(record, current);
    const history = (await this.#records.authorizations.history({ permission: 'publish', object: packVersionKey(record.body.pack, record.body.version), newestFirst: true, limit: 20 })).items;
    const pub = history.find((d) => d.body.bound === digest);
    if (pub === undefined) return null;
    const latest = history[0];
    const revoked = latest !== undefined && latest.body.revoked;
    const owner = (await this.#records.authorizations.ownerOf(record.body.pack)) ?? pub.body.subject;
    return this.#info(record, { owner, digest, grant: pub, withdrawn: revoked, withdrawnAt: revoked ? latest.body.decided_at : null });
  }

  async getPack(packId: string): Promise<PackInfo | null> {
    const versions = await this.#versions(packId);
    if (versions.length === 0) return null;
    const kind = versions[0].kind;
    return {
      id: packId,
      kind,
      owner: versions[0].owner,
      active: (kind === 'product'||kind==='skill') && (await this.#records.authorizations.isActive('assign', WHOLE_HUB, packId)),
      latest: versions.find((v) => !v.withdrawn)?.version ?? null,
      versions,
    };
  }

  async listPacks(): Promise<PackInfo[]> {
    const packs = await Promise.all((await this.#packIds()).map((id) => this.getPack(id)));
    return packs.filter((p): p is PackInfo => p !== null);
  }

  async publications(packId?: string): Promise<PackVersionInfo[]> {
    const ids = packId === undefined ? await this.#packIds() : [packId];
    const all = (await Promise.all(ids.map((id) => this.#versions(id)))).flat();
    return all.sort((a, b) => (a.published_at < b.published_at ? 1 : a.published_at > b.published_at ? -1 : 0));
  }

  // ---------------------------------------------------------------- assignment and activation

  async isActive(packId: string): Promise<boolean> {
    if (!(await this.#records.authorizations.isActive('assign', WHOLE_HUB, packId))) return false;
    return (await this.latestVersion(packId))?.kind === 'product';
  }

  async #kindOf(packId: string): Promise<PackKind | null> {
    return (await this.#versions(packId))[0]?.kind ?? null;
  }

  async assign(by: Principal, userId: string, packId: string, options: { expiresAt?: string | null; note?: string | null } = {}): Promise<AuthorizationRecord> {
    if (userId === WHOLE_HUB) return this.activate(by, packId, options.note);
    await this.#assignable(by,packId);
    return this.#records.authorizations.assign(by, userId, packId, options);
  }

  async #assignable(by:Principal,packId:string):Promise<void>{
    await this.#admin(by, '只有管理员可以分配包');
    const kind = await this.#kindOf(packId);
    if (kind === 'skill') throw new ConflictError('通用 skill 包由管理员安装，不按用户分配', { fix: '用 pack install 安装 skill 包' });
    if (kind === null) throw new ConflictError(`没有发布过包 ${packId}`, { fix: '先发布这个包，再分配' });
    const label = labelOf('pack_kind', kind);
    if (kind === 'system') throw new ConflictError(`${packId} 是${label}；${label}由管理员实例化为资源，不分配给用户（T01 R[3]）`, { fix: `在资源配置里实例化这个${label}` });
    if (kind === 'product') throw new ConflictError(`${packId} 是${label}；${label}不分配给单个用户，而是对整个 Hub 启用`, { fix: `用 activate 启用这个${label}` });
  }

  async assignTeam(by:Principal,teamId:string,packId:string,options:{expiresAt?:string|null;note?:string|null}={}):Promise<AuthorizationRecord>{
    await this.#assignable(by,packId);
    return this.#records.authorizations.assignTeam(by,teamId,packId,options);
  }

  async unassignTeam(by:Principal,teamId:string,packId:string,note?:string|null):Promise<AuthorizationRecord>{
    return this.#records.authorizations.unassignTeam(by,teamId,packId,note);
  }

  async unassign(by: Principal, userId: string, packId: string, note?: string | null): Promise<AuthorizationRecord> {
    if (userId === WHOLE_HUB) return this.deactivate(by, packId, note);
    return this.#records.authorizations.unassign(by, userId, packId, note);
  }

  async variableDeclarations(tx?: Transaction): Promise<Array<{pack:string;version:string;product:ProductDeclaration}>> {
    const decisions = await allPages(cursor => this.#records.store.find<AuthorizationRecord['body']>({kind:'authorization',key:'authz.permission',value:'publish',newestFirst:false,limit:500,cursor},tx));
    const out: Array<{pack:string;version:string;product:ProductDeclaration}>=[];
    const seen=new Set<string>();
    for(const row of decisions){
      if(row.body.revoked || !row.body.bound || seen.has(row.body.object))continue;
      seen.add(row.body.object);
      const records=await this.#records.store.find<PackVersionBody>({kind:'pack_version',key:'pack.digest',value:row.body.bound,limit:1},tx);
      const record=records.items[0];
      if(!record || record.body.kind!=='product')continue;
      const declarations=await this.declarations(row.body.bound);
      if(declarations?.kind==='product' && declarations.product.variables?.length)out.push({pack:record.body.pack,version:record.body.version,product:declarations.product});
    }
    return out;
  }

  // Each listing has its own read scope; what is asked of some ids joins the reads of its caller. Parallel indexed lookups share
  // database round trips, while the authorization service still resolves each assignment and publication.
  async #assignedVersions(resolve: (id: string) => Promise<PackVersionInfo | null>, packIds?: readonly string[]): Promise<PackVersionInfo[]> {
    return withReadScope(async () => {
      const authorizations = this.#records.authorizations;
      const active = async (id: string): Promise<string[]> => ((await authorizations.isActive('assign', WHOLE_HUB, id)) ? [id] : []);
      const ids = packIds === undefined ? await authorizations.packsFor(WHOLE_HUB) : (await Promise.all([...new Set(packIds)].map(active))).flat();
      const out: PackVersionInfo[] = [];
      for (let i = 0; i < ids.length; i += LIST_BATCH) {
        const infos = await Promise.all(ids.slice(i, i + LIST_BATCH).map(resolve));
        for (const info of infos) if (info) out.push(info);
      }
      return out;
    }, { isolated: packIds === undefined });
  }

  async activeProducts(): Promise<ActiveProduct[]> {
    const versions = await this.#assignedVersions(id => this.latestVersion(id));
    const out: ActiveProduct[] = [];
    for (const info of versions) {
      if (info.kind !== 'product') continue;
      const declarations = await this.declarations(info.digest);
      if (declarations?.kind === 'product') out.push({ info, product: declarations.product });
    }
    return out;
  }

  #unique(hits: readonly ActiveProduct[], what: string): ActiveProduct | null {
    if (hits.length <= 1) return hits[0] ?? null;
    const refs = hits.map((h) => packVersionKey(h.info.id, h.info.version));
    this.#report(new ConflictError(`${what} 同时属于启用中的${labelOf('pack_kind', 'product')} ${refs.join('、')}；查找按没有这个产品回答`, { fix: '停用其中一个', detail: { packs: refs } }), 'packs.product_ambiguous');
    return null;
  }

  async productNamed(name: string): Promise<ActiveProduct | null> {
    if (typeof name !== 'string' || name.trim() === '') return null;
    const key = productNameKey(name);
    return this.#unique((await this.activeProducts()).filter((a) => a.product.names.some((n) => productNameKey(n) === key)), `产品名 ${name}`);
  }

  async productWithId(id: string): Promise<ActiveProduct | null> {
    if (typeof id !== 'string' || id === '') return null;
    return this.#unique((await this.activeProducts()).filter((a) => a.product.id === id), `产品线号 ${id}`);
  }

  /** What the current version of a product pack claims; empty for other kinds or when unpublished. */
  async #claims(packId: string): Promise<Claim[]> {
    const info = await this.latestVersion(packId);
    if (info === null || info.kind !== 'product') return [];
    const declarations = await this.declarations(info.digest);
    return declarations?.kind === 'product' ? [{ id: info.id, version: info.version, product: declarations.product, inUse: true }] : [];
  }

  /** What every active product pack other than `except` claims in its current version. */
  async #activeClaims(except: string): Promise<Claim[]> {
    const out: Claim[] = [];
    for (const id of await this.#records.authorizations.packsFor(WHOLE_HUB)) {
      if (id !== except) out.push(...(await this.#claims(id)));
    }
    return out;
  }

  /** Product line ids and names (NFC, lower case, as ProductDeclaration compares them) that claims share with other packs' claims. */
  #collisions(mine: readonly Claim[], others: readonly Claim[], at: CollisionAt): PackProblem[] {
    const out: PackProblem[] = [];
    const ref = (c: Claim): string => packVersionKey(c.id, c.version);
    for (const m of mine) {
      for (const o of others) {
        if (o.id === m.id) continue;
        const fix =
          at === 'publish'
            ? `换一个产品名（或产品线号）后发布，或者请管理员先停用 ${o.id}`
            : `先停用 ${o.id}，或者改名后发布新版本`;
        if (o.product.id === m.product.id) {
          out.push(problem('product.id_collision', 'product.json', `${ref(m)} 的产品线号 ${m.product.id} 已经属于启用中的${labelOf('pack_kind', 'product')} ${ref(o)}`, fix, { field: '/id' }));
        }
        const theirs = new Map(o.product.names.map((n) => [productNameKey(n), n]));
        m.product.names.forEach((name, i) => {
          const hit = theirs.get(productNameKey(name));
          if (hit !== undefined) {
            out.push(problem('product.name_collision', 'product.json', `${ref(m)} 的产品名 ${name} 与启用中的${labelOf('pack_kind', 'product')} ${ref(o)} 的产品名 ${hit} 相同（不分大小写）`, fix, { field: `/names/${i}` }));
          }
        });
      }
    }
    return out;
  }

  #collisionError(collisions: readonly PackProblem[], lead = ''): ConflictError {
    return new ConflictError(`${lead}${collisions.map((c) => c.message).join('；')}`, { fix: collisions[0].fix, detail: { problems: collisions } });
  }

  async activate(by: Principal, packId: string, note?: string | null): Promise<AuthorizationRecord> {
    const product = labelOf('pack_kind', 'product');
    await this.#admin(by, `只有管理员可以启用${product}`);
    return this.#exclusive(PRODUCTS_LOCK, async () => {
      const info = await this.latestVersion(packId);
      if (info === null) throw new ConflictError(`包 ${packId} 没有可用的版本`, { fix: `先发布这个${product}` });
      if (info.kind !== 'product') {
        throw new ConflictError(`${packId} 是${labelOf('pack_kind', info.kind)}；只有${product}对整个 Hub 启用`, { fix: `${labelOf('pack_kind', 'workflow')}分配给用户；${labelOf('pack_kind', 'system')}实例化为资源` });
      }
      const before = this.#collisions(await this.#claims(packId), await this.#activeClaims(packId), 'activate');
      if (before.length > 0) throw this.#collisionError(before);
      const granted = await this.#records.authorizations.grant(by, { permission: 'assign', subject: WHOLE_HUB, object: packId, note });
      // Another Hub process may have activated a colliding pack or published a colliding version meanwhile: checked again
      // with this activation in place, and undone on a collision (at least one of two racing decisions sees the other).
      const after = this.#collisions(await this.#claims(packId), await this.#activeClaims(packId), 'activate');
      if (after.length > 0) {
        await this.#records.authorizations.revoke(by, { permission: 'assign', subject: WHOLE_HUB, object: packId, note: '启用的同时另一个决定造成撞名，启用撤回' });
        throw this.#collisionError(after, '启用的同时出现了撞名，启用已撤回：');
      }
      return granted;
    });
  }

  async install(by: Principal, ref: string, note?: string | null): Promise<AuthorizationRecord> {
    await this.#admin(by, '只有管理员可以安装通用 skill 包');
    if(parsePackRef(ref)?.version==null)throw new ConflictError('安装必须指定 skill 包精确版本',{fix:'使用 pack install <skill 包@版本>'});
    const info = await this.resolve(ref);
    if (info?.kind !== 'skill') throw new ConflictError('没有可安装的通用 skill 包版本', { fix: '先发布 kind=skill 的包，再按精确版本安装' });
    return this.#records.store.withTransaction(async tx=>{
      await this.#records.store.lock('skills.install',tx);
      const opened=await this.open(info.digest);
      if(opened?.declarations.kind!=='skill')throw new ConflictError('skill 包不可读取');
      const installed=await this.installedSkills();
      if(installed.length>=64&&!installed.some(pack=>pack.info.id===info.id))throw new ConflictError('安装 skill 包超过运行锁的 64 包上限',{fix:'先卸载不再需要的 skill 包，再安装'});
      const occupied=new Set([...defaultParsers().map(p=>p.id+'@'+p.version),...(await this.installedSkills()).filter(p=>p.info.id!==info.id).flatMap(p=>p.declarations.kind==='skill'?p.declarations.skill.parsers.map(row=>row.parser):[])]);
      for(const parser of opened.declarations.skill.parsers)if(occupied.has(parser.parser))throw new ConflictError('已安装 skill 包重复声明解析器 '+parser.parser,{fix:'先卸载冲突 skill 包，再安装唯一声明者'});
      for(const dep of opened.info.manifest.dependencies??[])if(!(await this.installedSkills()).some(p=>p.info.id===dep.pack&&(dep.version===undefined||dep.version===p.info.version)))throw new ConflictError('缺少 skill 包依赖 '+dep.pack,{fix:'先安装声明的依赖版本'});
      return this.#records.authorizations.grant(by,{permission:'assign',subject:WHOLE_HUB,object:info.id,bound:info.digest,note},tx);
    });
  }

  async uninstall(by: Principal, packId: string, note?: string | null): Promise<AuthorizationRecord> {
    await this.#admin(by,'只有管理员可以卸载通用 skill 包');
    if(await this.#kindOf(packId)!=='skill')throw new ConflictError('这不是通用 skill 包',{fix:'指定已发布的通用 skill 包'});
    return this.#records.authorizations.revoke(by,{permission:'assign',subject:WHOLE_HUB,object:packId,note});
  }

  async installedVersions(packIds?: readonly string[]): Promise<PackVersionInfo[]> {
    const versions = await this.#assignedVersions(async id => {
      const decision = await this.#records.authorizations.latest('assign', WHOLE_HUB, id);
      if (!decision || decision.body.revoked || !decision.body.bound) return null;
      return this.byDigest(decision.body.bound);
    }, packIds);
    return versions.filter((info) => info.kind === 'skill' && !info.withdrawn);
  }

  async installedSkills(): Promise<OpenedPack[]> {
    const out: OpenedPack[] = [];
    for (const info of await this.installedVersions()) out.push(await this.#openVersion(info));
    return out;
  }

  async deactivate(by: Principal, packId: string, note?: string | null): Promise<AuthorizationRecord> {
    return this.#records.authorizations.revoke(by, { permission: 'assign', subject: WHOLE_HUB, object: packId, note });
  }

  async transferOwner(by: Principal, packId: string, toUserId: string, reason?: string | null): Promise<AuthorizationRecord> {
    const admin = await this.#admin(by, '只有管理员可以转移包所有者');
    const parsed = parsePackRef(packId);
    if (parsed === null || parsed.version !== null) {
      throw new ConflictError(`包号 ${packId} 格式无效`, { fix: '请提供不带版本号的团队包号' });
    }
    const target = await this.#records.principals.get(toUserId);
    if (target === null || target.disabled || target.deleted_at) {
      throw new ConflictError('目标用户不存在、已停用或已注销', { fix: '请选择在职有效的 Hub 账号' });
    }
    return this.#records.store.withTransaction(async (tx) => {
      await this.#records.store.lock(`pack.publish:${packId}`, tx);
      return this.#records.authorizations.transferPackOwnership(admin, packId, target.id, reason ?? null, tx);
    });
  }

  async assignments(by: Principal): Promise<AssignmentInfo[]> {
    const account = await this.account(by);
    if (account === null) return [];
    const authorizations = this.#records.authorizations;
    const out: AssignmentInfo[] = [];
    for (const pack of await this.#packIds()) {
      const users = account.role === 'admin' ? await authorizations.usersOf(pack) : (await authorizations.canUse(account.id, pack)) ? [account.id] : [];
      for (const user of users) {
        if (user === WHOLE_HUB) continue;
        const record = await authorizations.latest('assign', user, pack);
        if (record === null) continue;
        out.push({ user, pack, decided_by: record.body.decided_by, decided_at: record.body.decided_at, expires_at: record.body.expires_at, record: record.digest });
      }
    }
    return out;
  }

  async usersOf(packId: string): Promise<string[]> {
    return (await this.#records.authorizations.usersOf(packId)).filter((u) => u !== WHOLE_HUB);
  }

  async usersOfMany(packIds:readonly string[]):Promise<Map<string,string[]>>{
    const auth=this.#records.authorizations;
    const rows=auth.usersOfMany?await auth.usersOfMany(packIds):new Map(await Promise.all(packIds.map(async id=>[id,await auth.usersOf(id)] as const)));
    return new Map([...rows].map(([id,users])=>[id,users.filter(user=>user!==WHOLE_HUB)]));
  }

  /** An enabled administrator may use every workflow in use without an assignment (R01 R[1]). */
  async #usesEveryWorkflow(userId: string): Promise<boolean> {
    const account = await this.#records.principals.get(userId);
    return account !== null && !account.disabled && !account.deleted_at && account.role === 'admin';
  }

  async packsFor(userId: string, packIds?: readonly string[]): Promise<string[]> {
    const assigned = (await this.#records.authorizations.packsFor(userId)).filter((id) => packIds === undefined || packIds.includes(id));
    if (userId === WHOLE_HUB || !(await this.#usesEveryWorkflow(userId))) return assigned;
    return [...new Set([...assigned, ...(await this.#workflowsInUse(packIds))])].sort();
  }

  async canUse(userId: string, packId: string): Promise<boolean> {
    return (await this.usable(userId, [packId])).has(packId);
  }

  async usable(userId: string, packIds: readonly string[]): Promise<Set<string>> {
    return withReadScope(async () => {
      const account = await this.#records.principals.get(userId);
      if (account === null || account.disabled || account.deleted_at) return new Set<string>();
      const ids = [...new Set(packIds)];
      const kinds = new Map(await Promise.all(ids.map(async (id) => [id, (await this.latestVersion(id))?.kind ?? null] as const)));
      const everyWorkflow = await this.#usesEveryWorkflow(userId), assigned = new Set(await this.#records.authorizations.packsFor(userId));
      // A skill is installed for the whole Hub and assigned to nobody: an assignment of one gives nothing.
      const installed = new Set((await this.installedVersions(ids.filter((id) => kinds.get(id) === 'skill'))).map((info) => info.id));
      return new Set(ids.filter((id) => (kinds.get(id) === 'skill' ? installed.has(id) : assigned.has(id) || everyWorkflow && kinds.get(id) === 'workflow')));
    });
  }

  async unassignedWorkflows(userId: string): Promise<string[]> {
    return withReadScope(async () => {
      if (await this.#usesEveryWorkflow(userId)) return [];
      const assigned = new Set(await this.#records.authorizations.packsFor(userId));
      return (await this.#workflowsInUse()).filter((id) => !assigned.has(id));
    });
  }

  // ---------------------------------------------------------------- reading published versions

  async declarations(digest: string): Promise<PackDeclarations | null> {
    const cached = this.#declarationCache.get(digest);
    if (cached !== undefined) return cached;
    const record = await this.#recordByDigest(digest);
    if (record === null) return null;
    const files = new Map<string, Uint8Array>();
    for (const entry of record.body.manifest.files) {
      if (!DECLARATION_FILES[record.body.kind].includes(entry.path)) continue;
      const bytes = await this.#records.objects.get(entry.sha256);
      if (bytes === null) throw new IntegrityError(`包文件 ${entry.path} 的原件缺失；请从备份恢复`, { detail: { digest, path: entry.path } });
      files.set(entry.path, bytes);
    }
    let declarations: PackDeclarations;
    try { declarations = parseDeclarations(record.body.kind, files); } catch (error) {
      // A version published before model 97 whose declarations hold a retired word: say which version, and what to do.
      const at = error instanceof IntegrityError && typeof error.detail.path === 'string' ? error.detail.path : null;
      const bytes = at === null ? undefined : files.get(at);
      let where: string | null = null;
      if (at !== null && bytes !== undefined) { try { where = retiredVocabularyInPackFile(at, JSON.parse(new TextDecoder().decode(bytes))); } catch { where = null; } }
      if (where === null) throw error;
      const text = outOfDateText(`${record.body.pack}@${record.body.version}`, where, null);
      const refusal = new IntegrityError(text.message, { fix: text.fix, detail: { pack_out_of_date: true, pack: record.body.pack, version: record.body.version, digest, path: at } });
      try { this.#options.onError?.(refusal, 'packs.out_of_date'); } catch { /* the log must not change the answer */ }
      throw refusal;
    }
    // The English first: a call that finds the declarations in the cache has their sentences in English too.
    await this.#readEnglish(record.body);
    this.#declarationCache.set(digest, declarations);
    return declarations;
  }

  /** The English of a version's sentences is for showing: a version whose table cannot be read is used as it is, and its sentences stay Chinese. */
  async #readEnglish(version: PackVersionBody): Promise<void> {
    const entry = this.#options.onEnglish === undefined ? undefined : version.manifest.files.find((file) => file.path === PACK_ENGLISH);
    if (entry === undefined) return;
    try {
      const bytes = await this.#records.objects.get(entry.sha256);
      if (bytes !== null) this.#options.onEnglish!(version.pack, PackEnglish.parse(JSON.parse(new TextDecoder().decode(bytes))).sentences);
    } catch (error) {
      try { this.#options.onError?.(error, 'packs.english'); } catch { /* the log must not change the answer */ }
    }
  }

  async #extraction(record: StoredRecord<PackVersionBody>): Promise<Extraction> {
    const objects = this.#records.objects;
    return this.#extractor.extract(record.body.digest, async () => ({ manifest: record.body.manifest, read: (sha256) => objects.get(sha256) }));
  }

  async extractPack(digest: string): Promise<string> {
    const record = await this.#recordByDigest(digest);
    if (record === null) throw new ConflictError('没有这个包版本', { detail: { digest } });
    return (await this.#extraction(record)).directory;
  }

  async open(digest: string): Promise<OpenedPack | null> {
    const info = await this.byDigest(digest);
    return info === null ? null : this.#openVersion(info);
  }

  async #openVersion(info: PackVersionInfo): Promise<OpenedPack> {
    const { digest } = info;
    const record = (await this.#recordByDigest(digest)) as StoredRecord<PackVersionBody>;
    const extraction = await this.#extraction(record);
    const declarations = (await this.declarations(digest)) as PackDeclarations;
    return {
      info,
      handle: { id: info.id, version: info.version, digest, kind: info.kind, directory: extraction.directory },
      declarations,
      readJson: packJsonReader(extraction.directory, record.body.manifest, digest),
    };
  }

  // ---------------------------------------------------------------- publication

  async publish(owner: Principal, directory: string, options:{answerRequests?:readonly string[]}={}): Promise<PublishOutcome> {
    const outcome = await this.#publication(owner, directory, options, false);
    if (!outcome.ok || 'created' in outcome) return outcome;
    throw new Error('a publication ended as a check');
  }

  async check(owner: Principal, directory: string, options:{answerRequests?:readonly string[];deferCredentials?:boolean;stagedSkills?:ReadonlyMap<string,EmbeddedSkill>}={}): Promise<PublishCheck> {
    const outcome = await this.#publication(owner, directory, options, true);
    if (!outcome.ok || !('created' in outcome)) return outcome;
    throw new Error('a check ended as a publication');
  }

  /**
   * Publication and its check share every step up to the first write: a check (`dryRun`) runs every refusal, the product
   * variable names under their locks included, and stops before the bytes, the pack_version record and the decision.
   */
  async #publication(owner: Principal, directory: string, options:{answerRequests?:readonly string[];deferCredentials?:boolean;stagedSkills?:ReadonlyMap<string,EmbeddedSkill>}, dryRun: boolean): Promise<PublishOutcome | PublishCheck> {
    const refuse = (problems: PackProblem[], report: PublishReport | null = null): PublishOutcome => ({ ok: false, problems, report });
    const account = await this.account(owner);
    if (account === null) return refuse([problem('publish.account', '.', '发布人不是有效的 Hub 账号（不存在或已停用）', '用有效的账号发布')]);
    if (!(await this.#records.authorizations.canPublish(account.id))) return refuse([problem('publish.no_right', '.', `${account.name} 没有发布权`, '请管理员授予发布权（B04）')]);
    const read = await readPackDirectory(directory, { limits: this.#options.limits });
    if (!read.ok) return refuse(read.problems);
    const { manifest, digest } = read.pack;
    const answers=[...new Set(options.answerRequests??[])];
    const requests=createRequestService(this.#records,this.#now);
    const checked = async (report: PublishReport, existing: PackVersionInfo | null): Promise<PublishCheck> => ({ ok: true, manifest, digest, existing, current: await this.latestVersion(manifest.id), report });
    const outcome=await this.#exclusive(manifest.id, async ():Promise<PublishOutcome | PublishCheck> => {
      const authorizations = this.#records.authorizations;
      const currentOwner = await authorizations.ownerOf(manifest.id);
      if (currentOwner !== null && currentOwner !== account.id && account.role !== 'admin') {
        return refuse([problem('publish.not_owner', 'pack.json', `包 ${manifest.id} 的所有者是另一位用户；新版本只能由所有者或管理员发布`, '用自己的包号发布，或者请所有者或管理员发布新版本', { field: '/id' })]);
      }
      const current = await this.latestVersion(manifest.id);
      const oldDigest = current?.digest ?? null;
      const earlier = current !== null && current.version === manifest.version ? current : null;
      for(const id of answers){
        const request=await requests.inspect(id);
        const previous=request?.pack_digest?await this.byDigest(request.pack_digest):null;
        const linked=request?.run?(await this.#records.store.find<{pack_space?:string}>({kind:'run',key:'runs.id',value:request.run,limit:1})).items[0]:null;
        if(linked?.body.pack_space&&linked.body.pack_space!=='team')return refuse([problem('publish.answer_request','pack.json','团队发布不能回答个人空间的修复请求','在原个人空间发布修复版本，并保持原请求的空间范围')]);
        if(!request||request.kind!=='repair'||request.audience!==account.id||!previous||previous.id!==manifest.id||previous.owner!==account.id||request.pack_digest===digest||request.answered_by!==null&&request.answered_by!==earlier?.record)return refuse([problem('publish.answer_request','pack.json','指定请求对发布人不可用，或不属于这个包的待修复版本','给出发给本包作者的修复请求摘要；重试已有作答时使用相同版本')]);
      }

      if (earlier !== null) {
        if (earlier.digest === digest) return dryRun ? checked(earlier.report, earlier) : { ok: true, created: false, version: earlier, report: earlier.report };
        return refuse([problem('publish.version_reused', 'pack.json', `${packVersionKey(manifest.id, manifest.version)} 已经以另一份内容发布过；发布过的版本不再改变`, '改大版本号后发布', { field: '/version' })]);
      }
      const decided = (await authorizations.history({ permission: 'publish', object: packVersionKey(manifest.id, manifest.version), limit: 50 })).items.find((d) => !d.body.revoked && d.body.bound !== null);
      if (decided !== undefined && decided.body.bound !== digest) {
        return refuse([problem('publish.version_reused', 'pack.json', `${packVersionKey(manifest.id, manifest.version)} 已经以另一份内容发布过；发布过的版本不再改变`, '改大版本号后发布', { field: '/version' })]);
      }
      const kind = await this.#kindOf(manifest.id);
      if (kind !== null && kind !== manifest.kind) {
        return refuse([problem('publish.kind_changed', 'pack.json', `包 ${manifest.id} 已发布的版本是${labelOf('pack_kind', kind)}，这一版写的是${labelOf('pack_kind', manifest.kind)}`, '种类不能改；换一个包号发布', { field: '/kind' })]);
      }
      const validation = await validatePack(read.pack, {
        policy: this.#options.policy,
        deferCredentials: dryRun && options.deferCredentials,
      });
      if (!validation.ok) return refuse(validation.problems);
      if (manifest.dependencies?.some((dep) => dep.space)) {
        return refuse([problem('publish.personal_dependency', 'pack.json', '团队发布不能依赖个人空间中的通用 skill', '先将依赖发布并安装到团队，再移除依赖的个人空间限定')]);
      }
      const embedded = await embeddedProblems(
        manifest,
        async (pack, version) =>
          (dryRun ? options.stagedSkills?.get(packVersionKey(pack, version)) : undefined) ??
          this.embeddedSkill(pack, version),
      );
      if (embedded.length) return refuse(embedded);
      // validatePack refuses these too; nothing below may run for a version no reference can name.
      const unnamable = versionProblems(manifest);
      if (unnamable.length > 0) return refuse(unnamable);
      const pack = validation.pack;

      let staged: StagedTree | null = null;
      try {
        if (needsSandbox(pack)) staged = await this.#extractor.stage(digest, read.pack.manifestBytes, read.pack.files.map((f) => ({ path: f.path, bytes: f.bytes })));
        const report = await (this.#options.publishCheck ?? runPublishCheck)({ pack, packDir: staged?.directory ?? null, sandbox: this.#options.sandbox, onError: this.#options.onError });
        report.warnings.unshift(...pack.warnings);
        const refusals = refusalsOf(report, pack);
        if (refusals.length > 0) return refuse(refusals, report);

        const store = async (): Promise<PublishOutcome | PublishCheck> => {
          // Immutable bytes may precede the decision. Name ownership and publication become visible together.
          const product = pack.declarations.kind==='product' ? pack.declarations.product : null;
          const committed = await this.#records.store.withTransaction(async tx => {
          await this.#records.store.lock('pack.publish:' + manifest.id, tx);
          const currentPub = await authorizations.currentPublication(manifest.id, tx);
          const activeDigest = currentPub?.body.bound ?? oldDigest;
          if (currentPub !== null || oldDigest !== null) {
            const active = await findActiveCompile(this.#records, manifest.id, manifest.kind, activeDigest, this.#now(), tx, this.#options.heldLeases);
            if (active !== null) {
              return refuse([problem(
                'publish.compiling',
                'pack.json',
                `${active.runnerName} 正在用包 ${manifest.id} 编译（运行 ${active.run}，开始于 ${active.startedAt}），暂时不能覆盖发布`,
                active.booked
                  ? `等 ${active.runnerName} 的编译运行 ${active.run} 结束后再重新发布；它占用的测试环境释放以后（本人释放，或有权使用这套环境的人强制释放），这次编译就算结束`
                  : `等 ${active.runnerName} 的编译运行 ${active.run} 结束后再重新发布${active.due === null ? '' : `；它最晚在 ${active.due} 到期`}`,
                { field: '/id' },
              )], report);
            }
          }
          if(product){
            if(product.variables?.length && !this.#options.variableNameAvailable)return refuse([problem('variables.port_missing','product.json','产品变量的部署名字检查端口未接线','请管理员修正装配端口后重新发布')],report);
            await this.#records.store.lock('pack-products',tx);
            for(const name of [...(product.variables??[])].map(v=>v.name).sort())await this.#records.store.lock('variable-name:'+name,tx);
            const previous=await this.variableDeclarations(tx);
            for(const variable of product.variables??[]){
              const claims=previous.filter(p=>p.product.variables?.some(v=>v.name===variable.name));
              if(claims.some(c=>c.pack!==manifest.id) || (claims.length===0 && !(await this.#options.variableNameAvailable?.(variable.name,tx)))) return refuse([problem('variables.unavailable','product.json','名字不可用','换一个变量名字')],report);
              if(claims.some(c=>c.product.variables?.some(v=>v.name===variable.name && canonicalize(v.schema)!==canonicalize(variable.schema)))) return refuse([problem('variables.schema_changed','product.json',`变量 ${variable.name} 的模式和已发布版本不同`,'模式要改请换一个变量名字')],report);
            }
          }
          // A check ends here: every refusal above ran under the publication's locks, and nothing below is written.
          if (dryRun) return null;
          for (const file of read.pack.files) await this.#records.objects.put(file.bytes, mediaTypeOf(file.path));
          await this.#records.objects.put(read.pack.manifestBytes, 'application/json');
          const body: PackVersionBody = {
            pack: manifest.id,
            version: manifest.version,
            kind: manifest.kind,
            digest,
            title: manifest.title,
            description: manifest.description,
            manifest,
            publisher: account.id,
            report,
          };
          if ((await this.#recordByDigest(digest)) === null) {
            await this.#records.store.put<PackVersionBody>({
              kind: 'pack_version',
              schema: PACK_VERSION_SCHEMA,
              provenance: 'declared',
              body,
              created_at: this.#now().toISOString(),
              index: [
                { key: 'pack.id', value: manifest.id },
                { key: 'pack.version', value: packVersionKey(manifest.id, manifest.version) },
                { key: 'pack.digest', value: digest },
                { key: 'pack.kind', value: manifest.kind },
              ],
            });
          }
          try {
            await authorizations.grant(owner, { permission: 'publish', subject: account.id, object: packVersionKey(manifest.id, manifest.version), bound: digest }, tx);
          } catch (error) {
            if (error instanceof RecordsError && !(error instanceof IntegrityError)) return refuse([problem('publish.refused', 'pack.json', `发布被拒绝：${error.message}`, error.fix ?? '检查发布权和包的所有者')], report);
            throw error;
          }
          return null;
          });
          if(committed!==null)return committed;
          if(dryRun)return checked(report,null);
          if(staged!==null){await staged.promote();staged=null;}
          const version=await this.getVersion(manifest.id,manifest.version);
          if(version===null)throw new IntegrityError('发布之后读不到这个版本');
          return {ok:true,created:true,version,report};
        };

        const cleanupReplacedDigest = async (): Promise<void> => {
          if (oldDigest === null || oldDigest === digest) return;
          this.#recordCache.delete(oldDigest);
          this.#declarationCache.delete(oldDigest);
          const stillUsed = (await this.listPacks()).some((p) => p.id !== manifest.id && p.versions.some((v) => v.digest === oldDigest));
          if (!stillUsed) await removeTree(this.#extractor.directoryOf(oldDigest)).catch(() => undefined);
        };

        if (manifest.kind !== 'product') {
          const outcome = await store();
          if (!dryRun && outcome.ok && 'created' in outcome && outcome.created) await cleanupReplacedDigest();
          return outcome;
        }
        // Each product pack keeps a single current version, so publish only checks its claim against active product packs.
        const product = (pack.declarations as ProductDeclarations).product;
        return await this.#exclusive(PRODUCTS_LOCK, async () => {
          const claim: Claim = { id: manifest.id, version: manifest.version, product, inUse: true };
          const colliding = async (): Promise<PackProblem[]> =>
            (await authorizations.isActive('assign', WHOLE_HUB, manifest.id)) ? this.#collisions([claim], await this.#activeClaims(manifest.id), 'publish') : [];
          const before = await colliding();
          if (before.length > 0) return refuse(before, report);
          const outcome = await store();
          if (dryRun || !outcome.ok || !('created' in outcome) || !outcome.created) return outcome;
          // As for activation: another Hub process may have activated a colliding pack (or this one) meanwhile. The owner's
          // publication is then withdrawn again, and its version number stays used.
          const after = await colliding();
          if (after.length === 0) {
            await cleanupReplacedDigest();
            return outcome;
          }
          const key = packVersionKey(manifest.id, manifest.version);
          await authorizations.revoke(owner, { permission: 'publish', subject: account.id, object: key, note: '发布的同时另一个决定造成撞名，发布撤回' });
          return refuse(
            [...after, problem('publish.withdrawn', 'pack.json', `${key} 发布的同时出现了撞名，发布已撤回；这个版本号不再使用`, '改掉撞名的产品名或产品线号，用更大的版本号发布', { field: '/version' })],
            report,
          );
        });
      } finally {
        if (staged !== null) await (staged as StagedTree).discard();
      }
    });
    if(!dryRun&&outcome.ok&&'created' in outcome)try{for(const id of answers)await requests.answer(id,outcome.version.record);}
    catch(error){this.#report(error,'request answer after publication');throw new RecordsError('包版本已发布，但请求作答尚未全部保存',{cause:error,fix:error instanceof RecordsError&&error.fix?error.fix:'对同一目录和版本原样重试 pack publish，并保留全部 --answer-request 参数；不会重新发布版本'});}
    return outcome;
  }
}

export function createPackRegistry(options: PackRegistryOptions): PackRegistry {
  return new Registry(options);
}
