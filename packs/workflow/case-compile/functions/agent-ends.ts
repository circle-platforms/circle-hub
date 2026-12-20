// State kept at the work-folder root across compile-flow jobs. The workflow tools and the hook each own their file.
import kinds from '../tables/agent-ends.json' with { type: 'json' };

export const ENDS_FILE = 'agent-ends.json';
export const HOOK_FILE = 'agent-hook.json';
export const CLAIMS_DIR = 'agent-return-claims';
export const NO_PROGRESS_MAX = 6; // Decision 242: six attempts with no hand-back at the idle point.
export const ANALYSIS_END_MAX = 2; // Decision 248: two asks for a failure analysis.
export const STAGES = ['recompose', 'write', 'audit', 'analysis'] as const;
export type AgentStage = typeof STAGES[number];
export type EndKind = keyof typeof kinds.labels;
export type Returned = 'redispatch' | 'stopped' | 'done' | 'needs_decision';
export type StopKind = 'no_progress' | 'structural';

export interface Assignment {
  plan_run: string;
  case: string;
  scope: number;
  stage: AgentStage;
  attempt: number;
  round: number;
  retried: string | null;
  label: string;
  type: string;
  state: string;
}

export interface End {
  kind: EndKind;
  model: string;
  elapsed_s: number;
  limit_s: number | null;
  said?: string;
}

export interface AgentAssignment extends Assignment {
  ends: End[];
  /** The reasons why returned analysis conclusions were refused. They count as asks too. */
  analysis_refusals?: string[];
  open: boolean;
  given_up?: true;
}

export interface AgentEnds {
  schema: 'compile-agent-ends@1';
  returned: Returned | null;
  returns: number;
  /** User-message sequence when the workflow issued its pending automatic return. */
  return_user_seq?: number;
  waves: number;
  stop: { kind: StopKind; user_seq: number } | null;
  handbacks: Record<string, number>;
  assignments: Record<string, AgentAssignment>;
}

export interface HookState {
  told_returns: number;
  user_seq: number;
}

export const freshEnds = (): AgentEnds => ({
  schema: 'compile-agent-ends@1', returned: null, returns: 0, return_user_seq: 0, waves: 0, stop: null, handbacks: {}, assignments: {},
});
export const freshHook = (): HookState => ({ told_returns: 0, user_seq: 0 });

export function assignmentKey(a: Assignment): string {
  return JSON.stringify([a.plan_run, a.case, a.stage, a.attempt, a.round, a.retried]);
}

export function kindOf(rejected: boolean, elapsed: number, limit: number | null): EndKind {
  return rejected ? 'rejected' : limit !== null && elapsed >= limit ? 'duration' : 'none';
}

export function recordEnd(state: AgentEnds, a: Assignment, ended: End): AgentAssignment {
  const key = assignmentKey(a);
  const prior = state.assignments[key];
  const row: AgentAssignment = { ...a, ends: [...(prior?.ends ?? []), ended], ...(prior?.analysis_refusals ? { analysis_refusals: prior.analysis_refusals } : {}), open: true };
  state.assignments[key] = row;
  return row;
}

export function handBack(state: AgentEnds, key: string, type: string): void {
  state.handbacks[type] = (state.handbacks[type] ?? 0) + 1;
  if (state.assignments[key]) state.assignments[key]!.open = false;
}

export function permitsRestart(state: AgentEnds, token: number): boolean {
  return state.returned === 'redispatch' && token === state.returns;
}

export const pauseOf = (waves: number): number => Math.min(60 * waves, 300);

export function pending(state: AgentEnds, planRun?: string): AgentAssignment[] {
  return Object.values(state.assignments).filter(a => a.open && !a.given_up && (planRun === undefined || a.plan_run === planRun));
}

export function repeatedDuration(a: AgentAssignment): boolean {
  if (a.stage !== 'write') return false;
  const last = a.ends.at(-1), before = a.ends.at(-2);
  return last?.kind === 'duration' && before?.kind === 'duration' && last.model === before.model && last.limit_s === before.limit_s;
}

