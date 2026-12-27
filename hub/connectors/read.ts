import { secretVersionKey } from './secret-version.ts';
// The read plugins (D01 R[1], R[2]; B02; B05). executeRead plans the requests of one read with the system pack's planner
// function (sandboxed, pure, called again with the responses so far, at most five rounds, until it answers done) or with the
// read's one declared request; sends them through the resource's HttpSource (allow-list, login once per expiry); stores
// EVERY response body as a source artifact the moment it is complete, before anything interprets it; runs the projection
// function (sandboxed) to derive artifacts such as `content` and `meta`; and stores a read manifest, the B05 action record
// of the read. Nested reads (another external object the planner needs, such as the folder tree above a document) are served
// from a cache per resource configuration, pack, reader and object until they expire or the planner asks for a refresh once;
// top-level reads only refresh an entry a nested read made, and the cache is bounded by bytes. A cache entry is served only
// while every record its read stored or used is held from functions exactly as it was, under the reader's effective tier.
// Read tier (B02 R[4]): an answer whose effective tier is retain_only (a credential hit no acceptance covers in any record
// of the same bytes, or the echo of a credential value the Hub sent, which this engine stores at retain_only itself)
// reaches no function: its view has no json, text or model and `ok: false` (SOURCE_CREDENTIAL); as the original it fails
// the read, whose caller learns only that the object exists and awaits review unless it was an echo (D05 R[3]). A derived
// artifact held the same way gives nested readers no content. A planned request that
// would carry a sent credential value is refused.
// Visibility of what a read stores (B02 R[3], D01 R[4]; milestone 1 has shared service credentials only): the reader and
// admins, never shareable.
import { adminCommand, readExit, secretNamesOf } from './read-exit.ts';
import {readRetryDelay,READ_TRANSPORT_RETRIES,READ_RETRY_WAIT_MS,type ReadRetry} from './read-retry.ts';
import { SANDBOX_ERRORS, SandboxError } from '../rules/api.ts';
import { parseDocument, type ParserRegistry } from '../refs/api.ts';
import { type ExternalArtifact, type ExternalReadContext, type ExternalReadHttpMeta, type ExternalRedirect, type PackHandle } from '../ports.ts';
import type { Artifacts, CompiledMasking, Principal, Principals, RecordStore, SourceArtifact, Visibility } from '../records/api.ts';
import { SOURCE_ABSENCE_GENERATOR, canonicalBytes, sha256Hex, scanForCredentials } from '../records/api.ts';
import type {Coverage} from '../../contracts/src/common.ts';
import { labelOf } from '../../contracts/generated/vocabulary.ts';
import { RunId } from '../../contracts/src/common.ts';
import { ExternalObjectId } from '../../contracts/src/reference.ts';
import {
  MAX_NESTED_READS,
  MAX_READ_ROUNDS,
  DEFAULT_READ_REQUESTS,
  ReadManifest,
  ReadPlanOutput,
  ReadProjectionOutput,
  SourceAbsent,
  SourcePendingReview,
  type NestedRead,
  type PlannedRequest,
  type ReadDeclaration,
  type ReadRequestEntry,
  type ReadResponse,
  type ReadSubject,
  type ResourceRecord,
  type RouteDeclaration,
  type SystemProfile,
} from '../../contracts/src/resources.ts';
import { CONNECTOR_ERRORS, ConnectorError, FATAL_READ_ERRORS, asConnectorError, isConnectorErrorCode, type ConnectorErrorCode } from './errors.ts';
import { decodeText, maskAnswer, type ConnectorLog, type HttpExchange, type HttpReply, type HttpSource } from './http.ts';
import type { LoginManager, StaticCredential, StaticHeader } from './login.ts';
import type { Redactor } from './redact.ts';
import { MAX_PATH, buildPath, type CompiledRoute } from './routes.ts';

/** Runs one pack function in the sandbox and returns its JSON output (tests may wrap it). */
export type PackFunctionRunner = (target: { packDir: string; module: string; export?: string }, input: unknown, kind: 'plan' | 'project') => Promise<unknown>;

/** Everything the engine needs of one enabled resource. */
export interface ResourceRuntime {
  variables?: import('../../contracts/src/variables.ts').VariableUse[];
  dependencies?: string[];
  gate?: import('./credential-stop.ts').CredentialStop|null;
  resource: ResourceRecord;
  /** Digest of the authorization record that put the definition in force. */
  decision: string;
  pack: PackHandle;
  profile: SystemProfile;
  routes: CompiledRoute[];
  http: HttpSource;
  /** The login of a login_token profile, or null. */
  login: LoginManager | null;
  /** The header credential of a static_header profile, or null. */
  credential: StaticCredential | null;
}

export interface ReadArgs {
  /** The key of the external object: the part after `system:type:`. */
  id: string;
  /** A revision asked for; the read fails when it observes another. */
  revision?: string | null;
  /** Extra arguments handed to the read functions as input.args. */
  args?: Record<string, unknown>;
}

export type ReadOutcome =
  | {
      ok: true;
      external: string;
      revision: string | null;
      artifacts: ExternalArtifact[];
      /** Digest of the read manifest record. */
      manifest: string;
      /** The content artifact parsed (JSON) or as text; the original when there is none. */
      content: unknown;
      meta: unknown;
      coverage:Coverage;
      absent?:SourceAbsent;
      http_meta?: ExternalReadHttpMeta;
    }
  | { ok: false; external: string; code: ConnectorErrorCode; reason: string; message?:string; disclosable?:boolean; manifest: string | null;retry?:ReadRetry;redirect?:ExternalRedirect };

export interface ReadEngineOptions {
  readRetrySleep?:(ms:number)=>Promise<void>;
  store: RecordStore;
  artifacts: Artifacts;
  principals: Principals;
  parsers: ParserRegistry;
  callFunction: PackFunctionRunner;
  /** The enabled resources whose profile declares an external type (resolution for nested reads). */
  resolve: (type: string, context?: ExternalReadContext) => Promise<{ runtime: ResourceRuntime; read: ReadDeclaration }[]>;
  redactor: Redactor;
  now: () => Date;
  log?: ConnectorLog;
  /** How long a nested read is served from the cache, default one hour. */
  nestedCacheMs?: number;
  /** Bytes of stored artifacts the nested-read cache keeps at most, default 64 MiB. */
  nestedCacheBytes?: number;
  /** The masking dictionary in force (B02 R[11]); absent where no dictionary is kept, and then nothing is replaced. */
  masking?: () => Promise<{ masking: CompiledMasking; dictionary: string | null }>;
}

export const COMPONENT = 'connectors@1';
/** Depth of nested reads: a read may ask for reads that ask for none. */
const MAX_DEPTH = 1;
const DEFAULT_READ_BYTES = 256 * 1024 * 1024;
const MAX_GENERATED_INPUTS = 200;
const MAX_CACHED_READS = 500;
const DEFAULT_CACHE_BYTES = 64 * 1024 * 1024;
const JSON_MEDIA = /^application\/(?:[a-z0-9.+-]*\+)?json\s*(?:;|$)/i;
const RETAIN_ONLY = 'retain_only' as const;

interface ResponseState {
  failure?:ConnectorError;
  view: ReadResponse;
  url: string | null;
  artifact: SourceArtifact | null;
  /** No function may have the stored answer under the reader's effective read tier (B02 R[4]). */
  held?: boolean;
  /** The answer as it came, when `artifact` is what was generated from it because it is held. */
  received?: SourceArtifact;
}

/**
 * A stored answer, whether the engine itself kept it retain_only because it echoes a credential value the Hub sent, and
 * whether no function may have it under the reader's effective read tier: every record of the bytes decides, not only the
 * one this read wrote (B02 R[4]).
 */
interface Stored {
  artifact: SourceArtifact;
  echoed: boolean;
  held: boolean;
}

/** A path as a manifest entry records it: as sent, or for a longer refused one its start and the digest of the whole. */
function entryPath(path: string): string {
  if (path.length <= MAX_PATH) return path;
  return `${path.slice(0, MAX_PATH - 80)}…sha256:${sha256Hex(path)}`;
}

/** The sandbox did not run the function, or the function ran out of its time by the clock, which a busy machine brings about too. A limit of processor time is the function's own. */
const notTheFunction = (error: unknown): error is SandboxError => error instanceof SandboxError && (error.code === 'SANDBOX_UNAVAILABLE' || error.code === 'SANDBOX_TIMEOUT' && error.detail.limit === 'time');

/** Whether a failed request still shows that the source accepted the token for authentication (it answered otherwise than 401). */
function judged(error: ConnectorError): boolean {
  const status = error.detail.status;
  return typeof status === 'number' && ((status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 401));
}

interface NestedState {
  view: NestedRead;
  manifest: string | null;
  artifacts: SourceArtifact[];
}

interface CacheEntry {
  at: number;
  bytes: number;
  outcome: Extract<ReadOutcome, { ok: true }>;
}

/** `system:type:key[@revision]` split, or null when it is not an external object identity. */
export const MAX_EXTERNAL_ID_BYTES = 900;
export function externalSizeReason(id: string): string | null {
  const bytes = Buffer.byteLength(id, 'utf8');
  return bytes > MAX_EXTERNAL_ID_BYTES ? `外部对象标识是 ${bytes} 字节，超过 ${MAX_EXTERNAL_ID_BYTES} 字节上限；缩短读取键后重读` : null;
}

/** The most of a key a refusal repeats: the whole key is in the manifest and the administrator's reason. */
const MAX_KEY_SHOWN = 60;

