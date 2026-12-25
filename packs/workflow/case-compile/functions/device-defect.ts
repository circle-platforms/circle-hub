// When a failure ends its case as a defect of the device.
//
// An analysis that lays a failure on the device was wrong too often to end a case by itself, and running the same plan again does not tell either: a plan that leaves out a setting gets the same output every time. What tells is whether somebody else
// finds something to change. After a finding that holds the case goes to a writer like any other that failed, with the finding in its task, and the writer is free to change the plan or to hand it in as it is.
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readNotesForModel, type CaseNote, type DefectCandidate } from './delivery.ts';
import { newestRun, placeOf, planComesTo, runsAt, runWith, type FailurePlace, type Run, type RunAt } from './failure-place.ts';
import { NOTES_DIRECTORY, type CaseView, type StateView } from './round-position.ts';
import { loggedAs } from './last-round.ts';
import { workOf } from './same-plan.ts';
import type { StopKind } from './stop-words.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { replaceFile } from './whole-file.ts';
import { isRecord } from './text.ts';

/**
 * So many runs of a case that failed at the same place (failure-place.ts) end it as a defect of the device. This rests on the writers: each of them could have sent the devices something else, and sent the same lines again. In the records of two
 * compiles the three did not end one case that the plan was at fault for, where two would have ended two of them (2026-12-25).
 */
export const DEFECT_FAILURES = 3;

/** A finding that a case can end with, and what the runs of the case say of it. */
export interface DeviceDefect {
  /** The sentence of the author, what came back instead, what the device or a test host printed that shows that the function took effect, and how to see it again. An analysis from before that question has no `in_force`. */
  expected: string; actual: string; in_force?: string; repro: string;
  /** How many runs came to the place on this build, and in how many of them the case failed there. */
  runs: number; failed: number;
  /** The returns of the run it was found in, and the plan that ran there. That plan is the one that is delivered. `analysed`: the returns of the run whose analysis has the finding, where that is another one: nobody analyses a run that confirms. */
  returns: string; plan: string; analysed?: string;
  /** A later plan (`plan` is its file) passed, and does not do any more at that place what the author asks for. `reason` is a model's; the quote was looked for in the two plans. */
  passed_later?: { returns: string; plan: string; step: string; quote: string; reason: string };
}
type Case = Pick<CaseView, 'k' | 'autoid' | 'plan' | 'prior'>;
type State = Pick<StateView, 'plan_dir' | 'plan_history' | 'whole_aside'>;

/** The note a folder keeps of the analysis of a case. */
export async function noteIn(c: Pick<Case, 'autoid' | 'plan'>, notesDir: string): Promise<CaseNote | undefined> {
  try { return readNotesForModel(JSON.parse(await readFile(join(notesDir, `${c.plan.index}.json`), 'utf8')), [c.autoid]).cases[c.autoid]; } catch { return undefined; }
}
/** What an analysis laid on the device, with the two quotes that were checked when it was kept (note-parts.ts). */
export const findingOf = (note: CaseNote | undefined): DefectCandidate | undefined => (note?.attribution === 'target_side' ? note.defect_candidate : undefined);
/** Such a finding that a case can end with: it shows too that the function under test took effect in the run. Without that the output can be the one of a plan that never got so far. */
export const holds = (finding: DefectCandidate | undefined): boolean => typeof finding?.in_force === 'string';
/** The causes that a case has to have been laid on for the count to begin again: they say that the device did what it was told. An analysis that settled nothing says neither. */
export const laidElsewhere = (note: CaseNote | undefined): boolean => note?.attribution === 'producer_error' || note?.attribution === 'author_input';

