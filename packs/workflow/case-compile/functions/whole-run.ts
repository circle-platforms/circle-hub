// The last step of a compile of more than one batch. Every batch passes as a whole first, in a workbook of its own. Then all the cases that passed run once more in one workbook, from its beginning to its end, and that workbook
// is what is delivered: "我要的是整篇用例上机执行成功 为什么分批次？" (the owner, 2026-12-24). Where one workbook cannot hold them they run in as few as it takes, each of them as a whole (put-together.ts). Where one would take longer
// than a job may, there is no such run of it, and the workbooks stay as they passed.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ranJob, trailingUnreached } from './delivery.ts';
import { recipesOfFiles } from './generate-workbook.ts';
import { inFewest, type Together } from './put-together.ts';
import { isRecord } from './text.ts';

/** How often the cases run as a whole at the most. */
export const MAX_WHOLE_RUNS = 3;
/** Why the workbooks are delivered, or some of them, as they passed one by one. `time`: one would take longer than a job may, `seconds` with the fifth more, and `more` than that where it is not known how long one of them took. `cut`: the executor ended the whole run at its time limit. `refused`: the Hub did not judge
 * the workbook of all cases correct, or opened no run for it. `unsent`: it never reached the devices. `batches`: fewer than two workbooks have passed as a whole. `workbooks`: how many it takes to hold the cases, where one does not. */
