// What the records hold about the reads of a business system: every read that reached planning wrote its read-manifest@1
// (kind action, index connectors.resource) with its start, end and result. The console shows, per resource, how many reads
// started in a window, how they ended and how long the completed ones took, computed from those records alone; nothing is
// kept for it. A resource with more reads in the window than the scan limit says so: its numbers are then lower bounds.
import { ACTION_RESULT, isActionResult, type ActionResult } from '../../contracts/generated/vocabulary.ts';
import type { Page, RecordStore, StoredRecord } from '../records/api.ts';

export const STATISTICS_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Read manifests examined per resource at most. */
export const STATISTICS_SCAN_LIMIT = 2000;
const PAGE = 500;
/** Reads that end together may be stored in either order: the scan goes this far past the window before it stops. */
const ORDER_SLACK_MS = 5 * 60 * 1000;

export interface ReadStatistics {
  resource: string;
  /** The window: reads that started from `since` up to `until`. */
  since: string;
  until: string;
  reads: number;
  /** How the reads ended (the B05 action result of each manifest). */
  results: Record<ActionResult, number>;
  /** Median and longest time from start to end of the completed reads, in milliseconds; null without one. */
  median_ms: number | null;
  slowest_ms: number | null;
  /** When the newest read in the window started. */
  last_at: string | null;
  /** True when the window held more reads than were examined: the numbers are lower bounds. */
  partial: boolean;
}

interface ManifestTimes {
  started_at?: unknown;
  ended_at?: unknown;
  result?: unknown;
}

/** The reads of each resource that started in the `windowMs` before `now`, newest manifests first. */
export async function readStatistics(
  store: Pick<RecordStore, 'find'> & Partial<Pick<RecordStore, 'findBatch'>>,
  resources: readonly string[],
  now: Date,
  windowMs = STATISTICS_WINDOW_MS,
  limit = STATISTICS_SCAN_LIMIT,
): Promise<ReadStatistics[]> {
  const until = now.getTime(), since = until - windowMs;
  const states = resources.map((resource) => ({
    resource,
    results: Object.fromEntries(ACTION_RESULT.map((r) => [r, 0])) as Record<ActionResult, number>,
    durations: [] as number[],
    reads: 0, examined: 0, last: null as number | null, partial: false, done: false, cursor: null as string | null,
  }));
  const apply = (s: typeof states[number], items: readonly ManifestTimes[]) => {
    for (const body of items) {
      const started = typeof body.started_at === 'string' ? Date.parse(body.started_at) : Number.NaN;
      const ended = typeof body.ended_at === 'string' ? Date.parse(body.ended_at) : Number.NaN;
      // Manifests are written when a read ends, so the newest first are the latest to end: one well before the window closes the scan.
      if (Number.isFinite(ended) && ended < since - ORDER_SLACK_MS) { s.done = true; return; }
      if (s.examined >= limit) { s.partial = true; s.done = true; return; }
      s.examined += 1;
      if (!Number.isFinite(started) || started < since || started > until) continue;
      s.reads += 1;
      if (isActionResult(body.result)) s.results[body.result] += 1;
      if (body.result === 'completed' && Number.isFinite(ended) && ended >= started) s.durations.push(ended - started);
      if (s.last === null || started > s.last) s.last = started;
    }
  };
  for (let active = states; active.length; active = states.filter((s) => !s.done)) {
    const queries = active.map((s) => ({ key: 'connectors.resource', value: s.resource, kind: 'action' as const, newestFirst: true, limit: PAGE, cursor: s.cursor }));
    const pages: Page<StoredRecord<ManifestTimes>>[] = store.findBatch ? await store.findBatch<ManifestTimes>(queries) : [await store.find<ManifestTimes>(queries[0])];
    pages.forEach((p, i) => {
      apply(active[i], p.items.map((r) => r.body));
      if (!active[i].done && p.next === null) active[i].done = true;
      else active[i].cursor = p.next;
    });
  }
  const sinceIso = new Date(since).toISOString(), untilIso = new Date(until).toISOString();
  return states.map((s) => {
    const n = s.durations.sort((a, b) => a - b).length;
    return {
      resource: s.resource, since: sinceIso, until: untilIso, reads: s.reads, results: s.results,
      median_ms: n === 0 ? null : n % 2 === 1 ? s.durations[(n - 1) / 2] : Math.round((s.durations[n / 2 - 1] + s.durations[n / 2]) / 2),
      slowest_ms: n === 0 ? null : s.durations[n - 1],
      last_at: s.last === null ? null : new Date(s.last).toISOString(),
      partial: s.partial,
    };
  });
}
