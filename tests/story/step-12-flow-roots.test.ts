// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): the product's material gets a new revision while the second batch is compiled: both batches are merged, run and reworked on the roots the compile was opened with.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-roots.test.ts
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf } from './support/runs.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：编到第二批时产品资料有了新修订、这个构建换了知识根，两批都仍按开编时的知识根合并、上机和返工，全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), width: count, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }], revision: { batch: 2 } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  // The second round runs only the two that failed. Then each batch runs as a whole, and all cases together.
  assert.equal(ran.failed.length, 2);
  assertRuns(ran.runs, { batches: batchesOf(ran.folder), delivered: autoids(count) });
  assertLastIsDelivered(ran);
  const roots = ran.roots;
  assert.ok(roots !== undefined && roots.before !== roots.after, '编到第二批时这个构建换了知识根');

  const rootsOf = async (runs: string[]) => [...new Set(await Promise.all(runs.map(async (run) => (await bed.runRecord(run)).root as string)))];
  const opened = json(join(ran.folder, 'open-compile.json')), second = json(join(ran.folder, 'open-compile.batches.json')).batches['2'] as { recompose_run: string; late_run: string };
  const mergesOf = (dir: string, named: RegExp) => readdirSync(join(ran.folder, dir)).filter((name) => named.test(name) && existsSync(join(ran.folder, dir, name, 'open-merge.json'))).map((name) => json(join(ran.folder, dir, name, 'open-merge.json')) as { batch_plan_run: string; merge_run: string });
  const merged = ['.', 'rework-2'].map((dir) => [mergesOf(dir, /^merge-\d+$/), mergesOf(dir, /^merge-\d+-b2$/)] as const), first = merged.flatMap(([one]) => one), later = merged.flatMap(([, two]) => two);
  // The first batch can go to the devices in two parts in the first round, the second one is too small for it.
  assert.ok([1, 2].includes(merged[0]![0].length), String(merged[0]![0].length));
  assert.deepEqual([merged[0]![1].length, merged[1]![0].length, merged[1]![1].length], [1, 1, 1], '每一批在第一轮和返工那一轮都合并过');
  // The first batch: the runs the compile was opened with, and every run opened for it after the revision (the plan run it is judged in and its merge run, in both rounds).
  // The plan run of the rework round was opened after the revision too, on the recomposition run of the compile, which it names.
  const reworked = json(join(ran.folder, 'rework-2', 'open-compile.json')) as { recompose_run: string; plan_run: string };
  assert.ok(reworked.recompose_run === opened.recompose_run && reworked.plan_run !== opened.plan_run, '返工那一轮开了新的脚本编写运行，沿用开编时的用例重组运行');
  assert.deepEqual(await rootsOf([opened.recompose_run, opened.plan_run, reworked.plan_run, ...first.flatMap((one) => [one.batch_plan_run, one.merge_run])]), [roots.before], '第一批的每个运行和返工那一轮的脚本编写运行，锁定的都是开编时的知识根');
  // The second batch was opened after the revision. Its runs name the plan run of the compile (knowledge_of) and locked the root that run
  // locked, in both rounds: one compile reads one tree, whatever revisions the version line gets while it is under way.
  assert.deepEqual(await rootsOf([second.recompose_run, second.late_run, ...later.flatMap((one) => [one.batch_plan_run, one.merge_run])]), [roots.before], '第二批的每个运行锁定的也是开编时的知识根');
  // The writers of both batches work in the plan run the compile was opened with: what they cite of the product's knowledge names the root that run locked.
  assert.deepEqual(ran.cited, [roots.before], '两批的计划引用的命令条目，都是在开编时的知识根下读到的');

  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  assert.ok(existsSync(join(delivery, 'case.xlsx')) && existsSync(join(delivery, 'delivery_report.md')), '交付目录里有 Excel 和报告：' + readdirSync(delivery).join(', '));
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// A launch asks for the cases it names. Two sequences are on record, both in one work folder and both after a delivery. On 2026-12-14 three cases
// of a mind map were delivered and the whole mind map was asked for next, with the same workflow pack: the launch compared the mind map and the build
// with the folder's compile, not the cases, and would have handed the delivery of the three back. On 2026-12-10 two cases were delivered and two
// others asked for two and a half hours later, in another scope file: it went well by chance, the workflow pack having been replaced in between.
