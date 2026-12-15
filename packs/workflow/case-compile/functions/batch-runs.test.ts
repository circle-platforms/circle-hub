import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { batchOfCase, batchRunsPath, inBatches, readBatchRuns, readOpeningBatchRuns, writeBatchRuns, type OpeningBatchRuns } from './batch-runs.ts';
import { mergeLate } from './refresh-late.ts';
import type { RunLate } from './late.ts';

const run = (name: string) => 'run_01' + name.padEnd(20, '0');

test('a batch keeps its runs beside the open-compile file; a batch with one run open is not ready', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'batch-runs-'));
  try {
    const open = join(dir, 'open-compile.json');
    await writeFile(open, JSON.stringify({ recompose_run: run('recompose') }));
    assert.equal(batchRunsPath(open), join(dir, 'open-compile.batches.json'));
    assert.equal(readBatchRuns(open).size, 0, 'no file: no batch has runs of its own');
    const whole = { plan_run: run('plan'), recompose_run: run('recompose2'), recompose_record: 'rec:' + 'a'.repeat(64), late_run: run('late2') };
    await writeBatchRuns(open, new Map<number, OpeningBatchRuns>([[3, { plan_run: run('plan'), recompose_run: run('recompose3'), recompose_record: 'rec:' + 'b'.repeat(64) }], [2, whole]]));
    assert.deepEqual([...readBatchRuns(open)], [[2, whole]]);
    assert.deepEqual([...readOpeningBatchRuns(open).keys()], [2, 3]);
    // another compile opened at the same place: what the earlier one left names none of its runs
    await writeFile(open, JSON.stringify({ recompose_run: run('another') }));
    assert.equal(readOpeningBatchRuns(open).size, 0);
    await writeBatchRuns(open, new Map<number, OpeningBatchRuns>([[2, { ...whole, recompose_run: run('recompose9') }]]));
    assert.deepEqual([...readBatchRuns(open)].map(([batch, runs]) => [batch, runs.recompose_run]), [[2, run('recompose9')]]);
    await writeFile(batchRunsPath(open), JSON.stringify({ schema: 'compile-batch-runs@1', compile: run('another'), batches: { 1: {} } }));
    assert.throws(() => readBatchRuns(open), /登记不完整/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the batch of a case is the one the open-compile file lists it in; a compile of one batch has none', () => {
  const open = { batches: [{ batch: 1, total: 3, cases: ['a-1', 'a-2'] }, { batch: 3, total: 3, cases: ['a-5'] }] };
  assert.deepEqual(['a-1', 'a-5', 'a-9'].map((autoid) => batchOfCase(open, autoid)), [1, 3, null]);
  assert.equal(batchOfCase({ batches: [{ batch: 1, total: 1, cases: ['a-1'] }] }, 'a-1'), null);
  // A later plan run of the compile lists the batches that still hold a case: one batch left is still a batch of several.
  const left = { batches: [{ batch: 3, total: 3, cases: ['a-5'] }] }, first = { batches: [{ batch: 1, total: 3, cases: ['a-1'] }] };
  assert.deepEqual([batchOfCase(left, 'a-5'), batchOfCase(first, 'a-1')], [3, 1]);
  assert.deepEqual([open, left, first, { batches: [{ batch: 1, total: 1, cases: ['a-1'] }] }, { batches: [{ batch: 1, cases: ['a-1'] }] }, {}].map(inBatches), [true, true, true, false, false, false]);
});

test("the late file of the compile's plan run takes in a batch's own export and keeps it when the compile's run is read again", () => {
  const P = run('plan'), R0 = run('recompose'), R2 = run('recompose2'), B2 = run('late2');
  const proof = (from: string, sha: string) => ({ recomposition: { record: { schema: 'recompose-record@2' }, record_sha256: sha, receipt: 'rec:' + 'c'.repeat(64), run: from, late: true } });
  const waiting = { recomposition_problem: '合成说明：重组运行里还没有这一条', recomposition_waiting: { state: 'uncovered' } };
  const own = (items: RunLate['items'], at: string): RunLate => ({ schema: 'run-late@1', run: P, resolved_at: at, late: { inputs: [{ slot: 'recomposition_result', run: R0, reference: 'rec:' + 'd'.repeat(64) }], refresh: 'e'.repeat(64) }, items });
  const first = own([{ id: 'one', late: proof(R0, 'f'.repeat(64)) }, { id: 'two', late: waiting }], '2026-01-01T00:00:00.000Z');
  assert.equal(mergeLate(null, P, first), first, "the run's own first export is the file");
  // a compile of one batch reads its own run alone: the file is the export, as it was before there were runs for a batch
  const next = own([{ id: 'one', late: proof(R0, 'f'.repeat(64)) }], '2026-01-01T00:00:30.000Z');
  assert.equal(mergeLate(first, P, next), next, 'what the export no longer lists is gone');
  const batch: RunLate = { schema: 'run-late@1', run: B2, resolved_at: '2026-01-01T00:01:00.000Z', late: { inputs: [{ slot: 'recomposition_result', run: R2, reference: 'rec:' + '1'.repeat(64) }], refresh: '2'.repeat(64) }, items: [{ id: 'two', late: proof(R2, '3'.repeat(64)) }] };
  const merged = mergeLate(first, P, batch);
  assert.deepEqual([merged.run, merged.late.refresh, merged.late.inputs.map((row) => row.run)], [P, first.late.refresh, [R0, R2]], "it stays the compile's plan run's file");
  assert.deepEqual(merged.items.map((row) => [row.id, (row.late.recomposition as { run?: string } | undefined)?.run]), [['one', R0], ['two', R2]]);
  // the compile's plan run still sees the second case as not handed in, and loses the first one: only its own is replaced
  const again = mergeLate(merged, P, own([{ id: 'one', late: waiting }, { id: 'two', late: waiting }], '2026-01-01T00:02:00.000Z'));
  assert.deepEqual(again.items.map((row) => [row.id, (row.late.recomposition as { run?: string } | undefined)?.run]), [['one', undefined], ['two', R2]]);
  assert.deepEqual(again.late.inputs.map((row) => row.run), [R2, R0]);
});
