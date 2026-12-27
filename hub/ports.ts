import type {ProtocolCode} from '../contracts/generated/protocol.ts';
import type {SourceAbsent} from '../contracts/src/resources.ts';
// Interfaces between packages that are built at the same time. A package that provides a port exports a factory returning it
// from its api.ts; a package that needs one takes it as an argument and imports nothing else of the provider. Tests use fakes.
// A port answers only what its consumers need; whatever else a provider offers stays in the provider's own api.ts.
import type { z } from 'zod';
import type { EntryKind, PackKind, RequestKind, ExitAction } from '../contracts/generated/vocabulary.ts';
import type { PathChange } from '../contracts/src/views.ts';
import type { Coverage } from '../contracts/src/common.ts';
import type { ResultStatistics } from '../contracts/src/result-summary.ts';
import type { ChecksFile, LedgerFile, KnowledgeFile, SkillDeclaration, PackManifest, RequirementsFile, SlotsFile, WorkflowFile } from '../contracts/src/pack.ts';
import type { PackSummary } from '../contracts/src/run.ts';
import type { ProductDeclaration, KnownBuild } from '../contracts/src/product.ts';
import type { ProtocolError } from '../contracts/src/common.ts';
import type { RunRecord, RunRecordView } from '../contracts/src/run.ts';
import type { PackContextView, ResolveReferenceInput, ResolveReferenceOutput, StartRunInput, StartRunOutput, SubmitResultOutput, GetNodesOutput } from '../contracts/src/tools.ts';
import type { ValidationResult } from '../contracts/src/validation.ts';
import type { Acceptance } from '../contracts/generated/vocabulary.ts';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { DispatchService } from './dispatch/api.ts';
import type { LeaseService } from './leases/api.ts';
import type { Page, Principal, RecordsKit, SourceArtifact, RecordStore, StoredRecord } from './records/api.ts';
import type { TreeReader } from './refs/api.ts';
import type { CatalogView } from './rules/api.ts';

// ---------------------------------------------------------------- packs (provided by runs)

export interface KnowledgeRunReadPort {
  runById(store: RecordStore, id: string): Promise<StoredRecord<RunRecord> | null>;
  canViewRun(user: Principal, run: RunRecord, store: RecordStore): Promise<boolean>;
}

export interface KnowledgePackReadPort {
  readPackDirectory(directory: string): Promise<
    | { ok: true; pack: { digest: string; manifest: Pick<PackManifest, 'id' | 'version' | 'kind'>; files: Array<{ path: string; bytes: Uint8Array }> } }
    | { ok: false }
  >;
  packSchema(json: Record<string, unknown>): { ok: true; schema: z.ZodType } | { ok: false; problem: string };
}

export interface SkillPackInfo {
  id: string;
  version: string;
  digest: string;
  space?: string;
  kind: PackKind;
  manifest: Pick<PackManifest, 'dependencies'>;
}

export interface OpenedSkillPack {
  info: SkillPackInfo;
  handle: { directory: string };
  declarations: { kind: 'skill'; skill: SkillDeclaration } | { kind: Exclude<PackKind, 'skill'> };
}

export interface SkillParserRegistryPort {
  installedSkills(): Promise<OpenedSkillPack[]>;
  open(digest: string): Promise<OpenedSkillPack | null>;
  personal?: {
    open(space: string, digest: string): Promise<OpenedSkillPack | null>;
    resolve(principal: Principal, space: string, ref: string): Promise<SkillPackInfo | null>;
    skills(principal: Principal): Promise<OpenedSkillPack[]>;
    mayUse(principal: Principal, space: string, pack: string): Promise<boolean>;
  };
}

/** A published pack version, extracted into a read-only directory that pack functions run in. */
export interface PackHandle {
  space?: import('../contracts/src/spaces.ts').SpaceId;
  team_shared?: true;
  id: string;
  version: string;
  /** SHA-256 of the pack content: the digest its publication is bound to. */
  digest: string;
  kind: PackKind;
  directory: string;
  /** Set by `packByDigest` alone, on the content of a version that was withdrawn: what a record was bound to can still be read from it, and it is never run. */
  withdrawn?: true;
}

/** A product pack with its validated product.json. */
export interface ProductHandle extends PackHandle {
  kind: Extract<PackKind, 'product'>;
  product: ProductDeclaration;
}

export interface PacksPort {
  /** `id` (latest published version) or `id@version`. Null when unknown, withdrawn or retired. */
  pack(ref: string): Promise<PackHandle | null>;
  /**
   * The published pack whose content has this digest, whether or not its version is still the one in use: only the version in
   * use resolves by name, and what a record was bound to is still what that content declares. A resource that was configured
   * with a system pack goes on reading through that content after a newer version replaced it, until it is moved or its version
   * is withdrawn (B04 R[1]); the handle of a withdrawn version has `withdrawn: true`, can be read for what it declared and is
   * never run. Null when the Hub holds no pack of this digest.
   */
  packByDigest?(digest: string): Promise<PackHandle | null>;
  /** The latest published product pack that declares this name (case-insensitive, any of its names). */
  productByName(name: string): Promise<ProductHandle | null>;
  productById(id: string): Promise<ProductHandle | null>;
  products(): Promise<ProductHandle[]>;
  /** Product lines whose knowledge the user may read: those bound by a pack assigned to them. Admins read every product. */
  readableProducts(user: Principal): Promise<ReadonlySet<string>>;
}

/**
 * A published workflow pack version, loaded and validated. Everything a run needs from the pack is here; table files and
 * functions are read from `pack.directory` (tables by the engine, functions by the sandbox).
 */
