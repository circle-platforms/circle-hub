import { parseReference } from '../refs/api.ts';
import type { UnknownExit } from '../../contracts/src/validation.ts';
// Read-only journal projection for the run engine. The dispatch service rechecks the actual administrator per job.
import { z } from 'zod';
import { RunId, Sha256, UserId, IsoTime } from '../../contracts/src/common.ts';
import { IntegrityError, openAppendCursor, readAppended, sha256Hex, type ActionBody, type AppendCursor, type AppendedEntry, type Page, type Principal, type RecordStore, type RecordsKit, type StoredRecord, type Transaction } from '../records/api.ts';
import { holdsPhysicalTarget, isDone, isFrozen } from './journal.ts';
import type { DispatchService, JobStatus } from './service.ts';
const Input=z.object({run:RunId,plan_run:RunId,item:z.string().min(1),items:z.array(z.string().min(1)),sha256:Sha256});
export interface RunJob {
  /** Administrative proof reference; keep it behind an administrator-only read tier, never return raw journal bodies. */
  job:string;record?:string;management_exit?:UnknownExit;verification_run:string;plan_run:string;verification_item:string;items:string[];sha256:string;status:JobStatus;
  /** From the journal, never from the name of the last phase (cleanup such as the target lease release may follow the end):
   * 'done' once the job has its terminal record, 'unknown' once its effect is recorded as unresolved and waits for an
   * administrator, null while it runs. */
  ended:'done'|'unknown'|null;
  ended_at?:string;
  /** Whether the job ended at the effect boundary before any remote call: its journal records the refusal and no response
   * of the target. A refusal at the final boundary, after the connector session, the precheck and the probes, is not one. */
  boundary_refused:boolean;
  /** The executor (runtime environment) the reservation bound; absent when it names none. */
  executor?:string;
}
const remoteResponse=(phase:unknown)=>typeof phase==='string'&&phase.endsWith('.response');
/**
 * The runs these jobs are bound to (as verification run or plan run), each with its jobs among them, from those jobs' journals
 * alone. Job events are indexed by job, not by run: run maintenance asks this about the jobs something just happened to.
 */
export async function dispatchedRuns(records:Pick<RecordsKit,'store'>,jobs:readonly string[]):Promise<Map<string,string[]>>{
  const runs=new Map<string,string[]>();
  for(let at=0;at<jobs.length;at+=128)for(const record of await records.store.findMany<ActionBody>({kind:'action',key:'dispatch.job',values:jobs.slice(at,at+128)})){
    if(record.body.detail.phase!=='reservation')continue;
    const binding=record.body.detail.binding as {job?:unknown;input?:{run?:unknown;plan_run?:unknown}}|undefined;
    if(typeof binding?.job!=='string')continue;
    for(const run of [binding.input?.run,binding.input?.plan_run])if(typeof run==='string'){const bound=runs.get(run)??[];if(!bound.includes(binding.job))bound.push(binding.job);runs.set(run,bound);}
  }
  return runs;
}
/** A reservation's binding as written. It is checked when a run's jobs are read, so a bad record spoils its own run only. */
export interface ReservationBinding {
  job?: unknown;
  run?: unknown;
  executor?: unknown;
  input?: { run?: unknown; plan_run?: unknown; item?: unknown; items?: unknown; sha256?: unknown } | null;
}
export type RunReservations=ReadonlyMap<string,readonly ReservationBinding[]>;

/** Retains only the fields readRunJobs, activeDispatchRuns and run-history inspect, dropping large judgment payloads from memory. */
export function slimReservationBinding(raw: ReservationBinding): ReservationBinding {
  const rawInput = raw.input;
  let input: ReservationBinding['input'];
  if (rawInput && typeof rawInput === 'object') {
    const parsed = Input.safeParse(rawInput);
    input = parsed.success
      ? { run: parsed.data.run, plan_run: parsed.data.plan_run, item: parsed.data.item, items: [...parsed.data.items], sha256: parsed.data.sha256 }
      : { ...(rawInput.run !== undefined ? { run: rawInput.run } : {}), ...(rawInput.plan_run !== undefined ? { plan_run: rawInput.plan_run } : {}) };
  } else {
    input = rawInput;
  }
  return {
    ...(raw.job !== undefined ? { job: raw.job } : {}),
    ...(raw.run !== undefined ? { run: raw.run } : {}),
    ...(raw.executor !== undefined ? { executor: raw.executor } : {}),
    ...(raw.input !== undefined ? { input } : {}),
  };
}

