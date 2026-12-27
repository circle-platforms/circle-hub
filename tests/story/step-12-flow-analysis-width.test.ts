// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): seven cases fail their first round: no more failure analyses at once than the pipeline has places, three never pass and are set down after the last round.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-analysis-width.test.ts
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, SMALL_BATCH, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf } from './support/runs.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：七条第一轮没有通过，同时在做的失败分析不超过流水线的并发数；其中三条每一轮都没有通过，最后一轮之后放下，其余的重新上机验证后交付', { skip, timeout: 1_500_000 }, async () => {
  const size = SMALL_BATCH, count = size + 2, never = 9;
  const fail = [...Array.from({ length: size }, (_, at) => ({ batch: 1, at, rounds: at < 2 ? never : 1 })), { batch: 2, at: 0, rounds: never }];
  // The size of a scope is frozen when it is opened. An interrupted client is restarted with three subagents.
  // This preserves the original scenario of more failed cases than the available places. The first batch can go to the devices in two parts, the first of them of four cases at least: all its cases fail, so that more
  // than three wait for their analysis at once in whatever parts it goes.
  const ids = autoids(count), cases = standardCases(ids);
  const opened = await runCompileFlow(bed, { cases, width: count, interrupt: { scope: 1, tool: 'download-run.ts' } });
  assert.deepEqual([opened.result.status, opened.agents, opened.submissions], ['stopped', [], []]);
  const ran = await runCompileFlow(bed, { cases, width: 3, folder: opened.folder, booking: opened.booking, fail });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result.totals, failedCommands]).slice(0, 2000));
  const width = json(join(ran.folder, 'pipeline.json')).width as number;
  assert.ok(fail.length > width, '第一轮没有通过的条数多于流水线的并发数');
  assert.equal(ran.analysing, width, '同时在做的失败分析，最多是流水线的并发数');
  assert.deepEqual(ran.result.totals, { cases: count, accepted: count - 3, failed: 3, unsettled: 0, unrun: 0 });
  // The three that never pass run in three rounds and are set down. All that is left then runs together.
  const batches = batchesOf(ran.folder), down = fail.filter((one) => one.rounds === never).map((one) => batches[one.batch - 1]![one.at]!);
  assertRuns(ran.runs, { batches, delivered: ids.filter((id) => !down.includes(id)) });
  assert.deepEqual(down.map((id) => ran.runs.filter((run) => run.ids.includes(id)).length), [3, 3, 3]);
  assertLastIsDelivered(ran);
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  for (const name of ['case.xlsx', 'delivery_report.md', 'unsuccessful_cases.xlsx', 'unsuccessful_cases.md']) assert.ok(existsSync(join(delivery, name)), '交付目录里有 ' + name + '：' + readdirSync(delivery).join(', '));
  const told = ran.result.cases as Array<{ autoid: string; status: string }>;
  assert.deepEqual([told.filter((one) => one.status === 'accepted').length, told.filter((one) => one.status === 'failed').length], [count - 3, 3], '逐条写明哪些交付、哪些没有通过');
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// On 2026-12-14 a compile of 156 cases wrote every case and then stopped: 28 cases had been declared skipped, each with a reason of several
// hundred characters, and the position the workflow reads after every step had grown to 108,600 bytes. The client hands a workflow the first
// 80,000 bytes of what a command prints, the workflow parsed half an answer, and every launch stopped at the same reading. The rehearsal of that
// compile at its real size had passed: its host handed whole outputs back. The host now cuts them as the client does.
