import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkPlanObject,forWriter,runCheckPlan,writerTerms} from './check-plan.ts';
import {listedEnglish,listed} from '../functions/refusal-form.ts';
import {lowerPlanIrRecord} from '../functions/plan-ir.ts';
import {readSlots} from '../functions/slots.ts';
import {planDataOf} from '../functions/subject.ts';
import {EXPECTED,EXPECTED_REF,fixture} from '../testing/blocks.ts';
import {caseGroup,frozenRun,writeDownload} from '../testing/frozen-run.ts';
import {lockedTreeOf,type FlatCatalog} from '../testing/locked-tree.ts';

// A plan-ir file is checked as the program sends it: a step that widens the terminal of a host, one step for each part of a file and the undo of each
// configuring command stand between and behind the steps of its writer, who has only the file.
const LOCATOR={reference:EXPECTED_REF},AUTHORED=['a1','a2'].map(id=>({id,kind:'action',text:`合成动作 ${id}`,quote_ref:`src:${'d'.repeat(64)}/kityminder@1/n/${id}`}));
function world(over:{policy?:Record<string,unknown>;recomposed?:boolean;title?:string}={}){
 const f=fixture(),cg=caseGroup({contract:f.contractDoc,profile:f.profileDoc,manifest:f.inventory},{leases:{now:'2026-10-23T02:00:00.000Z',entries:[]}}),policy={...f.catalog.policy,...over.policy};
 const record={schema:'recompose-record@2',test_case_identifier:{id:'SYN-BLOCK-1'},traceability:{source_atoms:[...AUTHORED,{id:'e',kind:'expectation',text:EXPECTED,quote_ref:EXPECTED_REF}]},test_inputs:{actions:[]},expected_results:{slots:[{slot_id:'e1',atom_id:'e'}]},preconditions:[],open_issues:[]};
 const item={id:'synthetic-case',label:'合成',location:EXPECTED_REF,fields:{...f.fields,...(over.title===undefined?{}:{title:over.title}),...(over.recomposed?{recomposition:{receipt:`rec:${'9'.repeat(64)}`,record}}:{})}};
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
const said=(result:{problems:Array<{pointer:string;message:string}>})=>result.problems.map(({pointer,message})=>[pointer,message.split('；')[0]!.split('（按')[0]!.split('. ')[0]!]);
const AT_UNDO='In the step no demo set, which the program added to undo this command: ';

test('a refusal names the step as the file has it: its position, the positions and the numbers in its text, and in the reason another check did not run',()=>{
 const w=world(),wrong=[FILE,{...device(),method:'none'},host('tail -f /tmp/x'),device()];
 assert.equal(w.check(flat([FILE,device('demo set 5'),host('ss -tln'),device()])).counts?.steps,8,'four written steps are eight sent ones');
 for(const [plan,call,at] of [[flat(wrong),'/steps/1','/steps/2'],[blocks(wrong),'/blocks/1/call','/blocks/2/call']] as const){
  const result=w.check(plan);
  assert.deepEqual(result.problems.map(row=>[row.code,row.pointer]),[['host_command_open',at],['case-compile.method_forbidden',call]]);
  assert.match(result.problems[1]!.message,/^ORBIT_0\.none is not a method that both the contract and the published profile allow/);
  assert.ok(result.hub_checks!.find(row=>row.check==='expected_quotes')!.why!.includes(`(${call} (`)&&result.disclosure!.includes(`(${call} (`),result.disclosure);
 }
 const probed=blocks([FILE,device(),host('ss -tln')]),answered=w.check({...probed,block_context:{...probed.block_context,responders:[{output:'b2',kind:'device',ref:'nobody',locator:LOCATOR}]}}).problems.find(row=>row.pointer==='/block_context/responders/0')!;
 assert.match(answered.message,/^the device responder "nobody" of output b2 \(the call client\.shell at \/blocks\/2\/call\) is none of the frozen device seats/);
 assert.deepEqual(w.check(blocks([FILE,device('demo set 5'),device()])).hub_checks!.flatMap(row=>row.unread??[]).map(row=>row.pointer),['frozen item /fields/expected_nodes/0'],'a place outside the plan is told as it is');
 const echo=[FILE,device('demo set 5'),host('echo step 3 done'),device()],judged={after:3,text:'step 3 done',locator:LOCATOR,basis:'model_judgment',rationale:'x'};
 assert.deepEqual(said(w.check(flat(echo,{expects:[judged]}))),[['/expects/0/text','the text "step 3 done" stands in the command at /steps/2, whose output this assertion reads']],'what the text quotes from the plan is left as it is');
});

// `after` counts from 1 and a pointer from 0, and the counts had the steps the program adds: 21,500 characters of thinking of eight writers and analysts of 3.42.1.
test('the answer a writer reads says how a pointer counts where it names a step by one, and gives no count of the plan as it is sent',()=>{
 const w=world(),told=(plan:unknown)=>JSON.parse(forWriter(JSON.stringify({mode:'plan',...w.check(plan)}))) as Record<string,unknown>,wrong=[FILE,{...device(),method:'none'},device()];
 const refused=told(flat(wrong));
 assert.deepEqual([Object.keys(refused).slice(0,4),refused.places,'counts' in refused],[['mode','ok','problems','places'],'A pointer counts from 0 and `after` from 1: /steps/1 is step 2.',false]);
 assert.deepEqual([told(blocks(wrong)).places,told(flat([device()])).places],[undefined,undefined],'a block has its id, and an answer that names no step needs no word on it');
 assert.deepEqual(Object.keys(told(structuredClone(w.lower(flat(wrong))))).includes('counts'),true,'a plan in the form it is sent in has the steps that are counted');
});

test('a check of a step without output is told which step it names and what that step is',()=>{
 const wait={object:'clock',method:'pause',args:['1'],keywords:{}},w=world(),problem=w.check(flat([FILE,device('demo set 5'),wait,device()],{expects:[{after:3,locator:LOCATOR}]})).problems.find(row=>row.pointer==='/expects/0/after')!;
 assert.match(problem.message,/^`after` names the step at \/steps\/2, a call of clock\.pause, which has no output that a check can read\. It has to name a step with a device command, a host shell /);
});

test('what a refusal quotes from a command, from the author, from a check or from the device is told as it stands, though it is spelled like a place of the plan',()=>{
 const w=world({recomposed:true}),steps=[{...FILE,author_step_refs:['a1']},{...device('demo set 5'),author_step_refs:['a2']},host('echo step 3 done'),device()],bound={slot_bindings:[{slot:'e1',assertions:['1']}]};
 const judged=(text:string)=>flat(steps,{...bound,expects:[{after:4,locator:LOCATOR},{after:3,text,locator:{atom_id:'e'},basis:'model_judgment',rationale:'x'}]});
 const found=(plan:unknown,code:string)=>w.check(plan).problems.find(row=>row.code===code)?.message??'';
 for(const text of ['step 9 ready','GET /data/index HTTP/2','GET /steps/4 HTTP/2'])assert.ok(found(judged(text.replaceAll(' ','[ \\t]+')),'text_already_escaped').endsWith(`the text is ${text}`),text);
 assert.match(found(flat([steps[0]!,steps[1]!,host('tail -f /data/steps/4/step 5'),device()],bound),'host_command_open'),/^tail -f runs in the foreground/);
 assert.match(found(flat([steps[0]!,steps[1]!,host('python3 /data/steps/4/server.py 80'),device()],bound),'host_command_open'),/^python3 \/data\/steps\/4\/server\.py runs in the foreground/);
 const reply='The import stopped at step 5 of 6: /data/steps/4.pem not found',refused=[{round:1,command:'demo set 5',normalized_command:'demo set 5',source:'execution_refused' as const,device_reply:reply,author_step_refs:[]}];
 const again=checkPlanObject('plan.json',flat(steps,bound),w.run,lockedTreeOf(w.catalog),undefined,undefined,w.objects,refused).advice;
 assert.ok(again![0]!.endsWith(`device reply: ${reply}`),again![0]);
 // The author's own sentence stands in the frozen item and not in the plan.
 const read=readSlots(planDataOf(w.lower(flat(steps,bound)) as unknown as Record<string,unknown>));assert.ok(read.ok);
 const terms=(source:unknown)=>writerTerms(w.lower(flat(steps,bound)),read.slots,[],source)!.text('用例原句是 "step 5 returns ready"');
 assert.deepEqual([terms(null),terms([{expected:'step 5 returns ready'}])],['用例原句是 "/steps/1 returns ready"','用例原句是 "step 5 returns ready"']);
});

test('a number held against a range alone is told with the two blocks that read the command, by the names of the file',()=>{
 const w=world(),plan=blocks([device(),device('demo set 5'),device()]) as unknown as {blocks:Array<Record<string,unknown>>},[first,,last]=plan.blocks;
 const number={id:'more',output:'b2',op:'number_after',literal:EXPECTED,min:1,max:99,expectation:EXPECTED_REF,locator:LOCATOR};
 Object.assign(first!,{kind:'CAPTURE',register:'kept'});(last!.assertions as unknown[]).push(number);
 const rows=()=>w.check(plan).problems.filter(row=>row.code==='reading_unused');
 assert.deepEqual(rows().map(row=>row.pointer),['/blocks/2/assertions/1']);
 assert.ok(rows()[0]!.message.startsWith('b0 and b2 both read "demo show", and nothing in the plan uses what the first of them got.'),rows()[0]!.message);
 number.max=1;assert.deepEqual(rows(),[],'one number alone needs no reading before it');
});

test('every member of an answer that names a place names it in the file: the members of a problem, a quote that was not read, the step a hint names, and a field that is missing',()=>{
 const w=world({recomposed:true}),steps=[{...FILE,author_step_refs:['a1']},{...device('demo set 5'),author_step_refs:['a2']},device()],bound={slot_bindings:[{slot:'e1',assertions:['1']}]};
 const lowered=w.lower(flat(steps,bound)),read=readSlots(planDataOf(lowered as unknown as Record<string,unknown>));assert.ok(read.ok);
 const [row]=writerTerms(lowered,read.slots)!.problems([{code:'x',pointer:'/steps/4',step_pointer:'/data/steps/4/args/0',requested_output:'/data/peer/log',message:'m'} as never]) as unknown as Array<Record<string,unknown>>;
 assert.deepEqual([row!.pointer,row!.step_pointer,row!.requested_output],['/steps/1','/steps/1/args/0','/data/peer/log']);
 const unread=w.check(flat([steps[0]!,{...steps[1]!,precondition_locator:{atom_id:'a1'}} as never,device()],bound)).hub_checks!.flatMap(check=>check.unread??[]).map(one=>one.pointer);
 assert.ok(unread.includes('/steps/1/precondition_locator'),JSON.stringify(unread));
 assert.deepEqual([1,4,5].map(n=>writerTerms(lowered,read.slots)!.nameOf(n)),['the step the program added for /steps/0','/steps/1','/steps/2']);
 const made=blocks(steps,{...bound,slot_bindings:[{slot:'e1',assertions:['seen']}],criteria:[{id:'k1',literal:'ready'}]});
 assert.ok(w.check(made).problems.some(problem=>problem.pointer==='/criteria/0/locator'),JSON.stringify(w.check(made).problems));
});

test('a check that did not run gives each refused place of the file once, and a position the file does not have is refused',()=>{
 const w=world(),why=(plan:unknown)=>w.check(plan).hub_checks!.find(row=>row.check==='expected_quotes')!.why;
 const plan=blocks([FILE,device('demo set 5'),device()]),worded={...plan,blocks:(plan.blocks as Array<Record<string,unknown>>).map((block,i)=>(i===0?{...block,description:'two\nlines'}:block))};
 assert.equal(why(worded),'contract_shape rejected this plan (/blocks/0/description (case-compile.slots_invalid)); Hub skips quote checks until prerequisites pass');
 assert.equal(JSON.stringify(w.check(worded)).includes('"refused"'),false,'the places are in the reason alone');
 const beyond=w.check(flat([FILE,device('demo set 5'),device()],{expects:[{after:4,locator:LOCATOR}],execution_requirements:[{after:9,expectation:EXPECTED_REF,criterion:'x'}]}));
 assert.deepEqual(beyond.problems.filter(row=>row.code==='after_out_of_range').map(row=>[row.pointer,row.message]),[['/expects/0/after','after is 4, and this file has 3 steps'],['/execution_requirements/0/after','after is 9, and this file has 3 steps']]);
});

test('a problem of a step the program put in names the step it belongs to, and says that the program added it',()=>{
 const w=world({policy:{confirmations:[{command_prefix:'/commands/no/demo/set',prompt:'Type YES',answer:'YES'}]}}),steps=[FILE,device('demo set 5'),device()],needs='this command needs a confirmation on the device: the prompt parameter of the executor is "Type YES", and the very next step, on the same object with the same method, holds only the answer "YES"';
 assert.deepEqual(said(w.check(flat(steps))),[['/steps/1',AT_UNDO+needs]]);
 assert.deepEqual(said(w.check(blocks(steps))),[['/blocks/1/call',AT_UNDO+needs]]);
 const manual={cleanup_mode:'manual',manual_cleanup_blocks:[{step_or_block_id:'none',call:device('no demo set'),reason:'r',rationale:'r'}]},given=w.check(flat([FILE,device()],manual));
 assert.deepEqual(given.problems.filter(row=>row.message.includes(needs)).map(row=>[row.pointer,row.message]),[['/manual_cleanup_blocks/0',needs]],'an undo that the writer gave is his own');
});

test('a number of a step becomes the pointer of the file in an English text and the number of the file in a Chinese one, also for a step of the program and for one whose undo the writer gave',()=>{
 const w=world(),steps=[FILE,device('demo set 5'),device()],sent='Put this read in front of step 5. Position /steps/4: step 1, step 7, 第 5 步, 第 7 步, 第 20 轮, at http://192.0.2.1/steps/4, frozen item /fields/expected_nodes/0, {"slot":"/steps/3/args/2#0"}';
 const told=(plan:Record<string,unknown>)=>{const payload=w.lower(plan),read=readSlots(planDataOf(payload as unknown as Record<string,unknown>));assert.ok(read.ok);assert.equal(read.slots.steps.length,7);const terms=writerTerms(payload,read.slots)!;return [terms.text(sent),terms.nameOf(4),terms.nameOf(6)];};
 assert.deepEqual(told(flat(steps)),['Put this read in front of /steps/1. Position /steps/1: the step the program added for /steps/0, the step the program added for /steps/1, 第 2 步, 程序为第 2 步加的一步, 第 20 轮, at http://192.0.2.1/steps/4, frozen item /fields/expected_nodes/0, {"slot":"/steps/0/args/2#0"}','/steps/1','the step the program added for /steps/1']);
 assert.deepEqual(told(blocks(steps)),['Put this read in front of /blocks/1. Position /blocks/1/call: the step the program added for /blocks/0, the step the program added for /blocks/1, 第 2 块, 程序为第 2 块加的一步, 第 20 轮, at http://192.0.2.1/steps/4, frozen item /fields/expected_nodes/0, {"slot":"/blocks/0/call/args/2#0"}','b1','the step the program added for /blocks/1']);
 const manual={cleanup_mode:'manual',manual_cleanup_blocks:[{step_or_block_id:'none',call:device('no demo set'),reason:'r',rationale:'r'}]},given=w.lower(flat([FILE,device(),device()],manual)),read=readSlots(planDataOf(given as unknown as Record<string,unknown>));assert.ok(read.ok);
 assert.equal(writerTerms(given,read.slots)!.text('step 7, 第 7 步'),'/manual_cleanup_blocks/0, manual_cleanup_blocks 第 1 条');
});

test('what is wrong with a written step is said once, not again for every step that the program made with it',()=>{
 const w=world({recomposed:true}),result=w.check(flat([{...FILE,author_step_refs:['a1','a9']},{...device('demo set 5'),author_step_refs:['a2','a9']},device()],{slot_bindings:[{slot:'e1',assertions:['1']}]}));
 assert.deepEqual(result.problems.map(row=>row.pointer),['/steps/0/author_step_refs/1','/steps/1/author_step_refs/1']);
});

test('a field the program makes from another one is named by the one that is in the file, and a step named as the expected result of a check is refused before that',()=>{
 const w=world({recomposed:true}),steps=[{...device('demo set 5'),author_step_refs:AUTHORED.map(row=>row.id)},host('ss -tln'),device()],judged={after:3,text:'ready',locator:{atom_id:'a1'},basis:'model_judgment',rationale:'x'};
 const plan=(more:Record<string,unknown>)=>flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}],...more});
 const step=w.check(plan({expects:[{after:3,locator:LOCATOR},judged]})).problems;
 assert.deepEqual(step.map(row=>[row.pointer,row.message]),[['/expects/1/locator','{"atom_id":"a1"} is no expected result of the case. The case has e ("'+EXPECTED+'"): write locator {"atom_id": "<id>"} with this id, or leave it out']]);
 const slots=w.check(plan({slot_bindings:[{slot:'e1',assertions:['7']}]})).problems;
 assert.deepEqual(slots.map(row=>row.pointer),['/slot_bindings']);assert.match(slots[0]!.message,/\(at \/slot_bindings\/0\/assertions\/0; got "7"; /);
 const made=blocks(steps,{slot_bindings:[{slot:'e1',assertions:['seen']}]}),unknown=w.check({...made,blocks:(made.blocks as Array<Record<string,unknown>>).map((block,i)=>(i===1?{...block,locator:LOCATOR}:block))}).problems;
 assert.deepEqual(unknown.map(row=>row.pointer),['/blocks/1/locator']);assert.match(unknown[0]!.message,/^The program makes quote from this field\. unknown field quote .* at \/blocks\/<n>\/assertions\/<n>\/locator, /);
});

