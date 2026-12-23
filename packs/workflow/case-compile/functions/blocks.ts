// Work-language lowering only: no device output is inspected and no command is inferred from prose.
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import SHAPE from '../tables/block-plan.schema.json' with {type:'json'};
import {schema} from './schema.ts';
import {cellArguments,cellSelectionShapeProblems,cellTemplate} from './cell-selection.ts';
import {isRecord} from './text.ts';
import {isNumberOp,rangeProblems} from './number-check.ts';
import type {PlanSlots,PlanStep,PlanExpect,SlotProblem} from './slots.ts';
export interface RegisterDefinition {name:string;block:string;step:number;object:string;cell?:boolean}
export interface BlockMeta {raw:Record<string,unknown>;registers:Map<string,RegisterDefinition>;steps:Map<string,number>;deferred:Array<{pointer:string;missing:string;next_action:string;english:string}>}
/** What is wrong with a block plan: message for the people who read the check on the Hub, english for the model that writes the plan. */
export interface BlockProblem extends SlotProblem {english:string}
/** The English text of a refusal that another function made; its Chinese one where that function has no other. */
export const englishOf=(refusal:{message:string;english?:string}):string=>refusal.english??refusal.message;
const normalized=new WeakMap<object,BlockMeta>();
export const blockMeta=(slots:PlanSlots)=>normalized.get(slots);
export function withoutModelIdentities(slots:PlanSlots):PlanSlots{const {command_identities:_ignored,...copy}=slots;const meta=normalized.get(slots);if(meta)normalized.set(copy,meta);return copy;}
export const sourcePlan=(slots:PlanSlots):unknown=>normalized.get(slots)?.raw??slots;
export const isNormalized=(value:unknown):value is PlanSlots=>typeof value==='object'&&value!==null&&normalized.has(value);
export const badDescription=(value:unknown):boolean=>typeof value!=='string'||!value.trim()||value!==value.trim()||/[\r\n]/.test(value)||value.startsWith('=');
export function identifier(value:unknown):value is string{
 if(typeof value!=='string'||!value.length||value.length>TABLE.limits.register_chars)return false;
 return [...value].every((c,index)=>c==='_'||c>='A'&&c<='Z'||c>='a'&&c<='z'||index>0&&c>='0'&&c<='9');
}
export function blockPointer(slots:PlanSlots,pointer:string):string{
 const parts=pointer.split('/');if(parts[1]==='steps'&&Number.isSafeInteger(Number(parts[2]))){const step=slots.steps[Number(parts[2])];if(step?.origin){
  if(step.block_kind==='SELECT_CELL'){
   const base=step.origin.slice(0,-'/call'.length);
   if(parts[3]==='args'&&Number(parts[4])>0)return base+'/select/where/'+(Number(parts[4])-1)+'/value';
   if(parts[3]==='keywords'&&['separator','columns','format','header'].includes(parts[4]))return base+'/table/'+parts[4];
   if(parts[3]==='keywords'&&parts[4]==='column')return base+'/column';
   if(parts[3]==='keywords'&&parts[4]==='row')return base+'/select/row';
  }
  return step.origin+parts.slice(3).map(part=>'/'+part).join('');
 }}
 if(parts[1]==='expects'&&Number.isSafeInteger(Number(parts[2]))){const expect=slots.expects[Number(parts[2])];if(expect?.origin)return expect.origin+parts.slice(3).map(part=>'/'+part).join('');}
 return pointer;
}
export function readBlockSlots(value:Record<string,unknown>):{ok:true;slots:PlanSlots}|{ok:false;problems:BlockProblem[]}{
 if(!schema(SHAPE).safeParse(value).success)return {ok:false,problems:[{pointer:'/blocks',message:'块计划不符合包声明的完整形状；按 slots.schema.json 修正，不能与 steps/expects 混写',english:'the block plan does not have the whole shape that slots.schema.json declares; blocks do not go together with steps or expects'}]};
 const blocks=value.blocks as Array<Record<string,any>>,criteria=Array.isArray(value.criteria)?value.criteria as Array<Record<string,any>>:[],steps:PlanStep[]=[],expects:PlanExpect[]=[],problems:BlockProblem[]=[];
 const meta:BlockMeta={raw:value,registers:new Map(),steps:new Map(),deferred:[]},ids=new Set<string>(),assertions=new Set<string>();
 const issue=(pointer:string,message:string,english:string,fix?:string)=>problems.push({pointer,message,english,...(fix===undefined?{}:{fix})});
 for(const [index,row]of criteria.entries())if(typeof row.rationale!=='string'||!row.rationale.trim())issue('/criteria/'+index+'/rationale','类型化判据必须有非空 rationale，说明模型为何选择这个检查点','a criterion needs a rationale that is not empty: why you chose this checkpoint');
 const capture=(name:unknown,id:string,index:number,at:string,object:string,cell=false)=>{
  if(!identifier(name))issue(at,'寄存器必须是区分大小写的 ASCII 标识符，不能以数字开头','a register is a case-sensitive ASCII identifier that does not begin with a digit');
  else if(meta.registers.has(name))issue(at,'寄存器已经捕获，不能覆盖先前原文','this register already holds a captured text, and that text is not overwritten');
  else meta.registers.set(name,{name,block:id,step:index,object,...(cell?{cell:true}:{})});
 };
 const expectation=(raw:Record<string,any>,after:number,origin:string,extra:Partial<PlanExpect>={})=>{
  const id=raw.id??blocks[Number(origin.split('/')[2])]?.id;
  if(!identifier(id)||assertions.has(id)){issue(origin+'/id','断言 id 不合式或重复','the id of this assertion is no valid identifier, or another assertion has it already');return;}
  assertions.add(id);
  if(!TABLE.assertion_ops.some(row=>row.op===raw.op))issue(origin+'/op','断言族不在包声明的闭集中','the op is not in the closed set that the pack declares');
  if(raw.op==='found_times'&&(!Number.isSafeInteger(raw.count)||raw.count<1))issue(origin+'/count','次数断言必须有正整数 count','a found_times assertion needs a count, a whole number from 1');
  if(raw.op!=='found_times'&&raw.count!==undefined)issue(origin+'/count','只有次数断言可以写 count','only a found_times assertion takes a count');
  // A captured text is no pattern (block-runtime.ts), so nothing can be looked for beside it.
  if(isNumberOp(raw.op)&&extra.register)issue(origin+'/op','数的检查只能写在计划给出的文字旁边，不能写在捕获的原文旁边',`${raw.op} looks beside a text that the plan writes, not beside a captured one`);
  else for(const problem of rangeProblems(raw))issue(origin+'/'+problem.field,problem.message,problem.english);
  const written=raw.criterion?criteria.find(row=>row.id===raw.criterion):undefined;
  expects.push({id,origin,operator:raw.op,output:raw.output,text:raw.literal??raw.quote?.text??'',quote:raw.quote,after,expectation:raw.expectation,...(raw.count!==undefined?{count:raw.count}:{}),...(raw.min!==undefined?{min:raw.min,max:raw.max}:{}),...(raw.criterion?{criterion:raw.criterion,basis:'model_judgment',rationale:typeof written?.rationale==='string'&&written.rationale.trim()?written.rationale:'类型化判据由模型自写，状态未确认'}:{}),...extra});
 };
 for(const [index,block]of blocks.entries()){
  const at='/blocks/'+index,id=block.id;
  if(!identifier(id)||ids.has(id)){issue(at+'/id','块 id 不合式或重复','the id of this block is no valid identifier, or another block has it already');continue;}ids.add(id);
  if(block.description!==undefined&&badDescription(block.description))issue(at+'/description','description 是这一块的一句单行描述，写入工作簿 D 列','the description has to be one line that says what this block does; it goes into column D of the workbook');
  const declaration=TABLE.kinds.find(row=>row.kind===block.kind)!;
  if(!declaration.enabled){meta.deferred.push({pointer:at,missing:'missing'in declaration?String(declaration.missing):'缺该块执行器能力',next_action:'next_action'in declaration?String(declaration.next_action):'维护者补声明后新建运行',english:'english'in declaration?String(declaration.english):'the executor has no capability for this block. Next: the maintainer adds the declaration, then a new run is started'});continue;}
  if(block.kind==='CAPTURE_COMPARE'){
   const left=meta.registers.get(block.left),right=meta.registers.get(block.right);
   if(!left||!right||block.left===block.right)issue(at,'捕获比较必须引用前序两个不同的捕获，不能比较自身或前向引用','a comparison has to name two different captures of earlier blocks: not one capture twice, and none that comes later');
   if(right&&block.output!==right.block)issue(at+'/output','比较的 output 必须精确指向第二个捕获块','the `output` of a comparison has to be exactly the id of the block that made the second capture');
   if(left&&right&&left.step>=right.step)issue(at,'left 必须先于 right 捕获','`left` has to be captured before `right`');
   if(!TABLE.relations.includes(block.relation))issue(at+'/relation','比较关系不在包声明的闭集中','the relation is not in the closed set that the pack declares');
   const common={...block,id,op:'abs_found',output:block.output};
   expectation(common,steps.length,at,{register:block.left,actual_register:block.right,comparison:block.relation});
   if(block.relation==='same')expectation({...common,id:id+'_reverse'},steps.length,at,{register:block.right,actual_register:block.left,comparison:'same'});
   continue;
  }
  if(block.kind==='SELECT_CELL'){
   const captured=meta.registers.get(block.from);
   if(!captured||captured.cell)issue(at+'/from','取一格必须引用本条前面保存的完整设备输出','SELECT_CELL has to read from the whole device output that an earlier block of this plan saved');
   if(block.call.args.length||Object.keys(block.call.keywords).length)issue(at+'/call','取一格的参数由已声明的表格和选择条件生成，call只写对象和方法','the arguments of SELECT_CELL are made from the declared `table` and the conditions in `select`: `call` has the object and the method only');
   for(const problem of cellSelectionShapeProblems({table:block.table,column:block.column,select:block.select}))issue(at+problem.path,problem.message,englishOf(problem),problem.fix);
   const step:PlanStep={...block.call,...cellArguments({table:block.table,column:block.column,select:block.select}),id,origin:at+'/call',block_kind:block.kind,description:typeof block.description==='string'?block.description:'按声明的行列结构取一格',input_register:block.from,cell_input:true,save_as:block.register,...(Array.isArray(block.author_step_refs)?{author_step_refs:block.author_step_refs}:{})};
   steps.push(step);meta.steps.set(id,steps.length);capture(block.register,id,steps.length,at+'/register',step.object,true);continue;
  }
  const call=block.call as PlanStep,step:PlanStep={...call,args:[...call.args],keywords:{...call.keywords},id,origin:at+'/call',block_kind:block.kind,...(typeof block.description==='string'?{description:block.description}:{}),...(block.cleanup===true||block.kind==='RESTORE_FROM'?{cleanup:true}:{}),...(Array.isArray(block.author_step_refs)?{author_step_refs:block.author_step_refs}:{})};
  const output=block.kind==='OBSERVE_ASSERT'||block.kind==='OBSERVE_ONLY'||block.kind==='CAPTURE'||block.kind==='EXPECT_FROM'||block.kind==='STEP'&&block.output!==undefined;
  if(output){step.output=true;if(block.kind==='STEP'&&block.output!==id)issue(at+'/output','STEP 的 output 必须是本块 id','the `output` of a STEP has to be the id of this block');}
  steps.push(step);meta.steps.set(id,steps.length);
  if(block.input_register!==undefined){
   const captured=meta.registers.get(block.input_register);
   if(!captured?.cell)issue(at+'/input_register','普通命令的输入必须引用本条前面取出的单格','the input of an ordinary command has to be a single cell that an earlier block of this plan took');
   if(!call.args.length||!cellTemplate(call.args[0])||call.args.slice(1).some(value=>value.includes('{')||value.includes('}'))||Object.values(call.keywords).some(value=>typeof value==='string'&&(value.includes('{')||value.includes('}'))))issue(at+'/call','单格回填只在首位置参数写一个{}或重复的{0}','a cell goes into the first positional argument only, as one {} or as {0}, which may stand more than once');
   step.input_register=block.input_register;step.cell_input=true;
  }
  if(block.kind==='CAPTURE'||block.kind==='STEP'&&block.register!==undefined){
   if(!output)issue(at,'捕获必须有产生原文的观察','a capture needs an observation that returns raw output');capture(block.register,id,steps.length,at+'/register',call.object);step.save_as=block.register;
  }
  if(block.kind==='OBSERVE_ASSERT')for(const [ai,assertion]of block.assertions.entries()){
   if(assertion.output!==id)issue(at+'/assertions/'+ai+'/output','断言必须明确指向本次产生原文的观察','the `output` of an assertion has to name the observation of raw output that this block makes');
   expectation(assertion,steps.length,at+'/assertions/'+ai);
  }
  if(block.kind==='EXPECT_FROM'){
   if(!meta.registers.has(block.expected_from))issue(at+'/expected_from','预期结果寄存器必须先捕获后引用','the register of an expected result has to be captured before it is named');
   if(block.output!==id)issue(at+'/output','EXPECT_FROM 的 output 必须指向本次观察','the `output` of EXPECT_FROM has to name the observation that this block makes');
   expectation({...block,op:block.op==='found'?'abs_found':block.op},steps.length,at,{register:block.expected_from});
  }
  if(block.kind==='RESTORE_FROM'){
   const captured=meta.registers.get(block.register),target=meta.steps.get(block.for);
   if(!captured||captured.cell||!target||captured.step>=target||target>=steps.length)issue(at,'恢复必须引用改动前的捕获及前序配置块','a restore has to name a capture from before the change, and the earlier configuration block');
   if(captured&&captured.object!==call.object)issue(at,'捕获和恢复必须是同一设备对象','the capture and the restore have to be on the same device object');
   step.restore_for=target;step.input_register=block.register;
   if(call.args.length!==1||call.args[0]!=='{}')issue(at+'/call/args','捕获还原只接收完整原文参数 {}，由声明的守卫方法核验后执行；不拼接或解析回显','a restore takes one argument only, {} for the whole captured text, and the declared guard method checks it before it runs. The echo is not joined or parsed');
  }
 }
 const slots:PlanSlots={...(value.scripts!==undefined?{scripts:value.scripts as PlanSlots['scripts']}:{}),...(value.execution_requirements!==undefined?{execution_requirements:value.execution_requirements as PlanSlots['execution_requirements']}:{}),...(value.recomposition!==undefined?{recomposition:value.recomposition as PlanSlots['recomposition']}:{}),bucket:String(value.bucket),blocks:blocks,steps,expects,replacements:value.replacements as PlanSlots['replacements'],...(Object.hasOwn(value,'command_identities')?{command_identities:value.command_identities}:{}),...(value.block_context!==undefined?{block_context:value.block_context as Record<string,any>}:{}),...(value.criteria!==undefined?{criteria:value.criteria as Array<Record<string,any>>}:{}),...(value.obligations!==undefined?{obligations:value.obligations as Array<Record<string,any>>}:{})};
 normalized.set(slots,meta);return problems.length?{ok:false,problems}:{ok:true,slots};
}
export function escapedLiteral(text:string):string{let out='',blank=false;for(const character of text){if(character===' '||character==='\t'){if(!blank)out+='[ \\t]+';blank=true;continue;}blank=false;if('\\^$.*+?()[]{}|'.includes(character))out+='\\';out+=character;}return out;}
