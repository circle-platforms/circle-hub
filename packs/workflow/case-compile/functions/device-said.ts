// What the devices printed in the runs of one compile, for the plan that is written next: the runs its case has passed, and the replies to its read-only commands in every run of
// every case. A writer was given the last failed run of its own case alone. It guessed at the words of an output that another case had already shown, and at a plan that had passed.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BriefKnowledge } from './authoring-brief.ts';
import { HISTORY_DIRECTORY, HISTORY_FILE, parseDeviceHistory, type DeviceHistoryFile } from './device-history.ts';
import { compileRuns, type CaseRun, type RunStep } from './device-runs.ts';

const LINE_CHARS = 200, SENT_CHARS = 140, REPLY_CHARS = 600, COMMAND_CHARS = 1_800, READS_CHARS = 5_000, PASS_CHARS = 2_500, ALIKE = 3, PASS_ALIKE = 2;
const clip = (text: string, chars: number): string => { const line = text.split('\n', 1)[0]!.trim(); return line.length > chars ? `${line.slice(0, chars)}...` : line.length < text.trim().length ? `${line} ...` : line; };
const sent = (step: RunStep): string => `${step.call ? `${step.call}: ` : ''}${clip(step.command, SENT_CHARS)}`;
/** The lines of a reply. A device that rejects a command echoes it once more with a caret under the word it stopped at: without the caret the echo reads like an answer. */
const linesOf = (reply: string): string[] => reply.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').flatMap((line, at, all) => (line.trim() === '^' ? [] : [all[at + 1]?.trim() === '^' ? `${line.trim()}   (rejected as a syntax error)` : line]));
/** Two lines that differ only in the time, and in numbers of four digits and more such as a port or an id, say the same. */
const sameLine = (line: string): string => line.trim().replace(/\b\d{4}[ -](?:[A-Z][a-z]{2}|\d{2})[ -]+\d{1,2}\b/g, '#').replace(/\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '#').replace(/\d{4,}/g, '#');
/** A line without its numbers and the values its command was given: what is left is the same in every run. */
const shapeOf = (line: string, command: string): string => {
  const values = [...command.matchAll(/"([^"]+)"|(\S+)/g)].map((hit) => hit[1] ?? hit[2]!).slice(1).filter((value) => /[\d_.:-]/.test(value)).sort((a, b) => b.length - a.length);
  return values.reduce((text, value) => text.replaceAll(value, '%'), line).replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
};

/** Lets a line through once, and lines that differ only in numbers or in the values of their command so many times. */
function freshLines(alike: number): (step: RunStep) => string[] {
  const seen = new Set<string>(), shapes = new Map<string, number>();
  return (step) => linesOf(step.reply).filter((line) => {
    const text = sameLine(line), shape = shapeOf(line, step.command), before = shapes.get(shape) ?? 0;
    if (seen.has(text) || before >= alike) return false;
    seen.add(text); shapes.set(shape, before + 1);
    return true;
  }).map((line) => line.slice(0, LINE_CHARS));
}

/** The runs of the case itself that passed, newest first: the output of the newest one, and where the others stand. */
export function passedRuns(runs: readonly CaseRun[], own: string): string[] {
  const passed = runs.filter((run) => run.case === own && run.verdict === 'pass');
  if (!passed.length) return [];
  const out = ['## Runs of this case that passed on the device'];
  for (const [n, run] of passed.entries()) {
    out.push(`- log ${run.log || run.returns}, plan ${run.plan}${n === 0 ? '. What was printed, a line that says the same once:' : ''}`);
    if (n > 0) continue;
    const fresh = freshLines(PASS_ALIKE);
    let left = PASS_CHARS;
    for (const [at, step] of run.steps.entries()) {
      const reply = fresh(step), kept: string[] = [];
      if (!reply.length) continue;
      for (const line of reply) { if (kept.join('').length + line.length > REPLY_CHARS) break; kept.push(line); }
      const rows = [`  · ${sent(step)}`, ...kept.map((line) => `      ${line}`), ...(kept.length < reply.length ? [`      ... (${reply.length - kept.length} more lines)`] : [])], size = rows.join('\n').length;
      if (size > left) { out.push(`  ... (${run.steps.slice(at).filter((one) => linesOf(one.reply).length).length} more steps with output)`); break; }
      left -= size;
      out.push(...rows);
    }
  }
  return out;
}

