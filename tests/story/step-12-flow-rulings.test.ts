// A case that waits for a ruling while the pack and the manuals are published again: it stays out, the report goes on saying what it waits for, and once the user has
// ruled it comes back with its record, its last plan, its device returns and its analysis. The first test is the order in which a compile of 75 cases goes: renewed on
// new manuals, ruled on later, renewed again for the next pack. In the second no other case is left: the compile stops and asks for the ruling. The last test is of the other ruling: the failure of a case is a defect of the device, and the case is not written again for as
// long as the user says so.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { test } from 'node:test';
import { CLOSING } from '../../packs/workflow/case-compile/functions/delivery.ts';
import { COMPILE_SKIP, autoids, caseCause, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

type Run = Awaited<ReturnType<typeof runCompileFlow>>;
const accepted = (run: Run) => (run.result.totals as { accepted?: number } | undefined)?.accepted;

test('S12 a case that waits for a ruling through new manuals comes back after the ruling with what it had, under the next pack', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), id = cases[1]!.autoid!;
  const caseIn = (run: Run) => json(join(run.folder, 'pipeline.json')).cases.find((one: { autoid: string }) => one.autoid === id);
  const told = (run: Run) => json(resolve(run.folder, String(run.result.delivery), 'delivery.json')).cases.find((one: { autoid: string }) => one.autoid === id);
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 1, rounds: 1 }], conflict: true });
  assert.deepEqual([first.result.status, accepted(first), caseIn(first).excluded, told(first).closing], ['done', 2, CLOSING.author_conflict, 'author_conflict'], JSON.stringify(first.result));

  await bed.newerKnowledge();
  const second = await runCompileFlow(bed, { cases, folder: first.folder });
  assert.deepEqual([second.result.status, accepted(second), second.agents.filter((label) => /^(重组|编写)/.test(label))], ['done', 2, []], JSON.stringify(second.result));
  // The conflict names the manuals of the run before. The report still says that the case waits for a ruling, and on what.
  assert.deepEqual([caseIn(second).excluded, caseIn(second).record_accepted, told(second).closing], [CLOSING.author_conflict, true, 'author_conflict']);

  appendFileSync(join(first.folder, 'scope.md'), `\n## Case ${id}\nUser decision: test it as the author wrote it\n`);
  await bed.newerPack();
  const third = await runCompileFlow(bed, { cases, folder: first.folder });
  assert.deepEqual([third.result.status, accepted(third), third.agents.filter((label) => /^(重组|编写)/.test(label)).length], ['done', 3, 1], JSON.stringify(third.result));
  assert.equal(caseIn(third).prior.length, 1, 'its writer has the last plan, the returns and the analysis');
});

test('S12 a compile whose only case waits for a ruling stops and asks for it, when the manuals are published again too, and goes on by what the user writes where the stop says', { skip: COMPILE_SKIP, timeout: 1_200_000 }, async () => {
  const cases = standardCases(autoids(1)), id = cases[0]!.autoid!, planRun = (run: Run) => json(join(run.folder, 'pipeline.json')).plan_run;
  const asks = (run: Run): void => {
    const reason = String(run.result.reason);
    assert.deepEqual([run.result.status, reason.startsWith(`没有别的用例可以接着编译，1 条测试用例都要您决定：\n- ${id} `)], ['stopped', true], JSON.stringify(run.result));
    for (const words of ['：合成的手册不允许这个取值。', 'scope.md', `“## 用例 ${id}”`, '“用户决定：”']) assert.ok(reason.includes(words), reason);
  };
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 0, rounds: 1 }], conflict: true });
  asks(first);
  await bed.newerKnowledge();
  const plan = planRun(first), second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  asks(second);
  assert.deepEqual([planRun(second), second.agents], [plan, []]);

  appendFileSync(join(first.folder, 'scope.md'), `\n## 用例 ${id}\n\n用户决定：按用例原句测试。\n`);
  const third = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([third.result.status, accepted(third), third.agents.filter((label) => label.startsWith('编写')).length], ['done', 1, 1], JSON.stringify(third.result));
});

