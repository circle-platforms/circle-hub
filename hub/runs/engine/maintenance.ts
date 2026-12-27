import {parentUnavailable,needsParentRecovery} from './parent-recovery.ts';
import {ENGINE_COMPONENT} from './deps.ts';
import { abandonDecision,finishAbandon } from './management.ts';
import { canSeeRun } from './readers.ts';
import { continuedWithResult, sameDependedKnowledge } from './dependence.ts';
import { recheckProduction } from './start.ts';
import { applyDispatchResults } from './dispatch-results.ts';
import { parseReference } from '../../refs/api.ts';
import { submitResult, roundsUsedOf } from './submit.ts';
import { isObject, receivedDigest } from './util.ts';
import { randomBytes } from 'node:crypto';
// Startup and periodic deterministic maintenance. It writes new records; no historical run/result is changed.
import { digestOf, canonicalBytes, type Page, type StoredRecord } from '../../records/api.ts';
import type { RunReservations } from '../../dispatch/api.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import type { ValidationResult } from '../../../contracts/src/validation.ts';
import { DELIVERY_DISPOSITION } from '../../../contracts/generated/vocabulary.ts';
import { ieee1044ForAttribution, summarizeVerdicts } from '../../../contracts/src/validation.ts';
import { attributionByReason } from './terminals.ts';
import type { EngineContext } from './deps.ts';
import {latestAccepted,listRunRecords,putAction,runById,submissionDigestsOf,submissionByDigest,actionOfSubmission,actionsOf,isVerbatimObject} from './store.ts';
import {latestAcceptedDigest,saveResult} from './result-summary.ts';
import { putRequest, recordResultRequests, requestRecords, requestRecordsIn, answerRequest, answerSuccessorRequests, requestKey, requestKeyOf, RequestBodySchema, type RequestBody, type RequestScope, type RequestView } from './requests.ts';
import { mayRestoreRequests,restoreLegacyRequests,restoreRecordedRequests } from './maintenance-requests.ts';
import { canFollow, clearRequestWork, noteChanges, noteDeadlines, noteRequests, noteResultFacts, noteVisit, requestsAwaitWork, type MaintenanceMemory, type ResultFacts } from './maintenance-memory.ts';

const RUN_PAGE_SIZE = 4;
/** What the rounds remember of the jobs that others read. */
type Watch = Pick<MaintenanceMemory, 'watching' | 'again' | 'unreached'>;
const nextDue = (ctx: EngineContext) => new Date(ctx.now().getTime() + 86_400_000).toISOString();

async function activeAdmin(ctx: EngineContext, label: string) {
  const admin = (await ctx.deps.records.principals?.list?.())?.find((p) => p.role === 'admin' && !p.disabled);
  if (!admin) throw new Error(label);
  return admin;
}

const jobEnded = (job: import('../../dispatch/api.ts').RunJob) => Boolean(job.status.decided_by && job.status.decided_at && (job.status.disposition === 'mark_failed' || job.status.disposition === 'abandon'));
const jobUncertain = (job: import('../../dispatch/api.ts').RunJob) => !jobEnded(job) && (job.status.frozen || job.status.outcome === 'unknown' || job.status.outcome === 'read_back_mismatch' || job.status.outcome === 'issued');

async function answerResolvedJobRequests(ctx: EngineContext, runId: string, jobs: import('../../dispatch/api.ts').RunJob[], answerDigest?: string): Promise<void> {
  const actions = answerDigest === undefined ? await actionsOf(ctx.deps.records.store, runId) : null;
  for (const request of await requestRecords(ctx, runId)) {
    const job = jobs.find((j) => j.job === request.job);
    if (request.answered_by !== null || !job || jobUncertain(job)) continue;
    const digest = answerDigest ?? actions!.find((a) => a.body.detail.dispatch_request_snapshot === dispatchState([job]))?.digest;
    if (digest) await answerRequest(ctx, request.record, digest);
  }
}

/**
 * One maintenance pass. `stop` is asked between runs and between the request sweeps: a pass asked to stop (the service is
 * shutting down) returns there, and what it did not reach is done by the next pass, since every step is idempotent. With
 * `memory` (scheduled passes) a pass does what changed since the last one (maintenance-memory.ts) and, the first time and
 * every FULL_PASS_MS, also visits every run; without it, or when it cannot tell what changed, it visits every run and sweeps
 * every request. `giveWay` is awaited between runs and between the sweeps, where a pass holds nothing: it returns when the work
 * that somebody waits for is done (service.ts).
 */
