// The runs of a case before this one, for the writer of its next plan. The last one is given step by step: what was sent, when, and what came back, with the numbers the
// steps have in the writer's own file. In the drafts of one compile the plan that was sent held up to 26 steps the program had added, and a writer that was told of "step 46"
// looked for it in a file of 23. Of the runs before that one there is a line each.
import NOTES from '../tables/plan-ir-notes.json' with { type: 'json' };
import { searchPattern } from './block-runtime.ts';
import { failedChecksOfLog, withoutPacked } from './failure-packet.ts';
import { foundIn, foundSaid, printedUnder, type Found } from './found-count.ts';
import { HOST_WIDTH_LINE } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { collapseText } from './length-literals.ts';
import { numberCheck, numberSaidEnglish } from './number-check.ts';
import { MISSING_STEP_TRUNCATION_MSG, type DeviceReturnEvidence, type PlanExpectSummary, type PriorAttributionItem, type PriorPlanSnapshot, type PriorRoundRecord, type StepDeviceExcerpt } from './rework-history.ts';

const COMMAND_CHARS = 220, REPLY_LINES = 30, REPLY_CHARS = 2_600, LINE_CHARS = 260, SECTION_CHARS = 9_000, CAUSE_CHARS = 220, CUT_LINES = 4;
const clip = (text: string, chars: number): string => (text.length > chars ? `${text.slice(0, chars)}... (${text.length - chars} more characters)` : text);
const clipMiddle = (text: string, chars: number): string => (text.length > chars + 40 ? `${text.slice(0, Math.floor(chars * 0.65))} ... ${text.slice(-Math.floor(chars * 0.35))}` : text);
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** A command as it was sent, a name of an exact length by the placeholder it was made from: one that is copied by hand goes wrong unnoticed. */
const commandText = (line: string): string => clipMiddle(collapseText(oneLine(withoutPacked(line))).text, COMMAND_CHARS);

/** A step of the plan that ran, as its writer counts it. own is null for a step the program added. */
interface RunStep { at: number; name: string; own: string | null; call: string; line: string; wait: boolean; file: string | null; cleanup: boolean; cell: string | null; checks: PlanExpectSummary[] }

function stepsOf(plan: PriorPlanSnapshot): RunStep[] {
  const rows = plan.isBlocks ? plan.blocks : plan.steps;
  let written = 0;
  return rows.map((row, i): RunStep => {
    const id = 'id' in row ? row.id : null, cleanup = 'index' in row ? row.cleanup === true : row.isCleanup === true, line = row.commandText ?? '';
    // The program widens the terminal of a host before its first command, sends a long file in parts and undoes at the end what the plan configured.
    const added = cleanup || line === HOST_WIDTH_LINE || row.sends?.part === true;
    if (!added) written++;
    const call = [row.object, row.method].filter(Boolean).join('.') + (row.host ? ` on ${row.host}` : '');
    return { at: i + 1, name: id ?? String(i + 1), own: added ? null : id ?? String(written), call, line, wait: line === '' && !row.sends, file: row.sends?.path ?? null, cleanup, cell: 'kind' in row && row.kind === 'SELECT_CELL' ? row.summary.slice(Math.max(0, row.summary.search(/\b(?:from|table)=/))) : null,
      checks: plan.expects.filter((one) => (id === null ? one.after === i + 1 : one.output === id)) };
  });
}

const STEP_LINE = /^(\d{4}-\d\d-\d\d) (\d\d):(\d\d):(\d\d)\S* #{3,}\s+step(\d+):/;
/**
 * The steps by the number the runner gives them, each with the second it began at, counted from the first line of a step in the log. The runner counts the checks too, one of its own for each
 * cell that is taken, and its first step has the number 2. Where it counts in another way, nothing is said rather than what belongs to another step.
 */
