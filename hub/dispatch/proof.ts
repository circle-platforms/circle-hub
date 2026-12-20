import { ExecutionRuntime } from '../../contracts/src/execution-context.ts';
import { requiredContexts, type RequiredContexts } from './execution-context.ts';
import {ReleaseTrace,ReleaseDiagnosticError,releaseField,releaseDifferences,type ReleaseCheck} from './release-diagnostics.ts';
import { documentsByRevision, parseDocId, parseReference } from '../refs/api.ts';
import type { Principal, RecordsKit } from '../records/api.ts';
import type { RunDetail, RunsService, WorkflowStore } from '../ports.ts';
import type { Claim } from '../../contracts/src/claim.ts';
import type { SourceBinding } from '../../contracts/src/run.ts';
import { canonicalize, isSha256 } from '../records/api.ts';
import { at, type ExecutorDefinition } from './definition.ts';
import { versionsApart } from './warrant-version.ts';
export type VerificationPort = Pick<RunsService, 'getRun'> & Partial<Pick<RunsService, 'exportRun' | 'exportSuccessors'>>;
export interface VerifiedInput {
  execution_contexts?: RequiredContexts;
  execution_runtime?: ExecutionRuntime;
  judgments?:Claim[];
  /** Content-addressed SHA-256 of canonical `judgments` JSON in `records.objects`, used in stored reservation claims. */
  judgments_sha256?: string;
  identity_document?: SourceBinding;
  product?: string; root?: string; build_base?: string;
  run: string; user: string; lineage: string; ancestors: string[]; item: string; items: string[];
  plan_run: string; sha256: string; target: string; manifest_sha256: string; generator: unknown; result: string;
  /** The build the run is locked to. A run locked to none names none (decision 223): nothing is then compared with what the devices run. */
  build?: string;
}
export class InputVerificationError extends ReleaseDiagnosticError {}
function validClaim(c: Claim, now: Date): boolean {
  return c.statement.verdict === 'pass' && c.validity.status === 'valid' && (!c.validity.expires_at || Date.parse(c.validity.expires_at) > now.getTime());
}
async function usesSupersededManifest(records: RecordsKit, sources: RunDetail['run']['sources'], declared: string, verified: string): Promise<boolean> {
  const names = new Set<string>();
  for (const source of sources) {
    if (!source.external || source.reference !== `src:${verified}`) continue;
    const doc = parseDocId(source.external);
    if (doc?.sha256 === verified) names.add(doc.name);
  }
  if (names.size !== 1) return false;
  const revisions = await documentsByRevision(records.pointers, new Set([declared, verified]));
  const old = revisions.get(declared), current = revisions.get(verified);
  return old?.length === 1 && current?.length === 1 && old[0].name === current[0].name
    && names.has(current[0].name) && current[0].current === verified;
}
export function lockedBuildBase(run:RunDetail['run']):string|undefined {
  const bases=new Set((run.target_basis ?? []).flatMap(c=>{
    const data=c.statement.data;
    return at(data,'/field')==='build' && at(data,'/value')===run.build && c.validity.status==='valid' && typeof at(data,'/base')==='string' ? [String(at(data,'/base'))] : [];
  }));
  if(bases.size>1)throw new InputVerificationError('运行锁定的构建依据不一致；请检查原始构建选择记录');
  return bases.values().next().value;
}
/** Inspect exactly the predicates used by dispatch; missing dependencies remain unchecked, never guessed. */
export async function inspectInput(by:Principal,id:string,d:ExecutorDefinition,records:RecordsKit,runs:VerificationPort,workflows:Pick<WorkflowStore,'byDigest'>,now:Date):Promise<{checks:ReleaseCheck[];input?:VerifiedInput}>{
 const trace=new ReleaseTrace();const add=trace.check.bind(trace);const f=releaseField;
 add('proof.warrant_id','声明了指定核验函数',!!d.proof.warrant_id,[f('proof.warrant_id','nonempty',d.proof.warrant_id,!!d.proof.warrant_id)]);
 const detail=await trace.read('run.read','核验运行读取完成',()=>runs.getRun(by,id));
 add('run.available','核验运行可读取',detail!==null,[f('run','readable',!!detail,!!detail)]);
 add('run.management','核验运行未被管理放弃',detail?detail.management?.disposition!=='abandon':null,[f('run.management.disposition','not_abandon',detail?.management?.disposition,detail?detail.management?.disposition!=='abandon':null)]);
 add('run.runner','核验运行有发起用户',detail?!!detail.run.runner:null,[f('run.runner','present',!!detail?.run.runner,detail?!!detail.run.runner:null)]);
 add('run.package','核验包等于执行器声明',detail?detail.run.pack.split('@')[0]===d.proof.package:null,[f('run.pack.package',d.proof.package,detail?.run.pack.split('@')[0],detail?detail.run.pack.split('@')[0]===d.proof.package:null)]);
 const result=detail?.latest?.result;
 add('result.acceptance','最近核验结果已受理',detail?result?.acceptance==='accepted':null,[f('result.acceptance','accepted',result?.acceptance,detail?result?.acceptance==='accepted':null)]);
 const workflow=detail?await trace.read('workflow.read','冻结任务包读取完成',()=>workflows.byDigest(detail.run.pack_digest)):null;
 add('workflow.identity','冻结包的版本及摘要相符',detail?!!workflow&&`${workflow.pack.id}@${workflow.pack.version}`===detail.run.pack&&workflow.pack.digest===detail.run.pack_digest:null,[f('workflow.pack',detail?.run.pack,workflow?`${workflow.pack.id}@${workflow.pack.version}`:undefined,detail&&workflow?`${workflow.pack.id}@${workflow.pack.version}`===detail.run.pack:null),f('workflow.pack_digest',detail?.run.pack_digest,workflow?.pack.digest,detail&&workflow?workflow.pack.digest===detail.run.pack_digest:null)]);
 add('result.run','核验结果属于本运行',result?result.run===id:null,[f('result.run',id,result?.run,result?result.run===id:null)]);
 add('result.errors','核验结果没有未消除错误',result?result.errors.length===0:null,[f('result.errors',[],result?.errors,result?result.errors.length===0:null)]);
 add('result.partitions','所有条目都在交付分区',result?Object.entries(result.partitions).every(([key,list])=>key==='accepted'||list.length===0):null,Object.entries(result?.partitions??{}).filter(([key])=>key!=='accepted').map(([key,list])=>f('result.partitions.'+key,[],list,list.length===0)));
 const projected=detail?.run.items.map(item=>item.id).sort();
 add('run.items','核验运行有明确的目标条目',detail?projected!.length>=1:null,[f('run.items.length','at_least_one',projected?.length,detail?projected!.length>=1:null)]);
 add('result.coverage','交付结果覆盖投影条目',result&&projected?canonicalize(projected)===canonicalize(result.partitions.accepted.map(item=>item.item).sort()):null,[f('result.partitions.accepted.items',projected,result?.partitions.accepted.map(item=>item.item).sort(),result&&projected?canonicalize(projected)===canonicalize(result.partitions.accepted.map(item=>item.item).sort()):null)]);
 const required=workflow?.requirements.filter(requirement=>requirement.required)??[];
 if(!workflow)add('requirements.available','必需的要求声明可读取',null);
 // Several items share one job (decision 104). A dispatch-observed dynamic layer is projected onto the verification item, so
 // until a declared item map exists such a workflow stays one item per verification run.
 if(detail&&projected!.length>1){
  const dynamicObserved=!!workflow?.requirements.some(requirement=>(requirement.layers??[]).includes('dynamic')&&requirement.observation==='dispatch@1');
  add('run.items.dynamic','多条目核验运行的任务包没有派发观察的动态层',workflow?!dynamicObserved:null,[f('workflow.requirements.dynamic_dispatch',false,dynamicObserved,workflow?!dynamicObserved:null)]);
 }
 for(const [index,requirement] of required.entries()){
  const values=requirement.target==='item'?result?.partitions.accepted.map(item=>item.requirements.find(row=>row.requirement===requirement.key)?.status):result?.cross_item.filter(claim=>claim.requirement===requirement.key);
  const pass=!!values?.length&&(requirement.target==='item'?values.every(value=>value==='satisfied'):(values as Claim[]).every(claim=>validClaim(claim,now)));
  const fields=[f('workflow.requirements.'+workflow!.requirements.indexOf(requirement)+'.key',requirement.key,requirement.key,true)];
  if(requirement.target==='item'&&result)for(const [itemIndex,item]of result.partitions.accepted.entries()){
   const position=item.requirements.findIndex(row=>row.requirement===requirement.key),value=item.requirements[position];
   fields.push(f('result.partitions.accepted.'+itemIndex+'.requirements'+(position>=0?'.'+position+'.status':''),'satisfied',value?.status,value?.status==='satisfied'));
  }else if(result)for(const claim of result.cross_item.filter(claim=>claim.requirement===requirement.key)){
   const position=result.cross_item.indexOf(claim);fields.push(f('result.cross_item.'+position+'.validity','valid_support',claim.validity,validClaim(claim,now)));
  }
  add('requirements.'+index,requirement.target==='item'?'条目必需的要求满足':'运行必需的要求有有效通过主张',result?pass:null,fields);
 }
 const proofRequirement=required.find(requirement=>requirement.key===d.proof.requirement);
 add('proof.requirement','派发要求是必需事实要求',workflow?!!proofRequirement&&proofRequirement.accepted_producer==='fact':null,[f('proof.requirement',d.proof.requirement,proofRequirement?.key,workflow?!!proofRequirement:null),f('proof.requirement.accepted_producer','fact',proofRequirement?.accepted_producer,workflow?proofRequirement?.accepted_producer==='fact':null)]);
 const all=result?[...result.cross_item,...result.partitions.accepted.flatMap(item=>item.requirements.filter(row=>row.requirement===d.proof.requirement).flatMap(row=>row.claims))].filter(claim=>claim.requirement===d.proof.requirement):[];
 const facts=all.filter(claim=>claim.qualifier.epistemic==='verified'),functions=facts.filter(claim=>claim.warrant.producer==='function'),designated=functions.filter(claim=>claim.warrant.id===d.proof.warrant_id),claims=designated.filter(claim=>validClaim(claim,now));
 add('proof.claims.epistemic','存在已确认的核验主张',result?facts.length>0:null,all.map((claim,index)=>f('proof.claims.'+index+'.qualifier.epistemic','verified',claim.qualifier.epistemic,claim.qualifier.epistemic==='verified')));
 add('proof.claims.producer','存在函数生产的核验事实',result?functions.length>0:null,facts.map((claim,index)=>f('proof.claims.'+index+'.warrant.producer','function',claim.warrant.producer,claim.warrant.producer==='function')));
 // The two identities are shown in plain only when they are one function of one pack in two versions: both are then the name the
 // executor itself declares with a version number. Every other identity stays a digest.
 add('proof.claims.warrant_id','核验函数身份等于执行器指定身份',result?designated.length>0:null,functions.length?functions.map((claim,index)=>f('proof.claims.'+index+'.warrant.id',d.proof.warrant_id,claim.warrant.id,claim.warrant.id===d.proof.warrant_id,versionsApart(d.proof.warrant_id,claim.warrant.id)?{expected:String(d.proof.warrant_id),actual:claim.warrant.id}:undefined)):[f('proof.claims.warrant.id',d.proof.warrant_id,undefined,false)]);
 // Without a fact of the designated function there is nothing whose validity or agreement could be judged: both stay unchecked.
 add('proof.claims.validity','指定核验事实支持且有效未过期',result&&designated.length?claims.length>0:null,designated.flatMap((claim,index)=>[f('proof.claims.'+index+'.statement.verdict','pass',claim.statement.verdict,claim.statement.verdict==='pass'),f('proof.claims.'+index+'.validity.status','valid',claim.validity.status,claim.validity.status==='valid'),f('proof.claims.'+index+'.validity.expires_at','after_now_or_absent',claim.validity.expires_at,!claim.validity.expires_at||Date.parse(claim.validity.expires_at)>now.getTime())]),result&&!designated.length?{blocked_by:'proof.claims.warrant_id'}:undefined);
 const consistent=claims.length>0&&claims.every(claim=>canonicalize(claim.statement.data??null)===canonicalize(claims[0].statement.data??null));
 add('proof.claims.consistency','有效核验事实的数据相互一致',result&&claims.length?consistent:null,claims.flatMap((claim,index)=>releaseDifferences('proof.claims.'+index+'.statement.data',claims[0]?.statement.data,claim.statement.data)),result&&!claims.length?{blocked_by:designated.length?'proof.claims.validity':'proof.claims.warrant_id'}:undefined);
 const data=claims[0]?.statement.data,planRun=at(data,d.proof.plan_run),sha256=at(data,d.proof.sha256),ids=at(data,d.proof.items),target=at(data,d.proof.target),manifest=at(data,d.proof.manifest_sha256),build=at(data,d.proof.build),generator=at(data,d.proof.generator);
 const hasData=consistent;
 add('proof.plan_run','产物的计划运行等于本运行前驱',hasData?typeof planRun==='string'&&!!planRun&&planRun===detail?.run.predecessor:null,[f('proof.plan_run',detail?.run.predecessor,planRun,hasData?typeof planRun==='string'&&!!planRun&&planRun===detail?.run.predecessor:null)]);
 const shapes:Array<[string,unknown,string,boolean]>=[['sha256',sha256,'sha256',typeof sha256==='string'&&isSha256(sha256)],['items',ids,'unique_nonempty_strings_one_per_item',Array.isArray(ids)&&ids.length>=1&&ids.length===(detail?.run.items.length??-1)&&ids.every(value=>typeof value==='string'&&!!value&&value.length<=200)&&new Set(ids).size===ids.length],['target',target,'string',typeof target==='string'],['manifest_sha256',manifest,'sha256',typeof manifest==='string'&&isSha256(manifest)],['build',build,detail?.run.build===undefined?'nonempty_string_or_absent':'nonempty_string',typeof build==='string'&&!!build||detail?.run.build===undefined&&(build===undefined||build===null)],['generator',generator,'present_nonnull',generator!==undefined&&generator!==null]];
 for(const [key,value,shape,pass] of shapes)add('proof.fields.'+key,'派发身份字段符合声明形状',hasData?pass:null,[f('proof.'+key,shape,value,hasData?pass:null)]);
 const contexts = requiredContexts(data, ids);
 const runtime = ExecutionRuntime.optional().safeParse(at(data,'/execution_runtime'));
 if (!runtime.success || runtime.data) add('proof.execution_runtime','执行器声明了运行版本和资源的预检读数',runtime.success && !!d.execution_precheck,[]);
 if (contexts !== undefined) add('proof.execution_contexts','执行上下文与执行器的认证和回传声明相符',!!contexts && !!d.result.execution_contexts && !!d.premises.execution_contexts && !!d.result.request_id);
 const requiredDocuments = workflow?.workflow?.inputs.filter(input => input.executor_document).map(input => input.slot) ?? [];
 let identityDocument: SourceBinding | undefined;
 for (const slot of new Set([...requiredDocuments, ...Object.keys(d.input_documents ?? {})])) {
   const name = d.input_documents?.[slot];
   if (name === undefined) {
     // A slot the workflow requires but the registration leaves undeclared is the administrator's to fix; no new run can bind it.
     add('proof.input_document_declared.' + slot, `执行器声明了槽位 ${slot} 的文档`, false, [f(slot, 'declared', undefined, false)]);
     continue;
   }
   const sources = detail?.run.sources.filter(source => source.slot === slot) ?? [];
   const source = sources[0];
   const doc = source?.external ? parseDocId(source.external) : null;
   const matches = sources.length === 1 && doc !== null && doc.name === name && doc.sha256 !== null && source!.reference === 'src:' + doc.sha256;
   if (matches && slot === d.precheck_context.document_identity?.slot) identityDocument = source;
   add('proof.input_document.' + slot, `槽位 ${slot} 冻结的文档符合执行器声明`, detail ? matches : null,
     [f(slot, name, sources.map(bound => bound.external), detail ? matches : null)]);
 }
 const sourceHas=(sha:unknown,slot?:string)=>typeof sha==='string'&&!!detail?.run.sources.some(source=>{try{const ref=parseReference(source.reference);return ref.scheme==='src'&&ref.sha256===sha&&(slot===undefined||source.slot===slot&&source.role==='artifact_under_verification');}catch{return false;}});
 add('proof.artifact_slot','核验字节绑定在声明的待核验产物槽',hasData?sourceHas(sha256,d.proof.slot):null,[f('proof.slot',d.proof.slot,detail?.run.sources.filter(source=>source.slot===d.proof.slot).map(source=>({slot:source.slot,role:source.role,reference:source.reference})),hasData?sourceHas(sha256,d.proof.slot):null)]);
 add('proof.bound_sources','核验字节与清单都已绑定本运行',hasData?sourceHas(sha256)&&sourceHas(manifest):null,[f('run.sources.sha256',sha256,sourceHas(sha256)?sha256:undefined,hasData?sourceHas(sha256):null),f('run.sources.manifest_sha256',manifest,sourceHas(manifest)?manifest:undefined,hasData?sourceHas(manifest):null)]);
 const superseded = hasData && detail && target === d.target && typeof manifest === 'string' && d.manifest_sha256 && manifest !== d.manifest_sha256
   && await usesSupersededManifest(records, detail.run.sources, d.manifest_sha256, manifest).catch(() => false);
  add('proof.executor_identity','核验目标与清单等于执行器声明',hasData?target===d.target&&manifest===d.manifest_sha256:null,[
    f('target',d.target,target,hasData?target===d.target:null,typeof d.target==='string'&&typeof target==='string'?{expected:d.target,actual:target}:undefined),
    f('manifest_sha256',d.manifest_sha256,manifest,hasData?manifest===d.manifest_sha256:null,typeof d.manifest_sha256==='string'&&typeof manifest==='string'?{expected:d.manifest_sha256.slice(0,12),actual:manifest.slice(0,12)}:undefined),
    ...(superseded ? [f('manifest_sha256.current_doc_revision',manifest,d.manifest_sha256,false)] : []),
  ]);
 add('proof.build','核验构建等于运行锁定构建',hasData?detail?.run.build===undefined||detail.run.build===build:null,[f('build',detail?.run.build,build,hasData?detail?.run.build===undefined||detail.run.build===build:null)]);
 const owner=detail?.run.runner?await trace.read('runner.read','发起用户读取完成',()=>records.principals.get(detail.run.runner!)):null;
 add('runner.enabled','运行发起用户存在且启用',detail?!!owner&&!owner.disabled:null,[f('run.runner.enabled',true,owner?!owner.disabled:undefined,detail?!!owner&&!owner.disabled:null)]);
 const ancestors:string[]=[],lineageFields:import('./release-diagnostics.ts').ReleaseField[]=[];let ancestor=detail;let lineageValid=!!detail&&!!owner;
 while(ancestor&&owner){
  lineageFields.push(f('run.lineage.'+ancestors.length+'.runner',owner.id,ancestor.run.runner,ancestor.run.runner===owner.id),f('run.lineage.'+ancestors.length+'.run','unseen_bounded_run',ancestor.run.run,!ancestors.includes(ancestor.run.run)&&ancestors.length<100));
  if(ancestors.includes(ancestor.run.run)||ancestors.length>=100||ancestor.run.runner!==owner.id){lineageValid=false;break;}
  ancestors.push(ancestor.run.run);const predecessor=ancestor.run.predecessor;
  ancestor=predecessor?await trace.read('lineage.read.'+ancestors.length,'血缘前驱读取完成',()=>runs.getRun(by,predecessor)):null;
  if(predecessor&&!ancestor){lineageValid=false;break;}
 }
 add('run.lineage','血缘无环、有界、同一发起用户且前驱可读',detail&&owner?lineageValid:null,lineageFields);
 let buildBase:string|undefined;
 try{if(detail)buildBase=lockedBuildBase(detail.run);add('run.build_basis','锁定构建依据没有冲突',detail?true:null);}
 catch{add('run.build_basis','锁定构建依据没有冲突',false,[f('run.target_basis','unique_build_base',detail?.run.target_basis,false)]);}
 const judgments=result?.partitions.accepted.flatMap(item=>item.requirements.filter(requirement=>required.some(template=>template.key===requirement.requirement)).flatMap(requirement=>requirement.claims)).filter(claim=>claim.qualifier.epistemic==='model_judgment'&&claim.warrant.producer==='model'&&claim.statement.data?.judgment_source!==undefined)??[];
 if(judgments.length)add('proof.judgment_premises','模型判断前提绑定到当前提交且仍有效',judgments.every(claim=>claim.validity.status==='valid'&&(!claim.validity.expires_at||Date.parse(claim.validity.expires_at)>now.getTime())&&at(claim.statement.data,'/judgment_source/submission')===result?.submission&&claim.validity.bound.includes(result!.submission)&&claim.statement.data?.model===claim.warrant.id),judgments.flatMap((claim,index)=>[f('proof.judgment_premises.'+index+'.source',result?.submission,at(claim.statement.data,'/judgment_source/submission'),at(claim.statement.data,'/judgment_source/submission')===result?.submission),f('proof.judgment_premises.'+index+'.validity.status','valid',claim.validity.status,claim.validity.status==='valid'),f('proof.judgment_premises.'+index+'.validity.expires_at','after_now_or_absent',claim.validity.expires_at,!claim.validity.expires_at||Date.parse(claim.validity.expires_at)>now.getTime()),f('proof.judgment_premises.'+index+'.validity.bound',result?.submission,claim.validity.bound,!!result&&claim.validity.bound.includes(result.submission)),f('proof.judgment_premises.'+index+'.model',claim.warrant.id,claim.statement.data?.model,claim.statement.data?.model===claim.warrant.id)]));
 if(trace.checks.some(check=>check.satisfied!==true)||!detail||!owner||!result)return {checks:trace.checks};
 return {checks:trace.checks,input:{...(runtime.success && runtime.data ? {execution_runtime: runtime.data} : {}),...(contexts?{execution_contexts:contexts}:{}),...(identityDocument?{identity_document:identityDocument}:{}),...(judgments.length?{judgments}:{}),...(buildBase?{build_base:buildBase}:{}),...(detail.run.product?{product:detail.run.product}:{}),...(detail.run.root?{root:detail.run.root}:{}),run:id,plan_run:planRun as string,user:owner.id,lineage:ancestors.at(-1)!,ancestors,item:detail.run.items[0].id,items:ids as string[],sha256:sha256 as string,target:target as string,manifest_sha256:manifest as string,...(typeof build==='string'?{build}:{}),generator,result:detail.latest!.record}};
}
export async function verifyInput(by:Principal,id:string,d:ExecutorDefinition,records:RecordsKit,runs:VerificationPort,workflows:Pick<WorkflowStore,'byDigest'>,now:Date):Promise<VerifiedInput>{
 const report=await inspectInput(by,id,d,records,runs,workflows,now);
 if(!report.input)throw new InputVerificationError('派发前提检查未完成；请管理员查看放行条件诊断后重新核验',report.checks);
 return report.input;
}
