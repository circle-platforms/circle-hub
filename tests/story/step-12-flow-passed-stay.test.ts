// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): what has passed is not put at risk again. A round runs the cases that
// have not passed; at the end every workbook runs as a whole until it has passed once, and then no more.
//
// On 2026-12-23 a compile of 75 cases ran every plan again in each round and in each delivery run. Of 153 plans that had passed, 6 did not pass when they ran
// again, with no change to them; four cases were taken out of the delivery for that, and passed in the next compile. With one plan in twenty-five failing by
// chance, seventy of them pass together in one of seventeen runs.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-passed-stay.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('S12 whole flow: one case of each batch fails in round one and only those two run in round two; a case that had passed fails once by chance in the delivery run, only its workbook runs again, and the one file delivered is made of the workbooks that passed as a whole', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), width: 12, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }, { batch: 1, at: 5, passes: 1, rounds: 1 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], 'one launch reaches the delivery and no command fails: ' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual([ran.result.totals, ran.submissions], [all(count), [size, 2, 1, 1, size, 2, size]], 'two rounds, then each batch once as a whole, then the first batch once more');

  const state = json(join(ran.folder, 'pipeline.json')), [first, second] = json(join(ran.folder, 'open-compile.json')).batches.map((one: { cases: string[] }) => one.cases) as [string[], string[]];
  const wrote = [first[3]!, second[0]!], byChance = first[5]!, row = (id: string) => state.cases.find((one: any) => one.autoid === id);
  assert.equal(state.volume.n, 2);
  assert.deepEqual(state.cases.filter((one: any) => one.device_rounds).map((one: any) => one.autoid).sort(), [...wrote].sort(), 'only the cases that did not pass have used a round');
  assert.deepEqual([row(byChance).stage, row(byChance).volume_fails], ['ready', 1], 'the case that failed once by chance stays in the delivery');
  const writers = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([writers.length, writers.filter((label) => label.endsWith(byChance)).length], [count + 2, 1], 'its plan is not written again');

  // The delivered file is put together from the workbooks that passed as a whole: the first batch's third, the second batch's second. The record gives the digest of each and where it is kept.
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  const volume = json(join(delivery, 'delivery.json')).pass_volume as { file: string; executed_as_whole: boolean; composed_of: Array<{ sha256: string; items: string[]; executed: string }> };
  const same = (one: string[], other: string[]) => JSON.stringify([...one].sort()) === JSON.stringify([...other].sort());
  assert.deepEqual([volume.file, volume.executed_as_whole, volume.composed_of.length], ['case.xlsx', false, 2]);
  for (const [cases, at] of [[first, 6], [second, 5]] as const) {
    const book = volume.composed_of.find((one) => same(one.items, cases));
    assert.ok(book, 'the delivery names a workbook of this batch: ' + JSON.stringify(volume.composed_of.map((one) => one.items.length)));
    const sent = Buffer.from(ran.sent[at]!.payload);
    assert.deepEqual([same(ran.sent[at]!.ids, cases), createHash('sha256').update(sent).digest('hex'), readFileSync(join(ran.folder, book.executed)).equals(sent)], [true, book.sha256, true]);
  }
  assert.deepEqual(await bed.held(), [], 'the test bed is released');
});
