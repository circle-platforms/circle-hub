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
test('S12 整条流程：一次没做完的编译，产品的命令树变了之后再启动，不收起：引用的手册原文没有变的用例，重组记录和计划都沿用，由 Hub 在新开的运行里重新受理和检查，不再派重组和编写，上机后全部交付', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = ids.slice(0, 2);
  const first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  bed.gateway.behaviour.loginRefused.clear();
  const opened = json(join(first.folder, 'open-compile.json')) as { recompose_run: string; plan_run: string };
  const tree = await bed.newerKnowledge();
  assert.equal((await bed.inputsNow(opened.recompose_run)).knowledge?.changed, true, 'Hub 说这份编译依赖的资料变了');

  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals], ['done', all(2)], '两条都交付：' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  const stages = (stage: string) => second.agents.filter((label) => label.startsWith(stage + ' ')).length;
  assert.deepEqual([stages('重组'), stages('编写'), stages('审计')], [0, 0, 2], '没有再派重组和编写，只重新审核：' + second.agents.join('、'));

  const now = json(join(first.folder, 'renew-1', 'open-compile.json')) as { recompose_run: string; plan_run: string };
  assert.ok(now.recompose_run !== opened.recompose_run && now.plan_run !== opened.plan_run, '两个运行都是新开的');
  const merges = readdirSync(join(first.folder, 'renew-1')).filter((name) => /^merge-\d+/.test(name)).map((name) => (json(join(first.folder, 'renew-1', name, 'open-merge.json')) as { merge_run: string }).merge_run);
  assert.ok(merges.length > 0, '在新开的运行里合并');
  assert.deepEqual([...new Set(await Promise.all([now.recompose_run, now.plan_run, ...merges].map(async (run) => (await bed.runRecord(run)).root as string)))], [tree.after], '新开的运行锁定的都是现在的知识根');
});
