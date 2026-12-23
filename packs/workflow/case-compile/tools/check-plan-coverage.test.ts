import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkPlanObject} from './check-plan.ts';
import {caseGroup,frozenRun} from '../testing/frozen-run.ts';
import {lockedTreeOf,type FlatCatalog} from '../testing/locked-tree.ts';
import {cellFixture,cellPlan} from '../testing/blocks.ts';
import {COMMAND_CATALOG,QUOTE,goodData} from '../functions/test-support.ts';

const LEASES={now:'2026-10-23T02:00:00.000Z',entries:[]};
const baseGroup=caseGroup({},{leases:LEASES});
const CODE='case-compile.author_step_unreferenced';
const SOURCE='src:'+'a'.repeat(64),RECEIPT='rec:'+'9'.repeat(64),CASE_ID='980000000000044789';
const atom=(id:string,kind:string,text:string,node:string)=>({id,kind,quote_ref:SOURCE+'/kityminder@1/n/'+node,span:[0,[...text].length],text});
const record=(extra:Array<Record<string,unknown>>=[])=>({
 schema:'recompose-record@2',
 test_case_identifier:{id:CASE_ID,node:'n/1',source_ref:SOURCE},
 test_objective:{text:'配置组件健康检查间隔',quote_ref:SOURCE+'/kityminder@1/n/i1',verbatim:true},
 traceability:{source_atoms:[atom('a1','intent','配置组件健康检查间隔','i1'),atom('a2','action','HA 已配置','s2'),atom('a3','action','配置组件健康检查间隔 60','s3'),{id:'a4',kind:'expectation',quote_ref:QUOTE.reference,span:[0,6],text:QUOTE.text},...extra]},
 expected_results:{statement:{text:QUOTE.text,quote_ref:QUOTE.reference,verbatim:true},method:null,slots:[{slot_id:'e1',atom_id:'a4',evidence_refs:[],knowledge_location:'has_verification_knowledge',proposal:null}]},
 preconditions:[],
 test_inputs:{actions:[]},
 open_issues:[],
});
const proof=(rec:Record<string,unknown>=record())=>({receipt:RECEIPT,run:'run_synthetic_recompose',source:SOURCE,conditional_on_judgment:true,record:rec});
const frozen=(fields:Record<string,unknown>)=>frozenRun({run:'run_synthetic_plan',groups:[baseGroup.group],sources:baseGroup.sources,items:[{id:'doc:case-1',label:'合成用例',location:QUOTE.reference,fields}],root:(COMMAND_CATALOG as {root:string}).root,command_policy:(COMMAND_CATALOG as {policy:unknown}).policy,extra:{pack:'case-compile@3.21.6'}});
const declared=()=>({receipt:RECEIPT,case_id:CASE_ID,slots:[{slot:'e1',assertions:['1']}],rebindings:[]});
const flat=(refs:Array<string[]|undefined>):Record<string,unknown>=>{
 const data=goodData() as unknown as Record<string,any>;data.recomposition=declared();
 refs.forEach((ids,index)=>{if(ids!==undefined)data.steps[index].author_step_refs=ids;});
 return {item:'doc:case-1',handling:'handled',slots:{plan:[{text:'合成计划',quotes:[QUOTE],data}]}};
};
const check=(value:unknown,fields:Record<string,unknown>={recomposition:proof()})=>checkPlanObject('plan.json',value,frozen(fields),lockedTreeOf(COMMAND_CATALOG as FlatCatalog),undefined,undefined,baseGroup.objects);
const own=(result:ReturnType<typeof check>)=>result.problems.filter(row=>row.code===CODE);
const has=(text:string,...parts:string[])=>{for(const part of parts)assert.ok(text.includes(part),`missing ${JSON.stringify(part)} in: ${text}`);};

test('a flat plan whose steps name every authored action is accepted, and the Hub check that ran says so',()=>{
 const result=check(flat([['a2'],['a3'],undefined]));
 assert.equal(result.ok,true,JSON.stringify(result.problems));
 const row=result.hub_checks!.find(entry=>entry.check==='author_step_coverage')!;assert.ok(row,'the plan check runs the coverage check of the Hub');
 assert.equal(row.ran,true);assert.equal(row.problems,0);
});

test('an action no step names is refused with its id and text, the steps that do carry ids, the ids allowed and the next steps (round 36, a2)',()=>{
 const result=check(flat([['a3'],undefined,undefined]));
 assert.equal(result.ok,false);
 const problems=own(result);assert.equal(problems.length,1,JSON.stringify(result.problems));
 const problem=problems[0]!;
 assert.equal(problem.verdict,'fail');assert.equal(problem.pointer,'/steps');
 has(problem.message,
  'no step of the plan says that it carries out the test step a2 ("HA 已配置")','author_step_refs',
  '/slots/plan/0/data/steps/<n>/author_step_refs',
  'got "a3" in /steps/0, none in /steps/1, /steps/2',
  'allowed: a2, a3','/fields/recomposition/record/traceability/source_atoms',
  'add "a2" to the author_step_refs of the step that carries it out','add the step that does','in your final reply','coordinator');
 assert.ok(!problem.message.includes('test step a3'),'the covered action is not named as a gap: '+problem.message);
 assert.equal(result.hub_checks!.find(entry=>entry.check==='author_step_coverage')!.problems,1);
});

test('two actions no step names are two refusals, each with its own text',()=>{
 const result=check(flat([undefined,undefined,undefined]));
 const problems=own(result);assert.equal(problems.length,2,JSON.stringify(result.problems));
 has(problems[0]!.message,'the test step a2 ("HA 已配置")','got none in any step');
 has(problems[1]!.message,'the test step a3 ("配置组件健康检查间隔 60")');
});

