// A rework opened a plan run on the booked environment. During that rework, a case could not be written again.
// Reopening for the remaining cases left the prior unsubmitted plan active, blocking pack publication even after delivery (M16, 2026-12-20).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { activeDispatchRuns } from '../../hub/dispatch/api.ts';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('a rework replaced by a smaller plan ends through its successor and the booking still permits publication', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const ids = autoids(2), cases = standardCases(ids);
  const booked = await bed.book(), before = await bed.held();
  assert.equal(booked.answer.isError, false);
  try {
    // The first execution fails one case. The scripted writer cannot produce another plan for it in the rework.
    const flow = await runCompileFlow(bed, {
      cases, booking: booked.run, keepBooking: true,
      fail: [{ batch: 1, at: 0, rounds: 1 }],
      skip: { cases: [ids[0]!], reason: '合成案例返工缺少可执行步骤', afterDeviceFailure: true },
    });
    assert.equal(flow.result.status, 'done', JSON.stringify(flow.result).slice(0, 1000));
    const totals = flow.result.totals as { cases: number; accepted: number };
    assert.equal(totals.cases, 2);
    assert.equal(totals.accepted, 1);
    assert.deepEqual(flow.submissions.slice(0, 2), [2, 1]);
    assert.deepEqual(ids.map(id => flow.agents.filter(label => label.startsWith('编写 ') && label.endsWith(id)).length), [2, 1]);
    const replaced = json(join(flow.folder, 'rework-2', 'open-compile.json')).plan_run as string;
    const successor = json(join(flow.folder, 'deliver-1', 'open-compile.json')).plan_run as string;
    const old = await bed.runRecord(replaced);
    const next = await bed.runRecord(successor);
    assert.equal(old.run, replaced);
    assert.equal(next.root, old.root);
    const inherited = (next.lease_context as Array<{ run?: string; mine?: boolean }>).filter(row => row.mine && row.run === booked.run);
    assert.ok(inherited.length > 0, 'the replacement still holds the inherited test-environment booking');
    assert.equal(await bed.world.hub.hub.runs.getResult(bed.member.principal, replaced), null);
    assert.deepEqual(await bed.held(), before);
    try {
      assert.equal(next.predecessor, replaced);
      await bed.newerPack();
    } catch (error) {
      console.error('Synthetic active dispatch', JSON.stringify([...await activeDispatchRuns(bed.world.hub.records.store)]));
      const rows = await bed.world.hub.records.store.find<{ run: string; predecessor?: string; pack: string; started_at: string }>({ kind: 'run', key: 'runs.pack', value: 'case-compile', limit: 100 });
      const history = json(join(flow.folder, 'pipeline.json')) as { plan_run: string; plan_history?: Array<{ run: string; dir: string }> };
      console.error('Synthetic compile run history', JSON.stringify({ ...history, booking: booked.run, rootPlan: json(join(flow.folder, 'open-compile.json')).plan_run, replaced, successor, actual: next.predecessor, successorKey: next.client_key }));
      for (const row of rows.items) {
        const result = await bed.world.hub.hub.runs.getResult(bed.member.principal, row.body.run);
        console.error('Synthetic compile run', JSON.stringify({ run: row.body.run, predecessor: row.body.predecessor, pack: row.body.pack, started_at: row.body.started_at, accepted: result?.result.acceptance === 'accepted' }));
      }
      throw error;
    }
    assert.deepEqual(await bed.held(), before);
  } finally {
    await bed.release(booked.run);
  }
});

test('the opener refuses an unrelated plan and repeats the same genuine successor', { skip: COMPILE_SKIP, timeout: 300_000 }, async () => {
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false);
  try {
    const first = await bed.openByTool({ booking: booked.run, cases: standardCases(autoids(2)) });
    const other = await bed.openByTool({ booking: booked.run, cases: standardCases(autoids(1)) });
    assert.ok(first.code === 0 && first.record && other.code === 0 && other.record);
    const old = String(first.record.plan_run);
    const replacement = (record: Record<string, unknown>, out: string) => [
      '--hub', '%HUB_URL%', '--subject', String(record.subject), '--product', String(record.product), '--build', String(record.build),
      '--booking', booked.run, '--judge', 'model',
      '--recompose-run', String(record.recompose_run), '--recompose-record', String(record.recompose_record),
      '--previous-plan', old, '--out', out,
    ];
    const wrong = await bed.inFolder(first.folder, 'open-compile.ts', replacement(other.record, 'wrong.json'), bed.member);
    assert.equal(wrong.code, 65, wrong.stdout + wrong.stderr);

    const a = await bed.inFolder(first.folder, 'open-compile.ts', replacement(first.record, 'successor.json'), bed.member);
    assert.equal(a.code, 0, a.stdout + a.stderr);
    const b = await bed.inFolder(first.folder, 'open-compile.ts', replacement(first.record, 'retry.json'), bed.member);
    assert.equal(b.code, 0, b.stdout + b.stderr);
    const successor = String(json(join(first.folder, 'successor.json')).plan_run);
    assert.equal(json(join(first.folder, 'retry.json')).plan_run, successor);
    const run = await bed.runRecord(successor);
    assert.equal(run.predecessor, old);
    assert.equal(await bed.world.hub.hub.runs.getResult(bed.member.principal, old), null);
    assert.equal((await bed.runRecord(String(other.record.plan_run))).predecessor, booked.run);
  } finally {
    await bed.release(booked.run);
  }
});
