import {effectiveSubmission,submissionOrigin} from './independence.ts';
// Reuse the evaluator's exact same subject construction; stop before classification and persistence.
import {Submission} from '../../../contracts/src/submission.ts';
import type {EffectCheckReplay} from '../../ports.ts';
import {scopedRecordStore,withoutRequestReads,withReadScope} from '../../records/api.ts';
import {createEngineContext,evaluationDocuments,type EngineContext,type RunsEngineDeps} from './deps.ts';
import {actionOfResult,runById,submissionByDigest,resultFor} from './store.ts';
import {buildScope,createResolver,resolveSubmission} from './exact.ts';
import {evaluate,productionEvaluationInput} from './evaluate.ts';
import {authorOriginOf} from './lineage.ts';
import {isProduction} from './start.ts';
import {lateFromLocks} from './late-inputs.ts';
export const recheckEffectChecks = (deps:RunsEngineDeps,input:Parameters<EffectCheckReplay>[0]):ReturnType<EffectCheckReplay> =>
 withoutRequestReads(()=>replayChecks(deps,input));

async function replayChecks(deps:RunsEngineDeps,input:Parameters<EffectCheckReplay>[0]):ReturnType<EffectCheckReplay> {
 // The recheck evaluates the whole submission again, as the call that handed it in did: its documents get the time of an
 // evaluation, not that of one read. With the time of one read a recheck that outlasted it lost its sources, and no job was
 // dispatched for a submission the Hub had accepted.
 const base=createEngineContext(deps);base.documents.dispose?.();
 const ctx:EngineContext={...base,documents:evaluationDocuments()};
 try{return await recheck(ctx,deps,input);}finally{ctx.documents.dispose?.();}
}
async function recheck(ctx:EngineContext,deps:RunsEngineDeps,input:Parameters<EffectCheckReplay>[0]):ReturnType<EffectCheckReplay> {
 const store=deps.records.store;
 const saved=await runById(store,input.run);if(!saved)throw new Error('冻结运行不可回读；请管理员恢复运行记录后重核');
 if(ctx.parsers.forRun)ctx.parsers=await ctx.parsers.forRun(saved.body.run);
 const run=saved.body,workflow=await deps.workflows.byDigest(run.pack_digest,run.pack_space);
 if(!workflow || workflow.pack.digest!==run.pack_digest || `${workflow.pack.id}@${workflow.pack.version}`!==run.pack)throw new Error('缺少冻结版本的任务包；请恢复原包后重核');
 // Both paths require an active reader; only submitted replay needs the reader value for source resolution.
 const requireReplayReader=async()=>{
   const user=await deps.records.principals?.get(run.runner??run.configurer??'');
   if(!user||user.disabled)throw new Error('缺少评估读取者的有效身份；请恢复授权后重核');
   return user;
 };
 const ids=new Set(input.checks);
 if(!ids.size || [...ids].some(id=>!workflow.checks.some(check=>check.id===id)))throw new Error('点名检查不在冻结的包里；请修正效果表后开始新修订');
 const result=input.result!==undefined?await store.get<import('../../../contracts/src/validation.ts').ValidationResult>(input.result):await resultFor(store,run.run,input.submission),record=await submissionByDigest(store,run.run,input.submission);
 if(!result||result.kind!=='validation_result'||result.body.run!==run.run||result.body.submission!==input.submission||result.body.acceptance!=='accepted')throw new Error('缺少已受理核验结果的原记录；请恢复记录后重核');
 // A production result is bound to the immutable run record, not to a model submission.
 if(input.submission===saved.digest&&isProduction(workflow)) {
   await requireReplayReader();
   const replay=await evaluate(ctx,{...productionEvaluationInput(run,workflow,saved.digest,result.body.trace),replayChecks:ids});
   return replay.outcomes;
 }
 const user=await requireReplayReader();
 if(!record)throw new Error('缺少已受理提交的原记录；请恢复记录后重核');
 const raw=Submission.parse(record.body);
 if(raw.run!==run.run)throw new Error('提交归属不符；请核对原运行和提交后重核');
 const action=await actionOfResult(store,record.digest,result.digest),session=typeof action?.body.detail?.session==='string'?action.body.detail.session:null;
 const submission=effectiveSubmission(raw,run,session);
 if(!submission)throw new Error('缺少本次提交的模型身份；请恢复原验证动作或显式声明后重核');
 const late=lateFromLocks(result.body.locks.late);
 if(run.late_inputs?.length&&!late)throw new Error('已受理结果没有记录开运行后再绑定的输入用到的结果；请恢复原结果记录后重核');
 // Only prepare frozen inputs here. Evaluation may record narrow reads and start background source projections.
 const {exact,author}=await withReadScope(async()=>{
   const current={...ctx,deps:{...deps,records:{...deps.records,store:scopedRecordStore(store)}}};
   const scope=await buildScope(current,run,workflow,user,'function',[],late?.inputs),resolver=createResolver(current,scope,'function');
   const exact=await resolveSubmission(scope,resolver,workflow,run.items,submission);
   if(exact.errors.length)throw new Error('冻结提交的精确来源当前不能解析；请修复来源、受理或权限后重核');
   return {exact,author:await authorOriginOf(current,run)};
 });
 const replay=await evaluate(ctx,{run,workflow,submission,submissionDigest:input.submission,exact,carried:new Map(),roundsUsed:new Map(),origin:submissionOrigin(submission,[run.session??null],run,session),author,traceId:result.body.trace,replayChecks:ids,...(late?{late}:{})});
 return replay.outcomes;
}
