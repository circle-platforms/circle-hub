import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshEnds } from '../functions/agent-ends.ts';

const script = fileURLToPath(new URL('./agent-hook.ts', import.meta.url));
test('the shipped hook consumes Circle event JSON and keeps its turn counter across invocations', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'compile-agent-hook-'));
  try {
    const call = (event: string, fields = {}) => {
      const result = spawnSync(process.execPath, [script], { input: JSON.stringify({ cwd, hook_event_name: event, ...fields }), encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim() ? JSON.parse(result.stdout) : null;
    };
    assert.equal(call('Stop'), null);
    const state = freshEnds(); state.returned = 'redispatch'; state.returns = 1;
    const write = () => writeFileSync(join(cwd, 'agent-ends.json'), JSON.stringify(state));
    write();
    assert.equal(call('Stop', { background_tasks: [{ type: 'workflow', name: 'case-compile:compile-flow', status: 'running' }] }), null);
    assert.equal(call('Stop', { stop_hook_active: true }), null);
    assert.equal(call('Stop').decision, 'block');
    assert.equal(call('Stop'), null);
    state.returned = 'stopped'; state.stop = { kind: 'no_progress', user_seq: 0 }; write();
    const workflow = (args: unknown = {}) => ({ tool_name: 'workflow', tool_input: { name: 'case-compile:compile-flow', args } });
    assert.equal(call('PreToolUse', workflow()).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(call('PreToolUse', workflow({ stop: true })), null);
    assert.equal(call('PreToolUse', workflow('{"stop":true}')), null);
    assert.equal(call('UserPromptSubmit'), null);
    assert.equal(call('PreToolUse', workflow()), null);
    assert.equal(JSON.parse(readFileSync(join(cwd, 'agent-hook.json'), 'utf8')).user_seq, 1);
    writeFileSync(join(cwd, 'agent-ends.json'), '{broken');
    assert.equal(call('Stop'), null);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('the skill arms the three Circle hook events using its installed script', () => {
  const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8');
  const yaml = skill.split('---')[1]!;
  const hooks = JSON.parse(yaml.split('\n').find(line => line.startsWith('hooks: '))!.slice(7));
  assert.deepEqual(Object.keys(hooks).sort(), ['PreToolUse', 'Stop', 'UserPromptSubmit']);
  assert.equal(hooks.PreToolUse[0].matcher, 'workflow');
  for (const event of Object.keys(hooks)) {
    assert.equal(hooks[event][0].hooks[0].command, 'node');
    assert.deepEqual(hooks[event][0].hooks[0].args, ['${CIRCLE_SKILL_DIR}/tools/agent-hook.ts']);
  }
});

test('a pending automatic return requires its token until the user sends a new message, even when its claim was interrupted', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'compile-agent-restart-'));
  try {
    const state = freshEnds(); state.returned = 'redispatch'; state.returns = 5; state.waves = 5; state.return_user_seq = 7;
    writeFileSync(join(cwd, 'agent-hook.json'), JSON.stringify({ user_seq: 7, told_returns: 0 }));
    const file = join(cwd, 'agent-ends.json');
    writeFileSync(file, JSON.stringify(state));
    const read = () => JSON.parse(readFileSync(file, 'utf8'));
    const call = (event: string, fields = {}) => {
      const result = spawnSync(process.execPath, [script], { input: JSON.stringify({ cwd, hook_event_name: event, ...fields }), encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim() ? JSON.parse(result.stdout) : null;
    };
    const pre = (args: unknown = {}) => call('PreToolUse', { tool_name: 'workflow', tool_input: { name: 'case-compile:compile-flow', args } });
    const start = (more: string[] = []) => spawnSync(process.execPath, [fileURLToPath(new URL('./pipeline.ts', import.meta.url)),
      'agent-round', '--state', 'pipeline.json', '--event', 'start', ...more], { cwd, encoding: 'utf8' });
    assert.equal(pre()?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(pre({ redispatch: 4 })?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(pre({ redispatch: 5 }), null);
    assert.equal(pre(' {"redispatch":5} '), null);
    assert.equal(pre('{"stop":"yes"}'), null);
    for (const malformed of ['{"redispatch":4}', '{"redispatch":"5"}', '{"redispatch":5', '[{"redispatch":5}]', 'null', '5', '{}'])
      assert.equal(pre(malformed)?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(pre({ stop: true }), null);
    assert.equal(start().status, 65);
    assert.deepEqual(read(), state);

    // The token's atomic claim exists, but the process ended before publishing its start.
    mkdirSync(join(cwd, 'agent-return-claims'));
    writeFileSync(join(cwd, 'agent-return-claims', '5'), '');
    assert.equal(pre({ redispatch: 5 })?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(pre('{"redispatch":5}')?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(start(['--redispatch', '5']).status, 65);
    assert.equal(start().status, 65);
    assert.deepEqual(read(), state);

    assert.equal(call('UserPromptSubmit'), null);
    assert.equal(pre(), null);
    assert.equal(pre('{}'), null);
    for (const malformed of ['{"stop":true', '[{"stop":true}]', 'null', '5'])
      assert.equal(pre(malformed)?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(pre({ redispatch: 5 })?.hookSpecificOutput?.permissionDecision, 'deny');
    const restarted = start();
    assert.equal(restarted.status, 0, restarted.stderr);
    assert.equal(JSON.parse(restarted.stdout).continuing, false);
    assert.deepEqual([read().returned, read().waves], [null, 0]);
    assert.equal(start(['--redispatch', '5']).status, 65);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('the return token is consumed at the work-folder root and resumes the ended assignments of a later compile scope', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'compile-agent-scope-restart-'));
  try {
    const child = 'compile-scopes/2/pipeline.json';
    mkdirSync(join(cwd, 'compile-scopes/2'), { recursive: true });
    const file = join(cwd, 'agent-ends.json');
    const state = freshEnds(); state.returned = 'redispatch'; state.returns = 9;
    const assignment = { plan_run: 'run_synthetic', case: '07', scope: 2, stage: 'write', round: 1, attempt: 1, retried: null, label: '编写 07', type: 'case-compile:compile-writer', state: child, open: true, ends: [{ kind: 'none', model: 'circle-session', elapsed_s: 1, limit_s: null }] } as const;
    state.assignments.test = { ...assignment, ends: [...assignment.ends] };
    writeFileSync(file, JSON.stringify(state));
    writeFileSync(join(cwd, child), JSON.stringify({ cases: [{ k: '07', ended: true }] }));
    const start = (target: string, more: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('./pipeline.ts', import.meta.url)),
      'agent-round', '--state', target, '--event', 'start', ...more], { cwd, encoding: 'utf8' });
    const restart = start('pipeline.json', ['--redispatch', '9']);
    assert.equal(restart.status, 0, restart.stderr);
    assert.equal(JSON.parse(restart.stdout).continuing, true);
    assert.equal(JSON.parse(readFileSync(join(cwd, child), 'utf8')).cases[0].ended, undefined);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).returned, null);
    assert.equal(start(child, ['--redispatch', '9']).status, 65);

    // An explicit stop remains available while a return is pending.
    state.returned = 'redispatch'; state.returns = 10;
    writeFileSync(file, JSON.stringify(state));
    const stop = start('pipeline.json', ['--stop', 'yes']);
    assert.equal(stop.status, 0, stop.stderr);
    assert.equal(JSON.parse(stop.stdout).continuing, false);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
