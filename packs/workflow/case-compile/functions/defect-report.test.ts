import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replyText } from '../tools/assemble-delivery.ts';
import { asCounted, assemble, caseRecord, closeFailed, CLOSING, closeUnrun, deliveryReport, leftAsDefect, leftUnsolved, resultLine, totalsOf, unsuccessfulReport, unpassedRows, type CaseOutcome, type Dispatch, type ReportInput } from './delivery.ts';
import type { DeviceDefect } from './device-defect.ts';

const DEFECT: DeviceDefect = { expected: '窗口打开后状态为 up', actual: 'state down\nsince 10 s', in_force: 'widget is on', repro: '打开窗口后查看状态。', runs: 9, failed: 3, returns: 'rework-3/returns-1', plan: 'rework-3/plans-1/01.json' };
const outcome = (autoid: string, status: CaseOutcome['status'], more: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid, status, history: status === 'unrun' ? [] : [{ ordinal: 1, run: 'run_a', job: 'j', verdict: status === 'accepted' ? 'pass' : 'fail' }], ...more });
const report = (cases: CaseOutcome[], more: Partial<ReportInput> = {}): ReportInput => ({ name: 'synthetic', generatedAt: '2026-12-25 12:00', build: null, notes: { cases: { b: { judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' } } }, excluded: [], logs: {},
  originals: Object.fromEntries(cases.map((one) => [one.autoid, { title: `合成 ${one.autoid}`, lines: [] }])), assembly: { cases, pass: null, unsuccessful: null, totals: totalsOf(cases) }, files: { pass: null, unsuccessful: null }, ...more });

const BOOK = (file: string, items: string[]) => ({ file, sha256: '0'.repeat(64), run: 'run_a', job: 'j', plan_run: 'p', items });
test('the report has a class for the defects of the device and gives each with whose word it is, the author\'s sentence, the lines of the device, how often, how to see it again and the file with its automated case', () => {
  const input = report([outcome('a', 'accepted'), outcome('b', 'failed', { closing: 'device_defect', defect: DEFECT }), outcome('c', 'failed', { closing: 'ruled_defect', ruling: { words: ['合成的决定'] } }), outcome('d', 'failed'), outcome('e', 'unrun', { unwritten: true })], { files: { pass: null, unsuccessful: null, executed: [BOOK('unsuccessful-1.xlsx', ['d']), BOOK('unsuccessful-2.xlsx', ['b'])] } });
  assert.equal(resultLine(input), '测试脑图共 5 条测试用例：通过 1 条，设备缺陷 2 条，其他原因没有通过 1 条，没有执行 1 条。');
  const text = deliveryReport(input), part = text.slice(text.indexOf('### b '), text.indexOf('### c '));
  // The user's own words are in delivery.json alone.
  assert.ok(text.includes('### c 合成 c\n\n- 原因：设备的表现和预期不一致。（由您认定是设备缺陷）\n- 自动化用例：没有放进 Excel。\n\n## 其他原因没有通过的用例\n') && !text.includes('合成的决定'), text);
  assert.equal(part.trim(), ['### b 合成 b', '', '- 原因：设备没有报告新状态。（没有经过人工确认）', '- 测试用例的预期结果：窗口打开后状态为 up', '- 设备的输出：', '', '  ```text', '  state down', '  since 10 s', '  ```', '- 证明功能起了作用的输出：', '', '  ```text', '  widget is on', '  ```', '- 执行次数：同一份自动化用例在这个构建上执行了 9 次，其中 3 次在这一处没有通过，设备不是每次都这样。', '- 怎样重现：打开窗口后查看状态。', '- 自动化用例：在 unsuccessful-2.xlsx 里。'].join('\n'));
  // Those that are no defect stand in the tables of their classes. “没有通过” alone is said of all.
  assert.ok(text.includes('## 其他原因没有通过的用例\n\n| 编号 | 标题 | 原因 |\n| --- | --- | --- |\n| d | 合成 d |') && !text.includes('| b | '), text);
  assert.match(unsuccessfulReport(input), /^# 没有通过的用例 — synthetic\n[^]*## 设备缺陷\n[^]*### b 合成 b\n[^]*## 其他原因没有通过的用例\n[^]*## 没有执行的用例\n/);
  const reply = replyText('/out', ['delivery_report.md'], input.assembly.cases, input);
  assert.ok(reply.includes('设备缺陷 2 条：\n- b 合成 b：设备没有报告新状态。\n- c 合成 c：设备的表现和预期不一致。（由您认定是设备缺陷）\n\n其他用例的原因没有经过人工确认。\n') && reply.split('没有经过人工确认。').length === 2, reply);
  // The program reads the same as fields. Where the files of the defect lie in the work folder is left out.
  const { returns: _returns, plan: _plan, ...fields } = DEFECT;
  assert.deepEqual(caseRecord(input, input.assembly.cases[1]!).device_defect, fields);
});

test('a case that passed in a workbook which cannot be delivered is not called one that did not pass', () => {
  const passed = outcome('b', 'unsettled', { history: [{ ordinal: 1, run: 'run_a', job: 'j', verdict: 'pass' }], runs: { ran: 2, failed: 0 } }), input = report([passed, outcome('d', 'failed')], { notes: { cases: {} } });
  assert.equal(resultLine(input), '测试脑图共 2 条测试用例：通过 0 条，没有通过 1 条，通过了但没有交付 1 条。');
  assert.ok(deliveryReport(input).includes('## 通过了但没有交付的用例\n\n| 编号 | 标题 | 原因 | 执行次数 |\n| --- | --- | --- | --- |\n| b | 合成 b | 同一份 Excel 里有别的用例没有通过，这条没有单独交付。 | 2 次，都通过了 |\n'), deliveryReport(input));
});

test('what the program could not do before it called something a defect stands beside that defect in a few words, and so do the runs that say nothing of the device', () => {
  const of = (more: Partial<DeviceDefect>) => outcome('b', 'failed', { closing: 'device_defect', defect: { ...DEFECT, runs: 3, ...more } }), always = of({ not_compared: true, not_read: true }), input = report([always], { not_again: { b: '没有通过检查' } }), text = deliveryReport(input);
  assert.ok(text.includes(['- 执行次数：同一份自动化用例在这个构建上执行了 3 次，其中 3 次在这一处没有通过。', '- 怎样重现：打开窗口后查看状态。', '- 自动化用例：没有放进 Excel。', '- 没有已通过的同类用例可以比较，所以没有查过自动化用例是不是少了设置。', '- 结束以前请模型复核自动化用例本身有没有错，没有得到回答。', '- 继续编译时，这一条没能用原来的自动化用例再执行一次（没有通过检查），所以还是以前的结论。', ''].join('\n')), text);
  assert.deepEqual([caseRecord(input, always).not_run_again, (caseRecord(input, always).device_defect as DeviceDefect).not_read], ['没有通过检查', true]);
  const others = deliveryReport(report([of({ runs: 5, failed: 2, runs_in_all: 8, named_fault: '3' })]));
  assert.doesNotMatch(deliveryReport(report([of({ named_fault: 'None' })])), /模型复核/, 'a word for no step, in a state of an earlier version');
  assert.ok(others.includes('- 执行次数：同一份自动化用例在这个构建上执行了 8 次，得出结论的有 5 次，其中 2 次在这一处没有通过，设备不是每次都这样。\n') && others.includes('- 结束以前请模型复核自动化用例本身有没有错：它指出步骤 3 有错，但是它引用的内容在自动化用例和设备输出里都找不到，没有采用。\n'), others);
});

test('a passed case whose very plan had failed before has a line of its own, and those that passed with another plan have one together, which says that nobody has looked at the change', () => {
  const input = report([outcome('a', 'accepted'), outcome('b', 'accepted'), outcome('c', 'accepted'), outcome('d', 'accepted')], { failed_before: { a: { runs: 5, failed: 1, same: { expected: '合成的\n预期', actual: 'x' } }, b: { runs: 4, failed: 2 }, c: { runs: 2, failed: 1 } } }), text = deliveryReport(input);
  assert.ok(text.includes('- 通过的用例 a：同一份自动化用例在这个构建上执行了 5 次，其中 1 次在这一处没有通过，当时的分析认为是设备的问题。预期结果：合成的 预期\n- 2 条通过的用例以前没有通过，当时的分析认为是设备的问题，自动化用例改过以后才通过：b（执行 4 次，这样的有 2 次）、c（执行 2 次，这样的有 1 次）。没有查过是改对了，还是绕开了原来没有通过的那一处。\n'), text);
  assert.doesNotMatch(text, /请您复核|delivery\.json 里/);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one)), [{ failed_before: { runs: 5, failed: 1, same: { expected: '合成的\n预期', actual: 'x' } } }, { failed_before: { runs: 4, failed: 2 } }, { failed_before: { runs: 2, failed: 1 } }, {}]);
});

test('a closing that somebody wrote himself is reported by his words, and with what its runs showed only where the compile has noted that', () => {
  const note = { judged: '合成', remedy: '合成', root_cause: '一次较早的分析写的原因。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: '较早的预期', actual: '较早的输出' } };
  const byHand = outcome('b', 'failed', { closing: 'device_defect', written: '后端显示的流数不对。' }), input = report([outcome('a', 'accepted'), byHand], { notes: { cases: { b: note } } }), text = deliveryReport(input);
  assert.ok(text.includes('## 设备缺陷\n\n### b 合成 b\n\n- 原因：后端显示的流数不对。（这个结论是手工写入编译记录的）\n- 自动化用例：没有放进 Excel。\n'), text);
  assert.doesNotMatch(text, /较早|程序检查了|没有经过人工确认|都保留着/);
  assert.deepEqual([caseRecord(input, byHand).closing_words, caseRecord(input, byHand).root_cause_by], ['后端显示的流数不对。', 'program']);
  assert.ok(deliveryReport(report([{ ...byHand, defect: DEFECT }])).includes('- 原因：后端显示的流数不对。（这个结论是手工写入编译记录的）\n- 测试用例的预期结果：窗口打开后状态为 up\n'));
});

// The owner's decision of 2026-12-25: a case that contradicts the manual or the specification is given up, and the report has both sentences.
test('of a case that was given up for a conflict the report has both sentences, with the place of the second', () => {
  const reference = (path: string): string => `tree:${'a'.repeat(64)}${path}@${'b'.repeat(64)}`, conflict = (manual: string, more: object) => ({ closing: 'author_conflict' as const, conflict: { author: '上限可以写成 -1', manual, ...more } as CaseOutcome['conflict'] });
  const input = report([outcome('b', 'failed', conflict('取值范围 0 到 65535', { reference: `src:${'c'.repeat(64)}`, specification: { line: 12, heading: '取值范围', document: 'spec.md' } })), outcome('c', 'failed', conflict('上限必须大于 0。', { reference: reference('/commands/widget/limit') })), outcome('d', 'failed', conflict('上限必须大于 0。', { reference: reference('/manual/guide/%E4%B8%8A%E9%99%90') }))]);
  const said = ['两边的原句：', '', '- b', '  - 测试用例：上限可以写成 -1', '  - 规格书 spec.md 第 12 行（“取值范围”一节）：取值范围 0 到 65535', '- c', '  - 测试用例：上限可以写成 -1', '  - 手册里命令 widget limit 的说明：上限必须大于 0。', '- d', '  - 测试用例：上限可以写成 -1', '  - 手册“guide / 上限”一节：上限必须大于 0。', ''].join('\n');
  for (const text of [deliveryReport(input), unsuccessfulReport(input)]) assert.ok(text.includes(said), text);
});

// In the report of a real delivery of 2026-12-25 the lines of the executor filled the place that the answer of the device was to have.
test('of the lines that an analysis names in a log people are shown what the device printed, without the time and the lines of the executor', () => {
  const at = (line: string): string => `2026-12-25 08:00:00 ${line}`, actual = ['192.0.2.70 - sends command in enable: show widget', '#### Fail Num 1: fail to find state up in : ', 'show widget', 'widget is on', 'state down', 'DUT#'].map(at).join('\n');
  const finding = { ...DEFECT, actual, in_force: at('widget is on') }, input = report([outcome('b', 'failed', { closing: 'device_defect', defect: finding })]), note = { judged: '合成', remedy: '合成', attribution: 'target_side' as const, defect_candidate: finding };
  assert.ok(deliveryReport(input).includes('- 设备的输出：\n\n  ```text\n  widget is on\n  state down\n  ```\n- 证明功能起了作用的输出：\n\n  ```text\n  widget is on\n  ```\n'), deliveryReport(input));
  assert.equal((caseRecord(input, input.assembly.cases[0]!).device_defect as DeviceDefect).actual, actual, 'delivery.json has the lines as they stand in the log');
  assert.ok(deliveryReport(report([outcome('b', 'failed', { closing: 'authoring_failure' })], { notes: { cases: { b: note } } })).includes('设备的输出是“widget is on state down”。'));
});

test('of a case without a solution whose failure an analysis had laid on the device people read what was expected, what came back, how often, and what decided that it is no defect; which settings others make stands in no file', () => {
  const note = (in_force?: string) => ({ judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', attribution: 'target_side' as const, defect_candidate: { repro: '合成', expected: DEFECT.expected, actual: DEFECT.actual, ...(in_force === undefined ? {} : { in_force }) } }), SAID = '设备的输出和预期结果不同，没有证实是设备缺陷。', unsolved = ['b', 'c', 'd', 'e', 'f', 'g'].map((id) => outcome(id, 'failed', { closing: 'authoring_failure' }));
  const input = report(unsolved, { notes: { cases: { b: note(), c: note('widget is on'), d: { judged: '合成', remedy: '合成', attribution: 'producer_error' }, e: note('widget is on'), f: note('widget is on'), g: note('widget is on') } }, unanswered: { g: true }, other_settings: { b: null, c: true, f: null, g: true }, counted: { b: { runs: 3, failed: 3, complete: false }, c: { runs: 1, failed: 1, complete: true }, e: { runs: 6, failed: 1, runs_in_all: 8, complete: true } }, not_again: { f: '没有通过检查' } });
  const line = (id: string, why: string): string => `- ${id}：测试用例的预期结果是“窗口打开后状态为 up”，设备的输出是“state down since 10 s”。${why}`;
  const said = ['', '其中 5 条用例，失败分析认为是设备的问题，但是没有算作设备缺陷：', '', line('b', '同一份自动化用例在这个构建上执行了 3 次，其中 3 次在这一处没有通过。没有在设备的输出里找到能证明这项功能起了作用的内容。'), line('c', '已通过的同类用例还做了别的设置，这一条没有做。'), line('e', '同一份自动化用例在这个构建上执行了 8 次，得出结论的有 6 次，其中 1 次在这一处没有通过。执行的结果还不足以认定是设备缺陷。'), line('f', '继续编译时，这一条没能用原来的自动化用例再执行一次（没有通过检查），所以还是以前的结论。'), line('g', '配置命令的设备输出没有完整取回，不知道设备有没有接受这些配置，所以这次执行不能说明是设备的问题。'), ''].join('\n');
  assert.ok(deliveryReport(input).includes(said) && unsuccessfulReport(input).includes(said), deliveryReport(input));
  assert.equal(resultLine(input), '测试脑图共 6 条测试用例：通过 0 条，模型未找到解决方案 6 条。');
  assert.deepEqual([caseRecord(input, unsolved[3]!).runs_of_plan, caseRecord(input, unsolved[4]!).not_run_again], [{ runs: 6, failed: 1, runs_in_all: 8, complete: true }, '没有通过检查']);
  const reply = replyText('/out', ['delivery_report.md'], input.assembly.cases, input), all = [deliveryReport(input), unsuccessfulReport(input), reply, JSON.stringify(input.assembly.cases.map((one) => caseRecord(input, one)))];
  for (const text of all) assert.ok(text.includes(SAID) && !text.includes('设备没有报告新状态。'), 'the sentence of the analysis, which blames the device, stands nowhere: ' + text);
  assert.ok(reply.includes('- d 合成 d：自动化用例写得不对。'));
});

// The owner's chart of 2026-09-09: a model found no solution only where the writing was at fault.
test('a case whose rounds are used up and whose last analysis lays the failure on a test host, a missing fact or the test case is none that a model found no solution for', () => {
  const causes = { b: 'producer_error', c: 'transient', d: 'data_gap', e: 'author_input' } as const, SAID = '测试主机上的网页服务没有启动。';
  const input = report(Object.keys(causes).map((id) => outcome(id, 'failed', { closing: 'authoring_failure' })), { notes: { cases: Object.fromEntries(Object.entries(causes).map(([id, attribution]) => [id, { judged: '合成', remedy: '合成', root_cause: SAID, attribution }])) } });
  assert.equal(resultLine(input), '测试脑图共 4 条测试用例：通过 0 条，模型未找到解决方案 1 条，其他原因没有通过 3 条。');
  assert.deepEqual(unpassedRows(input).map((row) => [row.autoid, row.end, row.sentence, row.judged]), [['b', 'unsolved', SAID, true], ['c', 'failed', SAID, true], ['d', 'failed', SAID, true], ['e', 'failed', SAID, true]]);
});

// The review of 3.46.0 on a real compile: a run whose job the Hub had lost stood among those that did not pass.
test('a run that came to no verdict is told apart from those that did not pass', () => {
  const cases = ([['b', { ran: 12, failed: 5, open: 1 }], ['c', { ran: 2, failed: 0, open: 1 }], ['d', { ran: 0, failed: 0, open: 2 }], ['e', { ran: 3, failed: 3 }]] as const).map(([id, runs]) => outcome(id, 'failed', { closing: 'authoring_failure', runs })), text = deliveryReport(report(cases, { notes: { cases: {} } }));
  assert.deepEqual(cases.map(({ autoid }) => new RegExp(`^\\| ${autoid} \\| .* \\| (.*) \\|$`, 'm').exec(text)?.[1]), ['13 次，5 次没有通过，1 次没有得出结论', '3 次，2 次通过，1 次没有得出结论', '2 次，都没有得出结论', '3 次，都没有通过']);
});

test('how the state says that a case ended decides, also where its rounds were counted anew since, or the source of a conflict cannot be read any more', () => {
  const conflict = { author: '上限可以写成 -1', manual: '取值范围 0 到 65535', reference: `src:${'c'.repeat(64)}` }, note = (more: object) => ({ judged: '合成', remedy: '合成', root_cause: '设备没有报告新状态。', ...more }), notes = { cases: { b: note({ attribution: 'target_side' as const }), c: note({ attribution: 'author_input' as const, author_conflict: conflict }), d: note({ attribution: 'producer_error' as const }) } };
  const ran = ['b', 'c', 'd'].map((id) => outcome(id, 'failed')), left = new Map([['b', { device_rounds: 1 }]]), ends = { b: 'authoring_failure', c: 'author_conflict', d: 'unsupported' } as const;
  const close = (by?: typeof ends) => closeFailed(ran, notes, { b: 1, c: 1, d: 1 }, {}, undefined, undefined, undefined, left, {}, {}, by).cases.map((one) => [one.closing, one.conflict?.manual, one.pending?.length]);
  assert.deepEqual(close(ends), [['authoring_failure', undefined, undefined], ['author_conflict', conflict.manual, undefined], ['unsupported', undefined, undefined]]);
  assert.deepEqual(close(), [[undefined, undefined, 1], [undefined, undefined, 1], [undefined, undefined, 1]], 'without the state they have not ended');
  const input = report(closeFailed(ran, notes, { b: 1, c: 1, d: 1 }, {}, undefined, undefined, undefined, left, {}, {}, ends).cases, { notes });
  assert.equal(resultLine(input), '测试脑图共 3 条测试用例：通过 0 条，模型未找到解决方案 1 条，因用例和手册或规格书不一致放弃 1 条，设备不支持 1 条。');
  assert.ok(deliveryReport(input).includes('| b | 合成 b | 设备的输出和预期结果不同，没有证实是设备缺陷。 |') && deliveryReport(input).includes('  - 规格书：取值范围 0 到 65535\n'), deliveryReport(input));
  // The same of cases that have not run since the renewal.
  assert.deepEqual(closeUnrun(ran.map((one) => ({ ...one, status: 'unrun' as const, history: [] })), {}, notes, undefined, undefined, {}, new Set(), {}, ends).cases.map((one) => [one.closing, one.pending]), [['authoring_failure', undefined], ['author_conflict', undefined], ['unsupported', undefined]]);
  assert.deepEqual(['测试执行 3 轮仍未通过（最后一轮判定：未通过）', '上机 3 轮仍未通过（最后一轮判定：未通过）', '模型未找到解决方案：合成', '设备缺陷'].map(leftUnsolved), [true, true, true, false], 'the words of every version');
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

// The owner's decision of 2026-12-25: an audit advises and refuses nothing.
test('the report has a part for the delivered cases in whose plans an audit had found something that nobody put right, each with that, and delivery.json has it for every case whose plan went to the devices so', () => {
  const found = '测试步骤 2（设备做错了，自动化用例也会通过）：合成理由', input = report([outcome('a', 'accepted'), outcome('b', 'failed'), outcome('c', 'accepted')], { audit_advice: { a: found, b: found } }), text = deliveryReport(input);
  assert.ok(text.includes(`\n\n## 审核提了意见、没有改掉的 1 条\n\n这些用例执行通过了，已经交付。它们的自动化用例，审核提过意见，到最后也没有改掉。意见是模型提的，没有经过人工确认，请您看一下这些用例有没有测到您要测的内容。意见的原话是写给编写子代理的，在 \`delivery.json\` 里每条用例的 \`audit_advice\`。\n\n- a 合成 a：测试步骤 2（设备做错了，自动化用例也会通过）\n\n## 交付的文件\n`), text);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one).audit_advice), [found, found, undefined]);
  assert.doesNotMatch(deliveryReport(report([outcome('a', 'accepted')])), /审核提了意见/);
});

// 25344 of 2026-12-26: "b_dig_udp 只看有没有应答" told the author of the case nothing.
test('no report has the ids of a plan that an auditor, a writer or an analyst wrote for the next one of them: it names the test steps and the kind of the finding, and delivery.json has the words', () => {
  const found = '测试步骤 1（设备做错了，自动化用例也会通过）：b_dig_udp 没有看；测试步骤 3 的 as_two 也是；测试步骤 2（自动化用例里没有对应的步骤）：缺 b_wait：要等', why = '客户端没有发 WINDOW_UPDATE，curl 的 http_code 是 000。';
  const input = report([outcome('a', 'accepted'), outcome('d', 'failed')], { audit_advice: { a: found, d: found }, went_back: { a: why } }), heads = '测试步骤 1（设备做错了，自动化用例也会通过）、测试步骤 2（自动化用例里没有对应的步骤）';
  for (const text of [deliveryReport(input), unsuccessfulReport(input)]) assert.doesNotMatch(text, /b_|as_two/, text);
  assert.ok(deliveryReport(input).includes(`\n- a 合成 a：${heads}。按这条意见重新编写过，没有写出能通过的自动化用例（客户端没有发 WINDOW_UPDATE，curl 的 http_code 是 000），所以用的还是以前通过的那一份\n`), deliveryReport(input));
  // What the program itself says of a writer that left the case out is for people; of a reason with an id of the plan nothing is left (backToPassed).
  for (const [said, told] of [['脚本编写时决定不写这一条', '（脚本编写时决定不写这一条）'], ['', '']]) assert.ok(deliveryReport(report([outcome('a', 'accepted')], { audit_advice: { a: found }, went_back: { a: said! } })).includes(`没有写出能通过的自动化用例${told}，所以用的还是以前通过的那一份\n`), said);
  assert.ok(unsuccessfulReport(input).includes(`\n- d 的自动化用例，审核提过意见，没有改掉：${heads}\n\n意见的原话在 \`delivery.json\` 里每条用例的 \`audit_advice\`。`), unsuccessfulReport(input));
  assert.deepEqual(caseRecord(input, input.assembly.cases[0]!), { audit_advice: found, went_back: why });
  assert.match(deliveryReport(report([outcome('a', 'accepted')], { audit_advice: { a: '别的写法 b_x' } })), /\n- a 合成 a：有意见\n/, 'and of words in no known form that there are some');
});

// The decision of the coordinator on the review of the end of the audit (2026-12-25): what goes back to the plan that had passed never counts as passed without the two things that a reader has to know.
test('a delivered case that has the plan again that had passed says what the audit found and why no plan written for that took its place; a case with advice that did not pass has that under the table of its class', () => {
  const found = '测试步骤 2（设备做错了，自动化用例也会通过）：合成理由', input = report([outcome('a', 'accepted'), outcome('d', 'failed')], { audit_advice: { a: found, d: found }, went_back: { a: '等待的时间写短了。' } }), text = deliveryReport(input);
  assert.ok(text.includes(`\n- a 合成 a：测试步骤 2（设备做错了，自动化用例也会通过）。按这条意见重新编写过，没有写出能通过的自动化用例（等待的时间写短了），所以用的还是以前通过的那一份\n`), text);
  const line = `\n\n- d 的自动化用例，审核提过意见，没有改掉：测试步骤 2（设备做错了，自动化用例也会通过）\n`;
  assert.ok(text.includes(line) && text.indexOf(line) < text.indexOf('## 审核提了意见'), text);
  assert.ok(unsuccessfulReport(input).includes(line), unsuccessfulReport(input));
  assert.deepEqual(input.assembly.cases.map((one) => { const { audit_advice, went_back } = caseRecord(input, one); return [audit_advice, went_back]; }), [[found, '等待的时间写短了。'], [found, undefined]]);
});

// The owner on 2026-12-25: the compile itself says which two sentences do not agree. Of 72 cases that had passed 7 had such a pair in their records, and the report had none of them.
test('the report has both sentences where two do not agree, also of a case that passed, and leaves out a case that ended for its conflict, for they stand with that', () => {
  const pair = { sentences: ['合成句一', '合成句二'] as const }, other = { expected: '合成|预期', specification: '合成规格原话', unsupported: true as const };
  const input = report([outcome('a', 'accepted'), outcome('b', 'failed'), { ...outcome('c', 'failed'), closing: 'author_conflict', conflict: { author: '甲', manual: '乙', reference: 'tree:' } } as CaseOutcome], { disagreements: { a: [pair, other], b: [pair], c: [pair] } });
  const part = deliveryReport(input).split('\n## ').find((one) => one.startsWith('有两句原话对不上的 2 条'))!.split('\n').filter((line) => line.trimStart().startsWith('- '));
  assert.deepEqual(part.map((line) => ['合成句一', '合成句二', '合成\\|预期', '合成规格原话'].filter((words) => line.includes(words)).length), [0, 2, 2, 0, 2]);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one).disagreements), [[pair, other], [pair], [pair]]);
});

