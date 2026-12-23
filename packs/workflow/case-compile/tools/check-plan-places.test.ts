import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkPlanObject,runCheckPlan,writerTerms} from './check-plan.ts';
import {lowerPlanIrRecord} from '../functions/plan-ir.ts';
import {readSlots} from '../functions/slots.ts';
import {planDataOf} from '../functions/subject.ts';
import {EXPECTED,EXPECTED_REF,fixture} from '../testing/blocks.ts';
import {caseGroup,frozenRun,writeDownload} from '../testing/frozen-run.ts';
import {lockedTreeOf,type FlatCatalog} from '../testing/locked-tree.ts';

// A plan-ir file is checked as the program sends it: a step that widens the terminal of a host, one step for each part of a file and the undo of each
// configuring command stand between and behind the steps of its writer, who has only the file.
const LOCATOR={reference:EXPECTED_REF},AUTHORED=['a1','a2'].map(id=>({id,kind:'action',text:`合成动作 ${id}`,quote_ref:`src:${'d'.repeat(64)}/kityminder@1/n/${id}`}));
function world(over:{policy?:Record<string,unknown>;recomposed?:boolean}={}){
 const f=fixture(),cg=caseGroup({contract:f.contractDoc,profile:f.profileDoc,manifest:f.inventory},{leases:{now:'2026-10-23T02:00:00.000Z',entries:[]}}),policy={...f.catalog.policy,...over.policy};
 const record={schema:'recompose-record@2',test_case_identifier:{id:'SYN-BLOCK-1'},traceability:{source_atoms:[...AUTHORED,{id:'e',kind:'expectation',text:EXPECTED,quote_ref:EXPECTED_REF}]},test_inputs:{actions:[]},expected_results:{slots:[{slot_id:'e1',atom_id:'e'}]},preconditions:[],open_issues:[]};
 const item={id:'synthetic-case',label:'合成',location:EXPECTED_REF,fields:{...f.fields,...(over.recomposed?{recomposition:{receipt:`rec:${'9'.repeat(64)}`,record}}:{})}};
 const run=frozenRun({groups:[cg.group],sources:cg.sources,items:[item],root:f.catalog.root,command_policy:policy}),catalog={...f.catalog,policy} as unknown as FlatCatalog;
 const lower=(plan:Record<string,unknown>)=>{const lowered=lowerPlanIrRecord(plan,{run,item,catalog:lockedTreeOf(catalog),objects:cg.objects});assert.ok(lowered.ok,JSON.stringify(lowered));return lowered.value;};
 return {run,catalog,objects:cg.objects,lower,check:(plan:unknown)=>checkPlanObject('plan.json',plan,run,lockedTreeOf(catalog),undefined,undefined,cg.objects)};
}
type Call={object:string;method:string;args:string[];keywords:Record<string,string|number>;file?:{path:string;content:string};author_step_refs?:string[]};
const host=(line:string,keywords:Record<string,string|number>={}):Call=>({object:'client',method:'shell',args:[line],keywords}),device=(line='demo show'):Call=>({object:'ORBIT_0',method:'command',args:[line],keywords:{}});
const FILE:Call={...host(''),args:[],file:{path:'/tmp/a.py',content:'x = 1\n'.repeat(700)}};
const flat=(steps:Call[],more:Record<string,unknown>={})=>({schema:'plan-ir@1',item:'synthetic-case',handling:'handled',text:'合成计划',steps,expects:[{after:steps.length,locator:LOCATOR}],...more});
/** The same steps as blocks named b0, b1 and so on; the last one is the observation. */
const blocks=(steps:Call[],more:Record<string,unknown>={})=>({schema:'plan-ir@1',item:'synthetic-case',handling:'handled',text:'合成计划',
 blocks:steps.map(({author_step_refs,...call},i)=>({id:`b${i}`,kind:i===steps.length-1?'OBSERVE_ASSERT':call.args[0]?.startsWith('demo set')?'CONFIG':'STEP',call,...(author_step_refs?{author_step_refs}:{}),...(i===steps.length-1?{assertions:[{id:'seen',output:`b${i}`,op:'abs_found',literal:EXPECTED,expectation:EXPECTED_REF,locator:LOCATOR}]}:{})})),
 block_context:{preconditions:[],causal_links:steps.flatMap((call,i)=>(call.args[0]?.startsWith('demo set')?[{from:`b${i}`,to:`b${steps.length-1}`,locator:LOCATOR}]:[])),responders:[]},obligations:[{expectation:EXPECTED_REF,status:'asserted',assertions:['seen']}],...more});
