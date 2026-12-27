import { requestRecords } from './requests.ts';
import { PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import { z } from 'zod';
import { EpistemicSchema, QualifierMarkSchema, ReasonSchema, VERDICT, VerdictSchema, labelOf, type QualifierMark, type Reason, type Verdict } from '../../../contracts/generated/vocabulary.ts';
import { ExecutionCheck } from '../../../contracts/src/execution-context.ts';
import { Claim } from '../../../contracts/src/claim.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { ieee1044ForAttribution, type LayerResult, type ValidationResult } from '../../../contracts/src/validation.ts';
import { currentProjection, type Principal } from '../../records/api.ts';
import { earlyStopSentence, statusDiagnostics, type RunJob, type RunReservations } from '../../dispatch/api.ts';
import { parseReference } from '../../refs/api.ts';
import type { EngineContext } from './deps.ts';
import type { ExportedJob } from '../../ports.ts';
import { partitionItems, type PartitionInput } from './partitions.ts';
import { attributionByReason, bindRecovery, expectationFor, meets, requirementStatus, summarizeLayerVerdicts, summarizePartitionsVerdicts } from './terminals.ts';
import { aggregate, INTERMITTENT_MARK, repetitionSummary, type RoundOutcome } from './repetition.ts';

const Row=z.object({reported_verdict:VerdictSchema.nullable().optional(),execution_contexts:ExecutionCheck.optional(),item:z.string(),verdict:VerdictSchema,qualifier:z.object({epistemic:EpistemicSchema.extract(['model_judgment','verified']),marks:z.array(QualifierMarkSchema)}),accepted_as_fact:z.literal(false),missing_facts:z.array(z.string()).optional(),code:z.string().optional(),judgment_premises:z.array(Claim).optional(),report_check:z.object({condition:z.string(),pointer:z.string(),declared_pointer:z.string(),resolved:z.boolean(),present:z.boolean(),actual_sha256:z.string(),result_definition_sha256:z.string(),mapped_verdict:VerdictSchema.optional(),missing_fact:z.string().optional(),next_action:z.string().optional()}).optional(),missing_fact:z.string().optional(),next_action:z.string().optional(),evidence:z.object({log:z.string().optional(),sessions:z.record(z.string(),z.string()).optional()}).optional()});
const RoundNote=z.object({round:z.number().int(),verdict:VerdictSchema,code:z.string().optional(),meets:z.boolean().nullable().optional(),reason:ReasonSchema.optional(),early_stop:z.boolean().optional(),pending:z.boolean().optional(),lost:z.boolean().optional()});
export const Projection=z.object({job:z.string(),sha256:z.string(),rows:z.array(Row),rounds:z.array(RoundNote).optional()});
export function appliesTo(job:RunJob,run:string,item:string):boolean{return job.verification_run===run?job.verification_item===item:job.plan_run===run&&job.items.includes(item);}
type Admin={id:string;name:string;role:'admin'};
async function activeAdmin(ctx:EngineContext):Promise<Admin|null>{const admin=(await ctx.deps.records.principals?.list?.())?.find(p=>p.role==='admin'&&!p.disabled);return admin?{id:admin.id,name:admin.name,role:'admin'}:null;}
async function readProjection(ctx:EngineContext,reader:Principal,job:RunJob):Promise<z.infer<typeof Projection>|null>{
  if(!job.status.result)return null;
  const ref=parseReference(job.status.result);
  if(ref.scheme!=='src')return null;
  const source=await ctx.deps.records.artifacts.source(reader,ref.sha256,{consumer:'function'});
  if(!(source?.bytes&&'generated'in source.artifact.body.origin&&source.artifact.body.origin.generated.generator==='dispatch@1'&&source.artifact.body.author.user===null&&source.artifact.body.provenance_type==='projected'))return null;
  let json:unknown;try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(source.bytes));}catch{json=null;}
  if(json!==null)json=currentProjection(json,ref.sha256);
  const parsed=Projection.safeParse(json);
  return parsed.success&&parsed.data.job===job.job&&parsed.data.sha256===job.sha256&&parsed.data.rows.length===job.items.length&&new Set(parsed.data.rows.map(r=>r.item)).size===job.items.length&&parsed.data.rows.every(r=>job.items.includes(r.item))?parsed.data:null;
}
// currentProjection restores the original judgments before validation. A job listing retains the result reference and
// qualification marks, without copying the job's entire judgment list into every row.
export function exportedJobRow(row:z.infer<typeof Row>):NonNullable<ExportedJob['rows']>[number]{const {judgment_premises:_repeated,...own}=row;return structuredClone(own);}
export async function exportedJobs(ctx:EngineContext,run:string,reader:Principal):Promise<ExportedJob[]>{return (await exportedJobsWithEnd(ctx,run,reader)).map(row=>row.exported);}
export async function exportedJobsWithEnd(ctx:EngineContext,run:string,reader:Principal,reservations?:RunReservations):Promise<Array<{exported:ExportedJob;ended_at:string|null}>>{
  if(!ctx.deps.dispatch)return [];
  const journalReader=reader.role==='admin'?reader:await activeAdmin(ctx);
  if(!journalReader)return [];
  const out:Array<{exported:ExportedJob;ended_at:string|null}>=[];
  for(const job of await ctx.deps.dispatch.jobs(journalReader,run,reservations)){
    const report=await readProjection(ctx,reader,job);
    const notRun=job.status.outcome==='not_dispatched'||job.status.outcome==='target_rejected'||job.status.outcome==='proven_not_executed';
    const hasMemberFacts=Boolean(job.status.member_missing_facts?.length);
    const why=(notRun||hasMemberFacts)?statusDiagnostics(job,reader.role==='admin').missing_facts:[];
    out.push({ended_at:job.ended_at??null,exported:{job:job.job,verification_run:job.verification_run,plan_run:job.plan_run,items:[...job.items],sha256:job.sha256,ended:job.ended,outcome:job.status.outcome,frozen:job.status.frozen,...(job.status.rejection_stage!==undefined?{rejection_stage:job.status.rejection_stage}:{}),result:job.status.result??null,device_return:job.status.device_return??null,rows:report?report.rows.map(exportedJobRow):null,...(why.length?{missing_facts:why,next_action:why.map(f=>f.next_action).join('；')}:{}),...((notRun||hasMemberFacts)&&job.status.member_missing_facts?.length?{member_missing_facts:job.status.member_missing_facts.map(f=>({...f}))}:{})}});
  }
  return out;
}
export async function applyDispatchResults(ctx:EngineContext,run:RunRecord,result:ValidationResult,jobs?:RunJob[]):Promise<boolean>{
  if(!ctx.deps.dispatch&&!jobs)return false;
  const admin=await activeAdmin(ctx);
  if(!admin)throw new Error('派发观察缺少具名管理员');
  jobs??=await ctx.deps.dispatch!.jobs(admin,run.run);
  if(!jobs.length)return false;
  const workflow=await ctx.deps.workflows.byDigest(run.pack_digest,run.pack_space);
  if(!workflow)throw new Error('派发观察缺少锁定的要求模板');
  const questions=await requestRecords(ctx,run.run);
  const reports=new Map<string,z.infer<typeof Projection>|null>();
  for(const job of jobs)reports.set(job.job,await readProjection(ctx,admin,job));
  const required=new Set(workflow.requirements.filter(r=>r.required).map(r=>r.key));
  const inputs:PartitionInput[]=[];
  for(const [partition,items] of Object.entries(result.partitions))for(const item of items){
    const relevant=jobs.filter(job=>appliesTo(job,run.run,item.item));
    const disposed=(job:RunJob)=>Boolean(job.status.decided_by&&job.status.decided_at&&(job.status.disposition==='mark_failed'||job.status.disposition==='abandon'));
    const frozen=relevant.some(job=>!disposed(job)&&(job.status.frozen||job.status.outcome==='unknown'||job.status.outcome==='read_back_mismatch'));
    const rejectDisposed=relevant.some(job=>disposed(job)&&job.status.disposition==='mark_failed');
    const abandonDisposed=relevant.some(job=>disposed(job)&&job.status.disposition==='abandon');
    for(const requirement of item.requirements){
      const template=workflow.requirements.find(t=>t.key===requirement.requirement);
      if(!template?.layers.includes('dynamic')||template.observation!=='dispatch@1'||!relevant.length)continue;
      const rows=relevant.flatMap(job=>(reports.get(job.job)?.rows??[]).filter(r=>job.verification_run===run.run||r.item===item.item));
      const allKnown=rows.length>0&&relevant.every(j=>reports.get(j.job)!==null)&&!frozen;
      const notExecuted=relevant.every(j=>j.status.outcome==='not_dispatched'||j.status.outcome==='proven_not_executed'||j.status.outcome==='target_rejected')&&!frozen;
      const verdict:Verdict=notExecuted?'none':allKnown&&rows.every(r=>r.verdict==='pass')?'pass':allKnown&&rows.some(r=>r.verdict==='fail')?'fail':allKnown&&rows.some(r=>r.verdict==='error')?'error':'inconc';
      const due=new Date(ctx.now().getTime()+86400000).toISOString();
      let dynamic:LayerResult;
      if(verdict==='pass'||verdict==='fail')dynamic={layer:'dynamic',verdict,...(rows.some(r=>!r.accepted_as_fact)?{confirmed:false}:{}),...(verdict==='fail'&&rows.find(r=>r.code)?.code?{code:rows.find(r=>r.code)!.code}:{}),...(verdict==='fail'?ieee1044ForAttribution('unattributed'):{})};
      else {
        const reason:Reason=notExecuted?'awaiting_step':'integrity_unproven';
        dynamic=bindRecovery({layer:'dynamic',verdict,reason,...(verdict==='none'?{}:ieee1044ForAttribution(attributionByReason(reason)))},{runner:run.runner??run.configurer!,owner:admin.id,administrator:admin.id,due,location:`作业 ${relevant.map(j=>j.job).join('、')} / ${item.item}`},[{verdict:verdict==='none'?'inconc':verdict,reason,missing:notExecuted?'原派发已证明未执行，缺少新一次执行后的目标观察':relevant.map(j=>'作业 '+j.job+'：'+(reports.get(j.job)===null?'缺少与原作业及产物摘要绑定的完整观察':'缺少完整的逐条目动态结论')).concat(rows.flatMap(r=>r.missing_fact?[r.missing_fact]:r.missing_facts??[])).join('；'),statement:'派发观察尚未证明完整性',grounds:[],tier:'advisory'}]);
      }
      if(rejectDisposed||abandonDisposed){
        const final=relevant.find(job=>disposed(job));
        const recorded=final?.management_exit;
        const question=final?questions.find(q=>q.job===final.job):undefined;
        if(recorded)dynamic.exit=recorded;
        else if(question)dynamic.exit={action:'request',request_kind:question.kind,audience:{user:question.audience},due:question.due};
        else if(dynamic.verdict==='inconc'||dynamic.verdict==='error'){dynamic.verdict='error';dynamic.reason='check_error';Object.assign(dynamic,ieee1044ForAttribution(attributionByReason('check_error')));dynamic.missing='已记录具名处置，但缺少可验证的原管理出口；从现成审计重读，原件确未写的只记录缺失事件，不回填受众或期限';}
      }
      requirement.layers=requirement.layers.map(layer=>layer.layer==='dynamic'?dynamic:layer);
      requirement.claims=requirement.claims.filter(c=>c.warrant.id!=='dispatch@1');
      for(const job of relevant)for(const row of reports.get(job.job)?.rows??[]){
        if(job.verification_run!==run.run&&row.item!==item.item)continue;
        const resolvedVerdict=row.verdict==='pass'||row.verdict==='fail';
        const claimEpistemic=resolvedVerdict?row.qualifier.epistemic:'verified';
        requirement.claims.push(Claim.parse({item:item.item,requirement:requirement.requirement,statement:{verdict:row.verdict,text:`作业 ${job.job} 的条目 ${row.item} 动态观察：${labelOf('verdict',row.verdict)}`,data:{job:job.job,item:row.item,verdict:row.verdict,accepted_as_fact:row.accepted_as_fact,missing_facts:row.missing_facts??[],...(row.judgment_premises?.length?{judgment_premises:row.judgment_premises}:{}),...(row.report_check?{report_check:row.report_check}:{}),...(row.missing_fact?{missing_fact:row.missing_fact,next_action:row.next_action}:{})}},qualifier:{epistemic:claimEpistemic,provenance:'projected',marks:row.qualifier.marks},grounds:[job.status.result!],warrant:{producer:'function',id:'dispatch@1'},validity:{status:'valid',bound:[run.pack_digest,job.sha256],premises:[]}}));
      }
      const expectation=expectationFor(template,run.items.find(i=>i.id===item.item)?.fields??{});
      const staticFails=requirement.claims.filter(c=>c.statement.verdict==='fail');
      // V07 R[0]-R[3]: every job of this item is one round, in journal order, and the policy frozen with the run
      // aggregates them. A round without a judgment keeps the weakest verdict and stays in the denominator. The count
      // comes from the frozen summary, so a run stored before the field existed aggregates its one round as 1/1.
      const frozenPolicy=run.requirements.find(row=>row.key===requirement.requirement)?.repetition;
      const policy=frozenPolicy??repetitionSummary({layers:template.layers,declared:template.repetition});
      const roundRefutation=staticFails.length>0&&staticFails.every(c=>c.statement.code!==undefined&&expectation.codes.includes(c.statement.code));
      const noted=relevant.flatMap(job=>(reports.get(job.job)?.rounds??[]).map(note=>({job:job.job,note})));
      const byRound=new Map<number,typeof noted[number]>();
      for(const entry of noted)byRound.set(entry.note.round,entry);
      const rounds:RoundOutcome[]=byRound.size>0?[...byRound.values()].map(({note})=>{
        const settled=note.verdict==='pass'||note.verdict==='fail';
        return {round:note.round,verdict:note.verdict,...(note.code?{code:note.code}:{}),...(settled?{meets:note.meets===true}:{})};
      }):relevant.map((job,at)=>{
        const row=(reports.get(job.job)?.rows??[]).find(r=>r.item===item.item);
        const rowVerdict:Verdict=row?.verdict??(job.status.outcome==='not_dispatched'||job.status.outcome==='proven_not_executed'||job.status.outcome==='target_rejected'?'none':'inconc');
        const settled=rowVerdict==='pass'||rowVerdict==='fail';
        const roundLayer={layer:'dynamic' as const,verdict:rowVerdict,...(row?.code?{code:row.code}:{})};
        return {round:at+1,verdict:rowVerdict,...(row?.code?{code:row.code}:{}),...(settled?{meets:meets(roundLayer,expectation,roundRefutation,template.accepted_producer)}:{})};
      });
      const rolled=aggregate(rounds,{count:policy.count,aggregation:policy.aggregation,...(policy.k===undefined?{}:{k:policy.k})});
      const early=noted.filter(entry=>entry.note.early_stop===true).length;
      const passedRound=noted.find(entry=>entry.note.meets===true)?.note.round;
      requirement.layers=requirement.layers.map(layer=>{
        if(layer.layer!=='dynamic')return layer;
        const openReason=noted.find(entry=>entry.note.verdict===rolled.verdict&&(entry.note.reason==='budget_exhausted'||entry.note.reason==='integrity_unproven'))?.note.reason;
        const unsettled=rolled.verdict==='none'||rolled.verdict==='inconc'||rolled.verdict==='error';
        const reason:Reason=openReason==='budget_exhausted'||openReason==='integrity_unproven'?openReason:layer.reason??'integrity_unproven';
        const base=unsettled&&layer.reason===undefined?bindRecovery({layer:'dynamic',verdict:rolled.verdict,reason,...(rolled.verdict==='none'?{}:ieee1044ForAttribution(attributionByReason(reason)))},{runner:run.runner??run.configurer!,owner:admin.id,administrator:admin.id,due,location:`作业 ${relevant.map(j=>j.job).join('、')} / ${item.item}`},[{verdict:rolled.verdict==='none'?'inconc':rolled.verdict,reason,missing:rolled.missing??'缺轮次判定',statement:'派发观察尚未证明完整性',grounds:[],tier:'advisory'}]):layer;
        const enriched={...base,verdict:rolled.verdict,...(rolled.verdict==='pass'||rolled.code===undefined?{}:{code:rolled.code}),...(unsettled?{reason}:{}),rounds:rolled.distribution.rounds,distribution:{count:rolled.distribution.count,by_verdict:rolled.distribution.byVerdict,...(early>0?{early_stop:early}:{})},...(rolled.marks.includes(INTERMITTENT_MARK)?{intermittent:true}:{}),observation:early>0&&passedRound!==undefined?earlyStopSentence(passedRound,early):rolled.text};
        if(rolled.outcome==='meets'||enriched.verdict==='pass'||enriched.verdict==='none'){
          delete enriched.attribution;delete enriched.anomaly_code;delete enriched.ieee1044_detail;
          if(enriched.verdict==='pass'){delete enriched.reason;delete enriched.missing;delete enriched.exit;delete enriched.code;}
        }else if(rolled.outcome==='misses'){
          Object.assign(enriched,ieee1044ForAttribution('unattributed'));
        }else if(enriched.verdict==='inconc'||enriched.verdict==='error'){
          Object.assign(enriched,ieee1044ForAttribution(attributionByReason(reason)));
        }
        if(rolled.missing!==undefined&&enriched.missing===undefined&&enriched.verdict!=='pass')enriched.missing=rolled.missing;
        return enriched as LayerResult;
      }) as typeof requirement.layers;
      if(byRound.size>0){
        const parts=VERDICT.flatMap(name=>{const found=rolled.distribution.byVerdict[name];return found>0?[`${found} 次${labelOf('verdict',name)}`]:[];});
        const grounds=relevant.flatMap(job=>job.status.result?[job.status.result]:[]);
        const marks:QualifierMark[]=[];
        marks.push('target_reported','report_for_dispatch','local_ops_not_excluded',...(rows.some(row=>row.qualifier.marks.includes('conditional_on_judgment'))?['conditional_on_judgment' as const]:[]));
        requirement.claims.push(Claim.parse({item:item.item,requirement:requirement.requirement,statement:{text:`目标报告：${rolled.distribution.count} 次里 ${parts.join('、')}${rolled.marks.includes(INTERMITTENT_MARK)?'（间歇）':''}`,verdict:'inconc',data:{distribution:rolled.distribution.byVerdict,count:rolled.distribution.count}},qualifier:{epistemic:'verified',provenance:'projected',marks},grounds,warrant:{producer:'function',id:'dispatch@1'},validity:{status:'valid',bound:[run.pack_digest],premises:[]}}));
      }
      if(rolled.outcome==='misses'&&byRound.size>0)await writeHypothesis(ctx,run,item.item,requirement.requirement);
      const status=requirementStatus({producer:template.accepted_producer,layers:requirement.layers,hasProducer:!((verdict==='pass'||verdict==='fail')&&template.accepted_producer==='fact'&&rows.some(r=>!r.accepted_as_fact)),expectation,expectedRefutation:staticFails.length>0&&staticFails.every(c=>c.statement.code!==undefined&&expectation.codes.includes(c.statement.code)),independence:requirement.unsatisfied_reason==='independence_unknown'?'unknown':null,acceptsDeclared:template.accepts_declared_independence===true});
      delete requirement.unsatisfied_reason;Object.assign(requirement,status);
      if(abandonDisposed){requirement.status='unsatisfied';requirement.unsatisfied_reason='abandoned';}
      requirement.verdict_summary=summarizeLayerVerdicts(requirement.layers);
    }
    inputs.push({item:item.item,label:item.label,location:item.location,requirements:item.requirements,required,notCovered:partition==='pending'&&'reason'in item&&item.reason==='not_covered',rejection:partition==='rejected'&&'code'in item?item.code:null,hooks:{...(frozen?{quarantine:'integrity_unproven' satisfies Reason}:{}),...(rejectDisposed?{dispositionReject:'EFFECT_UNKNOWN_DISPOSED' satisfies keyof typeof PROTOCOL_CODES}:{}),...(abandonDisposed?{abandon:true}:{})},...(item.skip_reason?{skipReason:item.skip_reason}:{}),...(item.carried_over?{carriedOver:item.carried_over}:{})});
  }
  result.partitions=partitionItems(inputs,run.items.map(i=>i.id));
  result.verdict_summary=summarizePartitionsVerdicts(result.partitions);
  return true;
}

/** V04 R[1] / V08: the three causes of a miss stay a hypothesis set and never become the attribution. */
async function writeHypothesis(ctx:EngineContext,run:RunRecord,item:string,requirement:string):Promise<void>{
  const marker=`${run.run}:${item}:${requirement}`;
  const prior=await ctx.deps.records.store.find({kind:'claim',key:'runs.hypothesis.item',value:marker,limit:1});
  if(prior.items.length)return;
  await ctx.deps.records.store.put({kind:'claim',schema:'hypothesis-set@1',provenance:'projected',created_at:ctx.now().toISOString(),body:{run:run.run,item,requirement,question:'汇总不合期望',hypotheses:[{statement:'被测对象缺陷',status:'open'},{statement:'环境',status:'open'},{statement:'执行上下文',status:'open'}],residual:{statement:'其他',status:'open'}},index:[{key:'runs.hypothesis.item',value:marker}]});
}
