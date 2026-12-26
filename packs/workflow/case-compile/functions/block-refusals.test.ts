// What the checks of a block plan refuse, said twice: in Chinese to the people who read the Hub, in English to the model that writes the plan.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {assertion,BLOCK_ROOT,call,cellFixture,cellPlan,EXPECTED,EXPECTED_REF,fixture,plan,positiveBlocks,quote} from '../testing/blocks.ts';
import {signTypedRuntime} from '../testing/typed-fixtures.ts';
import {bothTexts,refusalsOf,type Refusal} from '../testing/two-readers.ts';
import {blockGraphGaps} from './block-checks.ts';
import {checkBlockExpected} from './block-expected.ts';
import {prepareRestores} from './block-restore.ts';
import {blockRuntimeGaps} from './block-runtime.ts';
import {checkContractShape} from './checks.ts';
import {planCommands} from './plan-commands.ts';
import {problemsOf} from './plan-boundary.ts';
import {parseRuntimeContract} from './runtime-contract.ts';
import {readSlots,type PlanSlots} from './slots.ts';

type Change=(value:any)=>void;
const f=fixture(),cell=cellFixture(),kinds=positiveBlocks(),FOUND_TIMES=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[assertion('count','observe','found_times')]}]),NUMBER=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[assertion('age','observe','number_before')]}]);
const HOST={object:'client',method:'shell',args:['echo SYNTHETIC_READY'],keywords:{}};
const changed=<T>(value:T,change:Change):T=>{const copy=structuredClone(value);change(copy);return copy;};
const slotsOf=(data:PlanSlots):PlanSlots=>{const read=readSlots(data);assert.ok(read.ok,JSON.stringify(read));return read.slots;};
const runtime=(change:Change,base:{contractDoc:Record<string,unknown>}=f)=>{const read=parseRuntimeContract(signTypedRuntime(changed(base.contractDoc,change)));assert.ok(read.ok,JSON.stringify(read));return read.contract;};
const model=(change:Change)=>(doc:any)=>change(doc.runtime.block_model);

