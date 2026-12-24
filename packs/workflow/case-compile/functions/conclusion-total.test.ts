import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, auditKey, auditPasses, caseBasisOf, closeFailed, closeUnrun, deliveryReport, rootCause, type Dispatch, type CaseOutcome, type ReportInput } from './delivery.ts';
const dispatch=(run:string,item:string):Dispatch=>({run,job:run,plan_run:run,sha256:'a'.repeat(64),items:[item],rows:[{item,verdict:'pass',qualifier:{epistemic:'model_judgment',marks:['target_reported']},accepted_as_fact:false}]});
test('a correct observation outside the verified volume only leaves that case pending',()=>{
  const a=assemble(['a','b'],[dispatch('first','a'),dispatch('last','b')]);
  assert.deepEqual(a.pass?.items,['b']);assert.equal(a.cases[0].history.at(-1)?.verdict,'pass');assert.ok(a.cases[0].pending?.length);assert.equal(a.cases[1].status,'accepted');
});
test('every unwritten case gets a pending result without a fabricated closing credential',()=>{
  const cases:CaseOutcome[]=[{autoid:'a',status:'unrun',history:[]},{autoid:'b',status:'unrun',history:[]}];
  const result=closeUnrun(cases,{});assert.deepEqual(result.problems,[]);assert.equal(result.cases.length,2);assert.ok(result.cases.every(c=>c.pending?.length&&!c.closing));
});
test('failed cases preserve unverified attribution and invalid candidates as case-local missing evidence',()=>{
  const cases:CaseOutcome[]=[{autoid:'a',status:'failed',history:[]}];
  const notes={cases:{a:{judged:'model claim',remedy:'model remedy',defect_candidate:{repro:'repro',expected:'not authored',actual:'not observed'}}}};
  const result=closeFailed(cases,notes,{a:1},{a:['actual author']},{a:['actual output']});assert.deepEqual(result.problems,[]);assert.ok(result.cases[0].pending?.length);assert.equal(result.cases[0].closing,undefined);
});
test('device pass remains an unconfirmed report and output names match the generated volumes',()=>{
  const assembly=assemble(['a'],[dispatch('first','a')]);const input={name:'synthetic',generatedAt:'synthetic',assembly,notes:{cases:{}},originals:{a:{title:'synthetic',lines:[]}},excluded:[],files:{pass:{sha256:'a'.repeat(64)},unsuccessful:null},logs:{}} as unknown as ReportInput;
  const report=deliveryReport(input);
  assert.match(report,/^# 交付报告 — synthetic\n> 生成 synthetic\n\n测试脑图共 1 条测试用例：通过 1 条，没有通过 0 条。\n/);assert.doesNotMatch(report,/已确认|已核实|Hub|运行器|没有通过的用例\n/);assert.ok(report.includes('- case.xlsx：1 条在同一次测试执行里全部通过')&&!report.includes('unsuccessful_cases.xlsx'));
});

test('all structural gaps and attributions survive even alongside a satisfied requirement',()=>{
  const run='run_'+'a'.repeat(26);
  const exported={schema:'run-export@1',run:{run},result:{run,partitions:{pending:[{item:'a',requirements:[
    {requirement:'first',status:'satisfied',layers:[{attribution:'data_gap',gaps:[{reason:'missing_input',missing:'first missing',exit:{action:'reevaluate',audience:{hub:true},due:'2026-11-16T00:00:00.000Z'}}]}]},
    {requirement:'second',status:'pending',layers:[{attribution:'producer_error',missing:'second missing',exit:{action:'request',request_kind:'clarification',audience:{user:'usr_'+'1'.repeat(26)},due:'2026-11-17T00:00:00.000Z'}}]},
  ]}]}}};
  const basis=caseBasisOf(exported,run,'a')!;
  assert.deepEqual(basis.attributions,['data_gap','producer_error']);
  assert.deepEqual(basis.gaps.filter(gap=>gap.missing).map(gap=>gap.missing),['first missing','second missing']);
  assert.equal(caseBasisOf({...exported,result:{...exported.result,partitions:{pending:[...exported.result.partitions.pending,...exported.result.partitions.pending]}}},run,'a'),null);
});

test('an audited device pass preserves its original observation and remains unknown at the recorded budget',()=>{
  const d=dispatch('first','a');
  const audited=auditPasses([d],new Map([[auditKey('first','a'),{where:'log',line:'declared failure'}]]));
  const assembly=assemble(['a'],audited);
  const closed=closeFailed(assembly.cases,{cases:{a:{judged:'model',remedy:'retry'}}},{a:3},{},{}).cases[0];
  assert.equal(closed.history[0].verdict,'inconc');
  assert.equal(closed.history[0].reported_verdict,'pass');
  assert.equal(closed.history[0].accepted_as_fact,false);
  assert.deepEqual(rootCause({notes:{cases:{a:{judged:'model',remedy:'retry'}}}},closed),{sentence:'设备输出里有执行失败的提示，自动化用例没有检查到。',by:'program'});
});


test('workbook verification gaps stay in the reported evidence without becoming a claim that authoring is impossible',()=>{
  const run='run_'+'a'.repeat(26);
  const basis=caseBasisOf({schema:'run-export@1',run:{run},result:{run,partitions:{pending:[{item:'a',requirements:[{requirement:'workbook_verified',layers:[{reason:'missing_input',attribution:'data_gap',missing:'the generated workbook has not been verified',exit:{action:'rerun',audience:{hub:true},due:'2026-11-16T00:00:00.000Z'}}]}]}]}}},run,'a');
  assert.equal(basis?.gaps[0].requirement,'workbook_verified');
  assert.equal(basis?.gaps[0].missing,'the generated workbook has not been verified');
});
