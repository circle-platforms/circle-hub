// A case that waits for a ruling while the pack and the manuals are published again: it stays out, the report goes on saying what it waits for, and once the user has
// ruled it comes back with its record, its last plan, its device returns and its analysis. The first test is the order in which a compile of 75 cases goes: renewed on
// new manuals, ruled on later, renewed again for the next pack.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { test } from 'node:test';
import { CLOSING } from '../../packs/workflow/case-compile/functions/delivery.ts';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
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

test('S12 a compile whose only case waits for a ruling opens nothing when the manuals are published again, and says why the case fails', { skip: COMPILE_SKIP, timeout: 900_000 }, async () => {
  const cases = standardCases(autoids(1)), first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 0, rounds: 1 }], conflict: true });
  assert.deepEqual([first.result.status, accepted(first)], ['done', 0], JSON.stringify(first.result));
  await bed.newerKnowledge();
  const plan = json(join(first.folder, 'pipeline.json')).plan_run, second = await runCompileFlow(bed, { cases, folder: first.folder });
  assert.equal(second.result.status, 'done', JSON.stringify(second.result));
  assert.ok(String(second.result.reply).includes('：合成的手册不允许这个取值。'), String(second.result.reply));
  assert.equal(json(join(first.folder, 'pipeline.json')).plan_run, plan);
  assert.deepEqual(second.agents, []);
});
