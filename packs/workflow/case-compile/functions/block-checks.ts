// Checks declarations and reference graphs, never evaluates a device response or guesses semantic roles from words.
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {blockMeta,blockPointer,type BlockMeta} from './blocks.ts';
import {LISTED_LIMIT,listed,refusalText,shownValue,type RefusalForm} from './refusal-form.ts';
import {isRecord} from './text.ts';
import type {PlanSlots,PlanStep} from './slots.ts';
import type {RuntimeProfile} from './profile.ts';
import type {AuthorityGap} from './typed-authority.ts';
import {runtimeMethod,type RuntimeContract} from './runtime-contract.ts';
import {bindArguments} from './binding.ts';
import {readCommandPolicy} from './generated/skills/command-tools/command-check/command-policy.ts';
import {commandDefinitions,writesConfigurationOf} from './command-obligations.ts';
import type {ParsedCommandAt} from './plan-commands.ts';
/** The English twins of listed and refusalText. refusal-form.ts gets both beside the Chinese ones; these two lines then go. */
export const listedEnglish=(values:readonly string[],limit:number=LISTED_LIMIT):string=>!values.length?'none':values.slice(0,limit).join(', ')+(values.length>limit?`... (${values.length} total)`:'');
export const refusalEnglish=(form:RefusalForm):string=>[form.what,...(form.place!==undefined?[`place: ${form.place}`]:[]),...(form.seen!==undefined?[`got: ${form.seen}`]:[]),...(form.allowed!==undefined?[`allowed: ${listedEnglish(form.allowed)}`]:[]),...(form.also??[]),`next: ${form.next}`].join('; ');
/** One refusal for its two readers: message for the people on the Hub, english for the model that writes the plan. The English names a step by its place or its id, never by a number: the program puts steps of its own into the plan. */
export interface Told {message:string;english:string}
const say=(message:string,english:string):Told=>({message,english}),UNSAID=say('','');
const refusal=(chinese:RefusalForm,english:RefusalForm):Told=>say(refusalText(chinese),refusalEnglish(english));
const MAX_LISTED=32;
const CAPTURE_HANDLE_RE=/^[A-Za-z][A-Za-z0-9_-]*$/;
const quoted=(value:unknown):string=>JSON.stringify(value)??String(value);
const placeOf=(slots:PlanSlots,step:number):string=>blockPointer(slots,`/steps/${step}`);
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
    english:`the handle of ${step.object}.${step.method} is ${rawHandle===undefined?'missing':shownValue(rawHandle)}; allowed: an identifier that matches ^[A-Za-z][A-Za-z0-9_-]*$`,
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
     english:`the capture session handle=${shownValue(rawHandle)} of ${step.object} was started at ${placeOf(slots,prior.stepIndex)} and is still open: capture_start cannot start it again`,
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
     english:`the capture session handle=${shownValue(rawHandle)} of ${step.object} is not open (no capture_start has started it, or it is already closed): capture_stop cannot be called`,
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
   english:`the capture session handle=${shownValue(open.handle)} that ${open.object} starts at ${placeOf(slots,open.stepIndex)} is still open at the end of the plan: no capture_stop closes it`,
  });
 }
 return gaps;
}
export const observationIds=(slots:PlanSlots):string[]=>slots.steps.flatMap(step=>step.output&&step.id!==undefined?[step.id]:[]);
export function responderOutputGaps(slots:PlanSlots,seats:readonly string[]=[]):AuthorityGap[]{
 const meta=blockMeta(slots),rows=slots.block_context?.responders;if(!meta||!Array.isArray(rows))return [];
 const ids=observationIds(slots),shown=ids.slice(0,MAX_LISTED),cut=ids.length>MAX_LISTED;
 const listed=ids.length?say(shown.join('、')+(cut?`…（共 ${ids.length} 个，完整集合见结构化结果）`:''),shown.join(', ')+(cut?`... (${ids.length} total, all of them in allowed_output_ids)`:'')):say('没有观察块','there is none');
 const kindOf=(id:string):string=>String(slots.blocks.find(block=>block.id===id)?.kind);
 return rows.flatMap((row:any,index:number)=>{
  const value=row?.output;if(typeof value==='string'&&ids.includes(value))return [];
  const saved=typeof value==='string'?meta.registers.get(value):undefined,expected=saved&&!saved.cell&&ids.includes(saved.block)?saved.block:undefined;
  const named=typeof value==='string'&&meta.steps.has(value)?value:undefined;
  const why=expected!==undefined?say(`；它是观察块 ${expected} 的保存名，应填块 id ${expected}`,`; ${quoted(value)} is the name that the observation block ${expected} saves its text under: write the id of the block, ${expected}`)
   :saved?.cell?say(`；它是块 ${saved.block}（${kindOf(saved.block)}）保存的单格，不是观察块`,`; ${quoted(value)} is the cell that the block ${saved.block} (${kindOf(saved.block)}) saves, no observation block`)
   :named!==undefined?say(`；它是块 ${named}（${kindOf(named)}）的 id，但该块不产生设备原文，不是观察块`,`; ${named} is a ${kindOf(named)} block, which returns no device output and is no observation block`):UNSAID;
  const ref=row?.kind==='device'&&seats.length&&!seats.includes(row.ref)?say(`；另外 kind=device 的 ref 要填冻结设备座位（${seats.join('、')}），这一条的 ref 是 ${quoted(row.ref)}`,`; besides, the ref of kind=device is one of the frozen device seats (${seats.join(', ')}), and here it is ${quoted(row.ref)}`):UNSAID;
  return [{document:'blocks',pointer:`/block_context/responders/${index}/output`,verdict:'fail' as const,requested_output:value,allowed_output_ids:ids,...(expected!==undefined?{expected_output:expected}:{}),message:`应答者 output 写的是 ${quoted(value)}，它不是本条任何观察块的 id；output 要填产生设备原文的观察块的 id，不是保存名或设备名；本条的观察块 id：${listed.message}${why.message}${ref.message}；不自动改写计划`,
   english:`the \`output\` of this responder is ${quoted(value)}, the id of no observation block of this plan. It takes the id of a block that returns device output, not a saved name and not the name of a device; the observation blocks of this plan: ${listed.english}${why.english}${ref.english}; the program does not rewrite the plan`}];
 });
}
const observationsFrom=(slots:PlanSlots,position:number):string[]=>slots.steps.flatMap((step,index)=>step.output&&step.id!==undefined&&index+1>=position?[step.id]:[]);
const kindOf=(slots:PlanSlots,id:string):string=>String(slots.blocks.find(block=>block.id===id)?.kind);
function causalEdgeText(slots:PlanSlots,meta:BlockMeta,link:{from:string;to:string}):Told{
 const from=meta.steps.get(link.from),to=meta.steps.get(link.to),faults:Told[]=[];
 const hint=(value:string):Told=>{const saved=meta.registers.get(value);return saved===undefined?UNSAID:saved.cell?say(`；它是块 ${saved.block}（${kindOf(slots,saved.block)}）保存的单格，不是块 id`,` (it is the cell that the block ${saved.block} (${kindOf(slots,saved.block)}) saves, not the id of a block)`):say(`；它是块 ${saved.block} 保存的名字，块 id 是 ${saved.block}`,` (it is the name that the block ${saved.block} saves its text under; the id of the block is ${saved.block})`);};
 const unknown=(field:'from'|'to',end:string):void=>{const known=hint(link[field]);faults.push(say(`${end} ${field} 写的是 ${quoted(link[field])}，它不是本条任何步骤块的 id${known.message}`,`\`${field}\` is ${quoted(link[field])}, the id of no step block of this plan${known.english}`));};
 if(from===undefined)unknown('from','起点');
 if(to===undefined)unknown('to','终点');
 else{
  if(from!==undefined&&from>to)faults.push(say(`终点 ${link.to}（第 ${to} 步）排在起点 ${link.from}（第 ${from} 步）之前，边只能指向不早于起点的观察`,`\`to\` is ${link.to}, which stands before \`from\` (${link.from}), and a link only goes to an observation at or after its \`from\``));
  if(!slots.steps[to-1]!.output)faults.push(say(`终点 ${link.to} 是 ${kindOf(slots,link.to)} 块（第 ${to} 步），不产生设备原文，不是观察块`,`\`to\` is ${link.to}, a ${kindOf(slots,link.to)} block, which returns no device output and is no observation block`));
 }
 const fromWrong=from===undefined,toWrong=to===undefined||from!==undefined&&from>to||!slots.steps[to-1]!.output;
 const all=[...meta.steps.keys()],after=observationsFrom(slots,from??1);
 const ends=from===undefined?say(`to 取本条的观察块 id：${listed(after,MAX_LISTED)}`,`\`to\` is the id of an observation block of this plan: ${listedEnglish(after,MAX_LISTED)}`):say(`to 取 ${link.from}（第 ${from} 步）之后（含它自己）的观察块 id：${listed(after,MAX_LISTED)}`,`\`to\` is the id of an observation block at or after ${link.from}: ${listedEnglish(after,MAX_LISTED)}`);
 const starts=say(`from 取本条的步骤块 id：${listed(all,MAX_LISTED)}`,`\`from\` is the id of a step block of this plan: ${listedEnglish(all,MAX_LISTED)}`);
 const quoteRule=say('locator 仍指向手册里说明它们关系的原文','`locator` still names the words of the manual that state how the two are related');
 const next=fromWrong&&toWrong?say(`from 改成本条的块 id，to 改成上面允许的观察块 id（真正检验这条配置的那一个），${quoteRule.message}`,`change \`from\` to the id of a block of this plan, and \`to\` to the allowed observation block that really tests this configuration; ${quoteRule.english}`)
  :fromWrong?say(`from 改成本条的块 id（上面列出的），to 不变，${quoteRule.message}`,`change \`from\` to the id of a block of this plan (listed above) and leave \`to\` as it is; ${quoteRule.english}`)
  :say(`to 改成上面允许的观察块 id（真正检验这条配置的那一个），${quoteRule.message}；边的终点必须是观察，不能指向另一条配置，也不能指向排在起点前面的块`,`change \`to\` to the allowed observation block that really tests this configuration; ${quoteRule.english}. The end of a link is an observation: not another configuration, and not a block before its \`from\``);
 const form=(language:keyof Told,what:string,blocks:string,comma:string):RefusalForm=>({
  what:what+faults.map(fault=>fault[language]).join(comma),
  seen:shownValue({from:link.from,to:link.to}),
  allowed:[(fromWrong?starts:ends)[language]],
  also:[...(fromWrong&&toWrong?[ends[language]]:[]),...(fromWrong?[]:[blocks])],
  next:next[language],
 });
 return refusal(form('message','因果边必须由已有步骤指向不早于它的原文观察，这一条不是：',`本条的块 id（按计划顺序）：${listed(all,MAX_LISTED)}`,'；'),
  form('english','a causal link goes from a step of the plan to an observation of raw output at or after it, and this one does not: ',`The ids of the blocks of this plan, in its order: ${listedEnglish(all,MAX_LISTED)}`,'; '));
}
// The edge as a draft writes it: the program slices the words from the locator, and a draft that has quote.text is refused.
const edgeOf=(from:string,to:Told):Told=>say(`{"from":"${from}","to":"<${to.message}>","locator":{"reference":"<引用>","line_range":[<首行>,<末行>]}}`,`{"from":"${from}","to":"<${to.english}>","locator":{"reference":"<reference>","line_range":[<first line>,<last line>]}}`);
// The undo of a device command is written by the program after the last block, so a draft that has it gives a configuration nobody looks at.
const UNDO_BY_PROGRAM=say('撤销设备配置的命令由程序写在计划末尾，草稿里不写，也没有 cleanup 字段；产品没有声明撤销命令的，写在 manual_cleanup_blocks，cleanup_mode 写 manual','The program writes the commands that undo a device configuration at the end of the plan: a draft has none of them and no `cleanup` field; an undo that the product does not declare goes into manual_cleanup_blocks, with cleanup_mode manual');
function missingEdgeText(slots:PlanSlots,meta:BlockMeta,links:Array<{from:string;to:string}>,step:PlanStep,index:number):Told{
 const id=String(step.id),later=observationsFrom(slots,index),call=`${step.object}.${step.method}`;
 const why=(to:string):Told=>{const at=meta.steps.get(to);return at===undefined?say('终点不是本条任何步骤块的 id','its end is the id of no step block of this plan'):!slots.steps[at-1]!.output?say(`终点是 ${kindOf(slots,to)} 块，不是观察块`,`its end is a ${kindOf(slots,to)} block, no observation block`):say('终点排在它前面','its end stands before it');};
 const own=links.flatMap((link,at)=>{if(link.from!==step.id)return [];const fault=why(link.to);return [say(`第 ${at+1} 条（to=${link.to}，${fault.message}）不算数`,`/block_context/causal_links/${at} (to=${quoted(link.to)}: ${fault.english}) does not count`)];});
 const edge=edgeOf(id,later.length?say('上面允许的一个','an allowed one of the above'):say('那个观察块的 id','the id of that observation block'));
 return refusal({
  what:`配置块 ${id}（${call}，第 ${index} 步）没有因果边指向它之后的观察块`,
  seen:own.length?`block_context.causal_links 里以它为起点的边：${own.map(row=>row.message).join('；')}`:'block_context.causal_links 里没有以它为起点的边',
  allowed:[later.length?`to 取 ${id} 之后（含它自己）的观察块 id：${listed(later,MAX_LISTED)}`:'无，它之后没有观察块'],
  next:later.length?`在 block_context.causal_links 加一条 ${edge.message}，to 选真正检验这条配置的观察，locator 指向手册里说明这条配置影响该观察的原文；不能从合法 after 推定因果`:`是撤销命令就从草稿里删掉这个块；是要检验的配置，就在它之后安排检验它的观察块，再写 ${edge.message}；不能从合法 after 推定因果`,
 },{
  what:`no causal link goes from the configuration block ${id} (${call}) to an observation block after it`,
  seen:own.length?`the links from it in block_context.causal_links: ${own.map(row=>row.english).join('; ')}`:'no link from it in block_context.causal_links',
  allowed:[later.length?`\`to\` is the id of an observation block at or after ${id}: ${listedEnglish(later,MAX_LISTED)}`:'none, no observation block stands after it'],
  next:later.length?`add ${edge.english} to block_context.causal_links: \`to\` is the observation that really tests this configuration, and \`locator\` names the words of the manual that say the configuration affects it. A valid \`after\` is no proof of a cause`:`where this block is an undo command, remove it from the draft; where it is a configuration to test, put an observation block that tests it after it, and then write ${edge.english}. A valid \`after\` is no proof of a cause`,
 });
}
export function blockGraphGaps(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,catalog:unknown,identities:ReadonlyMap<string,ParsedCommandAt>,services?:unknown):AuthorityGap[]{
 const meta=blockMeta(slots);if(!meta)return [];
 const gaps:AuthorityGap[]=[],note=(pointer:string,message:string,english:string,refute=false)=>gaps.push({document:'blocks',pointer,message,english,verdict:refute?'fail':'inconc'}),tell=(pointer:string,said:Told,refute=false)=>note(pointer,said.message,said.english,refute);
 const context=slots.block_context;
 if(!context||!Array.isArray(context.preconditions)||!Array.isArray(context.causal_links)||!Array.isArray(context.responders)){note('/block_context','缺显式预置条件、因果边及应答者声明（无预置条件也要写空表）；下一步：模型按作者原文补结构及引文，不猜测不存在预置条件','the plan does not declare its preconditions, causal_links and responders (preconditions is an empty list where there are none). Next: add them with their quotes from the text of the author. Do not guess that there are no preconditions');return gaps;}
 const observations=slots.steps.map((step,index)=>({step,index:index+1})).filter(row=>row.step.output);
 const policy=readCommandPolicy(isRecord(catalog)?catalog.policy:undefined),native=commandDefinitions(catalog);
 const configured=slots.steps.map((step,index)=>({step,index:index+1})).filter(({step,index})=>{
  if(step.cleanup)return false;if(step.block_kind==='CONFIG')return true;
  const entry=runtimeMethod(contract,step.object,step.method),allowed=profile.allowed.find(call=>call.object===step.object&&call.method===step.method);
  return !!entry&&bindArguments(entry,step,`/steps/${index-1}`).values.some(value=>{const identity=identities.get(value.pointer)?.identity;return allowed?.parameters[value.name]==='device_cli'&&identity&&policy&&writesConfigurationOf(policy,native,identity);});
 });
 const last=observations.at(-1),unseen=configured.filter(row=>row.index>(last?.index??0)).map(row=>String(row.step.id));
 if(unseen.length)tell('/blocks',refusal({
  what:`配置块 ${listed(unseen,MAX_LISTED)} 排在最后一次观察之后，没有观察能看到它们的效果`,
  seen:last?`最后一次观察是 ${last.step.id}`:'本条没有观察块',
  also:[UNDO_BY_PROGRAM.message],
  next:'是撤销命令的块从草稿里删掉；是要检验的配置，就在它之后安排观察块',
 },{
  what:`no observation sees what these configuration blocks do, because they stand after the last one: ${listedEnglish(unseen,MAX_LISTED)}`,
  seen:last?`${last.step.id} as the last observation`:'no observation block in this plan',
  also:[UNDO_BY_PROGRAM.english],
  next:'where a block is an undo command, remove it from the draft; where it is a configuration to test, put an observation block after it',
 }),true);
 for(const {step,index}of configured)if(!context.causal_links.some((link:any)=>link.from===step.id&&observations.some(row=>row.step.id===link.to&&row.index>=index)))tell(step.origin??'/blocks',missingEdgeText(slots,meta,context.causal_links,step,index));
 for(const [index,link]of context.causal_links.entries()){
  const from=meta.steps.get(link.from),to=meta.steps.get(link.to);if(!from||!to||from>to||!slots.steps[to-1].output)tell('/block_context/causal_links/'+index,causalEdgeText(slots,meta,link),true);
 }
 for(const [index,pre]of context.preconditions.entries()){
  const target=meta.steps.get(pre.for),at='/block_context/preconditions/'+index;
  if(!TABLE.precondition_states.includes(pre.state)||!target)note(at,'预置条件状态或适用步骤不在声明结构中','the `state` of this precondition is none of the declared ones, or its `for` is the id of no step block of this plan',true);
  // Decision 228 (SyntheticReference: what the environment cannot prove is disclosed and the case still runs): an unmet precondition is not
  // a gap; the delivery lists it, and the device decides.
  if(pre.state!=='unmet'&&!pre.established_by.length)note(at,'缺验证此 present/absent 预置条件的步骤；下一步：明确引用已安排的观察，不由代码添加配置','established_by names no step that verifies this present/absent precondition. Next: name an observation that the plan has. The program adds no configuration');
  for(const id of pre.established_by){const source=meta.steps.get(id);if(!source||target&&source>=target)note(at,'预置条件依据步骤必须存在并早于被约束步骤','a step in established_by has to exist and to stand before the step that `for` names',true);}
 }
 for(const {step}of observations){
  const allowed=profile.allowed.find(call=>call.object===step.object&&call.method===step.method);
  if(!Object.values(allowed?.parameters??{}).includes('host_shell'))continue;
  const matches=context.responders.filter((value:any)=>value.output===step.id);
  if(matches.length!==1){
   const rows:number[]=context.responders.flatMap((value:any,at:number)=>value.output===step.id?[at]:[]),outputs:string[]=context.responders.map((value:any)=>quoted(value.output));
   const others=matches.length?say(`；第 ${rows.map(at=>at+1).join('、')} 条都写了它，只能留一条`,`: ${rows.map(at=>`/block_context/responders/${at}`).join(', ')} all name it, and only one may stay`):outputs.length?say(`；现有应答者的 output 是 ${outputs.join('、')}，没有一条等于这个块的 id`,`; the outputs of the responders there are ${outputs.join(', ')}, and none is the id of this block`):UNSAID;
   note(step.origin??'/blocks',`观察块 ${step.id}（${step.object}.${step.method}）是主机命令的观察，block_context.responders 里要有且只有一条 output 等于 ${quoted(step.id)} 的应答者声明，现在有 ${matches.length} 条${others.message}；下一步：补上这一条，kind 写 device / fixture / bed_service，未定写 undetermined 及出口`,
    `the observation block ${step.id} (${step.object}.${step.method}) observes with a host command, and block_context.responders needs one and only one responder whose \`output\` is ${quoted(step.id)}: there are ${matches.length}${others.english}. Next: give this one, with \`kind\` device / fixture / bed_service, or undetermined with its \`missing\` and next_action`);continue;
  }
  const row=matches[0],at='/block_context/responders/'+context.responders.indexOf(row);
  if(!TABLE.responder_kinds.includes(row.kind))note(at,'应答者类型不在包声明闭集中','the `kind` of this responder is not in the closed set that the pack declares',true);
  else if(row.kind==='undetermined')note(at,(row.missing??'应答者未定')+'；下一步：'+(row.next_action??'模型检查来源和请求链后补明确应答者'),`the responder is undetermined${row.missing==null?'':`: ${quoted(row.missing)}`}. Next: ${row.next_action==null?'check the sources and the request chain, then name the responder':quoted(row.next_action)}`);
  else if(row.kind==='fixture'){const source=meta.steps.get(row.ref),target=meta.steps.get(step.id!);if(!source||!target||source>=target)note(at,'案内 fixture 必须指向本次观察之前已安排的步骤','the `ref` of a fixture is the id of a step of this plan that stands before this observation',true);}
  else if(row.kind==='bed_service'){if(!Array.isArray(services))note(at,'缺冻结测试环境服务清单；下一步：补绑定 inventory 后重新验证','the frozen list of the services of the test environment is missing. Next: bind the inventory, then check again');else if(!services.some(service=>isRecord(service)&&service.host===row.ref))note(at,'床服务应答者没有冻结服务声明','the `ref` of this bed_service is the host of no service that the frozen inventory declares',true);}
 }
 for(const [index,expect]of slots.expects.entries())if(!observations.some(row=>row.step.id===expect.output))note(expect.origin??'/expects/'+index,'断言必须明确指向产生原文的观察，等待和配置不是输出','an assertion names an observation that returns raw output; a wait or a configuration is no output',true);
 gaps.push(...responderOutputGaps(slots,[...new Set(profile.seats.map(seat=>seat.device))]));
 return gaps;
}
