// The summary record of a validation result (model 43, W08 R[6], decision 153; issue 200). A list of tasks needs a few
// facts of each task's current result: whether it was accepted, what it comes to, which grounds it names. Reading the
// whole result for them cost a megabyte or more a row. The summary is those facts, projected from the result where the
// result is stored, as a record of its own: verified like any record when it is read, and never the authority over the
// result. A result without a summary is read whole and gives the same facts, so nothing depends on the summaries being
// complete; a background pass writes the ones missing for the results stored before.
import { ResultSummaryBody } from '../../../contracts/src/result-summary.ts';
import type { ValidationResult } from '../../../contracts/src/validation.ts';
import { verifiedBodyDigest, type Page, type RecordStore, type StoredRecord, type Transaction } from '../../records/api.ts';
import { step } from '../../telemetry/api.ts';
import { resultStatistics } from '../statistics.ts';
import { boundOf, groundsOf } from './ground-extraction.ts';
import { INDEX, SCHEMAS, latestAccepted, putResult } from './store.ts';

export type ResultSummary = ResultSummaryBody;
const STORED = '1';

/**
 * Whether a stored summary has the summary's shape depends on its content alone, and the digest the store verified it
 * under stands for that content. A page of waiting requests asked for the summary of the same result once a request, and
 * checked its hundred-odd grounds against the reference grammar each time. The check is kept by the record's digest; the
 * record is still read and verified on every call.
 */
const SHAPED_LIMIT = 4096;
const shaped = new Map<string, true>();
function hasSummaryShape(record: StoredRecord<unknown>): boolean {
  const digest = verifiedBodyDigest(record.body) === record.digest ? record.digest : undefined;
  if (digest !== undefined && shaped.has(digest)) { shaped.delete(digest); shaped.set(digest, true); return true; }
  if (!ResultSummaryBody.safeParse(record.body).success) return false;
  if (digest !== undefined) { shaped.set(digest, true); if (shaped.size > SHAPED_LIMIT) shaped.delete(shaped.keys().next().value!); }
  return true;
}

/** The summary of a result: a function of the result and its digest alone. */
export function summarize(result: ValidationResult, digest: string): ResultSummary {
  return {
    run: result.run,
    result: digest,
    submission: result.submission,
    acceptance: result.acceptance,
    system_input: result.system_input !== undefined,
    statistics: resultStatistics(result),
    grounds: groundsOf(result),
    bound: boundOf(result),
    unavailable_references: [...(result.unavailable_references ?? [])],
  };
}

async function putSummary(store: RecordStore, result: StoredRecord<ValidationResult>, tx?: Transaction): Promise<void> {
  const body = ResultSummaryBody.parse(summarize(result.body, result.digest));
  await step('append-record', () => store.put<ResultSummary>({ kind: 'result_summary', schema: SCHEMAS.summary, provenance: 'projected', body, created_at: result.created_at, index: [{ key: INDEX.summaryResult, value: result.digest }] }, tx));
}

/** Stores a result and, in the same transaction, its summary record. */
export async function saveResult(store: RecordStore, result: ValidationResult, createdAt: string, tx?: Transaction): Promise<StoredRecord<ValidationResult>> {
  const write = async (t: Transaction): Promise<StoredRecord<ValidationResult>> => {
    const stored = await putResult(store, result, createdAt, t, [{ key: INDEX.resultSummarized, value: STORED }]);
    await putSummary(store, stored, t);
    return stored;
  };
  return tx === undefined ? store.withTransaction(write) : write(tx);
}

function summaryBodyOf(found: StoredRecord<unknown> | undefined, run: string, digest: string): ResultSummary | null {
  if (found === undefined || found.schema !== SCHEMAS.summary || !hasSummaryShape(found)) return null;
  const body = found.body as ResultSummary;
  return body.result === digest && body.run === run ? body : null;
}

/** The summary record of the result `digest` of `run`, read and verified as a record; null when it has none that names this result and run. */
export async function storedSummaryOf(store: RecordStore, run: string, digest: string): Promise<ResultSummary | null> {
  // The oldest summary of a result is the one stored with it: a record appended later cannot take its place.
  const found = (await store.find<unknown>({ kind: 'result_summary', key: INDEX.summaryResult, value: digest, limit: 1 })).items[0];
  return summaryBodyOf(found, run, digest);
}

/** Batch read of oldest verified summary records keyed by `${run}\0${digest}`. */
export async function storedSummariesOf(store: RecordStore, entries: ReadonlyArray<{ run: string; digest: string }>): Promise<Map<string, ResultSummary>> {
  const out = new Map<string, ResultSummary>();
  if (!entries.length) return out;
  const digests = [...new Set(entries.map((entry) => entry.digest))];
  const byDigest = new Map<string, StoredRecord<unknown>>();
  for (let at = 0; at < digests.length; at += 500) {
    for (const [digest, record] of await store.findFirstMany<unknown>({ kind: 'result_summary', key: INDEX.summaryResult, values: digests.slice(at, at + 500) })) {
      byDigest.set(digest, record);
    }
  }
  for (const { run, digest } of entries) {
    const summary = summaryBodyOf(byDigest.get(digest), run, digest);
    if (summary) out.set(`${run}\0${digest}`, summary);
  }
  return out;
}

