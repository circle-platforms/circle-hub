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

/** The index entry of a run that says in which hour (UTC) its deadline is, and its value; a run stored without a deadline has none. */
export const RUN_DUE = 'runs.due';
const NO_DEADLINE = 'none';
export const dueHour = (run: Pick<RunRecord, 'submission_due'>): string => run.submission_due?.slice(0, 'YYYY-MM-DDTHH'.length) ?? NO_DEADLINE;

/** So many runs are read at once to give them the entry. */
const INDEXED_AT_ONCE = 200;
/** Gives the runs that were stored before there was this entry theirs. They are read for it once; a check after that reads none of them. */
async function indexDeadlines(store: RecordsKit['store'], tx: Transaction): Promise<void> {
  const packs = await store.indexValues({ kind: 'run', key: 'runs.pack' }, tx);
  for (let read = INDEXED_AT_ONCE, added = 1; read === INDEXED_AT_ONCE && added > 0;) {
    const rows = await store.findLacking!<RunRecord>({ kind: 'run', key: 'runs.pack', values: packs, lacking: RUN_DUE, limit: INDEXED_AT_ONCE }, tx);
    read = rows.length; added = 0;
    for (const row of rows) added += await store.addIndex!(row.digest, [{ key: RUN_DUE, value: dueHour(row.body) }], tx);
  }
}

/** The runs that a compile can still go on with: those whose deadline has not passed, and those with a job on the devices. A run past its deadline is not read (it carried all its cases, and there are thousands). */
async function openRuns(store: RecordsKit['store'], dispatched: readonly string[], now: Date, tx: Transaction): Promise<Array<StoredRecord<RunRecord>>> {
  await indexDeadlines(store, tx);
  const thisHour = dueHour({ submission_due: now.toISOString() });
  const hours = (await store.indexValues({ kind: 'run', key: RUN_DUE }, tx)).filter((hour) => hour !== NO_DEADLINE && hour >= thisHour);
  const rows = [
    ...(hours.length ? await store.findMany<RunRecord>({ kind: 'run', key: RUN_DUE, values: hours }, tx) : []),
    ...(dispatched.length ? (await store.findFirstMany<RunRecord>({ kind: 'run', key: 'runs.id', values: dispatched }, tx)).values() : []),
  ];
  return [...new Map(rows.map((row) => [row.body.run, row])).values()].sort((a, b) => Date.parse(b.body.started_at) - Date.parse(a.body.started_at));
}

function isTeamRun(run: RunRecord): boolean {
  return !run.pack_space || run.pack_space === 'team';
}

const packIdOf = (run: RunRecord): string => run.pack.slice(0, run.pack.lastIndexOf('@'));

function runUsesTeamPack(run: RunRecord, packId: string, kind: PackKind, currentDigest: string | null): boolean {
  if (isTeamRun(run) && packIdOf(run) === packId) return true;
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
  // asked before anything about the run is read (its results, its actions, its successors), because a check meets every old run that
  // had used the pack.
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
  // Runs opened one after another behind the same run (the batches of a compile, then the plan run that takes the whole of it further) go on
  // with the last of them. One before it that was never handed in is left behind: nine such runs had to be given up by hand before two publications.
  if (run.body.predecessor !== undefined && run.body.predecessor !== null) {
    const beside = await allPages((cursor) => store.find<RunRecord>({ kind: 'run', key: 'runs.predecessor', value: run.body.predecessor!, limit: 100, cursor }, tx));
    if (beside.some(({ body }) => body.run !== run.body.run && packIdOf(body) === packIdOf(run.body) && Date.parse(body.started_at) > Date.parse(run.body.started_at))) return false;
  }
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
  // A run names its workflow, the skills it locked and the product pack it froze, and no system pack: no compile can be found for one.
  if (kind === 'system') return null;
  for (const candidate of await openRuns(records.store, [...dispatchActive.keys()], now, tx)) {
    if (!runUsesTeamPack(candidate.body, packId, kind, currentDigest)) continue;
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
