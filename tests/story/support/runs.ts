// What holds of the runs of a launch in whatever parts its batches went to the devices. Since 3.43.0 a batch that lacks only its last cases goes to free devices at once, and those run after it, so one round of a batch is one run or two by
// how fast its writers are, and a batch that never was on the devices as a whole runs so before all cases run in one workbook. The list of the runs of a launch is therefore no fact of the compile. What each run holds is:
//
// - As long as cases of a batch have not passed, a run holds cases of that one batch that have not passed, and none that has.
// - A run of cases that have passed holds all that is left of their batch. A batch runs like that until it has passed as a whole once, and then no more.
// - When every batch has, all cases run in one workbook until they have passed there once. That run is the last one, and its file is what is delivered (decision 403).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { DeviceRun, FlowRun } from './flow.ts';

export interface RunsOf {
  /** The cases of each batch, with those that are set down on the way. */
  batches: ReadonlyArray<readonly string[]>;
  /** The cases that are delivered. */
  delivered: readonly string[];
  /** How many runs of all cases there are. Each but the last has a case that fails. */
  together?: number;
  /** The cases that had passed before this launch. */
  passed?: readonly string[];
}
/** The batches of a compile, as the Hub cut them when it was opened. */
export const batchesOf = (folder: string): string[][] => (JSON.parse(readFileSync(join(folder, 'open-compile.json'), 'utf8')) as { batches: Array<{ cases: string[] }> }).batches.map((one) => one.cases);
/** One workbook of a compile: the folder of its merge below the work folder, the plan run of its round, the run its plans were judged in, and its own. What is left of a round that has begun goes in a plan run of its own (reopen-<n>). */
export interface MergeOf { dir: string; batch: number; plan_run: string; batch_plan_run: string; merge_run: string }
/** The merges of the rounds of a compile, and of its delivery runs (deliver-<n>). */
export const mergesOf = (folder: string): MergeOf[] => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => /^(?:(?:rework|reopen|renew|deliver)-\d+\/)?merge-[^/]+\/open-merge\.json$/.test(path) && existsSync(join(folder, path)))
  .sort().map((path) => ({ ...JSON.parse(readFileSync(join(folder, path), 'utf8')) as Omit<MergeOf, 'dir'>, dir: dirname(path) }));
const same = (one: readonly string[], other: readonly string[]): boolean => [...one].sort().join() === [...other].sort().join();

export function assertRuns(runs: readonly DeviceRun[], { batches, delivered, together = 1, passed = [] }: RunsOf): void {
  const shown = ' (the runs: ' + runs.map((run) => run.ids.length + (run.failed.length ? ' with ' + run.failed.length + ' failed' : '')).join(', ') + ')';
  const all = runs.slice(-together), before = runs.slice(0, -together), good = new Set(passed);
  assert.deepEqual(all.map((run) => [same(run.ids, delivered), run.failed.length > 0]), Array.from({ length: together }, (_, at) => [true, at < together - 1]), 'the launch ends with ' + together + ' runs of all cases, and only the last of them passes' + shown);
  assert.ok(before.every((run) => batches.some((batch) => run.ids.every((id) => batch.includes(id)))), 'a run before them holds cases of one batch' + shown);
  for (const [at, batch] of batches.entries()) {
    const kept = batch.filter((id) => delivered.includes(id)), own = before.filter((run) => batch.includes(run.ids[0]!));
    let whole = false;
    for (const run of own) {
      assert.equal(whole, false, 'batch ' + (at + 1) + ' has passed as a whole and does not run again by itself' + shown);
      const again = run.ids.filter((id) => good.has(id));
      assert.ok(again.length === 0 || same(run.ids, kept) && same(again, kept), 'a case of batch ' + (at + 1) + ' that has passed runs again only in a run of its whole batch: ' + again.join(', ') + shown);
      for (const id of run.ids) if (!run.failed.includes(id)) good.add(id);
      whole = same(run.ids, kept) && run.failed.length === 0;
    }
    assert.equal(whole, true, 'batch ' + (at + 1) + ' has passed as a whole before all cases run together' + shown);
  }
}

/** The one Excel of passed cases in the delivery is the last file that went to the devices, byte for byte. */
export function assertLastIsDelivered(ran: FlowRun): void {
  const said = String(ran.result.delivery), delivery = isAbsolute(said) ? said : join(ran.folder, said);
  assert.deepEqual(readdirSync(delivery).filter((name) => /^case(-\d+)?\.xlsx$/.test(name)), ['case.xlsx']);
  assert.ok(readFileSync(join(delivery, 'case.xlsx')).equals(ran.sent.at(-1)!.payload), 'what is delivered is the last file that ran');
}
