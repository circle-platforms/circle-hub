// What becomes of a case whose failure an analysis lays on the device.
//
// One analysis is wrong too often to end a case: of 50 cases of three compiles that it had laid on the device once, the plan was at fault in 21 (2026-12-25). Nor does a writer settle it: he may change what the device fails at. So the plan runs again
// as it is, without a writer and without using up a round, and the program counts. It counts the runs of this very plan on this build, also those behind it, at the check that the finding speaks of, and nobody is asked again about any of them. Three
// failures at one check end the case. A device that does it only sometimes is known by the runs behind the finding. The plan and its expected result are kept and reported either way.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readNotesForModel, type CaseNote, type DefectCandidate } from './delivery.ts';
import { lineSaid, notAtWork, printedLines, searchedText } from './failure-packet.ts';
import { cutRead, failuresOf, numbered, type Failure } from './last-round.ts';
import { lacksReplies, newestRun, outputsRead, ranIn, repliesLacked, runsOf, sentSince, type Run } from './plan-runs.ts';
import { NOTES_DIRECTORY, roundDirectories, type CaseView, type StateView } from './round-position.ts';
import { workOf } from './same-plan.ts';

/** So many failures at one check end a case as a defect of the device. */
export const DEFECT_FAILURES = 3;
/** With fewer, so many runs behind the finding say whether the device does it now and then or did it once. */
export const RUNS_BEHIND = 4;
/** What says nothing of the device is made up for by another run, but no plan is sent more often than this without a writer. The run with the finding is one of them. */
export const RUNS_IN_ALL = 8;
/** So often a plan runs again as it is where its run lacks nothing but the replies to the commands that configure the device. */
export const RUNS_FOR_REPLIES = 2;

/** A defect of the device that a case ended with, and what the runs of its plan say of it. */
export interface DeviceDefect {
  /** The sentence of the author, what came back instead, what the device or a test host printed that shows the function at work, and how to see it again. Whoever closed a case by hand, and an earlier version, left some of them out. */
  expected: string; actual: string; in_force?: string; repro: string;
  /** How many runs of this plan on this build passed or failed, and in how many of them this check did not hold. `runs_in_all`: how often it went to the devices there, where some of that says nothing of the device. */
  runs: number; failed: number; runs_in_all?: number;
  /** The run with the finding, by its returns, and the plan that ran there: it is the one that is delivered. */
  returns: string; plan: string;
  /** No passed plan of its kind was there to look for a switch that this one lacks (open-settings.ts). */
  not_compared?: true;
  /** Nobody answered whether the plan has a fault of its own (plan-fault.ts). */
  not_read?: true;
  /** Somebody did, and named this step as the one at fault, but nothing that he quoted stands in the plan or in an output: the answer counts for nothing. */
  named_fault?: string;
}
type Case = Pick<CaseView, 'k' | 'autoid' | 'plan' | 'prior'>;
type State = Pick<StateView, 'plan_dir' | 'plan_history' | 'whole_aside'>;

/** The note a folder keeps of the analysis of a case. */
export async function noteIn(c: Pick<Case, 'autoid' | 'plan'>, notesDir: string): Promise<CaseNote | undefined> {
  try { return readNotesForModel(JSON.parse(await readFile(join(notesDir, `${c.plan.index}.json`), 'utf8')), [c.autoid]).cases[c.autoid]; } catch { return undefined; }
}
/** The analysis of a run. It lies in the folder of its round, or of a later one that the case did not run in, where the rest of the round was opened anew before the analysis was made. */
export async function analysisOf(state: State, c: Case, run: Pick<Run, 'returns' | 'round'>): Promise<CaseNote | undefined> {
  const known = c.prior?.find((one) => join(one.returns) === join(run.returns))?.notes, rounds = roundDirectories(state);
  if (known !== undefined) return noteIn(c, known);
  for (const round of rounds.slice(Math.max(0, rounds.indexOf(run.round)))) {
    if (round !== run.round && await ranIn(round, c)) return undefined;
    const note = await noteIn(c, join(round, NOTES_DIRECTORY));
    if (note) return note;
  }
  return undefined;
}
/** What an analysis laid on the device, with the quotes that were checked when it was kept (note-parts.ts). Undefined where it laid the failure elsewhere, or named nothing that holds. */
export const findingOf = (note: CaseNote | undefined): DefectCandidate | undefined => (note?.attribution === 'target_side' ? note.defect_candidate : undefined);
/** A finding with all three quotes. Without the one that shows the function at work, the output can be that of a plan that never got so far. */
export const holds = (finding: DefectCandidate | undefined): finding is DefectCandidate & { in_force: string } => typeof finding?.in_force === 'string';
/**
 * The analysis of a run as this version would have kept it (note-parts.ts). Up to 3.48.0 one could give what failed as what shows the function at work, and its case would have ended as a defect of the device: an analysis is held to what is asked of it now, whichever version took it.
 */
