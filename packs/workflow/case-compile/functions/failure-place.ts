// Which runs of a case failed at the same place. A failure is one of the device only where it comes again, and what a compile has run already counts for that: the runs of all its rounds, also of those under an earlier version of
// the pack.
//
// Writers change a plan from run to run where nothing of the failure changes with it: another sentence, one more read, a capture on a test host behind the check that failed. Two runs failed at the same place where the same checks
// did not hold and the devices had been sent the same lines before the last of them, reads, waits and the undo aside. In one compile (2026-12-25) an analysis had laid 34 cases on the device: of the 13 that never passed 12 had three
// such failures or more, and of the 21 that passed later one had, whose later plan went around the place at which the device fails.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { policyOf } from './authoring-brief.ts';
import { buildOf, planIn } from './device-runs.ts';
import { cutRead, failuresOf, loggedAs, stepsOf, type RunStep } from './last-round.ts';
import { concludes } from './delivery.ts';
import { misreadChecks } from './host-reply.ts';
import { hostShellOf } from './profile.ts';
import { parsePriorPlanSnapshot } from './rework-history.ts';
import { DELIVER_PREFIX, roundDirectories, roundReturns, roundRows, type CaseView, type StateView } from './round-position.ts';
import { isRecord } from './text.ts';

/** `checks`: what the checks that did not hold look for. `before`: what the devices had been sent before the last of them. `key`: the digest of both. */
export interface FailurePlace { key: string; checks: string[]; before: string[] }
/** What tells the lines that change a device from the others: the calls to a test host, and the commands that only read. */
interface Kinds { onHost(object: string, method: string): boolean; reads(line: string): boolean }

const readJson = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
/** By the profile and the policy of the plan run in this folder. A command only reads where it begins with the words of a place that the policy names. */
async function kindsOf(planDir: string): Promise<Kinds> {
  const [run, profile] = await Promise.all([readJson(join(planDir, 'run.json')), readJson(join(planDir, 'sources', 'profile.json'))]);
  const onHost = hostShellOf({ allowed: (isRecord(profile) && Array.isArray(profile.allowed) ? profile.allowed.filter(isRecord) : []) as never });
  const only = (policyOf(isRecord(run) ? run.command_policy : undefined)?.read_only ?? []).map((path) => path.split('/').slice(2).map(decodeURIComponent)).filter((words) => words.length > 0);
  return { onHost, reads: (line) => { const words = line.trim().split(/\s+/); return only.some((own) => own.every((word, at) => words[at] === word)); } };
}

const sought = (absent: boolean, text: string): string => JSON.stringify([absent, text]);
const calledOn = (step: RunStep): [object: string, method: string] => { const [object = '', method = ''] = step.call.split(/[. ]/); return [object, method]; };
/** A wait, a look into a kept output and a command to a device that only reads change nothing of what the devices are asked for. A block without a call compares two outputs: it is a check. */
const changesNothing = (step: RunStep, { onHost, reads }: Kinds): boolean => step.cell !== null || (step.wait ? step.call !== '' : !onHost(...calledOn(step)) && reads(step.line));
/** What the devices are sent up to a step of the plan, that step with it. */
const sentUpTo = (steps: readonly RunStep[], at: number, kinds: Kinds): string[] => steps
  .filter((step) => step.at <= at && !step.cleanup && !step.wait && !changesNothing(step, kinds) && !kinds.onHost(...calledOn(step))).map((step) => `${calledOn(step)[0]} ${step.line.trim()}`);
const stepsIn = (plan: unknown): RunStep[] | null => { try { return stepsOf(parsePriorPlanSnapshot(plan, new Set(), 'the plan that ran')); } catch { return null; } };

/** The place at which a run failed. Null where its log does not say which checks did not hold, where one of them was given the reply to another command, and where an output did not come whole: such a run cannot be compared. */
function placeIn(steps: readonly RunStep[], log: string, kinds: Kinds): FailurePlace | null {
  const failures = failuresOf(log, steps);
  if (!failures.length || failures.some((one) => one.late !== undefined || cutRead(one, log) !== null)) return null;
  const checks = failures.map((one) => sought(one.present, one.text)).sort(), before = sentUpTo(steps, Math.max(...failures.map((one) => one.step?.at ?? Infinity)), kinds);
  return { key: createHash('sha256').update(JSON.stringify([before, checks])).digest('hex'), checks, before };
}
/** Whether a plan makes these checks after it has sent the devices the same lines. */
function comesTo(steps: readonly RunStep[], place: FailurePlace, kinds: Kinds): boolean {
  const makes = (step: RunStep): string[] => step.checks.map((check) => sought(check.op === 'not_found', loggedAs(check)));
  return steps.some((step) => makes(step).some((one) => place.checks.includes(one)) && JSON.stringify(sentUpTo(steps, step.at, kinds)) === JSON.stringify(place.before)
    && ((left) => { for (const one of steps.filter((other) => other.at <= step.at).flatMap(makes)) { const at = left.indexOf(one); if (at >= 0) left.splice(at, 1); } return left.length === 0; })([...place.checks]));
}

/** A run whose plan came to a place: `failed` there, or not. `returns`: the folder of its device returns. */
export interface RunAt { returns: string; failed: boolean }
type Rounds = Pick<StateView, 'plan_dir' | 'plan_history'>;
type Case = Pick<CaseView, 'autoid' | 'plan'>;

