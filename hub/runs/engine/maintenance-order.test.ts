// A maintenance pass over every run takes minutes and shares the process with the calls that somebody waits for. On 2026-12-26 one ran side by side with the dispatch of a workbook of 138 cases, which was not sent in time.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { RunJob } from '../../dispatch/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { createRunsService } from './api.ts';
import { openHarness, type Harness } from './testing/harness.ts';
import { maintainRuns } from './maintenance.ts';
import { newMaintenanceMemory } from './maintenance-memory.ts';
import { putAction } from './store.ts';
import { engineOn, storeQuietRun } from './testing/maintenance.ts';

let postgres: TemporaryPostgres, h: Harness;
before(async () => { postgres = await startPostgres(); h = await openHarness(postgres); for (let n = 0; n < 3; n++) await storeQuietRun(h); });
after(async () => { await h?.close(); await postgres?.stop(); });

const settled = async (work: Promise<unknown>, ms: number): Promise<boolean> => await Promise.race([work.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), ms); })]);
/** The engine with a dispatch that is at its checks for as long as `checking` says. */
const engine = (checking: () => boolean) => createRunsService({ records: h.kit, workflows: h.workflows, packs: h.packs, knowledge: h.knowledge, external: h.external,
  dispatch: { jobs: async () => [], reconcile: async () => { throw new Error('no job to read'); }, preparing: checking } });

test('a pass waits while a dispatch is at its checks, and goes on when the workbook has gone out', async () => {
  let checking = true;
  const service = engine(() => checking), pass = service.maintain();
  assert.equal(await settled(pass, 400), false);
  checking = false;
  assert.equal(await settled(pass, 10_000), true);
  assert.equal(await settled(service.maintain(), 10_000), true, 'with nothing to wait for it does not wait');
});

test('a pass waits while a hand-in is being answered', async () => {
  const service = engine(() => false);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; }), original = h.kit.store.find;
  let first = true;
  h.kit.store.find = (async (...args: Parameters<typeof original>) => { if (first) { first = false; await held; } return original.apply(h.kit.store, args); }) as typeof original;
  try {
    const handIn = service.submitResult(h.alice, { run: 'run_00000000000000000000000000', items: [] }, { sessionId: 'synthetic', traceId: 'f'.repeat(32) } as never).catch(() => null), pass = service.maintain();
    assert.equal(await settled(pass, 400), false);
    answer();
    await handIn;
    assert.equal(await settled(pass, 10_000), true);
  } finally { h.kit.store.find = original; }
});

test('a pass that waits ends at once when the Hub stops', async () => {
  const service = engine(() => true), pass = service.maintain();
  assert.equal(await settled(pass, 200), false);
  await service.stopMaintenance({ abort: true });
  assert.equal(await settled(pass, 0), true);
});

test('a job whose reader gives it up between two rounds is taken over by the next one, though no record names its run any more', async () => {
  // A gateway was away for a minute and a half longer than the Hub reads. The installation it had finished was read by nobody for as long as a launch waits.
  const { run } = (await storeQuietRun(h)).body, at = '2026-12-28T08:00:00.000Z', ctx = engineOn(h, () => new Date(at)), memory = newMaintenanceMemory(), read: number[] = [];
  let events = 5, away = false;
  const status = () => ({ job: 'synthetic-job', outcome: 'issued', frozen: false, events }), job = () => ({ job: 'synthetic-job', verification_run: run, plan_run: run, verification_item: 'component', items: [], sha256: 'a'.repeat(64), status: status(), ended: null, boundary_refused: false }) as unknown as RunJob;
  ctx.deps.dispatch = { jobs: async (_by, id) => (id === run ? [job()] : []), reconcile: async () => { if (away) throw new Error('no answer'); read.push(events); return job().status; }, runs: async () => new Map() };
  const round = () => maintainRuns(ctx, undefined, memory);
  for (let i = 0; i < 4; i++) await round();
  assert.deepEqual(read, [5], 'taken over once for the length at which the journal stands');
  // The reader writes its last lines, and one of them names the run. Then it is gone.
  events = 9;
  await putAction(h.kit.store, { action: 'read', run, inputs: [], startedAt: at, endedAt: at, acceptance: null, codes: [], detail: {} });
  await round();
  assert.deepEqual(read, [5], 'left to whoever writes the journal');
  await round();
  assert.deepEqual(read, [5, 9]);

  // Where the gateway is still away in that round nobody has taken the job over.
  events = 12; away = true;
  await putAction(h.kit.store, { action: 'read', run, inputs: [], startedAt: at, endedAt: at, acceptance: null, codes: [], detail: { again: true } });
  for (let i = 0; i < 4; i++) await round();
  assert.deepEqual(read, [5, 9]);
  away = false;
  for (let i = 0; i < 3; i++) await round();
  assert.deepEqual(read, [5, 9, 12]);
});
