import assert from 'node:assert/strict';
import {test} from 'node:test';
import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {fixture,plan,call,assertion,EXPECTED_REF,BLOCK_ROOT} from '../testing/blocks.ts';
import {checkExpectedSources} from './checks.ts';
import { reviewRecipes } from './generate-workbook.ts';
import {readSlots} from './slots.ts';
import {labelOf} from './generated/vocabulary.ts';
import type {PlanSlots} from './slots.ts';

const f=fixture();
const SENTENCE='合成应答带有签名记录',LITERAL='SYNTH-SIG',RATIONALE='模型选择应答里的签名记录名作为检查点；这是模型判断，由上机验证裁定';
const quote=()=>({reference:EXPECTED_REF,text:SENTENCE});
const nodes=()=>[{reference:EXPECTED_REF,text:SENTENCE}];
const criterion=(over:Record<string,unknown>={})=>({id:'c_sig',expectation:EXPECTED_REF,quote:quote(),kind:'literal',operator:'abs_found',literal:LITERAL,rationale:RATIONALE,scope_root:BLOCK_ROOT,...over});
function blockPlan(literal=LITERAL,over:Record<string,unknown>={}):PlanSlots{
 const data=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[{...assertion('a_sig','observe','abs_found'),literal,quote:quote(),expectation:EXPECTED_REF,criterion:'c_sig'}]}]);
 data.criteria=[criterion({literal,...over})];
 return data;
}
function flatPlan(text=LITERAL,over:Record<string,unknown>={}):PlanSlots{
 return {bucket:'bed-a',blocks:[],replacements:[],steps:[call()],expects:[{text,quote:quote(),after:1,basis:'model_judgment',rationale:RATIONALE,...over}]} as PlanSlots;
}
const check=(data:PlanSlots,extra:Record<string,unknown>={})=>checkExpectedSources(f.subject(data,{expected_nodes:nodes(),...extra}));
const verdicts=(data:PlanSlots,extra:Record<string,unknown>={})=>check(data,extra).map(row=>row.verdict);

function review(declaration:Record<string,unknown>,change:(claim:any,run:any)=>void=()=>{}){
 const run={run:'run_00000000000000000000000002',predecessor:'run_00000000000000000000000001',runner:'synthetic-reviewer',pack:TABLE.review_pack.id+'@'+TABLE.review_pack.version,pack_digest:'b'.repeat(64),items:[{id:'criterion',fields:{criterion:declaration,author_run:'run_00000000000000000000000001'}}]};
 const claim={statement:{code:'accept'},warrant:{producer:'model',id:'synthetic-model',independence:'human_non_author'},qualifier:{epistemic:'model_judgment'},validity:{status:'valid'}};
 const result={schema:'validation@1',run:run.run,acceptance:'accepted',locks:{pack:run.pack,pack_digest:run.pack_digest},partitions:{accepted:[{item:'criterion',requirements:[{requirement:'review',status:'satisfied',claims:[claim]}]}]}};
 change(claim,run);
 return {run:{external:null,meta:{kind:'run',record:'c'.repeat(64)},model:{kind:'run',body:run}},result:{external:null,meta:{kind:'validation_result',record:'d'.repeat(64)},model:{kind:'validation_result',body:result}}};
}

test('control: the same descriptive expectation with an accepted independent review is grounded as before',()=>{
 const out=check(blockPlan(),{criteria_review:review(criterion())});
 assert.deepEqual(out.map(row=>row.verdict),['pass'],JSON.stringify(out));
 const data=out[0].data as {typed_criteria:Array<Record<string,unknown>>;model_criteria?:unknown};
 assert.equal(data.typed_criteria.length,1);assert.equal(data.typed_criteria[0].reviewer,'synthetic-reviewer');assert.equal(data.model_criteria,undefined);
});