export async function maintainRuns(base:EngineContext,stop:()=>boolean=()=>false,memory?:MaintenanceMemory,giveWay:()=>Promise<void>=async()=>{}):Promise<void>{
  const ctx=passContext(base);
  const reservations=passReservations(ctx);
  const started=ctx.now().getTime();
  const store=ctx.deps.records.store;
  const following=memory!==undefined&&canFollow(ctx)?memory:undefined;
  // Scheduled passes keep what they learned from a result; a pass asked for on its own keeps it for its own visits.
  const facts=memory?.results??new Map<string,ResultFacts>();
  if(following){await noteChanges(ctx,following);noteDeadlines(following,started);for(const run of following.again)following.visits.add(run);following.again.clear();}
  if(!following||following.fullAt===null||started-following.fullAt>=FULL_PASS_MS){
    if(following)following.requests.all=true;
    let cursor:string|null=null;
    do{
      const page:Page<StoredRecord<RunRecord>>=await listRunRecords(store,{}, {limit:RUN_PAGE_SIZE,cursor});
      for(const run of page.items){await giveWay();if(stop())return;
        if(following)noteVisit(following,run.body,started);
        await visitRun(ctx,run,reservations,facts,following);}
      cursor=page.next;
    }while(cursor!==null);
    if(following){following.fullAt=started;following.visits.clear();following.started.clear();}
  }else if(following.visits.size>0){
    // Run ids sort by creation, so this is newest first like the pages above.
    for(const id of [...following.visits].sort().reverse()){await giveWay();if(stop())return;
      following.visits.delete(id);
      const run=await runById(store,id);
      if(!run)continue;
      noteVisit(following,run.body,started);
      await visitRun(ctx,run,reservations,facts,following);
    }
    // What the visits wrote: its requests are swept now, as the sweeps always came after the visits; its runs are visited next.
    await noteChanges(ctx,following);
  }
  const work=following?.requests;
  if(work&&!requestsAwaitWork(work))return;
  const listed=async(scope:RequestScope):Promise<RequestView[]>=>{
    const requests=!work||work.all?await requestRecords(ctx):await requestRecordsIn(ctx,scope);
    if(following)noteRequests(following,requests,ctx.now().getTime());
    return requests;
  };
  const touched=()=>listed(work?{runs:[...work.runs],packs:[...work.packs]}:{});
  await giveWay();if(stop())return;
  await repairedPackRequests(ctx,()=>listed(work?{records:[...work.answered],packs:[...work.versions]}:{}));
  await giveWay();if(stop())return;
  await acceptedSourceRequests(ctx,touched);
  await giveWay();if(stop())return;
  await escalateOverdueRequests(ctx,touched);
  if(work)clearRequestWork(work);
}
/** Everything maintenance does for one run. */
async function visitRun(ctx:EngineContext,run:StoredRecord<RunRecord>,reservations:PassReservations,facts:Map<string,ResultFacts>,watch?:Watch):Promise<void>{
  const stopped=await abandonDecision(ctx,run.body.run);
  if(stopped){await recoverManagement(ctx,run,stopped);await reconcileDispatch(ctx,run,reservations,watch);return;}
  if(run.body.predecessor){const before=await runById(ctx.deps.records.store,run.body.predecessor);if(before)await answerSuccessorRequests(ctx,before.body,run);}
  await reconcileDispatch(ctx,run,reservations,watch);
  await rootUpdateRequest(ctx,run);
  await ctx.lock(`submit:${run.body.run}`,()=>legacyResultRequests(ctx,run,facts));
  await recoverRun(ctx,run);
  await recoverParent(ctx,run,facts);
  await ctx.lock(`submit:${run.body.run}`,()=>expireRun(ctx,run));
}
/**
 * How often a scheduled pass visits every run anyway: for what no record of the run shows, such as a moved knowledge root or
 * a disabled account. The first pass after a start always visits every run.
 */
export const FULL_PASS_MS = 30 * 60 * 1000;
/**
 * The pass reads the account list once: every step looks up the named administrator, and on a store with hundreds of runs
 * and thousands of requests that was one account query per run and per overdue request. An account changed during a pass
 * is seen by the next one.
 */
function passContext(ctx:EngineContext):EngineContext{
  const principals=ctx.deps.records.principals;
  const list=principals?.list;
  if(!principals||!list)return ctx;
  let listed:ReturnType<typeof list>|undefined;
  const once=new Proxy(principals,{get(target,property){
    if(property==='list')return ()=>listed??=list.call(target);
    const value=Reflect.get(target,property,target);
    return typeof value==='function'?value.bind(target):value;
  }});
  return {...ctx,deps:{...ctx.deps,records:{...ctx.deps.records,principals:once}}};
}
type PassReservations=()=>Promise<RunReservations|undefined>;
/**
 * The reservations of all runs, read once for a pass when the first run asks for its jobs: read per run they were four fifths
 * of what a pass read, 6 of 7.5 GB on 843 runs. A failed reading is not kept, so the next run tries again.
 */
