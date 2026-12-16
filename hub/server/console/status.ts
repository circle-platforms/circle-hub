// Where a task stands, in one word that says how far it went and never what its result is worth: the Hub knows what was handed in
// and what its checks said (task-result.ts), not what that means for the conversation the task was done in.
import { uiLabelOf, type RunPhase } from '../../../contracts/generated/vocabulary.ts';
import { type ValidationResult } from '../../../contracts/src/validation.ts';
import type { RunDetail, RunStatistics, RunSummary } from '../../ports.ts';
import { primaryRunResult, runPendingCount } from '../../runs/api.ts';
import type { Html } from './html.ts';
import { chip, type DotState, type Tone } from './ui.ts';

/** A run whose every requirement takes facts only: its result is the one start_run computed (the production result). */
export function factOnly(detail: Pick<RunDetail, 'run'>): boolean {
  return detail.run.requirements.length > 0 && detail.run.requirements.every((r) => r.accepted_producer === 'fact');
}

/**
 * The result the run page shows first: a system delivery, else the production result of a fact-only run, else the latest
 * accepted submission's result.
 */
export function primaryResult(detail: RunSummary): { record: string; result: ValidationResult } | null {
  return primaryRunResult(detail);
}

/** Requirements of accepted items still without a conclusion: the 未决项 of an accepted task. */
export function pendingCount(detail: RunSummary): number {
  return runPendingCount(detail);
}

export type StatView = Pick<RunStatistics, 'phase' | 'disposition' | 'summary' | 'pending'>;

export type TaskState = 'running' | 'delivered' | 'rejected' | Extract<RunPhase, 'held' | 'abandoned'>;

/** A result that leaves items without one is handed in all the same: how many have one is a fact of the result, not a state. */
export function taskState(stat: StatView): TaskState {
  if (stat.phase === 'abandoned') return 'abandoned';
  if (stat.phase === 'held' || stat.disposition === 'quarantined') return 'held';
  if (stat.phase === 'awaiting') return 'running';
  return stat.disposition === 'rejected' ? 'rejected' : 'delivered';
}

export const TASK_STATE: Readonly<Record<TaskState, { text: string; tone: Tone; dot: DotState; fill: string }>> = {
  running: { text: '进行中', tone: 'judgment', dot: 'info', fill: 'fill-judgment' },
  delivered: { text: uiLabelOf('delivery_disposition', 'accepted'), tone: 'pass', dot: 'ok', fill: 'fill-pass' },
  rejected: { text: uiLabelOf('delivery_disposition', 'rejected'), tone: 'fail', dot: 'down', fill: 'fill-fail' },
  held: { text: uiLabelOf('run_phase', 'held'), tone: 'unknown', dot: 'unknown', fill: 'fill-unknown' },
  abandoned: { text: uiLabelOf('run_phase', 'abandoned'), tone: 'unchecked', dot: 'idle', fill: 'fill-unchecked' },
};
/** In the order a page lists them. */
export const TASK_STATES = Object.keys(TASK_STATE) as TaskState[];

export function resultLabel(stat: StatView | null): { text: string; tone: Tone } {
  if (stat === null) return { text: '结果暂不可用', tone: 'unknown' };
  const { text, tone } = TASK_STATE[taskState(stat)];
  return { text, tone };
}

export function taskChip(stat: StatView | null): Html {
  const { text, tone } = resultLabel(stat);
  return chip(text, tone);
}
