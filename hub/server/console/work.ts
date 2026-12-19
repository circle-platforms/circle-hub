// One piece of work as a reader sees it: the runs one member started with one workflow, on the same items, with the same
// inputs and the same start parameters. This is worked out when a page is read, from the runs and statistics the page already
// holds, and nothing is written to any run. Runs that share no item, or were given other inputs, or were asked to do something
// else with them, are separate pieces of work, so two mind maps compiled with one workflow stay apart even when both number
// their items alike, and so do a search and a booking against one inventory.
import type { SourceBinding } from '../../../contracts/src/run.ts';
import { canonicalize } from '../../records/api.ts';
import { subjectIdentities } from '../../runs/api.ts';
import { packIdOf, type TaskRow } from './tasks.ts';

export interface Work {
  /** Every run of the work the page read, newest first by start time. */
  rounds: TaskRow[];
  /**
   * The runs the figures of the work count, newest first: for each item the run among those read that started last and
   * handed in a result, and a newer run still open on it.
   */
  current: TaskRow[];
  /** The run the work speaks by, one of the current: the one that started last and was not abandoned, or the last when all were. */
  lead: TaskRow;
  /** How many items the work counts by each run: the items that run is the standing result of, the last to hand in among the runs read. */
  holds: ReadonlyMap<string, number>;
  /** The distinct items of all rounds. */
  items: number;
  /** The items whose standing result, the last to hand in among the runs read, is a completed run with every item delivered. A run that delivered only some of its items counts none. */
  delivered: number;
  /**
   * Undecided requirements of the current runs. The statistics of a run count its requirements together, so a run that
   * still holds only some of its items counts all it has.
   */
  pending: number;
}

/** A run as a row whose statistics nobody read: enough to tell pieces of work apart and count them. */
export const unread = (run: TaskRow['run']): TaskRow => ({ run, statistics: null, phase: null, pending: 0 });

const startedAt = (task: TaskRow): number => Date.parse(task.run.started_at);
const delivered = (task: TaskRow): boolean => task.statistics?.phase === 'completed' && task.statistics.disposition === 'accepted';
/** A result was handed in and stands until a later one is: a run that only started, or was abandoned, takes no item from it. */
const handedIn = (task: TaskRow): boolean => task.phase === 'completed' || task.phase === 'held';
const notAbandoned = (task: TaskRow): boolean => task.phase !== 'abandoned';

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * What a run was asked to do, and with what: the identity of every source it binds as an input, whatever role the workflow
 * gives the slot (the document judged, the declaration reviewed, the inventory a booking reads), and the parameters it was
 * started with, which are only those the workflow declares. An item id is unique within one run only, so the same id over
 * another input is another item, and the same input asked another way (a search, a booking) is another piece of work.
 *
 * An input is named as a subject is named everywhere (subjectIdentities of the runs package: an external object whatever its
 * revision, uploaded bytes by their reference). That function reads the sources whose role is subject, so each input is handed
 * to it as one, slot by slot. A source the pack bound itself (an expected source) carries no slot and is not an input.
 */
function askedOf(run: TaskRow['run']): string {
  const slots = new Map<string, SourceBinding[]>();
  for (const source of run.sources ?? []) {
    if (source.slot === undefined && source.role !== 'subject') continue;
    const slot = source.slot ?? '', held = slots.get(slot);
    if (held) held.push(source); else slots.set(slot, [source]);
  }
  const inputs = [...slots].map(([slot, sources]) => [slot, subjectIdentities({ sources: sources.map((source) => ({ ...source, role: 'subject' as const })) })] as const).sort(([a], [b]) => compare(a, b));
  // An input bound after the start is the run it reads again at every evaluation: the run names it, not a record.
  const late = (run.late_inputs ?? []).map((row) => [row.slot, row.run] as const).sort(([a], [b]) => compare(a, b));
  return canonicalize({ inputs, late, parameters: run.parameters ?? {} });
}

