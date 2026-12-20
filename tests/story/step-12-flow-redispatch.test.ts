// The main starts a new job with the arguments in the returned result, as decided on
// 2026-12-20. The workflow and the tools run against the story's real scratch Hub.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowOptions, type FlowRun } from './support/flow.ts';

const skip = COMPILE_SKIP;
type Ended = { label: string; case: string; scope: number; stage: string; attempt: number; dispatches: number; kind: string; model: string; elapsed_s: number; limit_s: number | null };
const endings = (run: FlowRun): Ended[] => run.result.ended as Ended[];
const book = (run: FlowRun) => json(join(run.folder, 'agent-ends.json'));
const state = (run: FlowRun) => json(join(run.folder, 'pipeline.json'));
const label = (shown: string) => shown.split(' ').slice(0, 2).join(' ');

function callHook(run: FlowRun, event: Record<string, unknown>): any {
  const output = execFileSync(process.execPath, [join(bed.scratch, 'case-compile', 'tools', 'agent-hook.ts')], {
    cwd: run.folder, input: JSON.stringify({ cwd: run.folder, ...event }), encoding: 'utf8',
  }).trim();
  return output === '' ? null : JSON.parse(output);
}
const stopHook = (run: FlowRun) => callHook(run, { hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [] });
const preStart = (run: FlowRun, args = run.args) => callHook(run, { hook_event_name: 'PreToolUse', tool_name: 'workflow', tool_input: { name: 'case-compile:compile-flow', args } });

function nextArgs(run: FlowRun): Record<string, unknown> {
  assert.equal(run.result.status, 'redispatch', JSON.stringify(run.result).slice(0, 1200));
  const next = run.result.next as { start: string; args: Record<string, unknown> };
  assert.equal(next.start, 'case-compile:compile-flow');
  assert.deepEqual(next.args, { ...run.args, redispatch: book(run).returns });
  return next.args;
}

async function restart(run: FlowRun, options: FlowOptions): Promise<FlowRun> {
  const args = nextArgs(run);
  assert.equal(stopHook(run)?.decision, 'block');
  assert.equal(stopHook(run), null, '同一次返回只阻止退出一次');
  assert.equal(preStart(run, args), null);
  return runCompileFlow(bed, { ...options, folder: run.folder, resumeArgs: args });
}

test('S12 主代理重派未交回结果、被拒和超时的子代理，其他结果保留，返回令牌一次有效', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(8), cases = standardCases(ids);
  // The initially opened scope is frozen at eight cases. A user resumes it with three
  // places, so the story also reaches the queue refill path without creating another scope.
  const opened = await runCompileFlow(bed, { cases, width: 8, interrupt: { scope: 1, tool: 'download-run.ts' } });
  assert.deepEqual([opened.result.status, opened.agents], ['stopped', []]);
  const first = await runCompileFlow(bed, {
    cases, folder: opened.folder, booking: opened.booking, width: 3, agentTimeoutSeconds: 30, retryModels: ['synthetic-retry-model'],
    ends: [
      { batch: 1, at: 1, stage: 'recompose', kind: 'rejected', afterHandback: '重组 00' },
      { batch: 1, at: 2, stage: 'write', kind: 'none' },
      { batch: 1, at: 3, stage: 'write', kind: 'duration' },
    ],
  });
  const args = nextArgs(first), ended = endings(first), pending = state(first);
  assert.deepEqual(ended.map(one => [one.case, one.scope, one.stage, one.kind]).sort(), [
    ['01', 1, 'recompose', 'rejected'], ['02', 1, 'write', 'none'], ['03', 1, 'write', 'duration'],
  ]);
  for (const row of ended) {
    const c = pending.cases.find((one: { k: string }) => one.k === row.case);
    assert.equal(row.attempt, c.attempts[row.stage]);
    assert.equal(row.dispatches, 2);
    assert.equal(row.model, 'circle-session');
    assert.equal(first.agents.map(label).filter(one => one === row.label).length, 1);
  }
  const duration = ended.find(one => one.kind === 'duration')!;
  assert.equal(duration.limit_s, 30);
  assert.ok(duration.elapsed_s >= 30);
  assert.deepEqual(pending.cases.filter((one: { stage: string }) => one.stage === 'ready').map((one: { autoid: string }) => one.autoid), ids.filter((_id, i) => ![1, 2, 3].includes(i)));
  assert.deepEqual(first.submissions, []);

  const second = await restart(first, { cases, width: 3 });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(8), [8]]);
  assert.ok(second.agents.every(shown => ids.slice(1, 4).some(id => shown.endsWith(id))));
  for (const row of ended) assert.equal(second.agentCalls.find(one => label(one.label) === row.label)?.model, 'synthetic-retry-model');
  assert.equal(stopHook(second), null);
  const repeated = await runCompileFlow(bed, { cases, width: 3, folder: first.folder, resumeArgs: args });
  assert.deepEqual([repeated.result.status, repeated.agents, repeated.submissions], ['stopped', [], []]);
});