const linked=(from:string,to:string)=>{const plan=blocks([FILE,device('demo set 5'),device()]);return world().check({...plan,block_context:{...plan.block_context,causal_links:[{from,to,locator:LOCATOR}]}}).problems.find(row=>row.pointer==='/block_context/causal_links/0')!.message;};
test('a text about the links of a plan names a block by its id, also one that the program added, and by no number',()=>{
 assert.match(linked('b1','cleanup_b1'),/`to` is cleanup_b1, a CONFIG block, which returns no device output/);
 assert.match(linked('b1','b0'),/`to` is b0, which stands before `from` \(b1\)/);
 for(const text of [linked('none','b2'),linked('b1','cleanup_b1'),linked('b1','b0')])assert.doesNotMatch(text,/[\u3000-\u9fff\uff00-\uffef]|\b(?:step|block) \d/);
});
test('a text that lists blocks lists those of the file',()=>{
 assert.match(linked('none','b2'),/allowed: `from` is the id of a step block of this plan: b0, b1, b2[;).]/);
 assert.match(linked('b1','cleanup_b1'),/The ids of the blocks of this plan, in its order: b0, b1, b2[;).]/);
});

test('the list of all blocks is that of the file in an English text and in a Chinese one, whole or cut off',()=>{
 const w=world(),payload=w.lower(blocks([FILE,device('demo set 5'),device()])),read=readSlots(planDataOf(payload as unknown as Record<string,unknown>));assert.ok(read.ok);
 const terms=writerTerms(payload,read.slots)!,ids=read.slots.steps.map(step=>step.id!);assert.ok(ids.length>3,ids.join());
 assert.deepEqual([12,2].map(limit=>terms.text(`allowed: ${listedEnglish(ids,limit)}. Next: x`)),['allowed: b0, b1, b2. Next: x','allowed: b0, b1... (3 total). Next: x']);
 assert.equal(terms.text(`允许：${listed(ids)}；`),'允许：b0、b1、b2；');
});