function passReservations(ctx:EngineContext):PassReservations{
  let read:Promise<RunReservations>|undefined;
  return async()=>{
    const dispatch=ctx.deps.dispatch;
    if(!dispatch?.reservations)return undefined;
    return read??=dispatch.reservations().catch((error:unknown)=>{read=undefined;throw error;});
  };
}
/** A committed human choice is never repeated; only its deterministic delivery projection is retried. */
async function recoverManagement(ctx:EngineContext,stored:StoredRecord<RunRecord>,decision:StoredRecord<import('../../records/api.ts').ActionBody>):Promise<void>{
  const actions=await actionsOf(ctx.deps.records.store,stored.body.run);
  const failures=Math.max(actions.filter(a=>a.body.detail.management_interrupted===decision.digest).length,actions.filter(a=>a.body.detail.management_recovery_started===decision.digest).length);
  const projected=await ctx.deps.records.store.find({kind:'validation_result',key:'runs.result.system_input',value:'rec:'+decision.digest,limit:1});
  if (failures >= 3 && !projected.items.length) {
    const admin = await activeAdmin(ctx, '管理交付恢复缺少具名管理员');
    await putRequest(ctx, { run: stored.body.run, kind: 'repair', audience: admin.id, due: nextDue(ctx), source: decision.digest, code: 'check_error', missing: '管理选择 rec:' + decision.digest + ' 已记录，但三次自动恢复仍未形成交付投影', next_action: '管理员修复记录写入或投影故障后，检查原管理选择，用 circle-hub run abandon ' + stored.body.run + ' --answer-request <原处置请求摘要> --reason <原理由> 原样重试；只补交付，不重做人的选择、不改旧件' });
    return;
  }
  if(!projected.items.length){
    const reservedAt=ctx.now().toISOString();
    await putAction(ctx.deps.records.store,{action:'validate',run:stored.body.run,inputs:['rec:'+decision.digest],startedAt:reservedAt,endedAt:reservedAt,acceptance:null,result:'unknown',codes:[],detail:{management_recovery_started:decision.digest,retry_attempt:failures+1,result:null}});
  }
  try{
    const result=await ctx.lock('submit:'+stored.body.run,()=>finishAbandon(ctx,stored,decision));
    for(const request of await requestRecords(ctx,stored.body.run))if(request.answered_by===null&&request.source===decision.digest&&request.kind==='repair'&&request.code==='check_error')await answerRequest(ctx,request.record,result.record);
  }catch(error){
    ctx.log({traceId:null,run:stored.body.run,what:'management projection retry',detail:String(error)});
    const at=ctx.now().toISOString();
    await putAction(ctx.deps.records.store,{action:'validate',run:stored.body.run,inputs:['rec:'+decision.digest],startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:['check_error'],result:'error',errorCode:'check_error',detail:{management_interrupted:decision.digest,hub_error:true,retry_attempt:failures+1,result:null,fix:'Hub 自动恢复管理交付，三次后转具名管理员修复请求'}});
  }
}
async function expireRun(ctx:EngineContext,stored:StoredRecord<RunRecord>):Promise<void>{
  const run=stored.body;
  if(await latestAcceptedDigest(ctx.deps.records.store,run.run))return;
  const runner=run.runner??run.configurer;
  if(!runner)throw new Error('运行缺少具名接收者');
  const now=ctx.now();
  const account=await ctx.deps.records.principals?.get(runner);
  if(!account||account.disabled||!canSeeRun(account,run))return; // recoverRun has already issued the named administrator request.
  if (!run.submission_due) {
    await putRequest(ctx, { run: run.run, answer_action: 'rerun', kind: 'disposition', audience: runner, due: nextDue(ctx), source: stored.digest, code: 'not_covered', missing: '旧运行没有记录提交期限', next_action: '用 start_run 以本运行为 predecessor 开带 submission_due 的新修订，或由运行者明确放弃' });
    return;
  }
  if (Date.parse(run.submission_due) > now.getTime()) return;
  // W06 R[4] as amended by decision 257: a run continued by a later run of its runner that has an accepted result is not asked about.
  if (await continuedWithResult(ctx, stored)) return;
  const input = { run: run.run, run_record: stored.digest, submission_due: run.submission_due, observed_at: now.toISOString() };
  const evidence = await putAction(ctx.deps.records.store, { action: 'validate', run: run.run, inputs: ['rec:' + stored.digest], startedAt: now.toISOString(), endedAt: ctx.now().toISOString(), acceptance: null, codes: [], detail: { input, deadline_checked: true, accepted_submission_absent: true } });
  const submission = digestOf(input);
  const request = await putRequest(ctx, { run: run.run, answer_action: 'rerun', kind: 'disposition', audience: runner, due: nextDue(ctx), source: stored.digest, code: 'not_covered', missing: `到 ${run.submission_due} 仍没有已受理的完整提交`, next_action: '用 start_run 以本运行为 predecessor 续跑新修订，或由运行者明确放弃；完整的新提交仍可用 submit_result 交到原运行' });
  const partitions=Object.fromEntries(DELIVERY_DISPOSITION.map(p=>[p,[]])) as unknown as ValidationResult['partitions'];
  const expAttribution=ieee1044ForAttribution(attributionByReason('not_covered'));
  partitions.pending=run.items.map(item=>{
    const requirements=run.requirements.map(r=>{
      const layers=r.layers.map(layer=>({layer,verdict:'inconc' as const,reason:'not_covered' as const,...expAttribution,missing:`未在 ${run.submission_due} 前收到条目 ${item.id} / ${r.key} 的完整提交`,exit:{action:'request' as const,request_kind:'disposition' as const,audience:{user:runner},due:request.body.due}}));
      return {requirement:r.key,status:'pending' as const,verdict_summary:summarizeVerdicts(layers.map(l=>({verdict:l.verdict}))),claims:[],layers};
    });
    return {item:item.id,label:item.label,location:item.location,reason:'not_covered' as const,verdict_summary:summarizeVerdicts(requirements.flatMap(r=>r.layers.map(l=>({verdict:l.verdict})))),requirements};
  });
  const summary=summarizeVerdicts(partitions.pending.flatMap(item=>item.requirements.flatMap(r=>r.layers.map(l=>({verdict:l.verdict})))));
  const result:ValidationResult={schema:'validation@1',run:run.run,submission,system_input:'rec:'+evidence.digest,acceptance:'accepted',errors:[{code:'not_covered',message:request.body.missing,fix:`请求 rec:${request.digest}：${request.body.next_action}`}],rounds:{used:0,max:Math.max(0,...run.requirements.map(r=>r.repair_rounds))},partitions,cross_item:[],verdict_summary:summary,coverage:{complete:false,examined:0,total:run.items.length,note:'提交期限已过，Hub 按未覆盖交付'},locks:{...(run.feeding_offset?{feeding_offset:run.feeding_offset}:{}),pack:run.pack,pack_digest:run.pack_digest,...(run.root?{root:run.root}:{})},trace:randomBytes(16).toString('hex')};
  const saved=await saveResult(ctx.deps.records.store,result,now.toISOString());
  await putAction(ctx.deps.records.store,{action:'validate',run:run.run,inputs:[`rec:${stored.digest}`],startedAt:now.toISOString(),endedAt:ctx.now().toISOString(),acceptance:null,codes:['not_covered'],detail:{deadline:true,submission,result:saved.digest,repair:[]}});
}