/**
 * The lines the devices printed for the read-only commands the newest run of the case sent, over all runs, newest first. A line stands once, under the first run that shows it, with
 * the last step before it that was no read. Lines that differ in numbers or in the values of the command alone stand three times at most. The newest run of the case itself is not
 * repeated: the task has its output already.
 */
export function repliesToReads(runs: readonly CaseRun[], own: string): string[] {
  const newest = runs.find((run) => run.case === own);
  const wanted = [...new Set((newest?.steps ?? []).flatMap((step) => (step.reads === undefined ? [] : [step.reads])))];
  const out: string[] = [];
  let room = READS_CHARS;
  for (const place of wanted) {
    const fresh = freshLines(ALIKE), rows: string[] = [];
    let size = 0, cut = 0, of = 0;
    const cutRuns = new Set<CaseRun>();
    for (const run of [newest!, ...runs.filter((one) => one !== newest)]) for (const [at, step] of run.steps.entries()) {
      if (step.reads !== place) continue;
      const lines = fresh(step);
      if (run === newest) continue;
      of++;
      if (!lines.length) continue;
      const before = run.steps.slice(0, at).findLast((one) => one.reads === undefined);
      const head = `  · case ${run.case}, ${run.returns}, ${before ? `after ${sent(before)}` : 'before any other step'}`, part = [head, ...lines.map((line) => `      ${line}`)], chars = part.join('\n').length;
      if (size + chars > Math.min(COMMAND_CHARS, room)) { cut += lines.length; cutRuns.add(run); continue; }
      size += chars; rows.push(...part);
    }
    if (!rows.length && !cut) continue;
    room -= size;
    out.push(`- ${decodeURIComponent(place.split('/').slice(2).join(' '))} (read ${of} more time(s))`, ...rows, ...(cut ? [`  ... (${cut} more lines from ${cutRuns.size} run(s))`] : []));
  }
  return out.length ? ['## What the devices printed for the read-only commands of the last plan in the other runs of this compile', ...out] : [];
}

/** Both parts for one case, for the task of its next writer and of the analysis of its failure. `run` is the directory of the plan run that task is of. */
export async function deviceSaid(params: { root: string; run: string; caseIds: ReadonlySet<string>; knowledge: BriefKnowledge | null }): Promise<string[]> {
  const { runs } = await compileRuns({ ...params, own: params.caseIds }), own = runs.find((run) => params.caseIds.has(run.case))?.case;
  return own === undefined ? [] : [...passedRuns(runs, own), ...repliesToReads(runs, own)];
}

/** What history/ holds, for a reader who finds the folder: writers copied from its logs, and nothing said what they were. */
export async function beforeThisCompile(root: string): Promise<string[]> {
  let file: DeviceHistoryFile | null = null;
  try { file = parseDeviceHistory(JSON.parse(await readFile(join(root, HISTORY_DIRECTORY, HISTORY_FILE), 'utf8'))); } catch { return []; }
  const held = new Set((file?.returns ?? []).filter((row) => row.dir !== null).map((row) => row.run)), runs = (file?.answer?.runs ?? []).filter((run) => held.has(run.run));
  if (!runs.length) return [];
  const cases = new Set(runs.flatMap((run) => run.jobs.flatMap((job) => (job.rows ?? []).map((row) => row.item)))), days = [...new Set(runs.flatMap((run) => (run.started_at === null ? [] : [run.started_at.slice(0, 10)])))].sort(), builds = [...new Set(runs.flatMap((run) => (run.build === null ? [] : [run.build])))];
  const facts = [`${cases.size} case(s)`, days.length > 1 ? `${days[0]!} to ${days.at(-1)!}` : days[0], builds.length ? `build ${builds.join(', ')}` : undefined].filter(Boolean).join(', ');
  return ['## Device output from before this compile', `${HISTORY_DIRECTORY}/ holds the returns of ${runs.length} earlier test execution(s) of this mind map (${facts}): ${HISTORY_DIRECTORY}/<run>/<job>/cases/<autoid>/log.txt, with the sessions beside it. They show how the devices print and answer. They ran other plans, and no expected value comes from them.`];
}