/** The same facts from the result itself, read whole: for a result with no summary. Null when it is not this run's or is gone. */
export async function summarizeStored(store: RecordStore, run: string, digest: string): Promise<ResultSummary | null> {
  const record = await store.get<ValidationResult>(digest);
  return record?.kind === 'validation_result' && record.schema === SCHEMAS.result && record.body.run === run ? summarize(record.body, digest) : null;
}

/**
 * The summary of the latest accepted result of a run (an accepted submission or a production result), or null: the result
 * latestAccepted finds, found without reading a result that has its summary record. The digests of the run's results are
 * read newest first, one and then twice as many a page, to 64, with their summary records; a result that has no summary
 * is read whole, as latestAccepted reads every one.
 */
export async function latestAcceptedSummary(store: RecordStore, run: string): Promise<ResultSummary | null> {
  if (store.findDigests === undefined) {
    const latest = await latestAccepted(store, run);
    return latest === null ? null : summarize(latest.body, latest.digest);
  }
  let cursor: string | null = null, size = 1;
  do {
    const page: Page<string> = await store.findDigests({ key: INDEX.resultRun, value: run, kind: 'validation_result', limit: size, cursor, newestFirst: true });
    const stored = await storedSummariesOf(store, page.items.map((digest) => ({ run, digest })));
    for (const digest of page.items) {
      const summary = stored.get(`${run}\0${digest}`);
      if (summary !== undefined) { if (summary.acceptance === 'accepted') return summary; continue; }
      const whole = await store.get<ValidationResult>(digest);
      if (whole?.kind === 'validation_result' && whole.body.acceptance === 'accepted') return summarize(whole.body, digest);
    }
    cursor = page.next;
    size = Math.min(size * 2, 64);
  } while (cursor !== null);
  return null;
}

/**
 * The summary of the result `digest` of `run`: its summary record when it has one, otherwise the same facts from the result
 * itself. `whole` reads a result that has no summary; a caller that lists many tasks gives one that reads apart from its
 * own scope, so that a megabyte read for one row is released before the next.
 */
export async function resultSummaryOf(store: RecordStore, run: string, digest: string, whole: (run: string, digest: string) => Promise<ResultSummary | null> = (id, result) => summarizeStored(store, id, result)): Promise<ResultSummary | null> {
  return await storedSummaryOf(store, run, digest) ?? whole(run, digest);
}

/** Every result has its summary: a pass over the older ones reached its end (summarizeStoredResults). */
export async function summariesComplete(store: Pick<RecordStore, 'find'>): Promise<boolean> {
  return (await store.find<unknown>({ key: INDEX.resultSummariesComplete, value: STORED, kind: 'validation_result', limit: 1 })).items.length > 0;
}

/**
 * Writes the summary of every result stored before results were stored with one: oldest first, a few at a time since each
 * is read whole, up to the first result that was stored with its summary. A pass that is interrupted starts again; writing
 * a summary that exists changes nothing. Marks the end so that later starts do not walk again.
 */
export async function summarizeStoredResults(
  store: Pick<RecordStore, 'list' | 'find' | 'put' | 'addIndex' | 'findFirstMany'>,
  options: { batch?: number; signal?: AbortSignal } = {},
): Promise<{ examined: number; written: number; complete: boolean }> {
  if (store.addIndex === undefined) return { examined: 0, written: 0, complete: false };
  if (await summariesComplete(store)) return { examined: 0, written: 0, complete: true };
  const boundary = (await store.find<unknown>({ key: INDEX.resultSummarized, value: STORED, kind: 'validation_result', limit: 1 })).items[0];
  let examined = 0, written = 0, last: StoredRecord<ValidationResult> | undefined, cursor: string | null = null;
  walk: do {
    options.signal?.throwIfAborted();
    const page: Page<StoredRecord<ValidationResult>> = await store.list<ValidationResult>({ kind: 'validation_result', limit: options.batch ?? 4, cursor });
    const have = await store.findFirstMany<unknown>({ key: INDEX.summaryResult, values: page.items.map((record) => record.digest), kind: 'result_summary' });
    for (const record of page.items) {
      if (record.digest === boundary?.digest) break walk;
      last = record;
      examined += 1;
      // A result that does not have the stored shape is left to the reads that already cope with it.
      if (record.schema !== SCHEMAS.result || have.has(record.digest)) continue;
      const body = ResultSummaryBody.safeParse(summarize(record.body, record.digest));
      if (!body.success) continue;
      const put = await store.put<ResultSummary>({ kind: 'result_summary', schema: SCHEMAS.summary, provenance: 'projected', body: body.data, created_at: record.created_at, index: [{ key: INDEX.summaryResult, value: record.digest }] });
      if (put.created) written += 1;
    }
    cursor = page.next;
  } while (cursor !== null);
  options.signal?.throwIfAborted();
  const end = boundary ?? last;
  if (end === undefined) return { examined, written, complete: false };
  await store.addIndex(end.digest, [{ key: INDEX.resultSummariesComplete, value: STORED }]);
  return { examined, written, complete: true };
}