export interface LoadedWorkflow {
  /** Owner of this publication, for package repair exits; absent only on legacy test ports. */
  owner?: string;
  pack: PackHandle;
  manifest: PackManifest;
  workflow: WorkflowFile;
  requirements: RequirementsFile['requirements'];
  /** The declared effect rows (V07 R[5]): the rounds a dispatch row writes decide the repetition in force. */
  effects?: RequirementsFile['effects'];
  checks: ChecksFile['checks'];
  slots: SlotsFile;
  knowledge: KnowledgeFile | null;
  ledger?: LedgerFile | null;
  /** SKILL.md: the procedure start_run hands to the model, as plain text. */
  instructions: string;
  /** SHA-256 of the SKILL.md bytes. */
  instructionsDigest: string;
  /** JSON of a pack file (a table under tables/ or policies/), parsed; throws when the file is not in the pack. */
  readJson(path: string): unknown;
}

/** Why forUser had no workflow. null from absence means the version is published, assigned and not withdrawn. */
/** `uninstalled`: a skill pack version that exists and is not installed on this Hub (installation is Hub-wide, not per user). */
export type WorkflowAbsence = 'unknown' | 'unassigned' | 'uninstalled' | 'withdrawn' | 'disabled';

/** What the engine needs of the pack registry (provided by runs/packs, consumed by runs/engine and the server). */
export interface WorkflowStore {
  /** Owner of a published workflow version, for named B07 repair requests. */
  ownerOf?(digest: string, space?: string): Promise<string | null>;
  publicationOf?(digest: string, space?: string): Promise<string | null>;
  /**
   * A version the user may use: `id` (latest published, assigned to the user) or `id@version`. Unknown, unassigned and withdrawn give the
   * same null. A call that holds a narrow authority (`CallContext.authority`) may also use the one pack that authority names, assigned
   * or not; the version rules are the same.
   */
  forUser(user: Principal, ref: string, space?: string, authority?: CallAuthority): Promise<LoadedWorkflow | null>;
  /** Installed skill packages may expose local tools without declaring a workflow method. */
  skillForTools?(user: Principal, ref: string): Promise<Pick<LoadedWorkflow, 'pack' | 'manifest'> | null>;
  /**
   * Admin-log reason when forUser returned null. Does not extract the pack. null means the version is published, assigned
   * and not withdrawn, so the caller has another reason (for example the manifest has no tools/).
   * Optional so a store that only implements forUser keeps the combined note.
   */
  absence?(user: Principal, ref: string, space?: string): Promise<WorkflowAbsence | null>;
  /** The exact version a run froze, by pack digest. Answers even after a withdrawal, so that existing runs can be read and finished. */
  byDigest(digest: string, space?: string): Promise<LoadedWorkflow | null>;
  /**
   * list_task_packs: the packs the user may use, with their requirements and inputs. Product and system packs never appear. With `pack`, the entries of
   * that id alone, the very ones that the whole list has.
   */
  summaries(user: Principal, pack?: string): Promise<PackSummary[]>;
}

// ---------------------------------------------------------------- external systems (provided by connectors)

export interface CachedRevision {
  sha256: string;
  etag?: string | null;
  last_modified?: string | null;
  content_length?: number | null;
}

export interface ExternalReadHttpMeta {
  etag: string | null;
  last_modified: string | null;
  not_modified?: boolean;
}

export interface EnsureVersionSearched {
  kind: string;
  location: string;
  outcome: string;
  system_label?: string;
  detail?: string;
}

export interface EnsureVersionResult {
  ok: boolean;
  root: RootInfo | null;
  updated?: boolean;
  offline_restored?: boolean;
  searched: EnsureVersionSearched[];
  query: string[];
  changed_uris?: string[];
  reason?: string;
  /**
   * The code the sync's report gives for the version asked for, when the reading that ended without a root gave one. It is the
   * report row's code, set when any source of the build was absent; `reason` is the text of the step that ended the production,
   * which may be another failure. A member is therefore told the code's meaning, never the reason's words.
   */
  reason_code?: ProtocolCode;
  /**
   * The version has no root and the sync's report gives that as what the source systems say, not as what a failed read left
   * open: the plan read every page it asked for, ran to its end, and the build source does not list the version or lists it
   * with no readable source; or the report's code for the build is SOURCE_ABSENT. Only such an answer is kept longer than one
   * that may be passing. The code is the report's: it is set when any source of the build was absent.
   */
  definite?: true;
  /**
   * The answer is the one a reading ended with that this caller, or one before him, was told to wait for: when that reading ran, and
   * until when the Hub answers with it instead of reading the source systems again.
   */
  read?: { since: string; ended: string; again_at: string };
  /**
   * The version is still being read from the source systems after the bounded time this call waited: since when, and when to ask
   * again. The reading goes on by itself and a later call for the same version joins it. Nothing else of the result is settled yet.
   * previous: the reading before this one ended without a root or with an error; when it ended, and its reason when it gave one.
   */
  pending?: { since: string; retry_at: string; previous?: { ended: string; reason?: string; reason_code?: ProtocolCode } };
}

/**
 * The manual of a version that is not in its knowledge (K01, step 15): what the system that holds the manuals answered when the
 * Hub asked for each manual the product pack declares for the build. absent: every one was asked for and is not there;
 * published: one is there now and the root does not hold it; unknown: a system could not be asked or did not say.
 */
export interface ManualState {
  state: 'absent' | 'published' | 'unknown';
  build: string;
  line: string | null;
  asked: Array<{ external: string; label: string | null; outcome: 'absent' | 'present' | 'unavailable' }>;
}

export interface CacheRestoreResult {
  product: string;
  version_key: string;
  restored: boolean;
  root: string | null;
  reason?: string;
}

