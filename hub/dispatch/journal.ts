import {EffectRecord} from '../../contracts/src/resources.ts';
import type { Claim } from '../../contracts/src/claim.ts';
import {isEffectOutcome} from '../../contracts/generated/vocabulary.ts';
import type { ActionBody, IndexEntry, Page, Principal, RecordsKit, StoredRecord, Transaction } from '../records/api.ts';
import type { ActionKind, ActionResult } from '../../contracts/generated/vocabulary.ts';
import { IntegrityError, newId, sha256Hex, canonicalBytes } from '../records/api.ts';
import type { HolderSnapshot } from '../leases/api.ts';
import type { VerifiedInput } from './proof.ts';
import { canFollowReservations, entriesOf, holdingReservationCandidates } from './read-runs.ts';
export interface JobBinding { run?:string; job: string; initiated_by: string; acting_by?: string; executor: string; executor_digest: string; executor_source_digest?:string; variables?:import('../../contracts/src/variables.ts').OrdinaryVariableUse[]; target_key: string; scope?: {target:string;origin:string}; input: VerifiedInput | null; user: string; resources: string[]; fences?: HolderSnapshot[]; context?: Record<string, unknown>; }
export type Event = StoredRecord<ActionBody>;
export class Journal {
  readonly records: RecordsKit;
  readonly now: () => Date;
  constructor(records: RecordsKit, now: () => Date) { this.records = records; this.now = now; }
  /** A durable per-executor ordinal; gaps are allowed, reuse or rollback is not. */
  async nextDispatchSequence(binding: JobBinding): Promise<number> {
    const { store } = this.records, key = 'dispatch.sequence.executor';
    const greatest = (events: readonly Event[]) => events.reduce((most, event) => Math.max(most, Number(event.body.detail.dispatch_sequence)), 0);
    return store.withTransaction(async tx => {
      await store.lock(`dispatch.ordinal:${binding.executor}`, tx);
      const take = async (sequence: number) => Number.isSafeInteger(sequence) &&
        (await this.append(binding,'dispatch_ordinal','validate','completed',{dispatch_sequence:sequence},[],`dispatch.ordinal:${binding.executor}:${sequence}`,tx)).created;
      // Each allocation adds one under this lock, so the newest record has the greatest ordinal, whatever its clock said.
      let sequence = greatest((await store.find<ActionBody>({kind:'action',key,value:binding.executor,newestFirst:true,limit:1},tx)).items) + 1;
      if (await take(sequence)) return sequence;
      // An ordinal that was handed out before comes back as its old record: then the records are not in that order, and all are read.
      sequence = greatest(await store.findMany<ActionBody>({kind:'action',key,values:[binding.executor]},tx)) + 1;
      if (await take(sequence)) return sequence;
      throw new Error('派发序号已耗尽；未提交，请管理员建立新执行器身份并重新核验');
    });
  }
  async events(job: string,tx?:Transaction): Promise<Event[]> { return this.records.store.findMany<ActionBody>({ key: 'dispatch.job', values: [job], kind: 'action' },tx); }
  async targets(resources: readonly string[]): Promise<Event[]> { return this.records.store.findMany<ActionBody>({ key: 'dispatch.resource', values: resources.map(r => sha256Hex(r)), kind: 'action' }); }
  async blockers(executor:string,target:string,origin:string,resources:readonly string[],options:{openTries?:number;openWaitMs?:number}={}):Promise<string[]> {
    // Discover legacy reservations too, then inspect complete histories in bounded batches. A phase allow-list
    // drops terminal/refreeze/answer records and cannot establish whether a physical reservation still owns anything.
    const followed = await holdingReservationCandidates(this.records.store, options);
    if (followed !== null) {
      const jobs: string[] = [];
      for (const candidate of followed) {
        let matches =
          candidate.executor === executor ||
          candidate.resources.some((key) => resources.includes(key)) ||
          (candidate.scope?.target ?? candidate.input_target) === target ||
          candidate.scope?.origin === origin;
        if (!matches && !candidate.scope) {
          const bytes = candidate.executor_digest ? await this.records.objects.get(candidate.executor_digest) : null;
          if (!bytes) matches = true;
          else {
            const d = JSON.parse(new TextDecoder().decode(bytes));
            matches = d.target === target || new URL(d.endpoint).origin === origin;
          }
        }
        if (matches) jobs.push(candidate.job);
      }
      if (jobs.length === 0) return [];
      const histories = await this.histories(jobs);
      return jobs.filter((job) => holdsPhysicalTarget(histories.get(job) ?? []));
    }
    const reservations=await this.records.store.findMany<ActionBody>({kind:'action',key:'dispatch.phase',values:['reservation']});
    const candidates=new Map<string,JobBinding>();
    for(const reservation of reservations){const b=reservation.body.detail.binding as JobBinding|undefined;
      if(!b||candidates.has(b.job))continue;
      let matches=b.executor===executor||b.resources.some(key=>resources.includes(key))||(b.scope?.target??b.input?.target)===target||b.scope?.origin===origin;
      if(!matches&&!b.scope){const bytes=await this.records.objects.get(b.executor_digest);if(!bytes)matches=true;else{const d=JSON.parse(new TextDecoder().decode(bytes));matches=d.target===target||new URL(d.endpoint).origin===origin;}}
      if(matches)candidates.set(b.job,b);
    }
    const jobs=[...candidates.keys()],histories=await this.histories(jobs);
    return jobs.filter(job=>holdsPhysicalTarget(histories.get(job)??[]));
  }
  /** The complete histories of some jobs, in bounded batches: asking job by job cost one query each. */
  async histories(jobs:readonly string[]):Promise<Map<string,Event[]>> {
    const histories=new Map<string,Event[]>();
    for(let offset=0;offset<jobs.length;offset+=128){
      const events=await this.records.store.findMany<ActionBody>({kind:'action',key:'dispatch.job',values:jobs.slice(offset,offset+128)});
      for(const event of events){const job=String(event.body.detail.job),history=histories.get(job)??[];history.push(event);histories.set(job,history);}
    }
    return histories;
  }
  /**
   * The newest event of a phase under any of these index entries, null when there is none. The index names the events in the
   * order they were stored, so the bodies read are those from the newest of the phase back to the first one under an entry,
   * and a few before it: never the history. What is newest is decided by the time of the record, not by its place. The event
   * counts only when all of the phase from its time on were read and no other one of them is under an entry. Otherwise, and
   * where the store has no such index or one of the bodies cannot be read, the answer is undefined and the caller has to read
   * the history.
   */
  async newest(phase: string, under: readonly IndexEntry[]): Promise<Event | null | undefined> {
    const { store } = this.records;
    if (!canFollowReservations(store) || !store.findDigests || !store.countIndexed) return undefined;
    const pages = async function* (key: string, value: string) {
      let cursor: string | null = null;
      do {
        const page: Page<string> = await store.findDigests!({ kind: 'action', key, value, newestFirst: true, limit: 500, cursor });
        yield page.items;
        cursor = page.next;
      } while (cursor !== null);
    };
    const place = new Map<string, number>();
    for await (const digests of pages('dispatch.phase', phase)) for (const digest of digests) place.set(digest, place.size);
    let first = place.size;
    for (const { key, value } of under) {
      if (first === 0) break;
      for await (const digests of pages(key, value)) {
        const found = digests.find((digest) => place.has(digest));
        if (found === undefined) continue;
        first = Math.min(first, place.get(found)!);
        break;
      }
    }
    if (first === place.size) return null;
    // Eight before it: of two dispatches at once, the one that took its time later can be stored first.
    const front = [...place.keys()].slice(0, first + 9);
    let rows: Map<string, Event>;
    // Most of these events belong to other environments. A damaged one of theirs says nothing about this environment.
    try { rows = await store.getMany<ActionBody>(front); } catch (error) { if (error instanceof IntegrityError) return undefined; throw error; }
    const newest = rows.get(front[first]);
    if (!newest) return undefined;
    const since = front.filter((digest) => (rows.get(digest)?.created_at ?? '') >= newest.created_at);
    const { count, capped } = await store.countIndexed({ index: [{ key: 'dispatch.phase', value: phase }], kind: 'action', since: newest.created_at });
    if (capped || count !== since.length) return undefined;
    for (const digest of since) if (place.get(digest)! > first) {
      const entries = await entriesOf(store, digest, under.map(({ key }) => key));
      if (entries.some((entry) => under.some(({ key, value }) => entry.key === key && entry.value === value))) return undefined;
    }
    return newest;
  }
  async append(binding: JobBinding, phase: string, action: ActionKind, result: ActionResult, detail: Record<string, unknown> = {}, inputs: string[] = [], unique_key?: string, tx?: Transaction, errorCode:ActionBody['error_code']=null) {
    const time = this.now().toISOString();
    const event=await this.records.store.put<ActionBody>({ kind: 'action', schema: 'action@1', provenance: 'observed', created_at: time,
      body: { action, run: binding.input?.run ?? binding.run ?? null, item: binding.input?.item ?? null, inputs, component: 'dispatch@1', lease: binding.fences?.length ? { lease: binding.fences[0].lease, fencing: binding.fences[0].fencing } : null, started_at: typeof detail.started_at === 'string' ? detail.started_at : time, ended_at: typeof detail.ended_at === 'string' ? detail.ended_at : time, result,
        error_code: result==='error'?errorCode:null, acceptance: phase==='intent' || phase === 'gate' && detail.allow_submit === true ? 'accepted' : null, codes: result==='error' && errorCode?[errorCode]:[], detail: { job: binding.job, initiated_by: binding.initiated_by, acting_by: binding.acting_by ?? binding.initiated_by, phase, event: newId('evt'), ...detail } },
      index: [...(phase==='dispatch_ordinal'?[{key:'dispatch.sequence.executor',value:binding.executor}]:[]),{ key: 'dispatch.job', value: binding.job }, { key: 'dispatch.phase', value: phase }, { key: 'dispatch.target', value: binding.target_key },{key:'dispatch.executor',value:binding.executor},...(binding.scope?[{key:'dispatch.scope.target',value:sha256Hex(binding.scope.target)},{key:'dispatch.scope.origin',value:sha256Hex(binding.scope.origin)}]:[]), ...binding.resources.map(r => ({ key: 'dispatch.resource', value: sha256Hex(r) })),
        ...(phase==='intent'&&typeof detail.effect_row==='string'?[{key:'dispatch.effect_row',value:`${binding.input!.run}:${detail.effect_row}`}]:[]),
        ...(binding.input ? [{ key: 'dispatch.lineage', value: binding.input.lineage }, ...(phase === 'intent' ? [{ key: 'dispatch.bytes', value: binding.input.sha256 }] : [])] : [])], ...(unique_key ? { unique_key } : {}) }, tx);
    if(event.created&&(phase==='intent'||isEffectOutcome(detail.outcome)||detail.effect_mark==='disposed')&&(binding.input||phase==='boundary_refused'))await this.effect(binding,event,tx);
    return event;
  }
  private async effect(binding:JobBinding,event:Event,tx?:Transaction):Promise<void>{
    await this.records.store.withTransaction(async transaction=>{
      await this.records.store.lock(`dispatch.effect:${binding.job}`,transaction);
      const previous=(await this.records.store.findMany<EffectRecord>({kind:'effect',key:'effect.job',values:[binding.job]},transaction)).at(-1);
      const intent=eventOf(await this.events(binding.job,transaction),'intent');
      const detail=event.body.detail,values=intent?.body.detail??{};
      const definitionBytes=await this.records.objects.get(binding.executor_digest);if(!definitionBytes)throw new Error('缺少固定执行器原件；请恢复后对账');
      const d=JSON.parse(new TextDecoder().decode(definitionBytes));
      const write=d.calls.submit.write;
      const outcome=isEffectOutcome(detail.outcome)?detail.outcome:event.body.detail.phase==='intent'?'issued':previous?.body.outcome??'issued';
      const identity=values.request_identity as {subject?:unknown}|undefined;
      const body=EffectRecord.parse({schema:'effect@1',job:binding.job,run:binding.input?.run??binding.run??null,
        intent_key:values.intent_key??null,request_id:values.request_id??null,not_after:values.not_after??null,dispatch_sequence:values.dispatch_sequence??null,sequence_scope:values.sequence_scope??null,action_digest:values.action_digest??null,
        target_key:binding.target_key,covered_items:binding.input?.items??[],effect_class:write?.effect_class??'job',retry_safety:write?.retry_safety??'unsafe',signing:write?.signing??'service_on_behalf',
        content_sha256:binding.input?.sha256??null,before_state:values.before_state??{bound:false,sha256:null,reference:null},
        writing_identity:{credential:d.credential??null,on_behalf_of:binding.user,subject:identity?.subject??null},audience:null,outcome,
        marks:[...new Set([...(previous?.body.marks??[]),...(detail.effect_mark==='disposed'?['disposed']:[]),...(detail.possibly_duplicated===true?['possible_duplicate']:[])])],previous:previous?.digest??null,
        boundary:typeof detail.boundary_clause==='number'?{clause:detail.boundary_clause,code:event.body.error_code,row:detail.effect_row??null}:null,
        ...(outcome==='unknown'?{missing:detail.missing_fact??'尚未取得原请求是否执行的目标记录；需要对账',exit:{action:'request',request_kind:'disposition',audience:{user:binding.acting_by??binding.initiated_by},due:detail.deadline??previous?.body.exit?.due??new Date(Date.parse(String(values.not_after??this.now().toISOString()))+d.max_run_ms).toISOString()}}:{})});
      await this.records.store.put({kind:'effect',schema:'effect@1',provenance:'observed',created_at:this.now().toISOString(),body,index:[{key:'effect.job',value:binding.job},...(body.run?[{key:'effect.run',value:body.run}]:[])],unique_key:`effect.action:${event.digest}`},transaction);
    },tx);
  }
  async raw(binding: JobBinding, bytes: Uint8Array, operation: string, complete: boolean): Promise<{ reference: string; record: string }> {
    const source = await this.records.artifacts.ingest({ bytes, mediaType: 'application/json', origin: { read: { object: `executor:${binding.executor}:${binding.job}:${operation}` } }, author: { user: null }, provenanceType: 'observed',
      visibility: { readers: [binding.user], admins: true, packs: [], shareable: false }, readTier: 'function_bytes_only', name: complete ? 'response.json' : 'incomplete-response.json' });
    return { reference: `src:${source.body.sha256}`, record: `rec:${source.digest}` };
  }
  async hydrateJudgments(binding: JobBinding | undefined): Promise<Claim[] | undefined> {
    const input = binding?.input;
    if (!input) return undefined;
    if (Array.isArray(input.judgments)) return input.judgments;
    if (typeof input.judgments_sha256 === 'string') {
      const bytes = await this.records.objects.get(input.judgments_sha256);
      if (!bytes || sha256Hex(bytes) !== input.judgments_sha256) {
        throw new IntegrityError('作业缺少匹配的模型判断前提原件');
      }
      const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
      if (!Array.isArray(parsed)) throw new IntegrityError('作业模型判断前提原件格式无效');
      return parsed as Claim[];
    }
    return undefined;
  }
  async binding(job: string): Promise<JobBinding> {
    const event = (await this.events(job)).find(e => e.body.detail.phase === 'reservation');
    if (!event) throw new Error('作业对当前账户不可用');
    const raw = event.body.detail.binding as unknown as JobBinding;
    if (raw.input && raw.input.judgments === undefined && typeof raw.input.judgments_sha256 === 'string') {
      const judgments = await this.hydrateJudgments(raw);
      const { judgments_sha256: _sha, ...restInput } = raw.input;
      return { ...raw, input: { ...restInput, ...(judgments ? { judgments } : {}) } };
    }
    return raw;
  }
}
export const newJob = () => sha256Hex(newId('job'));
export function openRequests(events:readonly Event[]):Event[] {
  const pending=new Map<string,Event>();
  for(const event of events) {
    const d=event.body.detail;
    if(d.uncertain===true && !Array.isArray(d.answers))pending.set(event.digest,event);
    if(d.unfreeze===true) {
      if(Array.isArray(d.answers)){for(const ref of d.answers)if(typeof ref==='string' && ref.startsWith('rec:'))pending.delete(ref.slice(4));}
      else for(const [key,request] of pending)if(!request.body.detail.question_sha256)pending.delete(key);
    }
  }
  return [...pending.values()];
}
export function isFrozen(events:readonly Event[]):boolean{return openRequests(events).length>0;}
/** Terminal no-send evidence frees occupancy; active reservations and unresolved effects remain exclusive. */
export function holdsPhysicalTarget(events:readonly Event[]):boolean{
 if(isFrozen(events))return true;
 const lastIntent=events.findLastIndex(event=>event.body.detail.phase==='intent'||event.body.detail.phase==='probe_intent');
 const reservation=events.find(event=>event.body.detail.phase==='reservation');
 if(reservation?.body.detail.read_only===true&&lastIntent<0)return false;
 const terminal=events.findLastIndex(event=>event.body.detail.done===true);
 if(terminal<0||lastIntent>terminal)return true;
 const end=events[terminal].body.detail;
 // A confirmed disposition releases the reservation without asserting that its old effect never happened.
 if(end.effect_mark==='disposed'&&end.disposition==='mark_failed'&&end.risk_confirmed===true&&end.unfreeze===true)return false;
 if(events.slice(terminal+1).some(event=>event.body.detail.outcome==='unknown'))return true;
 if(!isEffectOutcome(end.outcome)||end.outcome==='unknown'||end.outcome==='issued')return true;
 if(end.outcome==='not_dispatched')return !(end.submit_invoked===false||end.phase==='boundary_refused'||lastIntent<0);
 return false;
}
export function isDone(events: readonly Event[]): boolean { return events.some(e => e.body.detail.done === true); }
export const eventOf = (events: readonly Event[], phase: string) => [...events].reverse().find(e => e.body.detail.phase === phase);
export const digestOfValue = (value: unknown) => sha256Hex(canonicalBytes(value));

/** An earlier round's receipt cannot identify the latest intent, even when the payload is unchanged. */
export function receiptOf(events: readonly Event[]): Event | undefined {
  const intent = events.findLastIndex(e => e.body.detail.phase === 'intent' || e.body.detail.phase === 'probe_intent');
  return events.findLast((event, index) => {
    const detail = event.body.detail;
    return index > intent && (detail.phase === 'receipt' ||
      (detail.phase === 'reconciled' && detail.acceptance === 'accepted' && detail.remote_id !== undefined));
  });
}