const said=(result:{problems:Array<{pointer:string;message:string}>})=>result.problems.map(({pointer,message})=>[pointer,message.split('；')[0]!.split('（按')[0]!]);
const AT_UNDO='In a step the program added to undo this command (no demo set): ';

test('a refusal names the step as the file has it: its position, the positions and the numbers in its text, and in the reason another check did not run',()=>{
 const w=world(),wrong=[FILE,{...device(),method:'none'},host('tail -f /tmp/x'),device()];
 assert.equal(w.check(flat([FILE,device('demo set 5'),host('ss -tln'),device()])).counts?.steps,8,'four written steps are eight sent ones');
 for(const [plan,call,at] of [[flat(wrong),'/steps/1','/steps/2'],[blocks(wrong),'/blocks/1/call','/blocks/2/call']] as const){
  const result=w.check(plan);
  assert.deepEqual(result.problems.map(row=>[row.code,row.pointer]),[['host_command_open',at],['case-compile.method_forbidden',call]]);
  assert.match(result.problems[1]!.message,new RegExp(`^${call} 写的是 ORBIT_0\\.none`));
  assert.ok(result.hub_checks!.find(row=>row.check==='expected_quotes')!.why!.includes(`(${call} (`)&&result.disclosure!.includes(`(${call} (`),result.disclosure);
 }
 assert.deepEqual(w.check(blocks([FILE,device('demo set 5'),device()])).hub_checks!.flatMap(row=>row.unread??[]).map(row=>row.pointer),['frozen item /fields/expected_nodes/0'],'a place outside the plan is told as it is');
 const echo=[FILE,device('demo set 5'),host('echo step 3 done'),device()],judged={after:3,text:'step 3 done',locator:LOCATOR,basis:'model_judgment',rationale:'x'};
 assert.deepEqual(said(w.check(flat(echo,{expects:[judged]}))),[['/expects/0/text','断言文字“step 3 done”就在它读取的第 3 步命令里']],'what the text quotes from the plan is left as it is');
});

test('a problem of a step the program put in names the step it belongs to, and says that the program added it',()=>{
 const w=world({policy:{confirmations:[{command_prefix:'/commands/no/demo/set',prompt:'Type YES',answer:'YES'}]}}),steps=[FILE,device('demo set 5'),device()],needs='该命令需要设备确认：运行器提示符参数写 Type YES，紧接着下一步在同一对象用同一方法只写应答 YES';
 assert.deepEqual(said(w.check(flat(steps))),[['/steps/1',AT_UNDO+needs]]);
 assert.deepEqual(said(w.check(blocks(steps))),[['/blocks/1/call',AT_UNDO+needs]]);
 const manual={cleanup_mode:'manual',manual_cleanup_blocks:[{step_or_block_id:'none',call:device('no demo set'),reason:'r',rationale:'r'}]},given=w.check(flat([FILE,device()],manual));
 assert.deepEqual(given.problems.filter(row=>row.message.includes(needs)).map(row=>[row.pointer,row.message]),[['/manual_cleanup_blocks/0',needs]],'an undo that the writer gave is his own');
 assert.deepEqual(given.review_flags!.map(flag=>flag.pointer),['/manual_cleanup_blocks/0']);
});

