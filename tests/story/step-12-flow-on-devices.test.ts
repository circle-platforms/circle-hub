// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a compile launched again after the commands of the product changed while a batch of it is still at work on the devices waits for that batch, and goes on with what it brought.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-on-devices.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

// Until 2026-12-23 such a launch went on at once. The job ran to its end and nobody read what it brought: up to half an hour of the devices for each batch, and the
// plan that had failed there went to them a second time as it was.
test('S12 whole flow: the commands of the product change while a batch is on the devices; the next launch waits for the batch, has its failure analysed, takes the compile along, and the writer of the failed case is given what the device said', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  bed.gateway.behaviour.working = true;
  const first = await runCompileFlow(bed, { cases, interrupt: { scope: 1, tool: 'download-returns.ts', afterDeviceSubmission: true } });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', [3]], 'the client is lost while the device is at work: ' + JSON.stringify(first.result).slice(0, 1500));
  const { merge_run: run } = json(join(first.folder, 'merge-1', 'open-merge.json')) as { merge_run: string };
  assert.deepEqual((await bed.jobs(run)).map((job) => job.ended), [null]);
  await bed.newerKnowledge();

  // The device comes to its end while the second launch waits for it. The case at the second place fails there and passes from then on.
  const commands: string[] = [], [passed, failed] = ids as [string, string, string];
  const fail = new Map<string, 'good' | 'bad'>([[failed, 'bad']]);
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, onCommand: (command) => {
    if (commands.length === 0) { bed.gateway.behaviour.verdict = fail; bed.gateway.behaviour.log.set(failed, 'synthetic interval was not applied on pool-a ' + failed); }
    if (command === 'download-returns.ts' && !commands.includes(command)) setTimeout(() => { bed.gateway.behaviour.working = false; }, 3_000);
    if (command === 'open-merge.ts') fail.clear();
    commands.push(command);
  } });
  assert.deepEqual([second.result.status, second.result.totals], ['done', all(3)], JSON.stringify(second.result).slice(0, 1500));
  assert.deepEqual(commands.slice(0, 8), ['pipeline.ts position', 'pipeline.ts inputs', 'download-returns.ts', 'pipeline.ts position', 'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault', 'pipeline.ts renew']);
  const agents = second.agents.map((label) => label.split(' ').slice(0, 2).join(' '));
  assert.deepEqual([agents[0], agents.filter((label) => label.startsWith('编写 ')), agents.filter((label) => label.startsWith('重组 '))], ['失败分析 01', ['编写 01'], []], 'the two that passed keep their plans: ' + agents.join(', '));
  const state = json(join(first.folder, 'pipeline.json')) as { renewed: number; cases: Array<{ autoid: string; k: string; prior?: Array<{ returns: string; notes?: string }> }> };
  assert.equal(state.renewed, 1);
  assert.deepEqual(state.cases.map((one) => one.prior?.map((round) => [round.returns, round.notes])), [undefined, [['returns-1', 'notes']], undefined]);
  assert.ok(readFileSync(join(first.folder, 'tasks', 'write', '01-r2-1.md'), 'utf8').includes('synthetic interval was not applied on pool-a ' + failed), 'the task of the next writer holds what the device said');
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, 'nothing is set aside');
  assert.deepEqual([(await bed.jobs(run)).map((job) => job.ended), json(join(first.folder, 'returns-1', 'index.json')).jobs[0].rows.map((row: { item: string; verdict: string }) => [row.item, row.verdict])], [['done'], [[passed, 'pass'], [failed, 'fail'], [ids[2], 'pass']]]);
  assert.deepEqual(second.submissions, [1, 3], 'the case that failed runs again, and then all three under what the product is now, in the workbook that is delivered');
});