const told = ({ expected, actual, in_force, repro }: DefectCandidate): Pick<DeviceDefect, 'expected' | 'actual' | 'in_force' | 'repro'> => ({ expected, actual, ...(typeof in_force === 'string' ? { in_force } : {}), repro });
/** The folder that has the note of the analysis of a run: the one that the history of the case names, or the one of its round. */
const notesOf = (c: Case, { returns, round }: Pick<Run, 'returns' | 'round'>): string => c.prior?.find((one) => join(one.returns) === join(returns))?.notes ?? join(round, NOTES_DIRECTORY);
/**
 * The runs at a place that count towards a defect. An analysis that lays a failure elsewhere begins the count anew, and the notes of the runs say so: no version of the pack has to have kept it in the state. `from`: the returns of the run behind
 * which no analysis has a say (confirmation).
 */
function countedAt(state: State, c: Case, place: FailurePlace, from?: string): Promise<RunAt[]> {
  let behind = false;
  return runsAt(state, c, place, async (run) => { if (behind) return false; behind = from !== undefined && join(run.returns) === join(from); return laidElsewhere(await noteIn(c, notesOf(c, run))); });
}
const counts = (runs: readonly RunAt[]): Pick<DeviceDefect, 'runs' | 'failed'> => ({ runs: runs.length, failed: runs.filter((run) => run.failed).length });
const counted = async (state: State, c: Case, place: FailurePlace): Promise<Pick<DeviceDefect, 'runs' | 'failed'>> => counts(await countedAt(state, c, place));
/** What the runs on record say of the finding on the run with these returns; undefined where the analysis has none, or the run cannot be compared with others. */
export async function shownOf(state: State, c: Case, returns: string, note: CaseNote | undefined): Promise<DeviceDefect | undefined> {
  const finding = findingOf(note), place = finding === undefined ? null : await placeOf(state, c, returns);
  return place === null ? undefined : { ...told(finding!), ...await counted(state, c, place), returns, plan: (await runWith(c, returns))!.plan };
}
/** The defect that a case ends with after the run with these returns, by the note of its analysis; undefined where it goes on. */
export async function defectOf(state: State, c: Case, returns: string, note: CaseNote | undefined): Promise<DeviceDefect | undefined> {
  const shown = holds(findingOf(note)) ? await shownOf(state, c, returns, note) : undefined;
  return shown !== undefined && shown.failed >= DEFECT_FAILURES ? shown : undefined;
}
/** Whether an analysis laid the run with these returns on the device before it was asked what shows the function in force. Such a finding is neither one that holds nor one that does not, and its run can be compared with others. */
export async function unasked(state: State, c: Case, returns: string, note: CaseNote | undefined): Promise<boolean> {
  const finding = findingOf(note);
  return finding !== undefined && finding.in_force === undefined && await placeOf(state, c, returns) !== null;
}

/**
 * What was answered on two plans of a case (functions/plan-comparison.ts). `failed` and `passed`: the returns of the two runs; `plan`: the digest of what the second one sends and checks. `not_known`: nobody gave an answer that holds.
 * `not_confirmed`: the answer was `no_longer_tested`, and the first plan, run again, did not fail at the place often enough, or was sent back before it ran (`sent_back`: by what).
 */