test('an action of the author that no step carries out is told with the steps of the file',()=>{
 const w=world({recomposed:true}),steps=[FILE,{...device('demo set 5'),author_step_refs:['a1']},device()];
 const list=(plan:unknown)=>w.check(plan).problems.map(row=>[row.pointer,/got "a1" in [^;]*/.exec(row.message)?.[0]]);
 assert.match(w.check(flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}]})).problems[0]!.message,/\(at \/steps\/<n>\/author_step_refs; /);
 assert.deepEqual(list(flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}]})),[['/steps','got "a1" in /steps/1, none in /steps/0, /steps/2']]);
 assert.deepEqual(list(blocks(steps,{slot_bindings:[{slot:'e1',assertions:['seen']}]})),[['/blocks','got "a1" in b1, none in b0, b2']]);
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
  const refused=await runCheckPlan(['--file',file,'--run',runDir]);assert.equal(refused.code,1);assert.match(refused.stderr,/\(\/steps\/1: ORBIT_0\.none is not a method/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('a plan that is not plan-ir keeps the positions of its own steps',()=>{
 const w=world(),ir=flat([FILE,{...device(),method:'none'},host('tail -f /tmp/x'),device()]);
 assert.deepEqual(w.check(structuredClone(w.lower(ir))).problems.map(row=>row.pointer),['/steps/5','/steps/4']);
 assert.deepEqual(w.check(ir).problems.map(row=>row.pointer),['/steps/2','/steps/1']);
});

test('a replacement names the address of the author as he wrote it, whatever letters the draft has',()=>{
 const w=world({recomposed:true,title:'访问 2001:db8::61'}),steps=[{...host('echo ${addr:one}'),author_step_refs:['a1']},{...device(),author_step_refs:['a2']}];
 const lowered=w.lower(flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}],address_bindings:{one:{role:'custom',family:'ipv6',literal:'fd00:1::9',author_case_literal:'2001:DB8::61'}}}));
 assert.deepEqual(/"replacements":(\[[^\]]*\])/.exec(JSON.stringify(lowered))?.[1],'[{"case":"2001:db8::61","bed":"fd00:1::9"}]');
});

