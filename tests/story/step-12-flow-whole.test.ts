// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): more than one batch. Every batch passes as a whole, and then all cases run once more in one workbook (functions/whole-run.ts). A case that
// had passed in its batch fails there: it is analysed and written again, the whole runs again, and the delivered workbook is the one of that run.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-whole.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：两批都整份通过以后，全部用例合成一份再执行；一条在这一份里没有通过，分析、重新编写以后再执行一次，交付的就是最后这一次执行的文件', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), width: 12, fail: [{ batch: 2, at: 0, rounds: 1, passes: 1 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual([ran.submissions, ran.failed.length, ran.result.totals], [[size, 2, count, count], 1, all(count)], '两批各执行一次，全部用例合成的一份执行两次');
  const labels = (stage: string) => ran.agents.filter((label) => label.startsWith(stage + ' ')).length;
  assert.deepEqual([labels('失败分析'), labels('编写')], [1, count + 1], '没有通过的一条做了失败分析，多写了一次');

  // One recomposition run has the records of every batch, and the plan run of all cases was opened on it; each of the two runs of the whole is one batch of the Hub.
  const state = json(join(ran.folder, 'pipeline.json')), opened = json(join(ran.folder, 'open-compile.json')), together = json(join(ran.folder, state.open));
  assert.deepEqual([state.whole.n, state.whole.result, state.whole.missed.length, state.recompose_run === opened.recompose_run, together.recompose_run], [2, undefined, 1, false, state.recompose_run]);
  const record = await bed.runRecord(state.plan_run) as { parameters: { whole?: boolean }; items: unknown[] };
  assert.deepEqual([record.parameters.whole, record.items.length], [true, count]);
  assert.deepEqual([...new Set((together.batches as Array<{ of?: number; batch: number; cases: string[] }>).map((row) => [row.of, row.cases.length].join(' of ')))], ['1 of ' + count]);

  // The delivered file is the last one that went to the devices, byte for byte, and the report says that its cases passed in one run.
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  assert.deepEqual(readdirSync(delivery).filter((name) => name.endsWith('.xlsx')), ['case.xlsx']);
  assert.ok(readFileSync(join(delivery, 'case.xlsx')).equals(ran.sent.at(-1)!.payload), '交付的 Excel 就是最后一次执行的那一份');
  const summary = json(join(delivery, 'delivery.json')), said = count + ' 条在同一次测试执行里全部通过';
  assert.deepEqual([summary.pass_volume.items.length, summary.pass_volume.sha256, summary.whole_run], [count, ran.sent.at(-1)!.digest, { runs: 2, missed: ran.failed, set_aside: [] }]);
  assert.ok(readFileSync(join(delivery, 'delivery_report.md'), 'utf8').includes(said) && String(ran.result.reply).includes(said), String(ran.result.reply));
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});