export type NotWhole = { kind: 'time'; seconds: number; limit: number; workbooks?: number; more?: true } | { kind: 'cut'; limit: number } | { kind: 'rows' } | { kind: 'refused' | 'unsent'; said: string } | { kind: 'batches' };
/** Where a case that goes into a whole run had passed before: the returns of that run, the part of its batch, and a copy of its plan. `part` is the workbook of the whole run it goes into. */
export interface PassedApart { passed_in: string; part_before?: number; plan: string; part: number }
/** The whole run in the state of a compile. It is under way as long as it has no result, or has passed: then every case of it passed in its last run, as the returns say. */
export interface WholeRun {
  /** How many runs of the whole have been opened, and how many plan runs the compile had before the first of them: the merges of the later ones are whole runs. `not_passed`: how many of them were on the devices and did not pass. */
  n: number; from: number; not_passed?: number;
  /** `failed`: none of the runs passed. `none`: there was none. The workbooks are delivered as they passed before then. */
  result?: 'failed' | 'none';
  why?: NotWhole;
  /** How many of its workbooks passed as a whole all the same, where it takes more than one. They are delivered as they ran there. */
  passed?: number;
  /** Why it takes more than one workbook, where it does. */
  split?: { rows?: true };
  /** By case (k). */
  apart: Record<string, PassedApart>;
  /** The cases that did not pass in one of the runs, and those that were written again since the first of them: their plans had not passed before. */
  missed: string[]; written: string[];
  /** By case (k), the user's words by which its failure there is a defect of the device, where the run was given up after that. The case is back in the workbook that it had passed in, and is delivered. */
  ruled?: Record<string, string[]>;
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8').catch(() => 'null'));
/** The job of a run that came back, from the folder of its returns. `seconds`: from its beginning to its end at the Hub. The hand-in is in it, so it is longer than the devices were at work. */
async function jobOf(returns: string): Promise<{ rows: Array<Record<string, unknown>>; aborted: boolean; seconds: number | null } | null> {
  const index = await readJson(join(returns, 'index.json')), job = isRecord(index) && Array.isArray(index.jobs) ? ranJob(index.jobs.filter(isRecord)) : undefined;
  const ran = isRecord(index) && isRecord(index.ran) ? (Date.parse(String(index.ran.to)) - Date.parse(String(index.ran.from))) / 1000 : 0;
  return job ? { rows: (job.rows as unknown[]).filter(isRecord), aborted: (job as Record<string, unknown>).aborted !== undefined, seconds: ran > 0 ? ran : null } : null;
}
const STAMPED = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/;
/** How long a workbook was at work on the devices, in seconds, from the first line of its logs to the last by their time stamps. Null where they have none. A line between them can begin with a time that the device printed. */
export async function secondsOnDevice(returns: string): Promise<number | null> {
  const times: number[] = [];
  for (const { log } of (await jobOf(returns))?.rows ?? []) {
    const lines = typeof log === 'string' ? (await readFile(join(returns, log), 'utf8').catch(() => '')).split(/\r?\n/).filter((line) => line.trim()) : [];
    for (const line of [lines[0], lines.at(-1)]) { const at = STAMPED.exec(line ?? ''); if (at) times.push(Date.parse(`${at[1]}T${at[2]}Z`)); }
  }
  const seconds = times.length ? (Math.max(...times) - Math.min(...times)) / 1000 : 0;
  return seconds > 0 ? seconds : null;
}
/** Whether anything of a case came back from the devices: its row has a log or a session. */
export const hasOutput = (row: Record<string, unknown>): boolean => typeof row.log === 'string' || (isRecord(row.sessions) && Object.keys(row.sessions).length > 0);
/**
 * What a whole run has to have time for: what its workbooks took one by one and a fifth more, and more than that where it is not known of one of them. Null where it is known of none. The times at the Hub do not count here: of 65 runs of one
 * compile the hand-in and the wait for the answer took 146 seconds at the least and 331 in the middle, and a whole run has them once.
 */
export const secondsNeeded = (took: ReadonlyArray<number | null>): number | null => { const known = took.filter((seconds) => seconds !== null); return known.length ? Math.ceil(known.reduce((sum, seconds) => sum + seconds, 0) * 1.2) : null; };
/**
 * Whether the executor ended a run at its time limit: the cases at the end of the workbook have no output, no case ended the run, and the devices had been at work for about as long as a job may take. A job has a beginning and an end that
 * stand in the log of no case. Where the logs have no times (the 20 workbooks that one compile delivered on 2026-12-24 have none) those at the Hub count, and where there are none at all the rest decides: another such run would end like it.
 */
export async function endedAtLimit(returns: string, limit: number): Promise<boolean> {
  const job = await jobOf(returns);
  if (job === null || job.aborted) return false;
  const reached = job.rows.map((row) => ({ item: String(row.item), reached: hasOutput(row) }));
  if (trailingUnreached(reached.map(({ item }) => item), reached) === null) return false;
  const seconds = await secondsOnDevice(returns) ?? job.seconds;
  return seconds === null || seconds >= limit * 0.9;
}

/** The workbooks of a whole run: which of the ones that passed go into each, by the folders of their returns, and what it has to have time for. */
export type WholePlan = Pick<Together<unknown>, 'apart' | 'refused'> & { workbooks: Array<{ returns: string[]; seconds: number | null; more?: true }> };
/** `passed`: the folder of the returns of each workbook, and that of its merge, where the plan run it was made from was kept. `order`: the cases in the order of the mind map. */
export async function planWhole(passed: ReadonlyArray<{ returns: string; merge: string }>, order: readonly string[]): Promise<WholePlan> {
  const books = await Promise.all(passed.map(async ({ returns, merge }) => { const runDir = join(merge, 'plan-run'); return { returns, recipes: await recipesOfFiles({ runDir, resultPath: join(runDir, 'result.json'), submissionPath: join(runDir, 'submission.json') }) }; }));
  const { workbooks, ...rest } = inFewest(books, order);
  return { ...rest, workbooks: await Promise.all(workbooks.map(async (parts) => { const returns = parts.map((part) => part.returns), took = await Promise.all(returns.map(secondsOnDevice)); return { returns, seconds: secondsNeeded(took), ...(took.includes(null) ? { more: true as const } : {}) }; })) };
}

/** How many workbooks the cases were put into for it. */
export const wholeBooks = (whole: WholeRun): number => new Set(Object.values(whole.apart).map(({ part }) => part)).size;
/** The cases as they ran for it, in the words of a sentence. */
const together = (books: number): string => (books > 1 ? `用例合成 ${books} 份 Excel ` : '全部用例合在一起');
/** Why the delivered workbooks are several, for people: what kept the cases from running in one, and which did not pass where they did. `name` gives a case as people know it. */
export function whyDelivered(whole: WholeRun, workbooks: number, name: (k: string) => string): string | undefined {
  if (workbooks < 2) return undefined;
  const { why, passed } = whole, books = wholeBooks(whole), ruled = Object.keys(whole.ruled ?? {}), missed = `${whole.missed.length ? `合在一起执行时没有通过的用例：${whole.missed.map(name).join('、')}。` : ''}${ruled.length ? `其中用户认定是设备缺陷的：${ruled.map(name).join('、')}。它们之前分开执行时通过，照常交付。` : ''}`;
  if (whole.result === 'failed' && why?.kind !== 'cut') {
    const then = why?.kind === 'refused' ? '；再合成的 Excel 没有通过检查' : why?.kind === 'unsent' ? '；再合成的 Excel 没有发到设备' : '';
    return `把${together(books)}执行了 ${whole.not_passed ?? 0} 次，${passed ? `只有 ${passed} 份全部通过` : '没有一次全部通过'}${then}。${passed ? '其余用例' : ''}交付的是之前分开执行时通过的 Excel。${why?.kind === 'time' ? whyNotWhole(why) : ''}${missed}`;
  }
  if (why) return `${whyNotWhole(why, books)}${missed}`;
  return whole.split?.rows ? ONE_IS_FULL : undefined;
}

const ONE_IS_FULL = '一份 Excel 放不下全部用例，所以分成几份执行。';
const upTo = (seconds: number): number => Math.ceil(seconds / 60), within = (seconds: number): number => Math.floor(seconds / 60);
/** Why the workbooks were not run as one, in one sentence for people. `books`: how many the cases were put into for it. */
export function whyNotWhole(why: NotWhole, books = 1): string {
  switch (why.kind) {
    case 'time': {
      const needs = `要执行${why.more ? ` ${upTo(why.seconds)} 分钟以上` : `约 ${upTo(why.seconds)} 分钟`}，超过这套测试环境一次执行的时限 ${within(why.limit)} 分钟`;
      return why.workbooks === undefined ? `全部用例合在一起${needs}，所以没有这样执行。` : `全部用例要分成 ${why.workbooks} 份，其中一份${needs}，所以这一份没有合在一起执行。`;
    }
    case 'cut': return `${together(books)}执行时，${books > 1 ? '有的' : ''}到了这套测试环境一次执行的时限 ${within(why.limit)} 分钟还没有执行完。`;
    case 'rows': return ONE_IS_FULL;
    case 'refused': case 'unsent': { const what = why.kind === 'refused' ? '没有通过检查' : '没有发到设备'; return books > 1 ? `${together(books)}以后，有的${what}，没有执行。` : `全部用例合在一起的 Excel ${what}，所以没有合在一起执行。`; }
    case 'batches': return '有的 Excel 还没有全部通过，所以没有把全部用例合在一起执行。';
  }
}
