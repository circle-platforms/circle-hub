// The result of one task (display rule 20): derived from the partition list and the requirement statuses of the result
// the run page treats as authoritative, in one place, so no page computes it on its own. Unknown is never shown as passed.
import { uiLabelOf, type DeliveryDisposition, type RunPhase } from '../../../contracts/generated/vocabulary.ts';
import { type ValidationResult } from '../../../contracts/src/validation.ts';
import type { RunDetail, RunStatistics, RunSummary } from '../../ports.ts';
import { primaryRunResult, runDisposition, runPendingCount, runPhase } from '../../runs/api.ts';
import { html, type Html } from './html.ts';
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

export function phaseOf(detail: RunSummary): RunPhase {
  return runPhase(detail);
}

export function dispositionOf(detail: RunSummary): DeliveryDisposition | undefined {
  return runDisposition(detail);
}

/** Requirements of accepted items still without a conclusion: the 未决项 of an accepted task. */
export function pendingCount(detail: RunSummary): number {
  return runPendingCount(detail);
}

export type StatView = Pick<RunStatistics, 'phase' | 'disposition' | 'summary' | 'pending'>;

export function isCleanPass(stat: StatView): boolean {
  return stat.phase === 'completed'
    && stat.disposition === 'accepted'
    && stat.pending === 0
    && stat.summary.confirmed
    && stat.summary.verdict === 'pass';
}

export function statisticsTone(stat: StatView): Tone {
  if (stat.phase === 'abandoned') return 'unchecked';
  if (stat.phase === 'awaiting') return 'judgment';
  if (stat.phase === 'held' || stat.disposition === 'quarantined') return 'unknown';
  if (stat.disposition === 'rejected') return 'fail';
  if (stat.disposition === 'pending') return 'unchecked';
  return isCleanPass(stat) ? 'pass' : 'incomplete';
}

export function statisticsDot(stat: StatView): DotState {
  if (stat.phase === 'abandoned' || stat.disposition === 'pending') return 'idle';
  if (stat.phase === 'awaiting') return 'info';
  if (stat.phase === 'held' || stat.disposition === 'quarantined') return 'unknown';
  if (stat.disposition === 'rejected') return 'down';
  return isCleanPass(stat) ? 'ok' : 'warn';
}

export function statisticsFill(stat: StatView): string {
  if (stat.phase === 'abandoned' || stat.disposition === 'pending') return 'fill-unchecked';
  if (stat.phase === 'awaiting') return 'fill-judgment';
  if (stat.phase === 'held' || stat.disposition === 'quarantined') return 'fill-unknown';
  if (stat.disposition === 'rejected') return 'fill-fail';
  return isCleanPass(stat) ? 'fill-pass' : 'fill-incomplete';
}

/**
 * What a task's result is now, one label for each case, in the words of the run phase and of the delivery disposition:
 * 等待提交中, 派发结果未确认, 已放弃, and for a completed run 已交付, 已拒收 or 未完成. Requirements still undecided in a
 * delivered result are counted beside it (resultCell), never folded into the label.
 */
export function resultLabel(stat: StatView | null): { text: string; tone: Tone } {
  if (stat === null) return { text: '结果暂不可用', tone: 'unknown' };
  if (stat.phase !== 'completed' || stat.disposition === undefined) return { text: uiLabelOf('run_phase', stat.phase), tone: statisticsTone(stat) };
  return { text: uiLabelOf('delivery_disposition', stat.disposition), tone: statisticsTone(stat) };
}

function statTitle(stat: StatView): string {
  const phase = uiLabelOf('run_phase', stat.phase);
  if (stat.phase !== 'completed' || stat.disposition === undefined) return phase;
  return `${phase} · ${uiLabelOf('delivery_disposition', stat.disposition)}`;
}

export function taskChip(stat: StatView | null): Html {
  const label = resultLabel(stat);
  return html`<span title="${stat === null ? label.text : statTitle(stat)}">${chip(label.text, label.tone)}</span>`;
}