test('what is wrong with the structure of a block plan has a text for each reader, and the pointer names the field',()=>{
 const criterion={id:'c',expectation:EXPECTED_REF,quote:quote(),kind:'literal',operator:'abs_found',literal:EXPECTED,rationale:' ',scope_root:BLOCK_ROOT};
 const broken:Array<[string,PlanSlots,Change,string]>=[
  ['分块的自动化用例不符合包声明的完整形状',kinds.CONFIG,d=>{delete d.blocks[0].call;},'/blocks'],
  ['类型化判据必须有非空 rationale',kinds.CONFIG,d=>{d.criteria=[criterion];},'/criteria/0/rationale'],
  ['寄存器必须是区分大小写的 ASCII 标识符',kinds.CAPTURE,d=>{d.blocks[0].register='9bad';},'/blocks/0/register'],
  ['寄存器已经捕获',kinds.CAPTURE_COMPARE,d=>{d.blocks[1].register='baseline';},'/blocks/1/register'],
  ['断言 id 不合式或重复',kinds.OBSERVE_ASSERT,d=>{d.blocks[0].assertions[0].id='a b';},'/blocks/0/assertions/0/id'],
  ['断言族不在包声明的闭集中',kinds.OBSERVE_ASSERT,d=>{d.blocks[0].assertions[0].op='like';},'/blocks/0/assertions/0/op'],
  ['次数断言必须有正整数 count',kinds.OBSERVE_ASSERT,d=>{d.blocks[0].assertions[0].op='found_times';},'/blocks/0/assertions/0/count'],
  ['只有次数断言可以写 count',kinds.OBSERVE_ASSERT,d=>{d.blocks[0].assertions[0].count=2;},'/blocks/0/assertions/0/count'],
  ['number_before 要写 min 和 max',NUMBER,d=>{delete d.blocks[0].assertions[0].max;},'/blocks/0/assertions/0/max'],
  ['max 是 45，小于 min 的 60',NUMBER,d=>{Object.assign(d.blocks[0].assertions[0],{min:60,max:45});},'/blocks/0/assertions/0/max'],
  ['只有 number_before 和 number_after 可以写 min',kinds.OBSERVE_ASSERT,d=>{d.blocks[0].assertions[0].min=1;},'/blocks/0/assertions/0/min'],
  ['数的检查只能写在自动化用例给出的文字旁边',kinds.EXPECT_FROM,d=>{d.blocks[1].op='number_before';},'/blocks/1/op'],
  ['块 id 不合式或重复',kinds.CONFIG,d=>{d.blocks[1].id='configure';},'/blocks/1/id'],
  ['description 是这一块的一句单行描述',kinds.CONFIG,d=>{d.blocks[0].description='two\nlines';},'/blocks/0/description'],
  ['捕获比较必须引用前序两个不同的捕获',kinds.CAPTURE_COMPARE,d=>{d.blocks[2].left='second';},'/blocks/2'],
  ['比较的 output 必须精确指向第二个捕获块',kinds.CAPTURE_COMPARE,d=>{d.blocks[2].output='baseline';},'/blocks/2/output'],
  ['left 必须先于 right 捕获',kinds.CAPTURE_COMPARE,d=>{Object.assign(d.blocks[2],{left:'second',right:'baseline',output:'baseline'});},'/blocks/2'],
  ['比较关系不在包声明的闭集中',kinds.CAPTURE_COMPARE,d=>{d.blocks[2].relation='like';},'/blocks/2/relation'],
  ['取一格必须引用本条前面保存的完整设备输出',cellPlan(),d=>{d.blocks[1].from='absent';},'/blocks/1/from'],
  ['取一格的参数由已声明的表格和选择条件生成',cellPlan(),d=>{d.blocks[1].call.args=['x'];},'/blocks/1/call'],
  ['STEP 的 output 必须是本块 id',kinds.STEP,d=>{d.blocks[0].output='observe';},'/blocks/0/output'],
  ['普通命令的输入必须引用本条前面取出的单格',cellPlan(),d=>{d.blocks[2].input_register='source_text';},'/blocks/2/input_register'],
  ['单格回填只在首位置参数写一个{}',cellPlan(),d=>{d.blocks[2].call.args=['demo set 5'];},'/blocks/2/call'],
  ['捕获必须有产生原文的观察',kinds.STEP,d=>{d.blocks[0].register='kept';},'/blocks/0'],
  ['断言必须明确指向本次产生原文的观察',kinds.OBSERVE_ASSERT,d=>{d.blocks[0].assertions[0].output='wait';},'/blocks/0/assertions/0/output'],
  ['预期结果寄存器必须先捕获后引用',kinds.EXPECT_FROM,d=>{d.blocks[1].expected_from='absent';},'/blocks/1/expected_from'],
  ['EXPECT_FROM 的 output 必须指向本次观察',kinds.EXPECT_FROM,d=>{d.blocks[1].output='baseline';},'/blocks/1/output'],
  ['恢复必须引用改动前的捕获及前序配置块',kinds.RESTORE_FROM,d=>{d.blocks[3].register='absent';},'/blocks/3'],
  ['捕获和恢复必须是同一设备对象',kinds.RESTORE_FROM,d=>{d.blocks[3].call.object='client';},'/blocks/3'],
  ['捕获还原只接收完整原文参数 {}',kinds.RESTORE_FROM,d=>{d.blocks[3].call.args=['x'];},'/blocks/3/call/args'],
 ];
 for(const [chinese,data,change,pointer] of broken){
  const read=readSlots(changed(data,change));assert.ok(!read.ok,chinese);if(read.ok)continue;
  assert.equal(read.problems.find(row=>row.message.includes(chinese))?.pointer,pointer,chinese);bothTexts(read.problems as Refusal[],chinese);
 }
 // On the Hub the text comes with its place and the file to follow; the self-check gives the writer the English one and no second text.
 const outcomes=checkContractShape(f.subject(changed(kinds.CAPTURE,d=>{d.blocks[0].register='9bad';})));
 assert.match(outcomes[0]!.statement,/^槽位 \/blocks\/0\/register：寄存器必须是区分大小写的 ASCII 标识符，不能以数字开头；按 slots\.schema\.json 的形状修正/);
 assert.deepEqual(outcomes.flatMap(problemsOf),[{code:'case-compile.slots_invalid',pointer:'/blocks/0/register',verdict:'fail',message:'a register is a case-sensitive ASCII identifier that does not begin with a digit'}]);
});