test('a number in a text is the one the file counts by, in either language, also for a step of the program and for one whose undo the writer gave',()=>{
 const w=world(),steps=[FILE,device('demo set 5'),device()],sent='Put this read in front of step 5. Position /steps/4: step 1, step 7, 第 5 步, 第 7 步, 第 20 轮, at http://192.0.2.1/steps/4, frozen item /fields/expected_nodes/0, {"slot":"/steps/3/args/2#0"}';
 const told=(plan:Record<string,unknown>)=>{const payload=w.lower(plan),read=readSlots(planDataOf(payload as unknown as Record<string,unknown>));assert.ok(read.ok);assert.equal(read.slots.steps.length,7);const terms=writerTerms(payload,read.slots)!;return [terms.text(sent),terms.nameOf(4),terms.nameOf(6)];};
 assert.deepEqual(told(flat(steps)),['Put this read in front of step 2. Position /steps/1: the step the program added for step 1, the step the program added for step 2, 第 2 步, 程序为第 2 步加的一步, 第 20 轮, at http://192.0.2.1/steps/4, frozen item /fields/expected_nodes/0, {"slot":"/steps/0/args/2#0"}','step 2','the step the program added for step 2']);
 assert.deepEqual(told(blocks(steps)),['Put this read in front of block 2. Position /blocks/1/call: the step the program added for block 1, the step the program added for block 2, 第 2 块, 程序为第 2 块加的一步, 第 20 轮, at http://192.0.2.1/steps/4, frozen item /fields/expected_nodes/0, {"slot":"/blocks/0/call/args/2#0"}','b1','the step the program added for block 2']);
 const manual={cleanup_mode:'manual',manual_cleanup_blocks:[{step_or_block_id:'none',call:device('no demo set'),reason:'r',rationale:'r'}]},given=w.lower(flat([FILE,device(),device()],manual)),read=readSlots(planDataOf(given as unknown as Record<string,unknown>));assert.ok(read.ok);
 assert.equal(writerTerms(given,read.slots)!.text('step 7, 第 7 步'),'entry 1 of manual_cleanup_blocks, manual_cleanup_blocks 第 1 条');
});

test('what is wrong with a written step is said once, not again for every step that the program made with it',()=>{
 const w=world({recomposed:true}),result=w.check(flat([{...FILE,author_step_refs:['a1','a9']},{...device('demo set 5'),author_step_refs:['a2','a9']},device()],{slot_bindings:[{slot:'e1',assertions:['1']}]}));
 assert.deepEqual(result.problems.map(row=>row.pointer),['/steps/0/author_step_refs/1','/steps/1/author_step_refs/1']);
});

test('a field the program makes from another one is named by the one that is in the file',()=>{
 const w=world({recomposed:true}),steps=[{...device('demo set 5'),author_step_refs:AUTHORED.map(row=>row.id)},host('ss -tln'),device()],judged={after:3,text:'ready',locator:{atom_id:'a1'},basis:'model_judgment',rationale:'x'};
 const plan=(more:Record<string,unknown>)=>flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}],...more});
 const quoted=w.check(plan({expects:[{after:3,locator:LOCATOR},judged]})).problems;
 assert.deepEqual(quoted.map(row=>row.pointer),['/expects/1/locator']);assert.match(quoted[0]!.message,/^The program makes quote from this field\. 模型判断的 quote 必须逐字引用/);
 const slots=w.check(plan({slot_bindings:[{slot:'e1',assertions:['7']}]})).problems;
 assert.deepEqual(slots.map(row=>row.pointer),['/slot_bindings']);assert.match(slots[0]!.message,/位置：\/slot_bindings\/0\/assertions\/0；看到："7"/);
 const made=blocks(steps,{slot_bindings:[{slot:'e1',assertions:['seen']}]}),unknown=w.check({...made,blocks:(made.blocks as Array<Record<string,unknown>>).map((block,i)=>(i===1?{...block,locator:LOCATOR}:block))}).problems;
 assert.deepEqual(unknown.map(row=>row.pointer),['/blocks/1/locator']);assert.match(unknown[0]!.message,/^The program makes quote from this field\. .*不认识的字段 quote；.*：\/blocks\/<序号>\/assertions\/<序号>\/locator、/);
});

