import { isCallErrorCategory, isDynamicTerminal, labelOf, type CallErrorCategory, type DynamicTerminal } from './vocabulary.ts';
import type { JevQuestionType, JudgmentGateAction, JudgmentProviderId } from './types.ts';

export type CalibrationOutcome = boolean | DynamicTerminal | 'truncated';
export interface JudgeCalibrationRecord {
  provider: JudgmentProviderId; question_type: JevQuestionType; task: string; case_id?: string;
  predicted_flag?: boolean; gate_action?: JudgmentGateAction; predicted_label?: string;
  actual_outcome: CalibrationOutcome; actual_label?: string; excluded?: boolean;
}
export interface CalibrationBucket {
  total: number; observed: number; excluded_unobserved: number; tp: number; fn: number; fp: number; tn: number;
  accuracy: number | null; precision: number | null; recall: number | null; f1: number | null;
  macro_f1: number | null; cohens_kappa: number | null; confusion_matrix: Record<string, Record<string, number>>;
}
export interface CalibrationReport {
  overall: CalibrationBucket; by_question_type: Record<string, CalibrationBucket>;
  by_task: Record<string, CalibrationBucket>; by_provider: Record<string, CalibrationBucket>;
}

const OBSERVED_DYNAMIC_TERMINAL: Record<DynamicTerminal, boolean> = { pass: true, fail: true, no_verdict: false, not_run: false, incomplete: false };
const round6 = (n: number): number => Math.round(n * 1_000_000) / 1_000_000;

export function formatJudgmentCallError(category: CallErrorCategory, fact: string, nextAction: string): string {
  const cat = labelOf('call_error_category', isCallErrorCategory(category) ? category : 'temporarily_unavailable');
  const sentence = (t: string): string => `${t.trim().replace(/[。.!！?？]+$/u, '')}。`;
  return `${cat}：${sentence(fact)}${sentence(nextAction)}`;
}

export function isObservedOutcome(record: JudgeCalibrationRecord): boolean {
  if (record.excluded === true) return false;
  if (typeof record.actual_outcome === 'boolean') return true;
  return isDynamicTerminal(record.actual_outcome) ? OBSERVED_DYNAMIC_TERMINAL[record.actual_outcome] : false;
}

function summarizeRecords(records: readonly JudgeCalibrationRecord[]): CalibrationBucket {
  let observed = 0, excludedUnobserved = 0, tp = 0, fn = 0, fp = 0, tn = 0;
  const matrix = new Map<string, Map<string, number>>(), labels = new Set<string>();
  for (const rec of records) {
    if (!isObservedOutcome(rec)) { excludedUnobserved += 1; continue; }
    observed += 1;
    const actualPos = typeof rec.actual_outcome === 'boolean' ? rec.actual_outcome : rec.actual_outcome === 'fail';
    const predPos = typeof rec.predicted_flag === 'boolean' ? rec.predicted_flag : rec.gate_action === 'reject';
    if (actualPos && predPos) tp += 1; else if (actualPos) fn += 1; else if (predPos) fp += 1; else tn += 1;
    const aLabel = rec.actual_label ?? (actualPos ? 'positive' : 'negative'), pLabel = rec.predicted_label ?? (predPos ? 'positive' : 'negative');
    labels.add(aLabel); labels.add(pLabel);
    let row = matrix.get(aLabel);
    if (!row) { row = new Map<string, number>(); matrix.set(aLabel, row); }
    row.set(pLabel, (row.get(pLabel) ?? 0) + 1);
  }
  const ordered = [...labels].sort(), confusionMatrix: Record<string, Record<string, number>> = {};
  for (const a of ordered) {
    const outRow: Record<string, number> = {}, src = matrix.get(a);
    for (const p of ordered) outRow[p] = src?.get(p) ?? 0;
    confusionMatrix[a] = outRow;
  }
  const accuracy = observed > 0 ? round6((tp + tn) / observed) : null;
  const precision = tp + fp > 0 ? round6(tp / (tp + fp)) : null;
  const recall = tp + fn > 0 ? round6(tp / (tp + fn)) : null;
  const f1 = precision !== null && recall !== null && precision + recall > 0 ? round6((2 * precision * recall) / (precision + recall)) : null;
  let macroF1: number | null = null, cohensKappa: number | null = null;
  if (observed > 0 && ordered.length > 0) {
    const classF1s: number[] = []; let agreed = 0, peSum = 0;
    for (const cls of ordered) {
      let rowTotal = 0, colTotal = 0; const diag = confusionMatrix[cls]![cls]!; agreed += diag;
      for (const other of ordered) { rowTotal += confusionMatrix[cls]![other]!; colTotal += confusionMatrix[other]![cls]!; }
      peSum += rowTotal * colTotal;
      const denom = 2 * diag + (rowTotal - diag) + (colTotal - diag);
      classF1s.push(denom > 0 ? (2 * diag) / denom : 0);
    }
    macroF1 = round6(classF1s.reduce((s, v) => s + v, 0) / classF1s.length);
    const po = agreed / observed, pe = peSum / (observed * observed), oneMinusPe = 1 - pe;
    cohensKappa = Math.abs(oneMinusPe) <= 1e-12 ? null : round6((po - pe) / oneMinusPe);
  }
  return { total: records.length, observed, excluded_unobserved: excludedUnobserved, tp, fn, fp, tn, accuracy, precision, recall, f1, macro_f1: macroF1, cohens_kappa: cohensKappa, confusion_matrix: confusionMatrix };
}

function groupBy(records: readonly JudgeCalibrationRecord[], keyOf: (rec: JudgeCalibrationRecord) => string): Record<string, CalibrationBucket> {
  const buckets = new Map<string, JudgeCalibrationRecord[]>();
  for (const rec of records) { const k = keyOf(rec), list = buckets.get(k) ?? []; list.push(rec); buckets.set(k, list); }
  const out: Record<string, CalibrationBucket> = {};
  for (const k of [...buckets.keys()].sort()) out[k] = summarizeRecords(buckets.get(k)!);
  return out;
}

export function computeCalibrationStats(records: readonly JudgeCalibrationRecord[]): CalibrationReport {
  return { overall: summarizeRecords(records), by_question_type: groupBy(records, (r) => r.question_type), by_task: groupBy(records, (r) => r.task), by_provider: groupBy(records, (r) => r.provider) };
}
