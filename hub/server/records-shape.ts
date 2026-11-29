// circle-hub records verify --shape: every stored record of the kinds model 97 changed, read through the store (the boundary every
// reader uses, which converts the older ones, decision 206) and checked against the current shape. Per kind it counts the records
// read, converted, already current and refused, and names the first refusals by record id, digest and reason. It reads and
// reports; it writes nothing, and it prints no body content: a reason is a position and a kind of problem, never a value.
import { Claim } from '../../contracts/src/claim.ts';
import { ResultSummaryBody } from '../../contracts/src/result-summary.ts';
import { RunRecord } from '../../contracts/src/run.ts';
import { Submission } from '../../contracts/src/submission.ts';
import { StoredValidationResult } from '../../contracts/src/validation.ts';
import type { Page, RecordKind, RecordStore, StoredRecord } from '../records/api.ts';

/** The kinds a shape check covers, with the schema each is checked as; a record of the kind under another schema is outside the check. */
export const SHAPE_CHECKS = [
  { kind: 'run', schema: 'run@1' },
  { kind: 'submission', schema: 'submission@1' },
  { kind: 'validation_result', schema: 'validation@1' },
  { kind: 'claim', schema: 'claim@1' },
  { kind: 'action', schema: 'action@1' },
  { kind: 'result_summary', schema: 'result-summary@1' },
] as const satisfies ReadonlyArray<{ kind: RecordKind; schema: string }>;

/** `outside` counts the records of the kind that are kept under another schema: they are not what the check is about. A record the store lists and then does not return is not one of them: it is read and refused. */
export interface ShapeCounts { kind: string; read: number; converted: number; current: number; refused: number; outside: number }
export interface ShapeRefusal { id: string; digest: string; kind: string; reason: string }
export interface ShapeReport { counts: ShapeCounts[]; refusals: ShapeRefusal[]; refused: number }

export interface ShapeOptions {
  /** Only these kinds (names of SHAPE_CHECKS); default all. */
  kinds?: readonly string[];
  /** How many refusals to name; the count of all of them is always given. */
  named?: number;
  /**
   * What an older result summary is read as: its result's summary worked out again (result-summary.ts reads a summary that has
   * not the current shape this way). Null when the result cannot be read, which refuses the summary.
   */
  recompute?: (run: string, result: string) => Promise<unknown | null>;
  signal?: AbortSignal;
}

const BATCH = 200;
const WINDOW = 20000;

/** A reason with a position and a kind of problem, no value of the body (the path of a shape is the shape's, not the data's). */
function shapeProblem(error: { issues: ReadonlyArray<{ code: string; path: ReadonlyArray<PropertyKey> }> }): string {
  const first = error.issues[0];
  const path = first.path.map((segment) => (typeof segment === 'number' ? String(segment) : String(segment))).join('/').slice(0, 160);
  return `形状不合：${path || '正文'}（${first.code}）${error.issues.length > 1 ? `等 ${error.issues.length} 处` : ''}`;
}

function refusalOf(error: unknown): { id: string | null; digest: string | null; reason: string } {
  const detail = (error as { detail?: Record<string, unknown> }).detail ?? {};
  const message = error instanceof Error ? error.message : '读取失败';
  return { id: typeof detail.record === 'string' ? detail.record : null, digest: typeof detail.digest === 'string' ? detail.digest : null, reason: message.slice(0, 240) };
}

async function recordsOf(store: RecordStore, kind: RecordKind, signal?: AbortSignal): Promise<AsyncGenerator<string[]>> {
  async function* digests(): AsyncGenerator<string[]> {
    if (store.appended !== undefined && store.appendHorizon !== undefined) {
      const horizon = await store.appendHorizon();
      for (let after = 0; after < horizon.position; after += WINDOW) {
        signal?.throwIfAborted();
        const entries = await store.appended({ after, through: Math.min(after + WINDOW, horizon.position), keys: [], kinds: [kind] });
        const found = entries.filter((entry) => entry.kind === kind).map((entry) => entry.digest);
        if (found.length) yield [...new Set(found)];
      }
      return;
    }
    let cursor: string | null = null;
    do {
      signal?.throwIfAborted();
      const page: Page<StoredRecord> = await store.list({ kind, limit: 500, ...(cursor === null ? {} : { cursor }) });
      if (page.items.length) yield page.items.map((record) => record.digest);
      cursor = page.next;
    } while (cursor !== null);
  }
  return digests();
}