export interface Comparison { failed: string; passed: string; plan: string; verdict: 'still_tested' | 'no_longer_tested' | 'not_known' | 'not_confirmed'; step?: string; quote?: string; reason?: string; sent_back?: StopKind }
const comparisonsFile = (c: Pick<Case, 'k'>): string => join('cases', c.k, 'comparisons.json');
export async function comparisonsOf(c: Pick<Case, 'k'>): Promise<Comparison[]> {
  const kept: unknown = existsSync(comparisonsFile(c)) ? await readFile(comparisonsFile(c), 'utf8').then((text) => JSON.parse(text)).catch(() => null) : null;
  return isRecord(kept) && Array.isArray(kept.comparisons) ? kept.comparisons as Comparison[] : [];
}
export async function keepComparison(c: Pick<Case, 'k'>, one: Comparison): Promise<void> {
  await mkdir(join('cases', c.k), { recursive: true });
  await replaceFile(comparisonsFile(c), JSON.stringify({ schema: 'plan-comparisons@1', comparisons: [...await comparisonsOf(c), one] }, null, 2) + '\n');
}
/** Two plans of a case: one that failed, with what its analysis laid on the device, and the later one that passed without coming to that place. `runs` and `failed`: what the runs at that place say. `answer`: what was said of the two. */
export interface TwoPlans extends Pick<DeviceDefect, 'runs' | 'failed'> { first: Run; second: Run; plan: string; finding: DefectCandidate; place: FailurePlace; answer?: Comparison }
const digestOfPlan = (run: Run): string => sha256(JSON.stringify(run.steps.filter((step) => !step.cleanup).map(({ call, line, cell, checks }) => [call, line, cell, checks.map((check) => [check.op === 'not_found', loggedAs(check)])])));
/**
 * A plan can pass because it leaves out the place at which the device had failed. Where the newest run of a case passed, each earlier finding on the device is looked at whose place that plan does not come to: the newest that nobody has
 * answered yet, or that the plan was found to go around. A plan that comes to the place passed there, and a finding that was answered otherwise is behind the case, or was followed by a failure there that lay on the plan. So is one that nothing shows in force: of 14 such pairs of one compile
 * (2026-12-25) the device had printed that the function took effect in six, and in the other eight the later plan had put right what the first one lacked. And so is one whose place held in another run before it had failed there DEFECT_FAILURES times.
 */
export async function twoPlans(state: State, c: Case): Promise<TwoPlans | undefined> {
  const before = (c.prior ?? []).filter((one) => one.notes !== undefined), findings = [];
  for (const one of before.toReversed()) { const note = await noteIn(c, one.notes!), finding = findingOf(note); if (finding && finding.in_force !== null || laidElsewhere(note)) findings.push({ returns: one.returns, finding }); }
  const second = findings.some((one) => one.finding) ? await newestRun(state, c) : null, asked = second?.passed ? await comparisonsOf(c) : [], seen = new Set<string>();
  if (!second?.passed) return undefined;
  const plan = digestOfPlan(second);
  for (const { returns, finding } of findings) {
    const place = await placeOf(state, c, returns);
    if (place === null || seen.has(place.key)) continue;
    seen.add(place.key);
    // An analysis of a later failure there had found the plan at fault.
    if (finding === undefined || await planComesTo(state, second.steps, place)) continue;
    const there = await counted(state, c, place), answer = asked.findLast((one) => one.plan === plan && join(one.failed) === join(returns));
    if (there.failed < DEFECT_FAILURES && there.runs > there.failed) continue;
    if (answer === undefined || answer.verdict === 'no_longer_tested') return { first: (await runWith(c, returns))!, second, plan, finding, place, ...there, ...(answer ? { answer } : {}) };
  }
  return undefined;
}
/**
 * What the runs say of a case that passes now with the very plan that the device had failed before: how often it came to that place, and how often it failed there. Undefined where another plan passed, for a wait, a read or a script of a test host can be
 * what the first one lacked, and where a later analysis found the plan or the test case at fault.
 */
export async function failedThere(state: State, c: Case): Promise<Pick<DeviceDefect, 'runs' | 'failed' | 'expected' | 'actual'> | undefined> {
  const work = async (run: Run): Promise<string | null> => workOf(JSON.parse(await readFile(run.plan, 'utf8')) as unknown);
  for (const one of (c.prior ?? []).toReversed()) {
    const note = one.notes === undefined ? undefined : await noteIn(c, one.notes), finding = findingOf(note);
    if (laidElsewhere(note)) return undefined;
    const place = finding ? await placeOf(state, c, one.returns) : null, now = place ? await newestRun(state, c) : null;
    if (place && now?.passed && await work(now) === await work((await runWith(c, one.returns))!)) return { ...counts(await runsAt(state, c, place)), expected: finding!.expected, actual: finding!.actual };
  }
  return undefined;
}
const laterPlan = ({ returns, plan }: Pick<Run, 'returns' | 'plan'>, answer: Comparison | undefined): DeviceDefect['passed_later'] => ({ returns, plan, step: answer?.step ?? '', quote: answer?.quote ?? '', reason: answer?.reason ?? '' });
/**
 * What the runs show of a case whose later plan was found not to test the place any more. With DEFECT_FAILURES failures there it ends as a defect of the device, and the earlier plan is the one that is delivered. With fewer it rests on the answer
 * of one model, and the earlier plan has to run again (confirmation).
 */