async function heldNow(note: CaseNote | undefined, run: Run, c: Case): Promise<CaseNote | undefined> {
  const finding = findingOf(note);
  return holds(finding) && notAtWork(finding.in_force, finding.actual, await outputsRead(run, c)) !== null ? { ...note!, defect_candidate: { ...finding, in_force: null } } : note;
}
/** What the analysis of the run with these returns says, held to what is asked of it now; undefined where the run or its analysis is not on record. */
export async function analysisNow(state: State, c: Case, returns: string): Promise<CaseNote | undefined> {
  const run = (await runsOf(state, c)).find((one) => join(one.returns) === join(returns));
  return run === undefined ? undefined : heldNow(await analysisOf(state, c, run), run, c);
}
/** What the runs that a case was closed with show of the device, counted as this version counts; null where that is no defect any more. Where its plan is not on record there is nothing to count, and what was found then stands. */
export async function countedNow(state: State, c: Case, defect: DeviceDefect): Promise<DeviceDefect | null> {
  const work = workOf(await readFile(defect.plan, 'utf8').then((text): unknown => JSON.parse(text), () => null)), found = work !== null && (await runsOf(state, c)).some((run) => run.work === work);
  if (!found) return defect;
  const count = await countOf(state, c, work!), { runs_in_all: _before, ...rest } = defect;
  return count !== undefined && nextOf(count) === 'defect' ? { ...rest, ...count.defect } : null;
}
/** Whether an analysis says that the device did what it was told. */
export const laidElsewhere = (note: CaseNote | undefined): boolean => note?.attribution === 'producer_error' || note?.attribution === 'author_input';

const WEEKDAY = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\b,?/g, MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
/** What changes in an output from run to run without saying anything of it: dates and times, how long something took, ids and ports. */
const PASSING: readonly RegExp[] = [WEEKDAY, new RegExp(`\\b${MONTH}\\.? +\\d{1,2}\\b|\\b\\d{1,2}[ -]${MONTH}\\b`, 'g'), /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/g, /\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g,
  /\b\d+(?:\.\d+)?\s?(?:\((?:ns|us|ms|msecs?|s|secs?|seconds?|mins?|minutes?)\)|(?:ns|us|ms|msecs?|s|secs?|seconds?|mins?|minutes?)\b)/gi, /\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, /\d{4,}/g];
const lasting = (line: string): string => PASSING.reduce((text, one) => text.replace(one, '#'), lineSaid(line)).replace(/\s+/g, ' ').trim();
/** Whether every line of a quote stands in an output, but for what changes from run to run. False where nothing of the quote can be compared. */
export function standsIn(quote: string, output: readonly string[]): boolean {
  const lines = quote.split(/\r?\n/).map(lasting).filter((line) => /[\p{L}\p{N}]/u.test(line)), all = output.map(lasting).join('\n');
  return lines.length > 0 && lines.every((line) => all.includes(line));
}

