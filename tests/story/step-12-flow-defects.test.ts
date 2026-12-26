// A case that the device fails and not its plan. The analysis that lays its failure on the device sends it to no writer: its plan runs again as it is, and when it has failed three times at the same check the case ends as a defect of the device, with its
// plan and its expected result. It stays out when the pack and the manuals are published again, and comes back by a decision of the user. In the second test the device fails only sometimes, and in the third the plan is at fault after all, which the last
// question before such an end finds. In the fourth an older version had closed two cases so, without the lines that show the function at work: each runs again with the plan that failed.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { CLOSING } from '../../packs/workflow/case-compile/functions/delivery.ts';
import { COMPILE_SKIP, GOOD_EXPECTED, autoids, caseCause, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

type Run = Awaited<ReturnType<typeof runCompileFlow>>;
const CAUSE = '设备收下了合成的间隔，但没有生效。', FIELDS = (id: string) => ({ expected: GOOD_EXPECTED, repro: '配置合成的间隔后查看组件。', actual: `2026-12-25 08:00:01 synthetic interval was not applied on pool-a ${id}`, in_force: '2026-12-25 08:00:01 synthetic component is running' });
const accepted = (run: Run) => (run.result.totals as { accepted?: number } | undefined)?.accepted, delivery = (run: Run): string => resolve(run.folder, String(run.result.delivery));
const report = (run: Run): string => readFileSync(join(delivery(run), 'delivery_report.md'), 'utf8'), rowOf = (run: Run, id: string) => json(join(delivery(run), 'delivery.json')).cases.find((one: { autoid: string }) => one.autoid === id);
const caseIn = (run: Run, id: string) => json(join(run.folder, 'pipeline.json')).cases.find((one: { autoid: string }) => one.autoid === id), given = (run: Run, id: string): string[] => run.agents.filter((label) => label.includes(id)).map((label) => label.slice(0, label.indexOf(' ')));
const writers = (run: Run, id: string): number => given(run, id).filter((stage) => stage === '编写').length;
/** What the compile keeps of a defect besides its quotes. */
const counted = (run: Run, id: string) => { const { runs, failed, not_read } = rowOf(run, id).device_defect; return { runs, failed, not_read }; };

test('S12 a case in which the device fails three times at the same check ends as a defect of the device without a writer, stays out under the next pack and on new manuals, and comes back when the user decides so', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), id = cases[1]!.autoid!, defect = { [id]: 'fails' } as const;
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 9 }], defect });
  assert.deepEqual([first.result.status, accepted(first), first.submissions, given(first, id)], ['done', 2, [3, 1, 1, 2], ['重组', '编写', '审计', '失败分析', '复核']], JSON.stringify(first.result));
  const ran = readFileSync(join(first.folder, 'rework-3', 'merge-1', 'case.xlsx'));
  const told = (run: Run): void => {
    const row = rowOf(run, id), text = report(run), book = json(join(delivery(run), 'delivery.json')).unsuccessful_volume.workbooks, { expected, repro, actual, in_force } = row.device_defect;
    assert.deepEqual([caseIn(run, id).excluded, row.status, row.closing, row.closing_label, { expected, repro, actual, in_force }, counted(run, id)], [CLOSING.device_defect, 'failed', 'device_defect', '设备缺陷', FIELDS(id), { runs: 3, failed: 3, not_read: undefined }], JSON.stringify(row));
    assert.equal(caseCause(text, id), CAUSE);
    for (const words of ['## 设备缺陷', `- 原因：${CAUSE}（没有经过人工确认）`, GOOD_EXPECTED, 'synthetic interval was not applied on pool-a ' + id, 'synthetic component is running', '执行了 3 次，其中 3 次在这一处没有通过。', '配置合成的间隔后查看组件。']) assert.ok(text.includes(words), `${words}: ${text}`);
    assert.doesNotMatch(text + String(run.result.reply), /没有执行 \d|您决定|待/, 'nobody is asked, and a case that ran is none that did not');
    assert.ok(String(run.result.reply).includes(`设备缺陷 1 条：\n- ${id} `), String(run.result.reply));
    if (book) assert.ok(readFileSync(join(delivery(run), book[0].file)).equals(ran), 'the workbook in which it failed, as it ran');
  };
  told(first);

  for (const newer of [() => bed.newerPack(), () => bed.newerKnowledge()]) {
    await newer();
    const next = await runCompileFlow(bed, { cases, folder: first.folder });
    assert.deepEqual([next.result.status, accepted(next), given(next, id)], ['done', 2, []], JSON.stringify(next.result));
    told(next);
  }

  appendFileSync(join(first.folder, 'scope.md'), `\n## 用例 ${id}\n\n用户决定：设备换过组件，再测一次。\n`);
  const last = await runCompileFlow(bed, { cases, folder: first.folder });
  assert.deepEqual([last.result.status, accepted(last), writers(last, id), caseIn(last, id).device_defect], ['done', 3, 1, undefined], JSON.stringify(last.result));
  assert.match(report(last), new RegExp(`${id}：同一份自动化用例在这个构建上执行了 \\d 次，其中 3 次在这一处没有通过`), 'the report has how often the device had failed there with the plan that passes now');
});

