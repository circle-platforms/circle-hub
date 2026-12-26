// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a compile launched again after the commands of the product changed keeps every case whose manual texts stand as they were, and only the others are made again.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-new-commands.test.ts
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

// Until 2026-12-23 such a launch set the whole compile aside. A compile of 156 cases, 115 of which had passed on the devices, had to begin again for a new
// version of the recomposition pack, although the texts that 154 of its records quote had not changed by a word.
test('S12 whole flow: a compile that was not over is launched again under a new command tree and goes on: the records and plans whose manual texts stand are kept, the Hub judges them again in new runs without a recomposer or a writer, and all are delivered; one more launch changes nothing', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = ids.slice(0, 2);
  const first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], 'the devices refuse the login and the first launch stops: ' + JSON.stringify(first.result).slice(0, 1500));
  bed.gateway.behaviour.loginRefused.clear();
  const opened = json(join(first.folder, 'open-compile.json')) as { recompose_run: string; plan_run: string };
  const tree = await bed.newerKnowledge();
  assert.equal((await bed.inputsNow(opened.recompose_run)).knowledge?.changed, true, 'the Hub says that what this compile was made from has changed');

  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals], ['done', all(2)], 'both are delivered: ' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, 'nothing is set aside');
  const stages = (stage: string) => second.agents.filter((label) => label.startsWith(stage + ' ')).length;
  assert.deepEqual([stages('重组'), stages('编写'), stages('审计')], [0, 0, 2], 'no recomposer and no writer, only new audits: ' + second.agents.join(', '));

  const now = json(join(first.folder, 'renew-1', 'open-compile.json')) as { recompose_run: string; plan_run: string };
  assert.ok(now.recompose_run !== opened.recompose_run && now.plan_run !== opened.plan_run, 'both runs are new ones');
  const merges = readdirSync(join(first.folder, 'renew-1')).filter((name) => /^merge-\d+/.test(name)).map((name) => (json(join(first.folder, 'renew-1', name, 'open-merge.json')) as { merge_run: string }).merge_run);
  assert.ok(merges.length > 0, 'merged in the new runs');
  assert.deepEqual([...new Set(await Promise.all([now.recompose_run, now.plan_run, ...merges].map(async (run) => (await bed.runRecord(run)).root as string)))], [tree.after], 'every new run is locked to the tree that is read now');

  // The compile was opened with a recomposition run that is out of date for good. Launched once more with nothing changed, it is the delivered one: no renewal, and nothing goes to the devices.
  const third = await runCompileFlow(bed, { cases, folder: first.folder, only: part });
  assert.deepEqual([third.result.status, third.submissions, third.agents, existsSync(join(first.folder, 'renew-2'))], ['done', [], [], false], JSON.stringify(third.result).slice(0, 1500));
});
