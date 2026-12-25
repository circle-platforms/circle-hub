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
  const later = { returns: 'returns-9', plan: 'plans-9/01.json', step: 'step 1', quote: 'widget cache on', reason: '后一份先打开了缓存。' }, input = report([outcome('a', 'accepted'), outcome('b', 'failed', { closing: 'device_defect', defect: { ...DEFECT, passed_later: later } }), outcome('c', 'failed', { closing: 'ruled_defect', ruling: { words: ['合成的决定'] } }), outcome('d', 'failed'), outcome('e', 'unrun', { unwritten: true })], { leaves_out: { a: '没有测 IPv6。', b: '不再等 10 秒。' }, failed_before: { a: { runs: 5, failed: 1, expected: '合成的预期', actual: 'x' } }, ran: { a: 18, b: 12 } });
  assert.equal(resultLine(input), '测试脑图共 5 条测试用例：通过 1 条，没有通过 3 条，其中设备缺陷 2 条，这次没有执行 1 条。');
  const text = deliveryReport(input), part = text.slice(text.indexOf('### b '), text.indexOf('### c '));
  assert.ok(text.includes('这些用例没有通过，是因为设备的表现和测试用例的预期不符。其中 1 条由模型分析认定：自动化用例和预期结果都保留着，没有为了通过去改；程序检查了引用的原文和执行的次数，没有经过人工确认。其中 1 条由您认定，您的决定写在各条里。\n'), text);
  assert.ok(text.includes('### c 合成 c\n\n- 原因：设备的表现和预期不一致。\n- 您的决定：合成的决定\n'), text);
  assert.equal(part.trim(), ['### b 合成 b', '', '- 原因：设备没有报告新状态。', '- 测试用例的预期结果：窗口打开后状态为 up', '- 设备的输出：', '', '  ```text', '  state down', '  since 10 s', '  ```', '- 证明功能起了作用的输出：', '', '  ```text', '  widget is on', '  ```', '- 在这个构建上得出结论的执行有 12 次；最近走到这一处的 9 次里，有 3 次和预期不符。', '- 怎样重现：打开窗口后查看状态。',
    '- 后来有一份自动化用例执行通过了，但它不再测这一点，所以交付的是没有通过的这一份。后一份先打开了缓存。', '- 编写时写明没有测到的部分：不再等 10 秒。'].join('\n'));
  // Those that are no defect stand in the table as before, under a heading that says that they are others.
  assert.ok(text.includes('## 其他没有通过和没有执行的用例\n\n| 编号 | 标题 | 原因 |\n| --- | --- | --- |\n| d | 合成 d |') && !text.includes('| b | '), text);
  assert.ok(text.includes('- 通过的用例 a 有没测到的部分，编写时写明：没有测 IPv6。') && text.includes('- 通过的用例 a 有时不通过：在这个构建上得出结论的执行有 18 次，走到同一处的 5 次里，有 1 次和预期不符，分析认为是设备的问题。预期结果：合成的预期'), text);
  assert.match(unsuccessfulReport(input), /^# 没有通过的用例 — synthetic\n[^]*## 设备缺陷\n[^]*### b 合成 b\n[^]*## 其他没有通过和没有执行的用例\n/);
  assert.ok(replyText('/out', ['delivery_report.md'], input.assembly.cases, input).includes('设备缺陷 2 条：\n- b 合成 b：设备没有报告新状态。\n- c 合成 c：'));
  assert.equal(replyText('/out', ['delivery_report.md'], input.assembly.cases, input).split('这些原因没有经过人工确认。').length, 2, 'said once for all lists');
  assert.ok(replyText('/out', ['delivery_report.md'], input.assembly.cases, input).includes('通过的用例里有 1 条请您复核，理由在交付报告里。') && text.includes('- 请您复核这些用例：a。'), 'what its writer left out is one of them');
  // The program reads the same as fields. Where the files of the defect lie in the work folder is left out.
  const { returns: _returns, plan: _plan, ...fields } = DEFECT, { returns: _later, plan: _file, ...told } = later;
  assert.deepEqual([caseRecord(input, input.assembly.cases[1]!).device_defect, caseRecord(input, input.assembly.cases[0]!)], [{ ...fields, passed_later: told }, { failed_before: { runs: 5, failed: 1, expected: '合成的预期', actual: 'x' }, ran_on_build: 18, leaves_out: '没有测 IPv6。' }]);
});

