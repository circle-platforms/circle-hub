// What the devices printed in the runs of one compile, for the plan that is written next: the runs its case has passed, and the replies to its read-only commands in every run of
// every case. A writer was given the last failed run of its own case alone. It guessed at the words of an output that another case had already shown, and at a plan that had passed.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BriefKnowledge } from './authoring-brief.ts';
import type { Verdict } from './generated/vocabulary.ts';
import { HISTORY_DIRECTORY, HISTORY_FILE, parseDeviceHistory, type DeviceHistoryFile } from './device-history.ts';
import { keptRuns, type CaseRun, type RunStep } from './device-runs.ts';
import { rulesSince } from './executor-rules.ts';
import type { PassedRun } from './last-round.ts';
import { formsOf } from './sibling-reference.ts';

const LINE_CHARS = 200, SENT_CHARS = 140, REPLY_CHARS = 600, COMMAND_CHARS = 1_800, READS_CHARS = 5_000, PASS_CHARS = 2_500, ALIKE = 2;
const clip = (text: string, chars: number): string => { const line = text.split('\n', 1)[0]!.trim(); return line.length > chars ? `${line.slice(0, chars)}...` : line.length < text.trim().length ? `${line} ...` : line; };
/** The log of a run and how the run ended. The path of a log names its case. */
const ENDED: Partial<Record<Verdict, string>> = { pass: 'passed', fail: 'failed' }, endOf = (run: CaseRun): string => ENDED[run.verdict as Verdict] ?? 'no verdict';
const logOf = (run: CaseRun): string => `${run.log || `case ${run.case}, ${run.returns}`} (${endOf(run)})`;
const sent = (step: RunStep): string => `${step.call ? `${step.call}: ` : ''}${clip(step.command, SENT_CHARS)}`;
/** The line above the newest run, in a list with the newest first, that was made under other rules of the executor than it has now; `n` counts this run and those below it, which are older. */
const rulesLine = (n: number): string => rulesSince(n > 1 ? 'the runs below' : 'the run below');
/** The lines of a reply. A device that rejects a command echoes it once more with a caret under the word it stopped at: without the caret the echo reads like an answer. */
const linesOf = (reply: string): string[] => reply.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').flatMap((line, at, all) => (line.trim() === '^' ? [] : [all[at + 1]?.trim() === '^' ? `${line.trim()}   (rejected as a syntax error)` : line]));
/** Two lines that differ only in the time, and in numbers of four digits and more such as a port or an id, say the same. */
const sameLine = (line: string): string => line.trim().replace(/\b\d{4}[ -](?:[A-Z][a-z]{2}|\d{2})[ -]+\d{1,2}\b/g, '#').replace(/\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '#').replace(/\d{4,}/g, '#');
/** The form of a line: what is left without the values in it, which are the names in quotes, what holds a digit, addresses and domain names, and the values of its own command. */
const shapeOf = (line: string, command: string): string => {
  const values = [...command.matchAll(/"([^"]+)"|(\S+)/g)].map((hit) => hit[1] ?? hit[2]!).slice(1).filter((value) => /[\d_.:-]/.test(value)).sort((a, b) => b.length - a.length);
  return values.reduce((text, value) => text.replaceAll(value, '%'), line).replace(/"[^"]*"/g, '%').replace(/[\w-]*(?:\d|[.:](?=[A-Za-z0-9]))[\w.:/-]*/g, '%').replace(/\s+/g, ' ').trim();
};

/**
 * Lets a line through once, and lines that differ only in numbers or in the values of their command so many times. `more` counts what it held back: the row of a table that a case was about was one of 20
 * alike, and a writer read that the device had not printed it; of three connections that differed in the port two were shown, in a case about their number.
 */
function freshLines(alike: number): (step: RunStep) => { lines: string[]; more: number } {
  const seen = new Set<string>(), shapes = new Map<string, number>();
  return (step) => {
    const lines: string[] = [];
    let more = 0;
    for (const line of linesOf(step.reply)) {
      const text = sameLine(line), shape = shapeOf(line, step.command), before = shapes.get(shape) ?? 0;
      if (seen.has(text) || before >= alike) { more++; continue; }
      seen.add(text); shapes.set(shape, before + 1); lines.push(line.slice(0, LINE_CHARS));
    }
    return { lines, more };
  };
}

