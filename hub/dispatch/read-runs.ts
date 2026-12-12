import { parseReference } from '../refs/api.ts';
import type { UnknownExit } from '../../contracts/src/validation.ts';
// Read-only journal projection for the run engine. The dispatch service rechecks the actual administrator per job.
import { z } from 'zod';
import { RunId, Sha256, UserId, IsoTime } from '../../contracts/src/common.ts';
import { IntegrityError, sha256Hex, type ActionBody, type Page, type Principal, type RecordStore, type RecordsKit, type StoredRecord, type Transaction } from '../records/api.ts';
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
interface ReservationBinding {job?:unknown;run?:unknown;executor?:unknown;input?:{run?:unknown;plan_run?:unknown}|null}
export type RunReservations=ReadonlyMap<string,readonly ReservationBinding[]>;

function reservationRuns(binding: ReservationBinding): string[] {
  const names = binding.input ? [binding.input.run, binding.input.plan_run] : [binding.run];
  return [...new Set(names)].filter((name): name is string => typeof name === 'string');
}

/**
 * Every reservation by the runs it names. A pass over many runs reads this once and hands it to readRunJobs.
 */
export async function runReservations(records:{store:Pick<RecordStore,'find'>}, tx?: Transaction):Promise<RunReservations>{
  const runs=new Map<string,ReservationBinding[]>();let cursor:string|null=null;
  do{
    const page:Page<StoredRecord<ActionBody>>=await records.store.find<ActionBody>({kind:'action',key:'dispatch.phase',value:'reservation',limit:500,cursor}, tx);
    for(const record of page.items){
      const binding=record.body.detail.binding as ReservationBinding|undefined;
      if(!binding)continue;
      for(const run of reservationRuns(binding)){const named=runs.get(run);if(named)named.push(binding);else runs.set(run,[binding]);}
    }
    cursor=page.next;
  }while(cursor!==null);
  return runs;
}

// Keep only the record digest and valid run ids. A malformed input may still name a run that must reject it.
function projectReservation(record: StoredRecord<ActionBody>): string {
  const binding = record.body.detail.binding as ReservationBinding | undefined;
  const runs = binding ? reservationRuns(binding).filter(name => RunId.safeParse(name).success) : [];
  return JSON.stringify([record.digest, ...runs]);
}

async function bindingsForRun({ store }: Pick<RecordsKit, 'store'>, run: string, reservations?: RunReservations): Promise<readonly ReservationBinding[]> {
  if (reservations || !store.findManyProjected) return (reservations ?? await runReservations({ store })).get(run) ?? [];
  // Recheck the entire visible phase index on each read, including late entries on older records.
  const rows = await store.findManyProjected<ActionBody>({ kind: 'action', key: 'dispatch.phase', values: ['reservation'] }, projectReservation);
  const digests: string[] = [];
  for (const row of rows) {
    const [digest, ...names] = JSON.parse(row) as string[];
    if (names.includes(run)) digests.push(digest);
  }
  const bindings: ReservationBinding[] = [];
  for (let offset = 0; offset < digests.length; offset += 128) {
    const batch = digests.slice(offset, offset + 128);
    const records = await store.getMany<ActionBody>(batch);
    for (const digest of batch) {
      const record = records.get(digest);
      const binding = record?.body.detail.binding as ReservationBinding | undefined;
      if (record?.digest !== digest || !binding || !reservationRuns(binding).includes(run)) throw new IntegrityError('派发预订记录缺少运行绑定');
      bindings.push(binding);
    }
  }
  return bindings;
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
  for(const binding of await bindingsForRun(records,run,options.reservations)){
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
