import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replyText } from '../tools/assemble-delivery.ts';
import { asCounted, assemble, caseRecord, CLOSING, closeUnrun, deliveryReport, leftAsDefect, resultLine, totalsOf, unsuccessfulReport, type CaseOutcome, type Dispatch, type ReportInput } from './delivery.ts';
import type { DeviceDefect } from './device-defect.ts';

const DEFECT: DeviceDefect = { expected: '窗口打开后状态为 up', actual: 'state down\nsince 10 s', in_force: 'widget is on', repro: '打开窗口后查看状态。', runs: 9, failed: 3, returns: 'rework-3/returns-1', plan: 'rework-3/plans-1/01.json' };
const outcome = (autoid: string, status: CaseOutcome['status'], more: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid, status, history: status === 'unrun' ? [] : [{ ordinal: 1, run: 'run_a', job: 'j', verdict: status === 'accepted' ? 'pass' : 'fail' }], ...more });
const report = (cases: CaseOutcome[], more: Partial<ReportInput> = {}): ReportInput => ({ name: 'synthetic', generatedAt: '2026-12-25 12:00', build: null, notes: { cases: { b: { judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' } } }, excluded: [], logs: {},
  originals: Object.fromEntries(cases.map((one) => [one.autoid, { title: `合成 ${one.autoid}`, lines: [] }])), assembly: { cases, pass: null, unsuccessful: null, totals: totalsOf(cases) }, files: { pass: null, unsuccessful: null }, ...more });

test('the report counts the defects of the device by themselves and gives each with the author\'s sentence, the lines of the device, how often and how to see it again', () => {
  const later = { returns: 'returns-9', plan: 'plans-9/01.json', step: 'step 1', quote: 'widget cache on', reason: '后一份先打开了缓存。' }, input = report([outcome('a', 'accepted'), outcome('b', 'failed', { closing: 'device_defect', defect: { ...DEFECT, passed_later: later } }), outcome('c', 'failed', { closing: 'ruled_defect', ruling: { words: ['合成的决定'] } }), outcome('d', 'failed'), outcome('e', 'unrun', { unwritten: true })], { leaves_out: { a: '没有测 IPv6。', b: '不再等 10 秒。' }, failed_before: { a: { runs: 5, failed: 1, expected: '合成的预期', actual: 'x' } } });
  assert.equal(resultLine(input), '测试脑图共 5 条测试用例：通过 1 条，没有通过 3 条，其中设备缺陷 2 条，这次没有执行 1 条。');
  const text = deliveryReport(input), part = text.slice(text.indexOf('### b '), text.indexOf('### c '));
  assert.equal(part.trim(), ['### b 合成 b', '', '- 原因：设备没有报告新状态。', '- 测试用例的预期结果：窗口打开后状态为 up', '- 设备的输出：', '', '  ```text', '  state down', '  since 10 s', '  ```', '- 证明功能起了作用的输出：', '', '  ```text', '  widget is on', '  ```', '- 在设备上执行 9 次，3 次在同一处和预期不符。', '- 怎样重现：打开窗口后查看状态。',
    '- 后来有一份自动化用例执行通过了，但它不再测这一点，所以交付的是没有通过的这一份。后一份先打开了缓存。', '- 编写时写明没有测到的部分：不再等 10 秒。'].join('\n'));
  // Those that are no defect stand in the table as before, under a heading that says that they are others.
  assert.ok(text.includes('## 其他没有通过和没有执行的用例\n\n| 编号 | 标题 | 原因 |\n| --- | --- | --- |\n| d | 合成 d |') && !text.includes('| b | '), text);
  assert.ok(text.includes('- 通过的用例 a 有没测到的部分，编写时写明：没有测 IPv6。') && text.includes('- 通过的用例 a 在设备上执行过 5 次，有 1 次在同一处和预期不符，分析认为是设备的问题。预期结果：合成的预期'), text);
  assert.match(unsuccessfulReport(input), /^# 没有通过的用例 — synthetic\n[^]*## 设备缺陷\n[^]*### b 合成 b\n[^]*## 其他没有通过和没有执行的用例\n/);
  assert.ok(replyText('/out', ['delivery_report.md'], input.assembly.cases, input).includes('设备缺陷 2 条：\n- b 合成 b：设备没有报告新状态。\n- c 合成 c：'));
  // The program reads the same as fields. Where the files of the defect lie in the work folder is left out.
  const { returns: _returns, plan: _plan, ...fields } = DEFECT, { returns: _later, plan: _file, ...told } = later;
  assert.deepEqual([caseRecord(input, input.assembly.cases[1]!).device_defect, caseRecord(input, input.assembly.cases[0]!)], [{ ...fields, passed_later: told }, { failed_before: { runs: 5, failed: 1, expected: '合成的预期', actual: 'x' }, leaves_out: '没有测 IPv6。' }]);
});

test('under a case without a solution whose failure an analysis had laid on the device stands where the output differs, and what plans of its kind that passed set and it does not', () => {
  const note = { judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: DEFECT.expected, actual: DEFECT.actual } }, open = [{ line: 'widget extra on', objects: ['dut0', 'dut1'], set_by: ['a'] }];
  const input = report([outcome('b', 'failed', { closing: 'authoring_failure' }), outcome('c', 'failed', { closing: 'authoring_failure' }), outcome('d', 'failed', { closing: 'authoring_failure' })], { notes: { cases: { b: note, c: note, d: { judged: '合成', remedy: '合成', attribution: 'producer_error' } } }, open_settings: { b: open, c: null } });
  const said = ['', '其中 2 条的设备输出和预期结果不同，没有证实是设备缺陷：', '', '- b 合成 b：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。同类已通过的自动化用例还设置了：widget extra on（dut0、dut1）；这一条没有设，没有排除。', '- c 合成 c：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。这次没有命令树可查，没能和已通过的自动化用例比较设置。', ''].join('\n');
  assert.ok(deliveryReport(input).includes(said) && unsuccessfulReport(input).includes(said), deliveryReport(input));
  assert.equal(resultLine(input), '测试脑图共 3 条测试用例：通过 0 条，没有通过 3 条。');
  assert.deepEqual([caseRecord(input, input.assembly.cases[0]!).open_settings, caseRecord(input, input.assembly.cases[1]!).open_settings, caseRecord(input, input.assembly.cases[2]!).open_settings], [open, null, undefined]);
  assert.ok(!replyText('/out', ['delivery_report.md'], input.assembly.cases, input).includes('widget extra on'), 'the reply passes through a model');
});

test('a case that its runs settled before the compile went on under a newer pack has not passed, and is not one that did not run', () => {
  const ran = { ran_before: 3 }, closed = asCounted(closeUnrun([outcome('b', 'unrun', ran), outcome('c', 'unrun', ran), outcome('d', 'unrun')], {}, undefined, undefined, new Set(['b', 'c', 'd']), {}, new Set(), { b: DEFECT }).cases);
  assert.deepEqual([closed.map((one) => [one.status, one.closing, one.defect]), totalsOf(closed)], [[['failed', 'device_defect', DEFECT], ['unrun', undefined, undefined], ['unrun', undefined, undefined]], { cases: 3, accepted: 0, failed: 1, unsettled: 0, unrun: 2 }]);
  assert.deepEqual([CLOSING.device_defect, '设备缺陷：同一份执行 10 次，3 次没有转发。', '设备的缺陷，没有再重新编写', undefined].map(leftAsDefect), [true, true, false, false]);
});

test('no workbook that holds a case which ended otherwise is delivered, and its last pass is none', () => {
  const book = (run: string, items: string[]): Dispatch => ({ run, job: run, plan_run: 'p', sha256: '0'.repeat(64), items, rows: items.map((item) => ({ item, verdict: 'pass' })) });
  const all = [book('r1', ['a', 'b']), book('r2', ['a'])];
  const statuses = (options: Parameters<typeof assemble>[2]) => { const made = assemble(['a', 'b'], all, options); return [made.cases.map((one) => one.status), (made.passRuns ?? [made.pass]).map((one) => one?.run)]; };
  assert.deepEqual(statuses({ combineDisjointPasses: true, ended: new Set(['b']) }), [['accepted', 'failed'], ['r2']]);
  assert.deepEqual(assemble(['b'], [book('r1', ['b'])], { ended: new Set(['b']) }).cases[0]!.status, 'failed', 'also where it stood in a workbook of its own');
});
