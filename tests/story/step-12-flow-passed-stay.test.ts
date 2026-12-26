// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): what has passed is not put at risk again. A round runs the cases that have not passed. Then all cases run in one workbook, three times at the
// most, and where none of these runs passes each batch runs as a whole, with the plans that had passed before, until it has passed once.
//
// On 2026-12-23 a compile of 75 cases ran every plan again in each round and in each delivery run. Of 153 plans that had passed, 6 did not pass when they ran
// again, with no change to them; four cases were taken out of the delivery for that, and passed in the next compile. With one plan in twenty-five failing by
// chance, seventy of them pass together in one of seventeen runs.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-passed-stay.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf } from './support/runs.ts';

test('S12 whole flow: one case of each batch fails in round one and only those two run in round two; a case that had passed fails in each of three runs of all cases, and then each batch runs once as a whole with the plans that had passed, and both are delivered', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), width: 12, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }, { batch: 1, at: 5, passes: 1, rounds: 3 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], 'one launch reaches the delivery and no command fails: ' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));

  const state = json(join(ran.folder, 'pipeline.json')), batches = batchesOf(ran.folder), [first, second] = batches as [string[], string[]];
  const wrote = [first[3]!, second[0]!], together = first[5]!, row = (id: string) => state.cases.find((one: any) => one.autoid === id);
  assertRuns(ran.runs, { batches, delivered: ids, together: 3, givenUp: true });
  assertLastIsDelivered(ran, 2);
  assert.deepEqual([state.whole.n, state.whole.result, state.whole.missed, state.whole_aside.length], [3, 'failed', [row(together).k], 3]);
  assert.deepEqual(state.cases.filter((one: any) => one.device_rounds).map((one: any) => one.autoid).sort(), [...wrote].sort(), 'the rounds that a case used in the runs of all cases are not counted');
  // Its writers wrote it anew for the second and the third of these runs. What is delivered is the plan that had passed before.
  const writers = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([writers.length, writers.filter((label) => label.endsWith(together)).length], [count + 4, 3]);
  assert.deepEqual(readFileSync(join(ran.folder, 'cases', row(together).k, 'ready', row(together).plan.index + '.json')), readFileSync(join(ran.folder, state.whole.apart[row(together).k].plan)));

  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  const summary = json(join(delivery, 'delivery.json'));
  assert.deepEqual([summary.whole_run.runs, summary.whole_run.result, summary.whole_run.missed], [3, 'failed', [together]]);
  assert.match(readFileSync(join(delivery, 'delivery_report.md'), 'utf8'), new RegExp('把全部用例合在一起执行了 3 次，没有一次全部通过。交付的是分开执行时通过的 Excel。合在一起执行时没有通过的用例：' + together));
  assert.deepEqual(await bed.held(), [], 'the test bed is released');
});
