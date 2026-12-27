// A Circle workflow agent() call is already the client's final outcome, after any
// retries the client owns. The owner's revised policy (decision 388) removes the pack's
// redispatch, hook, and timeout policies: nobody is sent for the same task twice in a
// round. These stories feed final outcomes into the real compile tools and verify that
// unrelated cases still finish and that no case is lost by a call without an answer.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, SMALL_BATCH, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf } from './support/runs.ts';

const skip = COMPILE_SKIP;
const state = (run: FlowRun) => json(join(run.folder, 'pipeline.json'));
const label = (shown: string) => shown.split(' ').slice(0, 2).join(' ');
const calls = (run: FlowRun, stage: string, id: string): string[] => run.agents.filter(one => one.startsWith(stage + ' ') && one.endsWith(id));

function excluded(run: FlowRun, ids: readonly string[]): void {
  const rows = state(run).cases.filter((one: { autoid: string }) => ids.includes(one.autoid));
  assert.equal(rows.length, ids.length);
  for (const row of rows) {
    assert.equal(row.stage, 'excluded');
    assert.ok(row.excluded, JSON.stringify(row));
  }
}
function analysisFailures(run: FlowRun, index: string): unknown[] {
  const checkpoint = json(join(run.folder, 'compile-checkpoint.json'));
  return Object.entries(checkpoint.idempotency).filter(([key]) => key.endsWith(':analysis_unavailable:' + index + ':1')).map(([, fact]) => fact);
}
function noPackRestart(run: FlowRun): void {
  assert.equal(run.result.status, 'done', JSON.stringify(run.result).slice(0, 1200));
  // A completed compile can name the run a user may explicitly start over.
  // Neither a missing answer nor that option starts another compile on its own.
  if (existsSync(join(run.folder, 'compile-scopes', 'index.json'))) {
    assert.equal(Object.hasOwn(run.result, 'next'), false);
  } else {
    const opened = json(join(run.folder, 'open-compile.json'));
    assert.ok(String(run.result.next).includes(`"anew ${opened.plan_run}"`), String(run.result.next));
  }
  assert.ok(!run.commands.some(one => one.ran === 'pipeline.ts set-aside'));
  assert.equal(existsSync(join(run.folder, 'agent-ends.json')), false);
  assert.equal(existsSync(join(bed.scratch, 'case-compile', 'tools', 'agent-hook.ts')), false);
  assert.ok(run.agentCalls.every(call => call.maxDurationMs === undefined));
}

// Until 2026-12-23 the case of a recomposer or an auditor whose call brought no answer left the compile, a finished plan with it. Only a judgement that was made ends a case: one without an answer
// waits, and is taken up when the others have ended and by the next launch.
test('S12 the case of a recomposer the client refuses is taken up when the others have ended, and is delivered; the case of an auditor that never answers waits, and the next launch has its plan audited and delivers it; a writer that left half a plan is followed by one more', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(6), cases = standardCases(ids);
  const waiting = [ids[3]!], late = [ids[1]!], passed = ids.filter(id => !waiting.includes(id) && !late.includes(id));
  const first = await runCompileFlow(bed, {
    cases, keepBooking: true,
    ends: [
      { batch: 1, at: 1, stage: 'recompose', kind: 'rejected', afterHandback: '重组 00' },
      { batch: 1, at: 2, stage: 'write', kind: 'none' },
      { batch: 1, at: 3, stage: 'audit', kind: 'none', times: 99 },
    ],
  });
  noPackRestart(first);
  assert.deepEqual(first.result.totals, { cases: 6, accepted: 5, failed: 0, unsettled: 0, unrun: 1 });
  // The late case passes in a workbook of its own. Then all that passed run once in one workbook, which is the one that is delivered (decision 403).
  assert.deepEqual(first.sent.map(one => one.ids), [passed, late, ids.filter(id => !waiting.includes(id))], 'the others do not wait for it, and run again only when all of them run together');
  assert.ok(readFileSync(resolve(first.folder, String(first.result.delivery), 'case.xlsx')).equals(first.sent.at(-1)!.payload));
  assert.deepEqual([calls(first, '重组', ids[1]!).length, calls(first, '编写', ids[1]!).length], [2, 1]);
  assert.deepEqual([calls(first, '编写', ids[2]!).length, calls(first, '审计', ids[2]!).length], [2, 1]);
  // Once while the others are at work, and once more when they have ended.
  assert.deepEqual([calls(first, '编写', ids[3]!).length, calls(first, '审计', ids[3]!).length], [1, 2]);
  excluded(first, waiting);
  // The second writer of the round is told what became of what the first one left.
  const rewritten = state(first).cases.find((one: { autoid: string }) => one.autoid === ids[2]);
  assert.match(readFileSync(join(first.folder, 'tasks', 'write', rewritten.k + '-2.md'), 'utf8'), /The checks sent back the plan that is in the plan file/);
  // Opening the finished compile again asks for the one judgement that is missing, and for nothing else. The case passes by itself, and then all six run in one workbook.
  const again = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([again.result.status, again.result.totals, again.agents.map(label), again.sent.map(one => one.ids)], ['done', all(6), ['审计 03'], [waiting, ids]]);
  assert.ok(readFileSync(resolve(first.folder, String(again.result.delivery), 'case.xlsx')).equals(again.sent.at(-1)!.payload));
  assert.deepEqual(await bed.held(), []);
});