async function recoverRun(ctx:EngineContext,stored:StoredRecord<RunRecord>):Promise<void>{
  const run=stored.body;
  const account=await ctx.deps.records.principals?.get(run.runner??run.configurer??'');
  if (!account || account.disabled || !canSeeRun(account, run)) {
    const admin = await activeAdmin(ctx, '维护缺少可确认的运行者和具名启用管理员');
    await putRequest(ctx, { run: run.run, kind: 'disposition', audience: admin.id, due: nextDue(ctx), source: stored.digest, code: 'awaiting_step', missing: account?.disabled ? '原运行者已停用，不能按其身份自动重验' : account ? '原运行者当前无权读取冻结的运行，不能按其身份自动重验' : '缺少原运行者账号或 principals.get 读取接线', next_action: '管理员补齐身份接线或按既有管理步骤恢复账号，再由原运行者以原运行为 predecessor 续跑；不代填原会话' });
    return;
  }
  if (run.requirements.every((r) => r.accepted_producer === 'fact') && !(await latestAcceptedDigest(ctx.deps.records.store, run.run))) {
    await ctx.lock('submit:' + run.run, async () => {
      if (await latestAcceptedDigest(ctx.deps.records.store, run.run)) return;
      const history = await actionsOf(ctx.deps.records.store, run.run);
      const failures = Math.max(history.filter((a) => a.body.detail.production_interrupted === true).length, history.filter((a) => a.body.detail.production_recovery_started === stored.digest).length);
      if (failures >= 3) {
        const admin = await activeAdmin(ctx, '事实生产重验缺少具名管理员');
        await putRequest(ctx, { run: run.run, kind: 'repair', audience: admin.id, due: nextDue(ctx), source: stored.digest, code: 'check_error', missing: '事实生产缺少完整校验结果，三次有限重验均未完成', next_action: '管理员按本运行的中断动作修复核验能力或拆分输入，再以本运行为 predecessor 重跑；不补造旧结果' });
        return;
      }
      const reservedAt=ctx.now().toISOString();
      await putAction(ctx.deps.records.store,{action:'validate',run:run.run,inputs:['rec:'+stored.digest],startedAt:reservedAt,endedAt:reservedAt,acceptance:null,result:'unknown',codes:[],detail:{production_recovery_started:stored.digest,retry_attempt:failures+1,result:null,fix:'恢复尝试已持久占用；即使进程终止也计入三次上限，耗尽后管理员修复并开新修订'}});
      try{await recheckProduction(ctx,stored,{id:account.id,name:account.name,role:account.role},randomBytes(16).toString('hex'));}
      catch(error){
        ctx.log({traceId:null,run:run.run,what:'production validation interrupted',detail:String(error)});
        const at=ctx.now().toISOString();
        await putAction(ctx.deps.records.store,{action:'validate',run:run.run,inputs:['rec:'+stored.digest],startedAt:at,endedAt:at,acceptance:null,codes:['check_error'],result:'error',errorCode:'check_error',detail:{hub_error:true,production:true,production_interrupted:true,retry_attempt:failures+1,result:null,fix:'Hub 将自动重验，三次后向具名管理员发修复请求'}});
      }
    });
  }
  // A submission is read only when its validation was interrupted: the digests say which ones were validated, and the
  // submissions of a run that is handed in case by case are megabytes each.
  for(const digest of await submissionDigestsOf(ctx.deps.records.store,run.run)){
    const action=await actionOfSubmission(ctx.deps.records.store,digest);
    if(action&&action.body.detail.hub_error!==true)continue;
    const submission=await ctx.deps.records.store.get<unknown>(digest);
    if(submission===null)continue;
    const detail=action?.body.detail;
    const independent=run.requirements.some(r=>r.accepted_producer==='independent_judgment');
    const historicalSession=detail&&typeof detail.session==='string'?detail.session:null;
    const history=await actionsOf(ctx.deps.records.store,run.run);
    const failures=Math.max(history.filter(a=>a.body.detail.hub_error===true&&a.body.detail.submission===(isObject(submission.body)?receivedDigest(submission.body).digest:null)).length,history.filter(a=>a.body.detail.recovery_submission===submission.digest).length);
    if (isVerbatimObject(submission) || !isObject(submission.body) || (independent && historicalSession === null) || failures >= 3) {
      const admin = await activeAdmin(ctx, '中断重验缺少具名管理员');
      const missing = independent && historicalSession === null ? `提交记录 ${submission.digest} 当时没有记录会话 id` : `提交记录 ${submission.digest} 的核验仍未完成（自动恢复最多三次，包含进程终止前已预约的尝试）`;
      await putRequest(ctx, { run: run.run, kind: 'repair', audience: admin.id, due: nextDue(ctx), missing, source: submission.digest, code: 'check_error', next_action: independent && historicalSession === null ? '请原提交者带 Circle-Session-Id 原样 submit_result；不能补造历史会话' : '管理员修复核验故障后，请原提交者带原会话原样 submit_result' });
      continue;
    }
    const reservedAt=ctx.now().toISOString();
    await putAction(ctx.deps.records.store,{action:'validate',run:run.run,inputs:['rec:'+submission.digest],startedAt:reservedAt,endedAt:reservedAt,acceptance:null,result:'unknown',codes:[],detail:{recovery_submission:submission.digest,retry_attempt:failures+1,result:null,fix:'恢复尝试已持久占用；即使进程终止也计入三次上限，耗尽后管理员修复并原样重新提交或开新修订'}});
    await submitResult(ctx,{id:account.id,name:account.name,role:account.role},submission.body,{traceId:randomBytes(16).toString('hex'),sessionId:historicalSession});
  }
}