export interface TrackedReservationJob {
  readonly job: string;
  readonly executor?: string;
  readonly executor_digest?: string;
  readonly resources: readonly string[];
  readonly scope?: { readonly target?: string; readonly origin?: string };
  readonly input_target?: string;
  readonly read_only: boolean;
}

export interface ReservationChainHeads {
  readonly identityHeads: ReadonlyMap<string, string>;
  readonly resourceHeads: ReadonlyMap<string, string>;
}

interface ReservationScanState {
  runs: Map<string, ReservationBinding[]>;
  runsByJob: Map<string, Set<string>>;
  identityHeads: Map<string, string>;
  resourceHeads: Map<string, string>;
  jobsById: Map<string, TrackedReservationJob>;
}

function recordReservationMetadata(
  state: ReservationScanState,
  record: StoredRecord<ActionBody>,
  copyOnWrite: boolean,
  dirtyJobs?: Set<string>,
): boolean {
  const detail = record.body.detail;
  if (typeof detail.reserved_identity === 'string' && typeof record.digest === 'string') {
    state.identityHeads.set(detail.reserved_identity, record.digest);
  }
  if (typeof detail.reserved_resource === 'string' && typeof record.digest === 'string') {
    state.resourceHeads.set(detail.reserved_resource, record.digest);
  }
  const raw = detail.binding;
  if (!raw || typeof raw !== 'object') return false;
  const binding = slimReservationBinding(raw as ReservationBinding);
  const full = raw as {
    job?: unknown;
    executor?: unknown;
    executor_digest?: unknown;
    resources?: unknown;
    scope?: { target?: unknown; origin?: unknown } | null;
    input?: { target?: unknown } | null;
  };
  let changed = false;
  const boundRuns = [...new Set(binding.input ? [binding.input.run, binding.input.plan_run] : [binding.run])]
    .filter((run): run is string => typeof run === 'string');
  for (const run of boundRuns) {
    const named = state.runs.get(run);
    if (!named) state.runs.set(run, [binding]);
    else if (copyOnWrite) state.runs.set(run, [...named, binding]);
    else named.push(binding);
    changed = true;
  }
  if (typeof full.job === 'string') {
    dirtyJobs?.add(full.job);
    if (boundRuns.length > 0) {
      let runSet = state.runsByJob.get(full.job);
      if (!runSet) state.runsByJob.set(full.job, runSet = new Set());
      for (const run of boundRuns) runSet.add(run);
    }
    if (!state.jobsById.has(full.job)) {
      const resources = Array.isArray(full.resources) ? full.resources.filter((key): key is string => typeof key === 'string') : [];
      const scope = full.scope && typeof full.scope === 'object'
        ? {
            ...(typeof full.scope.target === 'string' ? { target: full.scope.target } : {}),
            ...(typeof full.scope.origin === 'string' ? { origin: full.scope.origin } : {}),
          }
        : undefined;
      const inputTarget = full.input && typeof full.input === 'object' && typeof full.input.target === 'string'
        ? full.input.target
        : undefined;
      state.jobsById.set(full.job, {
        job: full.job,
        ...(typeof full.executor === 'string' ? { executor: full.executor } : {}),
        ...(typeof full.executor_digest === 'string' ? { executor_digest: full.executor_digest } : {}),
        resources,
        ...(scope !== undefined ? { scope } : {}),
        ...(inputTarget !== undefined ? { input_target: inputTarget } : {}),
        read_only: detail.read_only === true,
      });
    }
  }
  return changed;
}

async function scanReservationState(
  store: Pick<RecordStore, 'find'>,
  tx?: Transaction,
  seen?: Set<string>,
  dirtyJobs?: Set<string>,
): Promise<ReservationScanState> {
  const state: ReservationScanState = {
    runs: new Map(),
    runsByJob: new Map(),
    identityHeads: new Map(),
    resourceHeads: new Map(),
    jobsById: new Map(),
  };
  let cursor: string | null = null;
  do {
    const page: Page<StoredRecord<ActionBody>> = await store.find<ActionBody>(
      { kind: 'action', key: 'dispatch.phase', value: 'reservation', limit: 500, cursor },
      tx,
    );
    for (const record of page.items) {
      if (typeof record.digest === 'string') seen?.add(record.digest);
      recordReservationMetadata(state, record, false, dirtyJobs);
    }
    cursor = page.next;
  } while (cursor !== null);
  return state;
}