test('what the executor or the runner contract lacks for a block has a text for each reader',()=>{
 const wait={...kinds.SLEEP.blocks[0]},late=changed(kinds.RESTORE_FROM,d=>{d.blocks.splice(2,0,wait);d.blocks[4].for='wait';});
 const roles=(profile:any,object:string,method:string,change:Record<string,string>)=>Object.assign(profile.allowed.find((row:any)=>row.object===object&&row.method===method).parameters,change);
 const none:Change=()=>{};
 const lacking:Array<[string,PlanSlots,Change,Change?,unknown?]>=[
  ['缺已发布 block-runtime 能力',kinds.CONFIG,none,p=>{p.block_model=false;}],
  ['缺该调用产生完整原文输出的执行器声明',kinds.CONFIG,model(m=>{m.output_methods=[];})],
  ['捕获寄存器与执行器对象或保留命名冲突',changed(kinds.CAPTURE,d=>{d.blocks[0].register='synthetic_internal';}),none],
  ['缺执行器保留寄存器闭集',kinds.CAPTURE,model(m=>{delete m.reserved_registers;})],
  ['缺 H 列原文捕获能力',kinds.CAPTURE,model(m=>{m.capture_registers=false;})],
  ['取格方法只能用于 SELECT_CELL',kinds.CONFIG,model(m=>{m.cell_methods=[{object:'ORBIT_0',method:'command'}];})],
  ['SLEEP 必须精确对应本轮允许的 wait 调用',changed(kinds.SLEEP,d=>{d.blocks[0].call=call();}),none],
  ['缺捕获还原的发送前完整语法',kinds.RESTORE_FROM,model(m=>{m.restore_methods=[];})],
  ['捕获还原方法没有独立的 captured_restore 角色',kinds.RESTORE_FROM,none,p=>roles(p,'ORBIT_0','restore_checked',{payload:'device_cli'})],
  ['缺守卫方法的锁根参数声明或锁定目录',kinds.RESTORE_FROM,none,none,null],
  ['捕获还原的守卫没有绑定本次冻结命令树根',changed(kinds.RESTORE_FROM,d=>{d.blocks[3].call.keywords.root='e'.repeat(64);}),none],
  ['恢复必须指向本设备的业务配置',late,none],
  ['本次执行器规则未登记取格',kinds.CAPTURE,model(m=>{m.output_methods=[];})],
  ['缺 checkpoint_two_argument=true 的显式能力',kinds.CONFIG,d=>{d.runtime.checkpoint_two_argument=false;}],
  ['缺 found_times_supported=true 的能力',FOUND_TIMES,d=>{d.runtime.found_times_supported=false;}],
  ['op 收到 number_before；本次运行的执行器能做：found、not_found、abs_found、found_times',NUMBER,model(m=>{m.operators.find((row:any)=>row.op==='found').matching='literal';})],
  ['规则须写明那个方法按匹配式查找，即 matching 为 escaped_literal',NUMBER,model(m=>{m.operators=m.operators.filter((row:any)=>row.op!=='found');})],
  ['缺检查点 H 列预期结果寄存器能力',kinds.EXPECT_FROM,model(m=>{m.checkpoint_expected_register=false;})],
  ['缺检查点 I 列实际原文寄存器能力',kinds.CAPTURE_COMPARE,model(m=>{m.checkpoint_result_register=false;})],
  ['op 收到 abs_found；本次运行的执行器能做：无',kinds.CONFIG,model(m=>{m.operators=[];})],
  ['op 收到 abs_found；本次运行的执行器能做：found、not_found',kinds.CONFIG,model(m=>{m.operators=m.operators.filter((row:any)=>row.op!=='abs_found');})],
  ['relation 收到 same；本次运行的执行器能做：differs',kinds.CAPTURE_COMPARE,model(m=>{m.operators=m.operators.filter((row:any)=>row.op!=='abs_found');})],
  ['次数算子缺由 I 列提供 count 的独立角色',FOUND_TIMES,none,p=>roles(p,'check','found_times',{count:'executor_return'})],
  ['断言的角色不等于合约声明',kinds.CONFIG,d=>{d.entries.find((row:any)=>row.f==='abs_found').typed_authority.parameters.expected.role='executor_return';}],
  ['原文寄存器不能代替非文字类型参数',kinds.EXPECT_FROM,d=>{d.entries.find((row:any)=>row.f==='abs_found').typed_authority.parameters.expected.type='integer';}],
 ];
 for(const [chinese,data,contract,profile=none,catalog=f.catalog] of lacking)bothTexts(blockRuntimeGaps(runtime(contract),changed(f.profile,profile),slotsOf(data),catalog),chinese);
 const cells:Array<[string,Change,Change?,...string[]]>=[
  ['缺普通单格输入的执行器声明',model(m=>{m.cell_inputs=false;})],
  ['取格方法、参数角色与类型或单格返回没有由本次执行器规则明确登记',model(m=>{m.cell_methods=[{object:'device0',method:'command'}];})],
  ['本次执行器规则取格登记',model(m=>{m.cell_inputs=false;}),none,'device0.table_cell'],
  ['取格参数的角色与执行器声明不符',none,p=>roles(p,'device0','table_cell',{separator:'cell_source'})],
 ];
 for(const [chinese,contract,profile=none,...parts] of cells)bothTexts(blockRuntimeGaps(runtime(contract,cell),changed(cell.profile,profile),slotsOf(cellPlan()),cell.catalog),chinese,...parts);
 // A kind that no executor carries out yet has its two texts in the table that declares it.
 for(const row of TABLE.kinds)if(!row.enabled){
  const [gap]=blockRuntimeGaps(f.contract,f.profile,slotsOf(plan([{kind:row.kind,id:'later',payload:{}}])));
  assert.equal(gap!.message,`${row.missing}；下一步：${row.next_action}`);assert.match(bothTexts([gap!],row.missing!),/\. Next: /);
 }
});

