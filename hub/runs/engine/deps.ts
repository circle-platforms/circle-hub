import type { DeviceHelpResult, DeviceHelpTarget, DeviceObservation, DeviceReadResult, DeviceReadTarget } from '../../../contracts/src/pack.ts';
import type { ContributionLayer } from '../../knowledge/api.ts';
// What the engine is built from: the records kit parts it writes and reads, the ports of the packages built beside it, the
// parser registry, the sandbox options and the clock. createEngineContext adds the shared caches.
import { MAX_RECORD_BYTES_CEILING, RECORD_COPY_ENVELOPE_BYTES, type Principal, type Principals, type RecordsKit } from '../../records/api.ts';
import type { ExternalReaderPort, KnowledgePort, PacksPort, WorkflowStore } from '../../ports.ts';
import type { LeaseService } from '../../leases/api.ts';
import { createDefaultRegistry, createDocumentCache, type DocumentCache, type ParseOptions, type ParserRegistry } from '../../refs/api.ts';
import type { SandboxLimits, SandboxOptions } from '../../rules/api.ts';
import { createKeyedLock, wellFormed } from './util.ts';

/** One line for the admin log: the real reason behind a neutral answer, or a pack function failure. Never shown to callers. */
export interface AdminLogEntry {
  traceId: string | null;
  run: string | null;
  /** What the engine was doing, for example start_run, submit_result, check consistency. */
  what: string;
  detail: string;
}

export interface RunsEngineDeps {
  effectRegistry?:import('../../ports.ts').EffectRegistryPort;
  dispatch?: { jobs(by: import('../../records/api.ts').Principal,run:string,reservations?:import('../../dispatch/api.ts').RunReservations):Promise<import('../../dispatch/api.ts').RunJob[]>;
    /** The reservations of all runs in one reading, for `jobs`; without it maintenance reads them again for every run. */
    reservations?():Promise<import('../../dispatch/api.ts').RunReservations>;
    reconcile(by:import('../../records/api.ts').Principal,job:string):Promise<import('../../dispatch/api.ts').JobStatus>;
    /** Whether a dispatch is at its checks, with nothing sent yet: maintenance waits for it between two runs. */
    preparing?():boolean;
    /** The runs these jobs are bound to, each with its jobs; without it scheduled maintenance visits every run each pass. */
    runs?(jobs:readonly string[]):Promise<ReadonlyMap<string,readonly string[]>>;
    /** Decision 105 (W03): for an accepted run with a hub_template effect row, report the jobs bound to the run, or, when there
     * is none and the result is ready (every item delivered, no error), let the Hub dispatch and report the reserved job. */
    accepted?(run:string,ready:boolean,caller?:Principal):Promise<import('../../dispatch/api.ts').DispatchNote[]>;
    /** The run's jobs that have not ended and their notes, or null. While one runs, a different submission is stored but not
     * validated, so the run's latest accepted result (what the job verifies again before its submit) stays the one it took. */
    inFlight?(run:string,caller?:Principal):Promise<{jobs:string[];notes:import('../../dispatch/api.ts').DispatchNote[]}|null> };
  /** The records kit parts the engine uses; with `config`, start_run knows the record size limit before it stores anything. */
  records: Pick<RecordsKit, 'store' | 'objects' | 'artifacts'> & {
    variables: Pick<RecordsKit['variables'], 'snapshot'>;
    config?: Pick<RecordsKit['config'], 'limits'>;
    principals: Pick<Principals, 'get'> & Partial<Pick<Principals, 'list'|'lockActive'>>;
    /** Purge facts of run-held personal copies (owner ruling 3, issue 141); absent in kits without personal payloads. */
    personalPayloads?: Pick<NonNullable<RecordsKit['personalPayloads']>,'purgedRunOriginals'>;
  };
  workflows: WorkflowStore;
  packs: PacksPort;
  personalPacks?: import('../api.ts').PersonalPacks;
  knowledge: KnowledgePort & { layers?: { contributions: ContributionLayer } };
  external: ExternalReaderPort;
  /** Core parsers; default the six of hub/refs. */
  parsers?: ParserRegistry;
  /** Passed to every pack function call (requireOsIsolation: false only in synthetic test environments without sandbox-exec). */
  sandbox?: SandboxOptions;
  /** Limits of pack function calls (projection, expected sources, build choice, subject builders, check functions). */
  sandboxLimits?: Partial<SandboxLimits>;
  now?: () => Date;
  /** Window in which repeating start_run with the same client key returns the same run; default 24 hours (D05 R[5]). */
  clientKeyWindowMs?: number;
  /**
   * The release this process serves (the id of release.json in its code root), null in a checkout. A hand-in the Hub refused
   * whole is answered from the stored result only by the release that refused it (D05 R[5]).
   */
  release?: string | null;
  /** Receives the real reasons behind neutral answers and pack function failures (the server writes them as admin notes). */
  adminLog?: (entry: AdminLogEntry) => void;
  /** The lease service (D04 R[0]); without it a workflow that declares leases cannot start. */
  leases?: LeaseService;
  /** Trusted, read-only unfinished jobs by resource key; no fencing data leaves this port. `updates`: the job updates the environment itself. */
  leaseJobs?: (keys: readonly string[]) => Promise<Array<{ key: string; job: string; updates?: true }>>;
  /** What devices behind leases showed (decision 112): the newest observation of each probed seat, and a look at booked devices. */
  observations?: {
    latest(): Promise<DeviceObservation[]>;
    observeLateBooking?(user: Principal, booking: import('../../../contracts/src/run.ts').RunRecord): Promise<DeviceObservation[] | null>;
    observe(user: Principal, run: string, targets: ReadonlyArray<{ inventory: string; device: string; label: string }>): Promise<{ observed: DeviceObservation[]; missing: string | null }>;
    ask?(user: Principal, run: string, targets: ReadonlyArray<DeviceHelpTarget>): Promise<DeviceHelpResult[]>;
    read?(user: Principal, run: string, targets: ReadonlyArray<DeviceReadTarget>): Promise<DeviceReadResult[]>;
  };
}

