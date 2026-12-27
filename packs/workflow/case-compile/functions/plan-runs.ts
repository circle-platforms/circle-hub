// The runs of a case that a compile has on record: the plan that ran in each, its log and what came of it, also of those under an earlier version of the pack.
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { concludes, ranJob } from './delivery.ts';
import { buildOf, planIn } from './device-runs.ts';
import { failedOutputs } from './failure-packet.ts';
import { misreadChecks } from './host-reply.ts';
import { failedReplies, stepsOf, type RunStep } from './last-round.ts';
import { deviceLineOf } from './profile.ts';
import { extractCaseDeviceEvidence, parsePriorPlanSnapshot, type DeviceReturnEvidence, type PriorPlanSnapshot } from './rework-history.ts';
import { DELIVER_PREFIX, roundDirectories, roundReturns, roundRows, type CaseView, type StateView } from './round-position.ts';
import { workOf } from './same-plan.ts';
import { callFacts } from './step-text.ts';
import { isRecord } from './text.ts';

type Rounds = Pick<StateView, 'plan_dir' | 'plan_history'>;
type Case = Pick<CaseView, 'autoid' | 'plan'>;
/**
 * A run that passed or failed. `returns`: the folder of its device returns; `plan`: the file of the plan that ran, and `work` what that sends and checks (same-plan.ts); `merge`: the run of its workbook. `delivery`: it was one of the runs for
 * delivery, in which the cases of a workbook, or of all, run together after each of them had passed. `older`: its round was opened under a version of the pack whose analyses meant something else by `transient`.
 */