/**
 * What a caller is told when the key does not fit the pack's own description of its keys (ReadDeclaration.key_description): which
 * object type, the key as given, that nothing was sent and the pack's words for a valid key. The key is the caller's own input;
 * no host, credential or content of the system is in it.
 */
export function readKeyRefusal(subject: ReadSubject, description: string, redactor: Pick<Redactor, 'text'>): string {
  const key = [...subject.key];
  const shown = key.length > MAX_KEY_SHOWN ? `${key.slice(0, MAX_KEY_SHOWN).join('')}…` : subject.key;
  return redactor.text(`外部对象 ${subject.system}:${subject.type}:${shown} 的键不符合这类对象的写法，没有向业务系统发出任何请求。这类对象的键：${description}`);
}

export function parseExternal(id: string): ReadSubject | null {
  const subject = externalShape(id);
  return subject === null || externalSizeReason(id) !== null ? null : subject;
}

/** Routing may admit a shape-valid oversized id so read() can report the actual byte failure. */
export function externalRoutingType(id: string): string | null {
  const parsed = externalShape(id);
  return parsed === null ? null : `${parsed.system}:${parsed.type}`;
}

function externalShape(id: string): ReadSubject | null {
  if (!ExternalObjectId.safeParse(id).success) return null;
  const first = id.indexOf(':');
  const second = id.indexOf(':', first + 1);
  const rest = id.slice(second + 1);
  const at = rest.indexOf('@');
  const key = at < 0 ? rest : rest.slice(0, at);
  const revision = at < 0 ? null : rest.slice(at + 1);
  const system = id.slice(0, first);
  const type = id.slice(first + 1, second);
  return { id: `${system}:${type}:${key}`, system, type, key, revision };
}

function indexValue(value: string): string {
  return Buffer.byteLength(value, 'utf8') <= MAX_EXTERNAL_ID_BYTES ? value : `sha256:${sha256Hex(value)}`;
}

function fillId(value: unknown, key: string, depth = 0): unknown {
  if (depth > 32) throw new ConnectorError('PROFILE_INVALID', '声明的请求体嵌套太深');
  if (typeof value === 'string') return value.replaceAll('{id}', key);
  if (Array.isArray(value)) return value.map((item) => fillId(item, key, depth + 1));
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillId(v, key, depth + 1)]));
  return value;
}

function stringMap(value: Record<string, string> | undefined, key: string): Record<string, string> | undefined {
  return value === undefined ? undefined : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v.replaceAll('{id}', key)]));
}

/** What a function is told of a request that failed for a credential or login reason (D05 R[3], decision 112). */
const NEUTRAL_PHASE_MESSAGE = '应答对当前账户不可用（原因只记在管理员记录里）';
const NEUTRAL_CODE = 'SOURCE_UNAVAILABLE';

function zodProblem(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `/${issue.path.map(String).join('/')}: ${issue.message}`)
    .join('; ');
}

function majorOf(version: string): string {
  return version.split('.')[0] ?? '0';
}