export async function goneAround(state: State, c: Case): Promise<DeviceDefect | undefined> {
  const two = await twoPlans(state, c);
  if (two === undefined || !holds(two.finding) || two.answer?.verdict !== 'no_longer_tested') return undefined;
  return { ...told(two.finding), runs: two.runs, failed: two.failed, returns: two.first.returns, plan: two.first.plan, passed_later: laterPlan(two.second, two.answer) };
}
/** A plan that runs again as it is, because a later one was found to go around the place at which it had failed. `failed`: the returns of that run; `passed` and `plan`: the returns of the later plan, and its file. */
export interface Confirming { failed: string; passed: string; plan: string }
/**
 * What the run with these returns says of such a plan: the defect, where it is the third failure at the place, and `again` before that. `silent`: it came to no verdict, or cannot be compared. Undefined where the plan did not fail there: the later
 * plan stands then. Nobody analyses such a run. An analyst of it sees the later plan pass and takes what that one does more for what this one lacks, and one such answer would end what two readers have found; the program compares the checks that
 * failed and the lines that were sent (decided 2026-12-25). The place of this run counts where the first one failed at it too, for a check of the first may hold now.
 */
export async function confirmation(state: State, c: Case, { failed, passed, plan }: Confirming, returns: string): Promise<DeviceDefect | 'again' | 'silent' | undefined> {
  const run = await runWith(c, returns), here = run === null || run.passed ? null : await placeOf(state, c, returns);
  if (run === null || !run.passed && here === null) return 'silent';
  const at = async (place: FailurePlace | null): Promise<RunAt[]> => (place === null ? [] : countedAt(state, c, place, failed)), has = (runs: readonly RunAt[], one: string): boolean => runs.some((other) => other.failed && join(other.returns) === join(one));
  const own = await at(here), runs = has(own, failed) ? own : await at(await placeOf(state, c, failed)), first = await runWith(c, failed), finding = first === null ? undefined : findingOf(await noteIn(c, notesOf(c, first)));
  if (!has(runs, returns) || finding === undefined) return undefined;
  const count = counts(runs);
  if (count.failed < DEFECT_FAILURES) return 'again';
  return { ...told(finding), ...count, returns, plan: run.plan, analysed: failed, passed_later: laterPlan({ returns: passed, plan }, (await comparisonsOf(c)).findLast((one) => join(one.failed) === join(failed) && join(one.passed) === join(passed))) };
}
/** Notes that the later of two plans stands after all, so that nobody acts on the answer again. */
export async function notConfirmed(c: Pick<Case, 'k'>, { failed, passed }: Pick<Confirming, 'failed' | 'passed'>, sentBack?: StopKind): Promise<void> {
  const answer = (await comparisonsOf(c)).findLast((one) => join(one.failed) === join(failed) && join(one.passed) === join(passed));
  if (answer) await keepComparison(c, { ...answer, verdict: 'not_confirmed', ...(sentBack ? { sent_back: sentBack } : {}) });
}
/** What sent the earlier plan of a case back that was to run again, where the case stands by the later plan, with which its newest run passed. Whether the device has a defect there is open then. */
export async function unconfirmed(state: State, c: Case): Promise<StopKind | undefined> {
  const left = (await comparisonsOf(c)).filter((one) => one.sent_back !== undefined), last = left.length ? await newestRun(state, c) : null;
  return last?.passed ? left.findLast((one) => one.plan === digestOfPlan(last))?.sent_back : undefined;
}