export interface Run { returns: string; round: string; merge: string; passed: boolean; plan: string; work: string; steps: RunStep[]; log: string; delivery: boolean; older: boolean }
/** Until 3.45 an analysis said `transient` of what can pass when the same plan runs again. Since 3.46.0 it says that the cause lies outside the device. */
async function openedBefore(round: string): Promise<boolean> {
  const pack: unknown = await readFile(join(round, 'plan-run', 'run.json'), 'utf8').then((text) => (JSON.parse(text) as { pack?: unknown }).pack, () => undefined), [major, minor] = (/@(\d+)\.(\d+)\./.exec(String(pack)) ?? []).slice(1).map(Number);
  return major !== undefined && (major < 3 || major === 3 && minor! < 46);
}
type Rows = ReturnType<typeof roundRows>;
// The returns of a round that an earlier version of the pack wrote in another form are refused where they are read: such a round says nothing here.
const rowsIn = async (round: string): Promise<Rows> => roundRows(await roundReturns(round).catch(() => []));
/** The run of a case in a round. One that another case kept from running, that the Hub could not prove, that came to no verdict, or that passed on the reply to another command is none. */
async function runIn(round: string, c: Case, rows?: Rows): Promise<Run | null> {
  const found = (rows ?? await rowsIn(round)).get(c.autoid);
  if (!found || found.row.not_executed !== undefined || found.row.unproven !== undefined || found.row.misread !== undefined || !concludes(found.row.verdict) || found.row.verdict === 'error') return null;
  const passed = found.row.verdict === 'pass', log = typeof found.row.log === 'string' ? await readFile(join(found.dir, found.row.log), 'utf8').catch(() => '') : '', kept = await planIn(round, c.plan.item, c.plan.index), work = kept === null ? null : workOf(kept.plan);
  if (kept === null || work === null || passed && misreadChecks(log, 'passed').length) return null;
  return { returns: found.dir, round, merge: String(found.index.run), passed, plan: kept.file, work, steps: stepsOf(parsePriorPlanSnapshot(kept.plan, new Set(), 'the plan that ran')), log, delivery: basename(round).startsWith(DELIVER_PREFIX), older: await openedBefore(round) };
}
const json = async (file: string): Promise<unknown> => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
interface CameBack { evidence: DeviceReturnEvidence; plan: PriorPlanSnapshot; sessions: ReadonlyMap<string, { path: string; text: string }> }
const READ = new WeakMap<Run, Promise<CameBack | null>>();
/** What came back of a run, held against the plan that ran: from the returns and the plan of its round, whoever analysed it and under which version. Null where that cannot be read. */
async function cameBack({ round, plan }: Run, c: Case): Promise<CameBack | null> {
  const found = (await rowsIn(round)).get(c.autoid), [kept, profile, record] = await Promise.all([plan, join(round, 'plan-run', 'sources', 'profile.json'), join(round, 'plan-run', 'run.json')].map(json));
  if (!found || !isRecord(kept) || !isRecord(profile) || !Array.isArray(profile.allowed)) return null;
  const read = async (name: unknown): Promise<string | null> => (typeof name === 'string' ? readFile(join(found.dir, name), 'utf8').catch(() => null) : null), sessions = new Map<string, { path: string; text: string }>(), allowed = profile.allowed.filter(isRecord) as never;
  for (const [name, file] of Object.entries(isRecord(found.row.sessions) ? found.row.sessions : {})) { const text = await read(file); if (text !== null) sessions.set(name, { path: String(file), text }); }
  const job = ranJob((found.index.jobs as unknown[]).filter(isRecord));
  try {
    const sent = { ...parsePriorPlanSnapshot(kept, new Set(), 'the plan that ran'), planRun: String(job?.plan_run ?? '') };
    const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: found.index, caseIds: new Set([String(found.row.item)]), sessionTexts: sessions, logText: await read(found.row.log), priorPlan: sent, deviceLine: deviceLineOf({ allowed }), facts: callFacts(allowed, isRecord(record) ? record.command_policy : undefined) });
    return evidence && { evidence, plan: sent, sessions };
  } catch { return null; }
}
const backOf = (run: Run, c: Case): Promise<CameBack | null> => { const known = READ.get(run) ?? cameBack(run, c); READ.set(run, known); return known; };
/** The steps of its plan that configure a device and whose replies are not in what came back of a run, by their places in it (DeviceReturnEvidence.unanswered). Undefined where none is missing, and where what came back cannot be read. */
export const repliesLacked = async (run: Run, c: Case): Promise<number[] | undefined> => (await backOf(run, c))?.evidence.unanswered;
/** Whether a run says nothing of the configuration of its plan: some of these replies are missing, so that nobody knows whether the device had what the case needs. */
export const lacksReplies = async (run: Run, c: Case): Promise<boolean> => await repliesLacked(run, c) !== undefined;
/** What the failed checks of a run were given, from its log and from its sessions (failedOutputs of failure-packet.ts). */
export async function outputsRead(run: Run, c: Case): Promise<string[]> { const back = await backOf(run, c); return failedOutputs(run.log, back ? failedReplies(run.log, back.plan, back.evidence, back.sessions) : []); }
/** The rounds on the build that the compile is at, oldest first. */
async function roundsHere(state: Rounds): Promise<string[]> {
  const rounds = roundDirectories(state), builds = await Promise.all(rounds.map(buildOf));
  return rounds.filter((_, n) => builds[n] === builds.at(-1));
}
/** The runs of a case on that build, oldest first. */
export async function runsOf(state: Rounds, c: Case): Promise<Run[]> { return (await Promise.all((await roundsHere(state)).map((round) => runIn(round, c)))).filter((run) => run !== null); }
/** The newest of them, without those that were set aside with a run of all cases. Null where there is none. */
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
/** Whether a case passed the last time it ran, whatever its runs before said. */
export async function passedLast(state: Rounds & Pick<StateView, 'whole_aside'>, c: Case): Promise<boolean> {
  for (const round of (await roundsHere(state)).reverse()) { const row = (await rowsIn(round)).get(c.autoid); if (row && !state.whole_aside?.includes(String(row.index.run))) return (await runIn(round, c))?.passed === true; }
  return false;
}
/** The returns of the runs in which a case passed, whatever its plan was. */
export async function passedReturns(state: Pick<Rounds, 'plan_dir' | 'plan_history'>, c: Pick<Case, 'autoid'>): Promise<string[]> { return (await Promise.all(roundDirectories(state).map(rowsIn))).flatMap((rows) => { const found = rows.get(c.autoid); return found?.row.verdict === 'pass' ? [found.dir] : []; }); }
/** The plan with which a case went to the devices the last time, whatever came of that. */
export async function ranLast(state: Rounds & Pick<StateView, 'whole_aside'>, c: Case): Promise<Record<string, unknown> | undefined> {
  for (const round of (await roundsHere(state)).reverse()) { const row = (await rowsIn(round)).get(c.autoid); if (row && !state.whole_aside?.includes(String(row.index.run))) return (await planIn(round, c.plan.item, c.plan.index))?.plan; }
  return undefined;
}
/** Whether the returns of a round have a row of a case, whatever that says. */
export const ranIn = async (round: string, c: Pick<Case, 'autoid'>): Promise<boolean> => (await rowsIn(round)).has(c.autoid);
/** How often this plan of a case went to the devices in the rounds behind this one, or in all where none is named, on the build that the compile is at, also where its run came to no verdict. */
export async function sentSince(state: Rounds, c: Case, round: string | undefined, work: string): Promise<number> {
  const rounds = await roundsHere(state), sent = async (one: string): Promise<boolean> => await ranIn(one, c) && workOf((await planIn(one, c.plan.item, c.plan.index))?.plan) === work;
  return (await Promise.all(rounds.slice(round === undefined ? 0 : rounds.indexOf(round) + 1).map(sent))).filter(Boolean).length;
}
/** The run with these returns. */
export const runWith = (c: Case, returns: string): Promise<Run | null> => runIn(dirname(returns), c);