type FollowableReservationStore = Pick<RecordStore, 'find'> & Required<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany' | 'position'>>;
export function canFollowReservations(
  store: Pick<RecordStore, 'find'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany' | 'position'>>,
): store is FollowableReservationStore {
  return typeof store.appendHorizon === 'function' && typeof store.appended === 'function' && typeof store.getMany === 'function' && typeof store.position === 'function';
}

interface ReservationFollower extends ReservationScanState {
  cursor: AppendCursor | null;
  arrived: AppendedEntry[];
  seen: Set<string>;
  dirtyJobs: Set<string>;
  holdingJobs: Set<string>;
  activeJobs: Set<string>;
  unreservedJobs: Set<string>;
  /** The job of each event the cursor returned since the jobs were last read. */
  jobOf: Map<string, string>;
  /** The resources (their digests) the events of a job are indexed under, from the index entries alone. */
  touched: Map<string, Set<string>>;
  snapshot: RunReservations;
  tail: Promise<void>;
}

const reservationFollowers = new WeakMap<object, ReservationFollower>();
const RESERVATION_WATCH = { keys: ['dispatch.phase', 'dispatch.job', 'dispatch.resource'] as const };
const RESERVATION_LOOKUP_BATCH = 128;
/** Jobs whose whole histories are in memory at once. Those of one environment came to 766 MB on a Hub in use (2026-12-23). */
const JOBS_JUDGED_AT_ONCE = 16;

function getFollower(store: FollowableReservationStore): ReservationFollower {
  let follower = reservationFollowers.get(store);
  if (!follower) {
    follower = {
      cursor: null,
      arrived: [],
      seen: new Set(),
      runs: new Map(),
      runsByJob: new Map(),
      identityHeads: new Map(),
      resourceHeads: new Map(),
      jobsById: new Map(),
      dirtyJobs: new Set(),
      holdingJobs: new Set(),
      activeJobs: new Set(),
      unreservedJobs: new Set(),
      jobOf: new Map(),
      touched: new Map(),
      snapshot: new Map(),
      tail: Promise.resolve(),
    };
    reservationFollowers.set(store, follower);
  }
  return follower;
}

function enqueueFollower<T>(store: FollowableReservationStore, fn: (follower: ReservationFollower) => Promise<T>): Promise<T> {
  const current = getFollower(store);
  const run = current.tail.then(() => fn(current));
  current.tail = run.then(() => {}, () => {});
  return run;
}

function resetFollower(follower: ReservationFollower): void {
  follower.cursor = null;
  follower.arrived = [];
  follower.seen.clear();
  follower.runs = new Map();
  follower.runsByJob = new Map();
  follower.identityHeads = new Map();
  follower.resourceHeads = new Map();
  follower.jobsById = new Map();
  follower.dirtyJobs.clear();
  follower.holdingJobs.clear();
  follower.activeJobs.clear();
  follower.unreservedJobs.clear();
  follower.jobOf.clear();
  follower.touched.clear();
  follower.snapshot = new Map();
}

function touch(follower: ReservationFollower, job: string | undefined, row: AppendedEntry): void {
  if (job === undefined || row.key !== 'dispatch.resource' || row.value === null) return;
  const resources = follower.touched.get(job);
  if (resources) resources.add(row.value);
  else follower.touched.set(job, new Set([row.value]));
}

