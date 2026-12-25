// What the Hub says of sending a workbook to the devices, by the fields of its answer to a hand-in (submit_result, `dispatch`). It makes a job of an accepted hand-in only when it has checked that the workbook may be sent, and that takes longer the more
// cases there are: six minutes for 138 of them (2026-12-26). While it checks, the list of its jobs has none, and only a repeat of the same hand-in is told so. Such a repeat begins nothing anew.
import { isRecord } from './text.ts';

/** `job`: there is one. `checking`: the Hub is still at its checks. `refused`: it has sent nothing, for these reasons, and tries again when the same plans are handed in once more. */
export interface Sending { sending: 'job' | 'checking' | 'refused'; missing_facts?: Array<{ fact: string; next_action: string }> }
/** Null where the answer has nothing of it, or does not know what came of an attempt. The notes on earlier jobs of the run stand before that on the last attempt. */
export function sendingOf(answer: unknown): Sending | null {
  const last = isRecord(answer) && Array.isArray(answer.dispatch) ? answer.dispatch.filter(isRecord).at(-1) : undefined;
  if (last === undefined) return null;
  if (typeof last.job === 'string') return { sending: 'job' };
  if (last.ended === null) return { sending: 'checking' };
  if (last.outcome !== 'not_dispatched') return null;
  return { sending: 'refused', missing_facts: (Array.isArray(last.missing_facts) ? last.missing_facts.filter(isRecord) : []).map((row) => ({ fact: String(row.fact ?? ''), next_action: String(row.next_action ?? '') })) };
}