/** A plan that reaches every part of the graph: a saved name, a saved cell, two configurations, an observation on a host and one on the device. */
const graph=()=>changed(cellPlan(),d=>{
 d.blocks.splice(3,0,{kind:'CONFIG',id:'more',call:{...d.blocks[4].call,args:['demo set 6']}},{kind:'OBSERVE_ASSERT',id:'probe',call:HOST,assertions:[assertion('a_probe','probe')]});d.blocks.pop();
 d.block_context.causal_links=[{from:'configure',to:'observe',quote:quote()},{from:'more',to:'observe',quote:quote()}];
 d.block_context.responders=[{output:'probe',kind:'device',ref:'dut0',quote:quote()}];
});
/** Its gaps after a change of the slots: the shape of a plan refuses some of these changes before its graph is read. */
const graphGaps=(change:Change=()=>{},services:unknown=[{host:'server0'}])=>{const slots=slotsOf(graph());change(slots);return blockGraphGaps(cell.contract,cell.profile,slots,cell.catalog,new Map(),services);};

test('what is wrong with the causal links of a block plan has a text for each reader, which names blocks by their ids',()=>{
 assert.deepEqual(graphGaps(),[]);
 const link=(from:string,to:string)=>graphGaps(slots=>{slots.block_context.causal_links[0]={from,to,quote:quote()};});
 const nowhere=bothTexts(link('configure','nowhere'),'终点 to 写的是 "nowhere"','{"from":"configure","to":"nowhere"}');
 for(const words of ['a causal link goes from a step of the plan to an observation of raw output at or after it, and this one does not: `to` is "nowhere", the id of no step block of this plan','allowed: `to` is the id of an observation block at or after configure: probe, observe','The ids of the blocks of this plan, in its order: source, cell, configure, more, probe, observe','ext: change `to` to the allowed observation block'])assert.ok(nowhere.includes(words),nowhere);
 bothTexts(link('source_text','observe'),'它是块 source 保存的名字','"source_text"');
 bothTexts(link('selected','observe'),'它是块 cell（SELECT_CELL）保存的单格','"selected"','SELECT_CELL');
 bothTexts(link('more','source'),'排在起点 more（第 4 步）之前','more','source');
 bothTexts(link('configure','more'),'不产生设备原文，不是观察块','more','CONFIG');
 bothTexts(link('gone','more'),'from 改成本条的块 id，to 改成上面允许的观察块 id','"gone"','more');
 const links=(...rows:Array<[string,string]>)=>graphGaps(slots=>{slots.block_context.causal_links=rows.map(([from,to])=>({from,to,quote:quote()}));});
 bothTexts(links(['more','observe']),'block_context.causal_links 里没有以它为起点的边','configure','device0.command','{"from":"configure","to":"<','"line_range":[<');
 const own=bothTexts(links(['configure','more'],['configure','source'],['configure','absent'],['more','observe']),'终点排在它前面','configure');
 for(const at of [0,1,2])assert.ok(own.includes(`/block_context/causal_links/${at} (to=`),own);
 const behind=graphGaps(slots=>{slots.steps.push({...slots.steps[3],id:'behind'});});
 bothTexts(behind,'排在最后一次观察之后','behind','observe','manual_cleanup_blocks');bothTexts(behind,'它之后没有观察块','behind');
});

