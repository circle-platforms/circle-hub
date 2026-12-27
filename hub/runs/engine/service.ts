import { background } from '../../telemetry/api.ts';
import {withQueryReads} from './query-scope.ts';
import {requestReadable} from './grounds.ts';
import { withRequestPermissions } from '../../records/api.ts';
import { abandonRun, requestRunAbandon } from './management.ts';
import { maintainRuns } from './maintenance.ts';
import { newMaintenanceMemory } from './maintenance-memory.ts';
import { requestsOf } from './requests.ts';
// createRunsService: the RunsService of hub/ports.ts plus the engine's extras (results, runs of a pack, the production result
// of a start, Hub-side runs for standing obligations). Every call that carries a CallContext reports the real reasons behind
// its answers to that call's admin note (CallContext.adminNote) as well as to the process-wide adminLog.
import type { Page, Principal } from '../../records/api.ts';
import type { CallContext, RunDetail, RunsService } from '../../ports.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { createEngineContext, evaluationDocuments, type EngineContext, type RunsEngineDeps } from './deps.ts';
import { unavailableError } from './errors.ts';
import { previewReference, type ResolveAnswer } from './preview.ts';
import { getResult, getRun, getRunStatistics, getRunStatisticsBatch, getRunSummary, listRuns, runHeader, runView, runsFor, resultState, runVisible, type StoredResult } from './queries.ts';
import { runById, submissionByDigest, successorsOf } from './store.ts';
import { latestSubmittedResult } from './predecessor-defaults.ts';
import { resultReadableBy, runReadableBy } from './grounds.ts';
import { recReference } from '../../refs/api.ts';
import { exportedJobs, exportedJobsWithEnd } from './dispatch-results.ts';
import { refused, startRun, type StartRunAnswer, type StartRunDetail } from './start.ts';
import { backfillCitations } from './store.ts';
import { summarizeStored, summarizeStoredResults } from './result-summary.ts';
import { submitResult, type SubmitAnswer } from './submit.ts';
import { packContext } from './pack-context.ts';
import { exportLateOf } from './late-inputs.ts';
import { exportHistoryOf, mayExport } from './run-history.ts';
import { inputsNowOf } from './inputs-now.ts';
import { randomBytes } from 'node:crypto';
import { checkContextOf } from './evaluate.ts';
import { wellFormed } from './util.ts';

/** Longest single message one call's admin note takes from the engine, in code points (the server clips the joined note again). */
export const MAX_NOTE_MESSAGE = 1000;

function clipped(text: string): string {
  const points = [...text];
  return points.length <= MAX_NOTE_MESSAGE ? text : `${points.slice(0, MAX_NOTE_MESSAGE - 1).join('')}…`;
}

/**
 * The engine context of one call: what it logs also goes to the call's admin note, as `<what>: <detail>`, so that a reason
 * reaches the call it belongs to even when two calls share a trace id. A note that cannot be kept never changes an answer.
 */
function forCall(ctx: EngineContext, call: CallContext|undefined): EngineContext {
  const scoped={...ctx,documents:evaluationDocuments()};
  const note = call?.adminNote;
  if (typeof note !== 'function') return scoped;
  return {
    ...scoped,
    log: (entry) => {
      ctx.log(entry);
      try {
        note(clipped(`${wellFormed(entry.what)}: ${wellFormed(entry.detail)}`));
      } catch {
        // The admin note must never change an answer.
      }
    },
  };
}

/** Parsed sources can be much larger than their immutable bytes. A service instance must never own them across calls. */
async function withDocuments<T>(ctx:EngineContext,call:CallContext|undefined,operation:(scoped:EngineContext)=>Promise<T>,principal?:Principal):Promise<T>{
  const scoped=forCall(ctx,call);
  try{return principal ? await withRequestPermissions(scoped.deps.records.artifacts,principal,()=>operation(scoped)) : await operation(scoped);}finally{scoped.documents.dispose?.();}
}