/** The runs of the case itself that passed, newest first: the output of the newest one, and where the others stand. */
export function passedRuns(runs: readonly CaseRun[], own: string, heading = '## Runs of this case that passed on the device'): string[] {
  const passed = runs.filter((run) => run.case === own && run.verdict === 'pass');
  if (!passed.length) return [];
  const out = [heading], older = passed.findIndex((run) => run.other_rules);
  for (const [n, run] of passed.entries()) {
    if (n === older) out.push(rulesLine(passed.length - n));
    out.push(`- log ${run.log || run.returns}, plan ${run.plan}${n === 0 ? '. Every check of the plan held. What was printed, lines that say the same once:' : ''}`);
    if (n > 0) continue;
    const fresh = freshLines(ALIKE);
    let left = PASS_CHARS;
    for (const [at, step] of run.steps.entries()) {
      const { lines: reply, more } = fresh(step), kept: string[] = [];
      if (!reply.length) continue;
      for (const line of reply) { if (kept.join('').length + line.length > REPLY_CHARS) break; kept.push(line); }
      const rows = [`  · ${sent(step)}`, ...kept.map((line) => `      ${line}`), ...(kept.length < reply.length + more ? [`      ... (${reply.length - kept.length + more} more lines)`] : [])], size = rows.join('\n').length;
      if (size > left) { out.push(`  ... (${run.steps.slice(at).filter((one) => linesOf(one.reply).length).length} more steps with output)`); break; }
      left -= size;
      out.push(...rows);
    }
  }
  return out;
}

/**
 * The lines the devices printed for the read-only commands the newest run of the case sent, over all other runs of the compile: the forms that came most often first, each with the
 * number of reads that showed it, and at most two lines of a form, each with the log of a run that printed it, how that run ended, the command as it was sent and the last step before it that was no read. Lines of
 * reads with the keywords this case gives the command are taken first. How many reads brought nothing but the heading is said too: three writers built on a table that was empty in two
 * of three reads, and nothing told them so. The task has the output of the newest run of the case itself: its lines are not repeated, and a form it has comes last, with one line that
 * says something else. Of the runs that are named, those made under other rules of the executor than it has now are told by the directories they stand in.
 */