/** The pieces of work among these runs, the one with the newest run first. */
export function worksOf(tasks: readonly TaskRow[]): Work[] {
  const ordered = [...tasks].sort((a, b) => startedAt(b) - startedAt(a));
  // Runs of one member and one workflow that share an item, asked the same of the same inputs, are one piece of work (union by item).
  const parent = ordered.map((_, index) => index);
  const find = (index: number): number => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
  const owners = ordered.map(({ run }) => JSON.stringify([run.runner ?? 'host:' + run.host, run.pack_space ?? 'team', packIdOf(run.pack)]));
  const holder = new Map<string, number>(), at = new Map<string, number>();
  ordered.forEach((task, index) => {
    const run = task.run, asked = askedOf(run);
    at.set(run.run, index);
    // A run without items stands for itself: nothing says it repeats another.
    for (const item of run.items) {
      const key = JSON.stringify([owners[index], asked, item.id]), first = holder.get(key);
      if (first === undefined) holder.set(key, index); else parent[find(index)] = find(first);
    }
  });
  // A run that names an earlier one as its predecessor revises it: one piece of work when the same member ran the same
  // workflow on an item of it, also after the subject was uploaded again with other bytes.
  ordered.forEach((task, index) => {
    const before = task.run.predecessor === undefined ? undefined : at.get(task.run.predecessor);
    if (before === undefined || owners[before] !== owners[index]) return;
    const earlier = new Set(ordered[before].run.items.map((item) => item.id));
    if (task.run.items.some((item) => earlier.has(item.id))) parent[find(index)] = find(before);
  });
  const groups = new Map<number, TaskRow[]>();
  ordered.forEach((task, index) => { const root = find(index), rows = groups.get(root); if (rows) rows.push(task); else groups.set(root, [task]); });
  return [...groups.values()].map((rounds) => {
    const byItem = new Map<string, TaskRow[]>();
    for (const task of rounds) for (const item of task.run.items) { const rows = byItem.get(item.id); if (rows) rows.push(task); else byItem.set(item.id, [task]); }
    const holders: TaskRow[] = [], counted = new Set<TaskRow>();
    for (const runs of byItem.values()) {
      // The run open on the item now, and the run whose result stands for it: the same run once the open one handed in.
      const front = runs.find(notAbandoned) ?? runs[0], standing = runs.find(handedIn) ?? front;
      holders.push(standing); counted.add(standing); counted.add(front);
    }
    const current = counted.size ? rounds.filter((task) => counted.has(task)) : [rounds[0]];
    const holds = new Map<string, number>();
    for (const task of holders) holds.set(task.run.run, (holds.get(task.run.run) ?? 0) + 1);
    return {
      rounds,
      current,
      lead: rounds.find(notAbandoned) ?? rounds[0],
      holds,
      items: byItem.size,
      delivered: holders.filter(delivered).length,
      pending: current.reduce((sum, task) => sum + task.pending, 0),
    };
  }).sort((a, b) => startedAt(b.rounds[0]) - startedAt(a.rounds[0]));
}

/** What counts as one task, for the pages that list them. */
export const TASK_DEFINITION = '一次会话里做的一项工作算一个任务。在同一次会话里对同样的内容重做，仍是这个任务；换一次会话重做，算另一个任务。';

/**
 * The tasks of these runs: each piece of work one client session created, the newest first. A run the Hub recorded no session for
 * belongs with the runs it names as its predecessors, and with no other: nothing says which conversation it was started in.
 */
export function tasksOf(rows: readonly TaskRow[]): Work[] {
  const known = new Map(rows.map((row) => [row.run.run, row.run]));
  const origin = (run: TaskRow['run']): string => {
    if (run.session !== undefined) return JSON.stringify([run.runner ?? run.host, run.session]);
    const seen = new Set([run.run]);
    let first = run;
    for (;;) {
      const before = first.predecessor === undefined ? undefined : known.get(first.predecessor);
      if (before === undefined || before.session !== undefined || seen.has(before.run)) return first.run;
      seen.add(before.run);
      first = before;
    }
  };
  return [...Map.groupBy(rows, (row) => origin(row.run)).values()].flatMap(worksOf).sort((a, b) => startedAt(b.rounds[0]) - startedAt(a.rounds[0]));
}

/** The runs whose figures count: the current runs of every piece of work. */
export function currentRuns(works: readonly Work[]): Set<string> {
  return new Set(works.flatMap((work) => work.current.map((task) => task.run.run)));
}
