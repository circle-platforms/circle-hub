import { createHash } from 'node:crypto';
export interface Call {
  id: string;
  name: string;
  args: Record<string, unknown>;
}
export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  tool_calls?: Call[];
  tool_call_id?: string;
  name?: string;
  status?: 'success' | 'error';
  internal?: string;
  display?: string;
  hook?: {
    kind: string;
    tool?: string;
    name?: string;
    reason?: string;
    count?: number;
  };
  completion?: {
    reason: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}
export interface RecordRow {
  id: string;
  parent: string | null;
  created: number;
  ref: string;
}
export interface ContextRow {
  version: number;
  checkpoint: string;
  created: number;
  ref: string;
  state: Record<string, unknown>;
}
export interface SessionRow {
  id: string;
  parent_id: string | null;
  /** Circle's session title: the agent type, ': ', then the start of the prompt, for a session a task or a workflow agent started. Absent in captures made before it was kept. */
  title?: string;
  workspace: string;
  head: string | null;
  created: number;
  updated: number;
  records: RecordRow[];
  contexts: ContextRow[];
}
export interface Event {
  id: string;
  kind: string;
  session: string;
  ordinal: number;
  checkpoint: string;
  dependsOn: string[];
  sourceCreated: number;
  payloadRef: string;
  derivation: string;
}
/**
 * Registered code of a missing fact the graph binder derives. A program decides on this code; the Chinese text beside
 * it is for the reader. Gaps noted while capturing (an unlocated file, the missing request bytes) carry no code.
 */
export type GapKind =
  | 'child_unbound'
  | 'child_ambiguous'
  | 'child_outlives_job'
  | 'child_registry_conflict'
  | 'task_result_text'
  | 'hook_notice_unbound'
  | 'background_start'
  | 'background_notice'
  | 'background_unfinished'
  | 'offloaded_projection'
  | 'summary_projection'
  | 'attachments'
  | 'interrupted';
export interface Gap {
  fact: string;
  next: string;
  kind?: GapKind;
  session?: string;
  event?: string;
  blocking?: boolean;
}
export interface ToolPair {
  session: string;
  assistant: string;
  call: Call;
  result: RecordRow;
  message: Message;
  denied?: Message['hook'];
  /** The child session of a `task` call. */
  child?: string;
  /** The child sessions of a `workflow` call: its agents, bound by the window of its job or by the run folder. */
  children?: string[];
  job?: string;
}
/** What a workflow run folder (run.json) registers: the session that started the run, its job and the session of each agent. */
export interface WorkflowRunBinding {
  run: string;
  session: string;
  job: string;
  agents: { index: number; session: string }[];
}
export interface WorkflowRuns {
  schema: 'circle-replay-workflow-runs@1';
  runs: WorkflowRunBinding[];
}
/** Version of the rules that derive events and gaps from the recorded rows. A bundle made under another version is re-indexed, not read. */
export const GRAPH_VERSION = 2;
export interface Source {
  schema: 'circle-replay-source@1';
  root: string;
  captured: string;
  appVersion: string;
  appFiles: Record<string, string>;
  captureNode: {
    version: string;
    sha256: string;
  };
  home: string;
  workspaces: string[];
  /** Version of the binding rules the indexes were derived with; absent in the bundles of the first version. */
  graph?: number;
  /** Set by `reindex`: the bundle it was derived from. */
  reindexed?: { from: string; graph: number };
  indexHashes: Record<string, string>;
  rowsSha256: string;
  artifacts: {
    virtual: string;
    ref?: string;
    observed: string;
  }[];
}
export interface Bundle {
  directory: string;
  source: Source;
  sessions: SessionRow[];
  messages: Map<string, Message>;
  events: Event[];
  gaps: Gap[];
  paths: Map<string, RecordRow[]>;
  pairs: Map<string, ToolPair>;
  /** How the child sessions were bound: by a `task` call, by the window of a workflow job, by the run folder's registration. */
  bound: { task: number; workflow: number; registered: number };
  counts: {
    sessions: number;
    messages: number;
    calls: number;
    responses: number;
    errors: number;
    denials: number;
    branches: number;
    contexts: number;
    background: number;
  };
}
export class ReplayError extends Error {
  readonly exit: number;
  readonly detail: Record<string, unknown>;
  constructor(message: string, exit = 1, detail: Record<string, unknown> = {}) { super(message); this.exit = exit; this.detail = detail; }
}
export const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
export function canonical(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b, 'en')).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export const keyOf = (session: string, call: string) => JSON.stringify([session, call]);
export function requireFact(condition: unknown, message: string, detail: Record<string, unknown> = {}): asserts condition {
  if (!condition)
    throw new ReplayError(message, 1, detail);
}
export const deniedLine = 'Hook denied this call:';
/**
 * The Circle versions supported by the replay adapter, and the hook event a Harness asks
 * its HookRunner about. Every other version is refused before any module of it is loaded.
 */
export const ADAPTERS: Readonly<Record<string, { hooks: 'before_tool' | 'PreToolUse' }>> = {
  '1.17.0': { hooks: 'before_tool' },
  '1.22.0': { hooks: 'PreToolUse' },
  '1.25.0': { hooks: 'PreToolUse' },
  '1.26.0': { hooks: 'PreToolUse' },
  '1.26.1': { hooks: 'PreToolUse' },
  '1.26.2': { hooks: 'PreToolUse' },
};
export const invalidArgumentsLine = ' was called with invalid arguments: ';
export const refusedBeforeHook = (call: { name: string }, result: Message): boolean => result.status === 'error' && result.content.startsWith(call.name + invalidArgumentsLine);
const BACKGROUND_START = /^In background: (j[1-9][0-9]*) · /;
const BACKGROUND_START_LINE = /^In background: (j[1-9][0-9]*) · /gm;
/**
 * The job a call started. An `execute` with background set says so at the start of its result; a `workflow` call says
 * it on a line of its own (Circle writes the run, the script and then that line). Undefined: the call started no job.
 * `unclear`: it did, but its result does not name exactly one.
 */
export function startedJob(pair: Pick<ToolPair, 'call' | 'message'>): { job: string } | { unclear: true } | undefined {
  if (pair.message.status !== 'success')
    return undefined;
  if (pair.call.name === 'execute' && pair.call.args.background === true) {
    const job = BACKGROUND_START.exec(pair.message.content)?.[1];
    return job ? { job } : { unclear: true };
  }
  if (pair.call.name === 'workflow') {
    const jobs = [...pair.message.content.matchAll(BACKGROUND_START_LINE)].map(m => m[1]);
    if (!jobs.length)
      return undefined;
    return jobs.length === 1 ? { job: jobs[0] } : { unclear: true };
  }
  return undefined;
}
export function backgroundIds(message: Message): string[] {
  if (message.internal !== 'job_notice' || !message.content.startsWith('<system-reminder data-source="circle-jobs">\n') || typeof message.display !== 'string')
    return [];
  const ids = message.display.split('\n').map(line => /^◆ (j[1-9][0-9]*) /.exec(line)?.[1]);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length)
    return [];
  return ids as string[];
}