async function stepFollower(
  store: FollowableReservationStore,
  follower: ReservationFollower,
  options: { openTries?: number; openWaitMs?: number } = {},
): Promise<{ state: ReservationScanState; snapshot: RunReservations; cached: boolean }> {
  if (follower.cursor !== null) {
    const fresh = await readAppended(store, follower.cursor, RESERVATION_WATCH);
    if (follower.cursor.held.position < follower.cursor.settled) {
      resetFollower(follower);
    } else {
      // `push(...fresh)` would pass every row as an argument, which fails above about 124,000 of them, and the cursor has
      // moved on by then: it never returns those rows again.
      follower.arrived = follower.arrived.concat(fresh);
    }
  }
  if (follower.cursor === null) {
    const cursor = await openAppendCursor(store, { tries: options.openTries ?? 50, waitMs: options.openWaitMs ?? 100 });
    const horizon = await store.appendHorizon();
    const seen = new Set<string>();
    const dirtyJobs = new Set<string>();
    const scanned = await scanReservationState(store, undefined, seen, dirtyJobs);
    if (horizon.oldest < cursor.held.next) {
      return { state: scanned, snapshot: scanned.runs, cached: false };
    }
    follower.cursor = cursor;
    follower.arrived = [];
    follower.seen = seen;
    follower.runs = scanned.runs;
    follower.runsByJob = scanned.runsByJob;
    follower.identityHeads = scanned.identityHeads;
    follower.resourceHeads = scanned.resourceHeads;
    follower.jobsById = scanned.jobsById;
    follower.dirtyJobs = dirtyJobs;
    follower.holdingJobs.clear();
    follower.activeJobs.clear();
    follower.unreservedJobs.clear();
    follower.snapshot = new Map(scanned.runs);
    return { state: follower, snapshot: follower.snapshot, cached: true };
  }
  const orderedDigests: string[] = [];
  const wanted = new Set<string>();
  for (const row of follower.arrived) {
    if (row.kind === 'action' && row.key === 'dispatch.job' && typeof row.value === 'string') {
      follower.dirtyJobs.add(row.value);
      follower.jobOf.set(row.digest, row.value);
    } else if (
      row.kind === 'action' &&
      row.key === 'dispatch.phase' &&
      row.value === 'reservation' &&
      !follower.seen.has(row.digest) &&
      !wanted.has(row.digest)
    ) {
      wanted.add(row.digest);
      orderedDigests.push(row.digest);
    }
  }
  for (const row of follower.arrived) touch(follower, follower.jobOf.get(row.digest), row);
  if (orderedDigests.length === 0) {
    follower.arrived = [];
    return { state: follower, snapshot: follower.snapshot, cached: true };
  }
  const loaded = new Map<string, StoredRecord<ActionBody>>();
  for (let at = 0; at < orderedDigests.length; at += RESERVATION_LOOKUP_BATCH) {
    for (const [digest, record] of await store.getMany<ActionBody>(orderedDigests.slice(at, at + RESERVATION_LOOKUP_BATCH))) {
      loaded.set(digest, record);
    }
  }
  let changed = false;
  for (const digest of orderedDigests) {
    follower.seen.add(digest);
    const record = loaded.get(digest);
    if (!record || record.body.detail.phase !== 'reservation') continue;
    if (recordReservationMetadata(follower, record, true, follower.dirtyJobs)) changed = true;
  }
  follower.arrived = [];
  if (changed) follower.snapshot = new Map(follower.runs);
  return { state: follower, snapshot: follower.snapshot, cached: true };
}

/** What one record is indexed under, for these keys; its body is not read. */
export async function entriesOf(store: Required<Pick<RecordStore, 'appended' | 'position'>>, digest: string, keys: readonly string[]): Promise<AppendedEntry[]> {
  const at = await store.position(digest);
  return at === null ? [] : store.appended({ after: at - 1, through: at, keys });
}

async function refreshDirtyJobs(
  store: Pick<RecordStore, 'findMany'> & FollowableReservationStore,
  follower: ReservationFollower,
): Promise<void> {
  if (follower.dirtyJobs.size === 0) return;
  const dirty = [...follower.dirtyJobs];
  // Each batch is judged before the next one is read: the first reading of a process covers every job with a reservation.
  for (let offset = 0; offset < dirty.length; offset += JOBS_JUDGED_AT_ONCE) {
    const jobs = dirty.slice(offset, offset + JOBS_JUDGED_AT_ONCE);
    const eventsByJob = new Map<string, StoredRecord<ActionBody>[]>();
    for (const event of await store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.job', values: jobs })) {
      const job = String(event.body.detail.job);
      const list = eventsByJob.get(job);
      if (list) list.push(event);
      else eventsByJob.set(job, [event]);
    }
    for (const job of jobs) {
      const events = eventsByJob.get(job) ?? [];
      const hasReservationBinding = Boolean(events.find((e) => e.body.detail.phase === 'reservation')?.body.detail.binding);
      if (events.length > 0 && !hasReservationBinding && !events.every((e) => e.body.detail.phase === 'boundary_refused')) {
        // The cursor returned no event from before it opened: a job that began earlier is looked up event by event.
        if (!follower.unreservedJobs.has(job) && !follower.jobOf.has(events[0].digest)) {
          for (const event of events) for (const row of await entriesOf(store, event.digest, ['dispatch.resource'])) touch(follower, job, row);
        }
        follower.unreservedJobs.add(job);
      } else {
        follower.unreservedJobs.delete(job);
      }
      if (holdsPhysicalTarget(events)) follower.holdingJobs.add(job);
      else follower.holdingJobs.delete(job);
      if (!isDone(events) || isFrozen(events)) follower.activeJobs.add(job);
      else follower.activeJobs.delete(job);
      follower.dirtyJobs.delete(job);
    }
  }
  follower.jobOf.clear();
}