test('S12 连续六次没有子代理交回结果后程序停下，Hook 拒绝自动重启，用户再发消息后可恢复', { skip, timeout: 2_400_000 }, async () => {
  const ids = autoids(6), cases = standardCases(ids);
  const failures: FlowOptions['ends'] = Array.from({ length: 3 }, (_, at) => ({ batch: 1, at, stage: 'recompose', kind: 'none' }));
  let run = await runCompileFlow(bed, { cases, width: 3, ends: failures });
  const original = run.args;
  for (let wave = 1; wave < 6; wave++) {
    assert.equal(book(run).waves, wave);
    assert.deepEqual([run.agents.length, run.submissions], [3, []]);
    assert.equal(endings(run).length, 3);
    run = await restart(run, { cases, width: 3, ends: failures });
  }
  assert.equal(run.result.status, 'stopped');
  assert.deepEqual([book(run).waves, book(run).stop.kind, run.agents.length, run.submissions], [6, 'no_progress', 3, []]);
  assert.ok(state(run).cases.every((one: { stage: string }) => one.stage !== 'stopped' && one.stage !== 'excluded'));
  assert.equal(stopHook(run), null);
  assert.equal(preStart(run, original)?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(preStart(run, { ...original, stop: true }), null);
  assert.equal(callHook(run, { hook_event_name: 'UserPromptSubmit' }), null);
  assert.equal(preStart(run, original), null);
  const restored = await runCompileFlow(bed, { cases, width: 3, folder: run.folder, resumeArgs: original });
  assert.deepEqual([restored.result.status, restored.result.totals, book(restored).waves], ['done', all(6), 0]);
});

// The original step-12-flow-analysis-retry story covered analyses from two batches.
// Keep its cross-batch execution evidence when testing the newly decided restart by the main agent.
test('S12 两个批次的失败分析没有交回结论，已经记录的结论保留，主代理只重派缺少的结论', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2;
  const cases = standardCases(autoids(count));
  const first = await runCompileFlow(bed, { cases, width: count, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }], slip: { batch: 1, at: 3, times: 1 } });
  assert.deepEqual([first.result.status, first.submissions], ['redispatch', [size, 2]]);
  assert.deepEqual(endings(first).map(one => [one.case, one.stage]), [['03', 'analysis']]);
  assert.equal(first.commands.filter(one => one.label.startsWith('记下失败分析 ') && one.code === 0).length, 1);
  assert.equal(existsSync(join(first.folder, 'rework-2')), false);
  const second = await restart(first, { cases, width: count });
  assert.deepEqual([second.result.status, second.result.totals], ['done', all(count)]);
  assert.deepEqual(second.agents.filter(shown => shown.startsWith('失败分析 ')).map(label), ['失败分析 03']);
  assert.equal(second.commands.filter(one => one.label.startsWith('记下失败分析 ') && one.code === 0).length, 1);
  assert.deepEqual(second.submissions, [size, 2]);
});

test('S12 失败分析连续两次没有交回结果后保留没有结论的事实，其余编译继续', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const ends: FlowOptions['ends'] = [{ batch: 1, at: 0, stage: 'analysis', kind: 'none' }];
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 0, rounds: 1 }, { batch: 1, at: 1, rounds: 1 }], ends });
  const second = await restart(first, { cases, ends });
  assert.equal(second.result.status, 'done', JSON.stringify(second.result).slice(0, 1200));
  assert.deepEqual(second.agents.filter(shown => shown.startsWith('失败分析 ')).map(label), ['失败分析 00']);
  const assignment = Object.values(book(second).assignments).find((one: any) => one.stage === 'analysis' && one.case === '00') as { ends: unknown[]; given_up?: boolean };
  assert.equal(assignment.given_up, true);
  assert.equal(assignment.ends.length, 2);
  assert.deepEqual(second.result.totals, all(3));
});

