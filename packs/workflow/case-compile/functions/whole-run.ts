// The last step of a compile of more than one batch. As soon as every case has passed with the plan it has, or is out, all of them run in one workbook, from its beginning to its end, and that workbook is what is delivered:
// "我要的是整篇用例上机执行成功 为什么分批次？" (the owner, 2026-12-24). Where one workbook cannot hold them they run in as few as it takes, each of them as a whole (put-together.ts).
//
// Until 3.43.0 every batch ran as a whole before that. In one compile of 143 cases that took 68 minutes of the devices, and none of these runs found anything: of 258 cases that had passed not one failed in them. A batch runs as a whole only where
// there is no run of all cases, or where that was given up. Then it is what is delivered.
import { logSecond, reversedClock } from './log-clock.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ranJob, trailingUnreached } from './delivery.ts';
import { bytesForCases, roomForCases, rowsOfCase } from './generate.ts';
import { inFewest, type Room } from './put-together.ts';
import { jobSeconds } from './profile.ts';
import { readSlots } from './slots.ts';
import { isRecord } from './text.ts';

/** How often the cases run as a whole at the most. */
export const MAX_WHOLE_RUNS = 3;
/** Whether there is no further run of all cases after one that did not pass. This is the one place that says so: a limit by the time on the devices takes the place of the number here. */
export const lastWholeRun = (whole: Pick<WholeRun, 'n'>): boolean => whole.n >= MAX_WHOLE_RUNS;
/** Whether there was no run of all cases for the one reason that the Hub gave no judgement of their records: a later launch asks it once more before it delivers. */
export const unjudgedTogether = (whole: Pick<WholeRun, 'n' | 'result' | 'why'>): boolean => whole.n === 0 && whole.result === 'none' && whole.why?.kind === 'unjudged';
export interface Split { rows?: true; time?: { seconds: number; limit: number; more?: true } }
/** Why the batches are delivered, or some of them, each in the workbook in which it passed as a whole. `time`: one would take longer than a job may, `seconds` with the fifth more, and `more` than that where it is not known how long one of them took. `cut`: the executor ended the whole run at its time limit. `refused`: the Hub did not judge
 * the workbook of all cases correct, or opened no run for it. `unsent`: it never reached the devices; until 3.46 that ended the run of all cases. `workbooks`: how many it takes to hold the cases, where one does not. */
export type NotWhole = { kind: 'time'; seconds: number; limit: number; workbooks?: number; more?: true } | { kind: 'cut'; limit: number } | { kind: 'rows' } | { kind: 'refused' | 'unjudged' | 'unsent'; said: string };
/**
 * Where a case that goes into a whole run had passed before: the returns of that run, the part of its batch, and a copy of its plan. `before`: that was under an earlier version of the pack. `part` is the workbook of the whole run it
 * goes into, and `alone` says that no other batch is in that one.
 */
