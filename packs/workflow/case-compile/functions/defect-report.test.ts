import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replyText } from '../tools/assemble-delivery.ts';
import { asCounted, assemble, caseRecord, CLOSING, closeUnrun, deliveryReport, leftAsDefect, resultLine, totalsOf, unsuccessfulReport, type CaseOutcome, type Dispatch, type ReportInput } from './delivery.ts';
import type { DeviceDefect } from './device-defect.ts';

const DEFECT: DeviceDefect = { expected: '窗口打开后状态为 up', actual: 'state down\nsince 10 s', in_force: 'widget is on', repro: '打开窗口后查看状态。', runs: 9, failed: 3, returns: 'rework-3/returns-1', plan: 'rework-3/plans-1/01.json' };
const outcome = (autoid: string, status: CaseOutcome['status'], more: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid, status, history: status === 'unrun' ? [] : [{ ordinal: 1, run: 'run_a', job: 'j', verdict: status === 'accepted' ? 'pass' : 'fail' }], ...more });
const report = (cases: CaseOutcome[], more: Partial<ReportInput> = {}): ReportInput => ({ name: 'synthetic', generatedAt: '2026-12-25 12:00', build: null, notes: { cases: { b: { judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' } } }, excluded: [], logs: {},
  originals: Object.fromEntries(cases.map((one) => [one.autoid, { title: `合成 ${one.autoid}`, lines: [] }])), assembly: { cases, pass: null, unsuccessful: null, totals: totalsOf(cases) }, files: { pass: null, unsuccessful: null }, ...more });

test('the report has a class for the defects of the device and gives each with the author\'s sentence, the lines of the device, how often and how to see it again', () => {
  const input = report([outcome('a', 'accepted'), outcome('b', 'failed', { closing: 'device_defect', defect: DEFECT }), outcome('c', 'failed', { closing: 'ruled_defect', ruling: { words: ['合成的决定'] } }), outcome('d', 'failed'), outcome('e', 'unrun', { unwritten: true })]);
  assert.equal(resultLine(input), '测试脑图共 5 条测试用例：通过 1 条，设备缺陷 2 条，没有通过 1 条，没有执行 1 条。');
  const text = deliveryReport(input), part = text.slice(text.indexOf('### b '), text.indexOf('### c '));
  // The user's own words are in delivery.json alone.
  assert.ok(text.includes('### c 合成 c\n\n- 原因：设备的表现和预期不一致。\n\n用例 c 由您认定是设备缺陷，其余的原因没有经过人工确认。\n') && !text.includes('合成的决定'), text);
  assert.equal(part.trim(), ['### b 合成 b', '', '- 原因：设备没有报告新状态。', '- 测试用例的预期结果：窗口打开后状态为 up', '- 设备的输出：', '', '  ```text', '  state down', '  since 10 s', '  ```', '- 证明功能起了作用的输出：', '', '  ```text', '  widget is on', '  ```', '- 执行次数：同一份自动化用例在这个构建上执行了 9 次，其中 3 次在这一处没有通过，设备不是每次都这样。', '- 怎样重现：打开窗口后查看状态。'].join('\n'));
  // Those that are no defect stand in the tables of their classes.
  assert.ok(text.includes('## 没有通过的用例\n\n| 编号 | 标题 | 原因 |\n| --- | --- | --- |\n| d | 合成 d |') && !text.includes('| b | '), text);
  assert.match(unsuccessfulReport(input), /^# 没有通过的用例 — synthetic\n[^]*## 设备缺陷\n[^]*### b 合成 b\n[^]*## 没有通过的用例\n[^]*## 没有执行的用例\n/);
  assert.ok(replyText('/out', ['delivery_report.md'], input.assembly.cases, input).includes('设备缺陷 2 条：\n- b 合成 b：设备没有报告新状态。\n- c 合成 c：'));
  assert.equal(replyText('/out', ['delivery_report.md'], input.assembly.cases, input).split('没有经过人工确认。').length, 2, 'said once for all lists');
  // The program reads the same as fields. Where the files of the defect lie in the work folder is left out.
  const { returns: _returns, plan: _plan, ...fields } = DEFECT;
  assert.deepEqual(caseRecord(input, input.assembly.cases[1]!).device_defect, fields);
});

test('what the program could not do before it called something a defect stands beside that defect in a few words', () => {
  const always = outcome('b', 'failed', { closing: 'device_defect', defect: { ...DEFECT, runs: 3, not_compared: true, not_read: true } }), input = report([always], { not_again: { b: '没有通过检查' } }), text = deliveryReport(input);
  assert.ok(text.includes(['- 执行次数：同一份自动化用例在这个构建上执行了 3 次，其中 3 次在这一处没有通过。', '- 怎样重现：打开窗口后查看状态。', '- 没有已通过的同类用例可以比较，所以没有查过自动化用例是不是少了设置。', '- 结束以前又请模型检查自动化用例本身有没有错，没有得到回答。', '- 继续编译时，这一条没能用原来的自动化用例再执行一次（没有通过检查），所以还是以前的结论。', ''].join('\n')), text);
  assert.deepEqual([caseRecord(input, always).not_run_again, (caseRecord(input, always).device_defect as DeviceDefect).not_read], ['没有通过检查', true]);
});

test('a passed case whose very plan had failed before has a line of its own, and those that passed with another plan have one together, which says that nobody has looked at the change', () => {
  const input = report([outcome('a', 'accepted'), outcome('b', 'accepted'), outcome('c', 'accepted'), outcome('d', 'accepted')], { failed_before: { a: { runs: 5, failed: 1, same: { expected: '合成的\n预期', actual: 'x' } }, b: { runs: 4, failed: 2 }, c: { runs: 2, failed: 1 } } }), text = deliveryReport(input);
  assert.ok(text.includes('- 通过的用例 a：同一份自动化用例执行了 5 次，其中 1 次在同一处没有通过，当时的分析认为是设备的问题。预期结果：合成的 预期\n- 2 条通过的用例以前没有通过，当时的分析认为是设备的问题，自动化用例改过以后才通过：b、c。没有查过是改对了，还是绕开了原来没有通过的那一处；各条的次数在 delivery.json 里。\n'), text);
  assert.doesNotMatch(text, /请您复核/);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one)), [{ failed_before: { runs: 5, failed: 1, same: { expected: '合成的\n预期', actual: 'x' } } }, { failed_before: { runs: 4, failed: 2 } }, { failed_before: { runs: 2, failed: 1 } }, {}]);
});

test('a closing that somebody wrote himself is reported by his words, and with what its runs showed only where the compile has noted that', () => {
  const note = { judged: '合成', remedy: '合成', root_cause: '一次较早的分析写的原因。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: '较早的预期', actual: '较早的输出' } };
  const byHand = outcome('b', 'failed', { closing: 'device_defect', written: '后端显示的流数不对。' }), input = report([outcome('a', 'accepted'), byHand], { notes: { cases: { b: note } } }), text = deliveryReport(input);
  assert.ok(text.includes('## 设备缺陷\n\n### b 合成 b\n\n- 原因：后端显示的流数不对。\n\n这些结论是手工写入编译记录的。\n'), text);
  assert.doesNotMatch(text, /较早|程序检查了|没有经过人工确认|都保留着/);
  assert.deepEqual([caseRecord(input, byHand).closing_words, caseRecord(input, byHand).root_cause_by], ['后端显示的流数不对。', 'program']);
  assert.ok(deliveryReport(report([{ ...byHand, defect: DEFECT }])).includes('- 原因：后端显示的流数不对。\n- 测试用例的预期结果：窗口打开后状态为 up\n'));
});

// In the report of a real delivery of 2026-12-25 the lines of the executor filled the place that the answer of the device was to have.
test('of the lines that an analysis names in a log people are shown what the device printed, without the time and the lines of the executor', () => {
  const at = (line: string): string => `2026-12-25 08:00:00 ${line}`, actual = ['192.0.2.70 - sends command in enable: show widget', '#### Fail Num 1: fail to find state up in : ', 'show widget', 'widget is on', 'state down', 'DUT#'].map(at).join('\n');
  const finding = { ...DEFECT, actual, in_force: at('widget is on') }, input = report([outcome('b', 'failed', { closing: 'device_defect', defect: finding })]), note = { judged: '合成', remedy: '合成', attribution: 'target_side' as const, defect_candidate: finding };
  assert.ok(deliveryReport(input).includes('- 设备的输出：\n\n  ```text\n  widget is on\n  state down\n  ```\n- 证明功能起了作用的输出：\n\n  ```text\n  widget is on\n  ```\n'), deliveryReport(input));
  assert.equal((caseRecord(input, input.assembly.cases[0]!).device_defect as DeviceDefect).actual, actual, 'delivery.json has the lines as they stand in the log');
  assert.ok(deliveryReport(report([outcome('b', 'failed', { closing: 'authoring_failure' })], { notes: { cases: { b: note } } })).includes('设备的输出是“widget is on state down”。'));
});

// The user asked on 2026-12-25 that no working notes of a model stand in what is delivered.
test('what a model wrote for people stands in the report only without words of the compile, unless they are the author\'s own', () => {
  const one = outcome('b', 'failed', { closing: 'device_defect', defect: { ...DEFECT, repro: '重新执行合成脚本。' } }), said = report([one]);
  assert.doesNotMatch(deliveryReport(said), /脚本|怎样重现/);
  assert.ok(deliveryReport({ ...said, originals: { b: { title: '合成 b', lines: [{ text: '执行合成脚本', expected: [] }] } } }).includes('- 怎样重现：重新执行合成脚本。'));
});

test('of a case without a solution whose failure an analysis had laid on the device people read what was expected, what came back, how often, and that no defect is shown; which settings others make stands in no file', () => {
  const note = { judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: DEFECT.expected, actual: DEFECT.actual } }, SAID = '设备的输出和预期结果不同，没有证实是设备缺陷。';
  const input = report([outcome('b', 'failed', { closing: 'authoring_failure' }), outcome('c', 'failed', { closing: 'authoring_failure' }), outcome('d', 'failed', { closing: 'authoring_failure' })], { notes: { cases: { b: note, c: note, d: { judged: '合成', remedy: '合成', attribution: 'producer_error' } } }, other_settings: { b: true, c: null }, counted: { b: { runs: 1, failed: 1 }, c: { runs: 6, failed: 2 } }, not_again: { c: '没有通过检查' } });
  const said = ['', '其中 2 条用例的预期结果和设备的输出：', '', '- b：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。已通过的同类用例还做了别的设置，是哪些写在这次编译的答复里。', '- c：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。同一份自动化用例执行了 6 次，其中 2 次在这一处没有通过。没有已通过的同类用例可以比较设置。继续编译时，这一条没能用原来的自动化用例再执行一次（没有通过检查），所以还是以前的结论。', ''].join('\n');
  assert.ok(deliveryReport(input).includes(said) && unsuccessfulReport(input).includes(said), deliveryReport(input));
  assert.equal(resultLine(input), '测试脑图共 3 条测试用例：通过 0 条，模型未找到解决方案 3 条。');
  assert.deepEqual([caseRecord(input, input.assembly.cases[1]!).runs_of_plan, caseRecord(input, input.assembly.cases[1]!).not_run_again], [{ runs: 6, failed: 2 }, '没有通过检查']);
  const reply = replyText('/out', ['delivery_report.md'], input.assembly.cases, input), all = [deliveryReport(input), unsuccessfulReport(input), reply, JSON.stringify(input.assembly.cases.map((one) => caseRecord(input, one)))];
  for (const text of all) assert.ok(text.includes(SAID) && !text.includes('设备没有报告新状态。'), 'the sentence of the analysis, which blames the device, stands nowhere: ' + text);
  assert.ok(reply.includes('- d 合成 d：自动化用例写得不对。'));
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