export interface ExternalReadContext {
  feeding_offset?: import('../contracts/src/feeding.ts').FeedingOffset;
  /** Private diagnostics for the calling service; never part of read content. */
  adminNote?:(reason:string)=>void;
  /** Ordinary-variable decisions frozen for this caller; never persisted as run parameters. */
  variables?: ReadonlyMap<string,string>;
  /** Whose credential and visibility the read uses: the user of a run, or an admin for a standing sync. */
  principal: Principal;
  run?: string | null;
  /** For an input of a run that is being started: its workflow, and the run it follows, which the caller may read. */
  workflow?: string;
  predecessor?: string;
  /** Free text for the admin log, for example "sync" or "expected source". */
  purpose: string;
  /** A read for a run that is being started (it has no run id yet): what it reads is kept as a run's read would be. */
  bindPending?: boolean;
  /** Composition already selected by the caller; it is never replaced with a newer production. */
  composition?: string | null;
  /** Product-wide snapshot selected before the run is persisted; null explicitly means none. */
  unversioned?: {root:string;composition:string} | null;
  /** Canonical name of the build selected by the run; absent on legacy callers. */
  build?:string;
  /** Cached revision validators for conditional HTTP GET (RFC 9110 / WebDAV). */
  cachedRevision?: CachedRevision;
  /** Aborted once the caller has no use for the answer: a request that was sent is waited for, and nothing more is sent. */
  signal?: AbortSignal;
}

/** Names the engine looks for in the artifacts of a read: the response as received, the content to parse, and metadata about the object. */
export const EXTERNAL_ARTIFACT = { original: 'original', content: 'content', meta: 'meta' } as const;

export interface ExternalArtifact {
  /** `original` for the response as received; a derived artifact has the name its system pack gave it (`content`, `meta`, ...). */
  name: string;
  artifact: SourceArtifact;
}

/**
 * Result of reading one external object. On success the artifact named `original` is the response as received (stored by
 * SHA-256 before anything interprets it) and the others are artifacts derived from it by the system pack's projection. When a
 * `content` artifact exists it is what a consumer parses; otherwise the original is. A failure is never an exception: `reason`
 * is for the admin log; inputError is a deterministic caller-input problem safe for an authorized reader,
 * while read exhaustion carries retry metadata and permission failures remain neutral.
 */
export interface ExternalRedirect {status:number;location:string|null;observed_at:string;location_redacted?:true}

export interface ExternalReadRetry {code:string;at:string;attempts:number}

export type ExternalRead =
  | { ok: true; id: string; revision: string | null; artifacts: ExternalArtifact[]; manifest: string; coverage?:Coverage;absent?:SourceAbsent; http_meta?: ExternalReadHttpMeta }
  | { ok: false; id: string; reason: string; manifest?:string|null; retry?:ExternalReadRetry; redirect?:ExternalRedirect; inputError?: InputError };

/** What a reader of the system is told of an object held for review (D05 R[3]): that it exists, and when that was read. */

/** A caller-input problem of a read, with the claim fields its answer carries (D05 R[8]): grounds, qualifier, the missing fact. */
export type InputError = { code?:ProtocolCode; message: string; fix: string } & Pick<ProtocolError, 'grounds' | 'warrant' | 'provenance' | 'collected_at' | 'coverage' | 'missing' | 'hypotheses' | 'options' | 'options_coverage'>;

export interface ExternalReaderPort {
  /** Whether some enabled resource declares this external object type (`system:type:id`). */
  accepts(id: string, context?:ExternalReadContext): Promise<boolean>;
  /** Permitted external object types (`system:type`) across enabled resources for this caller. */
  acceptedTypes?(principal: Principal): Promise<string[]>;
  /** Human system/resource labels keyed by external type (`system:type`) and prefix (`system`) for this caller. */
  describeExternalTypes?(principal: Principal): Promise<Record<string, string>>;
  read(id: string, context: ExternalReadContext): Promise<ExternalRead>;
}

// ---------------------------------------------------------------- runs (provided by runs-engine, consumed by the server)

/**
 * A narrow authority a call holds on top of what the user was assigned: the one workflow pack it may start without an assignment
 * (D06 R[8], decision 5). The assembly's restricted run port of a hosted component sets it after checking the call against the grant
 * that component declared; a request never carries one.
 */
export interface CallAuthority {
  readonly pack: string;
}

/** What the server knows about the call: the W3C trace id and the client session id it observed (Circle-Session-Id). */
export interface CallContext {
  traceId: string;
  sessionId: string | null;
  /** Aborted once the caller is gone: it closed the connection or cancelled the request. */
  signal?: AbortSignal;
  /** Set only by the assembly's restricted run port of a hosted component; the engine lets this call start that one pack unassigned. */
  authority?: CallAuthority;
  /** The real reason behind a neutral answer (absent, forbidden, failed): admins see it in the call log, the caller never does. */
  adminNote?: (reason: string) => void;
}

/** A service answers with the tool output minus the trace id, which only the server knows. */
export type Untraced<T> = Omit<T, 'trace'>;

export interface RunSubmissionView {
  /** Digest of the stored submission record. */
  record: string;
  received_at: string;
  acceptance: Acceptance | null;
  errors: ProtocolError[];
  /** Digest of the validation_result record, when the submission was accepted. */
  result: string | null;
}

export interface RunRequestView {
  record:string; answer_action?:ExitAction; run?:string; pack_digest?:string; job?:string; sources?:string[]; kind:RequestKind; audience:string; due:string; missing:string; next_action:string;
  source:string; code:string; item?:string; requirement?:string;
  /** The record that closed the request; null while it waits. */
  answered_by:string|null;
  /** Set when a later accepted result of the run voided the request instead of an answer closing it (B07 R[10]). */
  superseded?:true;
}

/** Everything the console shows about one run. */
export interface RunDetail {
  /** Live read qualifier, outside immutable run/result records and their digests. */
  rule_withdrawn?: true;
  grounds_withdrawn?: string[];
  grounds_withdrawn_hidden_count?:number;
  /**
   * Run sources whose run-held personal copy a purge removed (owner ruling 3, issue 141): the grounds are unavailable for
   * the registered reason GROUNDS_PURGED. Live read qualifier; the run and result records are unchanged.
   */
  grounds_purged?:Array<{reference:string;at:string}>;
  management?:{record:string;disposition:'abandon';result:string|null};
  run: RunRecordView;
  submissions: RunSubmissionView[];
  requests?: RunRequestView[];
  /** The latest validation result (an accepted submission, or the result of a production run), with its record digest. */
  latest: { record: string; result: ValidationResult } | null;
  /** The result computed at start_run (submission equals this run record's digest), never a later commentary result. */
  production: { record: string; result: ValidationResult } | null;
  /** Present only when the read was bounded (RunHistoryOptions): the window of submissions listed and how to reach the older ones. */
  history?: { limit: number; next: string | null; /** The submission behind the current result when it is older than the window; listed first. */ pinned?: string };
}