test('S12 a scope none of whose subagents is answered stops the launch once and loses nothing; without an answer at the next launch either its cases wait, and the next scope is compiled', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(6), cases = standardCases(ids);
  const ends = [0, 1, 2].map(at => ({ scope: 1, batch: 1, at, stage: 'recompose' as const, kind: 'none' as const, times: 99 }));
  const first = await runCompileFlow(bed, { cases, width: 3, legacyScopes: true, ends });
  assert.deepEqual([first.result.status, first.result.kind], ['stopped', 'model_silent'], JSON.stringify(first.result).slice(0, 1200));
  assert.match(String(first.result.reason), /连续 3 个子代理/);
  assert.deepEqual(state(first).cases.map((one: { stage: string }) => one.stage), ['recomposing', 'recomposing', 'recomposing']);
  const run = await runCompileFlow(bed, { cases, width: 3, folder: first.folder, booking: first.booking, ends });
  noPackRestart(run);
  assert.deepEqual(run.result.totals, { cases: 6, accepted: 3, failed: 0, unsettled: 0, unrun: 3 });
  assert.deepEqual(run.sent.map(one => one.ids), [ids.slice(3)]);
  for (const id of ids.slice(0, 3)) {
    assert.deepEqual([calls(first, '重组', id).length, calls(run, '重组', id).length, calls(run, '编写', id).length], [1, 1, 0]);
  }
  excluded(run, ids.slice(0, 3));
  const index = json(join(run.folder, 'compile-scopes', 'index.json'));
  assert.equal(index.complete, true);
  assert.deepEqual([index.scopes[0].delivery, index.scopes[0].unwritten], [null, true]);
  assert.ok(index.scopes[0].reasons.every((reason: string) => reason.trim()));
  assert.ok(index.scopes[1].delivery);
  assert.deepEqual(await bed.held(), []);
});

// Each analyst is sent for once. From 3.40.0 to 3.42.0 the pack sent for one without an answer twice more, which decision 388 leaves to the client.
test('S12 the failure analyses of two batches: an analyst that brings no answer leaves its case to the device results, and nobody is sent for twice', { skip, timeout: 1_500_000 }, async () => {
  const size = SMALL_BATCH, count = size + 2, ids = autoids(count), cases = standardCases(ids);
  const run = await runCompileFlow(bed, { cases, width: count, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 1, at: 5, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }],
    slip: { batch: 1, at: 3, times: 1 }, ends: [{ batch: 1, at: 5, stage: 'analysis', kind: 'none', times: 9 }] });
  noPackRestart(run);
  assert.deepEqual(run.result.totals, all(count));
  assertRuns(run.runs, { batches: batchesOf(run.folder), delivered: ids });
  assertLastIsDelivered(run);
  const asked = run.agents.filter(shown => shown.startsWith('失败分析 ')).map(label);
  assert.deepEqual(asked.toSorted(), ['失败分析 03', '失败分析 05', '失败分析 ' + String(size).padStart(2, '0')]);
  assert.equal(run.commands.filter(one => one.ran === 'pipeline.ts note' && one.code === 0).length, 1);
  const rows = state(run).cases, row = (at: number) => rows.find((one: { autoid: string }) => one.autoid === cases[at]!.autoid);
  assert.ok(existsSync(join(run.folder, row(size).prior[0].notes, row(size).plan.index + '.json')));
  // A call that brought no answer says nothing of the case, so it is not recorded as an analysis that could not be had.
  for (const missing of [row(3), row(5)]) {
    assert.deepEqual([missing.prior[0].notes, analysisFailures(run, missing.plan.index)], [undefined, []]);
    assert.ok(existsSync(join(run.folder, missing.prior[0].returns, 'index.json')));
  }
});