export async function verifyShapes(store: RecordStore, options: ShapeOptions = {}): Promise<ShapeReport> {
  const named = options.named ?? 5;
  const wanted = SHAPE_CHECKS.filter((check) => options.kinds === undefined || options.kinds.includes(check.kind));
  const counts: ShapeCounts[] = [], refusals: ShapeRefusal[] = [];
  let refused = 0;
  for (const check of wanted) {
    const row: ShapeCounts = { kind: check.kind, read: 0, converted: 0, current: 0, refused: 0, outside: 0 };
    counts.push(row);
    const refuse = (id: string | null, digest: string | null, reason: string): void => {
      row.refused++; refused++;
      if (refusals.length < named) refusals.push({ id: id ?? '（未知）', digest: digest ?? '（未知）', kind: check.kind, reason });
    };
    // Listed and not returned: nothing shows that it reads in the current shape, so it is a refusal with its digest, never a record outside the check.
    const absent = (digest: string): void => { row.read++; refuse(null, digest, '存储列出了这条记录，读取时没有返回它'); };
    const judge = async (record: StoredRecord): Promise<void> => {
      if (record.schema !== check.schema) { row.outside++; return; }
      row.read++;
      const shape = await shapeOf(record, options);
      if (shape !== null) { refuse(record.id, record.digest, shape); return; }
      if (record.stored_body !== undefined || (check.kind === 'result_summary' && !ResultSummaryBody.safeParse(record.body).success)) row.converted++;
      else row.current++;
    };
    for await (const digests of await recordsOf(store, check.kind, options.signal)) {
      for (let at = 0; at < digests.length; at += BATCH) {
        const batch = digests.slice(at, at + BATCH);
        try {
          const found = await store.getMany(batch);
          for (const digest of batch) { const record = found.get(digest); if (record === undefined) absent(digest); else await judge(record); }
        } catch {
          // One refusal fails the whole batch: read them one by one, so that each refusal is named and the rest are still counted.
          for (const digest of batch) {
            try { const record = await store.get(digest); if (record === null) absent(digest); else await judge(record); } catch (error) { const found = refusalOf(error); row.read++; refuse(found.id, found.digest ?? digest, found.reason); }
          }
        }
      }
    }
  }
  return { counts, refusals, refused };
}

/** Null when the record has the current shape; else why not. */
async function shapeOf(record: StoredRecord, options: ShapeOptions): Promise<string | null> {
  switch (record.kind) {
    case 'run': { const parsed = RunRecord.safeParse(record.body); return parsed.success ? null : shapeProblem(parsed.error); }
    case 'submission': { const parsed = Submission.safeParse(record.body); return parsed.success ? null : shapeProblem(parsed.error); }
    case 'validation_result': { const parsed = StoredValidationResult.safeParse(record.body); return parsed.success ? null : shapeProblem(parsed.error); }
    case 'claim': { const parsed = Claim.safeParse(record.body); return parsed.success ? null : shapeProblem(parsed.error); }
    case 'result_summary': {
      const parsed = ResultSummaryBody.safeParse(record.body);
      if (parsed.success) return null;
      // The older shape is not converted: a summary is a projection, and a reader whose summary is not in the current shape reads the result.
      const body = record.body as { run?: unknown; result?: unknown };
      if (options.recompute === undefined || typeof body?.run !== 'string' || typeof body?.result !== 'string') return shapeProblem(parsed.error);
      return (await options.recompute(body.run, body.result)) === null ? '摘要不是现行形状，它的结果也读不出来，没有东西可以重算' : null;
    }
    default: return null;
  }
}
