import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelOf } from './generated/vocabulary.ts';
import { caseAnomalyClassification, caseConclusion, caseDisposition, CLOSING, closeFailed, closingLine, deliveryReport, junitXmlReport, type CaseOutcome, type Notes, type ReportInput } from './delivery.ts';

// A case the specification says is unsupported, and the device confirmed it (the owner's answer of 2026-12-20, item 8): the case closes with its
// fact kept, and the report states the fact with the device's own words as evidence. What decides it is in unsupported.ts; here is what the closing
// and the report do with it.

const STATEMENT = '合成规格书：这个组件不支持健康检查间隔';
const SAID = 'synthetic device says the interval is not available here';
const DEVICE = 'APV(config)#widget health interval 10\n' + SAID + '\nAPV(config)#';
const QUOTE = '合成组件：不支持间隔设置。';
const marked = { open_issues: [{ missing: STATEMENT, next_action: '按原样编写', audience: '编写模型', due: '脚本编写之前', specification_unsupported: true, source_ref: 'src:' + 'a'.repeat(64), quote: QUOTE }] };
const outcome = (status: CaseOutcome['status'] = 'failed'): CaseOutcome => ({ autoid: 'c1', status, history: [{ ordinal: 1, run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', job: 'j'.repeat(64), verdict: status === 'failed' ? 'fail' : 'inconc' }] });
const notes = (over: Partial<Notes['cases'][string]> = {}): Notes => ({ cases: { c1: { judged: '设备明确拒绝这项功能（模型的判断，未经确认）', remedy: '由用户裁定', attribution: 'target_side', evidence: SAID, ...over } } });
const close = (value: CaseOutcome, given: Notes, texts = [DEVICE], records: ReadonlyMap<string, unknown> | null = new Map([['c1', marked]])) =>
  closeFailed([value], given, { c1: 1 }, {}, { c1: texts }, undefined, records ?? undefined);
const reportOf = (closed: CaseOutcome, given: Notes): ReportInput => ({
  name: 'synthetic', generatedAt: '2026-12-20 18:00', build: null,
  assembly: { cases: [closed], pass: null, unsuccessful: null, totals: { cases: 1, accepted: 0, failed: 1, unsettled: 0, unrun: 0 } },
  notes: given, originals: { c1: { title: '合成标题', lines: [] } }, excluded: [], files: { pass: null, unsuccessful: null }, logs: {},
});

test('a failed case whose record is marked and whose analysis cites the refusal closes as unsupported, keeping what the record stated', () => {
  const closed = close(outcome(), notes());
  assert.deepEqual([closed.problems, closed.cases[0].closing, closed.cases[0].rounds, closed.cases[0].unsupported], [[], 'unsupported', 1, { quotes: [QUOTE], statement: STATEMENT }]);
  assert.ok(Object.keys(CLOSING).includes('unsupported'));
});

test('without the mark, the cause, the failure or an evidence that stands, the case keeps the rules it had', () => {
  const plain = (value: CaseOutcome, given: Notes, texts?: string[], records?: ReadonlyMap<string, unknown> | null) => close(value, given, texts, records).cases[0].closing;
  assert.equal(plain(outcome(), notes(), [DEVICE], new Map([['c1', { open_issues: [{ missing: STATEMENT }] }]])), undefined, 'the same words without the registered field');
  assert.equal(plain(outcome(), notes(), [DEVICE], new Map([['c1', { open_issues: [{ missing: STATEMENT, specification_unsupported: true }] }]])), undefined, 'a mark that names no place in the specification');
  assert.equal(plain(outcome(), notes(), [DEVICE], null), undefined, 'no record of the case');
  assert.equal(plain(outcome(), notes({ attribution: 'producer_error' })), undefined);
  assert.equal(plain(outcome(), notes({ evidence: 'synthetic device says something else' })), undefined);
  assert.equal(plain(outcome('unsettled'), notes()), undefined, 'a case that did not fail');
  assert.equal(plain(outcome(), notes({ defect_candidate: { repro: 'r', expected: 'e', actual: SAID } })), undefined, 'a defect candidate is another claim');
  assert.equal(plain(outcome(), notes(), ['APV(config)#widget health intervall 10\n                    ^\n' + DEVICE]), undefined, 'a command the device refused with a caret');
});

test('the delivery uses the session classification and retains the failed verdict', () => {
  const texts = { c1: [DEVICE, 'host# python3 probe.py\n    misspelled source\n    ^'] };
  const record = new Map([['c1', marked]]);
  const rejected = (syntaxRejected: boolean) => closeFailed([outcome()], notes(), { c1: 1 }, {}, texts, undefined, record, new Map([['c1', syntaxRejected]])).cases[0];
  assert.deepEqual([rejected(false).closing, rejected(false).status, caseDisposition(rejected(false))], ['unsupported', 'failed', 'rejected']);
  assert.equal(rejected(true).closing, undefined);
});

test('the report states the fact with the device words and the recorded statement, as a model judgment', () => {
  const closed = close(outcome(), notes()).cases[0], given = notes(), input = reportOf(closed, given);
  const text = caseConclusion(input, closed);
  assert.ok(text.includes('未经确认') && text.includes(SAID) && text.includes('测试执行 1 次'), text);
  assert.ok(!text.includes(labelOf('attribution', 'target_side')), 'the label of a defect is not what the case is closed as');
  const report = deliveryReport(input);
  assert.ok(report.includes(SAID) && report.includes(STATEMENT), report);
  // The sentence of the specification was compared with it when the record was checked; what the model wrote beside it was not.
  assert.ok(/规格书原话\*\*（重组时引用，已逐字检查）\n[^\n]*\n合成组件：不支持间隔设置。/.test(report) && report.indexOf(QUOTE) < report.indexOf(STATEMENT) && report.includes('模型的话，未经检查'), report);
  assert.ok((closingLine(closed) ?? '').startsWith(CLOSING.unsupported));
});

test('the case stays a failed case in the verdict, and is classified as the model judgment it is, by the registered cause the analysis gave', () => {
  const closed = close(outcome(), notes()).cases[0];
  assert.equal(caseDisposition(closed), 'rejected');
  assert.deepEqual(caseAnomalyClassification(closed, notes()).map((row) => row.attribution), ['target_side']);
  assert.ok(junitXmlReport(reportOf(closed, notes())).includes('name="epistemic_status" value="model_judgment"'));
});
