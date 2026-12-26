// The runs of a case, for the writer of its next plan and for the analysis of its last run (analyst-task.ts). For the writer the last one is given step by step: what was sent, when, and what came back, with the numbers the
// steps have in the writer's own file. In the drafts of one compile the plan that was sent held up to 26 steps the program had added, and a writer that was told of "step 46"
// looked for it in a file of 23. Of the runs before that one there is a line each.
import { createHash } from 'node:crypto';
import NOTES from '../tables/plan-ir-notes.json' with { type: 'json' };
import { searchPattern } from './block-runtime.ts';
import { rulesSince } from './executor-rules.ts';
import { failedChecksOfLog, withoutPacked } from './failure-packet.ts';
import { foundIn, foundSaid, printedUnder, type Found } from './found-count.ts';
import { HOST_WIDTH_LINE } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { collapseText } from './length-literals.ts';
import { numberCheck, numberSaidEnglish } from './number-check.ts';
import { cutReason, isCutRead } from './repeat-log.ts';
import { isRecord } from './text.ts';
import { MISSING_STEP_TRUNCATION_MSG, PRINTED_NOTHING_MSG, type DeviceReturnEvidence, type PlanExpectSummary, type PriorAttributionItem, type PriorPlanSnapshot, type PriorRoundRecord, type StepDeviceExcerpt } from './rework-history.ts';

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
 * The steps by the number the runner gives them, each with the second it began at, counted from the first line of a step in the log. The runner counts the checks too, one of its own for each
 * cell that is taken, and its first step has the number 2. Where it counts in another way, nothing is said rather than what belongs to another step.
 */
