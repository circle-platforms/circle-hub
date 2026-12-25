import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, unsentOf, closingHints, deliveryReport, rootCause, type CaseOutcome, type Dispatch, type ReportInput } from './delivery.ts';

const inputOf = (outcome: CaseOutcome): ReportInput => ({
  name: 'synthetic', generatedAt: '2026-11-16 09:00', build: null,
  assembly: { cases: [outcome], pass: null, unsuccessful: null, totals: { cases: 1, accepted: 0, failed: 0, unsettled: 0, unrun: 1 } },
  notes: { cases: { a: { judged: '合成说明', remedy: '由使用者补齐资料' } } },
  originals: { a: { title: '合成标题', lines: [] } }, excluded: [], files: { pass: null, unsuccessful: null }, logs: {},
});
test('run31 keeps the mapped device judgment apart from the Hub no-verdict', () => {
  const dispatch = { run: 'synthetic', job: 'j', plan_run: 'p', sha256: 'a'.repeat(64), items: ['a'], rows: [{ item: 'a', verdict: 'inconc', report_check: { mapped_verdict: 'fail' }, missing_facts: ['closed'], missing_fact: '动态完整性前提 closed 未满足', next_action: '请管理员补齐前提 closed' }] } as Dispatch;
  const result = assemble(['a'], [dispatch]).cases[0];
  assert.equal(result.history[0].report_check?.mapped_verdict, 'fail');
  assert.equal(result.history[0].verdict, 'inconc');
  assert.deepEqual(rootCause({ notes: { cases: {} } }, result), { sentence: '设备输出不完整，无法判断。', by: 'program' });
  // The runner had reported a verdict, and the Hub could not prove it: people are told that, and not which fact was missing.
  const unproven = assemble(['a'], [{ ...dispatch, rows: [{ item: 'a', verdict: 'inconc', reported_verdict: 'pass', missing_facts: ['continuity'] }] } as Dispatch]).cases[0];
  assert.deepEqual([unproven.status, unproven.pending, rootCause({ notes: { cases: {} } }, unproven)], ['unsettled', ['没能证实这次测试执行的结果'], { sentence: '没能证实这次测试执行的结果。', by: 'program', compile_fault: true }]);
});
test('run31 does not print internal references from model prose as a user explanation', () => {
  const outcome: CaseOutcome = { autoid: 'a', status: 'unrun', history: [], pending: ['没有取得具名结论'] };
  const input = inputOf(outcome); input.notes.cases.a.root_cause = '据 run_' + 'a'.repeat(26) + ' 判断';
  assert.doesNotMatch(deliveryReport(input), /run_[a-z0-9]{26}|src:[a-f0-9]{64}/);
});
// The refusal of a conclusion that holds an internal identifier, and its twin hint at delivery, fired 34 times from 2026-11-29 to 2026-12-19 and none was a real
// error (evidence of the owner's question of 2026-12-20, item 17). The report shows a sentence of its own in place of one that holds such an identifier, so the delivery is not held back for it.
test('a model note that holds an internal reference does not hold the delivery back, and the report still does not print it', () => {
  const outcome: CaseOutcome = { autoid: 'a', status: 'unrun', history: [], unwritten: true };
  const input = inputOf(outcome); input.notes.cases.a.judged = '据 run_' + 'a'.repeat(26) + ' 判断'; input.notes.cases.a.remedy = '见 src:' + 'b'.repeat(64);
  assert.deepEqual(closingHints([outcome], input.notes), []);
  assert.doesNotMatch(deliveryReport(input), /run_[a-z0-9]{26}|src:[a-f0-9]{64}/);
});
test('run31 machine data retain the caller facts while reports select the member-safe projection', () => {
  const run='run_'+'a'.repeat(26),admin=[{fact:'synthetic private diagnostic',next_action:'synthetic private recovery'}],member=[{fact:'合成成员可读配置差异',next_action:'由测试环境管理员处理'}];
  const original=structuredClone({admin,member});
  const unissued=unsentOf(run,[{job:'b'.repeat(64),verification_run:run,plan_run:'run_'+'c'.repeat(26),items:['a'],sha256:'d'.repeat(64),ended:'done',outcome:'not_dispatched',frozen:false,result:null,device_return:null,rows:null,missing_facts:admin,member_missing_facts:member}]);
  assert.deepEqual(unissued.missing_facts,original.admin);
  assert.deepEqual(unissued.member_missing_facts,original.member);
  const outcome:CaseOutcome={autoid:'a',status:'unrun',history:[]};const input=inputOf(outcome);input.unsent=[unissued];
  assert.match(deliveryReport(input),/\| a \| 合成标题 \| 测试环境没有准备好，用例没有执行。 \|/);
  assert.match(deliveryReport(input),/\n- 没有放进 Excel 的用例：没有执行 1 条。\n/,'also where no workbook of such cases is delivered');
  assert.deepEqual(unissued.missing_facts,original.admin,'presentation keeps the original authorized facts intact');
});