async function rootUpdateRequest(ctx:EngineContext,stored:StoredRecord<RunRecord>):Promise<void>{
  const run=stored.body;
  if(!run.runner||!run.product||!run.root||!run.requirements.some(r=>r.accepted_producer!=='fact'))return;
  const declared=run.target_basis.flatMap(claim=>claim.statement.data?.field==='build'&&typeof claim.statement.data.value==='string'?[claim.statement.data.value]:[]);
  const names=[...new Set(declared)];
  const build=run.build??(names.length===1?names[0]:undefined);
  if(!build){await putRequest(ctx,{run:run.run,answer_action:'rerun',kind:'clarification',audience:run.runner,due:new Date(ctx.now().getTime()+86400000).toISOString(),source:stored.digest,code:'awaiting_step',missing:'旧运行没有唯一可核验的冻结构建名；不能用版本线的新构建猜原目标',next_action:'运行者用 start_run 以本运行为 predecessor 并明确指定 build，重新冻结新修订；不回填旧运行的目标'});return;}
  const current=await ctx.deps.knowledge.rootOfBuild(run.product,build);
  if(!current||current.root===run.root)return;
  const successors=await import('./store.ts').then(m=>m.successorsOf(ctx.deps.records.store,run.run));
  if(successors.some(s=>s.body.runner===run.runner&&s.body.pack.split('@')[0]===run.pack.split('@')[0]))return;
  // W06 R[5] as amended by decision 257: a root that differs only in what the run does not depend on (W03 R[9], decision 254) asks nothing of
  // the runner. The run's own workflow says what it is bound to; the product pack published now is what a new root would be made by.
  const workflow=await ctx.deps.workflows.byDigest(run.pack_digest,run.pack_space).catch(()=>null);
  const productPack=await ctx.deps.packs.productById(run.product).then(handle=>handle?.digest??null,()=>null);
  if(workflow!==null&&productPack!==null&&await sameDependedKnowledge(ctx,run,workflow,{root:current.root,product_pack:productPack},null))return;
  await putRequest(ctx,{run:run.run,answer_action:'rerun',kind:'disposition',audience:run.runner,due:new Date(ctx.now().getTime()+86400000).toISOString(),missing:`锁定根 ${run.root} 与当前根 ${current.root} 不同，缺少新根上的复核`,source:stored.digest,code:'awaiting_step',next_action:'运行者用 start_run 以本运行为 predecessor、选当前构建开新修订重跑；原运行和原结果不改写'});
}
async function repairedPackRequests(ctx:EngineContext,listed:()=>Promise<RequestView[]>):Promise<void>{
  for(const request of await listed()){
    if(request.answered_by===null||!request.pack_digest||request.kind!=='repair')continue;
    const origin=request.run?await runById(ctx.deps.records.store,request.run):null;
    if(origin?.body.pack_space&&origin.body.pack_space!=='team')continue;
    const old=await ctx.deps.workflows.byDigest(request.pack_digest);
    const answer=await ctx.deps.records.store.get<{pack:string;version:string;digest:string}>(request.answered_by);
    if(!old||answer?.kind!=='pack_version'||answer.body.pack!==old.pack.id||answer.body.digest===request.pack_digest)continue;
    const owner=await ctx.deps.workflows.ownerOf?.(answer.body.digest);
    if(owner!==request.audience)continue;
    let cursor:string|null=null;
    do{
      const page:Page<StoredRecord<RunRecord>>=await listRunRecords(ctx.deps.records.store,{pack:old.pack.id},{limit:RUN_PAGE_SIZE,cursor});
      for(const run of page.items){if(run.body.pack_space&&run.body.pack_space!=='team'||run.body.pack_digest!==request.pack_digest||!run.body.runner||await abandonDecision(ctx,run.body.run))continue;
        await putRequest(ctx,{run:run.body.run,answer_action:'rerun',kind:'disposition',audience:run.body.runner,due:new Date(ctx.now().getTime()+86400000).toISOString(),source:answer.digest,code:'awaiting_step',missing:'请求 rec:'+request.record+' 已由版本 '+answer.body.pack+'@'+answer.body.version+' 作答；旧运行仍锁定原版本',next_action:'运行者用 start_run 以本运行为 predecessor、包 '+answer.body.pack+'@'+answer.body.version+' 开新修订重跑；发布作答不改变旧判决'});}
      cursor=page.next;
    }while(cursor!==null);
  }
}

async function acceptedSourceRequests(ctx:EngineContext,listed:()=>Promise<RequestView[]>):Promise<void>{
  for(const request of await listed()){
    if(request.answered_by!==null||!request.run||!request.sources?.length||request.kind!=='disposition')continue;
    const stored=await runById(ctx.deps.records.store,request.run);
    if(!stored)continue;
    const run=stored.body;
    const admin=await ctx.deps.records.principals?.get(request.audience);
    const runner=await ctx.deps.records.principals?.get(run.runner??run.configurer??'');
    if(!admin||admin.disabled||admin.role!=='admin'||!runner||runner.disabled)continue;
    let available=true;
    const proofInputs:string[]=[];
    for(const reference of request.sources){
      const ref=parseReference(reference);
      if(ref.scheme!=='src'){available=false;break;}
      const source=await ctx.deps.records.artifacts.source({id:admin.id,name:admin.name,role:admin.role},ref.sha256,{consumer:'function'});
      if(!source||source.readTier==='retain_only'||source.bytes===null){available=false;break;}
      proofInputs.push(reference,'rec:'+source.artifact.digest);
      if(source.acceptance?.kind==='direct')proofInputs.push('rec:'+source.acceptance.acceptance.authorization);
      else if(source.acceptance?.kind==='derived')for(const origin of source.acceptance.acceptance.sources)for(const acceptance of origin.acceptances)proofInputs.push('rec:'+acceptance.authorization);
    }
    if(!available)continue;
    const staleSource=(result:ValidationResult)=>[...result.cross_item,...Object.values(result.partitions).flat().flatMap(i=>i.requirements.flatMap(r=>r.claims))].some(claim=>{const rows=claim.statement.data?.unread_sources;return Array.isArray(rows)&&rows.some(row=>isObject(row)&&typeof row.reference==='string'&&request.sources!.includes(row.reference));});
    const inputs=[...new Set(proofInputs)],uniqueKey='runs.source-recovery:'+digestOf({request:request.record,source:request.source,inputs});
    if(await ctx.deps.records.store.getByKey('action',uniqueKey))continue;
    const prove=()=>putAction(ctx.deps.records.store,{action:'read',run:run.run,inputs,startedAt:ctx.now().toISOString(),endedAt:ctx.now().toISOString(),acceptance:null,codes:[],detail:{request:request.record,sources_available:true},uniqueKey});
    if(await abandonDecision(ctx,run.run)){const observed=await prove();await answerRequest(ctx,request.record,observed.digest);continue;}
    let refreshed:ValidationResult|null=null;
    const submission=await submissionByDigest(ctx.deps.records.store,run.run,request.source);
    if(!submission){
      if(request.source===stored.digest&&run.requirements.every(r=>r.accepted_producer==='fact'))refreshed=(await recheckProduction(ctx,stored,{id:runner.id,name:runner.name,role:runner.role},randomBytes(16).toString('hex')))?.result??null;
    }else if(isObject(submission.body)&&!isVerbatimObject(submission)){
      const action=await actionOfSubmission(ctx.deps.records.store,submission.digest);
      const session=typeof action?.body.detail.session==='string'?action.body.detail.session:null;
      if(session!==null||!run.requirements.some(r=>r.accepted_producer==='independent_judgment'))refreshed=(await submitResult(ctx,{id:runner.id,name:runner.name,role:runner.role},submission.body,{traceId:randomBytes(16).toString('hex'),sessionId:session},true)).result??null;
    }
    const observed=await prove();
    if(refreshed?.acceptance==='accepted'&&!staleSource(refreshed)){
      const result=await latestAccepted(ctx.deps.records.store,run.run);
      if(result)await answerRequest(ctx,request.record,observed.digest);
    }
  }
}

