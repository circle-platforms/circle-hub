import { RUN_HISTORY_MAX_RUNS, type RunHistoryExport, type RunRecord } from '../../../contracts/src/run.ts';
import type { Principal, StoredRecord } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { exportedJobsWithEnd } from './dispatch-results.ts';
import { runReadableBy } from './grounds.ts';
import { INDEX } from './store.ts';

export const HISTORY_SCAN_RUNS = 512;
export const HISTORY_SCAN_BATCH = 32;
/** How many verifications of the subject are looked at for what the latest ones do not have: where every case is verified in a run of its own, a round of a compile is as many runs as it has cases. */
export const HISTORY_COVER_RUNS = 96;

export function mayExport(user: Pick<Principal, 'id' | 'role'>, run: Pick<RunRecord, 'runner'>): boolean {
  return user.role === 'admin' || run.runner === user.id;
}

export function subjectIdentities(run: Pick<RunRecord, 'sources'>): string[] {
  const identities = new Set<string>();
  for (const source of run.sources ?? []) if (source.role === 'subject') identities.add(source.external === undefined ? source.reference : source.external.split('@')[0]);
  return [...identities].sort();
}

/** Which verifications are listed, asked newest first: the latest `limit`, and of the ones before them each that has an item, or a pass of an item, not listed yet. */
export function historyPick(limit: number): (rows: ReadonlyArray<{ item: string; verdict: string }>) => boolean {
  const seen = new Set<string>(), passed = new Set<string>();
  let taken = 0;
  return (rows) => {
    if (taken >= limit && !rows.some((row) => !seen.has(row.item) || (row.verdict === 'pass' && !passed.has(row.item)))) return false;
    taken++;
    for (const row of rows) { seen.add(row.item); if (row.verdict === 'pass') passed.add(row.item); }
    return true;
  };
}

export function historyLimit(limit: number | undefined): number {
  return limit === undefined || !Number.isInteger(limit) ? RUN_HISTORY_MAX_RUNS : Math.max(1, Math.min(RUN_HISTORY_MAX_RUNS, limit));
}

export async function exportHistoryOf(ctx: EngineContext, user: Principal, stored: StoredRecord<RunRecord>, options: { limit?: number } = {}): Promise<RunHistoryExport> {
  const limit = historyLimit(options.limit), subjects = subjectIdentities(stored.body);
  const answer = (runs: RunHistoryExport['runs'], complete: boolean): RunHistoryExport => ({ schema: 'run-history@1', run: stored.body.run, subjects, limit, complete, runs });
  const reservations = subjects.length > 0 ? await ctx.deps.dispatch?.reservations?.() : undefined;
  if (!reservations) return answer([], true);
  const dispatched: string[] = [];
  for (const [run, bindings] of reservations) if (run !== stored.body.run && bindings.some((binding) => binding.input?.run === run)) dispatched.push(run);
  dispatched.reverse();
  const within = dispatched.slice(0, HISTORY_SCAN_RUNS), store = ctx.deps.records.store;
  const runs: Array<RunHistoryExport['runs'][number] & { ended: string }> = [], takes = historyPick(limit);
  let looked = 0;
  scan: for (let at = 0; at < within.length; at += HISTORY_SCAN_BATCH) {
    const ids = within.slice(at, at + HISTORY_SCAN_BATCH);
    const read = new Map((await store.findMany<RunRecord>({ kind: 'run', key: INDEX.runId, values: ids })).map((record) => [record.body.run, record.body]));
    for (const id of ids) {
      const candidate = read.get(id);
      if (!candidate || !mayExport(user, candidate) || !subjectIdentities(candidate).some((identity) => subjects.includes(identity))) continue;
      if (!await runReadableBy(ctx, user, candidate)) continue;
      const jobs = (await exportedJobsWithEnd(ctx, id, user, reservations)).filter(({ exported: job }) => job.verification_run === id && job.ended === 'done' && job.outcome === 'effective');
      if (!jobs.length) continue;
      looked++;
      if (takes(jobs.flatMap(({ exported: job }) => job.rows ?? []))) runs.push({
        run: id, started_at: candidate.started_at, build: candidate.build ?? null,
        jobs: jobs.map(({ exported: job, ended_at }) => ({ job: job.job, plan_run: job.plan_run || null, ended_at, outcome: 'effective' as const, rows: job.rows ? job.rows.map((row) => ({ item: row.item, verdict: row.verdict })) : null })),
        ended: jobs.map(({ ended_at }) => ended_at ?? '').sort().at(-1) || candidate.started_at,
      });
      if (looked >= HISTORY_COVER_RUNS) break scan;
    }
  }
  runs.sort((a, b) => a.ended < b.ended ? 1 : a.ended > b.ended ? -1 : a.started_at < b.started_at ? 1 : a.started_at > b.started_at ? -1 : 0);
  return answer(runs.map(({ ended: _ended, ...run }) => run), looked < HISTORY_COVER_RUNS && dispatched.length <= HISTORY_SCAN_RUNS);
}