test('a closing that somebody wrote himself is reported by his words, and with what its runs showed only where the compile has noted that', () => {
  const note = { judged: '合成', remedy: '合成', root_cause: '一次较早的分析写的原因。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: '较早的预期', actual: '较早的输出' } };
  const byHand = outcome('b', 'failed', { closing: 'device_defect', written: '后端显示的流数不对。' }), input = report([outcome('a', 'accepted'), byHand], { notes: { cases: { b: note } }, ran: { b: 12 }, unconfirmed: { a: '写好的自动化用例没有通过检查' } }), text = deliveryReport(input);
  assert.ok(text.includes('这些用例没有通过，是因为设备的表现和测试用例的预期不符。这些由人工写进这次编译，理由写在“原因”里。\n\n### b 合成 b\n\n- 原因：后端显示的流数不对。\n- 在这个构建上得出结论的执行有 12 次。\n\n'), text);
  assert.doesNotMatch(text, /较早|程序检查了|没有经过人工确认|都保留着/);
  assert.deepEqual([caseRecord(input, byHand).closing_words, caseRecord(input, byHand).root_cause_by], ['后端显示的流数不对。', 'program']);
  assert.ok(deliveryReport(report([{ ...byHand, defect: DEFECT }], { ran: { b: 12 } })).includes('- 原因：后端显示的流数不对。\n- 测试用例的预期结果：窗口打开后状态为 up\n'));
  // A case that passed is one to look at where its earlier plan could not show whether the device has a defect.
  assert.ok(text.includes('- 请您复核这些用例：a。') && text.includes('- 通过的用例 a：以前的一份自动化用例没有通过，模型认为那是设备的问题，而后来通过的这一份不再测那一点。以前那一份没能再次执行（写好的自动化用例没有通过检查），所以没有确认是不是设备缺陷，这里按通过的这一份计。'), text);
});

// The user asked on 2026-12-25 that no working notes of a model stand in what is delivered.
test('what a model wrote for people stands in the report only without words of the compile, unless they are the author\'s own', () => {
  const later = { returns: 'returns-9', plan: 'plans-9/01.json', step: 'step 1', quote: 'widget cache on', reason: '第 3 轮的计划先打开了缓存。' }, one = outcome('b', 'failed', { closing: 'device_defect', defect: { ...DEFECT, repro: '重跑第 3 轮的计划。', passed_later: later } });
  const said = report([outcome('a', 'accepted'), one], { leaves_out: { a: '少了一个断言。', b: '不再执行脚本。' } }), text = deliveryReport(said);
  assert.doesNotMatch(text, /计划|断言|第 3 轮|怎样重现/);
  assert.ok(text.includes('所以交付的是没有通过的这一份。\n- 编写时写明没有测到的部分：原文在 delivery.json 的 leaves_out 里。') && text.includes('编写时写明：原文在 delivery.json 的 leaves_out 里。'), text);
  assert.ok(deliveryReport({ ...said, originals: { ...said.originals, b: { title: '合成 b', lines: [{ text: '执行合成脚本', expected: [] }] } } }).includes('没有测到的部分：不再执行脚本。'));
});

test('of a case without a solution whose failure an analysis had laid on the device people read what was expected, what came back and that no defect is shown; which settings others make stands in no file', () => {
  const note = { judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: DEFECT.expected, actual: DEFECT.actual } }, SAID = '模型未找到解决方案：设备的输出和预期结果不同，没有证实是设备缺陷。';
  const input = report([outcome('b', 'failed', { closing: 'authoring_failure' }), outcome('c', 'failed', { closing: 'authoring_failure' }), outcome('d', 'failed', { closing: 'authoring_failure' })], { notes: { cases: { b: note, c: note, d: { judged: '合成', remedy: '合成', attribution: 'producer_error' } } }, other_settings: { b: true, c: null } });
  const said = ['', '其中 2 条的设备输出和预期结果不同，没有证实是设备缺陷：', '', '- b 合成 b：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。已通过的同类用例还做了别的设置，是哪些写在这次编译的答复里。', '- c 合成 c：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。这次没有命令树可查，没能和已通过的自动化用例比较设置。', ''].join('\n');
  assert.ok(deliveryReport(input).includes(said) && unsuccessfulReport(input).includes(said), deliveryReport(input));
  assert.equal(resultLine(input), '测试脑图共 3 条测试用例：通过 0 条，没有通过 3 条。');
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