for(const [name,evidence] of [['nothing is bound',undefined],['the Hub froze an empty pair',{result:null,run:null}]] as const)test('a typed criterion the model wrote itself is accepted without a review when '+name,()=>{
 const out=check(blockPlan(),evidence===undefined?{}:{criteria_review:evidence});
 assert.deepEqual(out.map(row=>row.verdict),['pass'],JSON.stringify(out));
 const row=out[0],data=row.data as {typed_criteria:unknown[];model_criteria:Array<Record<string,unknown>>};
 assert.deepEqual(data.typed_criteria,[]);assert.equal(data.model_criteria.length,1);
 const judged=data.model_criteria[0];
 assert.deepEqual({criterion:judged.criterion,expectation:judged.expectation,assertion:judged.assertion,basis:judged.basis,literal:judged.literal,reviewed:judged.reviewed,status:judged.status,decided_by:judged.decided_by,conditional_on_judgment:judged.conditional_on_judgment},{criterion:'c_sig',expectation:EXPECTED_REF,assertion:'a_sig',basis:'model_judgment',literal:LITERAL,reviewed:false,status:'未确认',decided_by:labelOf('producer_kind','model'),conditional_on_judgment:true});
 assert.equal(judged.rationale,RATIONALE);assert.deepEqual(judged.quote,quote());
 for(const word of [labelOf('expectation_basis','model_judgment'),labelOf('qualifier_mark','conditional_on_judgment'),'未确认','测试执行','独立复核'])assert.ok(row.statement.includes(word),word+' / '+row.statement);
 assert.deepEqual(row.judgment_sources,['/plan/0']);
 assert.equal(row.tier,'blocking');
});

// Decision 260: the root a checkpoint was written under is recorded and not compared with the root of the run that judges the plan.
test('a checkpoint written under another knowledge root is judged like any other',()=>{
 const data=blockPlan();data.criteria![0].scope_root='e'.repeat(64);
 const out=check(data);
 assert.deepEqual(out.map(row=>row.verdict),['pass'],JSON.stringify(out));
});

test('the checkpoint stays a parsed literal: the assertion and its criterion must name the same checkable value',()=>{
 for(const [name,mutate] of [
  ['another literal in the criterion',(data:PlanSlots)=>{data.criteria![0].literal='SYNTH-KEY';}],
  ['another operator',(data:PlanSlots)=>{data.criteria![0].operator='found';}],
  ['another kind',(data:PlanSlots)=>{data.criteria![0].kind='count';}],
  ['a quote that is not the assertion\'s',(data:PlanSlots)=>{data.criteria![0].quote={reference:EXPECTED_REF,text:'另一句'};}],
  ['another expectation',(data:PlanSlots)=>{data.criteria![0].expectation=EXPECTED_REF+'/other';}],
 ] as Array<[string,(data:PlanSlots)=>void]>){
  const data=blockPlan();mutate(data);
  const out=check(data);assert.ok(out.length>0&&out.every(row=>row.verdict!=='pass'),name+': '+JSON.stringify(out));
  assert.ok(out.some(row=>row.verdict==='fail'),name+': '+JSON.stringify(out));
 }
});

for(const literal of ['SYNTH-SIG\nSYNTH-KEY','=SYNTH-SIG','SYNTH-SIG {0}','SYNTH-SIG {}',' SYNTH-SIG ','SYNTH-SIG\t'])test('a model-written checkpoint that is not a single-line value is refused in block and flat plans alike: '+JSON.stringify(literal),()=>{
 const block=check(blockPlan(literal)),flat=check(flatPlan(literal));
 assert.ok(block.some(row=>row.verdict==='fail')&&block.every(row=>row.verdict!=='pass'),JSON.stringify(block));
 assert.ok(flat.some(row=>row.verdict==='fail')&&flat.every(row=>row.verdict!=='pass'),JSON.stringify(flat));
});

test('the quote still binds the author\'s own expectation word for word',()=>{
 for(const [name,value] of [['a sentence the author did not write','另一句期望'],['the title instead of the expectation','合成 ORBIT/COMET 用例']] as const){
  const data=blockPlan();data.blocks[0].assertions[0].quote={reference:EXPECTED_REF,text:value};data.criteria![0].quote={reference:EXPECTED_REF,text:value};
  const out=check(data);assert.ok(out.some(row=>row.verdict==='fail'&&row.code==='case-compile.expect_not_in_quote'),name+': '+JSON.stringify(out));assert.ok(out.every(row=>row.verdict!=='pass'),name);
 }
 const elsewhere=blockPlan();assert.ok(check(elsewhere,{expected_nodes:[{reference:EXPECTED_REF+'/other',text:SENTENCE}]}).every(row=>row.verdict!=='pass'));
});

