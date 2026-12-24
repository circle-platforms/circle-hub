// Explicit runner declarations, never method-name heuristics or inspection of device output.
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {isRecord} from './text.ts';
import {sourceDocument,runtimeMethod,type RuntimeContract,type RuntimeEntry} from './runtime-contract.ts';
import type {RuntimeProfile,AllowedCall} from './profile.ts';
import {STEP_OPS,type PlanSlots,type PlanExpect,type PlanStep} from './slots.ts';
import type {AuthorityGap} from './typed-authority.ts';
import {blockMeta,escapedLiteral} from './blocks.ts';
import {cellInput} from './cell-selection.ts';
import {cellMethod} from './cell-method.ts';
import {bindArguments} from './binding.ts';
import {isNumberOp,numberCheck,numberPattern} from './number-check.ts';
export function runtimeBlocks(contract:RuntimeContract):Record<string,any>|null{
 const document=sourceDocument(contract),runtime=isRecord(document?.runtime)?document.runtime:{};
 return isRecord(runtime.block_model)&&runtime.block_model.schema===TABLE.runtime_schema?runtime.block_model:null;
}
export function commandEchoIsolated(contract:RuntimeContract,object:string,method:string):boolean{
 const cap=runtimeBlocks(contract),outputs=Array.isArray(cap?.output_methods)?cap.output_methods:[];
 return outputs.some((row:unknown)=>isRecord(row)&&row.object===object&&row.method===method&&row.command_echo===false);
}
const ECHOED_ROLES=['device_cli','host_shell','device_readonly_shell'];
type Searched=Pick<PlanExpect,'text'|'operator'|'min'|'max'>&{op?:string};
/** What the executor searches for where it searches with a pattern: the text of a check with its signs escaped, and beside it the number that the check asks for. */
export function searchPattern(expect:Searched):string{const text=escapedLiteral(expect.text),number=numberCheck(expect);return number?numberPattern(number,text):text;}
/** How often a pattern stands in a text as the executor counts it, with re.findall over the whole output: one behind the other, none over another. */
export const timesFound=(text:string,pattern:string):number=>text.match(new RegExp(pattern,'g'))?.length??0;
/** How often the command of a step holds what a check looks for: the output of the step begins with the echo of the command, and the check finds it there too. 0 for a call whose output has no echo. */
export function timesInCommand(contract:RuntimeContract,profile:RuntimeProfile,step:PlanStep,expect:Searched):number{
 const entry=runtimeMethod(contract,step.object,step.method),call=profile.allowed.find(row=>row.object===step.object&&row.method===step.method);
 if(!entry||!call||commandEchoIsolated(contract,step.object,step.method))return 0;
 const pattern=searchPattern(expect);
 return bindArguments(entry,step,'').values.reduce((sum,value)=>sum+(ECHOED_ROLES.includes(call.parameters[value.name])?timesFound(String(value.value),pattern):0),0);
}
export interface AssertionTarget {call:AllowedCall;entry:RuntimeEntry;matching:string}
export function declaredLiteralMatching(contract:RuntimeContract,call:Pick<AllowedCall,'object'|'method'>):string{
 const block=runtimeBlocks(contract),rows=isRecord(block)&&Array.isArray(block.operators)?block.operators:[];
 const row=rows.find((item:any)=>isRecord(item)&&item.object===call.object&&item.method===call.method&&item.expected==='literal');
 return isRecord(row)&&typeof row.matching==='string'&&TABLE.matching_modes.includes(row.matching)&&row.matching!=='exact_text'?row.matching:'literal';
}
type Row={[name:string]:any};
/** What an executor can do with a kept value: take the expected text of a check from it (column H), and compare two of them (column I has the other). */
const keptValues=(block:Row):{expected:boolean;compared:boolean}=>({expected:block.checkpoint_expected_register===true,compared:block.checkpoint_expected_register===true&&block.checkpoint_result_register===true});
/** The op of a contract that carries out an op of a plan. A contract has none for the number beside a text: the program makes the pattern, and the op that finds a text searches with it. */
const carrier=(op:string):string=>{const row=TABLE.assertion_ops.find(row=>row.op===op);return row&&'carried_by'in row&&row.carried_by||op;};
/** The one way in which a contract maps an op with a text, or with a kept value, to a method. Null where it has none, more than one, or one that does not match as the op says. */
function operatorRow(block:Row,op:string,source:'literal'|'register'):Row|null{
 const by=carrier(op),rows=Array.isArray(block.operators)?block.operators.filter((row:unknown)=>isRecord(row)&&row.op===by&&row.expected===source):[],row=rows.length===1?rows[0]:null;
 // Only a method that searches with a pattern can be given one, and a kept value is none.
 if(by!==op&&(source==='register'||row?.matching!=='escaped_literal'))return null;
 return row&&TABLE.matching_modes.includes(row.matching)&&!(source==='register'&&row.matching==='escaped_literal')&&(op==='equals')===(row.matching==='exact_text')?row:null;
}
const differsRow=(block:Row):Row|null=>isRecord(block.differs)&&block.differs.matching==='exact_text'?block.differs:null;
/**
 * The checks of a plan in blocks that an executor carries out, with a text (literal) and with a kept value, and the relations it tells between two kept values: what the
 * self-check takes, for the look-up and the task that say it beforehand. allowed: the calls that the profile of the run opens; a check whose method is not among them is not carried out.
 */
