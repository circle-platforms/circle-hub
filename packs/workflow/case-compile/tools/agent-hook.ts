import { readFileSync } from 'node:fs';
import { readEnds, readHook, returnClaimed, saveHook } from '../functions/agent-end-files.ts';
import { pending, shouldBlockStart, shouldBlockStop } from '../functions/agent-ends.ts';

const compileName = (value: unknown): boolean => value === 'compile-flow' || value === 'case-compile:compile-flow';

function denyStart(reason: string): void {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }) + '\n');
}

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
  const claimed = state.returned === 'redispatch' && await returnClaimed(state.returns);
  if (input.hook_event_name === 'Stop') {
    const jobs = Array.isArray(input.background_tasks) ? input.background_tasks : [];
    const running = jobs.some((job: { type?: unknown; name?: unknown; status?: unknown }) => job?.type === 'workflow' &&
      compileName(job.name) && (job.status === 'running' || job.status === undefined));
    if (!shouldBlockStop(state, hook, running, input.stop_hook_active === true)) return;
    hook.told_returns = state.returns;
    await saveHook(hook);
    const rows = pending(state);
    const reason = 'Ending the turn is refused once: /returned in agent-ends.json is redispatch (return ' + state.returns +
      '; ' + rows.length + ' subagents ended without a result) and no compile-flow job is running. ' +
      (claimed ? 'The return token was already claimed by a start. Its outcome is unknown. Do not consume it again; report the interrupted start and wait for a user message before starting afresh.' :
        'Allowed: a running compile-flow job or /returned null, done or stopped. Start case-compile:compile-flow again with next.args of the last result. If the user asked to pause, say that the compile stays paused and its state is kept.');
    process.stdout.write(JSON.stringify({ decision: 'block', reason }) + '\n');
    return;
  }
  if (input.hook_event_name === 'PreToolUse' && input.tool_name === 'workflow' && compileName(input.tool_input?.name)) {
    // Circle 1.26.0 passes JSON text to PreToolUse unchanged, then decodes it in workflowArgs when starting the job (57c9d411).
    let args: unknown = input.tool_input?.args;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { /* Invalid text must not supply stop or redispatch. */ }
    }
    if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
      const received = typeof args === 'string' ? 'text that does not encode a JSON object' : Array.isArray(args) ? 'an array' : args === null ? 'null' : typeof args;
      denyStart('Starting compile-flow is refused: /args received ' + received + '. Allowed: an object or JSON text encoding an object.');
      return;
    }
    const parameters = args as Record<string, unknown> | undefined;
    const stop = parameters?.stop === true || parameters?.stop === 'true' || parameters?.stop === 'yes';
    const returnNumber = parameters?.redispatch;
    if (!shouldBlockStart(state, hook, stop, returnNumber, claimed)) return;
    const received = returnNumber === undefined ? 'missing' : JSON.stringify(returnNumber);
    const reason = state.returned === 'redispatch'
      ? 'Starting compile-flow is refused: /args/redispatch received ' + received + '. ' +
        (claimed ? 'Return ' + state.returns + ' was already claimed by a start. Allowed: a new start without redispatch after a user message, or args.stop true.' :
          'Allowed: token ' + state.returns + ' from next.args, a new start without redispatch after a user message, or args.stop true.')
      : returnNumber !== undefined
        ? 'Starting compile-flow is refused: /args/redispatch received ' + received + ', and no return is pending. Allowed: omit redispatch for a new start after a user message, or args.stop true.'
        : 'Starting compile-flow is refused: /returned in agent-ends.json is stopped (kind ' + state.stop!.kind +
          ') and no user message has come since (user_seq ' + hook.user_seq + ', at the stop ' + state.stop!.user_seq +
          '). Allowed: a start after a user message, or a call with args.stop true. Tell the user the stop reason in one Chinese line and wait.';
    denyStart(reason);
  }
}

try { await main(); } catch { /* A failed hook leaves Circle's original action unchanged. */ }
