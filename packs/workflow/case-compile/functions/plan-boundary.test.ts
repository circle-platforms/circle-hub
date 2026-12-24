import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertEnglish} from '../testing/english.ts';
import {caseGroup,frozenRun} from '../testing/frozen-run.ts';
import {lockedTreeOf,type FlatCatalog} from '../testing/locked-tree.ts';
import {frozenRunProblem,planBoundary,problemsOf,refusalsFor} from './plan-boundary.ts';
import {COMMAND_CATALOG,QUOTE,goodData} from './test-support.ts';
import type {Outcome} from './text.ts';

const outcome=(over:Partial<Outcome>):Outcome=>({verdict:'fail',code:'case-compile.x',statement:'合成的中文说明',grounds:[],tier:'blocking',item:'i',pointer:'/data/steps/0',...over});

test('the writer gets the English text of a refusal in place of the Chinese one, once, and everything else of it as it is',()=>{
 const gaps=[{document:'contract',pointer:'/steps/0',message:'第一处',english:'the first',verdict:'fail',allowed_seats:['a']},{document:'contract',pointer:'/steps/1',message:'第二处',verdict:'inconc'}];
 assert.deepEqual(problemsOf(outcome({data:{problems:gaps}})),[
  {document:'contract',pointer:'/steps/0',message:'the first',verdict:'fail',allowed_seats:['a'],code:'case-compile.x'},
  {document:'contract',pointer:'/steps/1',message:'refused by case-compile.x at /steps/1; this check gives its reason to people alone',verdict:'inconc',code:'case-compile.x'},
 ],'the words for people never stand in for those of the writer');
 // The command gate says a refusal to people and to the writer, so it gets the words of the Hub with the English beside them.
 assert.deepEqual(refusalsFor('both',outcome({data:{problems:gaps}})).map(row=>[row.message,row.english]),[['第一处','the first'],['第二处','refused by case-compile.x at /steps/1; this check gives its reason to people alone']]);
 assert.deepEqual(refusalsFor('both',outcome({data:{english:'the outcome'}})).map(row=>[row.message,row.english]),[['合成的中文说明','the outcome']]);
 assert.deepEqual(problemsOf(outcome({data:{english:'the outcome'}})),[{code:'case-compile.x',pointer:'/steps/0',message:'the outcome',verdict:'fail'}]);
 assert.deepEqual(problemsOf(outcome({code:undefined,reason:'missing_input',verdict:'inconc',pointer:undefined})),[{code:'missing_input',pointer:'',message:'refused by missing_input; this check gives its reason to people alone',verdict:'inconc'}]);
});

test('why a check did not run is said in English for every check, whatever is wrong with the plan or with its case',()=>{
 const cg=caseGroup({},{leases:{now:'2026-10-23T02:00:00.000Z',entries:[]}}),tree=lockedTreeOf(COMMAND_CATALOG as FlatCatalog);
 const run=(fields:Record<string,unknown>={})=>frozenRun({groups:[cg.group],sources:cg.sources,items:[{id:'doc:case-1',label:'合成用例',location:QUOTE.reference,fields}],root:(COMMAND_CATALOG as {root:string}).root,command_policy:(COMMAND_CATALOG as {policy:unknown}).policy});
 const check=(data:unknown,fields?:Record<string,unknown>,item='doc:case-1')=>planBoundary({run:run(fields),item,slots:{plan:[{text:'合成计划',quotes:[QUOTE],data}]},catalog:tree,objects:cg.objects}).coverage;
 const foreign=goodData();foreign.steps[0]!.object='nobody';
 const quotes=(rows:ReturnType<typeof check>)=>rows.find(row=>row.check==='expected_quotes')!.why!;
 const plans=[check(goodData()),check(foreign),check('x'),check(goodData(),{recomposition_late:{run:'run_x'}}),check(goodData(),{},'another item')];
 for(const row of plans.flat())if(row.why!==undefined)assertEnglish(row.why,row.check);
 assert.ok(quotes(plans[1]!).startsWith('contract_shape rejected this plan (/data/steps/0 '),quotes(plans[1]!));
 assert.ok(quotes(plans[3]!).startsWith('contract_shape could not decide on this plan'),quotes(plans[3]!));
 for(const [value,item] of [['x',null],[{run:'run_x',pack:'p',groups:[]},null],[run(),'nobody'],[run(),null]] as const)assertEnglish(frozenRunProblem(value,item).message);
});