async function reconcileDispatch(ctx:EngineContext,stored:StoredRecord<RunRecord>,reservations:PassReservations,watch?:Watch):Promise<void>{
  if(!ctx.deps.dispatch)return;
  const run=stored.body;
  const admin=await activeAdmin(ctx,'派发检查缺少具名管理员');
  const by={id:admin.id,name:admin.name,role:admin.role};
  const reading=await reservations();
  let jobs=await ctx.deps.dispatch.jobs(by,run.run,reading);
  if(!jobs.length)return;
  const actions=await actionsOf(ctx.deps.records.store,run.run);
  for(const job of jobs){
    // The plan and verification runs both project this job. Only its verification run resumes it:
    // otherwise each run's observation appends journal entries that wake the other run again.
    if(job.verification_run!==run.run)continue;
    const prior=[...actions].reverse().find(a=>a.body.detail.reconciled_job===job.job);
    const uncertain=jobUncertain(job);
    const watching=watch?.watching,growing=watching?.get(job.job)!==undefined&&watching.get(job.job)!==job.status.events;
    if(growing)watch!.again.add(run.run);
    if(watching){if(uncertain)watching.set(job.job,job.status.events);else watching.delete(job.job);}
    if(!uncertain||growing||prior?.body.detail.events_after===job.status.events)continue;
    const at=ctx.now().toISOString();
    let events=job.status.events;
    try{events=(await ctx.deps.dispatch.reconcile(by,job.job)).events;watch?.unreached.delete(job.job);}
    catch(error){
      if(watch?.unreached.get(job.job)!==events)ctx.log({traceId:null,run:run.run,what:'dispatch reconciliation',detail:String(error)});
      watch?.unreached.set(job.job,events);
      // Its target was not reached, so nobody has taken over a job that is at work, and the next round tries again. One whose outcome is not known waits for an administrator anyway.
      if(job.status.outcome==='issued'&&!job.status.frozen){watch?.again.add(run.run);continue;}
    }
    await putAction(ctx.deps.records.store,{action:'read_back',run:run.run,inputs:[],startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:[],detail:{reconciled_job:job.job,events_before:job.status.events,events_after:events}});
  }
  jobs=await ctx.deps.dispatch.jobs(by,run.run,reading);
  for(const job of jobs){
    const requestSnapshot=dispatchState([job]);
    let observed=actions.find(a=>a.body.detail.dispatch_request_snapshot===requestSnapshot);
    if(!observed){
      const at=ctx.now().toISOString();
      // Journal intent records contain operational secrets. Their references stay behind an administrator-only artifact.
      const proof=await ctx.deps.records.artifacts.ingest({bytes:canonicalBytes({job:job.job,record:job.record??null,events:job.status.events}),mediaType:'application/json',origin:{generated:{generator:'runs.engine@1',inputs:[]}},author:{user:null},provenanceType:'projected',visibility:{readers:[],admins:true,packs:[],shareable:false}});
      observed=await putAction(ctx.deps.records.store,{action:'read',run:run.run,inputs:['src:'+proof.body.sha256],startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:[],detail:{dispatch_request_snapshot:requestSnapshot,job:job.job,outcome:job.status.outcome,frozen:job.status.frozen,...(job.status.disposition?{disposition:job.status.disposition}:{}),...(job.status.decided_by?{decided_by:job.status.decided_by}:{}),...(job.status.decided_at?{decided_at:job.status.decided_at}:{})}});
    }
    if(!jobEnded(job)&&(job.status.frozen||job.status.outcome==='unknown'||job.status.outcome==='read_back_mismatch'))await putRequest(ctx,{run:run.run,job:job.job,kind:'disposition',audience:admin.id,due:nextDue(ctx),source:observed.digest,code:'integrity_unproven',...(job.verification_run===run.run?{item:job.verification_item}:{}),missing:'作业 '+job.job+' 的原效果结局尚未证明；管理员记录保留检查所需事实',next_action:'管理员用 circle-hub job resume '+job.job+' 检查原请求和原作业；仍没有得出结论时重证基线，以本运行为 predecessor 重跑，原效果和冻结/解除记录不改写，不重新提交原请求'});
  }
  if(await abandonDecision(ctx,run.run)){await answerResolvedJobRequests(ctx,run.run,jobs);return;}
  const signature=dispatchState(jobs);
  if(actions.some(a=>a.body.detail.dispatch_snapshot===signature))return;
  await ctx.lock(`submit:${run.run}`,async()=>{
    // A result is written from the jobs of this moment: a job reserved since the pass's reading is seen by the next pass.
    if(reading&&dispatchState(await ctx.deps.dispatch!.jobs(by,run.run))!==signature)return;
    const latest=await latestAccepted(ctx.deps.records.store,run.run);
    if(!latest)return;
    const result=structuredClone(latest.body);
    result.trace=randomBytes(16).toString('hex');
    const at=ctx.now().toISOString();
    if(!await applyDispatchResults(ctx,run,result,jobs))return;
    await recordResultRequests(ctx,run,result);
    const saved=await saveResult(ctx.deps.records.store,result,at);
    await answerResolvedJobRequests(ctx,run.run,jobs,saved.digest);
    await putAction(ctx.deps.records.store,{action:'validate',run:run.run,inputs:[`rec:${latest.digest}`],startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:[],detail:{dispatch_snapshot:signature,result:saved.digest}});
  });
}

