// One piece of work as a reader sees it: the runs one member started with one workflow, on the same items, with the same
// inputs and the same start parameters. This is worked out when a page is read, from the runs and statistics the page already
// holds, and nothing is written to any run. Runs that share no item, or were given other inputs, or were asked to do something
// else with them, are separate pieces of work, so two mind maps compiled with one workflow stay apart even when both number
// their items alike, and so do a search and a booking against one inventory.
import type { SourceBinding } from '../../../contracts/src/run.ts';
import { canonicalize } from '../../records/api.ts';
import { subjectIdentities } from '../../runs/api.ts';
import { count } from './numbers.ts';
import { requestTotals, type RequestGroup } from './requests.ts';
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

/** How runs become tasks and what a task's figures count, in the words every page that lists tasks says it with. */
export const TASK_RULE = '同一成员用同一工作流，以同样的输入和启动参数对同一批条目多次运行，算一个任务；每个条目按已读到的运行里开始得最晚、且提交了结果的那次运行计，已放弃或尚未提交的运行不改变已有的结果';

/** What a row says of a task that may have runs the page did not read: the page holds the newest runs only, so the task may reach beyond them. */
export const NOT_READ = '更早的运行未读取';

/** How many runs a task has as far as a page read: all of them when it read every run, at least so many when it read only the newest. */
export const runsText = (runs: number, cut: boolean): string => `${cut ? '至少运行' : '共运行'} ${count(runs)} 次`;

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

/** The runs whose figures count: the current runs of every piece of work. */
export function currentRuns(works: readonly Work[]): Set<string> {
  return new Set(works.flatMap((work) => work.current.map((task) => task.run.run)));
}

/**
 * What a piece of work still owes: its undecided requirements, which follow the items (those of the current runs), and the
 * kinds of request waiting on any run of it (the groups of requests.ts, each counted once however many of the runs put it).
 * A request waits until the engine closes it, whichever run later handed in over the same items: the engine answers only
 * the continuation requests of the run a revision names as its predecessor and leaves the others open, even on a run that
 * was superseded (hub/runs/engine/README.md, Supersession). The page reads the waiting requests of every run it holds and
 * leaves it to the engine to say which are closed. `requests` is the number of kinds of request and `rows` the number of
 * requests they are on the runs of this work (a kind asked of three recipients is one of the first and three of the second).
 * `elsewhere` says that some of what is owed lies on a run other than the one the work speaks by, so a row that opens that
 * run alone would not show it.
 */
export function owedOf(work: Work, groups: readonly RequestGroup[]): { pending: number; requests: number; rows: number; elsewhere: boolean } {
  const lead = work.lead.run.run, runs = new Set(work.rounds.map((task) => task.run.run));
  const { kinds, rows } = requestTotals(groups, runs);
  return {
    pending: work.pending,
    requests: kinds,
    rows,
    elsewhere: work.current.some((task) => task !== work.lead && task.pending > 0) || groups.some((group) => group.runs.some((run) => run !== lead && runs.has(run))),
  };
}