/**
 * Latest reservation record digest per `reserved_identity` and `reserved_resource`, used by `reserve()` for CAS chain
 * heads without rescanning historical reservations. Claim unique keys remain the atomic guard against stale heads.
 */
export async function reservationChainHeads(
  store: Pick<RecordStore, 'find' | 'findMany'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>>,
  options: { openTries?: number; openWaitMs?: number } = {},
): Promise<ReservationChainHeads> {
  if (!canFollowReservations(store)) {
    const scanned = await scanReservationState(store);
    return { identityHeads: scanned.identityHeads, resourceHeads: scanned.resourceHeads };
  }
  return enqueueFollower(store, async (follower) => {
    const { state } = await stepFollower(store, follower, options);
    return {
      identityHeads: new Map(state.identityHeads),
      resourceHeads: new Map(state.resourceHeads),
    };
  });
}

/**
 * Slimmed reservation metadata for jobs currently holding a physical target according to `holdsPhysicalTarget`, tracked
 * incrementally by the reservation follower so `Journal.blockers()` inspects only holding candidates.
 */
export async function holdingReservationCandidates(
  store: Pick<RecordStore, 'find' | 'findMany'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>>,
  options: { openTries?: number; openWaitMs?: number } = {},
): Promise<readonly TrackedReservationJob[] | null> {
  if (!canFollowReservations(store)) return null;
  return enqueueFollower(store, async (follower) => {
    const { cached } = await stepFollower(store, follower, options);
    if (!cached) return null;
    await refreshDirtyJobs(store, follower);
    const out: TrackedReservationJob[] = [];
    for (const job of follower.holdingJobs) {
      const tracked = follower.jobsById.get(job);
      if (tracked) out.push(tracked);
    }
    return out;
  });
}

/**
 * Slimmed reservation metadata for unfinished or frozen non-read-only jobs, tracked incrementally by the reservation
 * follower so `DispatchService.activeLeaseJobs()` avoids reading settled historical job journals on every `start_run`.
 * `unreserved` names the jobs without a reservation that have an event indexed under a resource, each with the digests of
 * its resources. It covers the jobs that wrote an event since this process began to follow the journal: nothing names one
 * whose events are all older. A device read has no reservation either, but none of its events is indexed under a resource.
 */
export async function activeReservationCandidates(
  store: Pick<RecordStore, 'find' | 'findMany'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>>,
  options: { openTries?: number; openWaitMs?: number } = {},
): Promise<{ active: readonly TrackedReservationJob[]; unreserved: ReadonlyArray<{ job: string; resources: readonly string[] }> } | null> {
  if (!canFollowReservations(store)) return null;
  return enqueueFollower(store, async (follower) => {
    const { cached } = await stepFollower(store, follower, options);
    if (!cached) return null;
    await refreshDirtyJobs(store, follower);
    const out: TrackedReservationJob[] = [];
    for (const job of follower.activeJobs) {
      const tracked = follower.jobsById.get(job);
      if (tracked && !tracked.read_only) out.push(tracked);
    }
    const unreserved = [...follower.unreservedJobs].flatMap((job) => {
      const resources = follower.touched.get(job);
      return resources ? [{ job, resources: [...resources] }] : [];
    });
    return { active: out, unreserved };
  });
}

/**
 * Every reservation by the runs it names. Reservations are indexed by phase, not by run, so outside a transaction a
 * followable store scans them once and then follows only newly appended reservations via `readAppended`, keeping slimmed
 * bindings in memory.
 */
export async function runReservations(
  records: { store: Pick<RecordStore, 'find'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>> },
  tx?: Transaction,
): Promise<RunReservations> {
  if (tx !== undefined || !canFollowReservations(records.store)) {
    return (await scanReservationState(records.store, tx)).runs;
  }
  const store = records.store;
  return enqueueFollower(store, async (follower) => (await stepFollower(store, follower)).snapshot);
}

