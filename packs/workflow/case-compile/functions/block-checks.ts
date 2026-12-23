// Checks declarations and reference graphs, never evaluates a device response or guesses semantic roles from words.
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {blockMeta,type BlockMeta} from './blocks.ts';
import {listed,refusalText,shownValue} from './refusal-form.ts';
import {isRecord} from './text.ts';
import type {PlanSlots,PlanStep} from './slots.ts';
import type {RuntimeProfile} from './profile.ts';
import type {AuthorityGap} from './typed-authority.ts';
import {runtimeMethod,type RuntimeContract} from './runtime-contract.ts';
import {bindArguments} from './binding.ts';
import {readCommandPolicy} from './generated/skills/command-tools/command-check/command-policy.ts';
import {commandDefinitions,writesConfigurationOf} from './command-obligations.ts';
import type {ParsedCommandAt} from './plan-commands.ts';
const MAX_LISTED=32;
const CAPTURE_HANDLE_RE=/^[A-Za-z][A-Za-z0-9_-]*$/;
const quoted=(value:unknown):string=>JSON.stringify(value)??String(value);
/** Structurally validates paired capture_start / capture_stop steps across any object whose contract/profile enables them. */
export function captureLifecycleGaps(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots):AuthorityGap[]{
 const gaps:AuthorityGap[]=[];
 const active=new Map<string,{object:string;handle:string;stepIndex:number}>();
 for(const [index,step] of slots.steps.entries()){
  if(step.method!=='capture_start'&&step.method!=='capture_stop')continue;
  if(!runtimeMethod(contract,step.object,step.method)||!profile.allowed.some(call=>call.object===step.object&&call.method===step.method))continue;
  const rawHandle=step.args.length>0?step.args[0]:step.keywords.handle;
  if(typeof rawHandle!=='string'||!CAPTURE_HANDLE_RE.test(rawHandle)){
   gaps.push({
    document:'contract',
    pointer:step.args.length>0?`/steps/${index}/args/0`:`/steps/${index}`,
    verdict:'fail',
    message:`抓包方法 ${step.object}.${step.method} 的 handle 收到 ${shownValue(rawHandle)}，允许匹配 ^[A-Za-z][A-Za-z0-9_-]*$ 的标识符`,
   });
   continue;
  }
  const key=`${step.object}\u0000${rawHandle}`;
  if(step.method==='capture_start'){
   const prior=active.get(key);
   if(prior){
    gaps.push({
     document:'contract',
     pointer:`/steps/${index}`,
     verdict:'fail',
     message:`对象 ${step.object} 的抓包会话 handle=${shownValue(rawHandle)} 已在第 ${prior.stepIndex+1} 步（/steps/${prior.stepIndex}）开启且尚未关闭，不能重复调用 capture_start`,
    });
    continue;
   }
   active.set(key,{object:step.object,handle:rawHandle,stepIndex:index});
  }else{
   if(!active.has(key)){
    gaps.push({
     document:'contract',
     pointer:`/steps/${index}`,
     verdict:'fail',
     message:`对象 ${step.object} 的抓包会话 handle=${shownValue(rawHandle)} 尚未通过 capture_start 开启（或已关闭），不能调用 capture_stop`,
    });
    continue;
   }
   active.delete(key);
  }
 }
 for(const open of active.values()){
  gaps.push({
   document:'contract',
   pointer:`/steps/${open.stepIndex}`,
   verdict:'fail',
   message:`对象 ${open.object} 在第 ${open.stepIndex+1} 步（/steps/${open.stepIndex}）开启的抓包会话 handle=${shownValue(open.handle)} 在计划结束前未调用 capture_stop 关闭`,
  });
 }
 return gaps;
}
export const observationIds=(slots:PlanSlots):string[]=>slots.steps.flatMap(step=>step.output&&step.id!==undefined?[step.id]:[]);
export function responderOutputGaps(slots:PlanSlots,seats:readonly string[]=[]):AuthorityGap[]{
 const meta=blockMeta(slots),rows=slots.block_context?.responders;if(!meta||!Array.isArray(rows))return [];
 const ids=observationIds(slots),listed=ids.length?ids.slice(0,MAX_LISTED).join('、')+(ids.length>MAX_LISTED?`…（共 ${ids.length} 个，完整集合见结构化结果）`:''):'没有观察块';
 const kindOf=(id:string):string=>String(slots.blocks.find(block=>block.id===id)?.kind);
 return rows.flatMap((row:any,index:number)=>{
  const value=row?.output;if(typeof value==='string'&&ids.includes(value))return [];
  const saved=typeof value==='string'?meta.registers.get(value):undefined,expected=saved&&!saved.cell&&ids.includes(saved.block)?saved.block:undefined;
  const named=typeof value==='string'&&meta.steps.has(value)?value:undefined;
  const why=expected!==undefined?`；它是观察块 ${expected} 的保存名，应填块 id ${expected}`:saved?.cell?`；它是块 ${saved.block}（${kindOf(saved.block)}）保存的单格，不是观察块`:named!==undefined?`；它是块 ${named}（${kindOf(named)}）的 id，但该块不产生设备原文，不是观察块`:'';
  const ref=row?.kind==='device'&&seats.length&&!seats.includes(row.ref)?`；另外 kind=device 的 ref 要填冻结设备座位（${seats.join('、')}），这一条的 ref 是 ${quoted(row.ref)}`:'';
  return [{document:'blocks',pointer:`/block_context/responders/${index}/output`,verdict:'fail' as const,requested_output:value,allowed_output_ids:ids,...(expected!==undefined?{expected_output:expected}:{}),message:`应答者 output 写的是 ${quoted(value)}，它不是本条任何观察块的 id；output 要填产生设备原文的观察块的 id，不是保存名或设备名；本条的观察块 id：${listed}${why}${ref}；不自动改写计划`}];
 });
}
const observationsFrom=(slots:PlanSlots,position:number):string[]=>slots.steps.flatMap((step,index)=>step.output&&step.id!==undefined&&index+1>=position?[step.id]:[]);
const kindOf=(slots:PlanSlots,id:string):string=>String(slots.blocks.find(block=>block.id===id)?.kind);
function causalEdgeText(slots:PlanSlots,meta:BlockMeta,link:{from:string;to:string}):string{
 const from=meta.steps.get(link.from),to=meta.steps.get(link.to),faults:string[]=[];
 const hint=(value:string):string=>{const saved=meta.registers.get(value);return saved===undefined?'':saved.cell?`；它是块 ${saved.block}（${kindOf(slots,saved.block)}）保存的单格，不是块 id`:`；它是块 ${saved.block} 保存的名字，块 id 是 ${saved.block}`;};
 if(from===undefined)faults.push(`起点 from 写的是 ${quoted(link.from)}，它不是本条任何步骤块的 id${hint(link.from)}`);
 if(to===undefined)faults.push(`终点 to 写的是 ${quoted(link.to)}，它不是本条任何步骤块的 id${hint(link.to)}`);
 else{
  if(from!==undefined&&from>to)faults.push(`终点 ${link.to}（第 ${to} 步）排在起点 ${link.from}（第 ${from} 步）之前，边只能指向不早于起点的观察`);
  if(!slots.steps[to-1]!.output)faults.push(`终点 ${link.to} 是 ${kindOf(slots,link.to)} 块（第 ${to} 步），不产生设备原文，不是观察块`);
 }
 const fromWrong=from===undefined,toWrong=to===undefined||from!==undefined&&from>to||!slots.steps[to-1]!.output;
 const all=[...meta.steps.keys()],ends=from===undefined?`to 取本条的观察块 id：${listed(observationsFrom(slots,1),MAX_LISTED)}`:`to 取 ${link.from}（第 ${from} 步）之后（含它自己）的观察块 id：${listed(observationsFrom(slots,from),MAX_LISTED)}`;
 const starts=`from 取本条的步骤块 id：${listed(all,MAX_LISTED)}`;
 const quoteRule='locator 仍指向手册里说明它们关系的原文';
 return refusalText({
  what:`因果边必须由已有步骤指向不早于它的原文观察，这一条不是：${faults.join('；')}`,
  seen:shownValue({from:link.from,to:link.to}),
  allowed:[fromWrong?starts:ends],
  also:[...(fromWrong&&toWrong?[ends]:[]),...(fromWrong?[]:[`本条的块 id（按计划顺序）：${listed(all,MAX_LISTED)}`])],
  next:fromWrong&&toWrong?`from 改成本条的块 id，to 改成上面允许的观察块 id（真正检验这条配置的那一个），${quoteRule}`:fromWrong?`from 改成本条的块 id（上面列出的），to 不变，${quoteRule}`:`to 改成上面允许的观察块 id（真正检验这条配置的那一个），${quoteRule}；边的终点必须是观察，不能指向另一条配置，也不能指向排在起点前面的块`,
 });
}
// The edge as a draft writes it: the program slices the words from the locator, and a draft that has quote.text is refused.
const edgeOf=(from:string,to:string):string=>`{"from":"${from}","to":"<${to}>","locator":{"reference":"<引用>","line_range":[<首行>,<末行>]}}`;
// The undo of a device command is written by the program after the last block, so a draft that has it gives a configuration nobody looks at.
const UNDO_BY_PROGRAM='撤销设备配置的命令由程序写在计划末尾，草稿里不写，也没有 cleanup 字段；产品没有声明撤销命令的，写在 manual_cleanup_blocks，cleanup_mode 写 manual';
function missingEdgeText(slots:PlanSlots,meta:BlockMeta,links:Array<{from:string;to:string}>,step:PlanStep,index:number):string{
 const id=String(step.id),later=observationsFrom(slots,index);
 const why=(to:string):string=>{const at=meta.steps.get(to);return at===undefined?'终点不是本条任何步骤块的 id':!slots.steps[at-1]!.output?`终点是 ${kindOf(slots,to)} 块，不是观察块`:'终点排在它前面';};
 const own=links.flatMap((link,at)=>link.from===step.id?[`第 ${at+1} 条（to=${link.to}，${why(link.to)}）不算数`]:[]);
 return refusalText({
  what:`配置块 ${id}（${step.object}.${step.method}，第 ${index} 步）没有因果边指向它之后的观察块`,
  seen:own.length?`block_context.causal_links 里以它为起点的边：${own.join('；')}`:'block_context.causal_links 里没有以它为起点的边',
  allowed:[later.length?`to 取 ${id} 之后（含它自己）的观察块 id：${listed(later,MAX_LISTED)}`:'无，它之后没有观察块'],
  next:later.length?`在 block_context.causal_links 加一条 ${edgeOf(id,'上面允许的一个')}，to 选真正检验这条配置的观察，locator 指向手册里说明这条配置影响该观察的原文；不能从合法 after 推定因果`:`是撤销命令就从草稿里删掉这个块；是要检验的配置，就在它之后安排检验它的观察块，再写 ${edgeOf(id,'那个观察块的 id')}；不能从合法 after 推定因果`,
 });
}
export function blockGraphGaps(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,catalog:unknown,identities:ReadonlyMap<string,ParsedCommandAt>,services?:unknown):AuthorityGap[]{
 const meta=blockMeta(slots);if(!meta)return [];
 const gaps:AuthorityGap[]=[],note=(pointer:string,message:string,refute=false)=>gaps.push({document:'blocks',pointer,message,verdict:refute?'fail':'inconc'});
 const context=slots.block_context;
 if(!context||!Array.isArray(context.preconditions)||!Array.isArray(context.causal_links)||!Array.isArray(context.responders)){note('/block_context','缺显式预置条件、因果边及应答者声明（无预置条件也要写空表）；下一步：模型按作者原文补结构及引文，不猜测不存在预置条件');return gaps;}
 const observations=slots.steps.map((step,index)=>({step,index:index+1})).filter(row=>row.step.output);
 const policy=readCommandPolicy(isRecord(catalog)?catalog.policy:undefined),native=commandDefinitions(catalog);
 const configured=slots.steps.map((step,index)=>({step,index:index+1})).filter(({step,index})=>{
  if(step.cleanup)return false;if(step.block_kind==='CONFIG')return true;
  const entry=runtimeMethod(contract,step.object,step.method),allowed=profile.allowed.find(call=>call.object===step.object&&call.method===step.method);
  return !!entry&&bindArguments(entry,step,`/steps/${index-1}`).values.some(value=>{const identity=identities.get(value.pointer)?.identity;return allowed?.parameters[value.name]==='device_cli'&&identity&&policy&&writesConfigurationOf(policy,native,identity);});
 });
 const last=observations.at(-1),unseen=configured.filter(row=>row.index>(last?.index??0)).map(row=>String(row.step.id));
 if(unseen.length)note('/blocks',refusalText({
  what:`配置块 ${listed(unseen,MAX_LISTED)} 排在最后一次观察之后，没有观察能看到它们的效果`,
  seen:last?`最后一次观察是 ${last.step.id}`:'本条没有观察块',
  also:[UNDO_BY_PROGRAM],
  next:'是撤销命令的块从草稿里删掉；是要检验的配置，就在它之后安排观察块',
 }),true);
 for(const {step,index}of configured)if(!context.causal_links.some((link:any)=>link.from===step.id&&observations.some(row=>row.step.id===link.to&&row.index>=index)))note(step.origin??'/blocks',missingEdgeText(slots,meta,context.causal_links,step,index));
 for(const [index,link]of context.causal_links.entries()){
  const from=meta.steps.get(link.from),to=meta.steps.get(link.to);if(!from||!to||from>to||!slots.steps[to-1].output)note('/block_context/causal_links/'+index,causalEdgeText(slots,meta,link),true);
 }
 for(const [index,pre]of context.preconditions.entries()){
  const target=meta.steps.get(pre.for),at='/block_context/preconditions/'+index;
  if(!TABLE.precondition_states.includes(pre.state)||!target)note(at,'预置条件状态或适用步骤不在声明结构中',true);
  // Decision 228 (SyntheticReference: what the environment cannot prove is disclosed and the case still runs): an unmet precondition is not
  // a gap; the delivery lists it, and the device decides.
  if(pre.state!=='unmet'&&!pre.established_by.length)note(at,'缺验证此 present/absent 预置条件的步骤；下一步：明确引用已安排的观察，不由代码添加配置');
  for(const id of pre.established_by){const source=meta.steps.get(id);if(!source||target&&source>=target)note(at,'预置条件依据步骤必须存在并早于被约束步骤',true);}
 }
 for(const {step}of observations){
  const allowed=profile.allowed.find(call=>call.object===step.object&&call.method===step.method);
  if(!Object.values(allowed?.parameters??{}).includes('host_shell'))continue;
  const matches=context.responders.filter((value:any)=>value.output===step.id);
  if(matches.length!==1){
   const others=matches.length?`；第 ${context.responders.flatMap((value:any,at:number)=>value.output===step.id?[at+1]:[]).join('、')} 条都写了它，只能留一条`:context.responders.length?`；现有应答者的 output 是 ${context.responders.map((value:any)=>quoted(value.output)).join('、')}，没有一条等于这个块的 id`:'';
   note(step.origin??'/blocks',`观察块 ${step.id}（${step.object}.${step.method}）是主机命令的观察，block_context.responders 里要有且只有一条 output 等于 ${quoted(step.id)} 的应答者声明，现在有 ${matches.length} 条${others}；下一步：补上这一条，kind 写 device / fixture / bed_service，未定写 undetermined 及出口`);continue;
  }
  const row=matches[0],at='/block_context/responders/'+context.responders.indexOf(row);
  if(!TABLE.responder_kinds.includes(row.kind))note(at,'应答者类型不在包声明闭集中',true);
  else if(row.kind==='undetermined')note(at,(row.missing??'应答者未定')+'；下一步：'+(row.next_action??'模型检查来源和请求链后补明确应答者'));
  else if(row.kind==='fixture'){const source=meta.steps.get(row.ref),target=meta.steps.get(step.id!);if(!source||!target||source>=target)note(at,'案内 fixture 必须指向本次观察之前已安排的步骤',true);}
  else if(row.kind==='bed_service'){if(!Array.isArray(services))note(at,'缺冻结测试环境服务清单；下一步：补绑定 inventory 后重新验证');else if(!services.some(service=>isRecord(service)&&service.host===row.ref))note(at,'床服务应答者没有冻结服务声明',true);}
 }
 for(const [index,expect]of slots.expects.entries())if(!observations.some(row=>row.step.id===expect.output))note(expect.origin??'/expects/'+index,'断言必须明确指向产生原文的观察，等待和配置不是输出',true);
 gaps.push(...responderOutputGaps(slots,[...new Set(profile.seats.map(seat=>seat.device))]));
 return gaps;
}
