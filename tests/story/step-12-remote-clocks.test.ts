import '../../hub/testing/own-folder.ts';
// Synthetic returns on disk, read through the workflow functions used for planning and failure analysis.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endedAtLimit, planWhole } from '../../packs/workflow/case-compile/functions/whole-run.ts';
import { failuresOf, stepsOf, numbered } from '../../packs/workflow/case-compile/functions/last-round.ts';
import { parsePriorPlanSnapshot } from '../../packs/workflow/case-compile/functions/rework-history.ts';

test('S12 a jump host, test host and device with clocks hours apart and moving backwards do not change the run or the failed step', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'clock-story-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const steps = stepsOf(parsePriorPlanSnapshot({
    steps: ['setup', 'request', 'inspect'].map((line, i) => ({ object: i === 1 ? 'host1' : 'dut0', method: 'exec', args: [line], keywords: {}, description: line })),
    expects: [{ after: 3, text: 'ready' }],
  }, new Set(['a'])));
  const run = async (clock: string[]) => {
    const log = ['####### step2: setup', 'dut0 - sends command in config: setup', '####### step3: request', 'host1 executes command: request',
      '####### step4: inspect', 'dut0 - sends command in enable: inspect', '#### Fail Num 1: fail to find ready in: ', 'waiting']
      .map((line, i) => '2026-12-24 ' + clock[i] + ' ' + line).join('\n');
    await writeFile(join(dir, 'log.txt'), log);
    const index = { schema: 'device-returns@1', ran: { from: '2026-12-24T10:00:00Z', to: '2026-12-24T10:00:59Z' },
      jobs: [{ outcome: 'effective', rows: [{ item: 'a', verdict: 'fail', log: 'log.txt' }, { item: 'b', verdict: 'none' }] }] };
    await writeFile(join(dir, 'index.json'), JSON.stringify(index));
    const sequence = numbered(log, steps);
    const failed = failuresOf(log, steps, sequence).map(one => one.step?.at);
    const timedOut = await endedAtLimit(dir, 2400);
    index.jobs[0]!.rows = [{ item: 'a', verdict: 'pass', log: 'log.txt' }];
    await writeFile(join(dir, 'index.json'), JSON.stringify(index));
    const plan = await planWhole([{ autoid: 'a', batch: 1, returns: dir }], {});
    return { timedOut, failed, seconds: plan.workbooks[0]!.seconds,
      elapsed: [...sequence.values()].map(row => row.began), estimated: plan.workbooks[0]!.estimated };

  };
  const aligned = await run(['10:00:00', '10:00:01', '10:00:03', '10:00:05', '10:00:10', '10:00:15', '10:00:42', '10:00:59']);
  const shifted = await run(['15:30:00', '18:00:01', '15:30:03', '04:00:05', '09:20:10', '02:00:15', '09:20:42', '01:00:59']);
  assert.deepEqual(aligned, { timedOut: false, failed: [3], seconds: 71, elapsed: [0, 3, 10], estimated: undefined });
  assert.deepEqual(shifted, { ...aligned, elapsed: [undefined, undefined, undefined], estimated: true });
});
