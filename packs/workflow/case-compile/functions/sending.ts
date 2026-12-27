// What the Hub says of sending a workbook to the devices, by the fields of its answer to a hand-in (submit_result, `dispatch`). It makes a job of an accepted hand-in only when it has checked that the workbook may be sent, and that takes longer the more
// cases there are: six minutes for 138 of them (2026-12-26). While it checks, the list of its jobs has none, and only a repeat of the same hand-in is told so. Such a repeat begins nothing anew.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reachedNoDevice } from './delivery.ts';
import { RETURNS_FORMAT } from './returns-format.ts';
import { isRecord } from './text.ts';

/** `job`: there is one, which is at work or has been on a device. `checking`: the Hub is still at its checks. `refused`: it has sent nothing, for these reasons, and tries again when the same plans are handed in once more, for a day from the opening of the run. */
export interface Sending { sending: 'job' | 'checking' | 'refused'; missing_facts?: Array<{ fact: string; next_action: string }>; /** Another job has the test environment. */ occupied?: true; /** Of a workbook that was not sent: the job that is over, and its outcome, where the Hub had made one. */ job?: string; outcome?: string; /** That job was refused at the last check before the devices, and not for something that another attempt could meet (`not_sent` of the note). */ last_check?: true }
/** Null where the answer has nothing of it, or does not know what came of an attempt. The notes on earlier jobs of the run stand before that on the last attempt. */
export function sendingOf(answer: unknown): Sending | null {
  const last = isRecord(answer) && Array.isArray(answer.dispatch) ? answer.dispatch.filter(isRecord).at(-1) : undefined;
  if (last === undefined) return null;
  // The attempt can have a job that is over and reached no device. Taken for one at work, it was waited for the whole time at each start.
  const nothing = last.ended === 'done' && reachedNoDevice(last.outcome);
  if (typeof last.job === 'string' && !nothing) return { sending: 'job' };
  if (last.ended === null) return { sending: 'checking' };
  if (last.outcome !== 'not_dispatched' && !nothing) return null;
  return { sending: 'refused', missing_facts: (Array.isArray(last.missing_facts) ? last.missing_facts.filter(isRecord) : []).map((row) => ({ fact: String(row.fact ?? ''), next_action: String(row.next_action ?? '') })), ...(last.error_code === 'LEASE_UNAVAILABLE' ? { occupied: true as const } : {}), ...(typeof last.job === 'string' ? { job: last.job, outcome: String(last.outcome), ...(last.outcome === 'not_dispatched' && last.not_sent !== true ? { last_check: true as const } : {}) } : {}) };
}
/**
 * Keeps what the Hub said of a workbook that it did not send, as the returns of that hand-in, where the list of its jobs has nothing new to fetch: it made no job, for another one has the test environment, or it names one that had come back before (`beside`, the returns before).
 * What waits for the devices is then told by the returns alone, whichever way the Hub refuses. Whether it was kept.
 * `sent_no_more`: the answers to two hand-ins, one after the other, end with the same job that had come back before. The Hub begins no attempt for this run at any later hand-in then: a job that it refused at its last check
 * before the devices is over for good, and nothing of it has been on a device. The batch needs a new merge run. One such answer (`again`) does not tell: where nobody had read what came of a hand-in, the next one only reads it, and its
 * answer ends with the job before while the Hub is at a new one. Until 3.53.0 was reviewed that one was enough, and the same cases could run on the devices twice, once without anybody to read what came back.
 */
export async function keepUnsent(sending: Sending | null, { run, returns, beside }: { run: string; returns: string; beside?: string }): Promise<boolean> {
  if (sending?.sending !== 'refused') return false;
  const jobs: unknown = beside === undefined ? null : await readFile(join(beside, 'jobs.json'), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null), known = isRecord(jobs) && Array.isArray(jobs.jobs) ? jobs.jobs.filter(isRecord).map((one) => one.job) : [];
  if (sending.job !== undefined && !known.includes(sending.job)) return false;
  const last: unknown = beside === undefined ? null : await readFile(join(beside, 'index.json'), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null), again = sending.last_check === true ? sending.job : undefined;
  await mkdir(returns, { recursive: true, mode: 0o700 });
  // The jobs that were there before go along: the next wait looks for one that is not among them.
  if (jobs !== null) await writeFile(join(returns, 'jobs.json'), JSON.stringify(jobs, null, 2) + '\n', { mode: 0o600 });
  await writeFile(join(returns, 'index.json'), JSON.stringify({ schema: 'device-returns@1', format: RETURNS_FORMAT, run, ...(again === undefined ? {} : { again, ...(isRecord(last) && last.run === run && last.again === again ? { sent_no_more: true } : {}) }), jobs: [{ outcome: sending.outcome ?? 'not_dispatched', missing_facts: sending.missing_facts ?? [], ...(sending.occupied ? { occupied: true } : {}), ...(sending.job === undefined ? {} : { job: sending.job }), ended: 'done', rows: [] }] }, null, 2) + '\n', { mode: 0o600 });
  return true;
}