export interface PassedApart { passed_in: string; before?: true; went_back?: string; part_before?: number; plan: string; part: number; alone?: true }
/** The whole run in the state of a compile. It is under way as long as it has no result, or has passed: then every case of it passed in its last run, as the returns say. */
export interface WholeRun {
  /** How many runs of the whole have been opened, and how many plan runs the compile had before the first of them: the merges of the later ones are whole runs. `not_passed`: how many of them were on the devices and did not pass. */
  n: number; from: number; not_passed?: number;
  /** `failed`: none of the runs passed. `none`: there was none. Each batch that has not passed as a whole runs so then, and the batches are delivered. */
  result?: 'failed' | 'none';
  /** The plan run of the last of them, where they were given up. What came back in its round says nothing of the cases any more. */
  last?: string;
  why?: NotWhole;
  /** How many of its workbooks passed as a whole all the same, where it takes more than one. They are delivered as they ran there. */
  passed?: number;
  /** Why it takes more than one workbook, where it does. `rows`: one has no room for all cases, by its rows, its bytes or how many cases it may have. `time`: one with all cases would take longer than a job may, as in NotWhole. */
  split?: Split;
  /** By case (k). */
  apart: Record<string, PassedApart>;
  /** The cases that did not pass in one of the runs, and those that were written again since the first of them: their plans had not passed before. */
  missed: string[]; written: string[];
  /** By case (k), the user's words by which its failure there is a defect of the device, where the run was given up after that. The case is back in the workbook that it had passed in, and is delivered. */
  ruled?: Record<string, string[]>;
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8').catch(() => 'null'));
/** The job of a run that came back, from the folder of its returns. `seconds`: from its beginning to its end at the Hub. The hand-in is in it, so it is longer than the devices were at work. */
export async function jobOf(returns: string): Promise<{ rows: Array<Record<string, unknown>>; aborted: boolean; seconds: number | null } | null> {
  const index = await readJson(join(returns, 'index.json')), job = isRecord(index) && Array.isArray(index.jobs) ? ranJob(index.jobs.filter(isRecord)) : undefined;
  const ran = isRecord(index) && isRecord(index.ran) ? (Date.parse(String(index.ran.to)) - Date.parse(String(index.ran.from))) / 1000 : 0;
  return job ? { rows: (job.rows as unknown[]).filter(isRecord), aborted: (job as Record<string, unknown>).aborted !== undefined, seconds: ran > 0 ? ran : null } : null;
}
// The workbook has a single executor clock. A missing log is a gap between
// recorded cases, not a reset. Never compare its timestamps with the Hub's.
async function durations(returns: string) {
  const job = await jobOf(returns), rows = job?.rows ?? [];
  const intervals = await Promise.all(rows.map(async ({ item, log }) => {
    const text = typeof log === 'string' ? await readFile(join(returns, log), 'utf8').catch(() => '') : '';
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    const from = logSecond(lines[0] ?? ''), to = logSecond(lines.at(-1) ?? '');
    return { item: String(item), from, to, backwards: reversedClock(text) || from !== null && to !== null && to < from };
  }));
  const times = intervals.flatMap(({ from, to }) => [from, to].filter(t => t !== null));
  const backwards = intervals.some(row => row.backwards);
  const estimated = backwards || times.length === 0;
  const elapsed = estimated ? 0 : Math.max(...times) - Math.min(...times);
  const average = job?.seconds && rows.length ? job.seconds / rows.length : null;
  const begun = intervals.flatMap(({ from, to }) => from !== null && to !== null ? [from] : []).sort((a, b) => a - b);
  const seconds = new Map<string, number | null>();
  for (const { item, from, to } of intervals) {
    if (estimated) seconds.set(item, average);
    else if (from === null || to === null) seconds.set(item, null);
    else {
      const took = (begun.find(next => next > from) ?? to) - from;
      seconds.set(item, took > 0 ? took : null);
    }
  }
  return { seconds, estimated, elapsed: elapsed > 0 ? elapsed : null };
}

export async function secondsOnDevice(returns: string): Promise<number | null> {
  return (await durations(returns)).elapsed;
}
/** Whether anything of a case came back from the devices: its row has a log or a session. */
export const hasOutput = (row: Record<string, unknown>): boolean => typeof row.log === 'string' || (isRecord(row.sessions) && Object.keys(row.sessions).length > 0);
/**
 * What a whole run has to have time for: what its cases took when they ran last and a fifth more, and more than that where it is not known of one of them. Null where it is known of none. An estimate from the Hub alone cannot rule out a whole run: of 65 runs of one
 * compile the hand-in and the wait for the answer took 146 seconds at the least and 331 in the middle, and a whole run has them once.
 */
export const secondsNeeded = (took: ReadonlyArray<number | null>): number | null => { const known = took.filter((seconds) => seconds !== null); return known.length ? Math.ceil(known.reduce((sum, seconds) => sum + seconds, 0) * A_FIFTH_MORE) : null; };
const A_FIFTH_MORE = 1.2;
/**
 * Whether the executor ended a run at its time limit: the cases at the end of the workbook have no output, no case ended the run, and the devices had been at work for about as long as a job may take. A job has a beginning and an end that
 * stand in the log of no case. Where the logs have no times (the 20 workbooks that one compile delivered on 2026-12-24 have none) those at the Hub count. Without either, the missing tail decides as before.
 */
export async function endedAtLimit(returns: string, limit: number): Promise<boolean> {
  const job = await jobOf(returns);
  if (job === null || job.aborted) return false;
  const reached = job.rows.map((row) => ({ item: String(row.item), reached: hasOutput(row) }));
  if (trailingUnreached(reached.map(({ item }) => item), reached) === null) return false;
  const seconds = await secondsOnDevice(returns) ?? job.seconds;
  return seconds === null || seconds >= limit * 0.9;
}

/**
 * How long each case of a run had the devices, in seconds: from the first line of its log to the first line of the next one's, by their time stamps, or to its own last where none follows. Where those times are missing, the mean for the Hub job is only an estimate. What lies between two cases is
 * time on the devices too: in 14 workbooks of one compile their logs from the first line to the last made up 5,678 of 6,958 seconds.
 */
export async function secondsByCase(returns: string): Promise<Map<string, number | null>> {
  return (await durations(returns)).seconds;
}

/**
 * The workbooks of a whole run: which batches go into each, by their numbers, and what it has to have time for. `seconds` includes estimates from the Hub. In that case `measured` is the time needed for the cases with reliable logs alone,
 * with the same margin. `apart`: why there is more than one, as `split` of WholeRun says it.
 */
export interface WholePlan { workbooks: Array<{ batches: number[]; seconds: number | null; more?: true; estimated?: true; measured?: number | null }>; apart: Split }
/** A case that has passed: its batch, or the part of it, the folder of the returns of the run it passed in, and that of its merge, where the plans of that run were kept. */
export interface PassedCase { autoid: string; batch: number; returns: string; merge?: string }
/** How many rows each case takes in the workbook of a merge, by its number. A case whose plan cannot be read there is not among them. */
async function rowsIn(merge: string | undefined): Promise<Map<string, number>> {
  if (merge === undefined) return new Map();
  const [run, submission] = await Promise.all(['run.json', 'submission.json'].map(async (name) => readJson(join(merge, 'plan-run', name)).catch(() => null))), record = isRecord(run) && isRecord(run.run) ? run.run : run;
  const autoids = new Map(isRecord(record) && Array.isArray(record.items) ? record.items.filter(isRecord).map((item) => [item.id, isRecord(item.fields) ? String(item.fields.autoid) : '']) : []);
  return new Map((isRecord(submission) && Array.isArray(submission.items) ? submission.items.filter(isRecord) : []).flatMap((item) => {
    const autoid = autoids.get(item.item), claim = isRecord(item.slots) && Array.isArray(item.slots.plan) ? item.slots.plan[0] : undefined, read = isRecord(claim) ? readSlots(claim.data) : undefined;
    return autoid && read?.ok ? [[autoid, rowsOfCase(read.slots)] as const] : [];
  }));
}
const ROW = /<row r="\d+"[^>]*>(?:<c r="A\d+"[^>]*><is><t[^>]*>([^<]*)<\/t>)?[\s\S]*?<\/row>/g;
/**
 * How many bytes each case takes in the workbook of a merge beside the rows of the template, by its number. The file is not compressed (zip-store.ts), so its rows stand in it as they are. In the sheet of the steps an empty row stands behind each
 * case, as the template has it. A case has its number in its first row there, and in each of its rows in the other sheets. The numbers of the rows are left out: further down they are longer, and so are those of the template.
 */
export async function bytesIn(merge: string | undefined): Promise<Map<string, number>> {
  const file = merge === undefined ? '' : await readFile(join(merge, 'case.xlsx'), 'latin1').catch(() => ''), sizes = new Map<string, number>();
  let own: string | undefined, rows = 0, bytes = 0;
  const bytesOf = (row: string): number => row.replace(/(<(?:row|c) r="[A-Z]*)\d+/g, '$1').length;
  const ended = (empty = 0): void => { if (own !== undefined) sizes.set(own, (sizes.get(own) ?? 0) + bytes - rows * empty); own = undefined; rows = bytes = 0; };
  for (const [row, autoid] of file.matchAll(ROW)) {
    if (autoid) { ended(); own = autoid; }
    if (row.includes('<t') || row.includes('<v>')) { rows++; bytes += bytesOf(row); } else ended(bytesOf(row));
  }
  ended();
  return sizes;
}
/** `cases`: in the order of the mind map. `profile`: that of the environment, as the plan run holds it. */
export async function planWhole(cases: readonly PassedCase[], profile: unknown): Promise<WholePlan> {
  const merges = new Map(await Promise.all([...new Set(cases.map(({ merge }) => merge))].map(async (merge) => [merge, { rows: await rowsIn(merge), bytes: await bytesIn(merge) }] as const)));
  const sum = (own: readonly PassedCase[], what: 'rows' | 'bytes'): number => own.reduce((all, { autoid, merge }) => all + (merges.get(merge)![what].get(autoid) ?? 0), 0);
  const spans = new Map(await Promise.all([...new Set(cases.map(({ returns }) => returns))].map(async (returns) => [returns, await durations(returns)] as const)));
  const batches = [...Map.groupBy(cases, ({ batch }) => batch)].map(([batch, own]) => ({ batch, own }));
  let room: Room = { rows: Infinity, bytes: Infinity };
  const doc = isRecord(profile) ? { ...profile, certification: isRecord(profile.runtime) ? profile.runtime.certification : undefined } : {};
  try { room = { rows: roomForCases(doc as unknown as Parameters<typeof roomForCases>[0]), bytes: bytesForCases(doc as unknown as Parameters<typeof bytesForCases>[0]) }; } catch { /* The merge of the workbook says then whether there is room. */ }
  // So it does where the plan or the workbook of a case cannot be read any more. A later version of the pack can have a step more in every case: one such step has 343 bytes, less than a hundredth of a full workbook with as many cases as it may have.
  const took = (own: readonly PassedCase[]): Array<number | null> => own.map(({ autoid, returns }) => spans.get(returns)!.seconds.get(autoid) ?? null);
  // An estimate from the Hub parts no workbooks, and rules out no whole run (secondsNeeded).
  const measured = (own: readonly PassedCase[]): Array<number | null> => own.map((one) => (spans.get(one.returns)!.estimated ? null : took([one])[0]!));
  const needs = (own: readonly PassedCase[]): Omit<WholePlan['workbooks'][number], 'batches'> => {
    const sure = own.filter(({ returns }) => !spans.get(returns)!.estimated);
    return { seconds: secondsNeeded(took(own)), ...(sure.length < own.length ? { estimated: true as const, measured: secondsNeeded(took(sure)) } : {}), ...(took(own).includes(null) ? { more: true as const } : {}) };
  };
  // A case of which no time is known counts for none: the executor ends a run that takes too long after all (endedAtLimit), and the batches are delivered then.
  const sizes = batches.map(({ batch, own }) => ({ batch, cases: own.length, rows: sum(own, 'rows'), bytes: Math.ceil(sum(own, 'bytes') * 1.01), seconds: measured(own).reduce<number>((all, seconds) => all + (seconds ?? 0), 0) }));
  const limit = jobSeconds(profile), books = inFewest(sizes, { ...room, seconds: limit / A_FIFTH_MORE }), known = measured(cases), seconds = secondsNeeded(known);
  return {
    workbooks: books.map((book) => ({ batches: book, ...needs(batches.filter(({ batch }) => book.includes(batch)).flatMap(({ own }) => own)) })),
    apart: books.length > 1 ? { ...(inFewest(sizes, room).length > 1 ? { rows: true as const } : {}), ...(seconds !== null && seconds > limit ? { time: { seconds, limit, ...(known.includes(null) ? { more: true as const } : {}) } } : {}) } : {},
  };
}

/** How many workbooks the cases were put into for it. */
export const wholeBooks = (whole: WholeRun): number => new Set(Object.values(whole.apart).map(({ part }) => part)).size;
/** The cases as they ran for it, in the words of a sentence. */
const together = (books: number): string => (books > 1 ? `用例合成 ${books} 份 Excel ` : '全部用例合在一起');
/** Why the delivered workbooks are several, for people: what kept the cases from running in one, and which did not pass where they did. `name` gives a case as people know it. */
export function whyDelivered(whole: WholeRun, workbooks: number, name: (k: string) => string, delivered: (k: string) => boolean): string | undefined {
  if (workbooks < 2) return undefined;
  const { why, passed } = whole, books = wholeBooks(whole), ruled = Object.keys(whole.ruled ?? {}).filter(delivered), missed = `${whole.missed.length ? `合在一起执行时没有通过的用例：${whole.missed.map(name).join('、')}。` : ''}${ruled.length ? `其中用户认定是设备缺陷的：${ruled.map(name).join('、')}。它们分开执行时通过，照常交付。` : ''}`;
  if (whole.result === 'failed' && why?.kind !== 'cut') {
    const then = why?.kind === 'refused' ? '；再合成的 Excel 没有通过检查' : why?.kind === 'unjudged' ? '；再合成的 Excel，Hub 两次都没有给出检查结论' : why?.kind === 'unsent' ? '；再合成的 Excel 没有发到设备' : '';
    return `把${together(books)}执行了 ${whole.not_passed ?? 0} 次，${passed ? `只有 ${passed} 份全部通过` : '没有一次全部通过'}${then}。${passed ? '其余用例' : ''}交付的是分开执行时通过的 Excel。${why?.kind === 'time' ? whyNotWhole(why) : ''}${missed}`;
  }
  if (why) return `${whyNotWhole(why, books)}${missed}`;
  return whole.split?.time ? `${whole.split.rows ? '一份 Excel 放不下全部用例，' : ''}全部用例合在一起${takes(whole.split.time)}，所以分成几份执行。` : whole.split?.rows ? ONE_IS_FULL : undefined;
}

const ONE_IS_FULL = '一份 Excel 放不下全部用例，所以分成几份执行。';
const upTo = (seconds: number): number => Math.ceil(seconds / 60), within = (seconds: number): number => Math.floor(seconds / 60);
const takes = ({ seconds, limit, more }: NonNullable<Split['time']>): string => `要执行${more ? ` ${upTo(seconds)} 分钟以上` : `约 ${upTo(seconds)} 分钟`}，超过这套测试环境一次执行的时限 ${within(limit)} 分钟`;
/** Why the workbooks were not run as one, in one sentence for people. `books`: how many the cases were put into for it. */
export function whyNotWhole(why: NotWhole, books = 1): string {
  switch (why.kind) {
    case 'time': return why.workbooks === undefined ? `全部用例合在一起${takes(why)}，所以没有这样执行。` : `全部用例要分成 ${why.workbooks} 份，其中一份${takes(why)}，所以这一份没有合在一起执行。`;
    case 'cut': return `${together(books)}执行时，${books > 1 ? '有的' : ''}到了这套测试环境一次执行的时限 ${within(why.limit)} 分钟还没有执行完。`;
    case 'rows': return ONE_IS_FULL;
    case 'unjudged': return books > 1 ? `${together(books)}以后，有的 Hub 两次都没有给出检查结论，没有执行。` : 'Hub 两次都没有给出全部用例合在一起的检查结论，所以没有合在一起执行。';
    case 'refused': case 'unsent': { const what = why.kind === 'refused' ? '没有通过检查' : '没有发到设备'; return books > 1 ? `${together(books)}以后，有的${what}，没有执行。` : `全部用例合在一起的 Excel ${what}，所以没有合在一起执行。`; }
  }
}