test('what is wrong with the preconditions, the responders and the assertions of a block plan has a text for each reader',()=>{
 const context=(change:Change)=>graphGaps(slots=>change(slots.block_context)),row=(field:string,given:Record<string,unknown>)=>context(c=>{c[field][0]={...c[field][0],quote:quote(),...given};});
 bothTexts(graphGaps(slots=>{delete slots.block_context;}),'缺显式预置条件、因果边及应答者声明');
 bothTexts(row('preconditions',{state:'maybe',for:'configure',established_by:['source']}),'预置条件状态或适用步骤不在声明结构中');
 bothTexts(row('preconditions',{state:'present',for:'configure',established_by:[]}),'缺验证此 present/absent 预置条件的步骤','present/absent');
 bothTexts(row('preconditions',{state:'present',for:'configure',established_by:['observe']}),'预置条件依据步骤必须存在并早于被约束步骤');
 bothTexts(context(c=>{c.responders=[];}),'现在有 0 条；下一步','probe','client.shell','"probe"');
 bothTexts(row('responders',{output:'observe'}),'没有一条等于这个块的 id','"observe"');
 assert.match(bothTexts(context(c=>{c.responders.push(c.responders[0]);}),'第 1、2 条都写了它'),/\/block_context\/responders\/0, \/block_context\/responders\/1 all name it/);
 bothTexts(row('responders',{kind:'somebody'}),'应答者类型不在包声明闭集中');
 bothTexts(row('responders',{kind:'undetermined'}),'模型检查来源和请求链后补明确应答者');
 assert.match(bothTexts(row('responders',{kind:'undetermined',missing:'不知道谁应答',next_action:'读取拓扑'}),'不知道谁应答；下一步：读取拓扑'),/: "不知道谁应答"\. Next: "读取拓扑"$/);
 bothTexts(row('responders',{kind:'fixture',ref:'observe'}),'案内 fixture 必须指向本次观察之前已安排的步骤');
 bothTexts(row('responders',{kind:'bed_service',ref:'nobody'}),'测试环境服务的应答者没有冻结服务声明');
 bothTexts(graphGaps(slots=>{slots.block_context.responders[0].kind='bed_service';},null),'缺冻结测试环境服务清单');
 bothTexts(graphGaps(slots=>{slots.expects[0].output='configure';}),'断言必须明确指向产生原文的观察');
 bothTexts(row('responders',{output:'source_text'}),'它是观察块 source 的保存名','"source_text"','source');
 bothTexts(row('responders',{output:'selected'}),'保存的单格，不是观察块','"selected"','SELECT_CELL');
 bothTexts(row('responders',{output:'configure'}),'但该块不产生设备原文','"configure"','CONFIG');
 bothTexts(row('responders',{output:'nowhere',ref:'nobody'}),'要填冻结设备座位','"nowhere"','dut0','"nobody"');
 const none=slotsOf(graph());for(const step of none.steps)delete step.output;bothTexts(blockGraphGaps(cell.contract,cell.profile,none,cell.catalog,new Map()),'没有观察块；');
 const many=slotsOf(graph());many.steps=[...many.steps,...Array.from({length:40},(_,i)=>({...many.steps[5]!,id:`more${i}`}))];many.block_context!.responders[0].output='nowhere';
 bothTexts(blockGraphGaps(cell.contract,cell.profile,many,cell.catalog,new Map()),'个，完整集合见结构化结果','more0','43');
});

