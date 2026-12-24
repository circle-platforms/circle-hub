// What holds of the runs of a launch in whatever parts its batches went to the devices. Since 3.43.0 a batch that lacks only its last cases goes to free devices at once, and those run after it, so one round of a batch is one run or two by
// how fast its writers are. The list of the runs of a launch is therefore no fact of the compile. What each run holds is:
//
// - As long as a case has not passed, a run holds cases of one batch that have not passed, and none that has.
// - When every case has passed, all of them run in one workbook until they have passed there once. That run is the last one, and its file is what is delivered (decision 403). No batch runs as a whole before it (3.43.1).
// - Where none of these runs passes, each batch runs as a whole once, unless it has passed so, and the batches are delivered.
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
  /** The last of them has one too, and the batches are delivered. */
  givenUp?: true;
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

export function assertRuns(runs: readonly DeviceRun[], { batches, delivered, together = 1, givenUp, passed = [] }: RunsOf): void {
  const shown = ' (the runs: ' + runs.map((run) => run.ids.length + (run.failed.length ? ' with ' + run.failed.length + ' failed' : '')).join(', ') + ')';
  const kept = batches.map((batch) => batch.filter((id) => delivered.includes(id))), apart = givenUp ? kept.filter((batch) => !runs.slice(0, runs.findIndex((run) => same(run.ids, delivered))).some((run) => same(run.ids, batch) && !run.failed.length)) : [];
  const end = runs.length - apart.length, all = runs.slice(end - together, end), good = new Set(passed);
  assert.deepEqual(all.map((run) => [same(run.ids, delivered), run.failed.length > 0]), Array.from({ length: together }, (_, at) => [true, givenUp || at < together - 1]), 'all cases run together ' + together + ' times, and only a last run that passes is delivered' + shown);
  assert.ok(apart.every((batch) => runs.slice(end).filter((run) => same(run.ids, batch) && !run.failed.length).length === 1), 'each batch that has not passed as a whole runs so after them, once' + shown);
  for (const run of runs.slice(0, end - together)) {
    assert.ok(batches.some((batch) => run.ids.every((id) => batch.includes(id))), 'a run before them holds cases of one batch' + shown);
    assert.deepEqual(run.ids.filter((id) => good.has(id)), [], 'a case that has passed does not run again before them' + shown);
    for (const id of run.ids) if (!run.failed.includes(id)) good.add(id);
  }
  assert.deepEqual(delivered.filter((id) => !good.has(id)), [], 'each case has passed before all of them run together' + shown);
}

/** The Excel files of passed cases in the delivery are the last `n` files that went to the devices, byte for byte. */
export function assertLastIsDelivered(ran: FlowRun, n = 1): void {
  const said = String(ran.result.delivery), delivery = isAbsolute(said) ? said : join(ran.folder, said), names = readdirSync(delivery).filter((name) => /^case(-\d+)?\.xlsx$/.test(name)).sort();
  assert.equal(names.length, n, names.join(', '));
  const files = names.map((name) => readFileSync(join(delivery, name)));
  assert.ok(ran.sent.slice(-n).every(({ payload }) => files.some((bytes) => bytes.equals(payload))), 'what is delivered is what ran last');
}
