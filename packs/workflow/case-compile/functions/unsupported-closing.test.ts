import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelOf } from './generated/vocabulary.ts';
import { caseAnomalyClassification, caseConclusion, caseDisposition, CLOSING, closeFailed, closeUnrun, closingLine, deliveryReport, junitXmlReport, unsuccessfulReport, type CaseOutcome, type Notes, type ReportInput } from './delivery.ts';

// A case the specification says is unsupported, and the device confirmed it (the owner's answer of 2026-12-20, item 8): the case closes with its
// fact kept, and the report states the fact with the device's own words as evidence. What decides it is in unsupported.ts; here is what the closing
// and the report do with it.

const STATEMENT = '合成规格书：这个组件不支持健康检查间隔';
const SAID = 'synthetic device says the interval is not available here';
const DEVICE = 'APV(config)#widget health interval 10\n' + SAID + '\nAPV(config)#';
const marked = { open_issues: [{ missing: STATEMENT, next_action: '按原样编写', audience: '编写模型', due: '脚本编写之前', specification_unsupported: true }] };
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
  assert.deepEqual([closed.problems, closed.cases[0].closing, closed.cases[0].rounds, closed.cases[0].unsupported], [[], 'unsupported', 1, { statement: STATEMENT }]);
  assert.ok(Object.keys(CLOSING).includes('unsupported'));
});

test('without the mark, the cause, the failure or an evidence that stands, the case keeps the rules it had', () => {
  const plain = (value: CaseOutcome, given: Notes, texts?: string[], records?: ReadonlyMap<string, unknown> | null) => close(value, given, texts, records).cases[0].closing;
  assert.equal(plain(outcome(), notes(), [DEVICE], new Map([['c1', { open_issues: [{ missing: STATEMENT }] }]])), undefined, 'the same words without the registered field');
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
  assert.ok((closingLine(closed) ?? '').startsWith(CLOSING.unsupported));
});

test('the case stays a failed case in the verdict, and is classified as the model judgment it is, by the registered cause the analysis gave', () => {
  const closed = close(outcome(), notes()).cases[0];
  assert.equal(caseDisposition(closed), 'rejected');
  assert.deepEqual(caseAnomalyClassification(closed, notes()).map((row) => row.attribution), ['target_side']);
  assert.ok(junitXmlReport(reportOf(closed, notes())).includes('name="epistemic_status" value="model_judgment"'));
});

test('where the analysis quotes the manual and the device and both say so, the case closes as unsupported without a mark of its record, and the report has both quotes and asks for no decision', () => {
  const author = '配置合成间隔 61', manual = '目前，该命令不支持大于 60 的间隔。', said = 'Intervals over 60 are not supported.', reference = `tree:${'a'.repeat(64)}/commands/widget@${'b'.repeat(64)}`;
  const ground = { authored: { c1: [author] }, statements: new Map([[reference, manual]]), unavailable: new Map<string, string>() }, given = (over: Partial<Notes['cases'][string]> = {}) => notes({ remedy: '合成的下一步', evidence: said, author_conflict: { author, manual, reference }, ...over });
  const closedWith = (by: Notes, texts = ['APV(config)#widget interval 61\n' + said]) => closeFailed([outcome()], by, { c1: 1 }, {}, { c1: texts }, ground).cases[0]!;
  for (const attribution of ['author_input', 'target_side'] as const) {
    const by = given({ attribution }), closed = closedWith(by), input = reportOf(closed, by), report = unsuccessfulReport(input);
    assert.deepEqual([closed.closing, closed.unsupported, closed.conflict?.manual, closed.pending], ['unsupported', { statement: manual }, manual, undefined], attribution);
    assert.equal(caseConclusion(input, closed), `测试用例 c1 合成标题：没有通过。原因：设备不支持。手册写“${manual}”。设备输出“${said}”。`);
    assert.ok([author, manual, said].every((text) => report.includes(text)) && !/裁定|未取得完整的逐字检查依据|重组时记下/.test(report), report);
  }
  // Laid on the plan, or with a quote that is not there, it is none of these.
  assert.notEqual(closedWith(given({ attribution: 'producer_error' })).closing, 'unsupported');
  assert.notEqual(closedWith(given({ attribution: 'target_side' }), ['APV(config)#widget interval 61\nInterval out of range.']).closing, 'unsupported');
  // A case that has not run since the compile went on under a newer pack: its state says why it is out, and the delivery has what the device said then.
  const before = given({ attribution: 'target_side', evidence: undefined }), [out] = closeUnrun([{ ...outcome('unrun'), history: [], ran_before: 2, said_before: said }], {}, before, ground, new Set(['c1']), {}, {}, new Set(['c1'])).cases;
  assert.equal(out!.closing, 'unsupported');
  assert.equal(caseConclusion(reportOf(out!, before), out!), `测试用例 c1 合成标题：没有通过。原因：设备不支持。手册写“${manual}”。设备输出“${said}”。`);
});