test('what a restore of a captured text lacks has a text for each reader',()=>{
 const gaps=(change:Change,{contract=()=>{},catalog=()=>{},manifest=f.manifest_sha256,read=true}:{contract?:Change;catalog?:Change;manifest?:string|null;read?:boolean}={})=>{
  const slots=slotsOf(changed(kinds.RESTORE_FROM,change)),identities=read?planCommands(f.contract,f.profile,slots,f.catalog).byPointer:new Map();
  return prepareRestores(runtime(contract),f.profile,slots,changed(f.catalog,catalog),identities,manifest??undefined);
 },same:Change=()=>{};
 assert.deepEqual(gaps(same),[]);
 bothTexts(gaps(same,{manifest:null}),'缺捕获恢复的锁根目录');
 bothTexts(gaps(same,{read:false}),'恢复对象没有唯一的已完整解析配置身份');
 bothTexts(gaps(d=>{d.blocks[3].for='observe';}),'只读观察不是可由捕获恢复的配置操作');
 bothTexts(gaps(same,{catalog:c=>{for(const rule of c.policy.inverse_rules)delete rule.leading_parameters;}}),'缺捕获恢复的唯一逆路径');
 bothTexts(gaps(same,{catalog:c=>{c.entries.splice(1,1);}}),'锁定目录缺捕获恢复的目标命令路径');
 bothTexts(gaps(same,{contract:model(m=>{delete m.restore_methods[0].target_parameter;})}),'缺守卫方法 root_parameter / target_parameter 声明','root_parameter / target_parameter');
 bothTexts(gaps(same,{contract:d=>{d.effects.restore.command_scope=['/commands/other'];}}),'恢复目标不在捕获还原方法的效果范围里');
 const [bound]=gaps(d=>{d.blocks[3].call.keywords.target='x';});assert.equal(bound!.pointer,'/blocks/3/call/keywords/target');bothTexts([bound!],'模型填写的守卫绑定不等于冻结输入的机械派生值');
});