test('a text that lists blocks lists those of the file, and calls a block of the program by the one it was added for',()=>{
 const w=world(),plan=blocks([FILE,device('demo set 5'),device()]),link=(from:string,to:string)=>w.check({...plan,block_context:{...plan.block_context,causal_links:[{from,to,locator:LOCATOR}]}}).problems.find(row=>row.pointer==='/block_context/causal_links/0')!.message;
 assert.match(link('none','b2'),/允许：from 取本条的步骤块 id：b0、b1、b2；/);
 assert.match(link('b1','cleanup_b1'),/终点 cleanup_b1 是 CONFIG 块（程序为第 2 块加的一步），.*本条的块 id（按计划顺序）：b0、b1、b2；/);
 assert.match(link('b1','b0'),/终点 b0（第 1 块）排在起点 b1（第 2 块）之前/);
});

test('an action of the author that no step carries out is told with the steps of the file',()=>{
 const w=world({recomposed:true}),steps=[FILE,{...device('demo set 5'),author_step_refs:['a1']},device()];
 const list=(plan:unknown)=>w.check(plan).problems.map(row=>[row.pointer,/看到：[^；]*/.exec(row.message)?.[0]]);
 assert.match(w.check(flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}]})).problems[0]!.message,/；位置：\/steps\/<序号>\/author_step_refs；/);
 assert.deepEqual(list(flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}]})),[['/steps','看到：计划共 3 步，写了 author_step_refs 的是 "a1"：第 2 步，没写的是第 1、3 步']]);
 assert.deepEqual(list(blocks(steps,{slot_bindings:[{slot:'e1',assertions:['seen']}]})),[['/blocks','看到：计划共 3 块，写了 author_step_refs 的是 "a1"：第 2 块（b1），没写的是第 1 块（b0）、第 3 块（b2）']]);
});

test('a hint names the strings of the file, on the first answer and on a kept one that is given with new hints',async()=>{
 const w=world(),dir=await mkdtemp(join(tmpdir(),'cc-check-places-')),runDir=join(dir,'run'),beside=join(dir,'cases','02','ready'),file=join(dir,'cases','01','plan','01.json');
 try{
  await writeDownload(runDir,w.run,w.catalog,w.objects);await mkdir(join(file,'..'),{recursive:true});await mkdir(beside,{recursive:true});
  await writeFile(file,JSON.stringify(flat([FILE,host('echo {{name:40|p_|_s}}'),device('demo set 5'),host('echo {{name:41|p_|_s}}'),device()])));
  for(const time of ['first','kept']){
   const answer=await runCheckPlan(['--file',file,'--run',runDir]),advice=(JSON.parse(answer.stdout) as {advice:string[]}).advice;
   assert.ok(advice.some(line=>line.includes('at /steps/1/args/0;')&&line.includes('at /steps/3/args/0.')),`${time}: ${advice.join('\n')}`);
   await writeFile(join(beside,'02.json'),JSON.stringify(w.lower(flat([device()])))); // a plan that is ready beside it is read for the hints of a kept answer
  }
  await writeFile(file,JSON.stringify(flat([FILE,{...device(),method:'none'},device()])));
  const refused=await runCheckPlan(['--file',file,'--run',runDir]);assert.equal(refused.code,1);assert.match(refused.stderr,/\(\/steps\/1: \/steps\/1 写的是 ORBIT_0\.none/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('a plan that is not plan-ir keeps the positions of its own steps',()=>{
 const w=world(),ir=flat([FILE,{...device(),method:'none'},host('tail -f /tmp/x'),device()]);
 assert.deepEqual(w.check(structuredClone(w.lower(ir))).problems.map(row=>row.pointer),['/steps/5','/steps/4']);
 assert.deepEqual(w.check(ir).problems.map(row=>row.pointer),['/steps/2','/steps/1']);
});