/** Runs whose bound dispatch jobs have not finished or still hold an open uncertain disposition request. */
export async function activeDispatchRuns(
  store: Pick<RecordStore, 'find' | 'findMany'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>>,
  tx?: Transaction,
): Promise<Map<string, string[]>> {
  if (canFollowReservations(store)) {
    const view = await enqueueFollower(store, async (follower) => {
      const { cached } = await stepFollower(store, follower, tx ? { openTries: 0, openWaitMs: 0 } : undefined);
      if (!cached || follower.cursor === null) return null;
      await refreshDirtyJobs(store, follower);
      const runsByJob = new Map<string, Set<string>>();
      for (const [job, runs] of follower.runsByJob) runsByJob.set(job, new Set(runs));
      return {
        settled: follower.cursor.settled,
        activeJobs: new Set(follower.activeJobs),
        runsByJob,
      };
    });
    if (view !== null) {
      if (tx === undefined) {
        const active = new Map<string, string[]>();
        for (const job of view.activeJobs) {
          const runSet = view.runsByJob.get(job);
          if (!runSet) continue;
          for (const run of runSet) {
            const list = active.get(run);
            if (list) list.push(job);
            else active.set(run, [job]);
          }
        }
        return active;
      }
      // Inside a transaction, overlay only rows visible to `tx` above the settled append watermark (including
      // uncommitted writes made by `tx` itself) so settled historical jobs are never re-read.
      const delta = await store.appended(
        { after: view.settled, through: Number.MAX_SAFE_INTEGER, keys: ['dispatch.phase', 'dispatch.job'] },
        tx,
      );
      const reservationDigests: string[] = [];
      const seenDigests = new Set<string>();
      const checkJobs = new Set<string>(view.activeJobs);
      for (const row of delta) {
        if (row.kind === 'action' && row.key === 'dispatch.job' && typeof row.value === 'string') {
          checkJobs.add(row.value);
        } else if (
          row.kind === 'action' &&
          row.key === 'dispatch.phase' &&
          row.value === 'reservation' &&
          !seenDigests.has(row.digest)
        ) {
          seenDigests.add(row.digest);
          reservationDigests.push(row.digest);
        }
      }
      if (reservationDigests.length > 0) {
        const tempState: ReservationScanState = {
          runs: new Map(),
          runsByJob: view.runsByJob,
          identityHeads: new Map(),
          resourceHeads: new Map(),
          jobsById: new Map(),
        };
        for (let at = 0; at < reservationDigests.length; at += RESERVATION_LOOKUP_BATCH) {
          for (const [, record] of await store.getMany<ActionBody>(
            reservationDigests.slice(at, at + RESERVATION_LOOKUP_BATCH),
            tx,
          )) {
            if (record.body.detail.phase === 'reservation') recordReservationMetadata(tempState, record, false, checkJobs);
          }
        }
      }
      const jobsToCheck = [...checkJobs];
      if (jobsToCheck.length > 0) {
        const eventsByJob = new Map<string, StoredRecord<ActionBody>[]>();
        for (let offset = 0; offset < jobsToCheck.length; offset += RESERVATION_LOOKUP_BATCH) {
          for (const event of await store.findMany<ActionBody>(
            { kind: 'action', key: 'dispatch.job', values: jobsToCheck.slice(offset, offset + RESERVATION_LOOKUP_BATCH) },
            tx,
          )) {
            const job = String(event.body.detail.job);
            const list = eventsByJob.get(job);
            if (list) list.push(event);
            else eventsByJob.set(job, [event]);
          }
        }
        for (const job of jobsToCheck) {
          const events = eventsByJob.get(job) ?? [];
          if (isDone(events) && !isFrozen(events)) view.activeJobs.delete(job);
          else view.activeJobs.add(job);
        }
      }
      const active = new Map<string, string[]>();
      for (const job of view.activeJobs) {
        const runSet = view.runsByJob.get(job);
        if (!runSet) continue;
        for (const run of runSet) {
          const list = active.get(run);
          if (list) list.push(job);
          else active.set(run, [job]);
        }
      }
      return active;
    }
  }
  const reservations = await runReservations({ store }, tx);
  const runsByJob = new Map<string, Set<string>>();
  for (const [run, bindings] of reservations) {
    for (const binding of bindings) {
      if (typeof binding.job !== 'string') continue;
      let set = runsByJob.get(binding.job);
      if (!set) runsByJob.set(binding.job, set = new Set());
      set.add(run);
    }
  }
  const jobs = [...runsByJob.keys()];
  if (jobs.length === 0) return new Map();
  const eventsByJob = new Map<string, StoredRecord<ActionBody>[]>();
  for (let offset = 0; offset < jobs.length; offset += 128) {
    for (const event of await store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.job', values: jobs.slice(offset, offset + 128) }, tx)) {
      const job = String(event.body.detail.job);
      const list = eventsByJob.get(job);
      if (list) list.push(event);
      else eventsByJob.set(job, [event]);
    }
  }
  const active = new Map<string, string[]>();
  for (const [job, runSet] of runsByJob) {
    const events = eventsByJob.get(job) ?? [];
    if (isDone(events) && !isFrozen(events)) continue;
    for (const run of runSet) {
      const list = active.get(run);
      if (list) list.push(job);
      else active.set(run, [job]);
    }
  }
  return active;
}

