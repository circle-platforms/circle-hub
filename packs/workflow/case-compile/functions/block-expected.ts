// Author expectation coverage and quoted, typed judgments. No descriptive-language classification.
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {isRecord,type Outcome} from './text.ts';
import {canonicalJson} from './canonical-json.ts';
import {shownEnglish} from './refusal-form.ts';
import {blockMeta} from './blocks.ts';
import {hasSingleLineValue} from './binding.ts';
import {rangeProblems} from './number-check.ts';
import {labelOf,type ExpectationBasis} from './generated/vocabulary.ts';
import type { UndoneConfiguration } from './command-obligations.ts';
import type {PlanExpect,PlanSlots} from './slots.ts';
function recordInput(value:unknown,kind:string):Record<string,any>|null{
 if(!isRecord(value)||!isRecord(value.meta)||value.meta.kind!==kind||typeof value.meta.record!=='string'||!isRecord(value.model)||value.model.kind!==kind||!isRecord(value.model.body)||value.external!==null||value.meta.pointer!==undefined)return null;
 return {reference:'rec:'+value.meta.record,body:value.model.body};
}
const reviewBound=(evidence:unknown):boolean=>evidence!=null&&!(isRecord(evidence)&&evidence.result==null&&evidence.run==null);
const OR_NO_REVIEW='或都不绑定复核（criteria_review 与 criteria_review_run，未显式绑定时不启动独立复核），让模型自写的判据作为模型判断（状态未确认）由测试执行决定';
const OR_NO_REVIEW_ENGLISH='or bind no review at all (criteria_review and criteria_review_run; no independent review starts unless they are bound), and the test execution decides on the criterion the model wrote, a model judgment with the status unconfirmed';
/** missing is for the people who read the check on the Hub, english for the model that writes the plan. */
export function criterionReviewed(declaration:Record<string,any>,evidence:unknown):{ok:true;data:Record<string,unknown>}|{ok:false;missing:string;english:string}{
 const raw=isRecord(evidence)?evidence:{},result=recordInput(raw.result,'validation_result'),snapshot=recordInput(raw.run,'run');
 const incomplete={ok:false as const,missing:'已绑定的类型化判据复核不完整，或不属于本包的复核阶段：缺独立复核运行快照与已受理结果；下一步：补全这两条 Hub 记录（上传自述 JSON 不算复核），'+OR_NO_REVIEW,
  english:'the bound review of the criterion is not complete, or is not of the review stage of this pack: the snapshot of the independent review run and its accepted result are missing. Next: add these two records of the Hub (an uploaded JSON that speaks for itself is no review), '+OR_NO_REVIEW_ENGLISH};
 if(!result||!snapshot)return incomplete;
 const run=snapshot.body,body=result.body;
 if(run.pack!==TABLE.review_pack.id+'@'+TABLE.review_pack.version||body.schema!=='validation@1'||body.acceptance!=='accepted'||body.run!==run.run||body.locks?.pack!==run.pack||body.locks?.pack_digest!==run.pack_digest||!Array.isArray(run.items)||!isRecord(body.partitions))return incomplete;
 const item=run.items.find((row:any)=>isRecord(row)&&isRecord(row.fields)&&canonicalJson(row.fields.criterion)===canonicalJson(declaration));
 if(!item||typeof item.fields.author_run!=='string'||run.predecessor!==item.fields.author_run)return {ok:false,missing:'复核运行的实际前驱不等于原声明运行；下一步：以正确 author_run 重开独立复核，不能换无关前驱取得独立标记，'+OR_NO_REVIEW,
  english:'the predecessor of the review run is not the run that declared the criterion. Next: start the independent review again with the right author_run (an unrelated predecessor does not make it independent), '+OR_NO_REVIEW_ENGLISH};
 const rows=Object.values(body.partitions).flatMap(value=>Array.isArray(value)?value:[]),row=rows.find((value:any)=>isRecord(value)&&value.item===item.id),requirement=isRecord(row)&&Array.isArray(row.requirements)?row.requirements.find((value:any)=>value.requirement==='review'):null;
 const claim=requirement?.status==='satisfied'&&Array.isArray(requirement.claims)?requirement.claims.find((value:any)=>value.statement?.code==='accept'&&value.warrant?.producer==='model'&&value.warrant?.independence==='human_non_author'&&value.qualifier?.epistemic==='model_judgment'&&value.validity?.status==='valid'):null;
 if(!claim)return {ok:false,missing:'类型化判据尚无通过账号独立性验证的接受判断；下一步：非作者账号复核接受，或修改判据后重新提交，拒绝不能当作通过，'+OR_NO_REVIEW,
  english:'no account whose independence was verified has accepted the criterion. Next: an account other than the author reviews and accepts it, or the criterion is changed and submitted again (a rejection does not count as a pass), '+OR_NO_REVIEW_ENGLISH};
 return {ok:true,data:{criterion:declaration.id,review:result.reference,review_run:snapshot.reference,reviewer:run.runner,model:claim.warrant.id,conditional_on_judgment:true}};
}
const MODEL_BASIS:ExpectationBasis='model_judgment';
function modelCriterion(criterion:Record<string,any>,expect:PlanExpect):Record<string,unknown>{
 return {criterion:criterion.id,expectation:criterion.expectation,assertion:expect.id,basis:MODEL_BASIS,kind:criterion.kind,operator:criterion.operator,
  ...(criterion.literal!==undefined?{literal:criterion.literal}:{}),...(criterion.count!==undefined?{count:criterion.count}:{}),...(criterion.min!==undefined?{min:criterion.min,max:criterion.max}:{}),...(criterion.relation!==undefined?{relation:criterion.relation}:{}),
  quote:criterion.quote,rationale:criterion.rationale,reviewed:false,status:'未确认',decided_by:labelOf('producer_kind','model'),conditional_on_judgment:true};
}
/** The end of a case with an expected result that nothing can show: stated as unmet it is left undecided by the Hub, and its plan goes back to a writer. */
const LEFT_OUT='hand the case in with "handling": "skipped" and the `reason`, which people read in the report';
function sameObservation(before:PlanSlots['steps'][number],after:PlanSlots['steps'][number]):boolean{
 return before.method===after.method&&before.input_register===after.input_register&&
  canonicalJson(before.args)===canonicalJson(after.args)&&canonicalJson(before.keywords)===canonicalJson(after.keywords);
}
export function checkBlockExpected(slots:PlanSlots,nodes:unknown,evidence:unknown,item:string,undone?:()=>UndoneConfiguration[]):Outcome[]{
 const meta=blockMeta(slots);if(!meta)return [];
 const unknown=(missing:string,english:string,pointer='/data/obligations'):Outcome=>({verdict:'inconc',reason:'missing_input',missing,statement:missing,grounds:[],tier:'blocking',item,pointer,data:{english}});
 const bad=(message:string,english:string,pointer:string):Outcome=>({verdict:'fail',code:'case-compile.expect_not_in_quote',statement:message,grounds:[],tier:'blocking',item,pointer,data:{english}});
 if(!Array.isArray(nodes)||!nodes.length||nodes.some(node=>!isRecord(node)||typeof node.reference!=='string'||typeof node.text!=='string'))return [unknown('缺作者预期结果全集及稳定节点引用；下一步：按完整脑图原件重新投影，不用模型选中的子集替代','the full set of the expected results of the author with their references is missing. Next: project the whole original mind map again. A subset that a model picked does not stand for it')];
 if(!Array.isArray(slots.obligations))return [unknown('缺逐预期结果履约账；下一步：模型为全部预期结果逐条绑定断言；有一条怎样都显示不出来时，整条用例写成 handling 为 skipped，并写明 reason',`the plan has no obligations, one for each expected result. Next: bind every expected result to its assertions. Where nothing can show one of them, ${LEFT_OUT}`)];
 const alone:string[]=[],out:Outcome[]=[],reviews:Record<string,unknown>[]=[],judged:Record<string,unknown>[]=[],ids=new Set(slots.expects.map(expect=>expect.id));
 for(const node of nodes){
  const obligations=slots.obligations.filter(row=>row.expectation===node.reference);
  if(obligations.length!==1){out.push(bad('作者预期结果没有唯一履约条目，不能遗漏或重复记账','an expected result of the author does not have exactly one entry in obligations: none may be left out, and none may stand twice','/data/obligations'));continue;}
  const obligation=obligations[0];
  if(obligation.status==='unmet'){out.push(unknown((obligation.missing??'作者预期结果未履约')+'；下一步：'+(obligation.next_action??'模型补对应断言或具名补证步骤'),`an expected result of the author is unmet${obligation.missing==null?'':`: ${JSON.stringify(obligation.missing)}`}. A case goes to the devices only when each of its expected results is shown. Next: bind it to an assertion that shows it. Where nothing can, ${LEFT_OUT}`));continue;}
  if(!TABLE.obligation_states.includes(obligation.status)||!obligation.assertions.length||new Set(obligation.assertions).size!==obligation.assertions.length||obligation.assertions.some((id:string)=>!ids.has(id)||!slots.expects.some(expect=>expect.id===id&&expect.expectation===node.reference)))out.push(bad('履约必须引用属于该预期结果的实际断言，不能借别的预期结果或不存在的 id','an obligation has to name assertions of its own expected result: none of another expected result, and no id that does not exist','/data/obligations'));
 }
 for(const obligation of slots.obligations)if(!nodes.some(node=>node.reference===obligation.expectation))out.push(bad('履约账含本用例之外的预期结果身份','obligations names an expected result that is not of this case','/data/obligations'));
 for(const expect of slots.expects){
  const at='/data'+expect.origin,node=nodes.find(node=>node.reference===expect.expectation);
  if(!node||!expect.quote||expect.quote.reference!==node.reference||typeof expect.quote.text!=='string'||!expect.quote.text||!node.text.includes(expect.quote.text)){out.push(bad('断言 quote 必须逐字来自本用例该预期结果节点，不能换标题、步骤或其他用例','the quote of an assertion has to be taken word for word from the expected result of this case that its `expectation` names, not from a title, a step or another case',at+'/quote'));continue;}
  if(!slots.obligations.some(row=>row.status==='asserted'&&row.expectation===expect.expectation&&row.assertions.includes(expect.id)))out.push(bad('存在未记入作者履约账的断言',`no asserted entry in obligations names the assertion ${JSON.stringify(expect.id)} of this expected result`,at));
  if(!expect.register&&!hasSingleLineValue(expect.text))out.push(bad('字面断言必须合单行取值规则；捕获原文只能经寄存器使用，不能转成正则','the literal of an assertion has to follow the rules for a value of one line; a captured text is used through a register only and is not turned into a pattern',at+'/literal'));
  const author=isRecord(node.declaration)?node.declaration:null;
  const authorLiteral=author&&author.op===expect.operator&&author.literal===expect.text&&author.count===expect.count&&author.min===expect.min&&author.max===expect.max&&!expect.register;
  if(node.declaration!==undefined){
   if(!author||!TABLE.assertion_ops.some(row=>row.op===author.op)||typeof author.literal!=='string'||!author.literal||author.op==='found_times'&&(!Number.isSafeInteger(author.count)||author.count<1)||rangeProblems(author).length){out.push(unknown('作者字面声明格式未检查；下一步：维护者修正原声明，不由模型猜补','the literal declaration of the author has a form that was not checked. Next: the maintainer corrects the declaration. Do not guess it',at));continue;}
   if(!authorLiteral)out.push(bad('自动化用例不能更换作者已明确声明的算子、字面、次数或范围；保留原声明','a plan may not change the op, the literal, the count or the range that the author declared: keep the declaration',at));
   continue;
  }
  const negative=expect.operator==='not_found';
  if(negative&&!expect.criterion){
   const captured=expect.register?meta.registers.get(expect.register):undefined;
   const atStep=expect.after-1,object=slots.steps[atStep]?.object;
   // A removal check has its own evidence: a configuration and its declared inverse on this device.
   const removal=undone?.().some(source=>source.object===object&&source.inverse<atStep&&
    (source.until===undefined||atStep<source.until)&&(captured
     ?captured.object===object&&source.configured<captured.step-1&&captured.step-1<source.inverse&&
       sameObservation(slots.steps[captured.step-1],slots.steps[atStep])
     // An output that has never shown the text shows nothing by its absence: of eleven plans of one map that had removed a rule and then looked for its name in the log, none had found it there before, and a log that is off has it no more either.
     :source.direction_known&&source.literals.includes(expect.text)&&slots.expects.some(other=>other.operator!=='not_found'&&other.text===expect.text&&
       other.after-1>source.configured&&other.after-1<source.inverse&&slots.steps[other.after-1]?.object===object&&sameObservation(slots.steps[other.after-1],slots.steps[atStep]))));
   if(removal)continue;
  }

  // An absent text takes no criterion of its own. Alone it proves nothing: a log that was off, or the reply of another command, passes too. That is said here and asked for where a plan is
  // written (check-plan.ts). Of 115 plans that had passed on the device 32 have such an observation, and what their runs printed shows that the output was there.
  const beside=slots.expects.some(other=>other.expectation===expect.expectation&&other.after===expect.after&&other.operator!=='not_found');
  if(negative&&!beside)alone.push(at);
  if(negative&&!expect.criterion)continue;
  const declared=slots.criteria?.filter(value=>value.id===expect.criterion)??[];
  if(declared.length!==1){out.push(unknown('预期结果未声明原文字面算子，缺唯一的类型化判据；下一步：模型在 criteria 里按 literal / count / capture_relation 写出检查点（设备输出里可逐字找到的单行原文）和理由，断言的 criterion 指向它；这是模型判断，状态未确认，执行器只做断言写明的检查，写在 rationale 或 description 里的值没有人检查；不能把描述文字直接复制成断言',
   'the author declared no op and literal for this expected result, and the assertion names no single criterion. Next: write the checkpoint (one line that the device output has word for word) and your rationale into criteria, with the kind literal / count / capture_relation, and name it in the `criterion` of the assertion. It is a model judgment with the status unconfirmed: the executor checks only the assertion, and a value that stands in rationale or description is checked by nobody. Do not copy the words of the description as an assertion',at+'/criterion'));continue;}
  const criterion=declared[0],kind=expect.register?'capture_relation':expect.count!==undefined?'count':'literal';
  const wants:Array<[string,unknown]>=[['kind',kind],['expectation',expect.expectation],['quote',expect.quote],['operator',expect.operator],...(expect.register?[]:[['literal',expect.text]] as Array<[string,unknown]>),...(expect.count===undefined?[]:[['count',expect.count]] as Array<[string,unknown]>),...(expect.min===undefined?[]:[['min',expect.min],['max',expect.max]] as Array<[string,unknown]>),...(expect.comparison?[['relation',expect.comparison]] as Array<[string,unknown]>:[])];
  const other=wants.filter(([field,value])=>criterion[field]===undefined||canonicalJson(criterion[field])!==canonicalJson(value));
  if(other.length){out.push(bad('类型化判据的来源、类型或取值不等于本断言声明，不能凭引文相同代替类型检查',`the criterion ${JSON.stringify(criterion.id)} has to repeat this assertion: ${other.map(([field,value])=>`${field} received ${shownEnglish(criterion[field])}, and the assertion has ${shownEnglish(value)}`).join('; ')}`,at+'/criterion'));continue;}
  if(!reviewBound(evidence)){judged.push(modelCriterion(criterion,expect));continue;}
  const reviewed=criterionReviewed(criterion,evidence);if(!reviewed.ok)out.push(unknown(reviewed.missing,reviewed.english,at+'/criterion'));else reviews.push(reviewed.data);
 }
 if(!slots.expects.length)out.push(unknown('缺可执行断言；下一步：模型为作者预期结果写明确观察和断言，只有观察或捕获不构成通过','the plan has no assertion that can be executed. Next: write an observation and an assertion for the expected result of the author. An observation or a capture alone is no pass'));
 if(out.length)return alone.length?[{...out[0]!,data:{...(isRecord(out[0]!.data)?out[0]!.data:{}),absent_only:alone}},...out.slice(1)]:out;
 const held=labelOf('qualifier_mark','conditional_on_judgment')+'，不证明设备结果';
 const statement=judged.length?`作者预期结果全集已逐条履约；字面声明与显式输出关系已检查；其中 ${judged.length} 条类型化判据是模型自写的检查点（${labelOf('expectation_basis',MODEL_BASIS)}），未显式绑定 criteria_review、未启动独立复核，状态未确认，由测试执行的设备输出决定；${held}`:reviews.length?`作者预期结果全集已逐条履约；字面声明、已绑定类型化判据复核与显式输出关系已检查；${held}`:`作者预期结果全集已逐条履约；字面声明与显式输出关系已检查；${held}`,only=alone.length?`；有 ${alone.length} 处观察只检查了输出里没有某段文字，输出为空也算通过`:'';
 return [{verdict:'pass',statement:statement+only,grounds:nodes.map(node=>node.reference),tier:'blocking',item,data:{typed_criteria:reviews,...(judged.length?{model_criteria:judged}:{}),obligations:slots.obligations,...(alone.length?{absent_only:alone}:{})},judgment_sources:['/plan/0']}];
}
