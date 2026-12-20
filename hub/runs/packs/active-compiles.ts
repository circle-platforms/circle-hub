// Detects active team-pack compilations or unfinished/frozen dispatch jobs before overwriting a published pack.
import type { PackKind } from '../../../contracts/generated/vocabulary.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import type { ValidationResult } from '../../../contracts/src/validation.ts';
import { activeDispatchRuns } from '../../dispatch/api.ts';
import type { ActionBody, Page, RecordsKit, StoredRecord, Transaction } from '../../records/api.ts';

export interface ActiveCompile {
  run: string;
  runnerId: string | null;
  runnerName: string;
  startedAt: string;
  /** The run was started under leases of its own lineage (a booked test environment), and one of them is still held. */
  booked: boolean;
  /** The run's submission deadline. */
  due: string | null;
}

/** True while one of these lease rows is still held by the run that held it when the compile was started. */
export type HeldLeases = (rows: ReadonlyArray<{ key: string; run: string }>) => Promise<boolean>;

/** The lease rows a run was started under that its own lineage held (a booked test environment); empty for a run without one. */
export function ownLeaseRows(run: RunRecord): Array<{ key: string; run: string }> {
  return (run.lease_context ?? []).flatMap((row) => (row.mine === true && typeof row.run === 'string' ? [{ key: row.key, run: row.run }] : []));
}

export async function allPages<T>(fetch: (cursor: string | null) => Promise<Page<T>>): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<T> = await fetch(cursor);
    out.push(...page.items);
    cursor = page.next;
  } while (cursor !== null);
  return out;
}

function isTeamRun(run: RunRecord): boolean {
  return !run.pack_space || run.pack_space === 'team';
}

function runUsesTeamPack(run: RunRecord, packId: string, kind: PackKind, currentDigest: string | null): boolean {
  if (isTeamRun(run) && run.pack.slice(0, run.pack.lastIndexOf('@')) === packId) return true;
  if (kind === 'skill' && run.skills?.some((skill) => (!skill.space || skill.space === 'team') && skill.pack === packId)) return true;
  if (kind === 'product' && currentDigest !== null && run.product_pack_digest === currentDigest) return true;
  return false;
}

async function runIsActive(
  store: RecordsKit['store'],
  run: StoredRecord<RunRecord>,
  dispatchActive: ReadonlyMap<string, string[]>,
  now: Date,
  tx: Transaction,
  heldLeases?: HeldLeases,
): Promise<boolean> {
  if (dispatchActive.has(run.body.run)) return true;
  // A run past its submission deadline is not active whatever else is recorded of it, and the deadline is in the record at hand: it is
  // asked before anything about the run is read. The load of 41 packs took 76 minutes (2026-12-20); each of its checks read the
  // records (results, actions, successors) of every old run that had used the pack.
  // Historical RunRecord fixtures without submission_due cannot represent active live compiles without an open dispatch job.
  if (run.body.submission_due === undefined || Date.parse(run.body.submission_due) <= now.getTime()) return false;
  const results = await allPages((cursor) =>
    store.find<ValidationResult>({ kind: 'validation_result', key: 'runs.result.run', value: run.body.run, newestFirst: true, limit: 50, cursor }, tx),
  );
  if (results.some((row) => row.body.acceptance === 'accepted')) return false;
  const actions = await allPages((cursor) =>
    store.find<ActionBody>({ kind: 'action', key: 'runs.action.run', value: run.body.run, limit: 100, cursor }, tx),
  );
  if (actions.some((action) => action.body.component === 'runs@1' && action.body.detail.run_disposition === 'abandon')) return false;
  const successors = await store.find<RunRecord>({ kind: 'run', key: 'runs.predecessor', value: run.body.run, limit: 1 }, tx);
  if (successors.items.length > 0) return false;
  // A run started under a booking goes on only while that booking stands. Once every lease row of its own lineage is
  // released it cannot reach its test environment again, so it is over, whatever its deadline says: a compile that
  // stopped (and released its environment) must not keep the fixed pack from being published (decision 204).
  const own = ownLeaseRows(run.body);
  if (own.length > 0 && heldLeases !== undefined && !(await heldLeases(own))) return false;
  return true;
}

export async function findActiveCompile(
  records: Pick<RecordsKit, 'store' | 'principals'>,
  packId: string,
  kind: PackKind,
  currentDigest: string | null,
  now: Date,
  tx: Transaction,
  heldLeases?: HeldLeases,
): Promise<ActiveCompile | null> {
  const dispatchActive = await activeDispatchRuns(records.store, tx);
  const seen = new Map<string, StoredRecord<RunRecord>>();
  const direct = await allPages((cursor) =>
    records.store.find<RunRecord>({ kind: 'run', key: 'runs.pack', value: packId, newestFirst: true, limit: 500, cursor }, tx),
  );
  for (const row of direct) {
    if (isTeamRun(row.body) && !seen.has(row.body.run)) seen.set(row.body.run, row);
  }
  // A run names its workflow (read above through the index), the skills it locked and the product pack it froze, and no system pack:
  // listing every run for a system pack can find no compile.
  if (kind !== 'workflow' && kind !== 'system') {
    const allRuns = await allPages((cursor) => records.store.list<RunRecord>({ kind: 'run', newestFirst: true, limit: 500, cursor }, tx));
    for (const row of allRuns) {
      if (!seen.has(row.body.run) && runUsesTeamPack(row.body, packId, kind, currentDigest)) seen.set(row.body.run, row);
    }
  }
  for (const candidate of seen.values()) {
    if (!(await runIsActive(records.store, candidate, dispatchActive, now, tx, heldLeases))) continue;
    const runnerId = candidate.body.runner ?? candidate.body.configurer ?? null;
    const account = runnerId ? await records.principals.get(runnerId) : null;
    return {
      run: candidate.body.run,
      runnerId,
      runnerName: account?.name ?? runnerId ?? 'Hub 自动运行',
      startedAt: candidate.body.started_at,
      booked: ownLeaseRows(candidate.body).length > 0,
      due: candidate.body.submission_due ?? null,
    };
  }
  return null;
}