export function repliesToReads(runs: readonly CaseRun[], own: string): string[] {
  const newest = runs.find((run) => run.case === own);
  const wanted = [...new Set((newest?.steps ?? []).flatMap((step) => (step.reads === undefined ? [] : [step.reads])))];
  const out: string[] = [], named = new Set<CaseRun>();
  let room = READS_CHARS;
  for (const place of wanted) {
    const forms = new Map<string, { reads: number; lines: Map<string, [line: string, from: string, run: CaseRun]>; given: boolean }>(), ownLines = new Set<string>();
    const name = decodeURIComponent(place.split('/').slice(2).join(' ')), asked = new Set((newest?.steps ?? []).filter((step) => step.reads === place).flatMap((step) => formsOf(step.command)));
    const reads = runs.flatMap((run) => run.steps.flatMap((step, at) => (step.reads === place ? [{ run, step, at, near: formsOf(step.command).filter((form) => asked.has(form)).length, said: new Set(linesOf(step.reply).map(sameLine)) }] : [])));
    const others = reads.filter(({ run }) => run !== newest), of = others.length, answered = reads.filter(({ said }) => said.size), times = new Map<string, number>();
    for (const { said } of answered) for (const line of said) times.set(line, (times.get(line) ?? 0) + 1);
    // A heading is the same line in nearly every reply; what a reply says is another line in each. Of a command whose every reply is the same nothing is said.
    const heading = (line: string): boolean => times.get(line)! >= answered.length * 0.9;
    // A log says nothing of an answer that no check read: only one that is there, or that a session shows to be empty, or the lack of its file, is known.
    const known = others.filter(({ step, said }) => said.size > 0 || step.file !== undefined || step.silent), empty = known.filter(({ said }) => [...said].every(heading)).length;
    for (const { run, step, at } of [...reads].sort((a, b) => b.near - a.near)) {
      const before = run.steps.slice(0, at).findLast((one) => one.reads === undefined), met = new Set<string>();
      // `runs` is in the order of time, the newest first, and the newest run of the case may stand behind others.
      for (const line of linesOf(step.reply)) {
        const shape = shapeOf(line, step.command), form = forms.get(shape) ?? { reads: 0, lines: new Map(), given: false };
        forms.set(shape, form);
        if (run === newest) { form.given = true; form.lines.delete(sameLine(line)); ownLines.add(sameLine(line)); continue; }
        if (!met.has(shape)) { met.add(shape); form.reads++; }
        const text = sameLine(line);
        if (form.lines.size < ALIKE && !form.lines.has(text) && !ownLines.has(text)) form.lines.set(text, [`  · ${line.trim().slice(0, LINE_CHARS)}`, `      ${logOf(run)}, ${step.command.trim() === name ? '' : `sent as ${clip(step.command, SENT_CHARS)}, `}${before ? `after ${sent(before)}` : run.beginning_missing ? 'whose log does not show what was sent before' : 'before any other step'}`, run]);
      }
    }
    const rows: string[] = [], shown = [...forms.values()].filter((form) => form.lines.size).sort((a, b) => Number(a.given) - Number(b.given) || b.reads - a.reads);
    let size = 0, cut = 0;
    for (const form of shown) {
      const part = [...form.lines.values()].slice(0, form.given ? 1 : ALIKE).map(([line, from], n) => [n === 0 ? `${line} (lines of this form: ${form.reads} read(s))` : line, from]);
      while (part.length && size + part.flat().join('\n').length > Math.min(COMMAND_CHARS, room)) part.pop();
      if (!part.length) { cut++; continue; }
      size += part.flat().join('\n').length; rows.push(...part.flat());
      for (const [, , run] of [...form.lines.values()].slice(0, part.length)) named.add(run);
    }
    if (!rows.length && !cut) continue;
    room -= size;
    out.push(`- ${name} (${of} more read(s)${empty > 0 && empty < known.length ? `; of the ${known.length} whose answer is kept, ${empty} printed nothing${answered.some(({ said }) => [...said].some(heading)) ? ' but the heading' : ''}, and it is not known whether there was anything to show` : ''})`, ...rows, ...(cut ? [`  ... (${cut} more form(s) of lines)`] : []));
  }
  const older = new Set([...named].flatMap(({ other_rules, returns }) => (other_rules ? [dirname(returns) === '.' ? returns : dirname(returns)] : [])));
  return out.length ? ['## What the devices printed for the read-only commands of the last plan in the other runs of this compile', ...(older.size ? [rulesSince(`the runs in ${[...older].join(', ')}`)] : []), ...out] : [];
}

/** The file with a line for each run of the compile, the newest first, and the section of a task that names it. Nothing where no other case has run. */
export const RUNS_FILE = join('tasks', 'runs.txt');
// A round of the compile is no round of the case: its first run after a renewal stood here as round 19 beside a task that called it round 4. The path of the log tells the runs apart.
export function runsListed(runs: readonly CaseRun[], own: ReadonlySet<string>): { said: string[]; text: string } | null {
  if (!runs.some((run) => !own.has(run.case))) return null;
  const rows = runs.map((run) => `${run.case}  ${endOf(run)}  ${run.log || run.returns}  ${run.plan}`.trimEnd()), older = runs.findIndex((run) => run.other_rules);
  if (older >= 0) rows.splice(older, 0, rulesLine(runs.length - older));
  return { said: ['## The other cases', `${RUNS_FILE} has a line for each run of this compile that came back, the newest first: the case, how the run ended, its log and its plan.`], text: rows.join('\n') + '\n' };
}

/**
 * The passes of a case among the rounds that failed, by the logs of these, oldest first: `after` says how many of them came before. A history of failures alone does not say that a plan passed between two of
 * them, and a writer read logs in 47 requests to learn which run was which.
 */
