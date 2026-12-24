// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a delivered compile of two batches (one case set down) launched again after the workflow pack was published anew: the case that is written anew runs alone, and what had passed runs again in the workbooks that are delivered.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-republish-delivered.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf } from './support/runs.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：两批的编译交付以后（一条每一轮都没有通过、被放下），工作流包发布了新版本之后再启动，不收起：就绪的计划原样带进新开的运行，放下的那条带着上次的结果重写一次、单独执行，以前通过的不先逐份执行，全部合成一份执行后交付', { skip, timeout: 2_400_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2, never = 9;
  const ids = autoids(count), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, width: count, fail: [{ batch: 1, at: 0, rounds: never }, { batch: 2, at: 0, rounds: 1 }] });
  assert.deepEqual([first.result.status, first.result.totals], ['done', { cases: count, accepted: count - 1, failed: 1, unsettled: 0, unrun: 0 }], '第一次启动交付，一条放下：' + JSON.stringify(first.result.reason ?? first.result.totals).slice(0, 1500));
  assert.deepEqual(await bed.held(), [], '交付以后测试环境已释放');
  const before = json(join(first.folder, 'pipeline.json')) as { plan_run: string; plan_history: Array<{ dir: string }> };

  await bed.newerPack();
  const second = await runCompileFlow(bed, { cases, width: count, folder: first.folder, fail: [{ batch: 1, at: 1, rounds: 1 }] });
  const failedCommands = second.commands.filter((one) => one.code !== 0);
  assert.deepEqual([second.result.status, failedCommands], ['done', []], '接着做完：' + JSON.stringify([second.result.reason ?? second.result.totals, failedCommands]).slice(0, 2000));
  // Only the case that is written anew runs in the round. What had passed under the pack before goes with it into the run of all cases, where one case fails, is written again, and passes with all the others.
  const batches = batchesOf(first.folder), again = batches[0]![0]!;
  assert.deepEqual(second.result.totals, { cases: count, accepted: count, failed: 0, unsettled: 0, unrun: 0 });
  assertRuns(first.runs, { batches, delivered: ids.filter((id) => id !== again) });
  assertRuns(second.runs, { batches, delivered: ids, passed: ids.filter((id) => id !== again), together: 2 });
  assert.deepEqual([second.runs[0]!.ids, second.submissions.length], [[again], 3]);
  assertLastIsDelivered(second);
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  assert.equal(existsSync(join(first.folder, 'reopen-1', 'open-compile.json')), true, '以前通过的用例审核以后移出这一轮');
  const after = json(join(first.folder, 'pipeline.json')) as { plan_run: string; plan_dir: string; renewed: number };
  assert.deepEqual([after.plan_dir, after.renewed], [join('deliver-3', 'plan-run'), before.plan_history.length + 1], '续跑后新开了脚本编写运行，完成了一轮和两次整份执行（第一次启动有过一次），此前的各轮不再算进交付');
  assert.deepEqual(second.agents.filter((label) => label.startsWith('重组 ')), [], '没有一条用例重新重组：' + JSON.stringify(second.agents));
  // The case that had used its rounds is written again with what its last run returned: the plan the device had failed is not sent there once more. The other one failed when all cases ran together.
  assert.deepEqual(second.agents.filter((label) => label.startsWith('编写 ')).map((label) => label.split(' ')[1]).sort(), ['00', '01'], '重新编写的只有上次放下的那一条和整份执行时没有通过的那一条：' + JSON.stringify(second.agents));
  assert.notEqual((await bed.runRecord(after.plan_run)).pack_digest, (await bed.runRecord(before.plan_run)).pack_digest, '新开的运行锁定的是新发布的包');
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// The owner's rule, said again on 2026-12-16 (decision 254): the manuals and the other reference material of a product inform a compile and are no
// condition of it; however they change while a compile is under way, nothing of the compile is refused, put away or made again. Until then a launch
// asked the Hub whether a run opened now would seal the same knowledge root, and the root of a version line moves when a page of its manual gets a
// new revision: on 2026-12-15 two pages did, six hours into a compile of 156 cases, and every launch after that would have put the compile away and
// compiled from the start. What a compile depends on of the product's knowledge is what its workflow is bound to, the command catalog: the Hub now
// answers "changed" for the knowledge when that catalog or the product pack changed, and says of the rest only that it did.