export interface RunsEngine extends RunsService {
  /** One pass over every run and request; with `incremental`, only what the scheduled passes' memory shows changed or fell due. */
  maintain(options?:{incremental?:boolean}):Promise<void>;
  /**
   * Schedules a pass every minute and resolves when the first pass is done (it is retried on schedule should it fail). The
   * scheduled passes are incremental; the first one, and one every FULL_PASS_MS, visit every run.
   */
  startMaintenance():Promise<void>;
  /** Ends the schedule and waits for a pass in progress; with `abort` that pass returns at its next run (shutting down). */
  stopMaintenance(options?:{abort?:boolean}):Promise<void>;
  /** For a run whose requirements are all facts the answer carries `result`: the reference and counts of the result computed at once. */
  startRun(user: Principal, input: Parameters<RunsService['startRun']>[1], context: CallContext): Promise<StartRunAnswer>;
  submitResult(user: Principal, args: Record<string, unknown>, context: CallContext): Promise<SubmitAnswer>;
  resolveReference(user: Principal, input: Parameters<RunsService['resolveReference']>[1], context: CallContext): Promise<ResolveAnswer>;
  /**
   * start_run with what the text of the answer can use: the whole production result, the run record digest, the expected
   * sources that could not be bound and what the expected-sources function reported (its failure included).
   */
  startRunDetailed(user: Principal, input: Parameters<RunsService['startRun']>[1], context: CallContext): Promise<StartRunDetail>;
  /**
   * A run the Hub executes for a standing obligation (execution host hub, trigger standing_obligation): only packs whose
   * requirements are all facts (W09 R[3]); `configurer` is the admin who configured it and must be assigned the pack (W09 R[1]).
   */
  startHubRun(configurer: Principal, input: Parameters<RunsService['startRun']>[1], context: CallContext): Promise<StartRunDetail>;
  /** One result of a run: by the digest of the submission as received, or the latest accepted one. */
  getResult(user: Principal, run: string, submission?: string): Promise<StoredResult | null>;
  /** The runs of one pack the user may see, newest first. */
  runsFor(user: Principal, pack: string, query?: { limit?: number; cursor?: string | null }): Promise<Page<RunRecord>>;
}

/**
 * A pass over every run reads gigabytes and took 11 to 14 minutes on 2026-12-26, side by side with the hand-in and the dispatch of a workbook of 138 cases, which then was not sent in time. So a pass waits between two runs
 * while a call that starts a run or hands one in is being answered, or a dispatch is at its checks. It waits so long in all and then goes on beside them: with many authors at work there is always such a call.
 */
const GIVES_WAY_MS = 10 * 60_000;
const LOOKS_AGAIN_MS = 50;