// A conclusion without a remedy is refused whole and the reason kept. One that only quotes a line the device never said loses that quote
// and keeps the rest: the analysis is not asked again, so refusing all of it would lose what did hold.
test('S12 失败分析交回了不能通过检查的结论，不再询问相同分析；只有引用对不上的去掉那一处、其余留下，真实设备结果继续用于返工', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(4), cases = standardCases(ids);
  const run = await runCompileFlow(bed, {
    cases, fail: [0, 1, 2].map(at => ({ batch: 1, at, rounds: 1 })),
    businessFailures: { [ids[0]!]: 'invalid_analysis', [ids[2]!]: 'misquoted_analysis' },
  });
  noPackRestart(run);
  assert.deepEqual([run.result.totals, run.submissions], [all(4), [4, 3, 4]]);
  assert.deepEqual(run.agents.filter(shown => shown.startsWith('失败分析 ')).map(label).sort(), ['失败分析 00', '失败分析 01', '失败分析 02']);
  const noted = run.commands.filter(one => one.ran === 'pipeline.ts note');
  assert.equal(noted.length, 3);
  assert.equal(noted.filter(one => one.code !== 0).length, 1);
  const casesAfter = state(run).cases;
  const refused = casesAfter.find((row: { autoid: string }) => row.autoid === ids[0]);
  assert.equal(refused.prior[0].notes, undefined);
  const [fact, ...more] = analysisFailures(run, refused.plan.index);
  assert.deepEqual(more, []);
  assert.match(String(fact), /结论未收下/);
  const noteOf = (id: string) => { const row = casesAfter.find((one: { autoid: string }) => one.autoid === id); return json(join(run.folder, row.prior[0].notes, row.plan.index + '.json')).cases[id]; };
  assert.ok(noteOf(ids[1]!).evidence);
  const misquoted = noteOf(ids[2]!);
  assert.deepEqual([misquoted.judged, misquoted.cause, misquoted.remedy, misquoted.evidence], ['合成失败分析', '合成原因', '合成修正', undefined]);
});

test('S12 the client has no auditor: the writers at work keep their results, the launch stops with the fact and no finished plan is lost; a launch that has one audits and delivers them as they are', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const missingAgentType = 'case-fidelity:fidelity-auditor';
  const run = await runCompileFlow(bed, {
    cases, missingAgentType, hold: { agents: ['编写 01', '编写 02'], untilEnded: '审计 00' },
  });
  assert.deepEqual([run.result.status, run.result.kind], ['stopped', 'nothing_yet'], JSON.stringify(run.result).slice(0, 1200));
  assert.ok(String(run.result.detail).includes(missingAgentType), String(run.result.detail));
  const refusal = run.agentEnds.indexOf('审计 00');
  assert.ok(refusal >= 0 && run.agentEnds.indexOf('编写 01') > refusal);
  assert.ok(run.agentEnds.indexOf('编写 02') > refusal);
  const plans = () => state(run).cases.map((c: { k: string; plan: { index: string }; attempts: { write: number } }) => [c.attempts.write, existsSync(join(run.folder, 'cases', c.k, 'plan', c.plan.index + '.json'))]);
  assert.deepEqual([plans(), run.submissions], [Array(3).fill([1, true]), []]);

  const next = await runCompileFlow(bed, { cases, folder: run.folder, booking: run.booking });
  noPackRestart(next);
  assert.deepEqual([next.result.totals, next.agents.filter(shown => shown.startsWith('编写 ')), plans()], [all(3), [], Array(3).fill([1, true])]);
  assert.deepEqual(next.sent.flatMap(one => one.ids).sort(), [...ids].sort());
});