/** A run that passed or failed, with its plan (`plan` is the file of it) and its log. `merge`: the run of its workbook. */
export interface Run { returns: string; passed: boolean; plan: string; steps: RunStep[]; log: string; round: string; merge: string }
// The returns of a round that an earlier version of the pack wrote in another form are refused where they are read: such a round says nothing here.
const rowsIn = async (round: string): Promise<ReturnType<typeof roundRows>> => roundRows(await roundReturns(round).catch(() => []));
/** The run of a case in a round. One that another case kept from running, that the Hub could not prove, or that passed on the reply to another command is none. */
async function runIn(round: string, c: Case, rows?: Awaited<ReturnType<typeof rowsIn>>): Promise<Run | null> {
  const found = (rows ?? await rowsIn(round)).get(c.autoid);
  if (!found || found.row.not_executed !== undefined || found.row.unproven !== undefined || found.row.misread !== undefined || !concludes(found.row.verdict) || found.row.verdict === 'error') return null;
  const passed = found.row.verdict === 'pass', log = typeof found.row.log === 'string' ? await readFile(join(found.dir, found.row.log), 'utf8').catch(() => '') : '', kept = await planIn(round, c.plan.item, c.plan.index), steps = stepsIn(kept?.plan);
  return kept === null || steps === null || passed && misreadChecks(log, 'passed').length ? null : { returns: found.dir, passed, plan: kept.file, steps, log, round, merge: String(found.index.run) };
}
/** The rounds on the build that the compile is at, oldest first. */
async function roundsHere(state: Rounds): Promise<string[]> {
  const rounds = roundDirectories(state), builds = await Promise.all(rounds.map(buildOf));
  return rounds.filter((_, n) => builds[n] === builds.at(-1));
}
async function* runsOf(state: Rounds, c: Case): AsyncGenerator<Run> { for (const round of await roundsHere(state)) { const run = await runIn(round, c); if (run) yield run; } }
/** How many runs of a case on the build that the compile is at passed or failed. */
export async function ranHere(state: Rounds, c: Case): Promise<number> { let n = 0; for await (const _run of runsOf(state, c)) n++; return n; }
/** The newest run of a case, without those that were set aside with a run of all cases. Null where none came to a verdict. */
export async function newestRun(state: Rounds & Pick<StateView, 'whole_aside'>, c: Case): Promise<Run | null> {
  for (const round of (await roundsHere(state)).reverse()) { const run = await runIn(round, c); if (run && !state.whole_aside?.includes(run.merge)) return run; }
  return null;
}
/** The newest run that passed of each of these cases, for those that have one. */
export async function passedRuns<C extends Case>(state: Rounds & Pick<StateView, 'whole_aside'>, cases: readonly C[]): Promise<Map<C, Run>> {
  const found = new Map<C, Run>();
  for (const round of (await roundsHere(state)).reverse()) {
    const rows = await rowsIn(round);
    for (const c of cases) if (!found.has(c) && rows.get(c.autoid)?.row.verdict === 'pass') { const run = await runIn(round, c, rows); if (run?.passed && !state.whole_aside?.includes(run.merge)) found.set(c, run); }
  }
  return found;
}
/** The run with these returns. */
export const runWith = (c: Case, returns: string): Promise<Run | null> => runIn(dirname(returns), c);
/** The place at which the run with these returns failed, by the plan that ran there. */
export async function placeOf(state: Rounds, c: Case, returns: string): Promise<FailurePlace | null> {
  const run = await runWith(c, returns);
  return run === null || run.passed ? null : placeIn(run.steps, run.log, await kindsOf(state.plan_dir));
}
/** What tells the steps that change nothing of what the devices are asked for, by the profile and the policy of the round of a run. */
export async function idleSteps({ round }: Pick<Run, 'round'>): Promise<(step: RunStep) => boolean> { const kinds = await kindsOf(join(round, 'plan-run')); return (step) => changesNothing(step, kinds); }
/** Whether a plan comes to a place: the devices are sent the same lines, and the same checks are made behind them. */
export const planComesTo = async (state: Rounds, steps: readonly RunStep[], place: FailurePlace): Promise<boolean> => comesTo(steps, place, await kindsOf(state.plan_dir));
/**
 * Every run of the case that came to this place, oldest first, without those that failed and cannot be compared. It failed there where none of the checks of the place held, whatever else did not hold in it. `anew`: whether the count begins again
 * behind a run that failed; that run and those before it are left out. So are the failures of a place that holds where the case runs in its own round, and did not hold in runs for delivery alone: what another case of the workbook left on the
 * devices can be why (decided 2026-12-25).
 */
export async function runsAt(state: Rounds, c: Case, place: FailurePlace, anew?: (run: Run) => Promise<boolean>): Promise<RunAt[]> {
  const kinds = await kindsOf(state.plan_dir), forDelivery = (run: RunAt): boolean => basename(dirname(run.returns)).startsWith(DELIVER_PREFIX);
  let found: RunAt[] = [];
  for await (const run of runsOf(state, c)) {
    if (!run.passed && await anew?.(run)) { found = []; continue; }
    const own = run.passed ? undefined : placeIn(run.steps, run.log, kinds);
    if (own !== null && (own?.key === place.key || comesTo(run.steps, place, kinds))) found.push({ returns: run.returns, failed: own !== undefined && place.checks.every((one) => own.checks.includes(one)) });
  }
  const alone = found.filter((run) => !forDelivery(run));
  return alone.length && !alone.some((run) => run.failed) ? found.filter((run) => !run.failed) : found;
}