export function analysisAsks(a: AgentAssignment): number {
  return a.ends.length + (a.analysis_refusals?.length ?? 0);
}

export function giveUp(a: AgentAssignment): boolean {
  return a.stage === 'analysis' ? analysisAsks(a) >= ANALYSIS_END_MAX : repeatedDuration(a);
}

export function recordAnalysisRefusal(state: AgentEnds, a: Assignment, reason: string): AgentAssignment {
  const key = assignmentKey(a), prior = state.assignments[key];
  const row: AgentAssignment = { ...a, ends: prior?.ends ?? [], analysis_refusals: [...(prior?.analysis_refusals ?? []), reason], open: false };
  if (giveUp(row)) row.given_up = true;
  state.assignments[key] = row;
  handBack(state, key, a.type);
  state.waves = 0;
  return row;
}

export function structuralEnd(state: AgentEnds, rows: AgentAssignment[]): AgentAssignment | undefined {
  return rows.find(a => a.ends.at(-1)?.kind === 'rejected' && !state.handbacks[a.type]);
}

export function recordWave(state: AgentEnds, handbacks: number): boolean {
  state.waves = handbacks === 0 ? state.waves + 1 : 0;
  return state.waves >= NO_PROGRESS_MAX;
}

export interface EndedRow {
  label: string;
  case: string;
  scope: number;
  stage: AgentStage;
  attempt: number;
  dispatches: number;
  kind: EndKind;
  model: string;
  elapsed_s: number;
  limit_s: number | null;
  said?: string;
}

export function endedRows(rows: AgentAssignment[]): EndedRow[] {
  return rows.map(a => ({
    label: a.label, case: a.case, scope: a.scope, stage: a.stage, attempt: a.attempt,
    dispatches: a.ends.length + 1, ...a.ends.at(-1)!,
  }));
}

const stageLabels: Record<AgentStage, string> = { recompose: '用例重组', write: '脚本编写', audit: '审核', analysis: '失败分析' };
export function sayFor(rows: EndedRow[]): string {
  const counts = STAGES.map(stage => [stageLabels[stage], rows.filter(row => row.stage === stage).length] as const)
    .filter(([, count]) => count > 0).map(([stage, count]) => stage + ' ' + count + ' 个');
  return '有 ' + rows.length + ' 个子代理没有交回结果（' + counts.join('、') + '），现在让它们重做；已经做完的结果都留着。';
}

export function reasonFor(kind: StopKind, state: AgentEnds, ended: EndedRow[], structural?: AgentAssignment): string {
  if (kind === 'structural' && structural) {
    return 'Circle 拒绝了对子代理 ' + structural.type + ' 的调用（' + structural.label + '）：' + (structural.ends.at(-1)?.said ?? '没有说明原因') + '。';
  }
  return '连续 ' + state.waves + ' 次返回都没有子代理交回结果（最近一次 ' + ended.length + ' 个）。模型服务恢复后，按原参数再启动 compile-flow，它从状态接着做。';
}

export const durationStop = (a: AgentAssignment): string =>
  a.label + ' 的子代理使用同一模型，在设定的 ' + a.ends.at(-1)?.limit_s + ' 秒时长内两次没有交回结果。';

export function shouldBlockStop(state: AgentEnds, hook: HookState, running: boolean, active: boolean): boolean {
  return state.returned === 'redispatch' && state.returns > hook.told_returns && !running && !active;
}

export function shouldBlockStart(state: AgentEnds, hook: HookState, stop: boolean, token?: unknown, claimed = false): boolean {
  if (stop) return false;
  if (token !== undefined) return typeof token !== 'number' || !Number.isSafeInteger(token) || !permitsRestart(state, token) || claimed;
  if (state.returned === 'redispatch') return hook.user_seq <= (state.return_user_seq ?? 0);
  return state.returned === 'stopped' && (state.stop?.kind === 'no_progress' || state.stop?.kind === 'structural') && hook.user_seq <= state.stop.user_seq;
}
