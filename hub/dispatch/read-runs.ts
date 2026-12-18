import { parseReference } from '../refs/api.ts';
import type { UnknownExit } from '../../contracts/src/validation.ts';
// Read-only journal projection for the run engine. The dispatch service rechecks the actual administrator per job.
import { z } from 'zod';
import { RunId, Sha256, UserId, IsoTime } from '../../contracts/src/common.ts';
import { IntegrityError, openAppendCursor, readAppended, sha256Hex, type ActionBody, type AppendCursor, type AppendedEntry, type Page, type Principal, type RecordStore, type RecordsKit, type StoredRecord, type Transaction } from '../records/api.ts';
import { isDone, isFrozen } from './journal.ts';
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

function pushBinding(runs: Map<string, ReservationBinding[]>, raw: unknown, copyOnWrite: boolean): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const binding = slimReservationBinding(raw as ReservationBinding);
  let changed = false;
  for (const run of new Set(binding.input ? [binding.input.run, binding.input.plan_run] : [binding.run])) {
    if (typeof run === 'string') {
      const named = runs.get(run);
      if (!named) runs.set(run, [binding]);
      else if (copyOnWrite) runs.set(run, [...named, binding]);
      else named.push(binding);
      changed = true;
    }
  }
  return changed;
}

async function scanReservations(
  store: Pick<RecordStore, 'find'>,
  tx?: Transaction,
  seen?: Set<string>,
): Promise<Map<string, ReservationBinding[]>> {
  const runs = new Map<string, ReservationBinding[]>();
  let cursor: string | null = null;
  do {
    const page: Page<StoredRecord<ActionBody>> = await store.find<ActionBody>(
      { kind: 'action', key: 'dispatch.phase', value: 'reservation', limit: 500, cursor },
      tx,
    );
    for (const record of page.items) {
      if (typeof record.digest === 'string') seen?.add(record.digest);
      pushBinding(runs, record.body.detail.binding, false);
    }
    cursor = page.next;
  } while (cursor !== null);
  return runs;
}

type FollowableReservationStore = Pick<RecordStore, 'find'> & Required<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>>;
function canFollowReservations(
  store: Pick<RecordStore, 'find'> & Partial<Pick<RecordStore, 'appendHorizon' | 'appended' | 'getMany'>>,
): store is FollowableReservationStore {
  return typeof store.appendHorizon === 'function' && typeof store.appended === 'function' && typeof store.getMany === 'function';
}

interface ReservationFollower {
  cursor: AppendCursor | null;
  arrived: AppendedEntry[];
  seen: Set<string>;
  runs: Map<string, ReservationBinding[]>;
  snapshot: RunReservations;
  tail: Promise<void>;
}

const reservationFollowers = new WeakMap<object, ReservationFollower>();
const RESERVATION_WATCH = { keys: ['dispatch.phase'] as const };
const RESERVATION_LOOKUP_BATCH = 128;

async function stepFollower(store: FollowableReservationStore, follower: ReservationFollower): Promise<RunReservations> {
  if (follower.cursor !== null) {
    const fresh = await readAppended(store, follower.cursor, RESERVATION_WATCH);
    if (follower.cursor.held.position < follower.cursor.settled) {
      follower.cursor = null;
      follower.arrived = [];
      follower.seen.clear();
      follower.runs = new Map();
      follower.snapshot = new Map();
    } else if (fresh.length > 0) {
      follower.arrived.push(...fresh);
    }
  }
  if (follower.cursor === null) {
    const cursor = await openAppendCursor(store, { tries: 50, waitMs: 100 });
    const horizon = await store.appendHorizon();
    const seen = new Set<string>();
    const runs = await scanReservations(store, undefined, seen);
    if (horizon.oldest < cursor.held.next) return runs;
    follower.cursor = cursor;
    follower.arrived = [];
    follower.seen = seen;
    follower.runs = runs;
    follower.snapshot = new Map(runs);
    return follower.snapshot;
  }
  const orderedDigests: string[] = [];
  const wanted = new Set<string>();
  for (const row of follower.arrived) {
    if (row.kind === 'action' && row.key === 'dispatch.phase' && row.value === 'reservation' && !follower.seen.has(row.digest) && !wanted.has(row.digest)) {
      wanted.add(row.digest);
      orderedDigests.push(row.digest);
    }
  }
  if (orderedDigests.length === 0) {
    follower.arrived = [];
    return follower.snapshot;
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
    if (pushBinding(follower.runs, record.body.detail.binding, true)) changed = true;
  }
  follower.arrived = [];
  if (changed) follower.snapshot = new Map(follower.runs);
  return follower.snapshot;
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
    return scanReservations(records.store, tx);
  }
  const store = records.store;
  let follower = reservationFollowers.get(store);
  if (!follower) {
    follower = { cursor: null, arrived: [], seen: new Set(), runs: new Map(), snapshot: new Map(), tail: Promise.resolve() };
    reservationFollowers.set(store, follower);
  }
  const current = follower;
  const run = current.tail.then(() => stepFollower(store, current));
  current.tail = run.then(() => {}, () => {});
  return run;
}

/** Runs whose bound dispatch jobs have not finished or still hold an open uncertain disposition request. */
export async function activeDispatchRuns(store: Pick<RecordStore, 'find' | 'findMany'>, tx?: Transaction): Promise<Map<string, string[]>> {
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
export async function readRunJobs(records:Pick<RecordsKit,'store'>,dispatch:Pick<DispatchService,'status'>,by:Principal,run:string,options:{unbound?:boolean;reservations?:RunReservations}={}):Promise<RunJob[]>{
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
    const {admin_release:_privateRelease,admin_release_missing:_privateMissing,...status}=await dispatch.status(by,job);
    const history=await records.store.findMany<ActionBody>({kind:'action',key:'dispatch.job',values:[job]});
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
