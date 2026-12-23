// A Circle workflow agent() call is already the client's final outcome, after any
// retries the client owns. The owner's revised policy removes the pack's redispatch,
// hook, and timeout policies. Only a failure analysis that brought no answer is asked
// for again, twice at most. These stories feed final outcomes into the real compile
// tools and verify that unrelated cases still finish.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';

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
  assert.equal(Object.hasOwn(run.result, 'next'), false);
  assert.equal(existsSync(join(run.folder, 'agent-ends.json')), false);
  assert.equal(existsSync(join(bed.scratch, 'case-compile', 'tools', 'agent-hook.ts')), false);
  assert.ok(run.agentCalls.every(call => call.maxDurationMs === undefined));
}

// Until 2026-12-23 the case of a recomposer or an auditor whose call brought no answer left the compile, a finished plan with it. Only a judgement that was made ends a case: the task is
// given again when the others that were at work have ended, and a case that never got its answer waits.
test('S12 a recomposer the client refuses is asked again and its case goes on; the case of an auditor that never answers waits, and the next launch has its plan audited and delivers it; a writer that left half a plan is followed by one more', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(6), cases = standardCases(ids);
  const waiting = [ids[3]!], passed = ids.filter(id => !waiting.includes(id));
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
  assert.deepEqual(first.sent.map(one => one.ids), [passed]);
  assert.deepEqual([calls(first, '重组', ids[1]!).length, calls(first, '编写', ids[1]!).length], [2, 1]);
  assert.deepEqual([calls(first, '编写', ids[2]!).length, calls(first, '审计', ids[2]!).length], [2, 1]);
  // Three times while the others are at work, and three times more when they have ended.
  assert.deepEqual([calls(first, '编写', ids[3]!).length, calls(first, '审计', ids[3]!).length], [1, 6]);
  excluded(first, waiting);
  // The second writer of the round is told what became of what the first one left.
  const rewritten = state(first).cases.find((one: { autoid: string }) => one.autoid === ids[2]);
  assert.match(readFileSync(join(first.folder, 'tasks', 'write', rewritten.k + '-2.md'), 'utf8'), /The checks sent back the plan that is in the plan file/);
  // Opening the finished compile again asks for the one judgement that is missing, and for nothing else.
  const again = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([again.result.status, again.result.totals, again.agents.map(label), again.submissions], ['done', all(6), ['审计 03'], [1]]);
  assert.deepEqual(await bed.held(), []);
});

test('S12 a scope none of whose subagents is answered stops the launch once and loses nothing; without an answer at the next launch either its cases wait, and the next scope is compiled', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(6), cases = standardCases(ids);
  const ends = [0, 1, 2].map(at => ({ scope: 1, batch: 1, at, stage: 'recompose' as const, kind: 'none' as const, times: 99 }));
  const first = await runCompileFlow(bed, { cases, width: 3, legacyScopes: true, ends });
  assert.equal(first.result.status, 'stopped', JSON.stringify(first.result).slice(0, 1200));
  assert.match(String(first.result.reason), /3 个子代理都没有得到回答/);
  assert.deepEqual(state(first).cases.map((one: { stage: string }) => one.stage), ['recomposing', 'recomposing', 'recomposing']);
  const run = await runCompileFlow(bed, { cases, width: 3, folder: first.folder, booking: first.booking, ends });
  noPackRestart(run);
  assert.deepEqual(run.result.totals, { cases: 6, accepted: 3, failed: 0, unsettled: 0, unrun: 3 });
  assert.deepEqual(run.sent.map(one => one.ids), [ids.slice(3)]);
  for (const id of ids.slice(0, 3)) {
    assert.deepEqual([calls(first, '重组', id).length, calls(run, '重组', id).length, calls(run, '编写', id).length], [3, 3, 0]);
  }
  excluded(run, ids.slice(0, 3));
  const index = json(join(run.folder, 'compile-scopes', 'index.json'));
  assert.equal(index.complete, true);
  assert.deepEqual([index.scopes[0].delivery, index.scopes[0].unwritten], [null, true]);
  assert.ok(index.scopes[0].reasons.every((reason: string) => reason.trim()));
  assert.ok(index.scopes[1].delivery);
  assert.deepEqual(await bed.held(), []);
});

// Until 2026-12-23 each analyst was asked once. The model service limits its rate for all of them together, and 34 and
// 10 cases of one compile went on without an analysis of their round.
test('S12 the failure analyses of two batches: an analyst that brought no answer is asked again when the others have ended, one that never answers leaves its case to the device results, and nobody whose analysis was kept is asked twice', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2, cases = standardCases(autoids(count));
  const run = await runCompileFlow(bed, { cases, width: count, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 1, at: 5, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }],
    slip: { batch: 1, at: 3, times: 1 }, ends: [{ batch: 1, at: 5, stage: 'analysis', kind: 'none', times: 9 }] });
  noPackRestart(run);
  assert.deepEqual([run.result.totals, run.submissions], [all(count), [size, 2, 2, 1, size, 2]]);
  const [late, never, first] = ['失败分析 03', '失败分析 05', '失败分析 ' + size];
  const asked = run.agents.filter(shown => shown.startsWith('失败分析 ')).map(label);
  assert.deepEqual([asked.slice(0, 3), asked.slice(3, 5).sort(), asked.slice(5)], [[late, never, first], [late, never], [never]], 'the first time all, then those without an answer');
  assert.equal(run.commands.filter(one => one.label.startsWith('记下失败分析 ') && one.code === 0).length, 2);
  const rows = state(run).cases, row = (at: number) => rows.find((one: { autoid: string }) => one.autoid === cases[at]!.autoid);
  for (const kept of [row(3), row(size)]) assert.ok(existsSync(join(run.folder, kept.prior[0].notes, kept.plan.index + '.json')));
  // A call that brought no answer says nothing of the case, so it is not recorded as an analysis that could not be had.
  const missing = row(5);
  assert.deepEqual([missing.prior[0].notes, analysisFailures(run, missing.plan.index)], [undefined, []]);
  assert.ok(existsSync(join(run.folder, missing.prior[0].returns, 'index.json')));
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
  const noted = run.commands.filter(one => one.label.startsWith('记下失败分析 '));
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
  assert.equal(run.result.status, 'stopped', JSON.stringify(run.result).slice(0, 1200));
  assert.ok(String(run.result.reason).includes(missingAgentType), String(run.result.reason));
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
