// The runs of a case, for the writer of its next plan and for the analysis of its last run (analyst-task.ts). For the writer the last one is given step by step: what was sent, when, and what came back, with the numbers the
// steps have in the writer's own file. In the drafts of one compile the plan that was sent held up to 26 steps the program had added, and a writer that was told of "step 46"
// looked for it in a file of 23. Of the runs before that one there is a line each.
import { reversedClock } from './log-clock.ts';
import { createHash } from 'node:crypto';
import NOTES from '../tables/plan-ir-notes.json' with { type: 'json' };
import { searchPattern } from './block-runtime.ts';
import { rulesSince } from './executor-rules.ts';
import { failedChecksOfLog, searchedText, WHAT_A_CHECK_READS, withoutPacked } from './failure-packet.ts';
import { foundIn, foundSaid, printedUnder, type Found } from './found-count.ts';
import { HOST_WIDTH_LINE } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { LEADING_PROMPT } from './generated/skills/failure-attribution/attribution/core.ts';
import { quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { replyOwner } from './host-reply.ts';
import { collapseText } from './length-literals.ts';
import { numberCheck, numberSaidEnglish } from './number-check.ts';
import { cutReason, isCutRead } from './repeat-log.ts';
import { promptAlone } from './terminal-line.ts';
import { isRecord } from './text.ts';
import { AMBIGUOUS_STEP_MSG, MISSING_STEP_NOT_FOUND_MSG, MISSING_STEP_TRUNCATION_MSG, NO_SESSION_MSG, sanitizeTerminalExcerptLine, sessionRows, type DeviceReturnEvidence, type PlanExpectSummary, type PriorAttributionItem, type PriorPlanSnapshot, type PriorRoundRecord, type StepDeviceExcerpt } from './rework-history.ts';

const COMMAND_CHARS = 220, REPLY_LINES = 30, REPLY_CHARS = 2_600, LINE_CHARS = 260, SECTION_CHARS = 9_000, CAUSE_CHARS = 220, CUT_LINES = 4;
/** Not cut for less than the note on the cut takes: "1 more characters" stood where one character was left out. */
export const clip = (text: string, chars: number): string => (text.length > chars + 40 ? `${text.slice(0, chars)}... (${text.length - chars} more characters)` : text);
export const clipMiddle = (text: string, chars: number): string => (text.length > chars + 40 ? `${text.slice(0, Math.floor(chars * 0.65))} ... ${text.slice(-Math.floor(chars * 0.35))}` : text);
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** A command as it was sent, a name of an exact length by the placeholder it was made from: one that is copied by hand goes wrong unnoticed. */
const commandText = (line: string): string => clipMiddle(collapseText(oneLine(withoutPacked(line))).text, COMMAND_CHARS);

/** A step of the plan that ran, as its writer counts it. own is null for a step the program added. */
export interface RunStep { at: number; name: string; own: string | null; call: string; line: string; wait: boolean; file: string | null; cleanup: boolean; cell: string | null; checks: PlanExpectSummary[] }

export function stepsOf(plan: PriorPlanSnapshot): RunStep[] {
  const rows = plan.isBlocks ? plan.blocks : plan.steps, widened = new Set<string>();
  let written = 0;
  return rows.map((row, i): RunStep => {
    const id = 'id' in row ? row.id : null, cleanup = 'index' in row ? row.cleanup === true : row.isCleanup === true, line = row.commandText ?? '';
    const call = [row.object, row.method].filter(Boolean).join('.') + (row.host ? ` on ${row.host}` : '');
    // The program widens the terminal of a host before its first command, sends a long file in parts and undoes at the end what the plan configured. A second such line is the writer's own.
    const added = cleanup || line === HOST_WIDTH_LINE && !widened.has(call) || row.sends?.part === true;
    if (line === HOST_WIDTH_LINE) widened.add(call);
    if (!added) written++;
    return { at: i + 1, name: id ?? String(i + 1), own: added ? null : id ?? String(written), call, line, wait: line === '' && !row.sends, file: row.sends?.path ?? null, cleanup, cell: 'kind' in row && row.kind === 'SELECT_CELL' ? row.summary.slice(Math.max(0, row.summary.search(/\b(?:from|table)=/))) : null,
      checks: plan.expects.filter((one) => (id === null ? one.after === i + 1 : one.output === id)) };
  });
}

/** The numbers behind the word, as in “步骤 18–21”, or between 第 and it, as in “第 18–21 步”: 22 of 587 audits wrote them so, and their writers looked for these steps in their own file. */
const SOME = '(\\d{1,4}(?:\\s*(?:[、,，/~–—-]|和|与|及|至|到|and|to)\\s*(?:第\\s*)?\\d{1,4})*)', COUNTED = new RegExp(`(?:块|步骤|\\bblocks?|\\bsteps?|\\bind(?:ex(?:es)?|ices))\\s*#?${SOME}|第\\s*${SOME}\\s*(?:个?步骤|步|个?块)`, 'gi');
/**
 * The steps that an audit names by their number in the plan as it was sent, by the names they have in the writer's file, and nothing where the two are the same. An audit reads the sent plan, which holds
 * what the program added: told of "block 38", the writer of a file with 23 steps took it for a step of another plan.
 */
export function asWritten(plan: PriorPlanSnapshot, findings: readonly string[]): string | null {
  const steps = stepsOf(plan), told = [...new Set(findings.flatMap((text) => [...text.matchAll(COUNTED)].flatMap((hit) => ((hit[1] ?? hit[2]!).match(/\d+/g) ?? []).map(Number))))].sort((a, b) => a - b);
  const other = told.flatMap((at) => { const own = steps[at - 1]?.own; return own === undefined || own === null || own === String(at) ? [] : [`${at} is ${plan.isBlocks ? 'the block' : 'step'} ${own} of your file`]; });
  return other.length ? `Its numbers are those of the plan as it was sent: ${other.join(', ')}.` : null;
}

/**
 * How far the executor got in a run that has no whole result, by the records it keeps of the managed commands (`progress` of execution_contexts, which the Hub gives of such a run alone): the last one of the case, by its step. `sent`: it went to the
 * device. `ended`: it came to its end there. `none`: there is no record of the case. Null where the run has none at all, or where they are not of this plan.
 */
export type LastManaged = { step: RunStep; sent: boolean; ended: boolean } | 'none';
export function lastManaged(plan: PriorPlanSnapshot, contexts: unknown): LastManaged | null {
  const progress: unknown = isRecord(contexts) ? contexts.progress : undefined;
  if (!Array.isArray(progress)) return null;
  const steps = stepsOf(plan), digests = steps.map(({ line }) => createHash('sha256').update(line).digest('hex'));
  let at = -1;
  for (const row of progress) { at = digests.indexOf(isRecord(row) ? String(row.command_sha256) : '', at + 1); if (at < 0) return null; }
  const last: unknown = progress.at(-1);
  return isRecord(last) ? { step: steps[at]!, sent: typeof last.sent_sha256 === 'string', ended: typeof last.restored_sha256 === 'string' } : 'none';
}

const STEP_LINE = /^(\d{4}-\d\d-\d\d) (\d\d):(\d\d):(\d\d)\S* #{3,}\s+step(\d+):/;
/**
 * The steps by the number the runner gives them, each with the second it began at, counted from the first line of a step in the log. The runner counts the checks too, and its first step has the
 * number 2. Where it says of a cell that it was not taken, that is a check of its own with a number, which no step has then; of a cell that was taken it says nothing. Where it counts in another way, nothing is said rather than what belongs to another step.
 */
export function numbered(log: string, steps: readonly RunStep[]): Map<number, { step: RunStep; began?: number }> {
  const seen = new Map<number, number>(), found = new Map<number, { step: RunStep; began?: number }>();
  for (const line of log.split('\n')) {
    const hit = STEP_LINE.exec(line), n = Number(hit?.[5]);
    if (!hit || seen.has(n)) continue;
    // The numbers of a case go up. Those before a lower one are of what the executor does ahead of the first case of a workbook, which it counts from 9000: with them in it, that case had no step told and no second.
    if (n < Math.max(...seen.keys())) seen.clear();
    seen.set(n, Date.parse(`${hit[1]}T${hit[2]}:${hit[3]}:${hit[4]}Z`) / 1000);
  }
  let number = 2;
  const start = reversedClock(log) ? null : Math.min(...seen.values()), first = Math.min(...seen.keys());
  for (const step of steps) { const at = seen.get(number); if (at !== undefined) found.set(number, start === null ? { step } : { step, began: at - start }); number += 1 + step.checks.length + (step.cell !== null && number >= first && !seen.has(number + 1) ? 1 : 0); }
  return found.size === seen.size ? found : new Map();
}

/** The runner writes a run of blanks in a text as the pattern it searches for, and escapes the signs of a pattern. */
const words = (text: string): string => oneLine(text.replaceAll('[ \\t]+', ' ').replace(/\\([^\w\s])/g, '$1'));
const textOf = (check: PlanExpectSummary): string => check.text || check.quoteText || '';
/** What the log names a check by: its text, with the count where it asks for one, or the pattern of the number that it wants beside the text. */
export const loggedAs = (check: PlanExpectSummary): string => words(numberCheck(check) ? searchPattern({ text: textOf(check), operator: check.op, min: check.min, max: check.max }) : textOf(check)) + (check.count === undefined ? '' : ` ${check.count} times`);
/** What a check looks for: its text, cut short where that is asked for, and how often, or the number beside it. */
export const looksFor = (check: PlanExpectSummary, chars = Infinity): string => { const text = JSON.stringify(clip(textOf(check), chars)), number = numberCheck(check); return number ? numberSaidEnglish(number, text) : check.count === undefined ? text : `${text} ${check.count} time${check.count === 1 ? '' : 's'}`; };
export const saysOf = (check: PlanExpectSummary): string => `${check.op === 'not_found' ? 'absence of ' : ''}${looksFor(check)}`;

/** n and lines: the number of the check in the log, and the lines that name it there. */
export interface Failure { n: number; lines: readonly number[]; text: string; present: boolean; step: RunStep | null; check: PlanExpectSummary | null; command: string | null; late?: string }
/** What the executor writes in the place of a secret and of a path of its own. */
const MASKED = /\*{4}|<internal-path>/;
/** The text of a check as a log can have it, in which the executor has masked a part. */
const maskedForm = (text: string): RegExp => new RegExp(`^${text.split(/(\*{4}|<internal-path>)/).map((part) => (MASKED.test(part) ? '.+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`);
/** The checks that failed, each at the step it follows. The runner names no command with a check, and one text can be checked at several steps: the number of the last step before it tells which. */
export function failuresOf(log: string | null, steps: readonly RunStep[], numbers = numbered(log ?? '', steps)): Failure[] {
  const taken = new Set<PlanExpectSummary>();
  return failedChecksOfLog(log ?? '').checks.map((row) => {
    const present = row.check === 'unexpected_text_found', text = words(row.expected);
    const says = (one: PlanExpectSummary): boolean => !taken.has(one) && (one.op === 'not_found') === present && loggedAs(one) === text;
    const own = row.step === null ? undefined : numbers.get(row.step)?.step, step = own && (own.cell !== null || own.checks.some(says) || isCutRead(text)) ? own : steps.find((one) => one.checks.some(says)) ?? null, check = step?.checks.find(says) ?? null;
    if (step === null && MASKED.test(text)) {
      const form = maskedForm(text), alike = steps.flatMap((one) => one.checks.filter((its) => !taken.has(its) && (its.op === 'not_found') === present && form.test(loggedAs(its))).map((its) => ({ step: one, check: its }))), there = alike.filter((one) => one.step === own);
      // One that can be two checks of the plan is laid to neither.
      const [only] = there.length === 1 ? there : alike.length === 1 ? alike : [];
      if (only) { taken.add(only.check); return { n: row.n, lines: row.lines, text, present, ...only, command: row.command, ...(row.late === undefined ? {} : { late: row.late }) }; }
    }
    if (check) taken.add(check);
    return { n: row.n, lines: row.lines, text, present, step, check, command: row.command, ...(row.late === undefined ? {} : { late: row.late }) };
  });
}

/** Of a step whose command was read again: that a read of it did not come to its end, and why. The executor then stops, for nothing can be said of what an output lacks that is not whole. Null for any other failure. */
export const cutRead = (failure: Failure, log: string | null): string | null => (isCutRead(failure.text) ? `${failure.step ? `step ${failure.step.own ?? failure.step.name}: ` : ''}the output of its command did not come whole, and the executor did not go on: ${cutReason(log, failure.lines[0]!)}` : null);
/**
 * What the output had where a check that counts, or that wants a number, failed: in the text that the log prints under the check, which is all that it was given, else in the answer to its step in the
 * session. In words that stand behind what the check looks for, and empty where it is not known.
 */
export function hadInstead({ lines, step, check, late }: Failure, log: string | null, evidence: Pick<DeviceReturnEvidence, 'counted'> | null | undefined): string {
  if (check === null || late !== undefined) return '';
  const printed = printedUnder(log ?? '', lines[0]!, step?.line), found: Found | null | undefined = printed ? foundIn(printed, { ...check, text: textOf(check) }) : evidence?.counted?.find((one) => one.expect === check.index);
  return found ? foundSaid(found) : '';
}

const PASSED_LINE = /#{2,}\s*Success Num\s*(\d+)\s*:/g, PASSED = /#{2,}\s*Success Num\s*(\d+)\s*:\s*(fail|success(?:ed)?(\s+not)?)\s+to\s+find(?::\s*|\s+)(.*?)(?:\s+in\s*:)?\s*$/i, CLOSING_LIST = /#{3,}\s*The (?:failed|passed) check point num/i;
/**
 * The checks of the plan that held in a run, each by the line that the log has for it. A run that broke off says nothing of the checks behind the break: told as held, they would send the next writer away from them. Until 3.55.0
 * one failure that is no check of the plan, such as the executor's own look at how a script ended, or one cell that was taken, made every check that had passed "not known" (13 of 182 in the logs of one run).
 */
export function heldIn(log: string | null, steps: readonly RunStep[], failures: readonly Failure[], numbers = numbered(log ?? '', steps)): Set<PlanExpectSummary> {
  const failed = new Set(failures.flatMap((one) => one.check ?? [])), open = steps.flatMap((step) => step.checks.filter((check) => !failed.has(check)).map((check) => ({ step, check })));
  if (log === null) return new Set();
  if (allTold(log, steps, failures)) return new Set(open.map((one) => one.check));
  const passed = new Map<string, { step: number | null; absent: boolean; text: string }>(), held = new Set<PlanExpectSummary>();
  let step: number | null = null;
  for (const line of log.split(/\r\n|\n|\r/)) {
    const begins = STEP_BEGINS.exec(line), hit = PASSED.exec(line);
    if (begins) step = Number(begins[1]); else if (CLOSING_LIST.test(line)) step = null;
    if (hit && !passed.has(hit[1]!)) passed.set(hit[1]!, { step, absent: /^fail/i.test(hit[2]!) || hit[3] !== undefined, text: words(hit[4]!) });
  }
  const names = (one: { absent: boolean; text: string }, check: PlanExpectSummary): boolean => (check.op === 'not_found') === one.absent && (loggedAs(check) === one.text || MASKED.test(one.text) && maskedForm(one.text).test(loggedAs(check)));
  // The number of the step tells which of two checks of one text it was. Where the log does not have it, they held if it has as many lines as there are such checks.
  const rest = [...passed.values()].filter((one) => { const own = numbers.get(one.step ?? -1)?.step.checks.find((check) => !failed.has(check) && !held.has(check) && names(one, check)); if (own) held.add(own); return own === undefined; });
  for (const { check } of open) if (!held.has(check)) {
    const alike = open.filter((other) => !held.has(other.check) && rest.some((one) => names(one, check) && names(one, other.check))), lines = rest.filter((one) => names(one, check));
    if (lines.length && lines.length >= alike.length) for (const other of alike) held.add(other.check);
  }
  return held;
}
/** Whether the log has a result for every check of the plan, and each failure is laid to its check. */
const allTold = (log: string, steps: readonly RunStep[], failures: readonly Failure[]): boolean =>
  new Set([...log.matchAll(PASSED_LINE)].map((hit) => hit[1])).size + failures.length >= steps.reduce((sum, step) => sum + step.checks.length + (step.cell === null ? 0 : 1), 0)
  && failures.every((one) => one.check !== null || (one.step !== null && one.step.cell !== null));

export const excerptOf = (step: RunStep, excerpts: readonly StepDeviceExcerpt[], blocks: boolean): StepDeviceExcerpt | undefined =>
  excerpts.find((one) => (blocks ? one.label === `Block ${step.at} ${step.name}` : one.stepIndex === step.at));
/**
 * Where the sessions have the replies that the failed checks of a run were given, by the numbers of the checks in its log. None for a check that was given the reply to another command, and where the log does not say at which of two steps such a check failed.
 */
export function failedReplies(log: string, plan: PriorPlanSnapshot, { stepExcerpts }: Pick<DeviceReturnEvidence, 'stepExcerpts'>, sessions: ReadonlyMap<string, { path: string; text: string }>): Array<{ n: number; file: string; text: string; from_line: number; to_line: number }> {
  const steps = stepsOf(plan), numbers = numbered(log, steps), logged = failedChecksOfLog(log).checks;
  return failuresOf(log, steps, numbers).flatMap(({ n, step, check, late }, at) => {
    // A check that the executor made itself is none of the plan, and stands at a step all the same.
    const there = numbers.get(logged[at]!.step ?? -1)?.step, alike = steps.filter((one) => one.checks.some((its) => check !== null && its.op === check.op && its.text === check.text)), own = step === null ? there : there === step || alike.length < 2 ? step : undefined;
    const reply = own && late === undefined ? excerptOf(own, stepExcerpts, plan.isBlocks) : undefined, session = sessions.get(reply?.sessionName ?? ''), rows = session && reply?.rows ? sessionRows(session.text).slice(...reply.rows) : [];
    return rows.length ? [{ n, file: session!.path, text: session!.text, from_line: rows[0]!.line, to_line: rows.at(-1)!.line }] : [];
  });
}
/** One line of output with its number in the file it stands in. */
export interface Row { line: number; text: string }
/** Where rows stand in their file. */
export const linesSaid = (rows: readonly Row[]): string => (rows.length > 1 ? `lines ${rows[0]!.line}-${rows.at(-1)!.line}` : `line ${rows[0]!.line}`);
const STEP_BEGINS = /^\S+ \S+ #{3,}\s+step(\d+):/, RESULT = /#{2,}\s*(?:Success|Fail) Num\s*\d+\s*:/, SENT_TO = /^\S+ \S+ (\S+)\s+executes command: (.*)$/, SENT = / sends command in /;
/** of: the command whose reply this is, where a check on a host was given that of another one. */
interface LogReply { rows: Row[]; of?: string }
/**
 * What the log has of the reply to a step: the text its first check searched. The log prints it under each check, and the sessions of a run do not always hold it. Under a check of the executor's own (`own`: its lines) stands why that failed, which is told as the reply only where no other check
 * has one: that a script had ended with the code 1 stood in the place of all that it had printed (2026-12-26).
 */
function logReplies(log: string, numbers: ReturnType<typeof numbered>, own: ReadonlySet<number>): Map<RunStep, LogReply> {
  const rows = log.split(/\r\n|\n|\r/), found = new Map<RunStep, LogReply>(), sent = new Map<string, string[]>(), reasons = new Set<RunStep>();
  let step: RunStep | undefined, host: string | null = null;
  rows.forEach((text, at) => {
    const begins = STEP_BEGINS.exec(text), to = SENT_TO.exec(text);
    // The checks of a step have numbers of their own, which are no step's.
    if (begins) step = numbers.get(Number(begins[1]))?.step ?? step;
    if (to) { host = scriptLine(to[2]!) === null ? to[1]! : null; sent.set(to[1]!, [...(sent.get(to[1]!) ?? []), to[2]!]); } else if (SENT.test(text)) host = null;
    if (!step || found.has(step) && (!reasons.has(step) || own.has(at + 1)) || !RESULT.test(text) || isCutRead(text)) return;
    if (own.has(at + 1)) reasons.add(step); else reasons.delete(step);
    const reply = searchedText(rows, at + 1), owner = host === null ? null : replyOwner(reply.join('\n'), sent.get(host)!);
    found.set(step, { rows: reply.map((said, n) => ({ line: at + 2 + n, text: sanitizeTerminalExcerptLine(said) })).filter((row) => row.text.trim() !== '' && !promptAlone(row.text)), ...(owner?.kind === 'other' ? { of: owner.command } : {}) });
  });
  return found;
}

/** The first line of a session of which only the end was returned. How much the device printed in all is what tells whether a long table came whole: one writer worked at that in 36 requests. */
const BEFORE_LEFT_OUT = /^\((\d+) characters before this line are left out\)/;
/** Lines of a session that are no output of its step: the answer to a file that came over whole, that word, and the rest of a packed file. */
const NO_OUTPUT = new RegExp(`^\\s*FILE_OK\\s*$|${BEFORE_LEFT_OUT.source}|^[A-Za-z0-9+/=]{120,}`);
/** Of steps that stand in a row and whose reply nothing shows, what is known and what is not. id: the session that they were looked for in; cut: how much of it is left out. */
function lackSaid(why: string, names: readonly string[], id: string | undefined, cut: string | undefined): string {
  const [reply, are, they, were] = names.length > 1 ? ['replies', 'are', 'they', 'they were'] : ['reply', 'is', 'it', 'it was'], open = `what ${they} printed, and whether ${were} carried out, is not known.`;
  const which = names.length > 1 ? `steps ${names[0]} ${names.length > 2 ? 'to' : 'and'} ${names.at(-1)}` : `step ${names[0]}`;
  if (why === MISSING_STEP_NOT_FOUND_MSG) return `${which[0]!.toUpperCase()}${which.slice(1)} ${are} not found in ${id ?? 'the sessions'}: ${open}`;
  if (why === AMBIGUOUS_STEP_MSG) return `Which lines${id === undefined ? '' : ` of ${id}`} are the ${reply} to ${which} cannot be told: ${open}`;
  return `The ${reply} to ${which} ${are} not in the record: ${why === MISSING_STEP_TRUNCATION_MSG ? `${id} came back without its beginning${cut === undefined ? '' : ` (${cut} are left out)`}` : why === NO_SESSION_MSG ? 'no session was returned' : why}. Whether ${were} carried out is not known.`;
}
/** A session as its reader has it: the name that he knows it by, its lines, and how many characters came back. */
export interface SessionRows { id: string; rows: readonly Row[]; chars: number }
/**
 * What there is of a reply that does not stand at its command in a session, with the words for it. log: what the log prints under the check of the step. other: the check was given the reply to another command. rest: the session came back without its beginning, and with it the beginning of the
 * reply. between: what stands between the replies of the steps around it. lacking: nothing, said behind the last of the steps in a row of which that is so. begins: the text that such a session begins with, of which it is not known whose it is. rows: lines of the file `id`. of: the steps that they
 * stand for.
 */
export interface Instead { kind: 'log' | 'other' | 'rest' | 'between' | 'lacking' | 'begins'; said: string; id: string; rows: readonly Row[]; of: readonly RunStep[] }
/**
 * That for each step of a run without such a reply. The next writer, the analyst and whoever is asked for a fault of the plan have it in the same words. Told only behind all steps that there was no output for some of them, an analyst took it that the device had carried them out, and laid the
 * failure on the device; and he had the end of an earlier read of the next step as the reply to a command that the device had refused (matrix row 761).
 */
export function insteadOf({ steps, placed, log, sessions, numbers, failures }: { steps: readonly RunStep[]; placed: ReadonlyArray<StepDeviceExcerpt | undefined>; log: { id: string; text: string }; sessions: ReadonlyMap<string, SessionRows>; numbers: ReturnType<typeof numbered>; failures: readonly Failure[] }): Map<RunStep, Instead[]> {
  const cells = steps.some((step) => step.cell !== null), logged = logReplies(log.text, numbers, new Set(failures.flatMap((one) => (one.check === null && (one.step === null ? !cells : one.step.cell === null) ? one.lines : [])))), found = new Map<RunStep, Instead[]>();
  const sessionOf = (name: string): SessionRows => sessions.get(name) ?? { id: name, rows: [], chars: 0 };
  const cutOf = (name: string): string | undefined => { const { rows, chars } = sessionOf(name), left = BEFORE_LEFT_OUT.exec(rows[0]?.text ?? '')?.[1]; return left && `${left} of about ${Number(left) + chars} characters`; };
  const repliesIn = (name: string, some: typeof placed): Array<[number, number]> => some.flatMap((one) => (one?.sessionName === name && one.rows ? [one.rows] : []));
  /**
   * Of a session that came back without its beginning, the last step whose reply stands before the part that was returned. With that step is told what the part begins with, up to its first prompt: the end of its output where the program knows that (StepDeviceExcerpt.ending), also of a step
   * of its own, and else the end of an output of which it is not known whose it is.
   */
  const opens = new Map(placed.flatMap((one, n) => (one?.sessionName !== undefined && one.missingNotice === MISSING_STEP_TRUNCATION_MSG && (steps[n]!.own !== null || one.ending) ? [[one.sessionName, n] as const] : [])));
  const firstPrompt = (name: string): number => { const { rows } = sessionOf(name), at = rows.findIndex((row) => LEADING_PROMPT.test(row.text)); return Math.min(at < 0 ? rows.length : at, ...repliesIn(name, placed).map(([from]) => from - 1)); };
  const given = (name: string, from: number, to: number): Row[] => sessionOf(name).rows.slice(from, to).filter((row) => row.text.trim() !== '' && !NO_OUTPUT.test(row.text)), beginning = (name: string): Row[] => given(name, 0, firstPrompt(name));
  /** What stands between the replies of the steps before and after one that was not found. Nothing where that is only what was typed. */
  const between = (n: number, name: string): Row[] => {
    const open = opens.get(name), { rows } = sessionOf(name);
    if (open !== undefined && n <= open) return [];
    const left = given(name, Math.max(open === undefined ? 0 : firstPrompt(name), ...repliesIn(name, placed.slice(0, n)).map(([, to]) => to)), Math.min(rows.length, ...repliesIn(name, placed.slice(n + 1)).map(([from]) => from - 1)));
    return left.some((row) => !LEADING_PROMPT.test(row.text)) ? left : [];
  };
  const listed = steps.flatMap((step, n) => (step.own === null || step.wait ? [] : [n])), stretches = new Map<string, { first: RunStep; of: RunStep[] }>(), lacks = new Map<number, string>();
  for (const n of listed) {
    const step = steps[n]!, one = placed[n], late = logged.get(step), name = one?.sessionName;
    if (one?.found && one.rows && sessions.has(name!)) continue;
    if (late?.of !== undefined) { found.set(step, [{ kind: 'other', said: `The check was given the reply to an earlier command of this host, ${clip(oneLine(late.of), 140)}${late.rows.length ? ` (${log.id} ${linesSaid(late.rows)})` : ''}.`, id: log.id, rows: [], of: [step] }]); continue; }
    if (late?.rows.length) { found.set(step, [{ kind: 'log', said: `In ${log.id}:`, id: log.id, rows: late.rows, of: [step] }]); continue; }
    if (one?.missingNotice === undefined || one.silent) continue;
    const rest = name !== undefined && one.ending ? beginning(name) : [], rows = rest.length || name === undefined ? rest : between(n, name);
    if (!rows.length) { lacks.set(n, JSON.stringify([one.missingNotice, name])); continue; }
    const { id } = sessionOf(name!), cut = cutOf(name!), at = `${id}:${rows[0]!.line}`, same = stretches.get(at);
    if (rest.length) { found.set(step, [{ kind: 'rest', said: `The beginning of its output was not returned${cut === undefined ? '' : ` (${cut} of ${id} are left out)`}. The rest, in ${id}:`, id, rows, of: [step] }]); continue; }
    // Steps in a row whose replies cannot be told apart have one stretch of the session together, which stands once.
    if (same) { same.of.push(step); found.set(step, [{ kind: 'between', said: `Its reply cannot be told apart either: see step ${same.first.own}.`, id, rows: [], of: [] }]); continue; }
    const of = [step], times = rows.filter((row) => LEADING_PROMPT.test(row.text) && oneLine(row.text).endsWith(oneLine(step.line))).length;
    stretches.set(at, { first: step, of });
    found.set(step, [{ kind: 'between', said: `Its reply cannot be told apart. Between those of the steps around it stands in ${id}${times > 1 ? `, its command ${times} times` : ''}:`, id, rows, of }]);
  }
  // Steps of which nothing is shown, for one reason and in a row, have one line behind the last of them. A wait stands in no way.
  const shortened = new Set<string>();
  let names: string[] = [];
  for (const [i, n] of listed.entries()) {
    const why = lacks.get(n), step = steps[n]!, { missingNotice, sessionName: name } = placed[n] ?? {};
    if (why === undefined) continue;
    names.push(step.own!);
    if (lacks.get(listed[i + 1] ?? -1) === why) continue;
    const id = name === undefined ? undefined : sessionOf(name).id;
    found.set(step, [{ kind: 'lacking', said: lackSaid(missingNotice!, names, id, name === undefined || shortened.has(name) ? undefined : cutOf(name)), id: id ?? '', rows: [], of: [step] }]);
    if (name !== undefined) shortened.add(name);
    names = [];
  }
  for (const [name, n] of opens) {
    const step = steps[n]!, { id } = sessionOf(name), told = found.get(step) ?? [], has = new Set(told.flatMap((one) => one.rows.map((row) => row.text))), rows = placed[n]!.ending ? [] : beginning(name);
    // The log can have that output whole.
    if (rows.some((row) => !has.has(row.text))) found.set(step, [...told, { kind: 'begins', said: `The part of ${id} that was returned begins in the middle of an output, and it is not known which step that is of:`, id, rows, of: [step] }]);
  }
  return found;
}

/** The names of steps of a plan, those that follow each other as one. A wait stands in no way. */
function namesOf(some: ReadonlySet<number>, steps: readonly RunStep[]): string {
  const rows: string[][] = [];
  let open = false;
  for (const step of steps) if (step.own !== null && !step.wait) { if (some.has(step.at)) { if (open) rows.at(-1)!.push(step.own); else rows.push([step.own]); } open = some.has(step.at); }
  return rows.flatMap((row) => (row.length > 2 ? [`${row[0]} to ${row.at(-1)}`] : row)).join(', ').replace(/, ([^,]*)$/, ' and $1');
}
/** What came back, without the echo of the command and without empty lines. */
const replyOf = (excerpt: StepDeviceExcerpt): string[] => (excerpt.excerpt ?? '').split('\n').slice(excerpt.commandText.startsWith('write ') ? 0 : 1).map((line) => line.trimEnd()).filter((line) => line.trim() !== '');

/** The line an excerpt has in the place of its middle, with the number of lines it stands for: counted as one line, an answer of 248 lines was said to have 89 more behind the first 30. */
const LEFT_OUT = /^\.\.\. \((\d+) lines, \d+ characters left out\) \.\.\.$/;
function shown(reply: readonly string[], most = REPLY_LINES): string[] {
  const out: string[] = [];
  let left = REPLY_CHARS;
  for (const [i, line] of reply.entries()) {
    const whole = withoutPacked(line), text = whole.length > LINE_CHARS ? `${whole.slice(0, LINE_CHARS)}... (the line goes on)` : whole;
    if (i >= most || text.length > left) { out.push(`... (${reply.slice(i).reduce((sum, line) => sum + Number(LEFT_OUT.exec(line)?.[1] ?? 1), 0)} more lines)`); break; }
    out.push(text); left -= text.length;
  }
  return out;
}

/**
 * What an analysis said of a run, as far as the next plan depends on it. The words are a model's: the writer is told so once. Where it lays the failure on the device or on something that passes, the plan
 * may run again as it is, and what the analysis proposes beside that is more observation: four writers took it for their task and spent 36,000 to 220,000 characters each on other ports, captures and
 * timestamps that no check reads.
 */
export function analysisLines(item: PriorAttributionItem): string[] {
  const plan = item.label !== 'target_side' && item.label !== 'transient';
  return [`- ${oneLine(item.judged)}`, ...(item.cause ? [`- Cause: ${oneLine(item.cause)}`] : []), ...(item.remedy && plan ? [`- It proposes: ${oneLine(item.remedy)}`] : []),
    ...(item.defectCandidate ? [`- It takes this for a defect of the product: expected ${oneLine(item.defectCandidate.expected)}; seen ${clip(oneLine(item.defectCandidate.actual), CAUSE_CHARS)}`] : []),
    ...(item.authorConflict ? [`- It sees a conflict between the author (${oneLine(item.authorConflict.author)}) and the ${quotesSpecification(item.authorConflict.reference) ? 'specification' : 'manual'} (${oneLine(item.authorConflict.manual)})`] : [])];
}

const SENT_TO_DEVICE = / - sends command in \w+\s*:\s*(.*)$/;
/** What the executor sent the devices of itself behind the undo of the plan, from the log. Told of the undo alone, a writer took a setting without one for a leak into the cases after it. */
export function clearedBehind(log: string, undo: readonly RunStep[]): string[] {
  const sent = log.split('\n').flatMap((line) => SENT_TO_DEVICE.exec(line)?.[1] ?? []).map(oneLine), own = new Set(undo.map((step) => oneLine(step.line))), last = sent.findLastIndex((line) => own.has(line));
  return last < 0 ? [] : [...new Set(sent.slice(last + 1))];
}
/** The commands the device did not take, those the executor sends of itself left out: at which prompt, and what it said. */
export const notTaken = (evidence: DeviceReturnEvidence): string[] => [
  ...evidence.syntaxRejected.filter((one) => !one.runner_own).map((one) => `The device rejected as a syntax error: ${[one.prompt, commandText(one.command)].filter(Boolean).join(' ')}${one.token ? ` (it stopped at ${one.token})` : ''}`),
  ...evidence.executionRefused.filter((one) => !one.runner_own).map((one) => `The device refused: ${[one.prompt, commandText(one.command)].filter(Boolean).join(' ')} (it said ${clip(oneLine(one.reply.join(' ')), 200)})`)];

/** How the executor takes a cell, in the words of the notes on the fields of a plan. The runner says of it only that a cell was not taken: two writers read 90,000 characters of this pack each to learn what it means. */
export const CELL_RULE = `How a cell is taken: ${(['blocks[].table', 'blocks[].column', 'blocks[].select'] as const).map((field) => NOTES.notes[field]).join('. ')}.`;
/** Lines of the evidence that are told in another place: the checks, and what the device did not take. */
export const OWN_LINES = /Fail Num|check point num|^(?:syntax_rejected|execution_refused)\[/;
export const passLine = (evidence: DeviceReturnEvidence): string | null => (evidence.passReview ? `${evidence.passReview.where}: ${evidence.passReview.line}`.trim() : null);

/** sessions: what was returned of each session, by its name. another: the writer's file holds another plan than the one that ran, so the numbers of its steps are not those of the run. silent: that other plan has run since, and came to no conclusion. asSent: it holds that plan as it was sent, with the steps that the program added. */
export interface LastRun { record: PriorRoundRecord; log: string | null; sessions?: Readonly<Record<string, string>>; another?: boolean; silent?: boolean; asSent?: boolean }

/**
 * What the seconds count from. A long log comes back without its beginning, and the first step it has is then in the middle of the plan: told that the seconds count from the first step, writers took
 * "0 s" beside the 27th of them for the start of the run.
 */
function clockWords(steps: readonly RunStep[], times: ReadonlyMap<number, number>): string {
  const own = steps.filter((step) => step.own !== null), first = own.findIndex((step) => times.has(step.at));
  return first < 0 ? '' : first === 0 ? ' The seconds count from the first step.' : ` The log came back without what is before step ${own[first]!.own}, and the seconds count from where it begins.`;
}

/** The last run of the case as a section of its next writer's task. */
export function lastRoundLines({ record, log, sessions = {}, another = false, silent: since = false, asSent = false }: LastRun): string[] {
  const evidence = record.deviceEvidence, plan = record.plan, out: string[] = [];
  // In a file with the sent plan a step has its place there: counted without the program's own, the first query of one was step 23 here and 24 in the file.
  const steps = (plan ? stepsOf(plan) : []).map((step) => (asSent && !plan!.isBlocks && step.own !== null ? { ...step, own: String(step.at) } : step)), unanswered = new Set(evidence?.unanswered);
  if (evidence) {
    out.push(`## The last run${since ? ' that came to a conclusion' : ''} (round ${record.round}): ${evidence.verdict}`, ...(record.otherRules ? [rulesSince('this run')] : []));
    if (evidence.notExecuted) out.push(`It was not carried out: ${oneLine(evidence.notExecuted.reason)}`);
    const numbers = numbered(log ?? '', steps), failures = failuresOf(log, steps, numbers), failed = new Set(failures.flatMap((one) => one.check ?? []));
    const cells = steps.filter((step) => step.cell !== null), unread = failures.filter((one) => one.check === null && cells.length > 0 && !isCutRead(one.text)).flatMap((one) => (one.step ? [one.step] : cells));
    if (failures.length) out.push('Checks that failed:', ...failures.map((one) => {
      const { text, step, check, command, late } = one, had = hadInstead(one, log, evidence);
      const what = cutRead(one, log) ?? (check ? `step ${step!.own ?? step!.name}, ${saysOf(check)}` : cells.length ? `step ${step?.name ?? cells.map((one) => one.name).join(' or ')}: the executor did not get exactly one cell` : `${JSON.stringify(text)}${command ? `, after ${clipMiddle(command, 120)}` : ''}`);
      return `- ${what}${had && `: ${had}`}${late === undefined ? '' : `. The text it was given is the reply to an earlier command of this host (${clip(oneLine(late), 100)}): that command did not end within its timeout`}`;
    }));
    if (unread.length) out.push(...[...new Set(unread)].map((step) => `  ${step.name} asked for ${step.cell}`), `  ${CELL_RULE}`);
    out.push(...notTaken(evidence).map((text) => `- ${text}`));
    for (const line of evidence.anomalyLines) if (!OWN_LINES.test(line) && line !== passLine(evidence)) out.push(`- A line that counts as a failure: ${clip(oneLine(line), 300)}`);
    if (evidence.passReview) out.push(`- The run counts as failed for this line of ${evidence.passReview.where}: ${clip(oneLine(evidence.passReview.line), 300)}`);
    for (const line of evidence.criteria ?? []) out.push(`- ${line}`);
    if (steps.length) {
      const times = new Map([...numbers.values()].flatMap(({ step, began }) => began === undefined ? [] : [[step.at, began] as const])), before: Array<{ step: RunStep; key: string; reply: string[] }> = [];
      out.push('', `What was sent, and what came back without the echo of the command. ${another ? 'It is not the plan in your file. ' : ''}${plan!.isBlocks ? 'A step has the id of its block' : `A step has the number it has in ${another ? 'the file of the plan that ran' : 'your file'}; the steps that the program added are left out`}.${log && reversedClock(log) ? ' The clock in this log is unreliable.' : clockWords(steps, times)}`);
      const held = heldIn(log, steps, failures, numbers), parts: Array<{ head: string[]; instead: Array<{ said: string; stand: string[] }>; rows: string[] }> = [];
      const undo = steps.filter((step) => step.cleanup), placed = steps.map((step) => excerptOf(step, evidence.stepExcerpts, plan!.isBlocks)), silent: string[] = [];
      const instead = insteadOf({ steps, placed, log: { id: evidence.logFile?.split('/').at(-1) ?? 'the log', text: log ?? '' }, sessions: new Map(Object.entries(sessions).map(([name, text]) => [name, { id: name, rows: sessionRows(text), chars: text.length }])), numbers, failures });
      for (const [n, step] of steps.entries()) {
        // What the program adds is told where it shows: a file by the step that completes it, the undo in one line at the end.
        if (step.own === null) continue;
        const at = times.get(step.at), excerpt = placed[n];
        const what = step.file !== null ? `file ${step.file}` : commandText(excerpt?.sent ?? step.line);
        const head = [`${step.own}  ${at === undefined ? '' : `${at} s  `}${step.cell !== null ? `a cell of a kept output, ${step.cell}` : step.wait ? 'wait' : `${step.call}: ${what}`}`], rows: string[] = [], beside: Array<{ said: string; stand: string[] }> = [];
        if (excerpt?.found) {
          const reply = replyOf(excerpt), key = `${step.call} ${step.line}`, same = reply.length > 1 ? before.find((one) => one.reply.join('\n') === reply.join('\n')) : undefined;
          const had = same ?? before.findLast((one) => one.key === key), fresh = had ? reply.filter((line) => !had.reply.includes(line)) : reply;
          // A row that stood there and is gone would be told as still there.
          if (had && reply.length && fresh.length <= reply.length / 2 && had.reply.filter((line) => !reply.includes(line)).length <= fresh.length) rows.push(fresh.length ? `    | as at step ${had.step.own}, but for` : `    | as at step ${had.step.own}`, ...shown(fresh).map((line) => `    | ${line}`));
          else rows.push(...shown(reply).map((line) => `    | ${line}`));
          if (reply.length && !same) before.push({ step, key, reply });
        } else if (excerpt?.silent && !instead.has(step)) silent.push(step.own);
        else for (const { kind, said, rows: stand, of } of instead.get(step) ?? []) {
          const lines: string[] = [], failing = of.some((one) => one.checks.some((check) => failed.has(check))), echo = kind === 'log' && oneLine(stand[0]!.text) === oneLine(step.line);
          if (stand.length) lines.push(...shown(stand.slice(echo ? 1 : 0).map((row) => row.text.trimEnd()), failing || kind === 'log' || kind === 'rest' ? REPLY_LINES : CUT_LINES).map((line) => `    | ${line}`));
          if (kind === 'lacking') head.push(`    ${said}`); else if (failing) rows.push(`    ${said}`, ...lines); else beside.push({ said: `    ${said}`, stand: lines });
        }
        for (const check of step.checks) rows.push(`    check ${saysOf(check)}: ${failed.has(check) ? 'FAILED' : held.has(check) ? 'held' : 'not known'}`);
        parts.push({ head, instead: beside, rows });
      }
      // What stands for the reply to a step of which no check failed has the room that all else leaves.
      const size = (lines: readonly string[]): number => lines.join('\n').length, left = (lines: readonly string[]): string => `    (${size(lines) + 1} characters of output stand in the files of the run)`;
      // What is known of a reply and what is not is told also where there is no room for the output.
      const short = (beside: (typeof parts)[number]['instead']): string[] => beside.flatMap(({ said, stand }) => [said, ...(stand.length ? [left(stand)] : [])]);
      let room = SECTION_CHARS, spare = SECTION_CHARS - parts.reduce((sum, { head, instead: beside, rows }) => sum + size([...head, ...short(beside), ...rows]), 0);
      for (const { head, instead: beside, rows } of parts) {
        if (rows.length && size([...head, ...rows]) > room) { out.push(...head, ...short(beside), left(rows)); room -= size([...head, ...short(beside)]); continue; }
        const whole = beside.flatMap(({ said, stand }) => [said, ...stand]), more = size(whole) - size(short(beside)), fits = more < Math.max(spare, 1);
        if (fits) spare -= more;
        out.push(...head, ...(fits ? whole : short(beside)), ...rows); room -= size([...head, ...rows]);
      }
      const cleared = clearedBehind(log ?? '', undo);
      if (undo.length) out.push(`At the end the program undid the configuration: ${undo.map((step) => commandText(step.line)).filter(Boolean).join('; ')}${cleared.length ? `. Then the executor sent: ${cleared.map(commandText).join('; ')}` : ''}`);
      if (silent.length) out.push(`The device ran ${silent.join(', ')} and printed nothing.`);
      // How much a plan prints behind its configuration decides whether the replies to that come back.
      const ends = [...new Set(placed.flatMap((one) => (one?.missingNotice === MISSING_STEP_TRUNCATION_MSG && one.sessionName !== undefined ? [one.sessionName] : [])))].flatMap((name) => (sessions[name] === undefined ? [] : [`about ${sessions[name].length.toLocaleString('en-US')} characters of ${name}`]));
      if (placed.some((one) => one?.missingNotice === MISSING_STEP_TRUNCATION_MSG)) out.push(`The returns keep the end of a long session${ends.length ? `: ${ends.join(', ')}` : ''}.`, WHAT_A_CHECK_READS);
    }
    // Where the runner broke off before a step, its own words are all there is of the run.
    if (log && !failures.length && !evidence.stepExcerpts.some((one) => one.found)) out.push(`No step can be told apart in ${evidence.logFile ?? 'the log'}. It ends with:`, ...shown(log.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').slice(-REPLY_LINES)).map((line) => `    | ${line}`));
    const dir = evidence.logFile?.replace(/\/[^/]*$/, '');
    if (dir) out.push(`Whole files: ${evidence.logFile}${Object.values(evidence.sessionFiles).some(Boolean) ? ` and the sessions beside it: ${Object.keys(evidence.sessionFiles).join(', ')}` : ''}.`);
  } else out.push(`## The last round (${record.round}): the plan did not reach the device`);
  if (record.gateRefusals.length) out.push('The Hub refused the plan:', ...record.gateRefusals.map((row) => `- [${row.code}] ${row.path}: ${clip(oneLine(row.message), 400)}`));
  if (record.attribution) out.push('', 'What an analysis says of this run. It is the judgement of a model that nobody has confirmed:', ...analysisLines(record.attribution));
  // Told that the device was at fault, a writer works at that. The runs are not counted so (device-defect.ts), and he is told why.
  if (record.attribution?.label === 'target_side' && unanswered.size) out.push(`- The program does not count this run as one that shows a defect of the device: the replies to ${unanswered.size > 1 ? 'steps' : 'step'} ${namesOf(unanswered, steps)}, which configure the device, are not in its record, so whether the device had that configuration is not known.`);
  return out;
}

/** What a run missed, by the command that was read: two rounds that miss one text at two commands say different things. */
function missedBy(record: PriorRoundRecord, log: string | null): string {
  if (!log) { const lost = [...new Set(record.errorSignatures.flatMap((sign) => { const hit = /^runner_fail:.*fail to find\s*:?\s*(.*?)(?:\s+in:?)?$/.exec(sign); return hit ? [words(hit[1]!)] : []; }))]; return lost.length ? `; not found: ${lost.map((text) => { const check = record.plan?.expects.find((one) => loggedAs(one) === text); return check ? looksFor(check, 80) : JSON.stringify(clip(text, 80)); }).join(', ')}` : ''; }
  const by = new Map<string, string[]>();
  const steps = record.plan ? stepsOf(record.plan) : [], cells = steps.filter((step) => step.cell !== null);
  for (const one of failuresOf(log, steps)) {
    const { text, present, step, check, late } = one, had = hadInstead(one, log, record.deviceEvidence);
    if (check === null && cells.length) { by.set('not exactly one cell at', (step ? [step] : cells).map((one) => one.name)); continue; }
    const at = step?.line ? ` after \`${clipMiddle(commandText(step.line), 100)}\`` : '', what = late !== undefined ? `given the reply to an earlier command${at}` : `${present ? 'not absent' : 'not found'}${at}`;
    by.set(what, [...(by.get(what) ?? []), check ? `${looksFor(check, 80)}${had && ` (${had})`}` : JSON.stringify(clip(text, 80))]);
  }
  return [...by].map(([what, texts]) => `; ${what}: ${[...new Set(texts)].join(', ')}`).join('');
}

/** A run that passed, by how many of the rounds that failed came before it. `other_rules`: the executor has published other rules since (executor-rules.ts). */
export interface PassedRun { after: number; plan: string; log: string; other_rules?: true }
/** Why a plan that had passed on the device came to a writer: `in`, the returns of the run in which it passed, and what an audit found in it. */
export interface RefusedPass { in: string; why: string }
/**
 * What an audit found later in the plan of one of these runs. The plan that was written in its place failed, and its next writer asked itself 22 times whether to go back to the one that had passed, for nothing said why that
 * had been given up.
 */
export function refusedWords(passes: readonly PassedRun[], refused: RefusedPass | undefined): string | null {
  const run = refused && passes.find((one) => one.log.startsWith(`${refused.in}/`));
  return run ? `An audit sent ${run.plan ? `the plan ${run.plan}` : 'its plan'} back: ${refused!.why}` : null;
}
/**
 * A line for each run before the last: its verdict, what it missed, what was made of it and where it stands. passes: the runs that passed, each in its place among them. refused: the one whose plan an audit sent back.
 * They stand in the order of time, and behind the last of them that was made under other rules of the executor than it has now this is said once.
 */
export function earlierRoundLines(rounds: readonly PriorRoundRecord[], logs: ReadonlyArray<string | null> = [], passes: readonly PassedRun[] = [], refused?: RefusedPass): string[] {
  const passed = (after: number): Array<{ line: string; older: boolean }> => [true, false].flatMap((older) => {
    const rows = passes.filter((one) => one.after === after && (one.other_rules === true) === older), audit = refusedWords(rows, refused);
    return rows.length ? [{ older, line: `- Then ${rows.length > 1 ? `${rows.length} runs` : 'a run'} passed on the device: ${rows.map((one) => `[${one.plan ? `plan ${one.plan}, ` : ''}log ${one.log}]`).join(', ')}${audit === null ? '' : `. ${audit}`}` }] : [];
  });
  const lines = rounds.map((record, i) => {
    const evidence = record.deviceEvidence;
    const cause = record.attribution?.cause ?? record.attribution?.judged, refused = [...(evidence ? notTaken(evidence).slice(0, 3) : []), ...record.gateRefusals.slice(0, 2).map((row) => `The Hub refused: [${row.code}] ${row.path}: ${clip(oneLine(row.message), 160)}`)];
    return { older: record.otherRules === true, line: `- Round ${record.round}: ${evidence?.verdict ?? (record.gateRefusals.length ? 'refused by the Hub' : 'no run')}${missedBy(record, logs[i] ?? null)}${refused.map((text) => `. ${text}`).join('')}${cause ? `. The analysis then: ${clip(oneLine(cause), CAUSE_CHARS)}` : ''} [${[record.planSource && `plan ${record.planSource}`, evidence?.logFile && `log ${evidence.logFile}`, cause && oneLine(cause).length > CAUSE_CHARS + 40 && record.attribution?.sourceFile && `analysis ${record.attribution.sourceFile}`].filter(Boolean).join(', ')}]` };
  }).flatMap((row, i) => [row, ...passed(i + 1)]);
  const rows = [...passed(0).map(({ line, older }, i) => ({ older, line: i ? line : line.replace('Then', 'First') })), ...lines], last = rows.findLastIndex((row) => row.older);
  const all = rows.flatMap(({ line }, i) => (i === last ? [line, '- Since then the executor has published other rules.'] : [line]));
  return all.length ? [`## Earlier rounds of this case${rounds.some((record) => record.planSource) ? '\nThe steps of a plan named here stand under slots.plan[0].data of its file.' : ''}`, ...all] : [];
}
