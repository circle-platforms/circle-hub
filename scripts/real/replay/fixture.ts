import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Call, Message } from './types.ts';
/** The version of the app a fixture is made for; without an app it is the stub one, which is Circle 1.17.0. */
export const appVersion = (app: string | undefined): string => app === undefined ? '1.17.0' : JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).version;
export const call = (id: string, name: string, args: Record<string, unknown>): Call => ({ id, name, args });
export const user = (id: string, content: string): Message => ({ id, role: 'user', content, display: content });
export const assistant = (id: string, content: string, tool_calls: Call[] = []): Message => ({ id, role: 'assistant', content, tool_calls, completion: { reason: tool_calls.length ? 'tool_calls' : 'stop', provider_reason: tool_calls.length ? 'tool_use' : 'end_turn' } });
export const result = (id: string, name: string, tool_call_id: string, content: string, status: 'success' | 'error' = 'success'): Message => ({ id, role: 'tool', name, tool_call_id, content, status });
export const denial = { kind: 'denied', tool: 'execute', name: 'synthetic guard', reason: 'synthetic refusal' };
export const hook: Message = { id: 'hook', role: 'user', internal: 'hook_notice', hook: denial, content: '<system-reminder data-source="circle-hooks">\nhook denied execute · synthetic refusal\n</system-reminder>', display: 'hook denied execute · synthetic refusal' };
/**
 * The notice a Harness saves for a denied call. Circle 1.17.0 puts the reason in the notice; from 1.22.0 on the reason is
 * in the tool result, so the notice a model reads names only the tool, and the person's line carries the reason.
 */