/** Ask for a window of the newest submissions instead of the whole history (the console detail page); results are read for these rows only. */
export interface RunHistoryOptions {
  history?: { limit: number; before?: string | null };
  /** `waiting` lists the requests still waiting only: a page that shows no answered or voided request leaves those unread. */
  requests?: 'waiting';
}

export interface RunListing extends Page<RunRecordView> {requests?:RunRequestView[];overdue_requests?:RunRequestView[];open_runs?:string[]}
/** Protected result heads for list rows and aggregate charts, without submission/request detail or display qualifiers. */
export type RunSummary=Pick<RunDetail,'run'|'latest'|'production'|'management'>;
export type RunStatistics = ResultStatistics;

/**
 * What a run sealed when it was opened beside what a run opened now would seal (decision 232). `changed` is null where the Hub cannot tell now
 * (the pack is not readable, the knowledge is still being read, the external system did not answer): not known is not changed.
 */
export interface RunInputsNow {
  schema: 'run-inputs@1'; run: string;
  /** The workflow pack: the version the run is locked to and the one published now. */
  pack: { sealed: string; now: string | null; changed: boolean | null };
  /**
   * The knowledge root and the product pack that made it; null for a run bound to no product. `pending` while the Hub is reading the version again.
   * `changed` is about what the run depends on (decision 254): the product pack and, for a workflow bound to catalogs, those catalogs. A root that differs
   * from the sealed one only in the rest of the tree (manuals, notes: reference, no condition of a run) is not changed, and `reference_changed` says so.
   */
  knowledge: { sealed: { root: string; product_pack: string | null }; now: { root: string; product_pack: string } | null; changed: boolean | null; reference_changed?: true; pending?: true; reason?: string } | null;
  /** Each source the run read from an external system, read again without the revision it was read at. */
  sources: Array<{ slot: string | null; external: string; changed: boolean | null }>;
  /** The build on the devices the booking of the run's lineage holds, read from the devices now; `sealed` is the build the run is locked to (for a booking, the build seen when it was taken). Null for a run with no booking. */
  devices: { sealed: string | null; now: Array<{ label: string; build: string | null; base: string | null; reference?: string; observed_at?: string }>; changed: boolean | null; reason?: string } | null;
}
export interface ExportedSuccessor { run: string; pack: string; started_at: string; predecessor: string | null; parameters: Record<string, unknown>; sources: Array<{ slot: string | null; reference: string }> }
export interface ExportedJob {
  job: string; verification_run: string; plan_run: string; items: string[]; sha256: string; ended: 'done' | 'unknown' | null; outcome: string; frozen: boolean;
  /** Where the target refused the job, by its own word. */
  rejection_stage?: string;
  /** residue: the fact is about state that earlier work left on a device. A program asks this, and not the words of the fact. */
  missing_facts?: Array<{ fact: string; next_action: string; residue?: true }>; next_action?: string;
  member_missing_facts?: Array<{ fact: string; next_action: string; residue?: true }>;
  result: string | null; device_return: string | null;
  rows: Array<{
    item: string; verdict: import('../contracts/generated/vocabulary.ts').Verdict;
    qualifier?: { epistemic: import('../contracts/generated/vocabulary.ts').Epistemic; marks: import('../contracts/generated/vocabulary.ts').QualifierMark[] };
    accepted_as_fact?: false; missing_facts?: string[]; missing_fact?: string; next_action?: string;
    code?: string;
    reported_verdict?: import('../contracts/generated/vocabulary.ts').Verdict | null;
    execution_contexts?: import('../contracts/src/execution-context.ts').ExecutionCheck;
    report_check?: { condition: string; pointer: string; declared_pointer: string; resolved: boolean; present: boolean; actual_sha256: string; result_definition_sha256: string; mapped_verdict?: import('../contracts/generated/vocabulary.ts').Verdict; missing_fact?: string; next_action?: string };
    evidence?: { log?: string; sessions?: Record<string, string> };
  }> | null;
}