/**
 * The latest accepted result of the run when a visit has this kind of work to do on it, otherwise null. The result is found by
 * its digest (latestAcceptedDigest); it is read when nothing is known of it yet or the work is due (ResultFacts).
 */
async function latestWith(ctx:EngineContext,stored:StoredRecord<RunRecord>,facts:Map<string,ResultFacts>,work:keyof ResultFacts):Promise<StoredRecord<ValidationResult>|null>{
  const store=ctx.deps.records.store,head=await latestAcceptedDigest(store,stored.body.run);
  if(head===null)return null;
  const known=facts.get(head);
  if(known!==undefined&&!known[work])return null;
  const latest=await store.get<ValidationResult>(head);
  if(latest===null||latest.kind!=='validation_result')return null;
  return (known??noteResultFacts(facts,head,{requests:mayRestoreRequests(stored.body,latest.body),parent:needsParentRecovery(latest.body)}))[work]?latest:null;
}

async function legacyResultRequests(ctx:EngineContext,stored:StoredRecord<RunRecord>,facts:Map<string,ResultFacts>):Promise<void>{
  const latest=await latestWith(ctx,stored,facts,'requests');
  if(!latest)return;
  await restoreLegacyRequests(ctx,stored,latest);
  await restoreRecordedRequests(ctx,stored,latest);
}


function dispatchState(jobs:import('../../dispatch/api.ts').RunJob[]):string{
  return digestOf(jobs.map(j=>({job:j.job,verification_run:j.verification_run,plan_run:j.plan_run,verification_item:j.verification_item,items:j.items,sha256:j.sha256,outcome:j.status.outcome,frozen:j.status.frozen,ended:j.ended,result:j.status.result??null,disposition:j.status.disposition??null,decided_by:j.status.decided_by??null,decided_at:j.status.decided_at??null})));
}