export function denialNotice(version: string, id = 'hook', hookInfo: NonNullable<Message['hook']> = denial): Message {
  const tool = hookInfo.tool;
  const person = `hook denied ${tool} · ${hookInfo.reason}`;
  return { id, role: 'user', internal: 'hook_notice', hook: hookInfo, content: `<system-reminder data-source="circle-hooks">\n${version === '1.17.0' ? person : `hook denied ${tool}`}\n</system-reminder>`, display: person };
}
export interface FixtureSession {
  id: string;
  parent?: string;
  /** Circle's title of the session: the agent type, ': ' and the start of its prompt. */
  title?: string;
  /** When each message was saved; by default the message's place plus the session's. */
  created?: number[];
  messages: Message[];
  contexts?: {
    at: number;
    state: Record<string, unknown>;
  }[];
}
export function fixture(app: string | undefined, sessions: FixtureSession[]) {
  const dir = mkdtempSync(join(tmpdir(), 'circle-replay-test-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  if (!app) {
    app = join(dir, 'app');
    mkdirSync(join(app, 'dist'), { recursive: true });
    writeFileSync(join(app, 'package.json'), JSON.stringify({ version: '1.17.0' }));
    writeFileSync(join(app, 'dist', 'harness.js'), 'export class Harness {}');
  }
  const db = new DatabaseSync(join(home, 'circle.sqlite'));
  db.exec('create table sessions(id text primary key,workspace text,title text,model text,head text,created real,updated real,parent_id text);create table checkpoints(id text primary key,session_id text,parent text,message text,created real);create table context_versions(version integer,checkpoint_id text,state text,created real)');
  let version = 0;
  sessions.forEach((s, index) => {
    db.prepare('insert into sessions values(?,?,?,?,?,?,?,?)').run(s.id, join(dir, 'work'), s.title ?? 'synthetic', 'scripted', `${s.id}-${s.messages.length - 1}`, index, index + 1, s.parent ?? null);
    s.messages.forEach((m, i) => db.prepare('insert into checkpoints values(?,?,?,?,?)').run(`${s.id}-${i}`, s.id, i ? `${s.id}-${i - 1}` : null, JSON.stringify(m), s.created?.[i] ?? i + index));
    for (const c of s.contexts ?? [])
      db.prepare('insert into context_versions values(?,?,?,?)').run(++version, `${s.id}-${c.at}`, JSON.stringify(c.state), version);
  });
  db.close();
  return { dir, home, app, bundle: join(dir, 'bundle'), close: () => rmSync(dir, { recursive: true, force: true }) };
}
export function parallelFixture(app: string | undefined) {
  const hook = denialNotice(appVersion(app));
  return fixture(app, [{ id: 's0', messages: [user('u', 'synthetic request'), assistant('a', '', [call('t1', 'task', { description: 'child one', subagent_type: 'general-purpose' }), call('t2', 'task', { description: 'child two', subagent_type: 'general-purpose' })]), result('r1', 'task', 't1', 'child one done'), result('r2', 'task', 't2', 'child two done'), { id: 'host', role: 'user', internal: 'loop-guard', content: 'synthetic host reminder' }, assistant('a2', '', [call('bad', 'execute', { command: 'NEVER_EXECUTE_ME' })]), result('r3', 'execute', 'bad', 'Hook denied this call: synthetic refusal', 'error'), hook, assistant('a3', 'done')] },
  { id: 's1', parent: 's0', messages: [user('cu1', 'child one'), assistant('ca1', '', [call('c1', 'read_file', { file_path: 'synthetic.txt' })]), result('cr1', 'read_file', 'c1', 'synthetic data'), assistant('cf1', 'child one done')] },
  { id: 's2', parent: 's0', messages: [user('cu2', 'child two'), assistant('ca2', '', [call('c2', 'execute', { command: 'ALSO_NEVER_EXECUTE' })]), result('cr2', 'execute', 'c2', 'synthetic process failure', 'error'), assistant('cf2', 'child two done')] }]);
}

/** Whether a Harness of this app ends an agent's turn when the agent hands back its result (Circle 1.22.0 and later). */
export const endsTurnAfterResult = (app: string | undefined): boolean => appVersion(app) !== '1.17.0';
/** What Circle 1.22.0 and later answer to a workflow call: the run, its script, and the line that names the job. */
export const workflowStarted = (job = 'j1', run = 'w00000001'): string => `Workflow synthetic-flow started as run ${run}. Phases: first, second.\nScript: /workflow_runs/${run}/script.js. To relaunch it after an edit, call workflow with script_path: /workflow_runs/${run}/script.js and resume_from_run_id: ${run}.\nIn background: ${job} · agent · running · 0s · workflow synthetic-flow · output /background_jobs/synthetic/run-1.log. The result arrives as a notice when the run ends; do not poll or sleep.`;
export const jobNotice = (id: string, job = 'j1'): Message => ({ id, role: 'user', internal: 'job_notice', display: `◆ ${job} done · workflow synthetic-flow · 1s`, content: `<system-reminder data-source="circle-jobs">\n${job} · agent · done · 1s · workflow synthetic-flow · output /background_jobs/synthetic/run-1.log\nResult:\n{}\n\nThis is a background-job notice.\n</system-reminder>` });
/**
 * A capture of the shape Circle 1.22.0 and later leave for a workflow: the main session calls `workflow` once, the call
 * answers with a job at once, and the agents run as sessions of their own, started by the runtime without any task call, while
 * the job runs; the job's notice comes after them. The agents end the ways the 1.22.0 compile capture shows: a schema
 * agent on its structured_output (a Harness of that version ends its turn there), an agent that was denied twice alike
 * in one batch (each notice follows its result: the commands of a batch run one after the other), one cut off at a tool result, one whose first request got no answer, and one whose tool output was offloaded.
 */
export function workflowFixture(app: string | undefined) {
  const modern = endsTurnAfterResult(app);
  const version = appVersion(app);
  const twin = { kind: 'denied', tool: 'execute', name: 'synthetic guard', reason: 'same reason' };
  const refused = (id: string, call: string) => result(id, 'execute', call, 'Hook denied this call: same reason', 'error');
  const big = 'x'.repeat(2500);
  const agent = (n: number, title: string, messages: Message[], extra: Partial<FixtureSession> = {}): FixtureSession => ({ id: `agent-${n}`, parent: 'root', title: `synthetic-agent: ${title}`, created: messages.map((_, i) => 2000 + n * 100 + i), messages, ...extra });
  return fixture(app, [
    { id: 'root', created: [1000, 1010, 1020, 1030, 5000, 5010], messages: [user('u', 'synthetic request'), assistant('a', '', [call('w', 'workflow', { name: 'synthetic-flow', args: '{}' })]), result('rw', 'workflow', 'w', workflowStarted()), assistant('started', 'started'), jobNotice('jn'), assistant('done', 'done')] },
    agent(1, 'schema agent', [user('u1', 'Agent prompt one'), assistant('a1', '', [call('t1', 'read_file', { file_path: 'a.txt' })]), result('r1', 'read_file', 't1', 'synthetic data'), assistant('a2', '', [call('t2', 'structured_output', { answer: 'synthetic' })]), result('r2', 'structured_output', 't2', 'Your result is recorded. Your work is done.'), ...(modern ? [] : [assistant('a3', 'done')])]),
    agent(2, 'denied twice', [user('u2', 'Agent prompt two'), assistant('b1', '', [call('x', 'execute', { command: 'echo one' }), call('y', 'execute', { command: 'echo two' })]), refused('br1', 'x'), denialNotice(version, 'bn1', twin), refused('br2', 'y'), denialNotice(version, 'bn2', twin), assistant('b2', 'ended')]),
    agent(3, 'cut off at a result', [user('u3', 'Agent prompt three'), assistant('c1', '', [call('t3', 'read_file', { file_path: 'b.txt' })]), result('cr1', 'read_file', 't3', 'synthetic data')]),
    agent(4, 'never answered', [user('u4', 'Agent prompt four')]),
    agent(5, 'offloaded output', [user('u5', 'Agent prompt five'), assistant('d1', '', [call('t5', 'read_file', { file_path: 'c.txt' })]), result('dr1', 'read_file', 't5', big), assistant('d2', 'summarized')], { contexts: [{ at: 2, state: { prunedIds: [], stripThinkingIds: [], offloaded: { dr1: '/large_tool_results/0123456789abcdef01234567.txt' } } }] }),
  ]);
}