export interface RunsService {
  requestRunAbandon?(user: Principal, run: string, reason: string): Promise<RunRequestView>;
  abandonRun?(user:Principal,run:string,request:string,reason:string):Promise<{record:string;result:ValidationResult;decision:string;created:boolean;current:boolean}>;
  /** The requests the user may see, of one run or of all; `waiting` leaves out, and does not read, the answered and the voided ones. */
  listRequests?(user: Principal, run?: string, options?: { waiting?: boolean }): Promise<RunRequestView[]>;
  /** An absent pack or predecessor answers SOURCE_ABSENT, one the user may not use SOURCE_NOT_PERMITTED (D05 R[3]), with the tool's empty shape. */
  startRun(user: Principal, input: z.infer<typeof StartRunInput>, context: CallContext): Promise<Untraced<z.infer<typeof StartRunOutput>>>;
  /** `args` are the raw arguments of the call: they are stored as received before anything else (W07). */
  submitResult(user: Principal, args: Record<string, unknown>, context: CallContext): Promise<Untraced<z.infer<typeof SubmitResultOutput>>>;
  resolveReference(user: Principal, input: z.infer<typeof ResolveReferenceInput>, context: CallContext): Promise<Untraced<z.infer<typeof ResolveReferenceOutput>>>;
  /** Own runs for a user, any run for an admin; null when absent or forbidden. */
  getRun(user: Principal, run: string, options?: RunHistoryOptions): Promise<RunDetail | null>;
  getRunSummary?(user:Principal,run:string):Promise<RunSummary|null>;
  /** The fields run visibility and `canSeeRun` decide on, null exactly when `getRun` answers null; reads no submission, result or request. */
  runHeader?(user:Principal,run:string):Promise<Pick<RunRecord,'runner'|'host'|'pack_space'|'private_member_run'>|null>;
  /** The `run` of `getRun`'s detail, null exactly when `getRun` answers null, without reading what was handed in to the run. */
  runView?(user:Principal,run:string):Promise<RunDetail['run']|null>;
  /** Whether `getRun` would answer for this run, by the same visibility rule and without reading its submissions or results. */
  runVisible?(user:Principal,run:string):Promise<boolean>;
  getRunStatistics?(user:Principal,run:string):Promise<RunStatistics|null>;
  getRunStatisticsBatch?(user:Principal,runs:readonly string[]):Promise<Map<string,RunStatistics>>;
  listWaitingRequestsForRuns?(user:Principal,runs:readonly string[]):Promise<RunRequestView[]>;
  /** Recheck an individual immutable result against current run and ground permissions. */
  resultState?(user:Principal,result:ValidationResult):Promise<{readable:boolean;grounds_withdrawn:string[];grounds_withdrawn_hidden_count?:number}>;
  requestReadable?(user:Principal,request:import('./requests/api.ts').RequestBody):Promise<boolean>;
  /** `result: false` answers the run alone: the accepted result and its submission are not read and come back null. */
  exportRun?(user: Principal, run: string, options?: { result?: boolean }): Promise<{ run: RunDetail['run']; run_reference: string; accepted_result_reference: string | null; result: ValidationResult | null; submission: unknown | null } | null>;
  exportJobs?(user: Principal, run: string, options?: { version: 2 }): Promise<{ run: string; jobs: Array<ExportedJob & { ended_at?: string | null }> } | null>;
  exportSuccessors?(user: Principal, run: string): Promise<{ run: string; successors: ExportedSuccessor[] } | null>;
  exportInputs?(user: Principal, run: string): Promise<RunInputsNow | null>;
  exportHistory?(user: Principal, run: string, options?: { limit?: number }): Promise<import('../contracts/src/run.ts').RunHistoryExport | null>;
  exportLate?(user: Principal, run: string): Promise<{ ok: true; body: import('../contracts/src/run.ts').RunLateExport } | { ok: false; reason: 'no_late' } | null>;
  /** Own runs for a user, every run for an admin, newest first. */
  /** `requests: false` leaves out requests, overdue_requests and open_runs, which read every request the user may see. */
  listRuns(user: Principal, query?: { pack?: string; limit?: number; cursor?: string | null; requests?: boolean }): Promise<RunListing>;
  /**
   * list_task_packs (decision 113): what the run context of these listed packs would hold now — the lease view of each declared
   * prefix and the newest device observations; null when none of them declares the leases or observations context.
   */
  packContext?(user: Principal, packs: ReadonlyArray<Pick<PackSummary, 'pack' | 'run_context'>>): Promise<PackContextView | null>;
}

// ---------------------------------------------------------------- read-only listings for the console

export interface PackListing {
  space?: import('../contracts/src/spaces.ts').SpaceId;
  id: string;
  version: string;
  kind: PackKind;
  title: string;
  /** User id of the owner (the subject of the first publication). */
  owner: string;
  digest: string;
  published_at: string;
  withdrawn: boolean;
  /** Product packs: assigned to the whole Hub by an admin. */
  active: boolean;
  /** Samples by source, summed over checks (workflow packs). */
  samples: Record<string, number>;
  /** User ids the pack is assigned to; filled for admins only. */
  assigned_to?: string[];
  assigned_teams?: string[];
  embeds?: import('../contracts/src/pack.ts').EmbeddedModule[];
  dependencies?: import('../contracts/src/pack.ts').SkillDependency[];
}

/** Provided by runs-packs. A user lists the packs assigned to them; an admin lists every pack. */
export interface PackCatalogPort {
  list(user: Principal): Promise<PackListing[]>;
  skillDeclaration?(id: string, version: string): Promise<{ parsers: number; modules: import('../contracts/src/pack.ts').SkillModule[] } | null>;
}

export interface ResourceListing {
  assigned?: { teams: string[]; all: boolean };
  /** A broken bound profile, admins only; absence is never silently treated as disabled. */
  binding_error?:{code:string;message:string;fix:string};
  id: string;
  system_pack: string;
  name: string;
  environment: string;
  enabled: boolean;
  /** Base URL of each role; filled for admins only. */
  origins?: Record<string, string>;
  /** Origins declared as allowed to carry credentials over plain HTTP; filled for admins only. */
  allow_plaintext?: string[];
}

export interface ResourceCatalogPort {
  list(user: Principal): Promise<ResourceListing[]>;
}

// ---------------------------------------------------------------- knowledge (provided by knowledge)

export interface RootInfo<B extends KnownBuild | null = KnownBuild> {
  /** Product command rules attested by this exact locked composition, when supplied by a knowledge backend. */
  command_policy?: import('../contracts/src/product.ts').CommandPolicy;
  /** Root node digest: what a run locks and what tree references name. Equal content gives equal roots. */
  root: string;
  /** Digest of the tree_root record that composed it (the build it was produced for and what every entry rests on). */
  composition: string;
  product: string;
  build: B;
  source_count?: number;
  produced_at: string;
}

export interface NodesQuery {
  run?: string;
  feeding_offset?: import('../contracts/src/feeding.ts').FeedingOffset;
  root: string;
  composition?: string | null;
  /** Node paths as returned by earlier calls, `/` for the root. */
  paths: string[];
  /** Levels below each path. */
  depth: number;
  cursor?: string | null;
}

/** The node view get_nodes returns (contracts/src/tools.ts). */
export type NodeViews = NonNullable<z.infer<typeof GetNodesOutput>['nodes']>;

export interface NodesPage {
  nodes: NodeViews;
  next: string | null;
  coverage: Coverage;
  /** The paths asked for that give no node, and why; the same on every page of a read. */
  missed?: MissedPath[];
}