export const ENGINE_COMPONENT = 'runs.engine@1';
export const DEFAULT_CLIENT_KEY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Pack function calls in flight per evaluation (the sandbox itself runs at most 8 children at a time). */
export const CHECK_PARALLELISM = 8;
export const CHECK_SANDBOX: Partial<SandboxLimits> = { memoryMb: 1024 };
/**
 * The functions that read and write a whole run: the projection reads every bound input and writes every item, the refresh reads
 * a predecessor's whole result and writes every item's overlay. Their input and output grow with the run, so they get the largest
 * input and output the sandbox allows, and more time and memory than a function called for one item (the sandbox allows 120 s and
 * 4,096 MB). On 2026-12-14 the refresh of a plan run of 156 real cases read 17 MB and wrote 7.3 MB, against a sandbox default of
 * 8 MiB of output, and the projection of a merge run writes about four times the size of its batch's plans.
 */
export const RUN_SANDBOX: Partial<SandboxLimits> = { timeoutMs: 60_000, memoryMb: 2048, outputBytes: 64 * 1024 * 1024, inputBytes: 128 * 1024 * 1024 };
/** The generator of the copy the Hub makes of a record that a run binds as an input (the copy is a source the run can cite). */
export const RECORD_COPY_GENERATOR = 'runs.record@1';
/**
 * The limits a record of this Hub, or its copy, is parsed with when a run reads it. A parser's own limits (16 MiB for JSON) bound
 * a file somebody uploads; a record is bounded where it is stored (CIRCLE_HUB_MAX_RECORD_BYTES, at most 256 MiB), and what the Hub
 * stored a later run must be able to read: on 2026-12-14 the result a merge run binds was 7.7 MB for a batch of small cases and
 * about 20 MB for a batch of large ones (decision 247). The node and selector limits grow by the same sixteen times.
 */
export const RECORD_PARSE_LIMITS: ParseOptions = { maxBytes: MAX_RECORD_BYTES_CEILING + RECORD_COPY_ENVELOPE_BYTES, maxNodes: 32_000_000, maxSelectorChars: 1024 * 1024 * 1024 };
/**
 * How long one evaluation keeps its documents readable. The call that hands a submission in and the recheck of that submission
 * before a dispatch read the same documents and take as long; the default of a document cache is the time of one read.
 */
export const ENGINE_CALL_DOCUMENT_MS = 30 * 60_000;
/** The documents of one evaluation: a cache of its own, which its owner disposes when the evaluation ends. */
export const evaluationDocuments = (): DocumentCache => createDocumentCache(32, undefined, ENGINE_CALL_DOCUMENT_MS);

export interface EngineContext {
  /**
   * Installed by read-only entry points and, for the length of that check, by the grounds audience check of a result
   * (groundsAudience), which writes no record; no other admission or commit path uses it.
   */
  queryRead?: <K extends readonly unknown[],T>(key: K, read: (snapshot:K) => Promise<T>) => Promise<T>;
  deps: RunsEngineDeps;
  parsers: ParserRegistry;
  documents: DocumentCache;
  now: () => Date;
  clientKeyWindowMs: number;
  /** The release this process serves, null in a checkout (RunsEngineDeps.release). */
  release: string | null;
  /** Largest record body the store takes (canonical JSON bytes), when the kit's configuration was given. */
  maxRecordBytes: number | null;
  lock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  log: (entry: AdminLogEntry) => void;
}

export function createEngineContext(deps: RunsEngineDeps): EngineContext {
  const window = deps.clientKeyWindowMs ?? DEFAULT_CLIENT_KEY_WINDOW_MS;
  if (!Number.isSafeInteger(window) || window <= 0) throw new RangeError('clientKeyWindowMs must be a positive integer');
  return {
    deps,
    parsers: deps.parsers ?? createDefaultRegistry(),
    documents: createDocumentCache(32),
    now: deps.now ?? (() => new Date()),
    clientKeyWindowMs: window,
    release: deps.release ?? null,
    maxRecordBytes: deps.records.config?.limits.maxRecordBytes ?? null,
    lock: createKeyedLock(),
    log: (entry) => {
      try {
        // Details quote input and pack output: keep them well-formed so that whoever stores the note can.
        deps.adminLog?.({ ...entry, what: wellFormed(entry.what), detail: wellFormed(entry.detail) });
      } catch {
        // The admin log must never change an answer.
      }
    },
  };
}