/** The checks that did not hold in a run, each by its step and its number there. Null where the log does not tell them: a check was given the reply to another command, an output did not come whole, or two steps look for the same and the log numbers no steps. */
function failedAt(run: Run): Map<string, Failure> | null {
  const numbers = numbered(run.log, run.steps), failures = failuresOf(run.log, run.steps, numbers), at = new Map<string, Failure>();
  for (const one of failures) {
    const { step, check } = one;
    if (one.late !== undefined || cutRead(one, run.log) !== null) return null;
    // The executor records a failure of its own as a check that failed, such as a script that ended with an error: that is how a client tells of a refused connection. It is no check of the plan, and those that are count without it.
    if (step === null || check === null && step.cell === null) continue;
    if (!numbers.size && check !== null && run.steps.some((other) => other !== step && other.checks.some((its) => its.op === check.op && its.text === check.text))) return null;
    at.set(`${step.own ?? step.name} ${check === null ? 0 : step.checks.indexOf(check) + 1}`, one);
  }
  return at.size ? at : null;
}
/** blind: the replies to the commands with which the plan configures a device are not in what came back of the run (lacksReplies). */
interface Seen { run: Run; note?: CaseNote; at: Map<string, Failure> | null; blind?: true }
/** What an analysis quotes as the output is a part of a file. Of a log it can have what the runner wrote itself between the lines of the device: the command, and the result of the check. */
const ofDevice = (quote: string): string => { const printed = printedLines('log.txt', quote); return quote.split(/\r\n|\n|\r/).filter((_, n) => printed[n]).join('\n'); };
/** The checks that a finding speaks of: those of its run that were given the lines it quotes as the answer of the device, or all that failed where none was. */
const checksOf = ({ run, at }: Seen, { actual }: Pick<DefectCandidate, 'actual'>): string[] => { const lines = run.log.split(/\r\n|\n|\r/), given = [...at!].filter(([, one]) => one.lines[0] !== undefined && standsIn(ofDevice(actual), searchedText(lines, one.lines[0]))); return (given.length ? given : [...at!]).map(([check]) => check); };
/** Whether one of these checks was given in a run what a finding quotes as the answer of the device. */
const givenAgain = ({ run, at }: Seen, { actual }: Pick<DefectCandidate, 'actual'>, checks: readonly string[]): boolean => { const lines = run.log.split(/\r\n|\n|\r/); return checks.some((check) => { const one = at?.get(check); return one?.lines[0] !== undefined && standsIn(ofDevice(actual), searchedText(lines, one.lines[0])); }); };
/** Whether a run failed as one with a finding did: the same check was given the same lines, and the device printed again what shows the function at work. */
function failedSo(seen: Seen, finding: DefectCandidate & { in_force: string }, checks: readonly string[]): boolean {
  const printed = printedLines('log.txt', seen.run.log);
  return givenAgain(seen, finding, checks) && standsIn(finding.in_force, seen.run.log.split(/\r\n|\n|\r/).filter((_, n) => printed[n]));
}

/**
 * What the runs of a plan say. `defect`: what was found, with the check that failed most often, and `complete` where a finding there has all three quotes. `failures`: how many runs failed at all. `outside`: one of the failures at that check came
 * in no run for delivery. `behind`: how many runs count since the first of them. It is since the last failure where all came in runs for delivery, for each of those starts the runs again, and where no finding there is complete: older failures speak against the plan and are no runs behind it. `sent`: how often the plan went to the devices since the first finding on it, at whatever check,
 * also where that says nothing. `last`: what the newest run says. `unseen`: a run without the replies to the configuring commands failed at a check of a finding with the lines that it quotes. That is none of the failures, and no pass covers it.
 * `owed`: of a plan whose newest run is such a one, and of which none counts (`blind`, blindOf), that another run may bring the replies.
 */
export interface Count { defect: DeviceDefect; complete: boolean; outside: boolean; failures: number; behind: number; sent: number; passed?: Run; work: string; last: 'passed' | 'failed' | 'left_out' | 'elsewhere' | 'blind'; unseen?: true; owed?: true }
/** The count for a plan of a case, by what it sends (`work`), or for that of its newest run; undefined where no analysis laid a run of that plan on the device. */
export async function countOf(state: State, c: Case, of?: string): Promise<Count | undefined> { const seen = await seenOf(state, c, of); return seen && counted(state, c, seen); }
/** The same, and for a plan of whose runs none counts what it is owed (blindOf): by this it is decided what comes next for its case. */
export async function standingOf(state: State, c: Case, of?: string): Promise<Count | undefined> { const seen = await seenOf(state, c, of); return seen && (await counted(state, c, seen) ?? await blindOf(state, c, seen)); }
/** The runs of such a plan with what is known of each, oldest first. */
async function seenOf(state: State, c: Case, of?: string): Promise<Seen[] | undefined> {
  const runs = await runsOf(state, c), work = of ?? runs.at(-1)?.work, seen: Seen[] = [];
  for (const run of runs) if (run.work === work) seen.push({ run, at: run.passed ? null : failedAt(run), ...(run.passed ? {} : { note: await heldNow(await analysisOf(state, c, run), run, c) }) });
  if (!seen.some(({ note }) => note?.attribution === 'target_side')) return undefined;
  for (const one of seen) if (one.at !== null && await lacksReplies(one.run, c)) one.blind = true;
  return seen;
}
/** Whether a run has a finding with all three quotes and lacks the replies to the configuring commands. */
const lacksOnlyReplies = ({ blind, note }: Seen): boolean => blind === true && holds(findingOf(note));
/**
 * What a plan is owed of whose runs none counts, where the newest one lacks nothing but the replies to the configuring commands: a check of the plan failed, and its analysis names all three quotes. Neither the device nor the plan is shown to be at fault then, and a new plan would not say
 * what became of this one. Its next run may have the replies. Where two runs lack those to the same steps no third is made: how much of a session comes back hangs on what the plan prints.
 */
