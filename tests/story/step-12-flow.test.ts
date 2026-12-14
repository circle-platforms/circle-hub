// Story step 12, the whole flow: the workflow script itself, with the real tools of the pack for every command it runs, on the
// story's Hub and bed, and scripted subagents in the place of the models (support/flow.ts).
//
// On 2026-12-14 the first compile of more than one batch reached the devices on production. Both batches were judged, merged,
// run and read back, sixteen failures were analysed, and the rework could not make one writer task: the brief tool pairs the plan
// that ran with the device returns by their plan run, the rework stamped the plan with the compile's plan run, and since batches
// are judged in plan runs of their own the job of a batch names another run. A retry then ended the whole call with a sentence
// that named no cause and without saving the state, so every launch after it stopped at the same place. No test had run the
// workflow, pipeline.ts, the brief tool and the Hub together: this one does, through the rework to the delivery.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-12-flow.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from './support/compile.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;
let bed: CompileBed;

before(async () => {
  if (!skip) bed = await openCompileBed();
}, { timeout: 300_000 });
beforeEach(async () => {
  if (!skip) await bed.tidy();
});
after(async () => {
  await closeCompileBed();
});

const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));

test('S12 整条流程：多于一批的脑图，每批各有一条第一轮没有通过；失败分析、返工、第二轮分批上机之后全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }] });
  const last = ran.returns.at(-1)!;
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.returns.map((one) => one.status), failedCommands], [['done'], []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([last.reason ?? last, failedCommands]).slice(0, 2000));
  assert.deepEqual(last.totals, { cases: count, accepted: count, failed: 0, unsettled: 0, unrun: 0 });
  assert.deepEqual(bed.gateway.submissions.map((one) => one.ids.length), [size, 2, size, 2], '两轮各分两批发到设备上');
  assert.equal(ran.failed.length, 2, '两条用例第一轮没有通过');

  // the rework: the two that did not pass were analysed and written again, each with the plan that ran, stamped with the run its batch was judged in
  const analysed = ran.agents.filter((label) => label.startsWith('失败分析 ')), rewritten = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([analysed.length, rewritten.length], [2, count + 2], '两条做了失败分析，这两条各多写了一次');
  const opened = json(join(ran.folder, 'open-compile.json')), merges = ['merge-1', 'merge-1-b2'].map((dir) => json(join(ran.folder, dir, 'open-merge.json')));
  assert.deepEqual(merges.map((one) => [one.plan_run, one.batch]), [[opened.plan_run, 1], [opened.plan_run, 2]]);
  const judged = merges.map((one) => one.batch_plan_run as string);
  assert.ok(judged.every((run) => typeof run === 'string' && run !== opened.plan_run) && judged[0] !== judged[1], '每一批在自己的脚本编写运行里核对');
  const state = json(join(ran.folder, 'pipeline.json'));
  const stamps = ran.failed.map((autoid) => json(join(ran.folder, 'rework-2', 'prior-plans', state.cases.find((one: any) => one.autoid === autoid).plan.index + '.json')).plan_run as string);
  assert.deepEqual(stamps, judged, '上一轮的计划各盖它那一批的脚本编写运行');

  // the delivery: one Excel of all the cases, and nothing of the bed left held
  const delivery = isAbsolute(String(last.delivery)) ? String(last.delivery) : join(ran.folder, String(last.delivery));
  assert.ok(existsSync(join(delivery, 'case.xlsx')) && existsSync(join(delivery, 'delivery_report.md')), '交付目录里有 Excel 和报告：' + readdirSync(delivery).join(', '));
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});
