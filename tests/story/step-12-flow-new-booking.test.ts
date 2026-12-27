// A round used to go on under the booking that it was opened with, whatever booking the next launch was given: once that one was over, every start ended at the same refusal, and the user was sent to a new work folder
// (matrix row 588). It goes on under the new booking where that holds the same devices: the runs that judge and merge its plans come after it, for the Hub sends a workbook to the devices for a run whose predecessors hold them.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPool } from '../../hub/records/db.ts';
import { BED, COMPILE_SKIP, SMALL_BATCH, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertRuns, batchesOf } from './support/runs.ts';

const booked = async (): Promise<string> => { const made = await bed.book(); assert.equal(made.answer.isError, false, made.answer.text); return made.run; };
const released = async (booking: string): Promise<void> => { const answer = await bed.release(booking); assert.equal(answer.isError, false, answer.text); };
/** Lets the time of a booking run out. The bookings of today have none, and a lease can have one. */
async function ranOut(booking: string): Promise<void> {
  const pool = createPool(bed.world.hub.hub.config.database);
  try { assert.ok((await pool.query(`UPDATE leases SET expires_at = now() - interval '1 minute' WHERE run_id = $1 AND released_at IS NULL`, [booking])).rowCount); } finally { await pool.end(); }
}
/** The runs before this one, the nearest first. */
async function before(run: string): Promise<string[]> {
  const found: string[] = [];
  for (let at: unknown = (await bed.runRecord(run)).predecessor; typeof at === 'string'; at = (await bed.runRecord(at)).predecessor) found.push(at);
  return found;
}

test('a round whose workbook could not go to the devices, because its booking was over, goes there under a new booking of the same environment, and nothing is written again', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const ids = autoids(2), cases = standardCases(ids), first = await booked();
  // The launch ends when the cases are written, and the user gives the environment back.
  const written = await runCompileFlow(bed, { cases, booking: first, keepBooking: true, interrupt: { scope: 1, tool: 'open-merge.ts' } }), { folder } = written;
  assert.equal(written.result.status, 'stopped');
  await released(first);
  const refused = await runCompileFlow(bed, { cases, booking: first, keepBooking: true, folder });
  assert.deepEqual([refused.result.kind, refused.submissions, refused.agents], ['booking_over', [], []], JSON.stringify(refused.result).slice(0, 1500));
  // The workbook was handed in once and did not reach the devices. That the booking is over is asked before it goes in again.
  assert.equal(refused.result.reason, `编译停下了：测试环境的预订已经到期或者释放。请重新预订测试环境 ${BED}，然后再启动一次编译，会从停下的地方继续。停在测试执行，共 2 条用例：用例重组做完 2 条，自动化用例写好 2 条，还没有用例通过，还有 2 条没有做完。`);
  assert.equal(refused.commands.filter(({ ran }) => ran === 'submit-plans.ts').length, 0);

  const second = await booked();
  try {
    const done = await runCompileFlow(bed, { cases, booking: second, keepBooking: true, folder });
    assert.equal(done.result.status, 'done', JSON.stringify(done.result).slice(0, 1500));
    assert.deepEqual([(done.result.totals as { accepted: number }).accepted, done.submissions, done.agents], [2, [2], []]);
    // The plan run that the plans were written against stays that of the round. The run that judged them for this workbook comes after the new booking, and the merge run after that one.
    const open = json(join(folder, 'open-compile.json')), merge = json(join(folder, 'merge-1', 'open-merge.json'));
    assert.deepEqual([open.booking, open.plan_booking, merge.plan_run], [second, first, open.plan_run]);
    assert.deepEqual(await before(merge.merge_run), [merge.batch_plan_run, second]);
    assert.ok(readdirSync(join(folder, 'booking-1')).includes('merge-1') && existsSync(join(folder, 'booking-1', 'returns-1')), 'what could not run is kept');
  } finally { await released(second); }
});

test('of a compile of two batches, the second one and the rework go on under a new booking when the time of the first is over, and all cases then run in one workbook', { skip: COMPILE_SKIP, timeout: 2_400_000 }, async () => {
  const ids = autoids(SMALL_BATCH + 2), cases = standardCases(ids), first = await booked();
  const begun = await runCompileFlow(bed, { cases, booking: first, keepBooking: true, fail: [{ batch: 1, at: 0, rounds: 1 }], interrupt: { scope: 1, tool: 'open-merge.ts', command: '--batch 2' } }), { folder } = begun, batches = batchesOf(folder);
  assert.deepEqual([begun.result.status, begun.failed], ['stopped', [batches[0]![0]]]);
  assert.ok(begun.runs.every((run) => run.ids.every((id) => batches[0]!.includes(id))), 'the second batch has not run');
  const passed = begun.runs.flatMap((run) => run.ids.filter((id) => !run.failed.includes(id))), planRuns = (): string[] => { const state = json(join(folder, 'pipeline.json')) as { plan_run: string; plan_history?: Array<{ run: string }> }; return [...(state.plan_history ?? []).map((one) => one.run), state.plan_run]; }, opened = planRuns();
  await ranOut(first);
  const second = await booked();
  try {
    const done = await runCompileFlow(bed, { cases, booking: second, keepBooking: true, folder });
    assert.equal(done.result.status, 'done', JSON.stringify(done.result).slice(0, 1500));
    assert.equal((done.result.totals as { accepted: number }).accepted, ids.length);
    assertRuns(done.runs, { batches, delivered: ids, passed });
    assert.deepEqual(done.agents.filter((label) => !label.endsWith(batches[0]![0]!)), [], 'only the case that had failed is written again');
    const since = planRuns().filter((run) => !opened.includes(run)), lineage = await Promise.all(since.map(before));
    assert.ok(since.length >= 2 && lineage.every((runs) => runs.includes(second) && !runs.includes(first)), JSON.stringify([first, second, since, lineage]));
  } finally { await released(second); }
});