export function numbered(log: string, steps: readonly RunStep[]): Map<number, { step: RunStep; began: number }> {
  const seen = new Map<number, number>(), found = new Map<number, { step: RunStep; began: number }>();
  for (const line of log.split('\n')) { const hit = STEP_LINE.exec(line); if (hit && !seen.has(Number(hit[5]))) seen.set(Number(hit[5]), Date.parse(`${hit[1]}T${hit[2]}:${hit[3]}:${hit[4]}Z`) / 1000); }
  let number = 2;
  const start = Math.min(...seen.values());
  for (const step of steps) { const at = seen.get(number); if (at !== undefined) found.set(number, { step, began: at - start }); number += 1 + step.checks.length + (step.cell === null ? 0 : 1); }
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
/** The checks that failed, each at the step it follows. The runner names no command with a check, and one text can be checked at several steps: the number of the last step before it tells which. */
export function failuresOf(log: string | null, steps: readonly RunStep[], numbers = numbered(log ?? '', steps)): Failure[] {
  const taken = new Set<PlanExpectSummary>();
  return failedChecksOfLog(log ?? '').checks.map((row) => {
    const present = row.check === 'unexpected_text_found', text = words(row.expected);
    const says = (one: PlanExpectSummary): boolean => !taken.has(one) && (one.op === 'not_found') === present && loggedAs(one) === text;
    const own = row.step === null ? undefined : numbers.get(row.step)?.step, step = own && (own.cell !== null || own.checks.some(says) || isCutRead(text)) ? own : steps.find((one) => one.checks.some(says)) ?? null, check = step?.checks.find(says) ?? null;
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

const PASSED_LINE = /#{2,}\s*Success Num\s*(\d+)\s*:/g;
/**
 * Whether the log has a result for every check of the plan, and each failure is laid to its check. A run that broke off says nothing of the checks behind the break: told as held, they
 * would send the next writer away from them.
 */
export const allTold = (log: string, steps: readonly RunStep[], failures: readonly Failure[]): boolean =>
  new Set([...log.matchAll(PASSED_LINE)].map((hit) => hit[1])).size + failures.length >= steps.reduce((sum, step) => sum + step.checks.length + (step.cell === null ? 0 : 1), 0)
  && failures.every((one) => one.check !== null || (one.step !== null && one.step.cell !== null));

export const excerptOf = (step: RunStep, excerpts: readonly StepDeviceExcerpt[], blocks: boolean): StepDeviceExcerpt | undefined =>
  excerpts.find((one) => (blocks ? one.label === `Block ${step.at} ${step.name}` : one.stepIndex === step.at));
/** What came back, without the echo of the command and without empty lines. */
const replyOf = (excerpt: StepDeviceExcerpt): string[] => (excerpt.excerpt ?? '').split('\n').slice(excerpt.commandText.startsWith('write ') ? 0 : 1).map((line) => line.trimEnd()).filter((line) => line.trim() !== '');

/** The line an excerpt has in the place of its middle, with the number of lines it stands for: counted as one line, an answer of 248 lines was said to have 89 more behind the first 30. */
const LEFT_OUT = /^\.\.\. \((\d+) lines, \d+ characters left out\) \.\.\.$/;
/** The first line of a session of which only the end was returned. How much the device printed in all is what tells whether a long table came whole: one writer worked at that in 36 requests. */
const BEFORE_LEFT_OUT = /^\((\d+) characters before this line are left out\)/;
function shown(reply: readonly string[]): string[] {
  const out: string[] = [];
  let left = REPLY_CHARS;
  for (const [i, line] of reply.entries()) {
    const whole = withoutPacked(line), text = whole.length > LINE_CHARS ? `${whole.slice(0, LINE_CHARS)}... (the line goes on)` : whole;
    if (i >= REPLY_LINES || text.length > left) { out.push(`... (${reply.slice(i).reduce((sum, line) => sum + Number(LEFT_OUT.exec(line)?.[1] ?? 1), 0)} more lines)`); break; }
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
  if (evidence) {
    out.push(`## The last run${since ? ' that came to a conclusion' : ''} (round ${record.round}): ${evidence.verdict}`, ...(record.otherRules ? [rulesSince('this run')] : []));
    if (evidence.notExecuted) out.push(`It was not carried out: ${oneLine(evidence.notExecuted.reason)}`);
    // In a file with the sent plan a step has its place there: counted without the program's own, the first query of one was step 23 here and 24 in the file.
    const steps = (plan ? stepsOf(plan) : []).map((step) => (asSent && !plan!.isBlocks && step.own !== null ? { ...step, own: String(step.at) } : step)), numbers = numbered(log ?? '', steps), failures = failuresOf(log, steps, numbers), failed = new Set(failures.flatMap((one) => one.check ?? []));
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
      const times = new Map([...numbers.values()].map(({ step, began }) => [step.at, began])), before: Array<{ step: RunStep; key: string; reply: string[] }> = [];
      out.push('', `What was sent, and what came back without the echo of the command. ${another ? 'It is not the plan in your file. ' : ''}${plan!.isBlocks ? 'A step has the id of its block' : `A step has the number it has in ${another ? 'the file of the plan that ran' : 'your file'}; the steps that the program added are left out`}.${clockWords(steps, times)}`);
      let room = SECTION_CHARS;
      const told = log !== null && allTold(log, steps, failures);
      const undo = steps.filter((step) => step.cleanup), silent = new Map<string, string[]>(), cut = new Map<string, string>();
      for (const step of steps) {
        // What the program adds is told where it shows: a file by the step that completes it, the undo in one line at the end.
        if (step.own === null) continue;
        const at = times.get(step.at), excerpt = excerptOf(step, evidence.stepExcerpts, plan!.isBlocks);
        const what = step.file !== null ? `file ${step.file}` : commandText(step.line);
        const rows = [`${step.own}  ${at === undefined ? '' : `${at} s  `}${step.cell !== null ? `a cell of a kept output, ${step.cell}` : step.wait ? 'wait' : `${step.call}: ${what}`}`];
        if (excerpt?.found) {
          const reply = replyOf(excerpt), key = `${step.call} ${step.line}`, same = reply.length > 1 ? before.find((one) => one.reply.join('\n') === reply.join('\n')) : undefined;
          const had = same ?? before.findLast((one) => one.key === key), fresh = had ? reply.filter((line) => !had.reply.includes(line)) : reply;
          // A row that stood there and is gone would be told as still there.
          if (had && reply.length && fresh.length <= reply.length / 2 && had.reply.filter((line) => !reply.includes(line)).length <= fresh.length) rows.push(fresh.length ? `    | as at step ${had.step.own}, but for` : `    | as at step ${had.step.own}`, ...shown(fresh).map((line) => `    | ${line}`));
          else rows.push(...shown(reply).map((line) => `    | ${line}`));
          if (reply.length && !same) before.push({ step, key, reply });
        } else if (excerpt?.missingNotice && !step.wait) {
          silent.set(excerpt.missingNotice, [...(silent.get(excerpt.missingNotice) ?? []), step.own]);
          if (excerpt.missingNotice === MISSING_STEP_TRUNCATION_MSG && excerpt.sessionName) cut.set(excerpt.sessionName, step.own);
        }
        for (const check of step.checks) rows.push(`    check ${saysOf(check)}: ${failed.has(check) ? 'FAILED' : told ? 'held' : 'not known'}`);
        const size = rows.join('\n').length;
        if (size > room) { out.push(rows[0]!, `    (${size - rows[0]!.length} characters of output stand in the session files)`); room -= rows[0]!.length; continue; }
        out.push(...rows); room -= size;
      }
      const cleared = clearedBehind(log ?? '', undo);
      if (undo.length) out.push(`At the end the program undid the configuration: ${undo.map((step) => commandText(step.line)).filter(Boolean).join('; ')}${cleared.length ? `. Then the executor sent: ${cleared.map(commandText).join('; ')}` : ''}`);
      for (const [why, names] of silent) out.push(why === PRINTED_NOTHING_MSG ? `The device ran ${names.join(', ')} and printed nothing.` : `No output is here for ${names.join(', ')}: ${why}. A check reads the whole output of its step; the returns keep the end of a long session.`);
      // The last of the steps that are not there is the one whose output the returned part begins in: often the very output that a check failed on.
      for (const [name, own] of cut) { const text = sessions[name] ?? '', left = Number(BEFORE_LEFT_OUT.exec(text)?.[1] ?? 0), part = text.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').slice(left ? 1 : 0); if (part.length) out.push(`${left ? `${name} holds the last ${text.length} of about ${left + text.length} characters that this session printed. It` : `The returned part of ${name}`} begins within the output of ${own}:`, ...part.slice(0, CUT_LINES).map((line) => `    | ${line.slice(0, LINE_CHARS)}`)); }
    }
    // Where the runner broke off before a step, its own words are all there is of the run.
    if (log && !failures.length && !evidence.stepExcerpts.some((one) => one.found)) out.push(`No step can be told apart in ${evidence.logFile ?? 'the log'}. It ends with:`, ...shown(log.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').slice(-REPLY_LINES)).map((line) => `    | ${line}`));
    const dir = evidence.logFile?.replace(/\/[^/]*$/, '');
    if (dir) out.push(`Whole files: ${evidence.logFile}${Object.values(evidence.sessionFiles).some(Boolean) ? ` and the sessions beside it: ${Object.keys(evidence.sessionFiles).join(', ')}` : ''}.`);
  } else out.push(`## The last round (${record.round}): the plan did not reach the device`);
  if (record.gateRefusals.length) out.push('The Hub refused the plan:', ...record.gateRefusals.map((row) => `- [${row.code}] ${row.path}: ${clip(oneLine(row.message), 400)}`));
  if (record.attribution) out.push('', 'What an analysis says of this run. It is the judgement of a model that nobody has confirmed:', ...analysisLines(record.attribution));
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