test('an address of the author that the plan puts on the other side of a network of the author is told to the writer as advice, and refuses nothing',()=>{
 const w=world({recomposed:true,title:'192.0.2.0/24 与 192.0.2.9'}),custom=(literal:string,author_case_literal:string)=>({role:'custom',family:'ipv4',literal,author_case_literal}),steps=[{...host('echo ${addr:net}/24 ${addr:one}'),author_step_refs:['a1']},{...device(),author_step_refs:['a2']}];
 const answer=(one:string)=>w.check(flat(steps,{slot_bindings:[{slot:'e1',assertions:['1']}],address_bindings:{net:custom('198.51.100.0','192.0.2.0/24'),one:custom(one,'192.0.2.9')}}));
 const turned=answer('203.0.113.5'),line="The plan has 198.51.100.0/24 in the place of the author's 192.0.2.0/24. The author's 192.0.2.9 lies inside 192.0.2.0/24, but 203.0.113.5, which stands in its place, lies outside 198.51.100.0/24.";
 assert.deepEqual([turned.advice?.[0],turned.turned_networks,turned.addresses],[line,[line],{net:'198.51.100.0',one:'203.0.113.5'}]);
 const kept=answer('198.51.100.5');assert.deepEqual([kept.turned_networks,JSON.stringify(kept.advice??[]).includes('in the place of')],[undefined,false]);
 const places=(result:typeof turned)=>result.problems.map(({code,pointer})=>[code,pointer]);assert.deepEqual(places(turned),places(kept));
});