export function createRunsService(deps: RunsEngineDeps): RunsEngine {
  const ctx = createEngineContext(deps);
  // Only an operation-owned context may retain parsed inputs, including in future service methods.
  ctx.documents.dispose?.();
  let ongoing:Promise<void>|null=null;
  let timer:ReturnType<typeof setInterval>|null=null;
  let aborted=false;
  const memory=newMaintenanceMemory();
  let answering=0;
  const answered=async<T>(work:()=>Promise<T>):Promise<T>=>{answering++;try{return await work();}finally{answering--;}};
  const givesWay=(left=GIVES_WAY_MS)=>async():Promise<void>=>{
    while(left>0&&!aborted&&(answering>0||deps.dispatch?.preparing?.()===true)){await new Promise(resolve=>setTimeout(resolve,LOOKS_AGAIN_MS));left-=LOOKS_AGAIN_MS;}
  };
  const maintain=(options:{incremental?:boolean}={}):Promise<void>=>ongoing??=(background('maintain-runs',()=>withDocuments(ctx,undefined,current=>maintainRuns(current,()=>aborted,options.incremental===true?memory:undefined,givesWay()))).finally(()=>{ongoing=null;}));
  // Submissions stored before citations were indexed get their index in the background: a pass at the start and at every
  // tick until one reaches its end (backfillCitations). Stopping aborts the pass under way; the next one resumes it.
  let indexing:Promise<void>|null=null;
  let indexed=false;
  let stopIndexing=new AbortController();
  const indexCitations=():Promise<void>=>indexing??=(background('index-citations',()=>backfillCitations(ctx.deps.records.store,{signal:stopIndexing.signal}))
    .then(outcome=>{indexed=outcome.complete;if(outcome.indexed>0)ctx.log({traceId:null,run:null,what:'citation index',detail:`indexed the citations of ${outcome.indexed} submissions stored before citations were indexed (${outcome.examined} examined)`});})
    .catch((error:unknown)=>{if(!stopIndexing.signal.aborted)ctx.log({traceId:null,run:null,what:'citation index',detail:String(error)});})
    .finally(()=>{indexing=null;}));
  // W08 R[6]: the results stored before results were stored with a summary get theirs in the background.
  let summarizing:Promise<void>|null=null;
  let summarized=false;
  const summarizeResults=():Promise<void>=>summarizing??=(background('summarize-results',()=>summarizeStoredResults(ctx.deps.records.store,{signal:stopIndexing.signal}))
    .then(outcome=>{summarized=outcome.complete;if(outcome.written>0)ctx.log({traceId:null,run:null,what:'result summaries',detail:`wrote the summaries of ${outcome.written} results stored before results were stored with one (${outcome.examined} examined)`});})
    .catch((error:unknown)=>{if(!stopIndexing.signal.aborted)ctx.log({traceId:null,run:null,what:'result summaries',detail:String(error)});})
    .finally(()=>{summarizing=null;}));
  return {
    requestRunAbandon(user, run, reason) { return requestRunAbandon(ctx, user, run, reason); },
    abandonRun(user,run,request,reason){return abandonRun(ctx,user,run,request,reason);},
    maintain,
    async startMaintenance(){
      aborted=false;
      if(stopIndexing.signal.aborted)stopIndexing=new AbortController();
      void indexCitations();
      void summarizeResults();
      // Scheduled first, so a failed first pass is retried like any other.
      timer??=setInterval(()=>{void maintain({incremental:true}).catch(error=>ctx.log({traceId:null,run:null,what:'run maintenance',detail:String(error)}));if(!indexed)void indexCitations();if(!summarized)void summarizeResults();},60000);
      timer.unref();
      await maintain({incremental:true});
    },
    async stopMaintenance(options={}){if(timer){clearInterval(timer);timer=null;}if(options.abort===true)aborted=true;stopIndexing.abort();try{await indexing;await summarizing;await ongoing;}finally{aborted=false;}},
    listRequests(user,run,options) { return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>requestsOf(current,user,run,options))); },
    async startRun(user, input, context) {
      return answered(()=>withDocuments(ctx,context,async current=>(await startRun(current,user,input,context,{host:'local_circle'})).answer,user));
    },
    startRunDetailed(user, input, context) {
      return answered(()=>withDocuments(ctx,context,current=>startRun(current,user,input,context,{host:'local_circle'}),user));
    },
    async startHubRun(configurer, input, context) {
      if (configurer.role !== 'admin') return refused([unavailableError('/pack')]);
      return withDocuments(ctx,context,current=>startRun(current,configurer,input,context,{host:'hub'}),configurer);
    },
    submitResult(user, args, context) {
      return answered(()=>withDocuments(ctx,context,current=>submitResult(current,user,args,context),user));
    },
    resolveReference(user, input, context) {
      return withDocuments(ctx,context,current=>previewReference(current,user,input,context),user);
    },
    getRun(user, run, options): Promise<RunDetail | null> {
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>getRun(current, user, run, options)));
    },
    exportRun(user, run, options) {
      return withRequestPermissions(ctx.deps.records.artifacts, user, () => withQueryReads(ctx, async current => {
        const view = await runView(current, user, run);
        if (!view || !mayExport(user, view)) return null;
        const stored = await runById(current.deps.records.store, run);
        if (stored === null) return null;
        // The run alone, for a caller that asked for the run, its jobs, its successors or one of its sources: the accepted result and its submission are megabytes.
        if (options?.result === false) return { run: view, run_reference: recReference(stored.digest), accepted_result_reference: null, result: null, submission: null };
        const selected = await latestSubmittedResult(current, stored);
        const readable = selected !== null && await resultReadableBy(current, stored.body, selected.body, user);
        const result = readable ? selected.body : null;
        const submission = result ? (await submissionByDigest(current.deps.records.store, run, result.submission))?.body ?? null : null;
        return { run: view, run_reference: recReference(stored.digest), accepted_result_reference: readable ? recReference(selected.digest) : null, result, submission };
      }));
    },
    exportLate(user, run) {
      return withRequestPermissions(ctx.deps.records.artifacts, user, async () => {
        const view = await withQueryReads(ctx, current => runView(current, user, run));
        if (!view || !mayExport(user, view)) return null;
        return withDocuments(ctx, undefined, async current => {
          const stored = await runById(current.deps.records.store, run);
          if (stored === null) return null;
          if (!stored.body.late_inputs?.length) return { ok: false as const, reason: 'no_late' as const };
          if (current.parsers.forRun) current = { ...current, parsers: await current.parsers.forRun(stored.body.run) };
          const workflow = await current.deps.workflows.byDigest(stored.body.pack_digest, stored.body.pack_space);
          const scoped = current;
          return { ok: true as const, body: await exportLateOf(scoped, stored, workflow, record => checkContextOf(scoped, record)) };
        });
      });
    },
    exportHistory(user, run, options) {
      return withRequestPermissions(ctx.deps.records.artifacts, user, () => withQueryReads(ctx, async current => {
        const stored = await runById(current.deps.records.store, run);
        if (stored === null || !mayExport(user, stored.body) || !await runReadableBy(current, user, stored.body)) return null;
        return exportHistoryOf(current, user, stored, options);
      }));
    },
    exportJobs(user, run, options) {
      return withRequestPermissions(ctx.deps.records.artifacts, user, () => withQueryReads(ctx, async current => {
        const view = await runView(current, user, run);
        if (!view || !mayExport(user, view)) return null;
        if (options?.version === 2) {
          const jobs = (await exportedJobsWithEnd(current, run, user)).map(({ exported, ended_at }) =>
            ({ ...exported, ended_at: exported.ended === 'done' ? ended_at : null }));
          return { run, jobs };
        }
        return { run, jobs: await exportedJobs(current, run, user) };
      }));
    },
    exportSuccessors(user, run) {
      return withRequestPermissions(ctx.deps.records.artifacts, user, () => withQueryReads(ctx, async current => {
        const view = await runView(current, user, run);
        if (!view || !mayExport(user, view)) return null;
        const visible = (await successorsOf(current.deps.records.store, run)).map((stored) => stored.body).filter((r) => mayExport(user, r));
        return { run, successors: visible.map((r) => ({ run: r.run, pack: r.pack, started_at: r.started_at, predecessor: r.predecessor ?? null, parameters: r.parameters, sources: (r.sources ?? []).map((source) => ({ slot: source.slot ?? null, reference: source.reference })) })) };
      }));
    },
    exportInputs(user, run) {
      return withDocuments(ctx, undefined, async current => {
        const stored = await runById(current.deps.records.store, run);
        if (stored === null || !mayExport(user, stored.body) || !await runReadableBy(current, user, stored.body)) return null;
        return inputsNowOf(current, user, stored, randomBytes(16).toString('hex'));
      }, user);
    },
    getRunSummary(user,run){return withQueryReads(ctx,current=>getRunSummary(current,user,run));},
    runHeader(user,run){return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>runHeader(current,user,run)));},
    runView(user,run){return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>runView(current,user,run)));},
    runVisible(user,run){return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>runVisible(current,user,run)));},
    // The statistics read the page's own scope: the run the page listed, and summaries of a few kilobytes. Only a result
    // with no summary yet is read whole, apart, and released before the next task (decision 153, owner 2026-11-11).
    getRunStatistics(user,run){
      const whole=(id:string,digest:string)=>withQueryReads(ctx,apart=>summarizeStored(apart.deps.records.store,id,digest),{isolated:true});
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>getRunStatistics(current,user,run,{whole})));
    },
    getRunStatisticsBatch(user,runs){
      if(!runs.length)return Promise.resolve(new Map());
      const whole=(id:string,digest:string)=>withQueryReads(ctx,apart=>summarizeStored(apart.deps.records.store,id,digest),{isolated:true});
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>getRunStatisticsBatch(current,user,runs,{whole})));
    },
    listWaitingRequestsForRuns(user,runs){
      if(!runs.length)return Promise.resolve([]);
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>requestsOf(current,user,runs,{waiting:true})));
    },
    resultState(user,result){return withDocuments(ctx,undefined,current=>resultState(current,user,result));},
    requestReadable(user,request){return withDocuments(ctx,undefined,current=>requestReadable(current,user,request));},
    listRuns(user, query) {
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>listRuns(current, user, query)));
    },
    packContext(user, packs) {
      return packContext(ctx, user, packs);
    },
    getResult(user, run, submission) {
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>getResult(current, user, run, submission)));
    },
    runsFor(user, pack, query) {
      return withRequestPermissions(ctx.deps.records.artifacts,user,()=>withQueryReads(ctx,current=>runsFor(current, user, pack, query)));
    },
  };
}