test('one step may name several actions and one action may be named by several steps',()=>{
 assert.equal(own(check(flat([['a2','a3'],undefined,undefined]))).length,0);
 assert.equal(own(check(flat([['a2'],['a3'],['a2','a3']]))).length,0);
});

test('an id that is no author step of the case covers nothing, and the refusal says which ids the plan wrote (an ordinal, a typo)',()=>{
 const result=check(flat([['a3'],['2'],undefined]));
 const problems=own(result);assert.equal(problems.length,1,JSON.stringify(result.problems));
 has(problems[0]!.message,'the test step a2','"a3" in /steps/0','"2" in /steps/1','allowed: a2, a3');
});

test('the intent and the expectation of the record are not author steps: an id naming them covers nothing and they need none',()=>{
 const result=check(flat([['a2'],['a3'],['a1','a4']]));
 assert.equal(own(result).length,0,JSON.stringify(result.problems));
});

test('a case whose record holds no authored action, or no record at all, has nothing to cover',()=>{
 const noAction=record();noAction.traceability.source_atoms=noAction.traceability.source_atoms.filter(entry=>entry.kind!=='action');
 assert.equal(own(check(flat([undefined,undefined,undefined]),{recomposition:proof(noAction)})).length,0);
 const withoutRecord=flat([undefined,undefined,undefined]);delete (withoutRecord.slots as any).plan[0].data.recomposition;
 const result=check(withoutRecord,{});
 assert.equal(own(result).length,0,JSON.stringify(result.problems));assert.equal(result.hub_checks!.find(entry=>entry.check==='author_step_coverage')!.ran,true);
});

test('a case declared skipped with its reason is not judged: nothing was planned that could cover anything',()=>{
 const result=check({item:'doc:case-1',handling:'skipped',reason:'测试环境没有这台设备'});
 assert.equal(result.ok,true);assert.equal(result.kind,'skipped');assert.deepEqual(result.problems,[]);
});

function blockRun(rec:Record<string,unknown>){
 const f=cellFixture(),cg=caseGroup({contract:f.contractDoc,profile:f.profileDoc,manifest:f.inventory},{leases:LEASES});
 return {f,objects:cg.objects,run:frozenRun({run:'run_synthetic_plan',groups:[cg.group],sources:cg.sources,items:[{id:'synthetic-case',label:'合成取格用例',location:f.fields.expected_nodes[0].reference,fields:{...f.fields,recomposition:proof(rec)}}],root:f.catalog.root,command_policy:f.catalog.policy,extra:{pack:'case-compile@3.21.6'}})};
}
const blockItem=(data:unknown)=>({item:'synthetic-case',handling:'handled',slots:{plan:[{text:'合成块计划',quotes:[QUOTE],data}]}});
const blockRecord=()=>{const rec=record();rec.traceability.source_atoms=rec.traceability.source_atoms.map(entry=>entry.id==='a4'?{...entry,quote_ref:cellFixture().fields.expected_nodes[0].reference,text:cellFixture().fields.expected_nodes[0].text}:entry);return rec;};
const withRefs=(refs:Array<string[]|undefined>)=>{const data=cellPlan() as unknown as Record<string,any>;refs.forEach((ids,index)=>{if(ids!==undefined)data.blocks[index].author_step_refs=ids;});return data;};

test('a block plan is judged on its blocks: an action no block names is refused at /blocks with the block ids',()=>{
 const {f,run,objects}=blockRun(blockRecord());
 const data=withRefs([['a3'],undefined]);
 const result=checkPlanObject('plan.json',blockItem(data),run,lockedTreeOf(f.catalog),undefined,undefined,objects);
 const problems=own(result);assert.equal(problems.length,1,JSON.stringify(result.problems));
 assert.equal(problems[0]!.verdict,'fail');assert.equal(problems[0]!.pointer,'/blocks');
 has(problems[0]!.message,'no block of the plan says that it carries out the test step a2 ("HA 已配置")','/slots/plan/0/data/blocks/<n>/author_step_refs',`got "a3" in ${data.blocks[0].id}, none in ${data.blocks.slice(1).map((block:{id:string})=>block.id).join(', ')}; `,'allowed: a2, a3','add "a2" to the author_step_refs of the block that carries it out');
});

test('a block plan whose blocks name every authored action has no coverage refusal',()=>{
 const {f,run,objects}=blockRun(blockRecord());
 const result=checkPlanObject('plan.json',blockItem(withRefs([['a2'],['a3']])),run,lockedTreeOf(f.catalog),undefined,undefined,objects);
 assert.equal(own(result).length,0,JSON.stringify(result.problems));
 assert.equal(result.hub_checks!.find(entry=>entry.check==='author_step_coverage')!.problems,0);
});

test('an author_step_refs that names no author step of the case is refused where it stands, also when every action is covered',()=>{
 const result=check(flat([['a2'],['a3','a5'],undefined]));
 assert.equal(result.ok,false);
 assert.equal(own(result).length,0,'coverage itself is complete: '+JSON.stringify(result.problems));
 const stray=result.problems.filter(row=>row.pointer==='/steps/1/author_step_refs/1');
 assert.equal(stray.length,1,JSON.stringify(result.problems));
 has(stray[0]!.message,'author_step_refs has "a5"','author step ids are a2, a3','omit author_step_refs');
 assert.equal(check(flat([['a2'],['a3'],undefined])).ok,true);
});