async function blindOf(state: State, c: Case, seen: readonly Seen[]): Promise<Count | undefined> {
  const found = seen.filter(lacksOnlyReplies), newest = seen.at(-1)!, last = found.at(-1);
  // What an analysis of the newest run says instead has its word, as after any failure. Where nobody analysed that run it says as little as one without a verdict.
  if (!last || !newest.blind || newest !== last && newest.note !== undefined) return undefined;
  const { expected, actual, in_force, repro } = findingOf(last.note) as DefectCandidate & { in_force: string }, { returns, plan, work } = last.run, sent = await sentSince(state, c, found[0]!.run.round, work), lacked = await Promise.all(found.slice(-2).map(({ run }) => repliesLacked(run, c)));
  return { defect: { expected, actual, in_force, repro, runs: 0, failed: 0, returns, plan }, complete: true, outside: false, failures: 0, behind: 0, sent, work, last: 'blind', ...(sent < RUNS_FOR_REPLIES && !(found.length > 1 && String(lacked[0]) === String(lacked[1])) ? { owed: true as const } : {}) };
}
async function counted(state: State, c: Case, seen: readonly Seen[]): Promise<Count | undefined> {
  const { work } = seen[0]!.run;
  // An earlier version of the pack asked for less than three quotes, and an analysis can name nothing that holds. Such a run is counted, and ends no case. One of which nobody knows whether the device had the configuration of the plan shows nothing of the device: what an analysis laid on it there begins no count.
  const laid = seen.flatMap((one, n) => { const finding = one.note?.attribution === 'target_side' ? one.note.defect_candidate ?? { expected: '', actual: '', repro: '' } : undefined; return finding && one.at !== null && !one.blind ? [{ n, finding, checks: checksOf(one, finding) }] : []; });
  if (!laid.length) return undefined;
  const whole = laid.filter(({ finding }) => holds(finding)), found = whole.length ? whole : laid;
  const says = (one: Seen): Count['last'] => {
    if (one.run.passed) return 'passed';
    if (one.at === null) return 'left_out';
    // Its output may be that of a device without the configuration of the plan, however like that of the finding it is: only an analysis that finds the plan or the test case at fault says something of it.
    if (one.blind) return laidElsewhere(one.note) ? 'elsewhere' : 'left_out';
    if (one.note === undefined || holds(findingOf(one.note)) || whole.some(({ finding, checks }) => holds(finding) && failedSo(one, finding, checks))) return 'failed';
    // What an earlier version called so is also what a device looks like that does it now and then: three of five such analyses of a delivered compile said just that.
    if (one.note.attribution === 'transient') return one.run.older && laid.some(({ finding, checks }) => givenAgain(one, finding, checks)) ? 'failed' : 'left_out';
    return !laidElsewhere(one.note) && found.some(({ checks }) => checks.some((check) => one.at!.has(check))) ? 'failed' : 'elsewhere';
  };
  const said = seen.map(says), counts = (from: number): number => said.slice(from).filter((one) => one === 'passed' || one === 'failed').length, at = (check: string): number[] => said.flatMap((one, n) => (one === 'failed' && seen[n]!.at!.has(check) ? [n] : []));
  // Of the checks that a finding speaks of, the one that failed most often. Of equals that of the newest finding.
  const { finding, n, check } = found.flatMap((one) => one.checks.map((check) => ({ ...one, check }))).reduce((best, one) => (at(one.check).length >= at(best.check).length ? one : best));
  const unseen = seen.some((one, n) => one.blind && said[n] === 'left_out' && laid.some(({ finding, checks }) => givenAgain(one, finding, checks)));
  const failed = at(check), outside = failed.some((one) => !seen[one]!.run.delivery), first = laid.find((one) => one.checks.includes(check))!.n, passed = seen.filter((_, one) => said[one] === 'passed'), { returns, plan } = seen[n]!.run, told = counts(0), all = await sentSince(state, c, undefined, work);
  return {
    defect: { expected: finding.expected, actual: finding.actual, ...(holds(finding) ? { in_force: finding.in_force } : {}), repro: finding.repro, runs: told, failed: failed.length, ...(all > told ? { runs_in_all: all } : {}), returns, plan },
    complete: holds(finding), outside, failures: said.filter((one) => one === 'failed').length, behind: counts((outside && holds(finding) ? first : Math.max(first, said.lastIndexOf('failed'))) + 1), sent: await sentSince(state, c, seen.find((one, n) => n === laid[0]!.n || lacksOnlyReplies(one))!.run.round, work), ...(passed.length ? { passed: passed.at(-1)!.run } : {}), work, last: said.at(-1)!, ...(unseen ? { unseen: true as const } : {}),
  };
}
/**
 * What comes next for such a plan. `again`: it runs once more as it is. `defect`: the runs show a defect of the device. `passed`: the device did not do it again, and the case has passed with this plan. `as_ever`: the failure is one like any
 * other, as before there was a finding. That is so where the analysis of the newest run lays it elsewhere, or does not name all three quotes and none before did, and where the runs show neither of the two. Failures that came in runs for delivery alone
 * show no defect, however many there are: what another case left behind can have caused them.
 */
