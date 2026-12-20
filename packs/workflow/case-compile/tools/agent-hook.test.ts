import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    const workflow = (args: object = {}) => ({ tool_name: 'workflow', tool_input: { name: 'case-compile:compile-flow', args } });
    assert.equal(call('PreToolUse', workflow()).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(call('PreToolUse', workflow({ stop: true })), null);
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