export function passesAmong(runs: readonly CaseRun[], own: string, failed: ReadonlyArray<string | null>): PassedRun[] {
  let after = 0;
  return runs.filter((run) => run.case === own).reverse().flatMap((run) => {
    after = Math.max(after, failed.findLastIndex((log) => log?.startsWith(`${run.returns}/`)) + 1);
    return run.verdict === 'pass' ? [{ after, plan: run.plan, log: run.log || run.returns, ...(run.other_rules ? { other_rules: true as const } : {}) }] : [];
  });
}

/**
 * The last run of a case that passed in it: its section for a task, and the lines its plan sends to the devices; null where the last run is another one. The history of a case ends with the last run that
 * failed. A plan that passed after it and then came back to a writer, by an audit or by a check newer than it, stood under that failure, with the proposals of an analysis that it had long carried out.
 * `failed` are the logs of that history, oldest first: a run that left no step is not among the runs, and may be the newer one.
 */
export async function runsOfCase(params: { root: string; run: string; caseIds: ReadonlySet<string>; knowledge: BriefKnowledge | null; code?: string | null; runs?: readonly CaseRun[]; failed: ReadonlyArray<string | null> }): Promise<{ last: { section: string[]; sent: readonly string[] } | null; passes: PassedRun[] }> {
  const { failed, runs: read, ...of } = params, runs = (read ?? await keptRuns({ code: null, ...of })).filter((run) => params.caseIds.has(run.case)), last = runs[0], newest = failed.at(-1);
  if (last === undefined) return { last: null, passes: [] };
  const passed = last.verdict === 'pass' && (typeof newest !== 'string' || runs.some((run) => newest.startsWith(`${run.returns}/`)));
  return { last: passed ? { section: passedRuns(runs, last.case, '## The last run: pass'), sent: last.sent ?? [] } : null, passes: passesAmong(runs, last.case, failed) };
}

/** Its own runs that passed and the replies to its reads, for the task of the next writer of a case and of the analysis of its failure. `run` is the directory of the plan run that task is of; `code` as keptRuns has it; `runs` where they are read already. */
export async function deviceSaid(params: { root: string; run: string; caseIds: ReadonlySet<string>; knowledge: BriefKnowledge | null; code?: string | null; runs?: readonly CaseRun[]; passed?: false }): Promise<string[]> {
  const { passed = true, runs: read, ...of } = params, runs = read ?? await keptRuns({ code: null, ...of }), own = runs.find((run) => params.caseIds.has(run.case))?.case;
  return own === undefined ? [] : [...(passed ? passedRuns(runs, own) : []), ...repliesToReads(runs, own)];
}

/** What history/ holds, for a reader who finds the folder: writers copied from its logs, and nothing said what they were. */
export async function beforeThisCompile(root: string): Promise<string[]> {
  let file: DeviceHistoryFile | null = null;
  try { file = parseDeviceHistory(JSON.parse(await readFile(join(root, HISTORY_DIRECTORY, HISTORY_FILE), 'utf8'))); } catch { return []; }
  const held = new Set((file?.returns ?? []).filter((row) => row.dir !== null).map((row) => row.run)), runs = (file?.answer?.runs ?? []).filter((run) => held.has(run.run));
  if (!runs.length) return [];
  const cases = new Set(runs.flatMap((run) => run.jobs.flatMap((job) => (job.rows ?? []).map((row) => row.item)))), days = [...new Set(runs.flatMap((run) => (run.started_at === null ? [] : [run.started_at.slice(0, 10)])))].sort(), builds = [...new Set(runs.flatMap((run) => (run.build === null ? [] : [run.build])))];
  const facts = [`${cases.size} case(s)`, days.length > 1 ? `${days[0]!} to ${days.at(-1)!}` : days[0], builds.length ? `build ${builds.join(', ')}` : undefined].filter(Boolean).join(', ');
  return ['## Device output from before this compile', `${HISTORY_DIRECTORY}/ holds the returns of ${runs.length} earlier test execution(s) of this mind map (${facts}): ${HISTORY_DIRECTORY}/<run>/<job>/cases/<autoid>/log.txt, with the sessions beside it. They ran other plans.`];
}