/** Job ids belonging to `userId` (or touching any key in `keys`) whose dispatch journal is unfinished or frozen. */
export async function activeDispatchJobsForUser(
  store: Pick<RecordStore, 'find' | 'findMany'>,
  userId: string,
  keys: readonly string[] = [],
  tx?: Transaction,
): Promise<string[]> {
  const jobs = new Set<string>();
  const keySet = new Set(keys);
  let cursor: string | null = null;
  do {
    const page: Page<StoredRecord<ActionBody>> = await store.find<ActionBody>(
      { kind: 'action', key: 'dispatch.phase', value: 'reservation', limit: 500, cursor },
      tx,
    );
    for (const record of page.items) {
      if (record.body.detail.read_only === true) continue;
      const binding = record.body.detail.binding as
        | { job?: unknown; user?: unknown; initiated_by?: unknown; acting_by?: unknown; resources?: unknown }
        | undefined;
      if (!binding || typeof binding.job !== 'string') continue;
      const resources = Array.isArray(binding.resources) ? binding.resources : [];
      if (
        binding.user === userId ||
        binding.initiated_by === userId ||
        binding.acting_by === userId ||
        resources.some((resource) => typeof resource === 'string' && keySet.has(resource))
      ) {
        jobs.add(binding.job);
      }
    }
    cursor = page.next;
  } while (cursor !== null);
  if (keys.length > 0) {
    const byResource = await store.findMany<ActionBody>(
      { kind: 'action', key: 'dispatch.resource', values: keys.map((key) => sha256Hex(key)) },
      tx,
    );
    for (const record of byResource) {
      if (typeof record.body.detail.job === 'string') jobs.add(record.body.detail.job);
    }
  }
  const jobIds = [...jobs].sort();
  if (jobIds.length === 0) return [];
  const eventsByJob = new Map<string, StoredRecord<ActionBody>[]>();
  for (let offset = 0; offset < jobIds.length; offset += 128) {
    for (const event of await store.findMany<ActionBody>(
      { kind: 'action', key: 'dispatch.job', values: jobIds.slice(offset, offset + 128) },
      tx,
    )) {
      const job = String(event.body.detail.job);
      const list = eventsByJob.get(job);
      if (list) list.push(event);
      else eventsByJob.set(job, [event]);
    }
  }
  const active: string[] = [];
  for (const job of jobIds) {
    const events = eventsByJob.get(job) ?? [];
    const reservation = events.find((event) => event.body.detail.phase === 'reservation');
    const binding = reservation?.body.detail.binding as
      | { user?: unknown; initiated_by?: unknown; acting_by?: unknown; resources?: unknown }
      | undefined;
    if (!binding) throw new IntegrityError('作业缺少资源登记，请管理员恢复作业登记后核验');
    if (reservation?.body.detail.read_only === true) continue;
    const resources = Array.isArray(binding.resources) ? binding.resources : [];
    const touches =
      binding.user === userId ||
      binding.initiated_by === userId ||
      binding.acting_by === userId ||
      resources.some((resource) => typeof resource === 'string' && keySet.has(resource));
    if (!touches) continue;
    if (!isDone(events) || isFrozen(events)) active.push(job);
  }
  return active;
}
/**
 * The jobs bound to a run. With `unbound`, also the run's jobs refused by the preflight before any input was bound (their
 * binding names the run only): the runner's notes list them, run maintenance does not need them. Such a job carries the
 * run as its verification run and no plan run, item or digest. `reservations` saves the reading of runReservations.
 */
