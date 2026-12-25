// When a failure ends its case as a defect of the device.
//
// An analysis that lays a failure on the device was wrong too often to end a case by itself, and running the same plan again does not tell either: a plan that leaves out a setting gets the same output every time. What tells is whether somebody else
// finds something to change. After a finding that holds the case goes to a writer like any other that failed, with the finding in its task, and the writer is free to change the plan or to hand it in as it is.
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readNotesForModel, type CaseNote, type DefectCandidate } from './delivery.ts';
import { newestRun, placeOf, planComesTo, runsAt, runWith, type FailurePlace, type Run } from './failure-place.ts';
import type { CaseView, StateView } from './round-position.ts';
import { loggedAs } from './last-round.ts';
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
  /** The returns of the run it was found in, and the plan that ran there. That plan is the one that is delivered. */
  returns: string; plan: string;
  /** A later plan passed, and does not do any more at that place what the author asks for. `reason` is a model's; the quote was looked for in the two plans. */
  passed_later?: { returns: string; step: string; quote: string; reason: string };
}
type Case = Pick<CaseView, 'k' | 'autoid' | 'plan' | 'prior'> & { defect_after?: string };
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
async function counted(state: State, c: Case, place: FailurePlace): Promise<{ runs: number; failed: number }> {
  const runs = await runsAt(state, c, place, c.defect_after);
  return { runs: runs.length, failed: runs.filter((run) => run.failed).length };
}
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
/** Whether only the question that earlier analyses were not asked keeps the case from ending with what is on record: its newest run failed so often at the same place, and the finding on it says nothing of what was in force. */
export async function unasked(state: State, c: Case, returns: string, note: CaseNote | undefined): Promise<boolean> {
  const finding = findingOf(note), shown = finding !== undefined && finding.in_force === undefined ? await shownOf(state, c, returns, note) : undefined;
  return shown !== undefined && shown.failed >= DEFECT_FAILURES;
}

/** What was answered on two plans of a case (functions/plan-comparison.ts). `failed` and `passed`: the returns of the two runs; `plan`: the digest of what the second one sends and checks. `not_known`: nobody gave an answer that holds. */
export interface Comparison { failed: string; passed: string; plan: string; verdict: 'still_tested' | 'no_longer_tested' | 'not_known'; step?: string; quote?: string; reason?: string }
const comparisonsFile = (c: Pick<Case, 'k'>): string => join('cases', c.k, 'comparisons.json');
export async function comparisonsOf(c: Pick<Case, 'k'>): Promise<Comparison[]> {
  const kept: unknown = existsSync(comparisonsFile(c)) ? await readFile(comparisonsFile(c), 'utf8').then((text) => JSON.parse(text)).catch(() => null) : null;
  return isRecord(kept) && Array.isArray(kept.comparisons) ? kept.comparisons as Comparison[] : [];
}
export async function keepComparison(c: Pick<Case, 'k'>, one: Comparison): Promise<void> {
  await mkdir(join('cases', c.k), { recursive: true });
  await replaceFile(comparisonsFile(c), JSON.stringify({ schema: 'plan-comparisons@1', comparisons: [...await comparisonsOf(c), one] }, null, 2) + '\n');
}
/** Two plans of a case: one that failed, with what its analysis laid on the device, and the later one that passed without coming to that place. `answer`: what was said of the two. */
export interface TwoPlans { first: Run; second: Run; plan: string; finding: DefectCandidate; place: FailurePlace; answer?: Comparison }
const digestOfPlan = (run: Run): string => sha256(JSON.stringify(run.steps.filter((step) => !step.cleanup).map(({ call, line, cell, checks }) => [call, line, cell, checks.map((check) => [check.op === 'not_found', loggedAs(check)])])));
/**
 * A plan can pass because it leaves out the place at which the device had failed. Where the newest run of a case passed, each earlier finding on the device is looked at whose place that plan does not come to: the newest that nobody has
 * answered yet, or that the plan was found to go around. A plan that comes to the place passed there, and a finding that was answered otherwise is behind the case.
 */
export async function twoPlans(state: State, c: Case): Promise<TwoPlans | undefined> {
  const before = (c.prior ?? []).filter((one) => one.notes !== undefined), findings = [];
  for (const one of before.toReversed()) { const finding = findingOf(await noteIn(c, one.notes!)); if (finding) findings.push({ returns: one.returns, finding }); }
  const second = findings.length ? await newestRun(state, c) : null, asked = second?.passed ? await comparisonsOf(c) : [], seen = new Set<string>();
  if (!second?.passed) return undefined;
  const plan = digestOfPlan(second);
  for (const { returns, finding } of findings) {
    const place = await placeOf(state, c, returns);
    if (place === null || seen.has(place.key)) continue;
    seen.add(place.key);
    if (await planComesTo(state, second.steps, place)) continue;
    const answer = asked.findLast((one) => one.plan === plan && join(one.failed) === join(returns));
    if (answer === undefined || answer.verdict === 'no_longer_tested') return { first: (await runWith(c, returns))!, second, plan, finding, place, ...(answer ? { answer } : {}) };
  }
  return undefined;
}
/** What the runs say of a case that passes now at the place at which the device had failed before, with the same lines sent to it: how often it came there, and how often it failed. Undefined where there was no such failure. */
export async function failedThere(state: State, c: Case): Promise<Pick<DeviceDefect, 'runs' | 'failed' | 'expected' | 'actual'> | undefined> {
  for (const one of (c.prior ?? []).toReversed()) {
    const finding = one.notes === undefined ? undefined : findingOf(await noteIn(c, one.notes)), place = finding ? await placeOf(state, c, one.returns) : null, now = place ? await newestRun(state, c) : null;
    if (now?.passed && await planComesTo(state, now.steps, place!)) return { ...await counted(state, { ...c, defect_after: undefined }, place!), expected: finding!.expected, actual: finding!.actual };
  }
  return undefined;
}
/** The defect that a case ends with whose later plan was found not to test the place any more. The earlier plan is the one that is delivered. */
export async function goneAround(state: State, c: Case): Promise<DeviceDefect | undefined> {
  const two = await twoPlans(state, c), answer = two?.answer;
  if (two === undefined || answer?.verdict !== 'no_longer_tested') return undefined;
  return { ...told(two.finding), ...await counted(state, c, two.place), returns: two.first.returns, plan: two.first.plan, passed_later: { returns: two.second.returns, step: answer.step ?? '', quote: answer.quote ?? '', reason: answer.reason ?? '' } };
}
