// Whether the plan that a case failed with has passed, as it is, in another run of the same compile. What both runs had, the device and the test case among it, does not tell why one of them failed: of the first
// 16 failed runs of a compile whose cause a real model was asked for in one sentence, three ended in a fault of the device that another run of the compile disproves (2026-12-24).
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { concludes } from './delivery.ts';
import { planIn, type CaseRun } from './device-runs.ts';
import { searchedText } from './failure-packet.ts';
import { failuresOf, hadInstead, saysOf, stepsOf, type Failure } from './last-round.ts';
import { numberCheck } from './number-check.ts';
import { parsePriorPlanSnapshot } from './rework-history.ts';
import { roundDirectories, roundReturns, roundRows, type CaseView, type StateView } from './round-position.ts';
import { planDataOf } from './subject.ts';
import { isRecord } from './text.ts';

/** What a plan sends and expects, whatever run and audit it carries: two runs were given the same where this is the same. Null where it is no plan. */
export function workOf(plan: unknown): string | null {
  const data = isRecord(plan) ? planDataOf(plan) : undefined;
  if (!isRecord(data)) return null;
  const { fidelity: _judged, ...work } = data;
  return JSON.stringify(work);
}

/** The run in which a plan failed and one in which it passed, each by the directory of its returns. `log`: the log of the case in the run that passed. */
export interface PassedToo { failed: string; passed: string; log?: string }
type Rounds = Pick<StateView, 'plan_dir' | 'plan_history'>;
/**
 * Asks it of one case after the other. `failed`: the returns of the run that is asked about; without it, the last run of the case that came to a verdict, where that is a failure. The rounds are read once.
 * A round that ran the case is asked for its plan only where the case passed in it: the returns of a round say so in one file, and its plans stand in as many as it has cases.
 */
export function passesOfFailedPlans(state: Rounds): (c: Pick<CaseView, 'autoid' | 'plan'>, failed?: string) => Promise<PassedToo | null> {
  const rounds = roundDirectories(state).reverse(), rows = new Map<string, ReturnType<typeof roundRows>>();
  // The returns of a round that an earlier version of the pack wrote in another form are refused where they are read: such a round says nothing here.
  const rowsIn = async (round: string) => { if (!rows.has(round)) rows.set(round, roundRows(await roundReturns(round).catch(() => []))); return rows.get(round)!; };
  const work = async (round: string, { plan }: Pick<CaseView, 'plan'>) => workOf((await planIn(round, plan.item, plan.index))?.plan);
  return async (c, asked) => {
    let failed: { round: string; dir: string } | undefined;
    const passed: Array<{ round: string; dir: string; log?: string }> = [];
    for (const round of rounds) {
      const found = (await rowsIn(round)).get(c.autoid), verdict = found?.row.not_executed === undefined ? found?.row.verdict : undefined;
      if (verdict === 'pass') passed.push({ round, dir: found!.dir, ...(typeof found!.row.log === 'string' ? { log: join(found!.dir, found!.row.log) } : {}) });
      else if (verdict === 'fail' && failed === undefined && (asked === undefined ? !passed.length : join(asked) === join(found!.dir))) failed = { round, dir: found!.dir };
      else if (verdict === 'fail' && asked === undefined && failed === undefined) return null;
    }
    if (failed === undefined || !passed.length) return null;
    const ran = await work(failed.round, c);
    for (const { round, dir, log } of ran === null ? [] : passed) if (await work(round, c) === ran) return { failed: failed.dir, passed: dir, ...(log === undefined ? {} : { log }) };
    return null;
  };
}