function numbered(log: string, steps: readonly RunStep[]): Map<number, { step: RunStep; began: number }> {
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
const loggedAs = (check: PlanExpectSummary): string => words(numberCheck(check) ? searchPattern({ text: textOf(check), operator: check.op, min: check.min, max: check.max }) : textOf(check)) + (check.count === undefined ? '' : ` ${check.count} times`);
/** What a check looks for: its text, cut short where that is asked for, and how often, or the number beside it. */
const looksFor = (check: PlanExpectSummary, chars = Infinity): string => { const text = JSON.stringify(clip(textOf(check), chars)), number = numberCheck(check); return number ? numberSaidEnglish(number, text) : check.count === undefined ? text : `${text} ${check.count} time${check.count === 1 ? '' : 's'}`; };
const saysOf = (check: PlanExpectSummary): string => `${check.op === 'not_found' ? 'absence of ' : ''}${looksFor(check)}`;

/** n and lines: the number of the check in the log, and the lines that name it there. */
export interface Failure { n: number; lines: readonly number[]; text: string; present: boolean; step: RunStep | null; check: PlanExpectSummary | null; command: string | null; late?: string }
/** The checks that failed, each at the step it follows. The runner names no command with a check, and one text can be checked at several steps: the number of the last step before it tells which. */
function failuresOf(log: string | null, steps: readonly RunStep[], numbers = numbered(log ?? '', steps)): Failure[] {
  const taken = new Set<PlanExpectSummary>();
  return failedChecksOfLog(log ?? '').checks.map((row) => {
    const present = row.check === 'unexpected_text_found', text = words(row.expected);
    const says = (one: PlanExpectSummary): boolean => !taken.has(one) && (one.op === 'not_found') === present && loggedAs(one) === text;
    const own = row.step === null ? undefined : numbers.get(row.step)?.step, step = own && (own.cell !== null || own.checks.some(says)) ? own : steps.find((one) => one.checks.some(says)) ?? null, check = step?.checks.find(says) ?? null;
    if (check) taken.add(check);
    return { n: row.n, lines: row.lines, text, present, step, check, command: row.command, ...(row.late === undefined ? {} : { late: row.late }) };
  });
}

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
const allTold = (log: string, steps: readonly RunStep[], failures: readonly Failure[]): boolean =>
  new Set([...log.matchAll(PASSED_LINE)].map((hit) => hit[1])).size + failures.length >= steps.reduce((sum, step) => sum + step.checks.length + (step.cell === null ? 0 : 1), 0)
  && failures.every((one) => one.check !== null || (one.step !== null && one.step.cell !== null));

const excerptOf = (step: RunStep, excerpts: readonly StepDeviceExcerpt[], blocks: boolean): StepDeviceExcerpt | undefined =>
  excerpts.find((one) => (blocks ? one.label === `Block ${step.at} ${step.name}` : one.stepIndex === step.at));
/** What came back, without the echo of the command and without empty lines. */
const replyOf = (excerpt: StepDeviceExcerpt): string[] => (excerpt.excerpt ?? '').split('\n').slice(excerpt.commandText.startsWith('write ') ? 0 : 1).map((line) => line.trimEnd()).filter((line) => line.trim() !== '');

function shown(reply: readonly string[]): string[] {
  const out: string[] = [];
  let left = REPLY_CHARS;
  for (const [i, line] of reply.entries()) {
    const whole = withoutPacked(line), text = whole.length > LINE_CHARS ? `${whole.slice(0, LINE_CHARS)}... (the line goes on)` : whole;
    if (i >= REPLY_LINES || text.length > left) { out.push(`... (${reply.length - i} more lines)`); break; }
    out.push(text); left -= text.length;
  }
  return out;
}

/** What an analysis said of a run, as far as the next plan depends on it. The words are a model's: the writer is told so once. */
function analysisLines(item: PriorAttributionItem): string[] {
  return [`- ${oneLine(item.judged)}`, ...(item.cause ? [`- Cause: ${oneLine(item.cause)}`] : []), ...(item.remedy ? [`- Proposed for the next plan: ${oneLine(item.remedy)}`] : []),
    ...(item.defectCandidate ? [`- It takes this for a defect of the product: expected ${oneLine(item.defectCandidate.expected)}; seen ${clip(oneLine(item.defectCandidate.actual), CAUSE_CHARS)}`] : []),
    ...(item.authorConflict ? [`- It sees a conflict between the author (${oneLine(item.authorConflict.author)}) and the ${quotesSpecification(item.authorConflict.reference) ? 'specification' : 'manual'} (${oneLine(item.authorConflict.manual)})`] : [])];
}

/** The commands the device did not take, those the executor sends of itself left out: at which prompt, and what it said. */
const notTaken = (evidence: DeviceReturnEvidence): string[] => [
  ...evidence.syntaxRejected.filter((one) => !one.runner_own).map((one) => `The device rejected as a syntax error: ${[one.prompt, commandText(one.command)].filter(Boolean).join(' ')}${one.token ? ` (it stopped at ${one.token})` : ''}`),
  ...evidence.executionRefused.filter((one) => !one.runner_own).map((one) => `The device refused: ${[one.prompt, commandText(one.command)].filter(Boolean).join(' ')} (it said ${clip(oneLine(one.reply.join(' ')), 200)})`)];

const CELL_RULES = ['blocks[].table', 'blocks[].column', 'blocks[].select'] as const;
/** Lines of the evidence that are told in another place: the checks, and what the device did not take. */
const OWN_LINES = /Fail Num|check point num|^(?:syntax_rejected|execution_refused)\[/;
const passLine = (evidence: DeviceReturnEvidence): string | null => (evidence.passReview ? `${evidence.passReview.where}: ${evidence.passReview.line}`.trim() : null);

/** sessions: what was returned of each session, by its name. */
export interface LastRun { record: PriorRoundRecord; log: string | null; sessions?: Readonly<Record<string, string>> }

/** The last run of the case as a section of its next writer's task. */
export function lastRoundLines({ record, log, sessions = {} }: LastRun): string[] {
  const evidence = record.deviceEvidence, plan = record.plan, out: string[] = [];
  if (evidence) {
    out.push(`## The last run (round ${record.round}): ${evidence.verdict}`);
    if (evidence.notExecuted) out.push(`It was not carried out: ${oneLine(evidence.notExecuted.reason)}`);
    const steps = plan ? stepsOf(plan) : [], numbers = numbered(log ?? '', steps), failures = failuresOf(log, steps, numbers), failed = new Set(failures.flatMap((one) => one.check ?? []));
    const cells = steps.filter((step) => step.cell !== null), unread = failures.filter((one) => one.check === null && cells.length > 0).flatMap((one) => (one.step ? [one.step] : cells));
    if (failures.length) out.push('Checks that failed:', ...failures.map((one) => {
      const { text, step, check, command, late } = one, had = hadInstead(one, log, evidence);
      const what = check ? `step ${step!.own ?? step!.name}, ${saysOf(check)}` : cells.length ? `step ${step?.name ?? cells.map((one) => one.name).join(' or ')}: the executor did not get exactly one cell` : `${JSON.stringify(text)}${command ? `, after ${clipMiddle(command, 120)}` : ''}`;
      return `- ${what}${had && `: ${had}`}${late === undefined ? '' : `. The text it was given is the reply to an earlier command of this host (${clip(oneLine(late), 100)}): that command did not end within its timeout, and this check says nothing of the device`}`;
    }));
    // The runner says of it only that a cell was not taken, in its own words: two writers read 90,000 characters of this pack each to learn what they mean.
    if (unread.length) out.push(...[...new Set(unread)].map((step) => `  ${step.name} asked for ${step.cell}`), `  How a cell is taken: ${CELL_RULES.map((field) => NOTES.notes[field]).join('. ')}.`);
    out.push(...notTaken(evidence).map((text) => `- ${text}`));
    for (const line of evidence.anomalyLines) if (!OWN_LINES.test(line) && line !== passLine(evidence)) out.push(`- A line that counts as a failure: ${clip(oneLine(line), 300)}`);
    if (evidence.passReview) out.push(`- The run counts as failed for this line of ${evidence.passReview.where}: ${clip(oneLine(evidence.passReview.line), 300)}`);
    for (const line of evidence.criteria ?? []) out.push(`- ${line}`);
    if (steps.length) {
      const times = new Map([...numbers.values()].map(({ step, began }) => [step.at, began])), before: Array<{ step: RunStep; key: string; reply: string[] }> = [];
      out.push('', `What was sent and what came back. ${plan!.isBlocks ? 'A step has the id of its block' : 'A step has the number it has in your file; the steps that the program added are left out'}.${times.size ? ' The seconds count from the first step.' : ''}`);
      let room = SECTION_CHARS;
      const told = log !== null && allTold(log, steps, failures);
      const undo = steps.filter((step) => step.cleanup), silent = new Map<string, string[]>(), cut = new Map<string, string>();
      for (const step of steps) {
        // What the program adds is told where it shows: a file by the step that completes it, the undo in one line at the end.
        if (step.own === null) continue;
        const at = times.get(step.at), excerpt = excerptOf(step, evidence.stepExcerpts, plan!.isBlocks);
        const what = step.file !== null ? `file ${step.file}` : commandText(step.line);
        const rows = [`${step.own}  ${at === undefined ? '' : `${at} s  `}${step.cell !== null ? 'a cell of a kept output' : step.wait ? 'wait' : `${step.call}: ${what}`}`];
        if (excerpt?.found) {
          const reply = replyOf(excerpt), key = `${step.call} ${step.line}`, same = reply.length > 1 ? before.find((one) => one.reply.join('\n') === reply.join('\n')) : undefined;
          const had = same ?? before.findLast((one) => one.key === key), fresh = had ? reply.filter((line) => !had.reply.includes(line)) : reply;
          if (had && reply.length && fresh.length <= reply.length / 2) rows.push(fresh.length ? `    | as at step ${had.step.own}, but for` : `    | as at step ${had.step.own}`, ...shown(fresh).map((line) => `    | ${line}`));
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
      if (undo.length) out.push(`At the end the program undid the configuration: ${undo.map((step) => commandText(step.line)).filter(Boolean).join('; ')}`);
      for (const [why, names] of silent) out.push(`No output is here for ${names.join(', ')}: ${why}. A check reads the whole output of its step; the returns keep the end of a long session.`);
      // The last of the steps that are not there is the one whose output the returned part begins in: often the very output that a check failed on.
      for (const [name, own] of cut) { const part = (sessions[name] ?? '').split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== ''); if (part.length) out.push(`The returned part of ${name} begins within the output of ${own}:`, ...part.slice(0, CUT_LINES).map((line) => `    | ${line.slice(0, LINE_CHARS)}`)); }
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

/** A line for each run before the last: its verdict, what it missed, what was made of it and where it stands. */
export function earlierRoundLines(rounds: readonly PriorRoundRecord[], logs: ReadonlyArray<string | null> = []): string[] {
  if (!rounds.length) return [];
  return [`## Earlier rounds of this case${rounds.some((record) => record.planSource) ? '\nThe steps of a plan named here stand under slots.plan[0].data of its file.' : ''}`, ...rounds.map((record, i) => {
    const evidence = record.deviceEvidence;
    const cause = record.attribution?.cause ?? record.attribution?.judged, refused = [...(evidence ? notTaken(evidence).slice(0, 3) : []), ...record.gateRefusals.slice(0, 2).map((row) => `The Hub refused: [${row.code}] ${row.path}: ${clip(oneLine(row.message), 160)}`)];
    return `- Round ${record.round}: ${evidence?.verdict ?? (record.gateRefusals.length ? 'refused by the Hub' : 'no run')}${missedBy(record, logs[i] ?? null)}${refused.map((text) => `. ${text}`).join('')}${cause ? `. The analysis then: ${clip(oneLine(cause), CAUSE_CHARS)}` : ''} [${[record.planSource && `plan ${record.planSource}`, evidence?.logFile && `log ${evidence.logFile}`].filter(Boolean).join(', ')}]`;
  })];
}
