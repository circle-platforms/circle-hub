// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): what has passed is not put at risk again. A round runs the cases that
// have not passed; at the end every workbook runs as a whole until it has passed once, and then no more.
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

test('S12 整条流程：第一轮每批有一条没有通过，第二轮只执行这两条；整份验证时第一批有一条此前通过的用例偶然失败一次，只把第一批再执行一次，每份 Excel 都是整份通过的那一份，全部交付', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), width: 12, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }, { batch: 1, at: 5, passes: 1, rounds: 1 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual([ran.result.totals, ran.submissions], [all(count), [size, 2, 1, 1, size, 2, size]], '两轮，之后两批各整份执行一次，第一批再执行一次');

  const state = json(join(ran.folder, 'pipeline.json')), [first, second] = json(join(ran.folder, 'open-compile.json')).batches.map((one: { cases: string[] }) => one.cases) as [string[], string[]];
  const wrote = [first[3]!, second[0]!], byChance = first[5]!, row = (id: string) => state.cases.find((one: any) => one.autoid === id);
  assert.equal(state.volume.n, 2);
  assert.deepEqual(state.cases.filter((one: any) => one.device_rounds).map((one: any) => one.autoid).sort(), [...wrote].sort(), '只有没有通过的用例算用掉一轮');
  assert.deepEqual([row(byChance).stage, row(byChance).volume_fails], ['ready', 1], '偶然失败一次的用例留在交付里');
  const writers = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([writers.length, writers.filter((label) => label.endsWith(byChance)).length], [count + 2, 1], '它的计划没有重写');

  // Each delivered workbook is the one that passed as a whole, byte for byte: the first batch's third, the second batch's second.
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  const volumes = json(join(delivery, 'delivery.json')).pass_volume.workbooks as Array<{ file: string; items: string[] }>;
  const same = (one: string[], other: string[]) => JSON.stringify([...one].sort()) === JSON.stringify([...other].sort());
  assert.equal(volumes.length, 2);
  for (const [cases, at] of [[first, 6], [second, 5]] as const) {
    const book = volumes.find((one) => same(one.items, cases));
    assert.ok(book, '交付的 Excel 里有这一批：' + JSON.stringify(volumes.map((one) => one.items.length)));
    assert.deepEqual([same(ran.sent[at]!.ids, cases), readFileSync(join(delivery, book.file)).equals(Buffer.from(ran.sent[at]!.payload))], [true, true]);
  }
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});