test('an expectation without a typed criterion is not given one: it stays unknown and the next step names no review',()=>{
 const data=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[{...assertion('a_sig','observe','abs_found'),literal:LITERAL,quote:quote(),expectation:EXPECTED_REF}]}]);
 const out=check(data);assert.deepEqual(out.map(row=>row.verdict),['inconc'],JSON.stringify(out));
 const missing=out[0].missing!;assert.ok(missing.includes('类型化判据'),missing);assert.ok(!missing.includes('复核'),missing);
 for(const word of ['criteria','未确认','执行器只在输出里找 literal'])assert.ok(missing.includes(word),word+' / '+missing);
});

test('a review that is bound is still verified as before: a refusal is not bypassed by falling back to the model\'s judgment',()=>{
 const rejected=check(blockPlan(),{criteria_review:review(criterion(),claim=>{claim.statement.code='reject';})});
 assert.deepEqual(rejected.map(row=>row.verdict),['inconc'],JSON.stringify(rejected));
 const own=check(blockPlan(),{criteria_review:review(criterion(),claim=>{claim.warrant.independence='not_independent';})});
 assert.deepEqual(own.map(row=>row.verdict),['inconc'],JSON.stringify(own));
 const half=check(blockPlan(),{criteria_review:{result:review(criterion()).result,run:null}});
 assert.deepEqual(half.map(row=>row.verdict),['inconc'],JSON.stringify(half));
 const other=check(blockPlan(),{criteria_review:{result:null,run:review(criterion()).run}});
 assert.deepEqual(other.map(row=>row.verdict),['inconc'],JSON.stringify(other));
 for(const odd of ['x',[],0,true])assert.deepEqual(check(blockPlan(),{criteria_review:odd}).map(row=>row.verdict),['inconc'],JSON.stringify(odd));
 for(const row of [...rejected,...half])assert.ok(row.missing!.includes('criteria_review')&&row.missing!.includes('模型判断'),row.missing);
});

test('flat and block plans agree on the same descriptive expectation',()=>{
 const block=check(blockPlan()),flat=check(flatPlan());
 assert.deepEqual(block.map(row=>row.verdict),['pass'],JSON.stringify(block));assert.deepEqual(flat.map(row=>row.verdict),['pass'],JSON.stringify(flat));
 for(const row of [block[0],flat[0]]){
  for(const word of [labelOf('expectation_basis','model_judgment'),labelOf('qualifier_mark','conditional_on_judgment')])assert.ok(row.statement.includes(word),word+' / '+row.statement);
  assert.ok(row.judgment_sources!.length>0);assert.equal(row.tier,'blocking');
 }
 const flatJudged=(flat[0].data as {model_expectations:Array<Record<string,any>>}).model_expectations[0],blockJudged=(block[0].data as {model_criteria:Array<Record<string,any>>}).model_criteria[0];
 assert.equal(flatJudged.rationale,blockJudged.rationale);assert.deepEqual(flatJudged.quote,blockJudged.quote);assert.equal(flatJudged.basis,blockJudged.basis);
 const lowered=readSlots(blockPlan());assert.ok(lowered.ok);if(lowered.ok){const expect=lowered.slots.expects[0];assert.equal(expect.basis,'model_judgment');assert.equal(expect.rationale,RATIONALE);assert.ok(!expect.rationale!.includes('独立复核'));}
 const same:Array<[string,PlanSlots,PlanSlots,Record<string,unknown>]>=[
  ['a quote that is not the author\'s',(()=>{const d=blockPlan();d.blocks[0].assertions[0].quote={reference:EXPECTED_REF,text:'别的句子'};d.criteria![0].quote={reference:EXPECTED_REF,text:'别的句子'};return d;})(),flatPlan(LITERAL,{quote:{reference:EXPECTED_REF,text:'别的句子'}}),{}],
  ['a literal that is not one line',blockPlan('a\nb'),flatPlan('a\nb'),{}],
  ['the author\'s node missing',blockPlan(),flatPlan(),{expected_nodes:undefined}],
 ];
 for(const [name,b,fl,extra] of same)assert.deepEqual(verdicts(b,extra),verdicts(fl,extra),name);
});