export function nextOf({ defect, complete, outside, behind, sent, passed, last, unseen, owed }: Count): 'again' | 'defect' | 'passed' | 'as_ever' {
  if (last === 'blind') return owed ? 'again' : 'as_ever';
  if (last === 'elsewhere' || last === 'failed' && !complete) return 'as_ever';
  const shown = complete && outside;
  if (shown && defect.failed >= DEFECT_FAILURES) return 'defect';
  if (behind < RUNS_BEHIND && sent + 1 < RUNS_IN_ALL) return 'again';
  if (shown && defect.failed > 1) return 'defect';
  // No check failed twice, or nothing shows that the device was at fault where one did. The passes count then, also where two checks failed once each.
  if (!passed || last === 'failed' || defect.failed !== 1 && behind < RUNS_BEHIND) return 'as_ever';
  // The device may have done it twice: whether it had the configuration of the plan in the other run nobody knows. Another run can tell.
  return !unseen ? 'passed' : sent + 1 < RUNS_IN_ALL ? 'again' : 'as_ever';
}
/** Whether the program can say of a failed run what it says of the device without an analysis: the plan failed before with a finding, and failed so again. */
export async function failedAgain(state: State, c: Case, returns: string): Promise<boolean> {
  const runs = await runsOf(state, c), last = runs.at(-1);
  if (last === undefined || last.passed || join(last.returns) !== join(returns)) return false;
  const now: Seen = { run: last, at: failedAt(last) };
  for (const run of now.at === null || await lacksReplies(last, c) ? [] : runs.slice(0, -1)) if (!run.passed && run.work === last.work) { const one: Seen = { run, at: failedAt(run) }, finding = findingOf(await heldNow(await analysisOf(state, c, run), run, c)); if (one.at !== null && holds(finding) && failedSo(now, finding, checksOf(one, finding)) && !await lacksReplies(run, c)) return true; }
  return false;
}

/**
 * Whether the last run of a case says nothing of the device although its analysis laid the failure there: the replies to the commands that configure the device did not come back. The report gives it as the reason why the case is called no defect.
 */
export async function blindFinding(state: State, c: Case): Promise<boolean> {
  const last = await newestRun(state, c);
  return last !== null && !last.passed && findingOf(await analysisOf(state, c, last)) !== undefined && await lacksReplies(last, c);
}

/**
 * What the report says of a case that passed. `same`: the plan it passed with had failed as a finding on the device says. Else it had failed with other plans, the analyses of that time laid `failed` of its `runs` on the device, and none after them
 * found the plan or the test case at fault: whether a later plan put something right or went around what the device failed at, nobody has looked at.
 */
export interface FailedBefore { runs: number; failed: number; runs_in_all?: number; same?: Pick<DeviceDefect, 'expected' | 'actual'> }
export async function failedBefore(state: State, c: Case): Promise<FailedBefore | undefined> {
  const last = await newestRun(state, c), count = last?.passed ? await countOf(state, c, last.work) : undefined;
  if (!last?.passed) return undefined;
  if (count) return { runs: count.defect.runs, failed: count.defect.failed, ...(count.defect.runs_in_all === undefined ? {} : { runs_in_all: count.defect.runs_in_all }), same: { expected: count.defect.expected, actual: count.defect.actual } };
  const runs = await runsOf(state, c);
  let failed: Array<{ run: Run; finding?: DefectCandidate }> = [];
  for (const run of runs) if (!run.passed) { const note = await analysisOf(state, c, run); if (laidElsewhere(note)) failed = []; else if (note?.attribution === 'target_side') failed.push({ run, finding: note.defect_candidate }); }
  // A failure that does not count, such as one without the replies to the configuring commands (Seen.blind), can have been one of this very plan: nobody has changed it since then.
  const own = failed.filter(({ run }) => run.work === last.work), finding = own.at(-1)?.finding;
  if (own.length) return { runs: runs.filter((run) => run.work === last.work).length, failed: own.length, same: { expected: finding?.expected ?? '', actual: finding?.actual ?? '' } };
  return failed.length ? { runs: runs.length, failed: failed.length } : undefined;
}
