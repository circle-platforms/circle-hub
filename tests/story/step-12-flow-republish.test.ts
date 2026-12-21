// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): an unfinished compile launched again after the workflow pack was published anew: its written plans are carried into the new run and judged again by the Hub.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-republish.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

// Decision 261 (the owner's word of 2026-12-16): a workflow pack that is published again does not put a compile away. Until then every fix of
// the pack cost the compile under way: a launch that found another pack version set the folder's compile aside and compiled from the start, a
// day of writing for 156 cases, also when the fix touched nothing a written case depends on. What the folder holds is now kept and judged again:
// a plan run is opened anew under the pack as it is, the plans that were ready are carried into it as they are and the Hub judges them at the
// merge, and a case the earlier pack had left out is taken in again and written (a fix reaches it).

test('S12 整条流程：一次没做完的编译，工作流包发布了新版本之后再启动，不收起：写好的计划原样带进新开的运行、由 Hub 重新核对，此前没有放进编译的那条重新编写，全部交付', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  // the writer declares the third case skipped, so the flow leaves it out; then the devices refuse the login and the launch stops
  const first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1, skip: { cases: [ids[2]!], reason: '资料定不了：合成的理由' } });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  for (const id of ids) assert.equal(first.agents.filter(label => label.startsWith('编写 ') && label.endsWith(id)).length, 1);
  assert.ok(bed.gateway.behaviour.deniedLogins.includes(1), '编写之后确有设备拒绝登录');
  bed.gateway.behaviour.loginRefused.clear();
  const before = json(join(first.folder, 'pipeline.json')) as { plan_run: string; cases: Array<{ autoid: string; stage: string }> };
  assert.deepEqual(before.cases.map((one) => one.stage).sort(), ['excluded', 'ready', 'ready'], '两条写好了，一条没有放进编译');

  // The pack is published again. A compile under way holds its test environment, and the Hub publishes over it only once that is released:
  // the booking is given back, the pack published, and the environment booked again for the next launch.
  for (const booking of new Set((await bed.held()).map((row) => row.run))) assert.equal((await bed.release(booking)).isError, false);
  await bed.newerPack();
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false, '重新预订：' + booked.answer.text);

  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: booked.run });
  const failedCommands = second.commands.filter((one) => one.code !== 0);
  assert.deepEqual([second.result.status, failedCommands], ['done', []], '接着做完：' + JSON.stringify([second.result.reason ?? second.result.totals, failedCommands]).slice(0, 2000));
  assert.deepEqual([second.result.totals, second.submissions], [all(3), [3]], '三条都交付，一次上机');
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  const after = json(join(first.folder, 'pipeline.json')) as { plan_run: string; plan_dir: string };
  assert.ok(after.plan_run !== before.plan_run && after.plan_dir.startsWith('renew-1'), '新开了脚本编写运行：' + after.plan_dir);
  // what the second launch had the models do: the case that had been left out is written (and audited); nothing is recomposed, and the two plans that were ready are not written again
  const written = second.agents.filter((label) => label.startsWith('编写 ')), recomposed = second.agents.filter((label) => label.startsWith('重组 '));
  assert.deepEqual([written.length, recomposed.length], [1, 0], '只编写了此前没有放进编译的那一条：' + JSON.stringify(second.agents));
  // the new run is a run of the pack as it is now, on the recomposition the compile had
  const [old, renewed] = await Promise.all([bed.runRecord(before.plan_run), bed.runRecord(after.plan_run)]);
  assert.notEqual(renewed.pack_digest, old.pack_digest, '新开的运行锁定的是新发布的包');
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// The same at the shape a real compile has when its pack is replaced: two batches, each with runs of its own from the second on, a round that some
// cases failed and a rework after it, one case given up after the last round and left out of the delivery. Launched again under the newer pack, the
// compile opens one plan run anew, carries every ready plan from the plan run it was written in (the case given up from the run it was last written
// in, the rest from the run of the delivery), merges and verifies both batches again, and delivers the case that had been given up with the others.