/** A path that gives no node. Only SOURCE_ABSENT says that it is not there (D05 R[3]). */
export interface MissedPath {
  path: string;
  /** SOURCE_NOT_PERMITTED: the reader has no right to read `level`. SOURCE_UNAVAILABLE: it was not looked at, and nothing is said of whether it is there. */
  code: Extract<ProtocolCode, 'SOURCE_ABSENT' | 'SOURCE_NOT_PERMITTED' | 'SOURCE_UNAVAILABLE'>;
  /** SOURCE_ABSENT: the first level of the path that is not there. A tree without a level says nothing of what would stand below it. */
  level: string;
}

/** What is left of a page for one part of a read. */
export interface PageRoom {
  nodes: number;
  bytes: number;
}

/** Tree paths where two roots differ: nodes or entries only in `to`, only in `from`, or changed in content. */
export interface RootDiff {
  from: string;
  to: string;
  added: string[];
  removed: string[];
  modified: string[];
}

/**
 * The entry-level version difference of two roots (K01 R[1]: the version difference is the regression scope): every path
 * whose own entries of the given kinds differ, with their digests in each root and the change kind (axis change_kind).
 */
export interface EntryDiff {
  from: string;
  to: string;
  kinds: EntryKind[];
  /** Sorted by path (code units of the canonical path text); at most `limit`. */
  changes: PathChange[];
  /** Every changed path, also those beyond the limit. */
  total: number;
  truncated: boolean;
}

/** A build name, a version line, or both. A named build selects its own line. */
export interface ReadRootQuery {
  build?: string | null;
  line?: string | null;
}

/**
 * The root a run locks and a view reads. `source` says which pointer won. `sync` is the sync root only when it is a
 * different digest from the seedling; views name both digests in that case.
 */
export interface ReadRoot {
  info: RootInfo;
  source: 'seedling' | 'sync';
  sync: RootInfo | null;
}

export interface KnowledgePort {
  personalSync?:import('./knowledge/api.ts').PersonalKnowledgeSync;
  memory?:import('./knowledge/api.ts').MemoryDocuments;
  spaces?: import('./knowledge/api.ts').KnowledgeSpaces;
  feeding?:import('./knowledge/api.ts').FeedingLayer;
  flows?: import('./knowledge/api.ts').KnowledgeFlows;
  seedlingRoot?(product:string,line:string):Promise<RootInfo|null>;
  /** Seedling pointer of the line, otherwise the sync root. Absent on older ports; runs then keep the seedling-then-sync fallback. */
  rootForRead?(product: string, query: ReadRootQuery): Promise<ReadRoot | null>;
  /** Current product-wide root; absent on older ports. */
  unversionedRoot?(product: string): Promise<(RootInfo<null> & { source_count: number }) | null>;
  /** Sources recorded in the compositions of a root. */
  rootSources?(root: string): Promise<import('../contracts/src/knowledge.ts').RootSource[]>;
  /** Builds the knowledge base knows for a product, any name family, newest first. */
  builds(product: string, filter?: { line?: string; released?: boolean }): Promise<KnownBuild[]>;
  /** Whether this product has at least one produced root, without enumerating every build. */
  hasRoot?(product: string): Promise<boolean>;
  /** Any build name, of any family, to the build record whose tree it uses (aliases resolved). Null when unknown. */
  resolveBuild(product: string, name: string): Promise<KnownBuild | null>;
  /** The root of the newest produced build of a version line. */
  currentRoot(product: string, line: string): Promise<RootInfo | null>;
  /** The sync root a build name resolves to: the latest completed production of its base. */
  rootOfBuild(product: string, name: string): Promise<RootInfo | null>;
  /** Every composition record of a root digest (equal content from different builds shares one root). */
  rootInfo(root: string): Promise<RootInfo<KnownBuild | null>[]>;
  /**
   * Whether a catalog is the same in two roots for what a workflow's checks read of it: the same declaration and, where the roots differ,
   * the same members by syntax, access level and native types (a member that differs only in its descriptive fields is the same); null when
   * one of the roots is unknown or does not declare the catalog. Absent on older ports.
   */
  sameCatalog?(from: string, to: string, catalogId: string): Promise<boolean | null>;
  /** The closed catalog declared by the product pack, built from the entries of the root; null when the root has none of that id. */
  catalog(root: string, catalogId: string, selection?: {base:string;lines:string[]}): Promise<CatalogView | null>;
  /** Several reads of the tree as one reading: a node, an entry or a composition one of them read is not read again by the others. */
  reading?<T>(operation: () => Promise<T>): Promise<T>;
  /**
   * Reads nodes and entries for reference resolution; permission is enforced inside. `lock.composition` binds the reader to the
   * composition a run locked (RootInfo.composition): grounds and premises come from it alone.
   */
  treeReader(lock?: { composition?: string | null; compositions?: string[] } | null): TreeReader;
  /** Absent and forbidden give the same null (D05 R[3]). */
  getNodes(query: NodesQuery, reader: Principal): Promise<NodesPage | null>;
  subtree?(query: { root: string; paths?: readonly string[]; composition?: string | null }, reader: Principal): Promise<NodeViews | null>;
  diffRoots(from: string, to: string): Promise<RootDiff | null>;
  /**
   * Paths whose own entries of `kinds` differ between the roots: added (only in `to`), removed (only in `from`) or modified,
   * with the digests before and after, sorted by path, at most `limit` (default 20000). Null when a root is unknown. Like
   * diffRoots it takes no reader: callers check the reader first.
   */
  diffEntries(from: string, to: string, options: { kinds: readonly EntryKind[]; limit?: number }): Promise<EntryDiff | null>;
  /** Restores Layer 3 derived trees/builds/pointers offline from Layer 1 objects and Layer 2 manifests without network I/O. */
  restoreFromCache?(by: Principal, products?: readonly string[]): Promise<CacheRestoreResult[]>;
  /** Ensures a build/line is fetched on demand or conditionally revalidated, keeping old content-addressed copies intact. */
  ensureVersionReady?(product: string, target: { build?: string | null; line?: string | null }, by: Principal): Promise<EnsureVersionResult>;
  /** Lists Layer 2 out-of-DB version manifests currently persisted on disk. */
  cachedManifests?(product?: string): Promise<import('../contracts/src/knowledge.ts').KnowledgeVersionManifest[]>;
  /** Registers an in-process listener invoked when cached source manifests refresh on demand. */
  subscribeCacheUpdates?(listener: (uris: readonly string[]) => void): () => void;
  /**
   * Whether the version a root is the knowledge of has no manual: null when the product pack declares none for the build or the
   * root holds one, else what the system holding the manuals answered for each manual the pack declares.
   */
  manualOf?(product: string, root: string, by: Principal): Promise<ManualState | null>;
}