test('S12 a case whose failure the user has ruled a defect of the device is not written again, under the next pack and on new manuals neither; the report has the ruling, the analysis and the output, and once the ruling is gone the case is written again', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(3)), id = cases[1]!.autoid!, words = 'the device keeps the interval it had', line = `User decision (device defect): ${words}\n`;
  const folder = mkdtempSync(join(bed.scratch, 'flow-')), card = join(folder, 'scope.md');
  writeFileSync(card, `# User verbatim scope (recorded by main session)\n\n## Case ${id}\n${line}\n## Global\n`);
  const caseIn = (run: Run) => json(join(run.folder, 'pipeline.json')).cases.find((one: { autoid: string }) => one.autoid === id);
  const delivery = (run: Run): string => resolve(run.folder, String(run.result.delivery)), told = (run: Run) => json(join(delivery(run), 'delivery.json')).cases.find((one: { autoid: string }) => one.autoid === id);
  const given = (run: Run): string[] => run.agents.filter((label) => /^(重组|编写)/.test(label));
  /** The report says why the case did not pass and no more. The user's words and what the device said, in the run of the delivery or in the last one before the newer pack, are in delivery.json. */
  const reported = (run: Run, output: unknown): void => {
    const report = readFileSync(join(delivery(run), 'delivery_report.md'), 'utf8');
    assert.equal(caseCause(report, id), '合成的间隔要重启组件后才生效。', report); assert.ok(!report.includes(words), report);
    assert.ok(JSON.stringify(output).includes('synthetic interval was not applied on pool-a ' + id), JSON.stringify(told(run)));
  };

  // It would fail in every round. It is written once, runs once and leaves with its analysis; the others are delivered.
  const first = await runCompileFlow(bed, { cases, folder, fail: [{ batch: 1, at: 1, rounds: 9 }] });
  assert.deepEqual([first.result.status, accepted(first), given(first).filter((label) => label.startsWith('编写')).length, first.submissions], ['done', 2, 3, [3, 2]], JSON.stringify(first.result));
  assert.deepEqual([caseIn(first).excluded, caseIn(first).device_rounds, told(first).closing, told(first).ruling], [CLOSING.ruled_defect, 1, 'ruled_defect', { words: [words] }]);
  reported(first, told(first).model_claims);

  // The only run of the case is no run of the deliveries that follow. They have what the device said in it all the same, and the workbook as it ran.
  const ran = readFileSync(join(folder, 'merge-1', 'case.xlsx'));
  for (const newer of [() => bed.newerPack(), () => bed.newerKnowledge()]) {
    await newer();
    const next = await runCompileFlow(bed, { cases, folder });
    assert.deepEqual([next.result.status, accepted(next), given(next)], ['done', 2, []], JSON.stringify(next.result));
    assert.deepEqual([caseIn(next).excluded, caseIn(next).record_accepted, told(next).closing, told(next).ruling.words], [CLOSING.ruled_defect, true, 'ruled_defect', [words]]);
    reported(next, told(next).said_before);
    assert.ok(readFileSync(join(delivery(next), 'unsuccessful-1.xlsx')).equals(ran));
  }

  // Nothing else has changed since: the case alone is taken up again, with its record, its last plan, the returns and the analysis.
  writeFileSync(card, readFileSync(card, 'utf8').replace(line, ''));
  const last = await runCompileFlow(bed, { cases, folder });
  assert.deepEqual([last.result.status, accepted(last), given(last).map((label) => label.slice(0, 2)), last.submissions], ['done', 3, ['编写'], [1]], JSON.stringify(last.result));
  assert.deepEqual([caseIn(last).prior.length, caseIn(last).defect_ruled], [1, undefined]);
});