/** The value of a stored artifact for the read functions: JSON when its media type says so, else text. */
function valueOf(bytes: Uint8Array, mediaType: string): unknown {
  const text = decodeText(bytes, mediaType);
  if (JSON_MEDIA.test(mediaType)) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * The members at some JSON Pointers, at the same places. Only members of objects: a position in an array names no fixed part.
 * Members are defined, not assigned, so a pointer through __proto__ stays a member of the result.
 */
export function partsAt(value: unknown, pointers: readonly string[]): Record<string, unknown> {
  const parts: Record<string, unknown> = {};
  const member = (at: Record<string, unknown>, key: string, item: unknown): void => void Object.defineProperty(at, key, { value: item, enumerable: true, writable: true, configurable: true });
  for (const pointer of pointers) {
    const tokens = pointer.slice(1).split('/').map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'));
    const found = tokens.reduce<unknown>((at, token) => (typeof at === 'object' && at !== null && !Array.isArray(at) && Object.hasOwn(at, token) ? (at as Record<string, unknown>)[token] : undefined), value);
    if (found === undefined) continue;
    let at = parts;
    for (const token of tokens.slice(0, -1)) {
      if (!Object.hasOwn(at, token)) member(at, token, {});
      at = at[token] as Record<string, unknown>;
    }
    member(at, tokens.at(-1)!, found);
  }
  return parts;
}

export class ReadEngine {
  // Only the internal reason channel consumed by administrator notes carries pack diagnostics.
  // Never add them to read manifests, artifacts or the public tool answer.
  readonly #adminReasons = new WeakMap<ConnectorError, string>();
  readonly #o: ReadEngineOptions;
  readonly #cache = new Map<string, CacheEntry>();
  /**
   * Every record a successful read stored or used (answers, derived artifacts, nested artifacts) and whether it was held
   * from the functions then: what a cache hit rechecks.
   */
  readonly #used = new WeakMap<object, { artifact: SourceArtifact; held: boolean }[]>();
  #cacheBytes = 0;

  constructor(options: ReadEngineOptions) {
    this.#o = options;
  }

  /** Forgets every cached nested read. */
  clearCache(): void {
    this.#cache.clear();
    this.#cacheBytes = 0;
  }

  /** One read of one external object through one resource. Never throws: a failure is an outcome with a reason. */
  async execute(runtime: ResourceRuntime, read: ReadDeclaration, args: ReadArgs, context: ExternalReadContext): Promise<ReadOutcome> {
    const external = `${read.external}:${String(args?.id)}${args?.revision ? `@${args.revision}` : ''}`;
    const sizeReason = externalSizeReason(external);
    if (sizeReason !== null) return { ok: false, external, code: 'PLAN_INVALID', reason: sizeReason, manifest: null };
    const subject = parseExternal(external);
    if (subject === null) return { ok: false, external, code: 'PLAN_INVALID', reason: `${this.#o.redactor.text(external)} 不是外部对象标识`, manifest: null };
    return this.top(runtime, read, subject, context, args.args ?? {});
  }

  async #reader(context: ExternalReadContext): Promise<string> {
    const id = context?.principal?.id;
    const user = typeof id === 'string' ? await this.#o.principals.get(id) : null;
    if (user === null || user.disabled) throw new ConnectorError('READER_INVALID', '读取者不是有效的 Hub 账号');
    return user.id;
  }

  /**
   * Whether no pack function may have these bytes for this reader under the effective read tier (B02 R[4]): every record
   * of the same bytes counts (a newer scanner's hit in another record, an acceptance revoked since), not only the record
   * a read wrote or found; a record the reader may not read is held too.
   */
  async #held(principal: Principal | null, artifact: SourceArtifact): Promise<boolean> {
    if (principal === null) return true;
    const source = await this.#o.artifacts.source(principal, artifact.body.sha256, { consumer: 'function', record: artifact.digest });
    return source === null || source.bytes === null;
  }

  async #execute(
    runtime: ResourceRuntime,
    read: ReadDeclaration,
    subject: ReadSubject,
    args: Record<string, unknown>,
    context: ExternalReadContext,
    reader: string,
    depth: number,
  ): Promise<ReadOutcome> {
    const startedAt = this.#o.now().toISOString();
    const principal = await this.#o.principals.get(reader);
    /** Records of this read no function may have under the effective tier: answers and derived artifacts. */
    const heldRecords = new Set<string>();
    const visibility: Visibility = { readers: [reader], admins: true, packs: [], shareable: false };
    // Whoever may view a run reads its manifests, and a bound observation goes with one: of an answer held from them a manifest
    // says only that one came. A sync read's manifest stays with its reader and the administrator, whose review checks it, and
    // the sync raises its own review requests.
    const forRun = RunId.safeParse(context.run).success || context.bindPending === true;
    const responses = new Map<string, ResponseState>();
    const exchangeMeta = new Map<string, ExternalReadHttpMeta>();
    const echoedArtifacts=new Set<string>();
    const entries: ReadRequestEntry[] = [];
    const nested = new Map<string, NestedState>();
    const refreshed = new Set<string>();
    const warnings: string[] = [];
    const maxRequests = read.max_requests ?? DEFAULT_READ_REQUESTS;
    const maxBytes = read.max_bytes ?? DEFAULT_READ_BYTES;
    let bytes = 0;
    let original: string | null = null;
    let revision: string | null = null;
    let artifacts: ExternalArtifact[] = [];
    let content: unknown = null;
    let meta: unknown = null;
    let complete = false;
    let absent:SourceAbsent|undefined;
    let note: string | undefined;
    let failure: ConnectorError | null = null;

    // Plan order, not completion order: the read functions get the same input whatever order the answers arrived in.
    const order: string[] = [];
    const nestedOrder: string[] = [];
    // A function, and so whoever reads what it projects, is told of a request that failed for a credential or login reason, or
    // whose answer was held for suspected credentials, only that it is not available (D05 R[3], decision 112). The stored view
    // and the administrator's reason keep the detail.
    const forFunction = (state: ResponseState): ReadResponse => {
      const error = state.view.error;
      if (state.view.ok || error === null || error === undefined) return state.view;
      const hidden = Object.hasOwn(CONNECTOR_ERRORS, error.code) && readExit(error.code as ConnectorErrorCode).caller === null;
      const neutral = hidden || state.held === true;
      if (!neutral) return state.view;
      const said = { ...state.view, error: { ...error, message: NEUTRAL_PHASE_MESSAGE } };
      return state.held === true ? { ...said, media_type: null, size: null, sha256: null, etag: null } : said;
    };
    const views = (): Record<string, ReadResponse> => Object.fromEntries(order.flatMap((key) => (responses.has(key) ? [[key, forFunction(responses.get(key)!)]] : [])));
    const nestedViews = (): Record<string, NestedRead> => Object.fromEntries(nestedOrder.flatMap((key) => (nested.has(key) ? [[key, nested.get(key)!.view]] : [])));

    // One dictionary for the whole read: every answer of it is replaced by the same rules (B02 R[11]).
    const dictionary = await this.#o.masking?.() ?? null;
    const store = async (exchange: HttpExchange, key: string): Promise<Stored> => {
      if (bytes + exchange.bytes.byteLength > maxBytes) {
        throw new ConnectorError('READ_LIMIT', `这次读取的应答合计超过 ${maxBytes} 字节；不截断保存`, { layer: 'transport', detail: { limit: maxBytes } });
      }
      bytes += exchange.bytes.byteLength;
      // An answer carrying a credential value the Hub sent (an echo of the request's own header, a debug page) is kept
      // retain_only whatever the credential scanner finds; an admin acceptance of scan findings does not lift it.
      const echoed = this.#o.redactor.echoedIn(exchange.bytes, exchange.mediaType);
      try {
        const artifact = await this.#o.artifacts.ingest({
          bytes: exchange.bytes,
          mediaType: exchange.mediaType,
          origin: { read: { object: subject.id, resource: runtime.resource.id, action: null } },
          author: { user: null },
          provenanceType: 'observed',
          // The answer was read under the limit of its route, so that limit is the one it is stored under.
          answerLimit: exchange.route.max_bytes,
          visibility: echoed ? {admins:true,readers:[],packs:[],shareable:false} : visibility,
          name: `${read.name}/${key}`,
          capturedAt: new Date(exchange.endedAt).toISOString(),
          ...(echoed ? { readTier: RETAIN_ONLY } : {}),
          ...(exchange.masking === undefined ? {} : { masking: exchange.masking }),
        });
        if(echoed){echoedArtifacts.add(artifact.body.sha256);this.#event('secret_echoed',{resource:runtime.resource.id,route:exchange.route.id,status:exchange.status,record:artifact.digest});}
        const held = echoed || artifact.body.read_tier === RETAIN_ONLY || await this.#held(principal, artifact);
        if (held) heldRecords.add(artifact.digest);
        return { artifact, echoed, held };
      } catch (error) {
        throw new ConnectorError('STORE_FAILED', `保存路由 ${exchange.route.id} 的应答失败`, { cause: error, detail: { route: exchange.route.id } });
      }
    };

    /** The view of an answer no function may have under the effective tier: what was received, never what it says. */
    const withheld = (route: string, path: string, query: Record<string, string>, exchange: HttpExchange, stored: Stored, failed: ConnectorError | null): ReadResponse | null => {
      if (!stored.held) return null;
      const why = stored.echoed ? '含有 Hub 发出的凭据或令牌' : stored.artifact.body.read_tier === RETAIN_ONLY ? '此前按凭据扫描扣留' : '读取者不能读这份应答';
      const code: ConnectorErrorCode = failed?.code ?? 'SOURCE_CREDENTIAL';
      const said = failed === null ? '' : `${CONNECTOR_ERRORS[failed.code]}；`;
      return {
        ok: false,
        route,
        path,
        query,
        status: exchange.status,
        media_type: exchange.mediaType,
        size: exchange.bytes.byteLength,
        sha256: stored.echoed?null:exchange.sha256,
        etag: stored.echoed?null:exchange.etag,
        error: { code, message: `${said}应答${stored.echoed?'':`（sha256 ${exchange.sha256}）`}${why}，按“${labelOf('read_tier', RETAIN_ONLY)}”保存，函数拿不到原文` },
      };
    };

    /**
     * What a read may still use of an answer held for scan findings: the parts its route declares (`keep`). The answer stays
     * stored as it came and held; these are generated from it and scanned on their own, so a hit in them keeps them held too.
     */
    const keptParts = async (route: RouteDeclaration, path: string, query: Record<string, string>, reply: HttpReply, stored: Stored, key: string): Promise<{ view: ReadResponse; artifact: SourceArtifact } | null> => {
      if (route.keep === undefined || !stored.held || stored.echoed) return null;
      const whole = this.#view(route.id, path, query, reply, null).json;
      if (whole === undefined) return null;
      const json = partsAt(whole, route.keep);
      let bytes: Uint8Array;
      try {
        bytes = canonicalBytes(json);
      } catch {
        return null;
      }
      // Canonical text can spell out what the answer only held escaped, so a value the Hub sent is looked for again (B02 R[6]).
      if (this.#o.redactor.echoedIn(bytes, 'application/json')) {
        echoedArtifacts.add(stored.artifact.body.sha256);
        this.#event('secret_echoed', { resource: runtime.resource.id, route: route.id, status: reply.status, record: stored.artifact.digest });
        return null;
      }
      let artifact: SourceArtifact;
      try {
        artifact = await this.#o.artifacts.ingest({ bytes, mediaType: 'application/json', origin: { generated: { generator: 'hub.kept-parts@1', inputs: [`src:${reply.sha256}`], read_back: null } }, derivedSources: [reply.sha256], author: { user: null }, provenanceType: 'projected', visibility, name: `${read.name}/${key}/kept`, capturedAt: new Date(reply.endedAt).toISOString() });
      } catch (error) {
        throw new ConnectorError('STORE_FAILED', `保存路由 ${route.id} 的留用部分失败`, { cause: error, detail: { route: route.id } });
      }
      if (artifact.body.read_tier === RETAIN_ONLY || await this.#held(principal, artifact)) return null;
      const { location: _held, ...exchange } = reply;
      return { artifact, view: this.#view(route.id, path, query, { ...exchange, bytes, sha256: artifact.body.sha256, json }, null) };
    };

    const routePages=new Map<string,number>();
    const redirectChains=new Map<string,{hops:number;limit:number}>();
    const followed=new Map<string,string>();
    const covered=(key:string,visited=new Set<string>()):boolean=>{
      if(visited.has(key))return false;
      visited.add(key);
      const state=responses.get(key);
      return state?.view.ok===true || (state?.view.error?.code==='SOURCE_REDIRECT_REFUSED' && followed.has(key) && covered(followed.get(key)!,visited));
    };
    const send = async (planned: PlannedRequest, round: number): Promise<void> => {
      const compiled = runtime.routes.find((route) => route.declaration.id === planned.route);
      if(compiled===undefined && planned.against && responses.get(planned.against)?.view.error?.code==='SOURCE_REDIRECT_REFUSED')throw new ConnectorError('SOURCE_REDIRECT_REFUSED','已观察的 Location 没有对应的已声明读取路由；由资源管理员检查路由',{layer:'transport'});
      if (compiled === undefined) throw new ConnectorError('ROUTE_REFUSED', `系统包没有路由 ${planned.route}；请求在发出前被拒绝`, { layer: 'transport', detail: { route: planned.route } });
      const route = compiled.declaration;
      let path: string;
      let query: Record<string, string> = {};
      if (planned.href !== undefined) {
        let against: string | null = null;
        if (planned.against !== undefined) {
          against = responses.get(planned.against)?.url ?? null;
          if (against === null) throw new ConnectorError('PLAN_INVALID', `请求 ${planned.key} 的 against 指向没有地址的应答 ${planned.against}`, { layer: 'plugin' });
        }
        let resolved;
        try {resolved=runtime.http.resolveHref(route.role,planned.href,against);}
        catch(error) {
          if(planned.against && responses.get(planned.against)?.view.error?.code==='SOURCE_REDIRECT_REFUSED')throw new ConnectorError('SOURCE_REDIRECT_REFUSED','已观察的 Location 不在允许的同源根路径内；由资源管理员检查来源与路由',{layer:'transport',cause:error});
          throw error;
        }
        path = resolved.path;
        query = resolved.query;
        if (planned.query !== undefined && Object.keys(resolved.query).length > 0) throw new ConnectorError('PLAN_INVALID', `请求 ${planned.key} 的链接已带查询参数`, { layer: 'plugin' });
      } else if (planned.path !== undefined) {
        path = planned.path;
      } else {
        path = buildPath(compiled, planned.params ?? {});
      }
      for (const [name, value] of Object.entries(planned.query ?? {})) query[name] = String(value);
      if(planned.against && responses.get(planned.against)?.view.error?.code==='SOURCE_REDIRECT_REFUSED') {
        const previous=responses.get(planned.against)!;
        const sourceRoute=runtime.routes.find(r=>r.declaration.id===previous.view.route)?.declaration;
        const inherited=redirectChains.get(planned.against);
        const limit=Math.min(inherited?.limit??Infinity,sourceRoute?.redirects?.max_hops??0);
        const hops=(inherited?.hops??0)+1;
        if(!sourceRoute?.redirects || hops>limit || !previous.view.location || planned.href!==previous.view.location || Object.keys(planned.query??{}).length>0 || new URL(previous.view.location,previous.url!).origin!==new URL(previous.url!).origin)throw new ConnectorError('SOURCE_REDIRECT_REFUSED','缺少允许此同源跳转的声明或已到跳转上限；由资源管理员检查 Location 与路由',{layer:'transport'});
        // resolveHref has already checked the same origin and the role base path; check() below checks the allow list.
        redirectChains.set(planned.key,{hops,limit});followed.set(planned.against,planned.key);
      } else {
        const pages=(routePages.get(route.id)??0)+1;routePages.set(route.id,pages);
        if(route.pagination && pages>route.pagination.max_pages)throw new ConnectorError('READ_LIMIT',`路由 ${route.id} 的分页超过声明的 ${route.pagination.max_pages} 页；缺少余下页面，请管理员检查分页上限后重新完整读取`,{layer:'plugin'});
      }

      const auth = runtime.profile.auth;
      const carries = auth.kind !== 'none' && auth.roles.includes(route.role);
      const refusedEntry = (code: string, masked: boolean): ReadRequestEntry => {
        const at = this.#o.now().toISOString();
        const recorded = masked ? (this.#o.redactor.maskSent({ path, query, body: planned.body }) as { path: string; query: Record<string, string>; body?: unknown }) : { path, query, body: planned.body };
        return {
          key: planned.key,
          round,
          route: route.id,
          method: route.method,
          path: entryPath(recorded.path),
          query: recorded.query,
          ...(recorded.body === undefined ? {} : { body: recorded.body }),
          started_at: at,
          ended_at: at,
          status: null,
          ok: false,
          error: code,
          sha256: null,
          size: null,
          media_type: null,
          etag: null,
          artifact: null,
          after_login: false,
        };
      };
      // A plan never carries a credential value the Hub sent (the functions never see one); such a request is refused and
      // recorded masked.
      if (this.#o.redactor.carriesSent([path, ...Object.keys(query), ...Object.values(query), planned.body === undefined ? '' : JSON.stringify(planned.body)])) {
        entries.push(refusedEntry('PLAN_INVALID', true));
        throw new ConnectorError('PLAN_INVALID', `请求 ${planned.key} 带有 Hub 发出过的凭据或令牌；请求在发出前被拒绝`, { layer: 'plugin' });
      }
      // Refusals come before any credential is fetched: a request that may not go out never causes a login.
      try {
        runtime.http.check({ route: route.id, method: route.method, path, query, body: planned.body }, carries);
      } catch (error) {
        const failed = asConnectorError(error, 'ROUTE_REFUSED', 'transport');
        entries.push(refusedEntry(failed.code, false));
        if(planned.against && responses.get(planned.against)?.view.error?.code==='SOURCE_REDIRECT_REFUSED')throw new ConnectorError('SOURCE_REDIRECT_REFUSED','已观察的 Location 不符合目标读取路由；由资源管理员检查路由声明',{layer:'transport',cause:failed});
        throw failed;
      }
      let attempts=0,retries=0,waited=0;
      const attempt = async (credential: { name: string; value: string } | null, afterLogin: boolean): Promise<void> => {
        attempts++;
        const started = this.#o.now().toISOString();
        let received: { exchange: HttpExchange; stored: Stored } | null = null;
        let cachedNotModifiedBytes: Uint8Array | null = null;
        const entry = (ok: boolean, error: string | null): ReadRequestEntry => {
          const sealed = received !== null && received.stored.held && forRun;
          const unlinked = sealed || received?.stored.echoed === true;
          return {
            key: planned.key,
            attempt:attempts,
            round,
            route: route.id,
            method: route.method,
            path: entryPath(path),
            query,
            ...(planned.body === undefined ? {} : { body: planned.body }),
            started_at: started,
            ended_at: this.#o.now().toISOString(),
            status: received?.exchange.status ?? null,
            ok,
            error: sealed && error !== null ? NEUTRAL_CODE : error,
            sha256: unlinked?null:received?.exchange.sha256 ?? null,
            size: sealed?null:received?.exchange.bytes.byteLength ?? null,
            media_type: sealed?null:received?.exchange.serverMediaType ?? null,
            etag: unlinked?null:received?.exchange.etag ?? null,
            ...(received && !received.stored.held?this.#location(received.exchange):{}),
            artifact: unlinked?null:received?.stored.artifact.digest ?? null,
            after_login: afterLogin,
          };
        };
        try {
          const conditional = route.method === 'GET' && context.cachedRevision !== undefined
            ? {
                ifNoneMatch: context.cachedRevision.etag ?? `"sha256:${context.cachedRevision.sha256}"`,
                ...(context.cachedRevision.last_modified ? { ifModifiedSince: context.cachedRevision.last_modified } : {}),
              }
            : {};
          const reply = await runtime.http.request(
            { route: route.id, method: route.method, path, query, body: planned.body, ...conditional, credential },
            {
              received: async (exchange) => {
                if (exchange.status === 304 && exchange.conditionalSent && context.cachedRevision !== undefined && principal !== null) {
                  const cachedArtifact = await this.#o.artifacts.readable(principal, context.cachedRevision.sha256);
                  const rawCached = cachedArtifact !== null ? await this.#o.artifacts.trustedBytes(context.cachedRevision.sha256) : null;
                  if (cachedArtifact !== null && rawCached !== null) {
                    const echoed = this.#o.redactor.echoedIn(rawCached, cachedArtifact.body.media_type);
                    const held = echoed || cachedArtifact.body.read_tier === RETAIN_ONLY || await this.#held(principal, cachedArtifact);
                    if (echoed) echoedArtifacts.add(cachedArtifact.body.sha256);
                    if (held) heldRecords.add(cachedArtifact.digest);
                    cachedNotModifiedBytes = rawCached;
                    received = {
                      exchange: { ...exchange, bytes: rawCached, sha256: cachedArtifact.body.sha256, mediaType: cachedArtifact.body.media_type, notModified: true },
                      stored: { artifact: cachedArtifact, echoed, held },
                    };
                    exchangeMeta.set(planned.key, {
                      etag: exchange.etag ?? context.cachedRevision.etag ?? null,
                      last_modified: exchange.lastModified ?? context.cachedRevision.last_modified ?? null,
                      not_modified: true,
                    });
                    return;
                  }
                }
                received = { exchange, stored: await store(exchange, planned.key) };
                if (exchange.status >= 200 && exchange.status < 300) {
                  exchangeMeta.set(planned.key, {
                    etag: exchange.etag,
                    last_modified: exchange.lastModified ?? null,
                    not_modified: context.cachedRevision !== undefined && exchange.sha256 === context.cachedRevision.sha256,
                  });
                }
              },
              // An answer that echoes a credential the Hub sent is not touched: it is kept whole, for an administrator only (B02 R[6]),
              // and a rule that matched part of the value must not leave the rest of it in a readable record.
              ...(dictionary === null ? {} : { mask: (answer: Uint8Array, mediaType: string) => this.#o.redactor.echoedIn(answer, mediaType) ? null : maskAnswer(dictionary.masking, dictionary.dictionary, answer, mediaType) }),
            },
          );
          const got = received as { exchange: HttpExchange; stored: Stored } | null;
          if (got === null) throw new ConnectorError('STORE_FAILED', `路由 ${route.id} 的应答没有保存`);
          let effectiveReply: HttpReply = reply;
          if (reply.notModified === true && cachedNotModifiedBytes !== null) {
            const text = route.response === 'bytes' ? undefined : decodeText(cachedNotModifiedBytes, got.exchange.mediaType);
            let json: unknown = undefined;
            if (route.response === 'json' && text !== undefined) json = JSON.parse(text);
            effectiveReply = { ...reply, status: 200, bytes: cachedNotModifiedBytes, sha256: got.exchange.sha256, mediaType: got.exchange.mediaType, ...(text === undefined ? {} : { text }), ...(json === undefined ? {} : { json }) };
          }
          const kept = await keptParts(route, path, query, effectiveReply, got.stored, planned.key);
          let view: ReadResponse = kept?.view ?? withheld(route.id, path, query, effectiveReply, got.stored, null) ?? this.#view(route.id, path, query, effectiveReply, null);
          if (view.ok && kept === null && route.parse !== undefined) view = await this.#parsed(view, route.parse, effectiveReply.bytes, effectiveReply.mediaType);
          responses.set(planned.key, { view, url: effectiveReply.url, artifact: kept?.artifact ?? got.stored.artifact, held: kept === null && got.stored.held, ...(kept === null ? {} : { received: got.stored.artifact }) });
          entries.push(entry(view.ok, view.ok ? null : (view.error?.code ?? 'SOURCE_MALFORMED')));
        } catch (error) {
          const failed = asConnectorError(error, 'SOURCE_UNREACHABLE', 'transport');
          entries.push(entry(false, failed.code));
          const got = received as { exchange: HttpExchange; stored: Stored } | null;
          if (got !== null) {
            const view = withheld(route.id, path, query, got.exchange, got.stored, failed) ?? this.#view(route.id, path, query, got.exchange, failed);
            responses.set(planned.key, { view, url: got.exchange.url, artifact: got.stored.artifact, held: got.stored.held });
          } else {
            responses.set(planned.key, {
              view: { ok: false, route: route.id, path, query, status: null, media_type: null, size: null, sha256: null, etag: null, error: { code: failed.code, message: this.#o.redactor.text(failed.message) } },
              url: null,
              artifact: null,
            });
          }
          throw failed;
        }
      };
      const retryAttempt=async(credential:{name:string;value:string}|null,afterLogin:boolean):Promise<void>=>{
        for(;;) {
          try {return await attempt(credential,afterLogin);}
          catch(error) {
            const failed=asConnectorError(error,'SOURCE_UNREACHABLE','transport');
            const delay=readRetryDelay(failed,retries);
            if(delay===null)throw failed;
            const at=new Date(this.#o.now().getTime()+delay).toISOString();
            const final=new ConnectorError(failed.code,failed.message,{layer:failed.layer,detail:{...failed.detail,retry_at:at,attempts},cause:failed});
            const state=responses.get(planned.key);
            if(state){state.failure=final;if(state.view.error)Object.assign(state.view.error,{retry_at:at,attempts});}
            const entry=entries.findLast(value=>value.key===planned.key && value.attempt===attempts);
            if(entry)entry.retry_at=at;
            if(retries>=READ_TRANSPORT_RETRIES || delay+waited>READ_RETRY_WAIT_MS || context.signal?.aborted)throw final;
            retries++;waited+=delay;
            await (this.#o.readRetrySleep??(ms=>new Promise(resolve=>setTimeout(resolve,ms))))(delay);
            if(context.signal?.aborted)throw final;
          }
        }
      };
      if (context.signal?.aborted) throw new ConnectorError('READ_ABANDONED');
      if (!carries) {
        try {
          await retryAttempt(null, false);
        } catch (error) {
          if (FATAL_READ_ERRORS.has((error as ConnectorError).code)) throw error;
        }
        return;
      }
      const guarded = <T>(fn:()=>Promise<T>)=>runtime.gate?runtime.gate.run(fn,context.signal):fn();
      if (auth.kind === 'static_header') {
        return guarded(async()=>{
        const credential = runtime.credential;
        if (credential === null) throw new ConnectorError('PROFILE_INVALID', '资源没有静态凭据的处理');
        const header: StaticHeader = await credential.acquire();
        let accepted = false;
        try {
          await retryAttempt(header, false);
          accepted = true;
        } catch (error) {
          const failed = error as ConnectorError;
          // 401 or an envelope "expired" code to a static value: the source refused it; it is not sent again.
          if (failed.code === 'SOURCE_LOGIN_EXPIRED') await credential.refused(failed, header);
          accepted = judged(failed);
          if (FATAL_READ_ERRORS.has(failed.code)) throw failed;
        } finally {
          header.settle(accepted);
        }
        });
      }
      const login = runtime.login;
      if (login === null || auth.kind !== 'login_token') throw new ConnectorError('PROFILE_INVALID', '资源没有登录的处理');
      const header = (token: string) => ({ name: auth.header.name, value: auth.header.scheme === 'bearer' ? `Bearer ${token}` : token });
      /** Sends with `token`; true when the answer said "login expired". Any other answer confirms the token. */
      const sendWith = async (token: string, afterLogin: boolean): Promise<boolean> => {
        try {
          await retryAttempt(header(token), afterLogin);
        } catch (error) {
          const failed = error as ConnectorError;
          if (failed.code === 'SOURCE_LOGIN_EXPIRED') return true;
          if (judged(failed)) await login.confirmed(token);
          if (FATAL_READ_ERRORS.has(failed.code)) throw failed;
          return false;
        }
        await login.confirmed(token);
        return false;
      };
      const cached=await login.cachedToken();
      if(cached)await runtime.gate?.assertOpen();
      const first = cached??await guarded(()=>login.token());
      if (!(await sendWith(first.token, false))) return;
      // One login for an explicit "expired" answer to a confirmed token (none for a token nothing confirmed), then the
      // request once more; another "expired" ends the read and, for a token a login just produced, stops the logins.
      const next = await guarded(()=>login.expired(first.token));
      if (!(await sendWith(next, true))) return;
      await guarded(()=>login.refused(next));
    };

    const nestedRead = async (wanted: { external: string; refresh?: boolean }): Promise<void> => {
      const target = parseExternal(wanted.external);
      if (target === null) throw new ConnectorError('PLAN_INVALID', `嵌套读取 ${this.#o.redactor.text(wanted.external)} 不是外部对象标识`, { layer: 'plugin' });
      if (target.id === subject.id) throw new ConnectorError('PLAN_INVALID', '嵌套读取指向读取对象自己', { layer: 'plugin' });
      if (depth + 1 > MAX_DEPTH) throw new ConnectorError('READ_LIMIT', '嵌套读取只能有一层', { layer: 'plugin' });
      const refresh = wanted.refresh === true && !refreshed.has(target.id);
      if (refresh) refreshed.add(target.id);
      const outcome = await this.nested(target, context, reader, refresh, depth + 1);
      const cached = 'cached' in outcome && outcome.cached === true;
      nested.set(target.id, {
        view: outcome.ok
          ? { ok: true, coverage:outcome.coverage, revision: outcome.revision, cached, content: outcome.content, meta: outcome.meta, reason: null }
          : { ok: false, revision: null, cached: false, content: null, meta: null, reason: outcome.disclosable === false ? NEUTRAL_PHASE_MESSAGE : outcome.reason },
        manifest: outcome.manifest,
        artifacts: outcome.ok ? outcome.artifacts.map((a) => a.artifact) : [],
      });
    };

    try {
      // The credential values of the resource are known to the redactor before the first plan is checked (no login).
      await this.#prime(runtime);
      let done = false;
      let requestCount = 0;
      let nestedCount = 0;
      for (let round = 1; round <= MAX_READ_ROUNDS && !done; round++) {
        const plan = await this.#plan(runtime, read, subject, args, round, views(), nestedViews(), warnings);
        // The original: what the planner names, else the first request of the first round that has one.
        if (plan.original !== undefined) original = plan.original;
        else if (original === null) original = plan.requests[0]?.key ?? null;
        const keys = new Set<string>();
        for (const request of plan.requests) {
          if (order.includes(request.key) || keys.has(request.key)) throw new ConnectorError('PLAN_INVALID', `请求键 ${request.key} 用了两次`, { layer: 'plugin' });
          keys.add(request.key);
        }
        order.push(...keys);
        for (const wanted of plan.reads ?? []) {
          const id = parseExternal(wanted.external)?.id;
          if (id !== undefined && !nestedOrder.includes(id)) nestedOrder.push(id);
        }
        requestCount += plan.requests.length;
        nestedCount += plan.reads?.length ?? 0;
        if (requestCount > maxRequests) throw new ConnectorError('READ_LIMIT', `这次读取的请求超过 ${maxRequests} 个`, { layer: 'plugin', detail: { limit: maxRequests } });
        if (nestedCount > MAX_NESTED_READS) throw new ConnectorError('READ_LIMIT', `这次读取的嵌套读取超过 ${MAX_NESTED_READS} 个`, { layer: 'plugin' });
        const jobs=[...(plan.reads??[]).map(wanted=>()=>nestedRead(wanted)),...plan.requests.map(request=>()=>send(request,round))];
        const width=plan.concurrency??Math.max(jobs.length,1);
        for(let from=0;from<jobs.length;from+=width){
          const settled=await Promise.allSettled(jobs.slice(from,from+width).map(job=>job()));
          const fatal=settled.find((result):result is PromiseRejectedResult=>result.status==='rejected');
          if(fatal!==undefined)throw fatal.reason;
        }
        done = plan.done;
      }
      if (!done) throw new ConnectorError('PLAN_INVALID', `规划函数 ${MAX_READ_ROUNDS} 轮后仍没有给出 done`, { layer: 'plugin' });
      if (original === null || !responses.has(original)) {
        // A pack that publishes how its keys are written (key_description) declares that its planner ends without any request
        // exactly when the key does not fit it: the caller's own input, said before anything is sent. Any other pack's plan that
        // gives no original request stays a plan the pack got wrong.
        const keyRefused = depth === 0 && order.length === 0 && nestedOrder.length === 0 && read.key_description !== undefined;
        const failed = keyRefused
          ? new ConnectorError('KEY_INVALID', readKeyRefusal(subject, read.key_description!, this.#o.redactor), { layer: 'plugin' })
          : new ConnectorError('PLAN_INVALID', '规划没有给出原件请求（第一轮的第一个请求，或 original）', { layer: 'plugin' });
        // A terminal plan that sent nothing can explain its refusal through the existing projection error shape.
        // No response is invented: this sentinel names no original, and no successful projection or artifact is accepted.
        if (order.length === 0 && nestedOrder.length === 0 && read.project !== undefined) {
          try {
            const projected = await this.#project(runtime, read, subject, args, 'unavailable', views(), nestedViews(), warnings);
            if ('error' in projected) this.#adminReasons.set(failed, this.#o.redactor.text(`${projected.error.code}：${projected.error.message}`));
          } catch (error) {
            if (error instanceof ConnectorError) this.#adminReasons.set(failed, this.#adminReason(error));
          }
        }
        throw failed;
      }
      const first = responses.get(original)!;
      if (!first.view.ok || first.artifact === null) {
        const code: ConnectorErrorCode = isConnectorErrorCode(first.view.error?.code) ? first.view.error.code : 'SOURCE_MALFORMED';
        if(first.failure)throw first.failure;
        throw new ConnectorError(code, `原件请求 ${original} 没有成功：${first.view.error?.message ?? '无应答'}`, { layer: 'transport' });
      }
      // What was generated from a held answer is never its original (B02 R[6]).
      artifacts = [{ name: 'original', artifact: first.received ?? first.artifact }];
      if (first.received !== undefined && read.project === undefined && first.artifact !== null) artifacts.push({ name: 'content', artifact: first.artifact });
      content = first.view.json !== undefined ? first.view.json : (first.view.text ?? null);
      complete = [...responses.keys()].every(key=>covered(key)) && [...nested.values()].every(state=>state.view.ok && state.view.coverage?.complete!==false);
      if (read.project !== undefined) {
        const projected = await this.#project(runtime, read, subject, args, original, views(), nestedViews(), warnings);
        if ('error' in projected && read.absent_codes?.includes(projected.error.code) && [...responses.values()].every(state=>state.view.ok || state.view.error?.code==='SOURCE_ABSENT')) {
          throw new ConnectorError('SOURCE_ABSENT','投影按声明确认本对象缺席',{layer:'plugin',detail:{absence_responses:order}});
        }
        if ('error' in projected) throw new ConnectorError('PROJECTION_FAILED', `投影函数报错 ${this.#o.redactor.text(projected.error.code)}：${this.#o.redactor.text(projected.error.message)}`, { layer: 'plugin' });
        for (const warning of projected.warnings ?? []) if (warnings.length < 50) warnings.push(this.#o.redactor.text(warning).slice(0, 500));
        if (projected.complete === false) complete = false;
        if(projected.absent) {
          if(projected.absent.system!==subject.system || projected.absent.object!==subject.id)throw new ConnectorError('PROJECTION_FAILED','缺席观察的系统或对象与本次读取不一致',{layer:'plugin'});
          absent=projected.absent;
        }
        note = projected.note;
        revision = projected.revision ?? null;
        if (revision !== null && !ExternalObjectId.safeParse(`${subject.id}@${revision}`).success) {
          throw new ConnectorError('PROJECTION_FAILED', '投影给出的修订不能写进外部对象标识', { layer: 'plugin' });
        }
        const names = new Set<string>();
        const inputs = [
          ...order.flatMap((key) => {
            const artifact = responses.get(key)?.artifact;
            return artifact && !echoedArtifacts.has(artifact.body.sha256) && !heldRecords.has(artifact.digest) ? [`src:${artifact.body.sha256}`] : [];
          }),
          ...nestedOrder.flatMap((key) => (nested.get(key)?.artifacts ?? []).map((artifact) => `src:${artifact.body.sha256}`)),
        ];
        const generatedInputs = [...new Set(inputs)].slice(0, MAX_GENERATED_INPUTS);
        for (const derived of projected.artifacts) {
          if (names.has(derived.name)) throw new ConnectorError('PROJECTION_FAILED', `投影给出了两个名为 ${derived.name} 的派生件`, { layer: 'plugin' });
          names.add(derived.name);
          if (derived.response !== undefined) {
            const state = responses.get(derived.response);
            if(state?.artifact && echoedArtifacts.has(state.artifact.body.sha256))throw new ConnectorError('SOURCE_CREDENTIAL','投影不能引用 Hub 凭据回显原件');
            if (state?.artifact == null) throw new ConnectorError('PROJECTION_FAILED', `派生件 ${derived.name} 指向没有保存的应答 ${derived.response}`, { layer: 'plugin' });
            artifacts.push({ name: derived.name, artifact: state.artifact });
            // A stored answer named as content or meta gives nested readers its value, unless no function may read it.
            const value = state.view.ok ? (state.view.json !== undefined ? state.view.json : (state.view.text ?? null)) : null;
            if (derived.name === 'content') content = value;
            if (derived.name === 'meta') meta = value;
            continue;
          }
          let artifact: SourceArtifact;
          let bytesOf: Uint8Array;
          try {
            bytesOf = derived.text !== undefined ? Buffer.from(derived.text, 'utf8') : canonicalBytes(derived.json);
            const echoed = this.#o.redactor.echoedIn(bytesOf, derived.media_type);
            artifact = await this.#o.artifacts.ingest({
              bytes: bytesOf,
              mediaType: derived.media_type,
              origin: { generated: { generator: `${runtime.pack.id}.${read.name}@${majorOf(runtime.pack.version)}`, inputs: generatedInputs, read_back: null } },
              derivedSources: generatedInputs.map(input => input.slice('src:'.length)),
              author: { user: null },
              provenanceType: 'projected',
              visibility: echoed ? {admins:true,readers:[],packs:[],shareable:false} : visibility,
              name: derived.name,
              capturedAt: this.#o.now().toISOString(),
              ...(echoed ? { readTier: RETAIN_ONLY } : {}),
            });
          } catch (error) {
            const why = error instanceof TypeError ? error.message : error instanceof Error && error.name === 'CanonicalizationError' ? '不是可规范化的 JSON' : '存储失败';
            throw new ConnectorError('PROJECTION_FAILED', `派生件 ${derived.name} 不能保存（${this.#o.redactor.text(why)}）`, { layer: 'plugin', cause: error });
          }
          if(this.#o.redactor.echoedIn(bytesOf,derived.media_type)){echoedArtifacts.add(artifact.body.sha256);this.#event('secret_echoed',{resource:runtime.resource.id,artifact:derived.name,record:artifact.digest});throw new ConnectorError('SOURCE_CREDENTIAL','派生件含有 Hub 凭据回显，原件身份仅供管理员私审');}
          artifacts.push({ name: derived.name, artifact });
          // A derived artifact no function may have under the effective tier (the scanner flagged what the projection made)
          // gives no content.
          const kept = artifact.body.read_tier === RETAIN_ONLY || await this.#held(principal, artifact);
          if (kept) heldRecords.add(artifact.digest);
          if (kept && warnings.length < 50) warnings.push(`派生件 ${derived.name} 按“${labelOf('read_tier', RETAIN_ONLY)}”保存（凭据），嵌套读取拿不到它的内容`);
          const value = kept ? null : derived.json !== undefined ? derived.json : valueOf(bytesOf, derived.media_type);
          if (derived.name === 'content') content = value;
          if (derived.name === 'meta') meta = value;
        }
      }
      if (subject.revision !== null && revision !== subject.revision) {
        throw new ConnectorError('SOURCE_ABSENT', `要求修订 ${this.#o.redactor.text(subject.revision)}，读到的是 ${revision === null ? '无修订' : this.#o.redactor.text(revision)}`, { layer: 'plugin' });
      }
    } catch (error) {
      failure = asConnectorError(error, 'STORE_FAILED');
      absent=undefined;
    }
    // A read that was given up before it sent anything read nothing of the source: there is nothing to record of it.
    if (failure?.code === 'READ_ABANDONED' && entries.length === 0) return { ok: false, external: subject.id, code: failure.code, reason: failure.message, manifest: null };

    // Whole-object absence is a determined observation, backed only by originals this read actually stored.
    const firstState=original===null?undefined:responses.get(original);
    const httpAbsent=failure?.code==='SOURCE_ABSENT' && firstState?.view.error?.code==='SOURCE_ABSENT' && (firstState.view.status===404 || firstState.view.status===410);
    const declared=failure?.detail.absence_responses;
    if(absent || httpAbsent || Array.isArray(declared)) {
      const keys=absent?.responses ?? (Array.isArray(declared)?declared:[original!]);
      try {
        if(!keys.length || keys.some(key=>typeof key!=='string' || !responses.has(key)))throw new ConnectorError('PROJECTION_FAILED','缺席观察没有指向本次读取的应答',{layer:'plugin'});
        const states=keys.map(key=>responses.get(key as string)!);
        if(states.some(state=>!state.artifact || state.held===true || state.received!==undefined || (!state.view.ok && !(state.view.error?.code==='SOURCE_ABSENT' && (state.view.status===404 || state.view.status===410)))))throw new ConnectorError('PROJECTION_FAILED','缺席根据未读到或不可读；恢复该来源后重读，不能把读不到算成没有',{layer:'plugin'});
        absent=SourceAbsent.parse({code:'SOURCE_ABSENT',system:subject.system,object:subject.id,observed_at:this.#o.now().toISOString(),responses:keys});
        content={...absent,message:`系统 ${subject.system} 里没有 ${subject.id}（读于 ${absent.observed_at}）`};
        const inputs=[...new Set(states.map(state=>`src:${state.artifact!.body.sha256}`))];
        const observation=await this.#o.artifacts.ingest({bytes:canonicalBytes(content),mediaType:'application/json',origin:{generated:{generator:SOURCE_ABSENCE_GENERATOR,inputs,read_back:null}},derivedSources:inputs.map(ref=>ref.slice(4)),author:{user:null},provenanceType:'projected',visibility,name:'content',capturedAt:absent.observed_at});
        if(observation.body.read_tier===RETAIN_ONLY || await this.#held(principal, observation))throw new ConnectorError('SOURCE_CREDENTIAL','缺席观察只给管理员；按原对象重读');
        artifacts=[{name:'original',artifact:states[0].artifact!},{name:'content',artifact:observation}];
        meta=null;complete=true;failure=null;revision=null;
      } catch(error) {absent=undefined;failure=asConnectorError(error,'PROJECTION_FAILED');}
    }

    const heldOriginal=original===null?undefined:responses.get(original);

    const disclosable=echoedArtifacts.size===0 && ![...responses.values()].some(state=>state.held===true) && !artifacts.some(entry=>entry.artifact.body.read_tier===RETAIN_ONLY || heldRecords.has(entry.artifact.digest));
    // Interpreting a held envelope can itself produce an error containing its text. That text belongs only in
    // the protected original, never in the manifest, diagnostic message or a public protocol error.
    if(failure && !disclosable && (failure.code!=='SOURCE_CREDENTIAL' || echoedArtifacts.size>0)) {
      failure=new ConnectorError(failure.code,`${CONNECTOR_ERRORS[failure.code]}；原件按保留档位处理，请管理员检查受理与读取档位后重读`,{layer:failure.layer,cause:failure,detail:{...(typeof failure.detail.retry_at==='string'?{retry_at:failure.detail.retry_at,attempts:failure.detail.attempts}:{})}});
    }

    entries.sort((a, b) => a.round - b.round || order.indexOf(a.key) - order.indexOf(b.key) || Number(a.after_login) - Number(b.after_login));
    const examined = [...responses.keys()].filter(key=>covered(key) || absent?.responses?.includes(key)).length + [...nested.values()].filter(state=>state.view.ok).length;
    const total = order.length + nestedOrder.length;
    const incompleteNested=[...nested].filter(([,state])=>!state.view.ok || state.view.coverage?.complete===false).map(([external])=>external);
    if(incompleteNested.length && !note)note=`嵌套来源尚未完整：${incompleteNested.slice(0,10).join('、')}；恢复失败来源后重读本对象，再确认完整范围`;
    // Which responses the count leaves out, by request key and route, with the reason a pack function is given for them
    // (held and hidden classes neutral): coverage names what is missing (A05 R[1], decision 113).
    const unread=order.filter(key=>!covered(key) && !absent?.responses?.includes(key));
    if(unread.length){const said=`没有读进的应答 ${unread.length} 个：${unread.slice(0,10).map(key=>{const state=responses.get(key);const route=entries.find(entry=>entry.key===key)?.route;return `${key}${route?`（路由 ${route}）`:''}：${state===undefined?'没有发出':forFunction(state).error?.message??'没有读进'}`;}).join('；')}`;note=note?`${said}；${note}`:said;}
    const ok = failure === null;
    // A failure its reader is told neutrally stays neutral in what that reader can read; the cause stays in the administrator's reason.
    const failed = failure === null ? null : forRun && !disclosable ? NEUTRAL_CODE : failure.code;
    const manifest: ReadManifest = {
      action: 'read',
      run: RunId.safeParse(context.run).success ? (context.run as string) : null,
      item: null,
      variables:runtime.variables ?? [],
      inputs: [`rec:${runtime.decision}`, ...(runtime.dependencies??[]).map(d=>`rec:${d}`), ...nestedOrder.flatMap((key) => {
        const state = nested.get(key);
        return state === undefined || state.manifest === null ? [] : [`rec:${state.manifest}`];
      })],
      component: COMPONENT,
      lease: null,
      started_at: startedAt,
      ended_at: this.#o.now().toISOString(),
      result: ok ? 'completed' : 'error',
      error_code: failed,
      external: subject.id,
      revision: ok ? revision : null,
      resource: runtime.resource.id,
      environment: runtime.resource.environment,
      system_pack: { id: runtime.pack.id, version: runtime.pack.version, digest: runtime.pack.digest },
      read: read.name,
      principal: reader,
      purpose: this.#o.redactor.text(typeof context.purpose === 'string' ? context.purpose : '').slice(0, 200),
      requests: entries,
      reads: nestedOrder.flatMap((external) => {
        const state = nested.get(external);
        return state === undefined ? [] : [{ external, ok: state.view.ok, cached: state.view.cached, revision: state.view.revision, manifest: state.manifest }];
      }),
      original,
      artifacts: ok ? artifacts.filter(({ artifact }) => !forRun || !heldRecords.has(artifact.digest)).map(({ name, artifact }) => ({ name, record: artifact.digest, sha256: artifact.body.sha256, media_type: artifact.body.media_type, size: artifact.body.size })) : [],
      coverage: ok && complete && examined === total ? { complete: true, examined, total, ...(note ? { note: this.#o.redactor.text(note).slice(0, 500) } : {}) } : { complete: false, examined, total, ...(note ? { note: this.#o.redactor.text(note).slice(0, 500) } : {}) },
      reason: failed,
      warnings,
    };
    // A manifest that is not read-manifest@1 is a programming error: it is never stored under that schema.
    const checked = ReadManifest.safeParse(manifest);
    let digest: string | null = null;
    if (!checked.success) {
      const problem = zodProblem(checked.error);
      this.#event('manifest_shape', { resource: runtime.resource.id, problem });
      if (failure === null) failure = new ConnectorError('STORE_FAILED', `读清单不符合 read-manifest@1（程序错误），没有保存：${problem}`);
    } else {
      try {
        const record = await this.#o.store.put({
          kind: 'action',
          schema: 'read-manifest@1',
          provenance: 'observed',
          body: manifest,
          index: [
            { key: 'action.kind', value: 'read' },
            { key: 'action.user', value: reader },
            ...(manifest.run === null ? [] : [{ key: 'action.run', value: manifest.run }]),
            { key: 'connectors.external', value: indexValue(subject.id) },
            { key: 'connectors.resource', value: runtime.resource.id },
            ...manifest.artifacts.map(artifact=>({key:'connectors.artifact',value:artifact.record})),
          ],
        });
        digest = record.digest;
      } catch (error) {
        this.#event('manifest_store_failed', { resource: runtime.resource.id });
        if (failure === null) failure = new ConnectorError('STORE_FAILED', '读清单保存失败', { cause: error });
      }
    }
    this.#event(ok && failure === null ? 'read_ok' : 'read_failed', {
      resource: runtime.resource.id,
      read: read.name,
      requests: entries.length,
      ...(failure === null ? {} : { code: failure.code }),
      // A nested pack must not receive a diagnostic it could echo into public derived content.
      ...(failure !== null && depth > 0 && this.#adminReasons.has(failure) ? { reason: this.#adminReason(failure) } : {}),
    });
    if (failure !== null || digest === null) {
      const final = failure ?? new ConnectorError('STORE_FAILED', '读清单保存失败');
      const refusedRedirect=final.code==='SOURCE_REDIRECT_REFUSED'?[...responses].findLast(([key,state])=>state.view.error?.code==='SOURCE_REDIRECT_REFUSED' && !covered(key)):undefined;
      const redirect=refusedRedirect?{status:refusedRedirect[1].view.status!,location:refusedRedirect[1].view.location??null,observed_at:this.#o.now().toISOString(),...(refusedRedirect[1].view.location_redacted?{location_redacted:true as const}:{})}:undefined;
      const admin = depth === 0 ? this.#adminReason(final) : this.#o.redactor.text(final.message);
      const command = depth === 0 ? adminCommand(readExit(final.code).admin, runtime.resource.id, secretNamesOf(runtime.resource.credentials)) : '';
      return { ok: false, external: subject.id, code: final.code, disclosable, message:this.#o.redactor.text(final.message), reason: command === '' ? admin : `${admin}；下一步：${command}`, manifest: digest,...(redirect?{redirect}:{}),...(typeof final.detail.retry_at==='string'?{retry:{code:final.code,at:final.detail.retry_at,attempts:Number(final.detail.attempts)}}:{}) };
    }
    const origMeta = original === null ? undefined : exchangeMeta.get(original);
    const succeeded: ReadOutcome = { ok: true, external: subject.id, revision, artifacts, manifest: digest, content, meta,coverage:manifest.coverage,...(absent?{absent}:{}),...(origMeta?{http_meta:origMeta}:{}) };
    const used = new Map<string, { artifact: SourceArtifact; held: boolean }>();
    for (const state of responses.values()) if (state.artifact) used.set(state.artifact.digest, { artifact: state.artifact, held: state.held === true });
    for (const { artifact } of artifacts) used.set(artifact.digest, { artifact, held: artifact.body.read_tier === RETAIN_ONLY || heldRecords.has(artifact.digest) || used.get(artifact.digest)?.held === true });
    // A nested read's artifacts reached the functions only as the nested read gave them; that read held what it held.
    for (const state of nested.values()) for (const artifact of state.artifacts) if (!used.has(artifact.digest)) used.set(artifact.digest, { artifact, held: await this.#held(principal, artifact) });
    this.#used.set(succeeded, [...used.values()]);
    return succeeded;
  }

  /** A nested or top-level read of another object, from the cache unless refreshed or expired. */
  async nested(target: ReadSubject, context: ExternalReadContext, reader: string, refresh: boolean, depth: number): Promise<ReadOutcome & { cached?: boolean }> {
    const candidates = await this.#o.resolve(`${target.system}:${target.type}`,context);
    if (candidates.length !== 1) {
      return {
        ok: false,
        external: target.id,
        code: 'RESOURCE_UNAVAILABLE',
        reason: candidates.length === 0 ? `没有启用的资源声明外部类型 ${target.system}:${target.type}` : `${candidates.length} 个启用的资源都声明了外部类型 ${target.system}:${target.type}`,
        manifest: null,
      };
    }
    const [{ runtime, read }] = candidates;
    const key = this.#cacheKey(runtime, reader, target);
    const ttl = this.#o.nestedCacheMs ?? 3_600_000;
    const hit = this.#cache.get(key);
    // A hit is checked again against the reader's effective read tier of every record its read stored or used (B02 R[4]):
    // a newer scanner's hit in another record of the bytes, a revoked acceptance or a lost permission since the entry was
    // kept ends the entry, and the object is read again instead.
    if (!refresh && hit !== undefined && Date.now() - hit.at < ttl) {
      if (await this.#cacheable(reader, hit.outcome)) return { ...hit.outcome, cached: true };
      this.#forget(key);
    }
    const outcome = await this.#execute(runtime, read, target, {}, context, reader, depth);
    if (outcome.ok && await this.#cacheable(reader, outcome)) this.#remember(key, outcome);
    return { ...outcome, cached: false };
  }

  /**
   * An outcome the cache may serve: every record the read stored or used (each answer the functions saw, each derived and
   * nested artifact) is still held from the functions exactly when it was held then under the reader's effective tier.
   * A record held since (a newer scanner's hit, a revoked acceptance, a lost permission) ends the entry, and so does one
   * released since, whose content the cached outcome lacks.
   */
  async #cacheable(reader: string, outcome: Extract<ReadOutcome, { ok: true }>): Promise<boolean> {
    const used = this.#used.get(outcome);
    if (used === undefined) return false;
    const principal = await this.#o.principals.get(reader);
    if (principal === null || principal.disabled) return false;
    for (const { artifact, held } of used) if ((await this.#held(principal, artifact)) !== held) return false;
    return true;
  }

  /** Top level: a read the caller asked for (never from the cache); it refreshes an entry a nested read made, never adds one. */
  async top(runtime: ResourceRuntime, read: ReadDeclaration, subject: ReadSubject, context: ExternalReadContext, args: Record<string, unknown> = {}): Promise<ReadOutcome> {
    try {
      const reader = await this.#reader(context);
      const outcome = await this.#execute(runtime, read, subject, args, context, reader, 0);
      const key = this.#cacheKey(runtime, reader, subject);
      if (outcome.ok && this.#cache.has(key)) {
        if (await this.#cacheable(reader, outcome)) this.#remember(key, outcome);
        else this.#forget(key);
      }
      return outcome;
    } catch (error) {
      const failure = asConnectorError(error, 'STORE_FAILED');
      return { ok: false, external: subject.id, code: failure.code, reason: this.#o.redactor.text(failure.message), manifest: null };
    }
  }

  /** The configuration in force and the pack are part of the key: a moved or re-bound resource never sees old entries. */
  #cacheKey(runtime: ResourceRuntime, reader: string, target: ReadSubject): string {
    return `${runtime.resource.id}|${runtime.decision}|${runtime.pack.digest}|${runtime.dependencies?.join(",") ?? ""}|${JSON.stringify((runtime.variables??[]).filter(use=>use.kind==='secret').map(secretVersionKey))}|${reader}|${target.id}${target.revision === null ? '' : `@${target.revision}`}`;
  }

  #forget(key: string): void {
    const entry = this.#cache.get(key);
    if (entry === undefined) return;
    this.#cache.delete(key);
    this.#cacheBytes -= entry.bytes;
  }

  /** Keeps an outcome within the entry and byte bounds (sizes of its stored artifacts), oldest out first. */
  #remember(key: string, outcome: Extract<ReadOutcome, { ok: true }>): void {
    this.#forget(key);
    if(!outcome.coverage.complete || outcome.absent)return;
    const bytes = outcome.artifacts.reduce((sum, { artifact }) => sum + artifact.body.size, 0);
    const limit = this.#o.nestedCacheBytes ?? DEFAULT_CACHE_BYTES;
    if (bytes > limit) return;
    while (this.#cache.size > 0 && (this.#cache.size >= MAX_CACHED_READS || this.#cacheBytes + bytes > limit)) this.#forget(this.#cache.keys().next().value as string);
    this.#cache.set(key, { at: Date.now(), bytes, outcome });
    this.#cacheBytes += bytes;
  }

  /** Makes the resource's credential values known to the redactor (vault reads only, never a login). */
  async #prime(runtime: ResourceRuntime): Promise<void> {
    try {
      await runtime.login?.prime();
      await runtime.credential?.prime();
    } catch {
      // The credential is read again when a request needs it; that read reports the problem.
    }
  }

  async #plan(
    runtime: ResourceRuntime,
    read: ReadDeclaration,
    subject: ReadSubject,
    args: Record<string, unknown>,
    round: number,
    responses: Record<string, ReadResponse>,
    reads: Record<string, NestedRead>,
    warnings: string[],
  ): Promise<ReadPlanOutput> {
    if (read.request !== undefined) {
      const request = read.request;
      const body = request.body === undefined ? undefined : fillId(request.body, subject.key);
      return {
        requests: [
          {
            key: 'response',
            route: request.route,
            ...(request.params === undefined ? {} : { params: stringMap(request.params, subject.key) }),
            ...(request.query === undefined ? {} : { query: stringMap(request.query, subject.key) }),
            ...(body === undefined ? {} : { body }),
          },
        ],
        done: true,
        original: 'response',
      };
    }
    const input = { round, external: subject, args, settings: runtime.resource.settings, responses, reads };
    const output = await this.#call(runtime, read.plan!, input, 'plan', warnings);
    const parsed = ReadPlanOutput.safeParse(output);
    if (!parsed.success) throw new ConnectorError('PLAN_INVALID', `规划函数第 ${round} 轮的输出不符合 read-plan-output@1：${zodProblem(parsed.error)}`, { layer: 'plugin' });
    return parsed.data;
  }

  async #project(
    runtime: ResourceRuntime,
    read: ReadDeclaration,
    subject: ReadSubject,
    args: Record<string, unknown>,
    original: string,
    responses: Record<string, ReadResponse>,
    reads: Record<string, NestedRead>,
    warnings: string[],
  ): Promise<ReadProjectionOutput> {
    const input = { external: subject, args, settings: runtime.resource.settings, responses, reads, original };
    const output = await this.#call(runtime, read.project!, input, 'project', warnings);
    const parsed = ReadProjectionOutput.safeParse(output);
    if (!parsed.success) throw new ConnectorError('PROJECTION_FAILED', `投影函数的输出不符合 read-projection-output@1：${zodProblem(parsed.error)}`, { layer: 'plugin' });
    return parsed.data;
  }

  async #call(runtime: ResourceRuntime, ref: { module: string; export?: string }, input: unknown, kind: 'plan' | 'project', warnings: string[]): Promise<unknown> {
    const target = { packDir: runtime.pack.directory, module: ref.module, ...(ref.export === undefined ? {} : { export: ref.export }) };
    const retried: { first?: SandboxError } = {};
    try {
      try {
        return await this.#o.callFunction(target, input, kind);
      } catch (error) {
        // A sandbox that could not run or watch the function says nothing about the function (decision 114, D05 R[3]: a reader
        // error is retried inside the service first). Pack functions have no effects, so one more call is safe.
        if (!notTheFunction(error)) throw error;
        retried.first = error;
        const output = await this.#o.callFunction(target, input, kind);
        if (warnings.length < 50) warnings.push(`系统包函数 ${ref.module} 第一次没能在沙箱里运行完（${typeof error.detail.reason === 'string' ? error.detail.reason : error.code}），服务内重试一次成功`);
        return output;
      }
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      const code = error instanceof SandboxError ? error.code : error instanceof RangeError ? 'INPUT_TOO_LARGE' : 'FUNCTION_ERROR';
      const reason = error instanceof SandboxError && typeof error.detail.reason === 'string' ? `，${error.detail.reason}` : '';
      const what = error instanceof SandboxError ? SANDBOX_ERRORS[error.code] : '函数调用无效';
      const unavailable = notTheFunction(error);
      const failed: ConnectorErrorCode = unavailable ? 'SANDBOX_UNAVAILABLE' : kind === 'plan' ? 'FUNCTION_FAILED' : 'PROJECTION_FAILED';
      if (unavailable && retried.first !== undefined) {
        const earlier = typeof retried.first.detail.reason === 'string' ? retried.first.detail.reason : retried.first.code;
        const failure = new ConnectorError(failed, `系统包函数 ${ref.module} 两次都没能在沙箱里运行完（${code}${reason}；第一次 ${earlier}）：${what}`, { layer: 'plugin', detail: { module: ref.module, sandbox: code, attempts: 2 } });
        if (typeof error.detail.message === 'string' && error.detail.message.trim() !== '') this.#adminReasons.set(failure, this.#o.redactor.text(error.detail.message));
        throw failure;
      }
      const failure = new ConnectorError(failed, `系统包函数 ${ref.module} 失败（${code}${reason}）：${what}`, { layer: 'plugin', detail: { module: ref.module, sandbox: code } });
      if (error instanceof SandboxError && typeof error.detail.message === 'string' && error.detail.message.trim() !== '') {
        this.#adminReasons.set(failure, this.#o.redactor.text(error.detail.message));
      }
      throw failure;
    }
  }

  #adminReason(error: ConnectorError): string {
    const detail = this.#adminReasons.get(error);
    return this.#o.redactor.text(`${error.message}${detail ? `；${detail}` : ''}`);
  }

  #location(exchange:HttpExchange):Pick<ReadResponse,'location'|'location_redacted'> {
    const location=exchange.location;
    if(location===undefined)return {};
    let credentials=false;
    try {const url=new URL(location,exchange.url);credentials=url.username!=='' || url.password!=='';} catch {credentials=true;}
    if(location.length>4096 || credentials || this.#o.redactor.text(location)!==location || scanForCredentials(Buffer.from(location)).findings.length)return {location_redacted:true};
    return {location};
  }

  #view(route: string, path: string, query: Record<string, string>, exchange: HttpExchange & { json?: unknown; text?: string }, error: ConnectorError | null): ReadResponse {
    const view: ReadResponse = {
      ok: error === null,
      route,
      path,
      query,
      status: exchange.status,
      media_type: exchange.mediaType,
      size: exchange.bytes.byteLength,
      sha256: exchange.sha256,
      etag: exchange.etag,
      ...this.#location(exchange),
      error: error === null ? null : { code: error.code, message: this.#o.redactor.text(error.message) },
    };
    const kind = exchange.route.response;
    if (kind === 'bytes') return view;
    if (exchange.json !== undefined) return { ...view, json: exchange.json };
    const text = exchange.text ?? decodeText(exchange.bytes, exchange.mediaType);
    if (kind === 'json') {
      try {
        return { ...view, json: JSON.parse(text) };
      } catch {
        return { ...view, text };
      }
    }
    return { ...view, text };
  }

  async #parsed(view: ReadResponse, parser: string, bytes: Uint8Array, mediaType: string): Promise<ReadResponse> {
    if (!view.ok) return view;
    await this.#o.parsers.refresh?.();
    const found = this.#o.parsers.get(parser);
    if (found === undefined) return { ...view, ok: false, error: { code: 'SOURCE_MALFORMED', message: `没有核心解析器 ${parser}` } };
    try {
      const doc = await parseDocument(found, bytes, { mediaType });
      return { ...view, model: doc.model };
    } catch (error) {
      return { ...view, ok: false, error: { code: 'SOURCE_MALFORMED', message: `${parser} 解析失败：${this.#o.redactor.text((error as Error).message).slice(0, 300)}` } };
    }
  }

  #event(event: string, detail: Record<string, unknown>): void {
    if (this.#o.log === undefined) return;
    try {
      this.#o.log({ at: this.#o.now().toISOString(), event, resource: typeof detail.resource === 'string' ? detail.resource : null, ...(this.#o.redactor.value(detail) as Record<string, unknown>) });
    } catch {
      // A failing log sink never fails a read.
    }
  }
}