/** Internal effect-boundary metadata, frozen with the same ordinary-variable snapshot as start_run. */
export interface EffectRegistryPort {
 snapshot(variables:import('./records/api.ts').VariableSnapshot):Promise<{policy:string;executors:string}>;
}

/** Pure re-evaluation of named frozen-package checks; it cannot store submissions or spend repair rounds. */
export interface EffectCheckReplay {
 (input:{run:string;submission:string;result?:string;checks:readonly string[]}):Promise<Record<string,import('../contracts/src/tables.ts').CheckOutcome[]>>;
}

// ---------------------------------------------------------------- hosted components (provided by a component, consumed by the server)

/**
 * What a hosted component declares it may start on a member's behalf (decision 5): one workflow pack and, for one of its parameters, the
 * values that parameter may take. The assembly enforces it on every call; the component cannot widen it.
 */
export interface RunGrant {
  readonly pack: string;
  readonly parameter: string;
  readonly values: readonly string[];
}

/**
 * What only the Hub may do for a member's environment, done as the Hub's own act with the member named (decision 2): it writes the
 * named documents an environment's runs read. A component asks; it writes none of them itself and no member's request writes one.
 */
export interface HostedEnvironments {
  /**
   * Publishes the named inventory document of one member's environment (the document the booking workflow reads) and answers its
   * name and digest; the same manifest again changes nothing. Refused, with the reason, when the name is taken by a document the Hub
   * did not make for this environment.
   */
  publishInventory(input: { owner: { id: string; name: string }; environment: string; manifest: unknown }): Promise<{ ok: true; document: string; sha256: string } | { ok: false; message: string }>;
  /**
   * The verification program a member's environment means, with the documents it reads: the one an administrator registered at the
   * address the environment names, or the one the member installed for this very environment (`attachProgram`), whatever address
   * the registration writes. An address only says which program is meant: nothing is sent to an address because a registration
   * writes it. `said` is what the member is told, in words: what is missing and who can supply it.
   */
  program(input: { endpoint: string; environment: string }): Promise<{ ok: true; program: { id: string; documents: Readonly<Record<string, Uint8Array>>; /** Set when the member installed the program from a kit and the Hub now holds other files of it ('another'), or did not keep which files it was installed from ('unrecorded'): the installation is then offered again. */ reinstall?: 'another' | 'unrecorded' } } | { ok: false; said: string; /** True when no program is registered for the environment at all: the one case in which an installation is offered. */ unregistered?: true }>;
  /**
   * Binds the environment to the program: publishes the environment's own copy of each document the program reads, registers the
   * executor that verifies on the environment's devices, and gives it to the owner. All of it is the Hub's own act with the owner named.
   * `check` is what a read-only look through the program said, in words, or null when none was made.
   */
  /**
   * The environments the Hub knows through the executors that cover them (an executor's resources are lease keys <prefix><environment>/<device>):
   * whoever registered them, whatever they are made of, and whom they are given to. This is one model of an environment: what a member
   * may use through an assignment is one of these, whoever registered it, and what he shares through the component is an assignment of
   * these executors. An executor the Hub made for a member's environment (`bind`) that has been disabled since is a binding that was
   * dissolved (`unbind`, or an administrator's command): it makes no environment known.
   */
  known(prefix: string): Promise<KnownEnvironment[]>;
  /**
   * What a member runs on the jump host of his own environment to put a verification program there, when the Hub holds a kit an
   * administrator placed for it (D06 R[9]). The Hub makes a key for this one program, keeps it in its vault and hands the jump host
   * only its digest; the command fetches the kit from the Hub by a code that expires. Nothing is registered yet: that is
   * `attachProgram`, once the program answers. `said` tells why there is no command (no kit, no administrator, an address that
   * cannot be written into a command), in words for the member.
   */
  prepareProgram?(input: {
    owner: { id: string; name: string };
    environment: string;
    /** The jump host as the environment is registered with it. */
    host: string;
    devices: ReadonlyArray<{ name: string; type: string | null; addresses: readonly string[]; build: string | null }>;
    /** The address of the Hub the member's client used: the jump host fetches from the same one. */
    origin: string;
  }): Promise<{ ok: true; command: string; expires_at: string; title: string } | { ok: false; said: string }>;
  /**
   * Registers the program a member installed with that command as a verification program at its address: the Hub's own act with the
   * member named. The address must be on the jump host the environment is registered with, and that host must be the machine that
   * fetched this environment's installation from the Hub while its command was valid; the Hub reads the certificate the program
   * presents there, compares it with the digest the installation reported, calls the program once with the key it made for it,
   * and only then registers it. The key goes to that address and nowhere else, and it opens nothing but this program.
   */
  attachProgram?(input: {
    owner: { id: string; name: string };
    environment: string;
    host: string;
    endpoint: string;
    certificateSha256: string;
  }): Promise<{ ok: true; endpoint: string } | { ok: false; said: string; /** What kind of refusal it is: the receipt is not one the Hub can take, the program does not answer, or the Hub itself lacks something. */ kind: 'receipt' | 'unreachable' | 'setup' }>;
  bind(input: {
    owner: { id: string; name: string };
    environment: string;
    program: string;
    inventory: { sha256: string };
    /** The devices in the order of the inventory document. */
    devices: readonly string[];
    /** The lease keys of the devices. */
    resources: readonly string[];
    /** The environment's own copy of each document the program reads, by slot. */
    documents: Readonly<Record<string, Uint8Array>>;
  }): Promise<{ ok: true; executor: string; check: string | null } | { ok: false; said: string }>;
  /**
   * Dissolves what `bind` made for a member's environment that is being unregistered: the executor the Hub made for it is disabled, so
   * that nothing is verified on its devices and the program it was made from can be bound again, and it is taken back from everybody
   * it was shared with. Its owner keeps it: the name stays his to register again, and nobody else's (a name an executor covers is
   * claimed only by somebody who may use that executor). The Hub's own act with the owner named, like `bind`; an environment that
   * was never bound has nothing to dissolve. `executors` are the ones it made for the environment, `revoked` how many assignments
   * were taken back.
   */
  unbind?(input: { owner: { id: string; name: string }; environment: string }): Promise<{ ok: true; executors: string[]; revoked: number } | { ok: false; said: string }>;
}