test('the lowered assertion states the model\'s own reason, not a pending review',()=>{
 const data=blockPlan();const parsed=readSlots(data);assert.ok(parsed.ok,JSON.stringify(parsed));if(!parsed.ok)return;
 assert.equal(parsed.slots.expects.length,1);assert.equal(parsed.slots.expects[0].criterion,'c_sig');
 assert.equal(parsed.slots.expects[0].rationale,RATIONALE);
 const author=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[assertion()]}]);const read=readSlots(author);assert.ok(read.ok);if(read.ok){assert.equal(read.slots.expects[0].basis,undefined);assert.equal(read.slots.expects[0].rationale,undefined);}
});

test('a model-written checkpoint states its reason: a blank rationale is refused in block and flat plans alike',()=>{
 for(const blank of ['',' ','\n\t']){
  const block=blockPlan(LITERAL,{rationale:blank});const read=readSlots(block);
  if(blank==='')assert.equal(read.ok,false);
  else{assert.equal(read.ok,false,JSON.stringify(blank));if(!read.ok)assert.ok(read.problems.some(problem=>problem.pointer==='/criteria/0/rationale'),JSON.stringify(read.problems));}
  assert.equal(readSlots(flatPlan(LITERAL,{rationale:blank})).ok,false,JSON.stringify(blank));
  const out=check(block);assert.ok(out.every(row=>row.verdict!=='pass'),JSON.stringify(blank));
 }
});

test('an observation that is checked for an absent text alone is taken, and the outcome says so, with a matching criterion or without one', () => {
 const data=blockPlan();
 const assertion=data.blocks[0].assertions[0];
 assertion.op='not_found';
 data.criteria![0].operator='not_found';
 assert.deepEqual([verdicts(data),check(data)[0]!.data?.absent_only],[['pass'],['/data/blocks/0/assertions/0']]);
 delete assertion.criterion;
 delete data.criteria;
 assert.deepEqual([verdicts(data),check(data)[0]!.data?.absent_only],[['pass'],['/data/blocks/0/assertions/0']]);
});

test('a positive observation and a typed exclusion must refer to the same original expectation and output', () => {
 const data=blockPlan(),block=data.blocks[0];
 const absent={...block.assertions[0],id:'a_absent',op:'not_found',literal:'OTHER',criterion:'c_absent'};
 block.assertions.push(absent);
 data.obligations![0].assertions.push(absent.id);
 data.criteria!.push(criterion({id:'c_absent',operator:'not_found',literal:'OTHER'}));
 assert.deepEqual(verdicts(data),['pass']);
 data.criteria!.at(-1)!.literal='ANOTHER';
 assert.ok(verdicts(data).includes('fail'),'a criterion that is named has to be the one of this assertion');
 data.criteria!.pop();
 delete (absent as Record<string,unknown>).criterion;
 assert.deepEqual(verdicts(data),['pass'],'the evidence is the assertion beside it');
});

test('device review does not exempt the failure text of a negative assertion, and is told the command whose output it alone checks', () => {
 const data = blockPlan();
 data.blocks[0].assertions[0].op = 'not_found';
 data.criteria![0].operator = 'not_found';
 const parsed = readSlots(data);
 assert.ok(parsed.ok);
 const fields = { ...f.fields, command_catalog: f.catalog, expected_nodes: nodes() };
 const review = reviewRecipes([{ slots: parsed.slots, fields, contract: f.contract, profile: f.profile, plan_run: 'synthetic', build: 'synthetic' }]);
 assert.deepEqual([[...review.unverified], [...review.absences]], [[], [[fields.autoid, [data.blocks[0].call.args[0]]]]]);
 assert.deepEqual(review.assertions.get(fields.autoid), []);
});