export interface BlockChecks {literal:Array<{op:string;matching:string}>;kept:Array<{op:string;matching:string}>;relations:string[]}
export function blockChecks(block:Row,countsRun:boolean,allowed:readonly unknown[]):BlockChecks{
 const open=(row:Row|null):Row|null=>row&&allowed.some(call=>isRecord(call)&&call.object===row.object&&call.method===row.method)?row:null;
 const of=(source:'literal'|'register')=>TABLE.assertion_ops.flatMap(({op})=>{const row=open(operatorRow(block,op,source));return row&&(op!=='found_times'||countsRun)?[{op,matching:String(row.matching)}]:[];});
 // An EXPECT_FROM that says found is read as abs_found (blocks.ts): a kept value is no pattern. It has no place for a count.
 const values=keptValues(block),kept=values.expected?of('register').filter(row=>row.op!=='found'&&row.op!=='found_times'):[],same=kept.find(row=>row.op==='abs_found');
 return {literal:of('literal'),kept:same?[{...same,op:'found'},...kept]:kept,relations:values.compared?[...(same?['same']:[]),...(open(differsRow(block))?['differs']:[])]:[]};
}
export function assertionTarget(contract:RuntimeContract,profile:RuntimeProfile,expect?:PlanExpect):AssertionTarget|null{
 const calls=profile.allowed.filter(call=>Object.values(call.parameters).includes('literal_assertion'));
 const operator=expect?.operator??expect?.op;
 if(!expect||!operator){const declaration=runtimeBlocks(contract)?.default_assertion;const found=isRecord(declaration)&&(profile.block_model===true||calls.length>1)?calls.filter(call=>call.object===declaration.object&&call.method===declaration.method):calls;const call=found.length===1?found[0]:null;const entry=call?runtimeMethod(contract,call.object,call.method):null;return call&&entry?{call,entry,matching:declaredLiteralMatching(contract,call)}:null;}
 const block=runtimeBlocks(contract);if(!block||expect?.operator!==undefined&&profile.block_model!==true)return null;
 const row=expect.comparison==='differs'?differsRow(block):operatorRow(block,operator,expect.register?'register':'literal');
 if(!row)return null;
 const call=calls.find(call=>call.object===row.object&&call.method===row.method),entry=call?runtimeMethod(contract,call.object,call.method):null;
 return call&&entry?{call,entry,matching:row.matching}:null;
}
const COUNT_ROLE='checkpoint_count';
/** Whether the method of a check takes a count of its own, in column I. */
const countsIn=({call,entry}:AssertionTarget):boolean=>{const name=Object.keys(call.parameters).find(name=>call.parameters[name]===COUNT_ROLE);return name!==undefined&&entry.authority?.parameters[name]?.role===COUNT_ROLE;};
export const foundTimes=(contract:RuntimeContract):boolean=>{const document=sourceDocument(contract);return isRecord(document?.runtime)&&document.runtime.found_times_supported===true;};
/** The ops that an entry of expects can have with this executor. Without an op the text is found. */
export const stepOps=(contract:RuntimeContract,profile:RuntimeProfile):string[]=>STEP_OPS.filter(op=>{const target=assertionTarget(contract,profile,{op,text:'',quote:{reference:'',text:''},after:1});return target!==null&&(op!=='found_times'||foundTimes(contract)&&countsIn(target));});
export function assertionCells(expect:PlanExpect,target:AssertionTarget):{g:string;h:string;i:string}{
 return {g:expect.register?'':target.matching==='escaped_literal'?searchPattern(expect):expect.text,h:expect.register??'',i:expect.count!==undefined?String(expect.count):expect.actual_register??''};
}
export function blockRuntimeGaps(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,catalog?:unknown):AuthorityGap[]{
 const meta=blockMeta(slots);if(!meta)return [];
 const gaps:AuthorityGap[]=[],note=(pointer:string,message:string,english:string,refute=false)=>gaps.push({document:'blocks',pointer,message,english,verdict:refute?'fail':'inconc'});
 for(const row of meta.deferred)note(row.pointer,row.missing+'；下一步：'+row.next_action,row.english);
 if(gaps.length)return gaps;
 const cap=runtimeBlocks(contract),document=sourceDocument(contract),runtime=isRecord(document?.runtime)?document.runtime:{};
 if(profile.block_model!==true||!cap){note('/blocks','缺已发布 block-runtime 能力及 profile 的显式启用；下一步：执行器维护者只读检查实现、补声明并重新发布合约/profile，不能改冻结输入绕过','blocks need a block-runtime that the runner contract publishes and the profile enables, and that is missing. Next: the maintainer of the executor checks the implementation without changing it, adds the declaration and publishes the contract and the profile again. Editing the frozen inputs is no way around this');return gaps;}
 const outputs=Array.isArray(cap.output_methods)?cap.output_methods:[];
 let obsGap=false;const noteObs=(pointer:string,message:string,english:string)=>{obsGap=true;note(pointer,message,english);};
 for(const [index,step]of slots.steps.entries()){
  const at=step.origin??'/steps/'+index,call=profile.allowed.find(value=>value.object===step.object&&value.method===step.method);
  if(step.output&&!outputs.some((row:any)=>isRecord(row)&&row.object===step.object&&row.method===step.method&&row.output===TABLE.raw_output))noteObs(at,'缺该调用产生完整原文输出的执行器声明；下一步：维护者补 output_methods 后重新发布，不从方法名猜输出','the runner contract does not declare that this call returns its whole raw output. Next: the maintainer adds it to output_methods and publishes again. The output is not guessed from the name of a method');
  if(step.save_as&&(contract.objects.includes(step.save_as)||Array.isArray(cap.reserved_registers)&&cap.reserved_registers.includes(step.save_as)))note(at,'捕获寄存器与执行器对象或保留命名冲突','the capture register has the name of an object of the executor or one of its reserved names',true);
  if(step.save_as&&!Array.isArray(cap.reserved_registers))noteObs(at,'缺执行器保留寄存器闭集；下一步：维护者按实现声明完整命名空间，不按前缀猜测','the runner contract does not declare the closed set of its reserved registers. Next: the maintainer declares the whole name space as it is implemented. It is not guessed by a prefix');
  if(step.save_as&&cap.capture_registers!==true)noteObs(at,'缺 H 列原文捕获能力；下一步：执行器维护者实现并声明 capture_registers 后新建运行','the executor cannot capture raw output in column H. Next: the maintainer of the executor implements and declares capture_registers, then a new run is started');
  if(cellInput(step)&&cap.cell_inputs!==true)noteObs(at,'缺普通单格输入的执行器声明；下一步：发布新取格入口对应的执行器规则','the runner contract does not declare that an ordinary call takes a single cell as its input. Next: publish the runner contract of the new entry for cells');
  // The Hub works out again which cell a command of a managed session was given, from a proof that names a separator (hub/dispatch/execution-context.ts).
  const cell=call?.parameters.context==='execution_context'&&step.input_register!==undefined?meta.registers.get(step.input_register):undefined;
  if(cell?.cell&&slots.blocks.some(block=>block.id===cell.block&&block.table?.format==='blanks'))note(at,'受管会话里的命令不能用按空白分列取出的格：Hub 要从会话返回的设备输出里重新算出这一格，检查时只认分隔符','a command of a managed session cannot take a cell that was cut at blanks: the Hub works the cell out again from the output of the session, and it can do so with a separator only',true);
  const selector=Array.isArray(cap.cell_methods)&&cap.cell_methods.some((row:unknown)=>isRecord(row)&&row.object===step.object&&row.method===step.method);
  if(step.block_kind==='SELECT_CELL'){
   const method=cellMethod(contract,step.object,step.method);
   if(!method)noteObs(at,'取格方法、参数角色与类型或单格返回没有由本次执行器规则明确登记','the runner contract of this run does not register this cell method, the roles and types of its parameters, or that it returns a single cell');
   else if(call&&Object.entries(method.parameters).some(([name,role])=>call.parameters[name]!==role))note(at,'取格参数的角色与执行器声明不符','the role of a parameter of the cell method is not the one that the executor declares',true);
  }else if(selector)note(at,'取格方法只能用于 SELECT_CELL','a cell method is used in a SELECT_CELL block only',true);
  if(step.block_kind==='SLEEP'&&(!call||!Object.values(call.parameters).length||Object.values(call.parameters).some(role=>role!=='wait')))note(at,'SLEEP 必须精确对应本轮允许的 wait 调用','the call of a SLEEP block has to be exactly a wait call that this run allows',true);
  if(step.restore_for!==undefined){
   const registrations=Array.isArray(cap.restore_methods)?cap.restore_methods:[],registration=registrations.find((row:any)=>isRecord(row)&&row.object===step.object&&row.method===step.method);
   const entry=runtimeMethod(contract,step.object,step.method),name=entry?.parameters.find(parameter=>parameter.kind==='positional_only'||parameter.kind==='positional_or_keyword')?.name;
   if(!registration||registration.raw_input!==true||registration.complete_command_parse!==true||registration.role_checks!==true||registration.effect_scope_checks!==true||cap.restore_registers!==true)note(at,'缺捕获还原的发送前完整语法、参数角色与效果范围守卫；下一步：执行器维护者实现 guarded restore 并发布原合约，不用普通命令调用插入未知原文','the executor has no guard that checks the whole syntax, the roles of the parameters and the scope of the effect before a captured text is sent back. Next: the maintainer of the executor implements a guarded restore and publishes the contract. An unknown text is not put into an ordinary command call');
   else if(!entry?.authority||!name||call?.parameters[name]!==TABLE.restore_role||entry.authority.parameters[name]?.role!==TABLE.restore_role||!entry.authority.effects.some(effect=>effect.command_scope?.length))note(at,'捕获还原方法没有独立的 captured_restore 角色与闭集命令范围','the restore method has no captured_restore role of its own with a closed scope of commands',true);
   else if(typeof registration.root_parameter!=='string'||!isRecord(catalog)||typeof catalog.root!=='string')note(at,'缺守卫方法的锁根参数声明或锁定目录；下一步：维护者补 root_parameter 并重新绑定目录','the guard method declares no parameter for the locked root, or the locked command tree is missing. Next: the maintainer adds root_parameter and binds the command tree again');
   else if(Object.hasOwn(step.keywords,registration.root_parameter)&&step.keywords[registration.root_parameter]!==catalog.root)note(at,'捕获还原的守卫没有绑定本次冻结命令树根','the guard of this restore is not bound to the root of the command tree that this run froze',true);
   const target=slots.steps[(step.restore_for??0)-1];if(!target||target.cleanup||target.object!==step.object||!profile.allowed.some(call=>call.object===target.object&&call.method===target.method&&Object.values(call.parameters).includes('device_cli')))note(at,'恢复必须指向本设备的业务配置，不能指等待、观察或别的设备','a restore has to name a configuration of the same device in the body of the plan, not a wait, an observation or another device',true);
  }
 }
 if(obsGap){
  const cellMethods=Array.isArray(cap.cell_methods)?cap.cell_methods.filter((row:unknown):row is Record<string,unknown>=>isRecord(row)&&typeof row.object==='string'&&typeof row.method==='string'):[];
  if(cap.cell_inputs!==true&&cellMethods.length===0)note('/blocks','本次执行器规则未登记取格（无 cell_inputs / cell_methods）；不要改用 SELECT_CELL 或 input_register 绕过；要单格回填须等维护者发布取格入口后再开新运行','the runner contract of this run registers no cells (neither cell_inputs nor cell_methods). Do not turn to SELECT_CELL or input_register to get around this: a cell as input needs the maintainer to publish the entry for cells, and then a new run');
  else{
   const names=cellMethods.map(row=>`${row.object}.${row.method}`),declared=cap.cell_inputs===true;
   note('/blocks',`本次执行器规则取格登记：cell_inputs=${declared?'已声明':'未声明'}；已登记 cell_methods：${names.length?names.join('、'):'无'}`,`what the runner contract of this run registers for cells: cell_inputs=${declared?'declared':'not declared'}; cell_methods: ${names.length?names.join(', '):'none'}`);
  }
 }
 const able=blockChecks(cap,runtime.found_times_supported===true,profile.allowed);
 for(const [index,expect]of slots.expects.entries()){
  const at=expect.origin??'/expects/'+index;
  if(runtime.checkpoint_two_argument!==true)note(at,'缺 checkpoint_two_argument=true 的显式能力；下一步：执行器维护者检查检查点参数及原文来源后发布，不默认开放','the runner contract does not state checkpoint_two_argument=true. Next: the maintainer of the executor checks the parameters of the checkpoint and the source of its raw text, then publishes it. It is not open by default');
  if(expect.count!==undefined&&runtime.found_times_supported!==true)note(at,'缺 found_times_supported=true 的能力；下一步：换用本次执行器能做的算子，或由维护者证明并发布次数检查实现','the runner contract does not state found_times_supported=true: this executor counts nothing. Next: use another op, or the maintainer proves and publishes the check of a count');
  if(expect.register&&cap.checkpoint_expected_register!==true)note(at,'缺检查点 H 列预期结果寄存器能力；下一步：改为检查写明的文字，或由维护者补声明后发布','the executor cannot take the expected text of a checkpoint from a register in column H: it checks nothing against a kept value. Next: check for a literal, or the maintainer adds the declaration and publishes it');
  if(expect.actual_register&&cap.checkpoint_result_register!==true)note(at,'缺检查点 I 列实际原文寄存器能力；下一步：维护者补声明后发布','the executor cannot take the actual raw text of a checkpoint from a register in column I. Next: the maintainer adds the declaration and publishes it');
  const target=assertionTarget(contract,profile,expect);
  if(!target){
   // The writer chooses among what this executor does; that a method could be added is for its maintainer.
   const [field,got,taken]=expect.comparison?['relation',expect.comparison,able.relations]:['op',expect.operator??expect.op,(expect.register?able.kept:able.literal).map(row=>row.op)],of=expect.comparison?'':expect.register?' for a kept value':' for a literal';
   note(`${at}/${field}`,`${field} 收到 ${got}；本次运行的执行器能做：${taken.join('、')||'无'}；下一步：${taken.length?'换用其中一种':'改为检查写明的文字'}，或由维护者补明确方法及匹配语义后发布${got==='differs'?'（比较两份捕获是否不同，要全值字面不等，不能以正则型 not_found 代替）':isNumberOp(got)?'（程序为它写匹配式，用算子 found 的方法查找，规则须写明那个方法按匹配式查找，即 matching 为 escaped_literal）':''}`,`${field} received ${JSON.stringify(got)}; the executor of this run carries out${of}: ${taken.join(', ')||'none'}`);
  }
  else if(!target.entry.authority)note(at,'断言方法缺类型化授权与效果依据；下一步：维护者补原始执行器类型和角色声明','the method of this assertion has no typed authority and no basis for its effect. Next: the maintainer adds the declaration of its types and roles from the original executor');
  else {if(expect.count!==undefined){const countName=Object.keys(target.call.parameters).find(name=>target.call.parameters[name]==='checkpoint_count');if(!countName||target.entry.authority.parameters[countName]?.role!=='checkpoint_count')note(at,'次数算子缺由 I 列提供 count 的独立角色，不能冒充前次输出','the count of this op needs a role of its own in column I and has none; it cannot pass for the output of the step before',true);}
  const name=Object.keys(target.call.parameters).find(name=>target.call.parameters[name]==='literal_assertion');if(!name||target.entry.authority.parameters[name]?.role!=='literal_assertion')note(at,'断言的角色不等于合约声明','the role of the assertion is not the one that the contract declares',true);if(expect.register&&name&&target.entry.authority.parameters[name]?.type.declaration.catalog_type!=='string')note(at,'原文寄存器不能代替非文字类型参数','a register of raw text cannot stand for a parameter that is not of a text type',true);}
 }
 return gaps;
}
