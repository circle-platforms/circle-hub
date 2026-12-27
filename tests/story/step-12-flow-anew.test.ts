// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a user begins a compile anew in the folder of the one before.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-anew.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, SPEC_PAGE, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

// The gateway gives nobody else the devices while a workbook runs: a new compile could not be opened for as long as that took, 86 minutes at the longest.
test('S12 whole flow: the user begins anew while a workbook of the compile before is on the devices; the new one is opened and written meanwhile, and its workbook goes out once the devices are free', { skip, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(2));
  bed.gateway.behaviour.working = true;
  const first = await runCompileFlow(bed, { cases, interrupt: { scope: 1, tool: 'download-returns.ts', afterDeviceSubmission: true } });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', [2]], JSON.stringify(first.result).slice(0, 1500));
  const { merge_run: run } = json(join(first.folder, 'merge-1', 'open-merge.json')) as { merge_run: string }, sent = bed.gateway.submissions.length;
  let written = false;
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, previous: 'anew', onCommand: (command) => {
    if (command === 'pipeline.ts collect') written = bed.gateway.behaviour.working && bed.gateway.submissions.length === sent;
    if (command === 'pipeline.ts previous-jobs') setTimeout(() => { bed.gateway.behaviour.working = false; }, 3_000);
  } });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions, written], ['done', all(2), [2], true], JSON.stringify(second.result).slice(0, 1500));
  assert.deepEqual([second.commands.filter((one) => one.ran === 'submit-plans.ts').length, (await bed.jobs(run)).map((job) => job.ended), existsSync(join(first.folder, 'previous-compile-1', 'merge-1'))], [0, ['done'], true], 'nothing is handed in twice, and the job before came to its end');
});

test('S12 whole flow: a compile that was stopped without a specification begins anew with the one that the user names now, and once more after its delivery; nothing that was open before keeps a new version from being published', { skip, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(2));
  const first = await runCompileFlow(bed, { cases, keepBooking: true, interrupt: { scope: 1, tool: 'pipeline.ts', command: 'init' } });
  assert.equal(first.result.status, 'stopped', JSON.stringify(first.result).slice(0, 1500));
  const relaunch = { cases, folder: first.folder, booking: first.booking, keepBooking: true, names: SPEC_PAGE.file }, opened = () => json(join(first.folder, 'open-compile.json')) as { plan_run: string; spec?: string[] }, before = opened().plan_run;
  const second = await runCompileFlow(bed, relaunch), plan = opened().plan_run;
  assert.deepEqual([second.result.status, second.result.totals, opened().spec, plan === before, json(join(first.folder, 'previous-compile-1', 'open-compile.json')).plan_run], ['done', all(2), [SPEC_PAGE.file], false, before], JSON.stringify(second.result).slice(0, 1500));
  const third = await runCompileFlow(bed, { ...relaunch, previous: 'anew' });
  assert.deepEqual([third.result.status, third.submissions, existsSync(join(first.folder, 'previous-compile-2')), [1, 2].map((n) => existsSync(join(first.folder, 'delivery-' + n)))], ['done', [2], true, [true, true]], JSON.stringify(third.result).slice(0, 1500));
  // The booking is held, and none of the runs of the three is under way: the Hub takes the next version of the pack.
  await bed.newerPack();
});