export async function readRunJobs(
  records: Pick<RecordsKit, 'store'>,
  dispatch: { status: (by: Principal, job: string, options?: { onEvents?: (events: StoredRecord<ActionBody>[]) => void }) => Promise<JobStatus> },
  by: Principal,
  run: string,
  options: { unbound?: boolean; reservations?: RunReservations } = {},
): Promise<RunJob[]> {
  RunId.parse(run);
  const jobs=new Map<string,z.infer<typeof Input>|null>();const executors=new Map<string,string>();
  for(const binding of (options.reservations??await runReservations(records)).get(run)??[]){
    if(!binding.input){if(options.unbound){const job=Sha256.safeParse(binding.job);if(job.success&&!jobs.has(job.data))jobs.set(job.data,null);}continue;}
    const input=Input.safeParse(binding.input),job=Sha256.safeParse(binding.job);
    if(!input.success||!job.success)throw new IntegrityError('派发预订记录缺少运行绑定');
    const old=jobs.get(job.data);
    if(old&&JSON.stringify(old)!==JSON.stringify(input.data))throw new IntegrityError('同一作业有不同运行绑定');
    jobs.set(job.data,input.data);
    if(typeof binding.executor==='string'&&/^exe_[0-9a-hjkmnp-tv-z]{26}$/.test(binding.executor))executors.set(job.data,binding.executor);
  }
  const out:RunJob[]=[];
  for(const [job,input] of jobs){
    let captured: StoredRecord<ActionBody>[] | undefined;
    const {admin_release:_privateRelease,admin_release_missing:_privateMissing,condition_readings:_privateReadings,...status}=await dispatch.status(by,job,{ onEvents: (events) => { captured = events; } });
    const history=captured ?? await records.store.findMany<ActionBody>({kind:'action',key:'dispatch.job',values:[job]});
    const prefix=history.slice(0,status.events);
    const choice=[...prefix].reverse().find(e=>e.body.detail.phase==='dispose'&&e.body.detail.disposition===status.disposition);
    if(choice&&status.disposition){if(!status.decided_by&&UserId.safeParse(choice.body.detail.acting_by).success)status.decided_by=String(choice.body.detail.acting_by);if(!status.decided_at&&IsoTime.safeParse(choice.body.ended_at).success)status.decided_at=choice.body.ended_at;}
    let management_exit:UnknownExit|undefined;
    if(choice&&Array.isArray(choice.body.detail.answers))for(const value of choice.body.detail.answers){
      if(typeof value!=='string')continue;
      let ref;try{ref=parseReference(value);}catch{continue;}
      const question=ref.scheme==='rec'?prefix.find(r=>r.digest===ref.record):undefined;
      if(question&&UserId.safeParse(question.body.detail.audience_user).success&&IsoTime.safeParse(question.body.detail.deadline).success){management_exit={action:'request',request_kind:'disposition',audience:{user:String(question.body.detail.audience_user)},due:String(question.body.detail.deadline)};break;}
    }
    const proof=history[status.events-1];
    if(!proof)throw new IntegrityError('派发状态缺少对应的追加记录前缀');
    const terminal=prefix.find(e=>e.body.detail.done===true)??prefix.find(e=>e.body.detail.phase==='unknown');
    const ended=terminal?(terminal.body.detail.done===true?'done':'unknown'):null;
    const ended_at=terminal&&IsoTime.safeParse(terminal.body.ended_at).success?terminal.body.ended_at:undefined;
    const refusal=prefix.findIndex(e=>e.body.detail.phase==='boundary_refused');
    const boundary_refused=refusal>=0&&!prefix.slice(0,refusal).some(e=>remoteResponse(e.body.detail.phase));
    const bound=input?{verification_run:input.run,plan_run:input.plan_run,verification_item:input.item,items:[...input.items],sha256:input.sha256}:{verification_run:run,plan_run:'',verification_item:'',items:[],sha256:''};
    out.push({job,record:proof.digest,...bound,status,ended,...(ended_at?{ended_at}:{}),boundary_refused,...(executors.has(job)?{executor:executors.get(job)!}:{}),...(management_exit?{management_exit}:{})});
  }
  return out;
}
