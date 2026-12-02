// One piece of work as a reader sees it: the runs one member started with one workflow on the same items of the same
// subject. This is worked out when a page is read, from the runs and statistics the page already holds, and nothing is
// written to any run. Runs that share no item, or work on another subject, are separate pieces of work, so two mind maps
// compiled with one workflow stay apart even when both number their items alike.
import { canonicalize } from '../../records/api.ts';
import { subjectIdentities } from '../../runs/api.ts';
import type { RequestGroup } from './requests.ts';
import { packIdOf, type TaskRow } from './tasks.ts';

export interface Work {
  /** Every run of the work, newest first. */
  rounds: TaskRow[];
  /**
   * The runs the figures of the work count, newest first: for each item the newest run that handed in a result, and a
   * newer run still open on it.
   */
  current: TaskRow[];
  /** The run the work speaks by, one of the current: the newest that was not abandoned, or the newest when all were. */
  lead: TaskRow;
  /** How many items the work counts by each run: the items that run is the newest result of. */
  holds: ReadonlyMap<string, number>;
  /** The distinct items of all rounds. */
  items: number;
  /** The items whose newest result is a completed run with every item delivered. A run that delivered only some of its items counts none. */
  delivered: number;
  /**
   * Undecided requirements of the current runs. The statistics of a run count its requirements together, so a run that
   * still holds only some of its items counts all it has.
   */
  pending: number;
}

/** How runs become tasks and what a task's figures count, in the words every page that lists tasks says it with. */
export const TASK_RULE = '同一成员用同一工作流对同一来源的同一批条目多次运行，算一个任务；每个条目按最新一次交回结果的运行计，已放弃或尚未提交的运行不改变已有的结果';

const startedAt = (task: TaskRow): number => Date.parse(task.run.started_at);
const delivered = (task: TaskRow): boolean => task.statistics?.phase === 'completed' && task.statistics.disposition === 'accepted';
/** A result was handed in and stands until a later one is: a run that only started, or was abandoned, takes no item from it. */
const handedIn = (task: TaskRow): boolean => task.phase === 'completed' || task.phase === 'held';
const notAbandoned = (task: TaskRow): boolean => task.phase !== 'abandoned';

/**
 * What a run works on: the sources bound as its subject (an external object whatever its revision, or the uploaded bytes),
 * and for a run that binds none the parameters it was started with. An item id is unique within one run only, so the same
 * id under another subject is another item.
 */
function subjectOf(run: TaskRow['run']): string {
  const subjects = subjectIdentities(run);
  return subjects.length ? JSON.stringify(subjects) : canonicalize(run.parameters ?? {});
}

/** The pieces of work among these runs, the one with the newest run first. */
export function worksOf(tasks: readonly TaskRow[]): Work[] {
  const ordered = [...tasks].sort((a, b) => startedAt(b) - startedAt(a));
  // Runs of one member and one workflow that share an item of one subject are one piece of work (union by item).
  const parent = ordered.map((_, index) => index);
  const find = (index: number): number => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
  const owners = ordered.map(({ run }) => JSON.stringify([run.runner ?? 'host:' + run.host, run.pack_space ?? 'team', packIdOf(run.pack)]));
  const holder = new Map<string, number>(), at = new Map<string, number>();
  ordered.forEach((task, index) => {
    const run = task.run, subject = subjectOf(run);
    at.set(run.run, index);
    // A run without items stands for itself: nothing says it repeats another.
    for (const item of run.items) {
      const key = JSON.stringify([owners[index], subject, item.id]), first = holder.get(key);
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
 * What a piece of work still owes: its undecided requirements and the kinds of request waiting on its current runs (the
 * groups of requests.ts, each counted once however many of the runs put it). `elsewhere` says that some of it lies on a
 * run other than the one the work speaks by, so a row that opens that run alone would not show it.
 */
export function owedOf(work: Work, groups: readonly RequestGroup[]): { pending: number; requests: number; elsewhere: boolean } {
  const lead = work.lead.run.run, runs = new Set(work.current.map((task) => task.run.run));
  const waiting = groups.filter((group) => group.runs.some((run) => runs.has(run)));
  return {
    pending: work.pending,
    requests: waiting.length,
    elsewhere: work.current.some((task) => task !== work.lead && task.pending > 0) || waiting.some((group) => !group.runs.includes(lead)),
  };
}
