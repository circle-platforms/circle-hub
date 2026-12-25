// A case that the device fails and not its plan. An analysis alone does not end it: the case goes to a writer with the finding, and when it has failed three times at the same place it ends as a defect of the device, with its plan and its expected
// result. It stays out when the pack and the manuals are published again, and comes back by a decision of the user. In the second test the later plan passes because it goes around the place: the plan that failed runs again as it is, ends the case with its
// third failure, and is the one that is delivered. In the third the same comes to light only when the pack is published again, for the analysis is of a version that did not ask what shows the function at work.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

test('S12 a case in which the device fails three times at the same place ends as a defect of the device, stays out under the next pack and on new manuals, and comes back when the user decides so', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), id = cases[1]!.autoid!, defect = { [id]: 'fails' } as const;
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 9 }], defect });
  assert.deepEqual([first.result.status, accepted(first), first.submissions, given(first, id).filter((stage) => stage === '编写').length], ['done', 2, [3, 1, 1, 2], 3], JSON.stringify(first.result));
  const ran = readFileSync(join(first.folder, 'rework-3', 'merge-1', 'case.xlsx'));
  const told = (run: Run): void => {
    const row = rowOf(run, id), text = report(run), book = json(join(delivery(run), 'delivery.json')).unsuccessful_volume.workbooks;
    assert.deepEqual([caseIn(run, id).excluded, row.status, row.closing, row.closing_label, row.device_defect], [CLOSING.device_defect, 'failed', 'device_defect', '设备缺陷', { ...FIELDS(id), runs: 3, failed: 3 }], JSON.stringify(row));
    assert.equal(caseCause(text, id), CAUSE);
    for (const words of ['通过 2 条，没有通过 1 条，其中设备缺陷 1 条。', '## 设备缺陷', `- 测试用例的预期结果：${GOOD_EXPECTED}`, 'synthetic interval was not applied on pool-a ' + id, 'synthetic component is running', '- 在这个构建上得出结论的执行有 3 次；最近走到这一处的 3 次里，有 3 次和预期不符。', '- 怎样重现：配置合成的间隔后查看组件。']) assert.ok(text.includes(words), `${words}: ${text}`);
    assert.doesNotMatch(text + String(run.result.reply), /没有执行|您决定|待/, 'nobody is asked, and a case that ran is none that did not');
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
  assert.deepEqual([last.result.status, accepted(last), given(last, id).filter((stage) => stage === '编写').length, caseIn(last, id).device_defect], ['done', 3, 1, undefined], JSON.stringify(last.result));
  assert.match(report(last), /走到同一处的 \d 次里，有 3 次和预期不符/, 'the report has how often the device had failed there with the plan that passes now');
});

test('S12 a later plan that passes because it goes around the place ends the case all the same: two readers compare the two plans, the plan that failed runs again until its third failure and is delivered, and the report says why', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), id = cases[1]!.autoid!;
  const run = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 1 }], defect: { [id]: 'around' } });
  assert.deepEqual([run.result.status, accepted(run), run.submissions, ...['比较', '编写'].map((kind) => given(run, id).filter((stage) => stage === kind).length)], ['done', 2, [3, 1, 1, 1, 2], 2, 2], JSON.stringify(run.result));
  const row = rowOf(run, id), text = report(run);
  assert.deepEqual([row.status, row.closing, row.device_defect], ['failed', 'device_defect', { ...FIELDS(id), runs: 3, failed: 3, passed_later: { step: 'step 1', quote: 'no widget health interval pool-a', reason: '后一份自动化用例先删掉了间隔，设备不用再让它生效。' } }], JSON.stringify(row));
  assert.ok(text.includes('- 后来有一份自动化用例执行通过了，但它不再测这一点，所以交付的是没有通过的这一份。后一份自动化用例先删掉了间隔，设备不用再让它生效。'), text);
  const [book] = json(join(delivery(run), 'delivery.json')).unsuccessful_volume.workbooks;
  assert.deepEqual([book.items, readFileSync(join(delivery(run), book.file)).equals(readFileSync(join(run.folder, 'rework-4', 'merge-1', 'case.xlsx')))], [[id], true]);
});

test('S12 a renewal asks the analysis of an earlier run for the line that shows the function at work: its task has the plan and the log of that run, the rest of the analysis stays word for word, and the plan that failed runs again under the new pack until its third failure', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), id = cases[1]!.autoid!;
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 1 }], defect: { [id]: 'around_unasked' } });
  assert.deepEqual([first.result.status, accepted(first), given(first, id).filter((stage) => stage === '编写').length], ['done', 3, 2], JSON.stringify(first.result));
  // As an earlier version left it, whose analyses had no such field.
  const { k, plan: { index } } = caseIn(first, id), noted = join(first.folder, 'notes', `${index}.json`), before = json(noted), finding = before.cases[id].defect_candidate;
  delete finding.in_force;
  writeFileSync(noted, JSON.stringify(before));

  await bed.newerPack();
  const next = await runCompileFlow(bed, { cases, folder: first.folder, fail: [{ batch: 1, at: 1, rounds: 9 }], defect: { [id]: 'fails' } });
  // The case has passed twice since with the plan that takes the setting away first. That plan, which cases/<k>/ready has, did not run there.
  const task = readFileSync(join(first.folder, 'tasks', 'in-force', `${k}-1.md`), 'utf8');
  assert.deepEqual([task.includes('no widget health interval pool-a'), task.includes('synthetic interval was not applied on pool-a ' + id), task.includes(`plans-1/${index}.json`)], [false, true, true], task);
  assert.deepEqual(json(noted), { ...before, cases: { [id]: { ...before.cases[id], defect_candidate: { ...finding, in_force: FIELDS(id).in_force } } } });
  assert.deepEqual([next.result.status, accepted(next), given(next, id), rowOf(next, id).device_defect], ['done', 2, ['失败分析', '比较', '比较'], { ...FIELDS(id), runs: 3, failed: 3, passed_later: { step: 'step 1', quote: 'no widget health interval pool-a', reason: '后一份自动化用例先删掉了间隔，设备不用再让它生效。' } }], JSON.stringify(next.result));
  assert.equal(caseCause(report(next), id), CAUSE);
});