test('S12 第一次审计被客户端拒绝，正在运行的写手仍完成并被记录后才停下', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  // Circle rejects every call for the missing auditor type. Both sibling writers stay
  // in flight until the real agent-end command has persisted the first auditor refusal.
  const missingAgentType = 'case-fidelity:fidelity-auditor';
  const run = await runCompileFlow(bed, {
    cases, missingAgentType, hold: { agents: ['编写 01', '编写 02'], untilRecordedEnd: '审计 00' },
  });
  assert.equal(run.result.status, 'stopped');
  assert.equal(book(run).stop.kind, 'structural');
  const completed = run.agentEnds.indexOf('编写 01'), refusal = run.agentEnds.indexOf('审计 00');
  assert.ok(refusal >= 0 && completed > refusal);
  assert.ok(run.agentEnds.indexOf('编写 02') > refusal);
  assert.deepEqual(run.agents.filter(shown => shown.startsWith('审计 ')).map(label), ['审计 00']);
  const saved = book(run);
  assert.equal(saved.handbacks[missingAgentType] ?? 0, 0);
  const refused = endings(run);
  assert.deepEqual(refused.map(row => [row.label, row.kind]), [['审计 00', 'rejected']]);
  for (const id of ids.slice(1)) {
    const c = state(run).cases.find((one: { autoid: string }) => one.autoid === id);
    assert.ok(c.stage === 'auditing' || c.stage === 'ready', JSON.stringify(c).slice(0, 900));
    assert.equal(c.attempts.write, 1);
  }
  assert.deepEqual(run.submissions, []);
});

test('S12 相同模型两次脚本编写超时被登记，同轮其他用例仍可继续', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const ends: FlowOptions['ends'] = [{ batch: 1, at: 0, stage: 'write', kind: 'duration' }];
  const first = await runCompileFlow(bed, { cases, agentTimeoutSeconds: 1, ends });
  assert.equal(first.result.status, 'redispatch');
  const second = await restart(first, { cases, ends });
  const assignment = Object.values(book(second).assignments).find((one: any) => one.stage === 'write' && one.case === '00') as { ends: Array<{ kind: string; model: string; limit_s: number }>; given_up?: boolean };
  assert.equal(assignment.given_up, true);
  assert.deepEqual(assignment.ends.map(one => [one.kind, one.model, one.limit_s]), [['duration', 'circle-session', 1], ['duration', 'circle-session', 1]]);
  assert.equal(second.result.status, 'done');
  assert.deepEqual(second.result.totals, all(3));
  assert.deepEqual(second.agents.filter(shown => shown.startsWith('编写 ') && shown.endsWith(ids[0]!)).length, 2, '新一轮重试的编写任务通过');
  assert.deepEqual(second.submissions, [3]);
});

test('S12 程序请求的重启沿用已封存的输入，新的命令树不会让其丢掉已完成的工作', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, ends: [{ batch: 1, at: 0, stage: 'write', kind: 'none' }] });
  assert.equal(first.result.status, 'redispatch');
  const sealed = state(first).plan_run;
  const roots = await bed.newerKnowledge();
  assert.notEqual(roots.before, roots.after);
  assert.equal((await bed.inputsNow(sealed)).knowledge?.changed, true);
  const second = await restart(first, { cases });
  assert.deepEqual([second.result.status, second.result.totals], ['done', all(3)]);
  assert.equal(state(second).plan_run, sealed);
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false);
  assert.ok(second.agents.every(shown => shown.endsWith(ids[0]!)));
});

test('S12 主代理按令牌重启后，在读取位置时中断，Hook 不再把前一次返回当成待处理的重派', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(2), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, ends: [{ batch: 1, at: 0, stage: 'recompose', kind: 'none' }] });
  const second = await restart(first, { cases, interrupt: { scope: 1, tool: 'pipeline.ts', command: ' position ' } });
  assert.deepEqual([second.result.status, book(second).returned, second.agents, stopHook(second)], ['stopped', 'stopped', [], null]);
});