/** Replay the same frozen work, with its recorded observer, after trusted transient parent exhaustion. */
async function recoverParent(ctx:EngineContext,stored:StoredRecord<RunRecord>,facts:Map<string,ResultFacts>):Promise<void>{
  const run=stored.body,store=ctx.deps.records.store,actions=await actionsOf(store,run.run);
  const observed=(action:(typeof actions)[number])=>action.body.component===ENGINE_COMPONENT&&action.body.action==='validate'&&action.body.detail.parent_observed_success===true&&!parentUnavailable(action.body.detail.retry_attempts);
  const recoveredAt=actions.findLastIndex(observed);
  const successors=(await import('./store.ts').then(m=>m.successorsOf(store,run.run))).filter(s=>(s.body.runner??s.body.configurer)===(run.runner??run.configurer)&&s.body.pack.split('@')[0]===run.pack.split('@')[0]);
  for(const question of await requestRecords(ctx,run.run)){
    if(question.answered_by!==null)continue;
    const source=actions.findIndex(a=>a.digest===question.source&&typeof a.body.detail.parent_recovery_exhausted==='string');
    let proof=recoveredAt>source&&source>=0?actions[recoveredAt]:null;
    if(source>=0&&!proof)for(const successor of successors){
      proof=(await actionsOf(store,successor.body.run)).findLast(a=>observed(a)&&Date.parse(a.created_at)>Date.parse(actions[source].created_at))??null;
      if(proof)break;
    }
    if(proof&&typeof proof.body.detail.result==='string')await answerRequest(ctx,question.record,proof.body.detail.result);
  }
  const latest=await latestWith(ctx,stored,facts,'parent');if(!latest)return;
  const superseded=successors.length>0;
  const validator=[...actions].reverse().find(a=>a.body.component===ENGINE_COMPONENT&&a.body.action==='validate'&&a.body.detail.submission===latest.body.submission&&Array.isArray(a.body.detail.retry_attempts));
  if(!validator||!parentUnavailable(validator.body.detail.retry_attempts))return;
  const account=await ctx.deps.records.principals?.get(run.runner??run.configurer??'');if(!account||account.disabled||!canSeeRun(account,run))return;
  const source=latest.body.submission,attempts=Math.max(actions.slice(recoveredAt+1).filter(a=>a.body.detail.parent_recheck===source).length,actions.slice(recoveredAt+1).filter(a=>a.body.detail.parent_recheck_started===source).length);
  const by={id:account.id,name:account.name,role:account.role};
  if(attempts<3&&!superseded){
    const reservedAt=ctx.now().toISOString();
    await putAction(store,{action:'validate',run:run.run,inputs:['rec:'+latest.digest],startedAt:reservedAt,endedAt:reservedAt,acceptance:null,result:'unknown',codes:[],detail:{parent_recheck_started:source,retry_attempt:attempts+1,result:null}});
    if(validator.body.detail.production===true)await ctx.lock('submit:'+run.run,()=>recheckProduction(ctx,stored,by,randomBytes(16).toString('hex')));
    else{
      const original=await submissionByDigest(store,run.run,source);if(!original||!isObject(original.body)||isVerbatimObject(original))return;
      const session=typeof validator.body.detail.session==='string'?validator.body.detail.session:null;
      if(session===null&&run.requirements.some(r=>r.accepted_producer==='independent_judgment'))return;
      await submitResult(ctx,by,original.body,{traceId:randomBytes(16).toString('hex'),sessionId:session},true);
    }
    const result=await latestAccepted(store,run.run),at=ctx.now().toISOString();
    await putAction(store,{action:'validate',run:run.run,inputs:['rec:'+latest.digest],startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:[],detail:{parent_recheck:source,attempt:attempts+1,result:result?.digest??null,repair:[]}});
    if(attempts+1<3||!result||!needsParentRecovery(result.body))return;
    const fresh=(await actionsOf(store,run.run)).findLast(a=>a.body.detail.submission===source&&Array.isArray(a.body.detail.retry_attempts));if(!fresh||!parentUnavailable(fresh.body.detail.retry_attempts))return;
  }
  await ctx.lock('submit:'+run.run,async()=>{
    const result=await latestAccepted(store,run.run);if(!result||!needsParentRecovery(result.body))return;
    const admin = await activeAdmin(ctx, '父级核验恢复缺少具名管理员');
    const input = { run: run.run, source_result: result.digest, source_submission: source, automatic_rechecks: superseded ? attempts : 3, ...(superseded ? { successors: successors.map((s) => s.body.run) } : {}), observed_at: ctx.now().toISOString() };
    const action = await putAction(store, { action: 'validate', run: run.run, inputs: ['rec:' + result.digest], startedAt: ctx.now().toISOString(), endedAt: ctx.now().toISOString(), acceptance: null, codes: ['check_error'], detail: { input, parent_recovery_exhausted: source } });
    const question = await putRequest(ctx, { run: run.run, kind: 'repair', audience: admin.id, due: nextDue(ctx), source: action.digest, code: 'check_error', missing: superseded ? '父级核验失败后已有同包后继，旧运行不能再自动重新提交，缺少可用的宿主沙箱执行观察' : '父级核验能力在三次自动重评后仍未恢复，缺少可用的宿主沙箱执行观察', next_action: superseded ? '管理员检查并修复宿主沙箱及进程资源，请原运行者在同包后继运行带原会话提交；新的可信父级执行成功观察才关闭本请求，旧技术结果不改写' : '管理员检查宿主沙箱及进程资源并修复；恢复后请原运行者带原会话用 submit_result 原样重新提交，实际父级执行成功后关闭本请求；不修改旧结果、不声称包作者已发布修复版本' });
    const projected=structuredClone(result.body);projected.submission=digestOf(input);projected.system_input='rec:'+action.digest;projected.trace=randomBytes(16).toString('hex');
    const exit={action:'request' as const,request_kind:'repair' as const,audience:{user:admin.id},due:question.body.due};
    for(const item of Object.values(projected.partitions).flat())for(const requirement of item.requirements)for(const layer of requirement.layers){if(layer.exit?.action==='reevaluate')layer.exit=structuredClone(exit);for(const gap of layer.gaps??[])if(gap.exit.action==='reevaluate')gap.exit=structuredClone(exit);}
    for(const error of projected.errors)if(error.code==='check_error')error.fix=question.body.missing+'；请求 rec:'+question.digest+'：'+question.body.next_action;
    projected.errors.push({code:'check_error',message:question.body.missing,path:'',fix:'请求 rec:'+question.digest+'：'+question.body.next_action});
    await saveResult(store,projected,ctx.now().toISOString());
  });
}

/**
 * Keep original deadlines immutable; each expired unanswered request advances to a named administrator. An escalation that
 * already names an active administrator stays listed as overdue under its own deadline: escalating it again would name the
 * same next action and audience. It advances only when its administrator was disabled or lost the role (decision 101).
 */
async function escalateOverdueRequests(ctx:EngineContext,listed:()=>Promise<RequestView[]>):Promise<void>{
  const requests=await listed(),byId=new Map(requests.map(request=>[request.record,request]));
  // The escalations that exist already: writing one again only finds it (requests are deduplicated by this key).
  const existing=new Set(requests.map(requestKeyOf));
  const answerOf=(request:(typeof requests)[number],seen=new Set<string>()):string|null=>{
    if(request.answered_by)return request.answered_by;
    if(seen.has(request.record))return null;
    seen.add(request.record);
    const parent=byId.get(request.source);
    return parent?answerOf(parent,seen):null;
  };
  for(const request of requests){
    if(request.answered_by!==null)continue;
    const answer=answerOf(request);
    if(answer){await answerRequest(ctx,request.record,answer);continue;}
    if(Date.parse(request.due)>ctx.now().getTime())continue;
    const admins=((await ctx.deps.records.principals?.list?.())??[]).filter(p=>p.role==='admin'&&!p.disabled);
    if(byId.has(request.source)&&admins.some(p=>p.id===request.audience))continue;
    const admin=admins[0];
    if(!admin)throw new Error('到期请求升级缺少具名管理员');
    const escalation:RequestBody={...(request.run?{run:request.run}:{}),...(request.pack_digest?{pack_digest:request.pack_digest}:{}),kind:'clarification',audience:admin.id,due:new Date(ctx.now().getTime()+86400000).toISOString(),source:request.record,code:'awaiting_step',missing:'请求 rec:'+request.record+' 到期仍未作答，缺少该请求所列事实或处置',next_action:'管理员检查原请求 rec:'+request.record+' 的缺失事实、原受众和下一步，按其真实作答入口推进；只有原请求的实际回答才能关闭升级请求，不修改原期限或原记录'};
    const key=requestKey(RequestBodySchema.parse(escalation));
    if(existing.has(key))continue;
    await putRequest(ctx,escalation);
    existing.add(key);
  }
}