/** An environment as the Hub knows it from the executors that cover it. */
export interface KnownEnvironment {
  environment: string;
  /** The executors that cover it: its devices' lease keys are among their resources, or it is their target. */
  executors: ReadonlyArray<{ id: string; enabled: boolean }>;
  /** Whoever registered its lease prefix; null when nobody did. */
  owner: { id: string; name: string } | null;
  /** The name of the inventory document its executors bind, when a document of that digest is published; null otherwise. */
  document: string | null;
  /** Its devices as that document describes them, or by their lease keys when the document cannot be read. */
  devices: ReadonlyArray<{ name: string; type: string | null; addresses: readonly string[]; build: string | null }>;
  /** Whom its executors are given to: accounts, teams, and everybody. */
  assigned: { users: readonly string[]; teams: readonly string[]; everyone: boolean };
}

/** The run port of a hosted component: start a run of the granted pack for a member, and read a run back. */
export interface HostedRuns {
  startRun(user: Principal, input: z.infer<typeof StartRunInput>): Promise<Untraced<z.infer<typeof StartRunOutput>>>;
  getRun(user: Principal, run: string): Promise<RunDetail | null>;
}

/**
 * What the Hub that hosts a component hands it (D06 R[8]): the services it keeps its state in. A component remembers nothing
 * that these hold, so what it says of who holds an environment is what the leases say when it is asked.
 */
export interface HostedComponentDeps {
  records: Pick<RecordsKit, 'store' | 'principals' | 'teams' | 'authorizations'>;
  leases: Pick<LeaseService, 'register' | 'unregister' | 'acquire' | 'release' | 'forceRelease' | 'registrations' | 'view'>;
  /** Active jobs and leased reads of the devices and registered services, without submitting a job. */
  dispatch: Pick<DispatchService, 'activeLeaseJobs'> & Partial<Pick<DispatchService, 'readTarget' | 'readTargetServices' | 'withBookingReadings'>>;
  /** Runs, as far as the component's grant reaches and no further: a component without a grant is handed a port that starts nothing. */
  runs: HostedRuns;
  /** The documents the Hub writes for a member's environment. */
  environments: HostedEnvironments;
  now(): Date;
  /** The operator's log, one line each; never arguments or secrets. */
  log(line: string): void;
}

/**
 * A generic component the Hub hosts in its own process as a standard MCP server at /components/<id>/mcp (D06 R[8]). The server
 * package hosts it without naming it: the assembly hands the components over. The Hub authenticates every request (the caller's
 * own access token or the credential the Hub gave the bot host for a member, as on /mcp), writes its call-log line as a call of that
 * member and bounds its body; the component answers.
 */
export interface HostedComponent {
  /** The component's own name: lowercase letters, digits and hyphens, at most 64 characters. */
  readonly id: string;
  /** A short name for people, at most 120 characters. */
  readonly title: string;
  /**
   * A server for one request of this caller, who is the member the Hub authenticated: never somebody an argument names. The host
   * connects it to one stateless exchange and closes it afterwards, so it holds nothing between requests.
   */
  serverFor(caller: Principal, context?: HostedCallContext): Promise<Server>;
  /**
   * Optional: a few facts of its own for the administrator's page of components and `circle-hub component list`, read for `caller`,
   * the administrator who is looking, so that what it says is what he may see. The Hub shows every label and value as given and
   * knows nothing of what they mean. A value the component cannot read is `null`, which is shown as unknown and never as zero;
   * rejecting means none could be read.
   */
  facts?(caller: Principal): Promise<readonly HostedComponentFact[]>;
  /** Releases what the component holds when the Hub stops: the assembly calls it once the app has answered what was in flight. */
  close?(): Promise<void>;
}

/** What the host knows of one request beside its caller. */
export interface HostedCallContext {
  /** The address of the Hub as this request reached it (scheme, host and port): what the caller's side can reach the Hub by. */
  readonly origin: string;
}

/** One thing a component says of itself on the page of components: a label and its value, in Chinese for people (see `HostedComponent.facts`). */
export interface HostedComponentFact {
  readonly label: string;
  /** A number or a short text; `null` is a value that could not be read. */
  readonly value: string | number | null;
}

/**
 * What the assembly did with one component it was to bring up (D06 R[8]), for the page of components, which lists every one of them,
 * the ones that did not start too. `place` is the position in the assembly's list, from 1: the number the operator's log line names.
 */
export interface HostedComponentAttempt {
  readonly place: number;
  /** The id the assembly declared for it, or its own once it started; null for one that did not start and was declared none. */
  readonly id: string | null;
  /** The title, the same way. */
  readonly title: string | null;
  readonly started: boolean;
  /** The line the operator's log got when it did not start (the error's name, never what it said); null when it started. */
  readonly log: string | null;
}
