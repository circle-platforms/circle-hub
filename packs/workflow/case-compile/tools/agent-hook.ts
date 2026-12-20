import { readFileSync } from 'node:fs';
import { readEnds, readHook, saveHook } from '../functions/agent-end-files.ts';
import { pending, shouldBlockStart, shouldBlockStop } from '../functions/agent-ends.ts';

const compileName = (value: unknown): boolean => value === 'compile-flow' || value === 'case-compile:compile-flow';

// Circle supplies cwd even when the hook command itself starts in a different folder.
async function main(): Promise<void> {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (typeof input.cwd !== 'string' || input.agent_id) return;
  process.chdir(input.cwd);
  const state = await readEnds();
  if (!state) return;
  const hook = await readHook();
  if (input.hook_event_name === 'UserPromptSubmit') {
    hook.user_seq += 1;
    await saveHook(hook);
    return;
  }
  if (input.hook_event_name === 'Stop') {
    const jobs = Array.isArray(input.background_tasks) ? input.background_tasks : [];
    const running = jobs.some((job: { type?: unknown; name?: unknown; status?: unknown }) => job?.type === 'workflow' &&
      compileName(job.name) && (job.status === 'running' || job.status === undefined));
    if (!shouldBlockStop(state, hook, running, input.stop_hook_active === true)) return;
    hook.told_returns = state.returns;
    await saveHook(hook);
    const rows = pending(state);
    const reason = 'Ending the turn is refused once: /returned in agent-ends.json is redispatch (return ' + state.returns +
      '; ' + rows.length + ' subagents ended without a result) and no compile-flow job is running. Allowed: a running compile-flow job or /returned null, done or stopped. Start case-compile:compile-flow again with next.args of the last result. If the user asked to pause, say that the compile stays paused and its state is kept.';
    process.stdout.write(JSON.stringify({ decision: 'block', reason }) + '\n');
    return;
  }
  if (input.hook_event_name === 'PreToolUse' && input.tool_name === 'workflow' && compileName(input.tool_input?.name)) {
    const stop = [true, 'true', 'yes'].includes(input.tool_input?.args?.stop);
    if (!shouldBlockStart(state, hook, stop)) return;
    const reason = 'Starting compile-flow is refused: /returned in agent-ends.json is stopped (kind ' + state.stop!.kind +
      ') and no user message has come since (user_seq ' + hook.user_seq + ', at the stop ' + state.stop!.user_seq +
      '). Allowed: a start after a user message, or a call with args.stop true. Tell the user the stop reason in one Chinese line and wait.';
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }) + '\n');
  }
}

try { await main(); } catch { /* A failed hook leaves Circle's original action unchanged. */ }