test('what the auditors of the plans wrote stands whole in delivery.json, and the report says for how many cases', () => {
  const input = report([outcome('a', 'accepted'), outcome('b', 'failed'), outcome('c', 'accepted')], { audit_said: { a: '判为 preserved；branch_notes 里的第二台设备没有检查', b: '合成说明' } }), text = deliveryReport(input);
  assert.deepEqual([/审核给 2 条用例写了说明/.test(text), /第二台设备|合成说明/.test(text)], [true, false]);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one).audit_said), ['判为 preserved；branch_notes 里的第二台设备没有检查', '合成说明', undefined], 'delivery.json has it as it was written');
});

test('the report says how many delivered cases have a check for a text that no output of their plan is shown to have, and delivery.json which', () => {
  const alone = [{ step: 4, object: 'dut0', command: 'show log', text: 'r1' }], input = report([outcome('a', 'accepted'), outcome('b', 'failed'), outcome('c', 'accepted')], { absent_only: { a: alone, b: alone } }), text = deliveryReport(input);
  assert.deepEqual([/1 条通过的用例，有检查只看输出里没有某段文字/.test(text), text.includes('show log')], [true, false]);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one).absent_only), [alone, alone, undefined]);
});

test('the report says how many cases have a command whose undo their own plan gives and nobody has checked, and delivery.json which', () => {
  const unchecked = [{ pointer: '/steps/0', object: 'dut0', line: 'widget undo a', undo: 'no widget undo a' }], input = report([outcome('a', 'accepted'), outcome('b', 'failed'), outcome('c', 'accepted')], { undo_unchecked: { b: unchecked, c: unchecked } }), text = deliveryReport(input);
  assert.deepEqual([/2 条用例有命令的撤销没有检查过：产品没有给出撤销命令，用的是自动化用例自己给出的/.test(text), text.includes('no widget undo a'), deliveryReport(report([outcome('a', 'accepted')])).includes('撤销没有检查过')], [true, false, false]);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one).undo_unchecked), [undefined, unchecked, unchecked]);
  const lines = deliveryReport({ ...input, prior_removals: { b: ['/steps/0'], c: ['/steps/1'] } }).split('\n');
  assert.equal(lines.filter(line => line.includes('同名配置')).length, 1);
  assert.ok(lines.some(line => line.includes('b、c') && line.includes('同名配置')));
});

test('what the writers of the plans could not settle stands whole in delivery.json, whatever became of the case, and the report says for how many', () => {
  const input = report([outcome('a', 'accepted'), outcome('b', 'failed'), outcome('c', 'accepted')], { unsettled: { a: ['缺事实一。', '缺事实二'], b: ['缺事实三'] } }), text = deliveryReport(input);
  assert.deepEqual([/2 条用例还有事情没有定下来/.test(text), /缺事实/.test(text)], [true, false]);
  assert.deepEqual(input.assembly.cases.map((one) => caseRecord(input, one).unsettled), [['缺事实一。', '缺事实二'], ['缺事实三'], undefined]);
});