test('what the expected results of a block plan lack has a text for each reader',()=>{
 const sentence='合成应答带有签名记录',words={reference:EXPECTED_REF,text:sentence},node={...words},criterion={id:'c_sig',expectation:EXPECTED_REF,quote:words,kind:'literal',operator:'abs_found',literal:'SYNTH-SIG',rationale:'x',scope_root:BLOCK_ROOT};
 const good=()=>{const data=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[{...assertion('a_sig'),literal:'SYNTH-SIG',quote:words,criterion:'c_sig'}]}]);data.criteria=[structuredClone(criterion)];return data;};
 const check=(change:Change=()=>{},nodes:unknown=[node],evidence?:unknown)=>{const slots=slotsOf(good());change(slots);return refusalsOf(checkBlockExpected(slots,nodes,evidence,'synthetic-case'));};
 const obligation=(row:Record<string,unknown>):Change=>slots=>{slots.obligations[0]={...slots.obligations[0],...row};};
 assert.deepEqual(check(),[]);
 bothTexts(check(undefined,[]),'缺作者预期结果全集及稳定节点引用');
 bothTexts(check(slots=>{delete slots.obligations;}),'缺逐预期结果履约账','skipped','reason');
 bothTexts(check(slots=>{slots.obligations=[];}),'作者预期结果没有唯一履约条目');
 bothTexts(check(obligation({status:'unmet',assertions:[]})),'作者预期结果未履约；下一步：模型补对应断言或具名补证步骤');
 assert.match(bothTexts(check(obligation({status:'unmet',assertions:[],missing:'缺签名读取方法',next_action:'补主机脚本'})),'缺签名读取方法；下一步：补主机脚本'),/is unmet: "缺签名读取方法"\. A case goes to the devices only when each of its expected results is shown\. Next: bind it to an assertion that shows it\. Where nothing can, hand the case in with "handling": "skipped" and the `reason`/);
 bothTexts(check(obligation({assertions:['nowhere']})),'履约必须引用属于该预期结果的实际断言');assert.match(bothTexts(check(obligation({assertions:['nowhere']})),'存在未记入作者履约账的断言'),/names the assertion "a_sig" of this expected result$/);
 bothTexts(check(slots=>{slots.obligations.push({expectation:'other',status:'asserted',assertions:['a_sig']});}),'履约账含本用例之外的预期结果身份');
 bothTexts(check(slots=>{slots.expects[0].quote={...words,text:'标题'};}),'断言 quote 必须逐字来自本用例该预期结果节点','quote');
 bothTexts(check(slots=>{slots.expects[0].text=' SYNTH-SIG';}),'字面断言必须合单行取值规则');
 bothTexts(check(undefined,[{...node,declaration:{op:'like',literal:'x'}}]),'作者字面声明格式未检查');
 bothTexts(check(undefined,[{...node,declaration:{op:'found',literal:'x'}}]),'自动化用例不能更换作者已明确声明的算子、字面、次数或范围');
 bothTexts(check(slots=>{slots.criteria=[];}),'缺唯一的类型化判据','literal / count / capture_relation','rationale','description');
 assert.match(bothTexts(check(slots=>{slots.criteria[0].kind='count';}),'类型化判据的来源、类型或取值不等于本断言声明'),/^the criterion "c_sig" has to repeat this assertion: kind received "count", and the assertion has "literal"$/);
 assert.match(bothTexts(check(slots=>{slots.criteria[0].operator='found';delete slots.criteria[0].literal;}),'类型化判据的来源、类型或取值不等于本断言声明'),/has to repeat this assertion: operator received "found", and the assertion has "abs_found"; literal received nothing, and the assertion has "SYNTH-SIG"$/);
 const ranged=(most:number):Change=>slots=>{Object.assign(slots.expects[0],{operator:'number_before',min:45,max:60});Object.assign(slots.criteria[0],{operator:'number_before',min:45,max:most});};
 assert.deepEqual(check(ranged(60)),[]);assert.match(bothTexts(check(ranged(600)),'类型化判据的来源、类型或取值不等于本断言声明'),/has to repeat this assertion: max received 600, and the assertion has 60$/);
 const declared=(max:number)=>[{...node,declaration:{op:'number_before',literal:'SYNTH-SIG',min:45,max}}];assert.deepEqual(check(ranged(60),declared(60)),[]);bothTexts(check(ranged(60),declared(50)),'自动化用例不能更换作者已明确声明的算子、字面、次数或范围');
 // An absent text needs no criterion of its own. Where it is all an output is checked for, the outcome names it: check-plan.ts asks its writer for more.
 const absent=(more:Record<string,unknown>={}):Change=>slots=>{slots.expects.push({...slots.expects[0],id:'a_none',operator:'not_found',text:'SYNTH-ERROR',criterion:undefined,...more});slots.obligations[0].assertions.push('a_none');};
 const outcome=(change:Change)=>{const slots=slotsOf(good());change(slots);return checkBlockExpected(slots,[node],undefined,'synthetic-case')[0]!;};
 assert.deepEqual([outcome(absent()).verdict,outcome(absent()).data?.absent_only],['pass',undefined]);
 const alone=outcome(absent({after:2,origin:'/blocks/1/assertions/0'}));
 assert.deepEqual([alone.verdict,alone.data?.absent_only],['pass',['/data/blocks/1/assertions/0']]);assert.match(alone.statement,/有 1 处观察只检查了输出里没有某段文字，输出为空也算通过$/);
 const both=outcome(slots=>{absent({after:2,origin:'/blocks/1/assertions/0'})(slots);slots.criteria=[];});
 assert.deepEqual([both.verdict,both.data?.absent_only],['inconc',['/data/blocks/1/assertions/0']],'told together with what is refused');
 bothTexts(check(slots=>{slots.expects=[];}),'缺可执行断言');
 const run={run:'run_2',predecessor:'run_1',pack:`${TABLE.review_pack.id}@${TABLE.review_pack.version}`,items:[{id:'criterion',fields:{criterion,author_run:'run_1'}}]},result={schema:'validation@1',run:'run_2',acceptance:'accepted',locks:{pack:run.pack},partitions:{}};
 const record=(kind:string,body:unknown)=>({external:null,meta:{kind,record:'c'.repeat(64)},model:{kind,body}}),reviewed=(snapshot:unknown)=>check(undefined,[node],{run:record('run',snapshot),result:record('validation_result',result)});
 for(const [chinese,snapshot] of [['已绑定的类型化判据复核不完整',{...run,run:'run_3'}],['复核运行的实际前驱不等于原声明运行',{...run,predecessor:'run_0'}],['类型化判据尚无通过账号独立性验证的接受判断',run]] as const)bothTexts(reviewed(snapshot),chinese,'criteria_review','criteria_review_run');
});
