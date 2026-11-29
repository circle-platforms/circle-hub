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

export type ConfirmationStatus = '未确认' | '已确认' | '未知';

export function confirmationStatus(stat: StatView | null): ConfirmationStatus {
  if (stat === null || stat.phase === 'awaiting' || stat.disposition === 'pending') return '未知';
  if (stat.phase === 'abandoned' || stat.disposition === 'rejected') return '已确认';
  if (stat.phase === 'held' || stat.disposition === 'quarantined' || stat.pending > 0 || !stat.summary.confirmed || stat.summary.verdict === 'inconc' || stat.summary.verdict === 'error') return '未确认';
  return '已确认';
}

const CONFIRMATION_TONE: Readonly<Record<ConfirmationStatus, Tone>> = {
  已确认: 'pass',
  未确认: 'judgment',
  未知: 'unknown',
};

function statTitle(stat: StatView): string {
  const phase = uiLabelOf('run_phase', stat.phase);
  if (stat.phase !== 'completed' || stat.disposition === undefined) return phase;
  return `${phase} · ${uiLabelOf('delivery_disposition', stat.disposition)}`;
}

export function taskChip(stat: StatView): Html {
  const status = confirmationStatus(stat);
  return html`<span title="${statTitle(stat)}">${chip(status, CONFIRMATION_TONE[status])}</span>`;
}

export function confirmationChip(stat: StatView | null): Html {
  const status = confirmationStatus(stat);
  const title = stat === null ? '结果暂不可用' : statTitle(stat);
  return html`<span title="${title}">${chip(status, CONFIRMATION_TONE[status])}</span>`;
}
