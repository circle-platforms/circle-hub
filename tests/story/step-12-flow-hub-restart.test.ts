// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): the Hub is stopped and started again while a batch is at work on the devices, and what the devices bring counts.
//
// Until 2026-12-26 the version of the Hub in use could be replaced only when no compile had anything on the devices. A stop closed the pool that the job was read with, and that failure was written down as an interruption
// of the lease: every case of the job then stayed without a verdict. And the start came to one open job after another.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-hub-restart.test.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { readRunJobs } from '../../hub/dispatch/api.ts';
import type { ActionBody } from '../../hub/records/api.ts';
import { osIsolationAvailable } from '../../hub/rules/api.ts';
import { assembleHub } from '../../hub/server/assemble.ts';
import { removeTree } from '../../hub/server/assemble/files.ts';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('S12 whole flow: the Hub is stopped and started again while a batch is on the devices; the job is read on, and every case has its verdict', { skip: COMPILE_SKIP, timeout: 600_000 }, async (t) => {
  const ids = autoids(2);
  bed.gateway.behaviour.working = true;
  const first = await runCompileFlow(bed, { cases: standardCases(ids), interrupt: { scope: 1, tool: 'download-returns.ts', afterDeviceSubmission: true } });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', [2]], JSON.stringify(first.result).slice(0, 1500));
  const { merge_run: run } = json(join(first.folder, 'merge-1', 'open-merge.json')) as { merge_run: string };
  const { records, deps, admin } = bed.world.hub, before = await bed.jobs(run);
  assert.deepEqual(before.map((job) => job.ended), [null]);
  const phases = async () => (await records.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.job', values: [before[0]!.job] })).map(({ body }) => body.detail);
  const asked = () => bed.gateway.calls.status;

  await deps.close!();
  await new Promise((resolve) => setTimeout(resolve, 1_000));   // longer than the pause between two readings of a job
  assert.deepEqual((await phases()).filter((detail) => detail.phase === 'read_pending' || detail.lease_interrupted === true), [], 'the stop is no fact about the job');

  const extracted = await mkdtemp(join(tmpdir(), 'circle-hub-restart-'));
  t.after(() => removeTree(extracted));   // the trees of the packs are read-only
  const again = await assembleHub(deps.config, records, { requireOsIsolation: await osIsolationAvailable(), requireVaultKey: true, resourceCacheMs: 0, extractDir: extracted });
  t.after(() => again.deps.close?.());
  const calls = asked();
  const pass = again.deps.maintenance!.startMaintenance();
  t.after(() => again.deps.maintenance!.stopMaintenance({ abort: true }));
  await pass;
  assert.ok(asked() > calls, 'the first pass is over while the job is still at work, and the job is being read');
  assert.deepEqual((await readRunJobs(records, again.dispatch!, admin.principal, run)).map((job) => job.ended), [null]);

  bed.gateway.behaviour.working = false;
  const deadline = Date.now() + 60_000;
  let jobs = await readRunJobs(records, again.dispatch!, admin.principal, run);
  while (jobs[0]!.ended === null && Date.now() < deadline) { await new Promise((resolve) => setTimeout(resolve, 100)); jobs = await readRunJobs(records, again.dispatch!, admin.principal, run); }
  assert.deepEqual(jobs.map((job) => [job.job, job.ended, job.status.outcome]), [[before[0]!.job, 'done', 'effective']]);
  assert.equal((await phases()).findLast((detail) => detail.phase === 'result')!.unresolved, 0, 'every case has its verdict');
});