test('S12 a device that fails only sometimes: a run that passes does not end the case, and four runs behind the finding, two failures are a defect that comes and goes', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(2)), id = cases[1]!.autoid!, run = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 1 }], defect: { [id]: 'sometimes' } });
  assert.deepEqual([run.result.status, accepted(run), run.submissions, writers(run, id)], ['done', 1, [2, 1, 1, 1, 1, 1], 1], JSON.stringify(run.result));
  assert.deepEqual([rowOf(run, id).closing, counted(run, id)], ['device_defect', { runs: 5, failed: 2, not_read: undefined }], JSON.stringify(rowOf(run, id)));
  assert.ok(report(run).includes('执行了 5 次，其中 2 次在这一处没有通过，设备不是每次都这样。'), report(run));
});

test('S12 the last question before a case ends as a defect finds a fault of its plan: the case goes to a writer with that, and passes', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(2)), id = cases[1]!.autoid!, run = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 3 }], defect: { [id]: 'fault' } });
  assert.deepEqual([run.result.status, accepted(run), run.submissions, given(run, id)], ['done', 2, [2, 1, 1, 1, 2], ['重组', '编写', '审计', '失败分析', '复核', '编写', '审计']], JSON.stringify(run.result));
  const { k } = caseIn(run, id), folder = (name: string): string => join(run.folder, 'tasks', name), asked = readdirSync(folder('plan-fault')), task = readFileSync(join(folder('plan-fault'), asked[0]!), 'utf8');
  // Whoever is asked has the three runs of the plan and the output, and nothing of the analysis. The writer behind him has his answer as what is said of the last run.
  assert.deepEqual([asked.length, task.includes('This plan ran 3 times on this build, unchanged: it passed 0 times and failed 3 times.'), task.includes('synthetic interval was not applied on pool-a ' + id), /设备收下了|target_side|defect/.test(task.replace(/\/[^\s`]+/g, ''))], [1, true, true, false], task);
  const written = readdirSync(folder('write')).filter((name) => name.startsWith(`${k}-`)).sort().map((name) => readFileSync(join(folder('write'), name), 'utf8')).at(-1)!;
  const said = written.slice(written.indexOf('What an analysis says of this run.'), written.indexOf('\n## Earlier rounds'));
  assert.deepEqual([said.includes('names step 1: that step is wrong, or one is missing before it.'), said.includes('- Cause: The interval that the component had before is still set when step 1 sends the new one.'), /It proposes|间隔写进去以后没有生效/.test(said)], [true, true, false], written);
});

test('S12 two cases that an older version had closed as defects without the lines that show the function at work run again with the plan that failed under the next pack: one is closed again with all that a defect has, the other passes now, and for its three failures the words of the person who closed it stand', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), [still, gone] = [cases[0]!.autoid!, cases[1]!.autoid!];
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 0, rounds: 9 }, { batch: 1, at: 1, rounds: 9 }], defect: { [still]: 'fails', [gone]: 'fails' } });
  assert.deepEqual([first.result.status, accepted(first), first.submissions], ['done', 1, [3, 2, 2, 1]], JSON.stringify(first.result));
  // As the older version left them: an analysis of the last run, too, none with those lines, nobody asked for a fault of the plan, and one of the two closed by hand.
  const path = join(first.folder, 'pipeline.json'), state = json(path);
  for (const id of [still, gone]) {
    const c = state.cases.find((one: { autoid: string }) => one.autoid === id), { schema, cases: { [id]: { defect_candidate: { in_force: _none, ...finding }, ...note } } } = json(join(first.folder, 'notes', `${c.plan.index}.json`));
    for (const round of ['.', 'rework-3']) { const file = join(first.folder, round, 'notes', `${c.plan.index}.json`); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify({ schema, cases: { [id]: { ...note, defect_candidate: finding } } })); }
    renameSync(join(first.folder, 'cases', c.k, 'plan-fault'), join(first.folder, 'cases', c.k, 'asked-before'));
    if (id === still) delete c.device_defect.in_force; else { delete c.device_defect; c.excluded = `${CLOSING.device_defect}：组件没有按间隔检查。`; }
  }
  writeFileSync(path, JSON.stringify(state));

  await bed.newerPack();
  const next = await runCompileFlow(bed, { cases, folder: first.folder, fail: [{ batch: 1, at: 0, rounds: 9 }], defect: { [still]: 'fails', [gone]: 'fails' } });
  assert.deepEqual([next.result.status, accepted(next), writers(next, still) + writers(next, gone), given(next, still)], ['done', 1, 0, ['审计', '失败分析', '复核']], JSON.stringify(next.result));
  assert.deepEqual([caseIn(next, still).excluded, rowOf(next, still).device_defect.in_force, counted(next, still)], [CLOSING.device_defect, FIELDS(still).in_force, { runs: 4, failed: 4, not_read: undefined }], JSON.stringify(rowOf(next, still)));
  // A device that did it three times does it sometimes: passes behind them take nothing from what somebody has found.
  const { runs, failed } = rowOf(next, gone).device_defect;
  assert.deepEqual([caseIn(next, gone).excluded, rowOf(next, gone).status, failed, runs > 3], [`${CLOSING.device_defect}：组件没有按间隔检查。`, 'failed', 3, true], JSON.stringify(rowOf(next, gone)));
  assert.ok(report(next).includes('- 原因：组件没有按间隔检查。（这个结论是手工写入编译记录的）') && report(next).includes(`执行了 ${runs} 次，其中 3 次在这一处没有通过，设备不是每次都这样。`), report(next));
});