/** What an output has in the place of a text that a check did not find there: the words that begin as that text does, as many as it has. Empty where no line begins like a good part of it. */
export function inItsPlace(expected: string, lines: readonly string[]): string {
  let n = 0, found = '';
  for (const line of lines) if (n < expected.length - 1 && line.includes(expected.slice(0, n + 1))) { while (n < expected.length - 1 && line.includes(expected.slice(0, n + 1))) n++; found = line.slice(line.indexOf(expected.slice(0, n))); }
  if (n < 5 || n < 0.4 * expected.length || !/[\s=:]/.test(expected.slice(0, n))) return '';
  return found.trim().split(/\s+/).slice(0, expected.split(/\s+/).length).join(' ').replace(/,+$/, '');
}
const READINGS = 8;
/** What the failed checks of a run read, each at its step. */
function readingsOf(plan: unknown, log: string): string[] {
  const lines = log.split(/\r\n|\n|\r/), read = (one: Failure): string => {
    if (one.late !== undefined) return 'it was given the reply to another command';
    if (one.present) return 'it is there';
    if (one.check === null || one.check.count !== undefined || numberCheck(one.check)) return hadInstead(one, log, null) || 'it did not hold';
    const had = one.lines[0] === undefined ? '' : inItsPlace(one.text, searchedText(lines, one.lines[0]));
    return `not there${had ? `; the output has ${JSON.stringify(had)}` : ''}`;
  };
  return failuresOf(log, stepsOf(parsePriorPlanSnapshot(plan, new Set(), 'the plan that ran'))).map((one) => `${one.step === null ? '' : `step ${one.step.own ?? one.step.name}, `}${one.check === null ? JSON.stringify(one.text) : saysOf(one.check)}: ${read(one)}`);
}
/**
 * How often the very plan that failed has run on this build, and what its failed checks read each time, as a section of the task of its analysis. `runs`: those of the compile, newest first (keptRuns), `ran`: the returns or the log of the run
 * that is analysed. An analyst who does not know it takes a defect that shows only sometimes for something that passes: with these lines he gave "7 runs, 5 passed" as his reason for a defect that had been called so (2026-12-25).
 */
export async function runsOfThisPlan(root: string, runs: readonly CaseRun[], own: ReadonlySet<string>, ran: string): Promise<string[]> {
  const here = runs.find((run) => own.has(run.case) && `${join(ran)}/`.startsWith(`${join(run.returns)}/`)), planOf = async (run: CaseRun): Promise<unknown> => (run.plan ? readFile(join(root, run.plan), 'utf8').then((text): unknown => JSON.parse(text)).catch(() => null) : null);
  const plan = here ? await planOf(here) : null, work = workOf(plan);
  if (here === undefined || work === null) return [];
  const same: CaseRun[] = [];
  for (const run of runs) if (run !== here && run.case === here.case && concludes(run.verdict) && run.verdict !== 'error' && workOf(await planOf(run)) === work) same.push(run);
  if (!same.length) return ['### The runs of this very plan', 'This very plan has come to a verdict once on this build, in this run.'];
  const read = async (run: CaseRun): Promise<string[]> => { const log = await readFile(join(root, run.log), 'utf8').catch(() => ''); try { return readingsOf(plan, log); } catch { return []; } };
  const now = await read(here), times = (n: number): string => (n === 1 ? 'once' : `${n} times`), said = (rows: readonly string[]): string => rows.slice(0, READINGS).join('; ') + (rows.length > READINGS ? `; and ${rows.length - READINGS} more` : ''), passed = same.filter((run) => run.verdict === 'pass').length;
  const line = async (run: CaseRun): Promise<string> => { if (run.verdict === 'pass') return 'passed, every check held.'; const theirs = await read(run); return `failed. ${theirs.join() === now.join() ? 'The same readings as in this run.' : said(theirs) || 'Its readings are not kept.'}`; };
  return ['### The runs of this very plan', `This very plan has come to a verdict ${same.length + 1} times on this build, this run included: it passed ${times(passed)} and failed ${times(same.length + 1 - passed)}.`, `- This run: failed. ${said(now)}`,
    ...await Promise.all(same.map(async (run) => `- ${dirname(run.returns) === '.' ? 'the first round' : dirname(run.returns)}: ${await line(run)}`))];
}
