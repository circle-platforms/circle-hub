import { stepsOfData, textsUnder, type CallFacts, type StepSeen } from './step-text.ts';
import { beginningMissing, HIDDEN_PATH, lineSaid, ofOneStep, scriptLogins, sessionCut, stepSeconds, withoutPacked } from './failure-packet.ts';
import { recordSha256 } from './recomposition.ts';
import { recompositionRecordOf } from './late.ts';
import { failureLine, LEADING_PROMPT, LOG_STAMP, MAX_ROUNDS, notExecutedForModel, type RowAudit } from './delivery.ts';
import { isAcceptance, isAttribution, type Acceptance, type Attribution } from './generated/vocabulary.ts';
import { quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { foundIn, leavesOpen, stepAnswer, type Found, type StepAnswer } from './found-count.ts';
import { expandText, expandValue } from './length-literals.ts';
import { ANSI_ESCAPE, collapseAnsiCrLine, decodeHorizontalScrollRedraw, lastCrSegment, promptAlone } from './terminal-line.ts';
import { PLAN_IR_SCHEMA_VERSION } from './plan-ir.ts';
import { placedRuns, repeatRuns, sentIn, type RepeatRun } from './repeat-log.ts';
import { hostFileTexts, HOST_WIDTH_LINE } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { planScripts, scriptCall, scriptLine, scriptTexts, type PlanScript } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { CallFailure, isRecord, wrapProseLine } from './text.ts';

export const INLINE_TAIL_CHARS = 6_000;
export const MAX_PRIOR_HISTORY_CHARS = 48_000;
export const MAX_TASK_BRIEF_CHARS = 80_000;
export const MAX_ANOMALY_LINES = 5;

export const MISSING_STEP_TRUNCATION_MSG = 'device output for this step stands before the part of the session that was returned';
export const MISSING_STEP_NOT_FOUND_MSG = 'step not found in retained device output';
export const PRINTED_NOTHING_MSG = 'the device ran this command and printed nothing';
export const AMBIGUOUS_STEP_MSG = 'step output could not be uniquely located';
export const NO_SESSION_MSG = 'No device session text was saved in this returns directory; terminal output for this step cannot be inspected line-by-line.';
/** The most that is kept of the reply to one step, and of the echo of its command: a command of thousands of characters would take the place of what it was answered. */
const EXCERPT_CHARS = 2_400, ECHO_CHARS = 400;
export const MISSING_EVIDENCE_CAVEAT = "Don't treat steps without located evidence as passing or irrelevant.";
export const UNCONFIRMED_HYPOTHESIS_NOTE = 'A model wrote this from the device outputs above, and nobody has confirmed it. Where its next step asks for something that your own rules do not allow, your rules hold.';

/** A command that only carries a file to a test host: a part of it or, without `part`, the end, which unpacks the file, compiles it and prints FILE_OK. */
export interface FileSent { path: string; part?: true }
/** A text a plan brings to the test hosts, a script it carries or a file its commands send. `at` is the first call that needs it, by its place in the plan; null where no call names it. */
export interface PlanText { name: string; purpose?: string; text: string; at: number | null }
/** The first line of a summary is the call, and the texts that stand with it follow. `host` is the test host a script step is given. */
export interface PlanStepSummary { index: number; object: string; method: string; host?: string; args: string[]; keywords?: Record<string, unknown>; description?: string; cleanup?: boolean; commandText: string; sends?: FileSent; summary: string }
/** logged: the description of the block, by which the runner's log names its step. The summary has only the name of the block. */
export interface PlanBlockSummary { id: string; kind: string; object?: string; method?: string; host?: string; target?: string; logged?: string; commandText?: string; sends?: FileSent; summary: string; isCleanup?: boolean }
export interface PlanExpectSummary { index: number; text: string; after?: number; output?: string; op?: string; count?: number; min?: number; max?: number; basis?: string; quoteText?: string; summary: string }
/** The steps of a plan as the workbook sees them (functions/step-text.ts), by the list of its steps: a snapshot is written into briefs, and this is for the reader of a log alone. */
const SEEN = new WeakMap<readonly unknown[], StepSeen[]>();
export interface PriorPlanSnapshot { item: string; planRun?: string; handling: string; text: string; isBlocks: boolean; replacementsCount: number; steps: PlanStepSummary[]; blocks: PlanBlockSummary[]; expects: PlanExpectSummary[]; texts?: PlanText[] }
export interface PlanDiffSummary { fromRound: number; toRound: number; handlingChanged?: { from: string; to: string }; replacementsChanged?: { from: number; to: number }; added: string[]; removed: string[]; modified: string[]; unchanged: boolean; lines: string[] }
export interface SyntaxRejectionItem { session?: string; command: string; token?: string; prompt?: string; runner_own?: true; unlogged?: true }
export interface ExecutionRefusalItem { session?: string; command: string; prompt: string; reply: string[]; echo_cut?: true; runner_own?: true; unlogged?: true }
/** The call a command goes through: the object and the method of the plan's step or block. */
export interface CallTarget { object: string; method: string }
export interface PriorDeviceRejection {
  round: number;
  command: string;
  normalized_command: string;
  source: 'syntax_rejected' | 'execution_refused';
  device_reply: string;
  author_step_refs: string[];
  /** The device cut its echo of the command short: `command` holds the beginning it echoed, and `normalized_command` the whole command when the plan that ran had exactly one that begins so. */
  echo_cut?: true;
  /**
   * The calls of the plan that ran which sent the command. The device takes a line at the prompt the method of the call leaves the session at, so the same
   * text through another call is another request, and a plan that sends it so does not repeat the rejection. Absent where the plan that ran does not name the
   * object and method of a call that sent it, and in a state written by Hub 0.5.34 or earlier, where the pipeline reads it again from the files of the round.
   */
  sent_through?: CallTarget[];
  /**
   * For `execution_refused` matched in the prior plan: each matching non-cleanup occurrence's
   * preceding setup signature sequence (ordered non-cleanup, non-wait, non-read-only-show setup step signatures
   * before that occurrence, followed by `@<object>|<method>|<context>` of the refused call itself).
   * Omitted for `syntax_rejected` and legacy checkpoints without prior-plan setup context.
   */
  prior_setup?: string[][];
}
/** A rejection a plan repeats, with the call of the plan that repeats it. */
export interface RepeatedDeviceRejection extends PriorDeviceRejection { via?: CallTarget }
export interface GateRefusalItem { round: number; source: 'hub_gate' | 'local_check'; code: string; path: string; message: string; fix: string }
/** What stands as the proposal of a note, which must have one, where nobody proposed anything (faultNote of plan-fault.ts). A writer is told of none. */
export const NO_PROPOSAL = '-';
export interface PriorAttributionItem {
  round: number | null; roundRecorded?: boolean; sourceFile: string; confidence: 'hypothesis'; judged: string; remedy: string; cause?: string; label?: Attribution;
  layer?: string; disposition?: string; fixDirection?: string; evidenceQuotes: string[];
  defectCandidate?: { repro: string; expected: string; actual: string }; authorConflict?: { author: string; manual: string; reference: string };
}
/**
 * label and call name the step to a reader: its place in the plan, and the method it goes through with the host of a script. began: its second in the log. silent: the command ran and nothing came back:
 * nothing stands between it and the next prompt, or its executor wrote no file of it (PRINTED_NOTHING_MSG). rows: where the reply stands in sessionRows of its session, from the first row to the one
 * behind the last. again: how often a command was read that the executor reads again, and where in the session all of it stands; what is said of its reply is then of the last read. ending: the session came back
 * without its beginning, and the text that it begins with is the end of the reply to this step. Where the program does not know whose that text is, no step has this.
 */
export interface StepDeviceExcerpt {
  /** The command with the values that the session shows in it, where the executor put them there: the plan had taken them before. */
  sent?: string;
  stepIndex?: number; label?: string; began?: number; call?: string; stepSummary: string; commandText: string; source: 'syntax_rejected' | 'execution_refused' | 'pass_review' | 'log_step' | 'plan_step';
  found: boolean; ambiguous?: boolean; sessionName?: string; sessionChars?: number; missingNotice?: string; excerpt?: string; silent?: true; ending?: true; rows?: [number, number]; again?: Pick<RepeatRun, 'sends' | 'of' | 'reads' | 'seconds' | 'end'> & { rows?: Array<[number, number]> };
}
export interface DeviceReturnEvidence {
  round: number; verificationRun: string; job: string; verdict: string; runnerVerdict?: string; passReview: RowAudit | null;
  syntaxRejected: SyntaxRejectionItem[]; executionRefused: ExecutionRefusalItem[]; stepExcerpts: StepDeviceExcerpt[];
  anomalyLines: string[]; inlineTail: string; logExcerpt: string; logFile: string | null;
  sessionFiles: Record<string, string | null>; sessionLengths: Record<string, number>; withheldNotes: string[]; errorSignatures: string[];
  notExecuted?: { reason: string; next_action: string };
  /** What the runner measured for the criteria bound to its calls, from its own records beside the sessions. */
  criteria?: string[];
  /** For the checks of the plan that count or want a number, by their index in it: what they look for as it stands in the answer to their step, where the session has that. */
  counted?: Array<Found & { expect: number }>;
  /** The steps of the plan that configure a device and whose replies are not in what came back, by their places in it. Whether the device had that configuration is not known then. */
  unanswered?: number[];
}
export interface HubAnswerNotices { acceptanceParsed: boolean; acceptance: Acceptance | null; refusals: GateRefusalItem[]; acceptedNotices: GateRefusalItem[] }
export interface PriorRoundRecord {
  round: number; planSource?: string; plan?: PriorPlanSnapshot | null; deviceEvidence?: DeviceReturnEvidence | null; /** The executor has published other rules since the run of this round (executor-rules.ts). */ otherRules?: true;
  gateRefusals: GateRefusalItem[]; acceptedNotices?: GateRefusalItem[]; attribution?: PriorAttributionItem | null; errorSignatures: string[];
}
export interface StreakAnalysis {
  currentRound: number; attemptLimit: number; remainingAttempts: number; finalAttempt: boolean;
  consecutiveSameError: number; repeatedCategory?: string; repeatedSignature?: string; varyFormRequired: boolean; roundChanges: PlanDiffSummary[];
}

const WAIT_ONLY_METHOD = /^(?:sleep|wait|pause|delay)$/i;
/** The roles of an argument that is typed at a prompt as it stands (functions/profile.ts). */
const TYPED: ReadonlySet<string> = new Set(['device_cli', 'device_readonly_shell', 'host_shell']);
const CTRL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

export function sanitizeTerminalExcerptLine(rawLine: string): string {
  const decoded = decodeHorizontalScrollRedraw(rawLine);
  if (decoded !== null) return withoutPacked(decoded.replace(CTRL_CHARS, ''));
  const lastCr = collapseAnsiCrLine(rawLine);
  if (!lastCr.includes('\x08')) return withoutPacked(lastCr.replace(CTRL_CHARS, ''));
  const chars: string[] = [];
  let col = 0;
  for (const ch of lastCr) { if (ch === '\x08') col = Math.max(0, col - 1); else chars[col++] = ch; }
  return withoutPacked(chars.join('').replace(CTRL_CHARS, '').trimEnd());
}

const cleanLineForMatch = (line: string): string => collapseAnsiCrLine(line).replace(CTRL_CHARS, '').trim();

function normalizeErrorToken(value: string): string {
  return value.replace(/\r/g, ' ').replace(/\s+/g, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<ts>')
    .replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\s+[A-Z]{2,5})?\s+\d{4}\b/g, '<ts>')
    .replace(/\brun_[0-9a-z]{26}\b/g, '<run>').replace(/\bjob_[0-9a-z]+\b/g, '<job>')
    .replace(/\bid:\s*\d+\b/gi, 'id: <id>').replace(/\bFail Num\s+\d+\s*:/gi, 'Fail Num <n>:')
    .replace(/\b[0-9a-f]{12,64}\b/gi, '<hex>').trim();
}

const commandSignatureHead = (command: string): string => command.trim().split(/\s+/).filter(Boolean).slice(0, 4).join(' ').toLowerCase();

export function buildCaseIdSet(caseRef: string, item?: unknown): Set<string> {
  const ids = new Set<string>(), trimmed = caseRef.trim();
  if (trimmed) {
    ids.add(trimmed);
    const first = trimmed.split(/\s+/, 1)[0];
    if (first && first.length >= 2) ids.add(first);
  }
  if (isRecord(item)) {
    if (typeof item.id === 'string' && item.id.trim()) ids.add(item.id.trim());
    if (isRecord(item.fields)) {
      const autoid = item.fields.autoid ?? item.fields.case_id;
      if (typeof autoid === 'string' && autoid.trim()) ids.add(autoid.trim());
      const rec = recompositionRecordOf(item);
      if (rec && isRecord(rec.test_case_identifier) && typeof rec.test_case_identifier.id === 'string' && rec.test_case_identifier.id.trim()) ids.add(rec.test_case_identifier.id.trim());
    }
  }
  return ids;
}

function resolvePlanDataObject(
  raw: unknown,
  sourceLabel = 'prior plan',
): {
  item: string;
  planRun?: string;
  handling: string;
  text: string;
  data: Record<string, unknown>;
} {
  if (!isRecord(raw)) {
    throw new CallFailure("invalid_parameters", `${sourceLabel} is not a valid single-case plan JSON object (expected { item, handling, slots: { plan: [{ data: { steps|blocks } }] } } or a single data object)`, "Provide a single-case plan object with {item, handling, slots: {plan: [{data: {steps|blocks}}]}} or a single data object");
  }
  if (Array.isArray(raw.items)) {
    throw new CallFailure("invalid_parameters", `${sourceLabel} is a batch submission.json (has items[]); --prior-plans requires a single-case plan JSON (e.g. plans/01.json) or plans/ directory`, "Point --prior-plans to plans/<index>.json or a plans/ directory instead of a batch submission.json");
  }
  const planRun =
    typeof raw.plan_run === 'string' && raw.plan_run.trim()
      ? raw.plan_run.trim()
      : typeof raw.run === 'string' && /^run_[0-9a-z]{26}$/.test(raw.run.trim())
        ? raw.run.trim()
        : undefined;
  const handling = typeof raw.handling === 'string' ? raw.handling : 'handled';
  const item = typeof raw.item === 'string' ? raw.item : '';

  if (raw.schema === PLAN_IR_SCHEMA_VERSION) {
    const expects = Array.isArray(raw.expects) ? raw.expects
      : Array.isArray(raw.criteria) ? raw.criteria.filter(isRecord).map((c, idx) => ({ ...(typeof c.expectation === 'string' ? { expect: c.expectation } : {}), assertions: [String(idx + 1)] })) : undefined;
    const data: Record<string, unknown> = handling === 'skipped' ? {} : {
      ...(Array.isArray(raw.steps) ? { steps: raw.steps } : {}),
      ...(Array.isArray(raw.blocks) ? { blocks: raw.blocks } : {}),
      ...(expects ? { expects } : {}),
      ...(isRecord(raw.block_context) ? { block_context: raw.block_context } : {}),
      ...(Array.isArray(raw.criteria) ? { criteria: raw.criteria } : {}),
      ...(Array.isArray(raw.scripts) ? { scripts: raw.scripts } : {}),
    };
    return { item, ...(planRun ? { planRun } : {}), handling, text: typeof raw.text === 'string' ? raw.text : '', data };
  }
  if (isRecord(raw.slots) && Array.isArray(raw.slots.plan) && raw.slots.plan.length > 0 && isRecord(raw.slots.plan[0])) {
    const stmt = raw.slots.plan[0];
    if (!isRecord(stmt.data) || (!Array.isArray(stmt.data.steps) && !Array.isArray(stmt.data.blocks) && handling !== 'skipped')) {
      throw new CallFailure("invalid_parameters", `${sourceLabel} slots.plan[0].data is missing steps or blocks array`, "Add steps[] or blocks[] to slots.plan[0].data, then retry");
    }
    return {
      item,
      ...(planRun ? { planRun } : {}),
      handling,
      text: typeof stmt.text === 'string' ? stmt.text : '',
      data: isRecord(stmt.data) ? stmt.data : {},
    };
  }
  if (isRecord(raw.slots) && handling === 'skipped') {
    return {
      item,
      ...(planRun ? { planRun } : {}),
      handling,
      text: '',
      data: {},
    };
  }
  if (isRecord(raw.data) && (Array.isArray(raw.data.steps) || Array.isArray(raw.data.blocks))) {
    return {
      item,
      ...(planRun ? { planRun } : {}),
      handling,
      text: typeof raw.text === 'string' ? raw.text : '',
      data: raw.data,
    };
  }
  if (Array.isArray(raw.steps) || Array.isArray(raw.blocks)) {
    return {
      item,
      ...(planRun ? { planRun } : {}),
      handling,
      text: typeof raw.text === 'string' ? raw.text : '',
      data: raw,
    };
  }
  throw new CallFailure("invalid_parameters", `${sourceLabel} is not a valid single-case plan JSON (expected slots.plan[0].data.steps or blocks)`, "Provide a single-case plan file with slots.plan[0].data.steps or blocks, or its directory");
}

function blockCommandText(block: Record<string, unknown>, scripts: readonly PlanScript[]): string {
  for (const field of ['cmd', 'command']) {
    if (typeof block[field] === 'string' && block[field].trim()) return block[field].trim();
  }
  if (Array.isArray(block.commands) && typeof block.commands[0] === 'string') {
    return block.commands.filter((v): v is string => typeof v === 'string').join(' ; ');
  }
  if (Array.isArray(block.args) && typeof block.args[0] === 'string' && block.args[0].trim()) {
    return block.args[0].trim();
  }
  const call = isRecord(block.call) ? block.call : null, script = call && scriptCall(call, scripts);
  if (script) return script;
  if (call && Array.isArray(call.args) && typeof call.args[0] === 'string' && call.args[0].trim()) {
    return call.args[0].trim();
  }
  return '';
}

// What the device was sent: the plan with the names its length placeholders stand for. A plan that holds placeholders is read
// like one that holds the names, so that its commands are found in what the device printed.
function dataAsSent(raw: unknown, sourceLabel: string, written: Record<string, unknown>): Record<string, unknown> {
  try { return resolvePlanDataObject(expandValue(raw).value, sourceLabel).data; } catch { return written; }
}
const textAsSent = (text: string): string => { try { return expandText(text).text; } catch { return text; } };
const asText = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value));

/** The test host a call runs a script on: what the runner takes first, by its place or by its name. Null for a call that runs none. */
export function scriptHost(call: { args?: unknown; keywords?: unknown }, scripts: readonly PlanScript[]): string | null {
  if (scriptCall(call, scripts) === null) return null;
  const first = Array.isArray(call.args) ? call.args[0] : undefined, host = typeof first === 'string' && !scripts.some((script) => script.name === first) ? first : isRecord(call.keywords) ? call.keywords.host : undefined;
  return typeof host === 'string' && host.trim() ? host.trim() : null;
}
/** The method a step goes through and, for a script, the host it runs on: two hosts may run the same script with the same arguments. */
export const callName = (step: { object?: string; method?: string; host?: string | null }): string => [step.object, step.method].filter(Boolean).join('.') + (step.host ? ` on ${step.host}` : '');

const SENDS_FILE = /^printf %s [A-Za-z0-9+/=]+ >>?(\/tmp\/[A-Za-z0-9_.-]+)\.b64( && )?/;
const fileSent = (line: string): FileSent | undefined => { const sent = SENDS_FILE.exec(line); return sent ? { path: sent[1]!, ...(sent[2] ? {} : { part: true as const }) } : undefined; };
/** What the calls of a plan say and bring. A command that carries a file is said as the file it writes, and a text stands with the first call that needs it. */
function readCalls(calls: ReadonlyArray<{ call: Record<string, unknown>; line: string }>, scripts: readonly PlanScript[]): { said: Array<string | null>; sends: Array<FileSent | undefined>; texts: PlanText[] } {
  const files = hostFileTexts(calls.map(({ call, line }) => ({ object: `${asText(call.object)}.${asText(call.method)}`, line }))), named = scriptTexts(calls.map(({ call }) => call), scripts);
  const sends = calls.map(({ line }, at) => (files[at] === line ? undefined : fileSent(line) ?? { path: files[at]!.split(/[ ,]/)[1] ?? '' })), texts: PlanText[] = [], placed = new Set<PlanScript>();
  const place = (script: PlanScript, at: number | null): void => { placed.add(script); texts.push({ name: script.name, purpose: script.purpose, text: script.program.trimEnd(), at }); };
  calls.forEach((_, at) => {
    for (const script of scripts) if (!placed.has(script) && script.program.trim() && named[at]!.includes(script.program.trimEnd())) place(script, at);
    const first = files[at]!.indexOf('\n');
    if (sends[at] && first >= 0) texts.push({ name: sends[at].path, text: files[at]!.slice(first + 1).trimEnd(), at });
  });
  for (const script of scripts) if (!placed.has(script) && script.program.trim()) place(script, null);
  return { said: files.map((text, at) => (sends[at] ? text.split('\n', 1)[0]! : null)), sends, texts };
}

const UNDER = '      ', TEXT_LINE = `${UNDER}| `;
const clipMiddle = (line: string, maxChars: number): string => { const end = Math.floor(maxChars / 3); return line.length <= maxChars + 60 ? line : `${line.slice(0, maxChars - end)} ... (${line.length - maxChars} characters left out) ... ${line.slice(line.length - end)}`; };
/** The beginning and the end of a text in whole lines, very long ones without their middle, and what is left out. Null where all of it fits, or nearly: a gap of a few words is not worth its notice. */
function clipLines(text: string, maxChars: number): { head: string[]; tail: string[]; left: string } | null {
  if (text.length <= maxChars * 1.1) return null;
  const all = text.split('\n'), lines = all.map((line) => clipMiddle(line, Math.max(80, Math.floor(maxChars / 3))));
  let head = 0, tail = lines.length;
  for (let room = maxChars * 0.6; head < tail && lines[head]!.length < room; head++) room -= lines[head]!.length + 1;
  for (let room = maxChars * 0.4; tail > head && lines[tail - 1]!.length < room; tail--) room -= lines[tail - 1]!.length + 1;
  return { head: lines.slice(0, head), tail: lines.slice(tail), left: tail > head ? `${tail - head} lines, ${all.slice(head, tail).join('\n').length} characters left out` : '' };
}
/** The same as one text, the gap named between the two. */
const clipText = (text: string, maxChars: number): string => { const clipped = clipLines(text, maxChars); return clipped === null ? text : [...clipped.head, ...(clipped.left ? [`... (${clipped.left}) ...`] : []), ...clipped.tail].join('\n'); };

/** A plan as its reader is given it. leftOut: what is not there of its texts. */
interface PlanShown { calls: string[]; expects: string[]; leftOut: string[] }
/** The calls of a plan in their order, each with its number. A file that is sent in parts is one call, under the numbers of all of them. `sent` is the call without the name its block has. */
function planCalls(plan: PriorPlanSnapshot): Array<{ at: number; number: string; call: string; sent: string; description: string }> {
  const rows: ReadonlyArray<PlanStepSummary | PlanBlockSummary> = plan.isBlocks ? plan.blocks : plan.steps, word = plan.isBlocks ? 'block ' : '', out: ReturnType<typeof planCalls> = [];
  const follows = (from: number, at: number): boolean => rows[at]?.sends?.path === rows[from]!.sends?.path && callName(rows[at]!) === callName(rows[from]!);
  for (let at = 0; at < rows.length; at++) {
    const from = at;
    let end = at;
    while (rows[end]!.sends?.part && follows(from, end + 1)) end++;
    if (!rows[end]!.sends?.part) at = end;
    const row = rows[at]!, line = row.summary.split('\n', 1)[0]!.slice(`[${word}${at + 1}] `.length), description = 'description' in row && row.description ? ` // ${row.description}` : '';
    const call = description && line.endsWith(description) ? line.slice(0, -description.length) : line;
    out.push({ at, number: `[${word}${from === at ? '' : `${from + 1}-`}${at + 1}]`, call, sent: 'kind' in row ? call.slice(`${row.id}:${row.kind} `.length) : call, description });
  }
  return out;
}
/** The descriptions of the calls of a plan in their order, by which the runner's log names their steps. */
export const descriptionsOf = (plan: PriorPlanSnapshot): Array<string | undefined> => (plan.isBlocks ? plan.blocks.map((block) => block.logged) : plan.steps.map((step) => step.description));
/** textChars: how much of each text is given. */
function planShown(plan: PriorPlanSnapshot, textChars: number): PlanShown {
  const seen = new Map<string, string>(), leftOut: string[] = [];
  const under = (at: number | null): string[] => (plan.texts ?? []).filter((text) => text.at === at).flatMap((text) => {
    const label = text.purpose === undefined ? [] : [`${UNDER}${text.name}, ${text.purpose}. Its text:`], elsewhere = seen.get(text.text), clipped = clipLines(text.text, textChars), bar = (line: string): string => TEXT_LINE + line;
    if (elsewhere !== undefined) return [...label, `${UNDER}(the same text as ${elsewhere})`];
    seen.set(text.text, `${text.name} above`);
    if (clipped === null) return [...label, ...text.text.split('\n').map(bar)];
    leftOut.push(`${text.name}: ${clipped.left || 'the middle of its long lines left out'}`);
    return [...label, ...clipped.head.map(bar), ...(clipped.left ? [`${UNDER}... (${clipped.left}) ...`] : []), ...clipped.tail.map(bar)];
  });
  const calls = planCalls(plan).flatMap(({ at, number, call, description }) => [`${number} ${call}${description}`, ...under(at)]), unnamed = under(null);
  return { calls: [...calls, ...(unnamed.length ? ['Scripts that no call names:', ...unnamed] : [])], expects: plan.expects.map((expect) => expect.summary), leftOut };
}

export function parsePriorPlanSnapshot(
  raw: unknown,
  caseIds: ReadonlySet<string>,
  sourceLabel = 'prior plan',
): PriorPlanSnapshot {
  const { item, planRun, handling, text, data } = resolvePlanDataObject(raw, sourceLabel);
  if (item && caseIds.size > 0 && !caseIds.has(item)) {
    throw new CallFailure("invalid_parameters", `${sourceLabel} belongs to case ${item}, not target case ${[...caseIds][0]}; cannot mix another case's plan`, "Select the single-case plan file for this item without mixing other cases");
  }

  const replacementsCount = Array.isArray(data.replacements) ? data.replacements.length : 0;
  const rawSteps = Array.isArray(data.steps) ? data.steps.filter(isRecord) : [];
  const rawBlocks = Array.isArray(data.blocks) ? data.blocks.filter(isRecord) : [];
  const rawExpects = Array.isArray(data.expects) ? data.expects.filter(isRecord) : [];
  // The summaries below say the plan as it was written, placeholders and all, so that a writer reads a long name by what it
  // stands for; the commands the plan is matched to the device by are the ones that were sent.
  const sent = dataAsSent(raw, sourceLabel, data);
  const sentSteps = Array.isArray(sent.steps) ? sent.steps.filter(isRecord) : [];
  const sentBlocks = Array.isArray(sent.blocks) ? sent.blocks.filter(isRecord) : [];

  // A file of a test host is shown as the text it holds: that is what the next writer corrects.
  const isBlocks = rawBlocks.length > 0 && rawSteps.length === 0, scripts = planScripts(data), sentScripts = planScripts(sent);
  const blockCall = (block: Record<string, unknown>): Record<string, unknown> => (isRecord(block.call) ? block.call : block), waits = (call: Record<string, unknown>): boolean => WAIT_ONLY_METHOD.test(asText(call.method)) || WAIT_ONLY_METHOD.test(asText(call.object));
  const read = readCalls(isBlocks ? rawBlocks.map((block) => ({ call: blockCall(block), line: blockCommandText(block, scripts) })) : rawSteps.map((step) => ({ call: step, line: Array.isArray(step.args) && step.args.length ? asText(step.args[0]) : '' })), scripts);
  const told = new Set<string>();
  // A call reads the same in a plan of steps and in one of blocks, so that a plan that changes its form is still compared by what it sends.
  const callText = (object: string, method: string, given: string | readonly string[], keywords: Record<string, unknown> | undefined, cleanup: boolean): string =>
    `${object}.${method}(${typeof given === 'string' ? given : given.map((value) => JSON.stringify(value)).join(', ')})${keywords && Object.keys(keywords).length > 0 ? ` ${JSON.stringify(keywords)}` : ''}${cleanup ? ' [cleanup]' : ''}`;
  // The texts are here for whoever reads one summary; planShown gives them once for a plan.
  const withTexts = (line: string, at: number): string => [line, ...read.texts.filter((text) => text.at === at && !told.has(text.text)).flatMap((text) => {
    told.add(text.text);
    return [...(text.purpose === undefined ? [] : [`${UNDER}${text.name}, ${text.purpose}. Its text:`]), ...text.text.split('\n').map((row) => TEXT_LINE + row)];
  })].join('\n');

  const steps: PlanStepSummary[] = rawSteps.map((step, i) => {
    const object = typeof step.object === 'string' ? step.object : '';
    const method = typeof step.method === 'string' ? step.method : '';
    const written = Array.isArray(step.args) ? step.args.map(asText) : [], sends = read.sends[i], host = scriptHost(step, scripts);
    const sentStep = sentSteps[i] ?? step;
    const args = Array.isArray(sentStep.args) ? sentStep.args.map(asText) : [];
    const keywords = isRecord(step.keywords) ? step.keywords : undefined;
    const description = typeof step.description === 'string' ? step.description.trim().replace(/\s*\n\s*/g, ' ') : undefined;
    const cleanup = step.cleanup === true;
    const firstArg = args[0] ?? '';
    const commandText = scriptCall(sentStep, sentScripts) ?? (!waits(step) && firstArg && !/^\d+$/.test(firstArg.trim()) ? firstArg.trim() : '');
    return {
      index: i + 1,
      object,
      method,
      ...(host ? { host } : {}),
      args,
      ...(keywords ? { keywords } : {}),
      ...(description ? { description } : {}),
      ...(cleanup ? { cleanup } : {}),
      commandText,
      ...(sends ? { sends } : {}),
      summary: withTexts(`[${i + 1}] ${callText(object, method, read.said[i] ?? written, keywords, cleanup)}${description ? ` // ${description}` : ''}`, i),
    };
  });

  const blocks: PlanBlockSummary[] = rawBlocks.map((block, i) => {
    const id = typeof block.id === 'string' ? block.id : `b${i + 1}`;
    const kind = typeof block.kind === 'string' ? block.kind : 'unknown';
    // A block of a written plan holds its one call as `call`: the object and the method of it say where the command goes.
    const call = blockCall(block), text = (...values: unknown[]): string | undefined => values.find((value): value is string => typeof value === 'string');
    const object = text(block.object, block.device, call.object), method = text(block.method, call.method), host = scriptHost(call, scripts), target = text(block.target, block.for);
    const file = isBlocks ? read.said[i] : null, sends = isBlocks ? read.sends[i] : undefined, line = blockCommandText(block, scripts), written = Array.isArray(call.args) ? call.args.map(asText) : line ? [line] : [];
    const commandText = waits(call) || kind === 'SLEEP' ? '' : blockCommandText(sentBlocks[i] ?? block, sentScripts);
    const isCleanup = kind === 'RESTORE_FROM' || block.cleanup === true || block.phase === 'cleanup';
    const said = (...keys: string[]): string[] => keys.flatMap((key) => (typeof block[key] === 'string' ? [`${key}=${JSON.stringify(block[key])}`] : []));
    const bodyParts = [
      `${id}:${kind}`,
      object || method || written.length ? callText(object ?? '', method ?? '', file ?? written, isRecord(call.keywords) ? call.keywords : undefined, isCleanup) : '',
      ...said('literal', 'text', 'pattern'),
      target ? `target=${target}` : '',
      typeof block.op === 'string' ? `op=${block.op}` : '',
      ...said('register', 'input_register', 'from', 'expected_from', 'left', 'right', 'relation'),
      // What is read out of a printed table is told by these.
      ...['table', 'column', 'select'].flatMap((key) => (block[key] === undefined ? [] : [`${key}=${JSON.stringify(block[key])}`])),
    ].filter(Boolean);
    return {
      id,
      kind,
      ...(object ? { object } : {}),
      ...(method ? { method } : {}),
      ...(host ? { host } : {}),
      ...(target ? { target } : {}),
      ...(typeof block.description === 'string' ? { logged: block.description } : {}),
      ...(commandText ? { commandText } : {}),
      ...(sends ? { sends } : {}),
      ...(isCleanup ? { isCleanup } : {}),
      summary: withTexts(`[block ${i + 1}] ${bodyParts.join(' ')}`, isBlocks ? i : -1),
    };
  });

  // What a plan in blocks expects stands on its blocks; `output` is the block whose reply is read.
  const asserted = rawBlocks.flatMap((block) => (Array.isArray(block.assertions) ? block.assertions.filter(isRecord).map((one) => ({ ...one, output: one.output ?? block.id, text: one.literal ?? (isRecord(one.quote) ? one.quote.text : undefined) })) : []));
  const expects: PlanExpectSummary[] = [...rawExpects, ...asserted].map((exp: Record<string, unknown>, i) => {
    const expText = typeof exp.text === 'string' ? exp.text : '';
    const after = typeof exp.after === 'number' ? exp.after : undefined;
    const output = typeof exp.output === 'string' ? exp.output : undefined;
    const op = typeof exp.op === 'string' ? exp.op : undefined;
    const basis = typeof exp.basis === 'string' ? exp.basis : undefined;
    const quoteText = isRecord(exp.quote) && typeof exp.quote.text === 'string' ? exp.quote.text : undefined;
    const range = typeof exp.min === 'number' && typeof exp.max === 'number' ? { min: exp.min, max: exp.max } : undefined;
    const flags = [
      after !== undefined ? `after=${after}` : '',
      output ? `output=${output}` : '',
      op ? `op=${op}` : '',
      typeof exp.count === 'number' ? `count=${exp.count}` : '',
      range ? `min=${range.min}, max=${range.max}` : '',
      basis ? `basis=${basis}` : '',
    ].filter(Boolean).join(', ');
    const summary = `[expect ${i + 1}] ${flags ? `(${flags}) ` : ''}${JSON.stringify(expText)}`;
    return {
      index: i + 1,
      text: expText,
      ...(after !== undefined ? { after } : {}),
      ...(output ? { output } : {}),
      ...(op ? { op } : {}),
      ...(typeof exp.count === 'number' ? { count: exp.count } : {}),
      ...range,
      ...(basis ? { basis } : {}),
      ...(quoteText ? { quoteText } : {}),
      summary,
    };
  });

  const seen = stepsOfData(sent);
  if (seen) SEEN.set(steps, seen);
  return {
    item,
    ...(planRun ? { planRun } : {}),
    handling,
    text,
    isBlocks,
    replacementsCount,
    steps,
    blocks,
    expects,
    texts: read.texts,
  };
}

function diffLineLists(prevLines: readonly string[], currLines: readonly string[]): Array<{ kind: 'same' | 'del' | 'add'; line: string }> {
  // What the two begin and end with alike is taken off first: of a script of a thousand lines a round changes a few.
  let from = 0, prevEnd = prevLines.length, currEnd = currLines.length;
  while (from < prevEnd && from < currEnd && prevLines[from] === currLines[from]) from++;
  while (prevEnd > from && currEnd > from && prevLines[prevEnd - 1] === currLines[currEnd - 1]) { prevEnd--; currEnd--; }
  const was = prevLines.slice(from, prevEnd), is = currLines.slice(from, currEnd), same = (line: string) => ({ kind: 'same' as const, line });
  const ops: Array<{ kind: 'same' | 'del' | 'add'; line: string }> = prevLines.slice(0, from).map(same);
  // Two texts of thousands of lines with nothing alike at their ends are two texts: they are not worth a table of every pair of lines.
  const n = was.length * is.length > 4_000_000 ? 0 : was.length, m = n === 0 ? 0 : is.length, dp: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = was[i] === is[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (was[i] === is[j]) { ops.push(same(was[i++])); j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push({ kind: 'del', line: was[i++] });
    else ops.push({ kind: 'add', line: is[j++] });
  }
  while (i < was.length) ops.push({ kind: 'del', line: was[i++] });
  while (j < is.length) ops.push({ kind: 'add', line: is[j++] });
  return [...ops, ...prevLines.slice(prevEnd).map(same)];
}

const GONE_LINES = 40, ENTRY_CHARS = 300;
/** Two commands of which one took the place of the other: long ones by the part in which they differ, for a command may spell out a whole script. */
function differing(was: string, is: string): [string, string] {
  if (was.length <= ENTRY_CHARS && is.length <= ENTRY_CHARS) return [was, is];
  const shorter = Math.min(was.length, is.length);
  let from = 0, end = 0;
  while (from < shorter && was[from] === is[from]) from++;
  while (end < shorter - from && was[was.length - 1 - end] === is[is.length - 1 - end]) end++;
  const start = Math.max(0, from - 40), part = (line: string): string => { const to = Math.min(line.length, line.length - end + 40); return `${start ? `(${start} characters alike) ... ` : ''}${clipMiddle(line.slice(start, to), ENTRY_CHARS)}${to < line.length ? ` ... (${line.length - to} characters alike)` : ''}`; };
  return [part(was), part(is)];
}
/** What became of the texts of a plan. The last plan is given with its texts whole: of an older version of one only the lines are given that the next no longer has, so that no line stands twice. */
function textChanges(prev: PriorPlanSnapshot, curr: PriorPlanSnapshot, fromRound: number): string[] {
  // Two hosts may hold different files under one path.
  const of = (plan: PriorPlanSnapshot) => (text: PlanText): string => { const row = text.at === null || text.purpose !== undefined ? undefined : (plan.isBlocks ? plan.blocks : plan.steps)[text.at]; return (row ? callName(row) + ' ' : '') + text.name; };
  const before = new Map((prev.texts ?? []).map((text) => [of(prev)(text), text.text])), now = new Set((curr.texts ?? []).map(of(curr))), count = (text: string): number => text.split('\n').length;
  const changes = (curr.texts ?? []).flatMap((one) => {
    const { name, text } = one, then = before.get(of(curr)(one));
    if (then === undefined) return [`+ added text: ${name} (${count(text)} lines)`];
    if (then === text) return [];
    let line = 0;
    const ops = diffLineLists(then.split('\n'), text.split('\n')), gone = ops.flatMap((op) => { if (op.kind !== 'add') line++; return op.kind === 'del' ? [`    ${String(line).padStart(4)} | ${clipMiddle(op.line, ENTRY_CHARS)}`] : []; }), added = ops.filter((op) => op.kind === 'add').length;
    return [`~ changed text: ${name}, ${gone.length} line(s) gone and ${added} new${gone.length ? `. What round ${fromRound} had there:` : ''}`, ...gone.slice(0, GONE_LINES), ...(gone.length > GONE_LINES ? [`         ... (${gone.length - GONE_LINES} more)`] : [])];
  });
  return [...changes, ...[...before].flatMap(([name, text]) => (now.has(name) ? [] : [`- removed text: ${name} (${count(text)} lines)`]))];
}

/** What stands in a plan, and in which place of it: `key` is what makes two of them the same, `of` what they have in common where one took the place of the other. */
interface PlanEntry { at: number; of: string; key: string; number: string; line: string }
const entryText = ({ number, line }: PlanEntry): string => `${number} ${line}`;
/** The differences between two lists of entries, and for each entry of the earlier one the entry it is now. ordered: another place among the others is a difference. */
function diffEntries(was: readonly PlanEntry[], is: readonly PlanEntry[], ordered: boolean): { added: string[]; removed: string[]; modified: string[]; lines: string[]; now: Map<PlanEntry, PlanEntry> } {
  const added: string[] = [], removed: string[] = [], modified: string[] = [], lines: string[] = [], now = new Map<PlanEntry, PlanEntry>(), hunks: Array<{ dels: PlanEntry[]; adds: PlanEntry[] }> = [];
  const ops = diffLineLists(was.map((entry) => entry.key), is.map((entry) => entry.key));
  for (let idx = 0, i = 0, j = 0; idx < ops.length; idx++) {
    const { kind } = ops[idx];
    if (kind !== 'same' && (idx === 0 || ops[idx - 1].kind === 'same')) hunks.push({ dels: [], adds: [] });
    if (kind === 'same') now.set(was[i]!, is[j]!);
    if (kind !== 'add') { if (kind === 'del') hunks.at(-1)!.dels.push(was[i]!); i++; }
    if (kind !== 'del') { if (kind === 'add') hunks.at(-1)!.adds.push(is[j]!); j++; }
  }
  // An entry that stands in both, at another place among the others, is one line and not the whole of it twice.
  const arrived = hunks.flatMap(({ adds }) => adds), landed = new Set<PlanEntry>();
  for (const gone of hunks.flatMap(({ dels }) => dels)) { const at = arrived.findIndex((entry) => entry.key === gone.key); if (at >= 0) { const [place] = arrived.splice(at, 1); now.set(gone, place!); landed.add(place!); } }
  const brief = (entry: PlanEntry): string => clipMiddle(entryText(entry), ENTRY_CHARS), add = (entry: PlanEntry): void => { added.push(entryText(entry)); lines.push(`+ added: ${brief(entry)}`); };
  for (const { dels, adds: all } of hunks) {
    const adds = all.filter((entry) => !landed.has(entry));
    for (const gone of dels) {
      const place = now.get(gone), at = adds.findIndex((entry) => entry.of === gone.of);
      if (place) { if (ordered && place.number !== gone.number) { modified.push(`${entryText(gone)} ==> ${place.number}`); lines.push(`~ moved: ${brief(gone)}  ==>  ${place.number}`); } continue; }
      if (at < 0) { removed.push(entryText(gone)); lines.push(`- removed: ${brief(gone)}`); continue; }
      adds.splice(0, at).forEach(add);
      const next = adds.shift()!, [before, after] = differing(gone.line, next.line);
      now.set(gone, next); modified.push(`${entryText(gone)} ==> ${entryText(next)}`); lines.push(`~ changed: ${gone.number} ${before}  ==>  ${next.number} ${after}`);
    }
    adds.forEach(add);
  }
  return { added, removed, modified, lines, now };
}

export function diffPlanSnapshots(prev: PriorPlanSnapshot, curr: PriorPlanSnapshot, fromRound: number, toRound: number): PlanDiffSummary {
  // A call is compared by what it sends, not by its number or the name its block has: one step more at the beginning is one difference. The line that widens
  // a terminal is the program's and no change of the writer.
  const calls = (plan: PriorPlanSnapshot): PlanEntry[] => {
    const rows: ReadonlyArray<PlanStepSummary | PlanBlockSummary> = plan.isBlocks ? plan.blocks : plan.steps, words = (at: number): string => (rows[at]!.commandText ?? '').split(/\s+/).slice(0, 2).filter((word) => /^[a-z][\w.-]*$/i.test(word)).join(' ');
    return planCalls(plan).filter(({ at }) => rows[at]!.commandText !== HOST_WIDTH_LINE).map(({ at, number, call, sent }) => ({ at, of: `${callName(rows[at]!)} ${words(at)}`, key: sent, number, line: call.replace(' Its text:)', ')') }));
  };
  const was = calls(prev), is = calls(curr), called = diffEntries(was, is, true);
  // An expectation is compared by its text and the call it reads, which may have moved or changed.
  const expects = (plan: PriorPlanSnapshot, list: readonly PlanEntry[], read: (entry: PlanEntry) => number | string): PlanEntry[] => plan.expects.map((expect, at) => {
    const place = expect.after !== undefined ? expect.after - 1 : plan.blocks.findIndex((block) => block.id === expect.output), entry = list.find((one) => one.at === place), of = entry ? read(entry) : `none ${expect.after ?? expect.output}`;
    return { at, of: `expect ${of}`, key: JSON.stringify([of, expect.op ?? 'found', expect.text, expect.basis ?? null, /\b(?:count=\d+|min=\d+, max=\d+)/.exec(expect.summary)?.[0] ?? null]), number: `[expect ${expect.index}]`, line: expect.summary.slice(`[expect ${expect.index}] `.length) };
  });
  const expected = diffEntries(expects(prev, was, (entry) => called.now.get(entry)?.at ?? `gone ${entry.at}`), expects(curr, is, (entry) => entry.at), false);
  const handlingChanged = prev.handling !== curr.handling ? { from: prev.handling, to: curr.handling } : undefined;
  const replacementsChanged = prev.replacementsCount !== curr.replacementsCount ? { from: prev.replacementsCount, to: curr.replacementsCount } : undefined;
  const lines = [...(handlingChanged ? [`~ handling: ${handlingChanged.from} -> ${handlingChanged.to}`] : []), ...(replacementsChanged ? [`~ replacements count: ${replacementsChanged.from} -> ${replacementsChanged.to}`] : []), ...called.lines, ...expected.lines, ...textChanges(prev, curr, fromRound)];
  const unchanged = lines.length === 0;
  if (unchanged) lines.push('(no diff in steps/blocks/expects/handling compared with previous round)');
  return { fromRound, toRound, ...(handlingChanged ? { handlingChanged } : {}), ...(replacementsChanged ? { replacementsChanged } : {}), added: [...called.added, ...expected.added], removed: [...called.removed, ...expected.removed], modified: [...called.modified, ...expected.modified], unchanged, lines };
}

/** hidden: more than one command reads as this line, because the gateway hides the paths they differ in. */
type MatchKind = 'exact' | 'redraw' | 'hidden' | 'ambiguous';
interface SessionLineCandidate { lineIndex: number; kind: MatchKind; echoEnd?: number }
const normWs = (text: string): string => text.replace(/\s+/g, ' ').trim();
const unquoteSimpleTokens = (text: string): string => normWs(text).replace(/"([^"\s]+)"/g, '$1');
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** opens: the line opens the session, and its command stands there without the prompt, which was read at the login. */
function inspectSessionLine(rawLine: string, opens = false) {
  const rawNoAnsi = rawLine.replace(ANSI_ESCAPE, ''), decodedScroll = decodeHorizontalScrollRedraw(rawLine);
  if (decodedScroll !== null) {
    const cleaned = decodedScroll.replace(CTRL_CHARS, '').trim(), prompted = LEADING_PROMPT.exec(cleaned);
    return { rawNoAnsi, cleaned, body: prompted ? cleaned.slice(prompted[1].length).trim() : cleaned, prompt: prompted ? prompted[1] : '', promptMatched: prompted !== null, isRedraw: true, redrawHead: '', redrawTail: '', collapsedAll: normWs(cleaned) };
  }
  const crParts = rawNoAnsi.split('\r'), lastCr = lastCrSegment(rawNoAnsi), cleaned = lastCr.replace(CTRL_CHARS, '').trim(), prompted = LEADING_PROMPT.exec(cleaned);
  const typed = prompted ? cleaned.slice(prompted[1].length).trim() : cleaned, body = prompted || opens ? scriptLine(typed) ?? typed : typed, afterPromptRaw = prompted ? lastCr.slice(prompted[1].length) : lastCr;
  const spacedDollar = afterPromptRaw.search(/\s{2,}\$/), tightDollar = afterPromptRaw.indexOf('$');
  const dollarPos = spacedDollar >= 0 ? spacedDollar : tightDollar >= 8 ? tightDollar : -1, hasInlineCtrl = CTRL_CHARS.test(lastCr.replace(/\r/g, ''));
  const isRedraw = dollarPos >= 0 || (crParts.length > 2 && lastCr.trim().length > 0) || hasInlineCtrl;
  let redrawHead = '', redrawTail = '';
  if (dollarPos >= 0) { redrawHead = normWs(afterPromptRaw.slice(0, dollarPos).replace(CTRL_CHARS, '')); redrawTail = normWs(afterPromptRaw.slice(dollarPos + 1).replace(CTRL_CHARS, '')); }
  else if (prompted && hasInlineCtrl) { const ctrlPos = lastCr.slice(prompted[1].length).search(CTRL_CHARS); if (ctrlPos >= 0) redrawHead = normWs(lastCr.slice(prompted[1].length, prompted[1].length + ctrlPos)); }
  return { rawNoAnsi, cleaned, body, prompt: prompted ? prompted[1] : '', promptMatched: prompted !== null, isRedraw, redrawHead, redrawTail, collapsedAll: normWs(lastCr.replace(/\s*\$/g, ' ').replace(CTRL_CHARS, ' ')) };
}

function longestCommonPrefix(strings: readonly string[]): string {
  if (!strings.length) return '';
  let prefix = strings[0];
  for (let i = 1; i < strings.length && prefix; i++) {
    let j = 0;
    while (j < prefix.length && j < strings[i].length && prefix[j] === strings[i][j]) j++;
    prefix = prefix.slice(0, j);
  }
  return prefix;
}

/** The gateway writes a path of a test host as this word in the sessions and the log it returns; the plan has the path itself. An "&" does not end a path for it: all 3,492 such commands of one compile read so. */
const HOST_PATH = /\/(?:tmp|var|home|root|opt|etc|usr)\/[^\s'";|<>()]*/g;
const hidePaths = (text: string): string => normWs(text.replace(HOST_PATH, HIDDEN_PATH));
/**
 * What a command has to look like for a line that came back to be it. A path of a test host stands there as a word of its own, and so does a login in an address; asterisks stand over other text that is kept back.
 * Null for a line with none of these.
 */
const KEPT_BACK = /(<internal-path>|<user-home>|<redacted>|\*{4,})/;
function hiddenForm(shown: string): RegExp | null {
  const parts = shown.split(KEPT_BACK);
  return parts.length === 1 ? null : new RegExp(`^${parts.map((part, at) => (at % 2 === 0 ? escapeRegExp(part) : part === HIDDEN_PATH ? String.raw`\/[^\s'";|<>()]*` : String.raw`[^\s"']*`)).join('')}$`);
}
/** Whether the shell shows its prompt on a line, whatever it wrote over it after. */
const showsPrompt = (rawLine: string): boolean => LEADING_PROMPT.test(rawLine.replace(ANSI_ESCAPE, '').split('\r').find(Boolean) ?? '');
/** The lines of a session. Output that does not end its line leaves the next prompt in the middle of one: the prompt that most lines begin with begins a line there too. */
function sessionLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), shown = new Map<string, number>();
  for (const line of lines) { const prompt = LEADING_PROMPT.exec(line)?.[1]; if (prompt && line[prompt.length] === ' ') shown.set(`${prompt} `, (shown.get(`${prompt} `) ?? 0) + 1); }
  const prompt = [...shown].sort((a, b) => b[1] - a[1])[0]?.[0];
  return prompt === undefined ? lines : lines.flatMap((line) => { const at = line.indexOf(prompt); return at > 0 && line.slice(0, at).trim() ? [line.slice(0, at), line.slice(at)] : [line]; });
}
/**
 * The rows of a session as StepDeviceExcerpt.rows counts them, each as a terminal shows it and with the number the client's file reader gives that line. A lone carriage return ends one there, also where
 * a program ends its line with one before the terminal adds its own: the text then stands in the line before.
 */
export function sessionRows(text: string): Array<{ line: number; text: string }> {
  let line = 1, open = '';
  const source = text.replace(/\r\n/g, '\n').split('\n');
  return sessionLines(text).map((row) => {
    if (open === '') open = source.shift() ?? '';
    const pieces = row.split('\r'), said = pieces.findLastIndex((piece) => piece.replace(ANSI_ESCAPE, '').replace(CTRL_CHARS, '').trim() !== ''), at = line, last = at + pieces.length - 1;
    open = open.slice(row.length); line = open === '' ? last + 1 : last;
    return { line: said < 0 ? last : at + said, text: sanitizeTerminalExcerptLine(row) };
  });
}
/** A line longer than the terminal scrolls sideways: the shell writes its prompt again, a carriage return, "<" and the end of the command. opens: the line opens the session, whose first prompt was read at the login. */
const scrolledTail = (rawLine: string, opens = false): string | null => {
  const plain = rawLine.replace(ANSI_ESCAPE, ''), parts = plain.split('\r').filter(Boolean), last = parts.at(-1) ?? '';
  return (showsPrompt(rawLine) ? parts.length > 1 : opens && plain.startsWith('\r')) && last.startsWith('<') && !last.startsWith(HIDDEN_PATH) ? normWs(last.slice(1).replace(CTRL_CHARS, '')) : null;
};
/** Whether a command ends as the terminal shows it. Where the part that is seen begins inside a path, the gateway hides the paths after it and leaves the rest of this one. */
const endsAs = (command: string, tail: string): boolean => {
  if (command.endsWith(tail) || hidePaths(command).endsWith(tail)) return true;
  const head = tail.split(HIDDEN_PATH, 1)[0]!;
  for (let at = head ? command.indexOf(head) : -1; at >= 0; at = command.indexOf(head, at + 1)) if (hidePaths(command.slice(at)) === tail) return true;
  return false;
};

/** The first line of a text of which parts further down were left out. The text itself begins behind it, and has its beginning unless a line says otherwise. */
const PARTS_LEFT_OUT = /^\(\d+ characters are left out below, each place says how many\)/;
// A wrapped echo can repeat characters at the edge. Consume only complete matching
// continuations and retain the file row after the echo as the start of the reply.
function wrappedEchoEnd(lines: readonly string[], at: number, head: string, command: string): number | undefined {
  if (!head || !command.startsWith(head) || head === command) return undefined;
  let offset = head.length;
  for (let n = at + 1; n < lines.length; n++) {
    if (showsPrompt(lines[n]!)) return undefined;
    const part = lines[n]!.replace(ANSI_ESCAPE, '').replace(CTRL_CHARS, '');
    if (!part) return undefined;
    const start = command.lastIndexOf(part, offset);
    if (start < 0 || start + part.length <= offset) return undefined;
    offset = start + part.length;
    if (offset === command.length) return n;
  }
  return undefined;
}

/** Where the executor puts a value into a command that the plan took before, and a brace that stands for itself. */
const PLACES = /(\{\{|\}\}|\{\})/;
/** What a command reads like once it has its values: every character beside them is that of the plan. Null for a command without a place for one. */
function filledForm(command: string): RegExp | null {
  const parts = command.split(PLACES);
  return parts.includes('{}') ? new RegExp(`^${parts.map((part) => (part === '{}' ? '(.+)' : escapeRegExp(part === '{{' || part === '}}' ? part[0]! : part))).join('')}$`) : null;
}
/** The values that a line of a session has in the places of a command, null where it is no send of it. The gateway may hide the paths of the line. */
function valuesIn(body: string, command: string): string[] | null {
  for (const read of [normWs, unquoteSimpleTokens]) {
    const line = read(body), sent = read(command);
    for (const form of line.includes(HIDDEN_PATH) ? [sent, hidePaths(sent)] : [sent]) { const hit = filledForm(form)?.exec(line); if (hit) return hit.slice(1); }
  }
  return null;
}
/** The command of the plan with its values, as it was sent. Undefined for one without a place for a value; the line itself where a place stands in a path that the gateway hides. */
function filledIn(body: string, command: string): string | undefined {
  const values = valuesIn(body, command), parts = normWs(command).split(PLACES);
  if (values === null) return undefined;
  return parts.filter((part) => part === '{}').length === values.length ? parts.map((part) => (part === '{}' ? values.shift()! : part === '{{' || part === '}}' ? part[0]! : part)).join('') : normWs(body);
}

function findCommandCandidatesInSession(rawLines: readonly string[], command: string, competingCommands: readonly string[] = []): SessionLineCandidate[] {
  const cmdNorm = normWs(command);
  if (!cmdNorm) return [];
  const cmdUnq = unquoteSimpleTokens(cmdNorm), peers = [...new Set(competingCommands.map(normWs).filter(Boolean))];
  if (!peers.includes(cmdNorm)) peers.push(cmdNorm);
  const candidates: SessionLineCandidate[] = [], hidden = hidePaths(cmdNorm);
  // A session that shows prompts shows one before every command it ran but the first, whose prompt was read at the login. Any other line that is only the
  // command is the echo of input sent ahead, and what follows it is the output of the command before: 592 steps of three compiles were handed the wrong
  // output that way.
  const prompts = rawLines.some(showsPrompt), start = prompts ? rawLines.findIndex((line) => line.trim() && !PARTS_LEFT_OUT.test(line)) : -1, opening = start >= 0 && !showsPrompt(rawLines[start]!) ? start : -1;
  for (let i = 0; i < rawLines.length; i++) {
    const tail = scrolledTail(rawLines[i]!, i === opening);
    if (tail !== null) {
      if (tail.length < 8 || !endsAs(cmdNorm, tail)) continue;
      candidates.push({ lineIndex: i, kind: peers.filter((peer) => endsAs(peer, tail)).length > 1 ? 'ambiguous' : 'exact' });
      continue;
    }
    const info = inspectSessionLine(rawLines[i]!, i === opening);
    if (!info.cleaned || !info.body) continue;
    if (prompts && !info.promptMatched && !info.isRedraw && i !== opening) continue;
    if ((info.promptMatched || i === opening) && info.body.includes(HIDDEN_PATH) && normWs(info.body) === hidden) {
      candidates.push({ lineIndex: i, kind: peers.filter((peer) => hidePaths(peer) === hidden).length > 1 ? 'hidden' : 'exact' });
      continue;
    }
    const form = info.promptMatched || i === opening ? hiddenForm(normWs(info.body)) : null;
    if (form?.test(cmdNorm)) { candidates.push({ lineIndex: i, kind: peers.filter((peer) => form.test(peer)).length > 1 ? 'hidden' : 'exact' }); continue; }
    if (normWs(info.body) === cmdNorm || normWs(info.cleaned) === cmdNorm || unquoteSimpleTokens(info.body) === cmdUnq || unquoteSimpleTokens(info.cleaned) === cmdUnq) {
      candidates.push({ lineIndex: i, kind: 'exact' }); continue;
    }
    // A line that is another command of the plan word for word is that one. Commands that differ in a path that is hidden are told apart by their order.
    if ((info.promptMatched || i === opening) && valuesIn(info.body, cmdNorm) !== null && !peers.some((peer) => [peer, hidePaths(peer)].some((one) => asSent(one) === asSent(info.body)))) {
      const alikes = peers.filter((peer) => valuesIn(info.body, peer) !== null);
      candidates.push({ lineIndex: i, kind: alikes.length === 1 ? 'exact' : info.body.includes(HIDDEN_PATH) && alikes.every((peer) => hidePaths(peer) === hidden) ? 'hidden' : 'ambiguous' }); continue;
    }
    if (info.promptMatched || i === opening) {
      const head = normWs(info.body), end = wrappedEchoEnd(rawLines, i, head, info.body.includes(HIDDEN_PATH) ? hidden : cmdNorm);
      if (end !== undefined && !peers.includes(head)) {
        candidates.push({ lineIndex: i, kind: 'redraw', echoEnd: end });
        continue;
      }
      // The shell also redraws the edge in place with backspaces.
      if (rawLines[i]!.includes('\b') && normWs(sanitizeTerminalExcerptLine(rawLines[i]!).replace(LEADING_PROMPT, '')) === cmdNorm) {
        candidates.push({ lineIndex: i, kind: 'redraw' });
        continue;
      }
    }
    const tailWords = info.redrawTail.split(/\s+/).filter((w) => w.length >= 2);
    const tailOk = !info.redrawTail || !tailWords.length || (tailWords.length > 1 ? tailWords.slice(1) : tailWords).every((w) => cmdNorm.includes(w));
    if (info.isRedraw && info.promptMatched && info.redrawHead.length >= 16 && cmdNorm.startsWith(info.redrawHead) && tailOk) {
      const prefixPeers = peers.filter((p) => p.startsWith(info.redrawHead));
      if (prefixPeers.length <= 1) { candidates.push({ lineIndex: i, kind: 'redraw' }); continue; }
      const lcp = longestCommonPrefix(prefixPeers), tokenOf = (p: string) => p.slice(lcp.length).trim().split(/\s+/)[0] ?? '';
      const selfTok = tokenOf(cmdNorm), otherToks = prefixPeers.filter((p) => p !== cmdNorm).map(tokenOf).filter(Boolean);
      const hasTok = (tok: string) => tok.length >= 2 && new RegExp(`(?:^|[\\s"'])${escapeRegExp(tok)}(?:$|[\\s"'])`).test(info.collapsedAll);
      candidates.push({ lineIndex: i, kind: selfTok && hasTok(selfTok) && !otherToks.some(hasTok) ? 'redraw' : 'ambiguous' });
    }
  }
  // Input sent ahead is echoed on the first line too, and stands again after its prompt: there is one line more then than there are commands that read so.
  const reads = rawLines.some((line) => line.includes(HIDDEN_PATH)) ? hidePaths : normWs, alike = competingCommands.filter((other) => reads(other) === reads(command)).length || 1;
  if (candidates.length > alike && candidates[0]!.lineIndex === opening && scrolledTail(rawLines[opening]!, true) === null) candidates.shift();
  return candidates;
}

/** Said behind an output that ends with the stored text: the command may not have ended. */
export const OPEN_END = '... (the stored text ends here; no prompt follows in it)';
/** A packet that a step prints as text can begin like a prompt ("E...j.........#"), and the 160 lines behind it were lost to whoever read the reply. No host has a name with two dots in a row or one at its end. */
const NO_HOST = /^[\w.-]*(?:\.\.|\.[#>])/;
/**
 * What a command was answered: its echo and the lines up to the next prompt, which is drawn over where the next command scrolled sideways. Where no prompt is shown from the command on, nothing says where its reply
 * ends, and eighteen lines are taken. alone: the file holds this step alone, and no prompt stands behind it.
 */
function extractExcerptAt(rawLines: readonly string[], matchIndex: number, withEcho = true, alone = false, echoEnd = matchIndex): { excerpt: string; silent: boolean; rows: [number, number] } {
  const isPrompt = (at: number): boolean => { const line = cleanLineForMatch(rawLines[at]!); return LEADING_PROMPT.test(line) && !NO_HOST.test(line) || scrolledTail(rawLines[at]!) !== null; };
  let next = echoEnd + 1;
  while (next < rawLines.length && !isPrompt(next)) next++;
  const prompts = next < rawLines.length || isPrompt(matchIndex), end = prompts ? next : Math.min(rawLines.length, matchIndex + 18);
  const reply = rawLines.slice(echoEnd + 1, end).map(sanitizeTerminalExcerptLine).join('\n').trimEnd().replace(/^\n+/, ''), open = prompts && end === rawLines.length;
  return { excerpt: [withEcho ? clipMiddle(sanitizeTerminalExcerptLine(rawLines[matchIndex]!), ECHO_CHARS) : '', clipText(reply, EXCERPT_CHARS), open && !alone ? OPEN_END : ''].filter(Boolean).join('\n'), silent: prompts && (!open || alone) && !reply.trim(), rows: [echoEnd + 1, end] };
}

export function findCommandInSession(sessionText: string, command: string, options?: { occurrence?: number; minLine?: number; competingCommands?: readonly string[] }): { found: boolean; ambiguous?: boolean; lineIndex?: number; excerpt?: string } {
  const cmdTrim = cleanLineForMatch(command);
  if (!cmdTrim) return { found: false };
  const rawLines = sessionLines(sessionText), minLine = options?.minLine ?? 0, occ = options?.occurrence ?? 0;
  const cands = findCommandCandidatesInSession(rawLines, cmdTrim, options?.competingCommands).filter((c) => c.lineIndex >= minLine);
  if (occ >= cands.length) return { found: false };
  const chosen = cands[occ]!;
  return chosen.kind === 'ambiguous' || chosen.kind === 'hidden' ? { found: false, ambiguous: true, lineIndex: chosen.lineIndex } : { found: true, lineIndex: chosen.lineIndex, excerpt: extractExcerptAt(rawLines, chosen.lineIndex, true, false, chosen.echoEnd).excerpt };
}

/** So long is a command whose echo surely stands on one line, behind a prompt of thirty characters in a terminal of eighty. */
const ONE_LINE = 48;
/** What a step types at a question of the device. */
const ANSWER = /^(?:yes|no|y|n)$/i;
/** A command as it is compared with another: the executor writes quotation marks that a plan does not need. */
const asSent = (command: string): string => unquoteSimpleTokens(normWs(command));
/** The line that stands in a returned text for the part before it that was left out. */
const LEFT_OUT = /^\(\d+ characters before this line are left out\)/;
const promptOf = (line = ''): string => LEADING_PROMPT.exec(line.replace(ANSI_ESCAPE, '').split('\r').find(Boolean) ?? '')?.[1] ?? '';
/** The name in a prompt, without what stands behind it: the role and the mode of a device, the directory of a host. */
const promptName = (prompt: string): string => prompt.split(/[:(#>]/, 1)[0]!;
/**
 * What a check of a step reads of a session: from behind the prompt of its echo to the prompt that ends the reply, word for word. names: those in the prompts at which commands were typed, for an output
 * may have a line that reads like a prompt. Null where no such prompt ends the reply, or where one or a gap stands within: how far the reply goes is not known then.
 */
function answerAt(rawLines: readonly string[], [from, to]: readonly [number, number], command: string, names: ReadonlySet<string>, cut?: true): StepAnswer | null {
  const last = promptOf(rawLines[to]), line = cut ? '' : rawLines[from - 1]!, own = promptOf(line);
  if (!last || names.size && !names.has(promptName(last)) || rawLines.slice(from, to).some((one) => showsPrompt(one) || LEFT_OUT.test(one))) return null;
  return stepAnswer(own && line.includes(own) ? line.slice(line.indexOf(own) + own.length) : line, ['', ...rawLines.slice(from, to), last].join('\n'), command, cut);
}
/** The same for a step that runs a script: what the script printed, without the line by which the executor closes it. Null where the terminal shows only the end of it. */
function printedBy(rawLines: readonly string[], [from, to]: readonly [number, number]): StepAnswer | null {
  const lines = rawLines.slice(from, to), end = lines.findLastIndex((line) => /^\[.+, call \d+-[0-9a-f]{8}\]\s*$/.test(line));
  return end < 0 || /^\[the last \d+ characters\]/.test(lines[0]!) ? null : { echo: '', reply: lines.slice(0, end).join('\n') };
}
/**
 * What the checks that count, or that want a number, have before them in the answers of one session, whose steps stand here in their order. A session without its beginning has first the end of the answer
 * to the step before the first one that is there: that is certain where this step does not show in what came back, and all of the first one is there (`whole`): the text can be an earlier read of that. A host echoes a command sent ahead without a prompt, and draws over a
 * long one.
 */
function countedIn(rawLines: readonly string[], steps: ReadonlyArray<{ step: StepDeviceExcerpt; script: boolean; whole: boolean; checks: readonly PlanExpectSummary[] }>): NonNullable<DeviceReturnEvidence['counted']> {
  const next = steps.findIndex(({ step }) => step.found), last = next - 1, prompt = rawLines.findIndex(showsPrompt);
  const before = last < 0 ? [] : rawLines.slice(0, steps[next]!.step.rows![0] - 1).map((line) => ({ drawn: scrolledTail(line) !== null, text: normWs(line.replace(ANSI_ESCAPE, '').replace(CTRL_CHARS, ' ')) }));
  const head = last < 0 ? '' : normWs(steps[last]!.step.commandText).split('/')[0]!.slice(0, 12).trim();
  // Of the first case of a workbook the login to a host stands before its own part, and the gap may be between the two.
  const certain = last >= 0 && steps[next]!.whole && prompt >= 0 && prompt <= before.length && steps[last]!.step.missingNotice === MISSING_STEP_TRUNCATION_MSG && head.length > 2 && !before.some(({ drawn, text }, at) => drawn || text.includes(head) || promptAlone(text) || at > 0 && LEFT_OUT.test(text));
  const names = new Set(steps.flatMap(({ step }) => (step.found ? [promptName(promptOf(rawLines[step.rows![0] - 1]))] : [])).filter(Boolean));
  return steps.flatMap(({ step, script, checks }, n) => {
    if (!checks.length) return [];
    // Of a script a part tells nothing: the terminal has the end of a long output alone.
    const answer = step.found ? script ? printedBy(rawLines, step.rows!) : answerAt(rawLines, step.rows!, step.sent ?? step.commandText, names) : certain && n === last && !script ? answerAt(rawLines, [LEFT_OUT.test(rawLines[0]!) ? 1 : 0, prompt], step.commandText, names, true) : null;
    return answer === null ? [] : checks.flatMap((check) => { const had = foundIn(answer, { ...check, text: textAsSent(check.text || check.quoteText || '') }); return had ? [{ expect: check.index, ...had }] : []; });
  });
}

const STRUCTURED_LOG_MARKER = /(?:^#{4,}\s+|^step\s+\d+\s+(?:dispatched|failed|timed out)\b|executes command:|end case:|\bdispatched\s+)/i;

function isExecutorFailureLogLine(line: string): boolean {
  const s = line.replace(LOG_STAMP, '').trim();
  return /^#{4}\s+Fail Num\s+\d+\s*:/i.test(s) || /^#{4,}\s+The failed check point num:/i.test(s) || /^step\s+\d+\s+(?:failed|timed out)\b/i.test(s);
}

function extractExecutedLogCommands(logText: string): string[] {
  const cmds: string[] = [], lines = logText.replace(/\r/g, '').split('\n'), logins = scriptLogins(lines);
  for (const [at, raw] of lines.entries()) {
    const s = raw.replace(LOG_STAMP, '').trim();
    if (!s || logins.has(at)) continue;
    const m = /executes command:\s*(.+)$/i.exec(s) ?? /^(?:step\s+\d+\s+dispatched|dispatched)\s+(.+)$/i.exec(s);
    const command = m?.[1]?.trim(), sent = command && (scriptLine(command) ?? command);
    if (sent) cmds.push(sent);
  }
  return cmds;
}

const sentCommand = (line: string): string | undefined => { const sent = (/sends command in [^:]*:\s*(.+)$/.exec(line) ?? /executes command:\s*(.+)$/i.exec(line))?.[1]?.trim(); return sent && ((scriptLine(sent) ?? sent) || undefined); };

export function runnerOwnLogCommands(logText: string): Set<string> {
  const lines = logText.replace(/\r/g, '').split('\n');
  const marks = lines.flatMap((line, at) => (/#######\s+step\d+\s*:/.test(line) ? [at] : []));
  const own = new Set<string>();
  if (!marks.length) return own;
  // The command the framework logs in to a host with is its own; the command of that step is the script after it.
  const ofSteps = new Set<string>(), logins = scriptLogins(lines), commandAt = (at: number): string | undefined => (logins.has(at) ? undefined : sentCommand(lines[at]!));
  for (const at of logins) own.add(normWs(sentCommand(lines[at]!)!));
  marks.forEach((mark, n) => {
    const end = marks[n + 1] ?? lines.length;
    for (let at = mark + 1; at < end; at++) { const command = commandAt(at); if (command) { ofSteps.add(normWs(command)); break; } }
  });
  // What stands before the first step is the runner's own, unless the log came back without its beginning: then it is the rest of a step.
  if (!beginningMissing(logText)) for (let at = 0; at < marks[0]!; at++) { const command = sentCommand(lines[at]!); if (command) own.add(normWs(command)); }
  let stepsOwn = true;
  for (let at = marks.at(-1)! + 1; at < lines.length; at++) {
    if (/#######\s+end case\b/.test(lines[at]!)) break;
    const command = commandAt(at);
    if (!command) continue;
    if (stepsOwn) { stepsOwn = false; continue; }
    own.add(normWs(command));
  }
  for (const command of ofSteps) own.delete(command);
  return own;
}

export function runnerLoggedCommands(logText: string): string[] {
  const out: string[] = [];
  for (const line of logText.replace(/\r/g, '').split('\n')) {
    const command = sentCommand(line);
    if (command) out.push(normWs(command));
  }
  return out;
}

function collectCandidateLogLines(logText: string): string[] {
  const lines = logText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => sanitizeTerminalExcerptLine(line).trim())
    .filter(Boolean);
  if (lines.length <= 24) return lines;
  const hitIndices = new Set<number>(), bare = lines.map((line) => line.replace(LOG_STAMP, '').trim()), closing = bare.findIndex((line) => /^#{4,}\s+The (?:failed|passed) check point num/i.test(line));
  // Where a check failed, the step and the command above it say what it read, and the line below it what a script came to. The first lines of a case, which
  // repeat its plan, are taken only where no check failed.
  bare.slice(0, closing < 0 ? undefined : closing).forEach((line, at) => {
    if (!isExecutorFailureLogLine(line)) return;
    for (const hit of [bare.slice(0, at).findLastIndex((one) => /^#{4,}\s+step\s*\d+/i.test(one)), bare.slice(0, at).findLastIndex((one) => /executes command:|sends command in /.test(one)), at, Math.min(at + 1, lines.length - 1)]) if (hit >= 0) hitIndices.add(hit);
  });
  if (hitIndices.size > 0) return [...hitIndices].sort((a, b) => a - b).slice(0, 40).map((at) => lines[at]!);
  for (let i = 0; i < lines.length; i++) {
    const stripped = lines[i].replace(LOG_STAMP, '').trim();
    if (STRUCTURED_LOG_MARKER.test(stripped) || isExecutorFailureLogLine(lines[i])) {
      for (let k = Math.max(0, i - 1); k <= Math.min(lines.length - 1, i + 1); k++) hitIndices.add(k);
    }
  }
  if (hitIndices.size > 0) {
    return [...hitIndices].sort((a, b) => a - b).slice(0, 24).map((i) => lines[i]);
  }
  return [...lines.slice(0, 8), '... (middle log lines omitted)', ...lines.slice(-12)];
}

function inferSessionCandidates(
  stepObject: string,
  stepMethod: string,
  preferredSession: string | undefined,
  sessionNames: readonly string[],
): string[] {
  if (preferredSession && sessionNames.includes(preferredSession)) return [preferredSession];
  const stemTokens = [stepMethod, stepObject]
    .map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length >= 2);
  const direct = sessionNames.filter((name) => {
    const fileStem = name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return stemTokens.some((tok) => {
      const base = tok.replace(/\d+$/, '');
      return (
        fileStem === tok
        || fileStem.startsWith(tok)
        || (base.length >= 3 && fileStem.startsWith(base))
      );
    });
  });
  return direct.length > 0 ? direct : [...sessionNames];
}

export function commandMatchesPlanSet(
  cmd: string,
  planNorms: readonly string[],
  planUnqs: readonly string[],
  allowPrefixCut: boolean,
): boolean {
  const n = normWs(cmd);
  if (!n) return true;
  const u = unquoteSimpleTokens(n);
  if (planNorms.includes(n) || planUnqs.includes(u)) return true;
  const filled = planNorms.filter((pc) => pc.includes('{}'));
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (filled.some((pc) => new RegExp(`^${pc.split('{}').map(escape).join('.+')}$`).test(n))) return true;
  if (allowPrefixCut && n.length >= 16) {
    if (planNorms.some((pc) => pc.startsWith(n))) return true;
    return filled.some((pc) => { const head = pc.split('{}')[0]!; return n.length <= head.length ? head.startsWith(n) : n.startsWith(head); });
  }
  return false;
}

const RUNNER_OWN_NOTE = ' (log shows executor issued this outside plan steps)';
const RUNNER_UNLOGGED_NOTE = ' (unlogged in run log: issued by executor itself, e.g. entering/leaving config mode, not a plan step)';
const runnerNote = (item: { runner_own?: true; unlogged?: true }): string => (item.unlogged ? RUNNER_UNLOGGED_NOTE : item.runner_own ? RUNNER_OWN_NOTE : '');

export function extractCaseDeviceEvidence(params: {
  round: number;
  returnsIndex: unknown;
  caseIds: ReadonlySet<string>;
  sessionTexts: ReadonlyMap<string, { path: string; text: string }>;
  logText?: string | null;
  logPath?: string | null;
  priorPlan?: PriorPlanSnapshot | null;
  markers?: readonly string[];
  /** Whether a call of the plan types a command into the command line of a device (functions/profile.ts deviceLineOf). */
  deviceLine?: (object: string, method: string) => boolean;
  /** The calls by the profile and the policy of the run, for the log names a step by its text in the workbook. */
  facts?: CallFacts;
}): DeviceReturnEvidence | null {
  if (!isRecord(params.returnsIndex) || !Array.isArray(params.returnsIndex.jobs)) return null;

  const jobs = params.returnsIndex.jobs.filter(isRecord);
  let matchedJob: Record<string, unknown> | null = null;
  let matchedRow: Record<string, unknown> | null = null;
  for (let ji = jobs.length - 1; ji >= 0; ji--) {
    const job = jobs[ji];
    if (!Array.isArray(job.rows)) continue;
    const row = job.rows.find((candidate) => isRecord(candidate) && typeof candidate.item === 'string' && params.caseIds.has(candidate.item));
    if (isRecord(row)) {
      matchedJob = job;
      matchedRow = row;
      break;
    }
  }
  if (!matchedJob || !matchedRow) return null;

  const runnerOwn = runnerOwnLogCommands(params.logText ?? '');
  const logged = runnerLoggedCommands(params.logText ?? ''), loggedUnquoted = logged.map(unquoteSimpleTokens);
  const unlogged = (command: string): boolean => logged.length > 0 && !commandMatchesPlanSet(command, logged, loggedUnquoted, true);
  // A command that is not in a log without its beginning may stand in the part that is missing: whose it is, is not known then.
  const nobodys = (command: string): boolean => unlogged(command) && beginningMissing(params.logText ?? '');
  const ownMark = (command: string): { runner_own?: true; unlogged?: true } => (runnerOwn.has(normWs(command)) ? { runner_own: true } : unlogged(command) && !nobodys(command) ? { runner_own: true, unlogged: true } : {});
  const syntaxRejected: SyntaxRejectionItem[] = Array.isArray(matchedRow.syntax_rejected)
    ? matchedRow.syntax_rejected
        .filter(isRecord)
        .filter((s) => typeof s.command === 'string' && s.command.trim())
        .map((s) => ({
          ...(typeof s.session === 'string' ? { session: s.session } : {}),
          command: String(s.command).trim(),
          ...(typeof s.token === 'string' ? { token: s.token } : {}),
          ...(typeof s.prompt === 'string' ? { prompt: s.prompt } : {}),
          ...ownMark(String(s.command).trim()),
        }))
    : [];

  const executionRefused: ExecutionRefusalItem[] = Array.isArray(matchedRow.execution_refused)
    ? matchedRow.execution_refused
        .filter(isRecord)
        .filter((e) => typeof e.command === 'string' && e.command.trim())
        .map((e) => ({
          ...(typeof e.session === 'string' ? { session: e.session } : {}),
          command: String(e.command).trim(),
          prompt: typeof e.prompt === 'string' ? e.prompt : '',
          reply: Array.isArray(e.reply) ? e.reply.map(String) : [],
          ...(e.echo_cut === true ? { echo_cut: true as const } : {}),
          ...ownMark(String(e.command).trim()),
        }))
    : [];

  const passReview: RowAudit | null =
    isRecord(matchedRow.pass_review) && typeof matchedRow.pass_review.where === 'string' && typeof matchedRow.pass_review.line === 'string'
      ? { where: matchedRow.pass_review.where, line: matchedRow.pass_review.line }
      : null;

  const sessionFiles: Record<string, string | null> = {};
  if (isRecord(matchedRow.sessions)) {
    for (const [key, val] of Object.entries(matchedRow.sessions)) {
      sessionFiles[key] = typeof val === 'string' ? val : null;
    }
  }

  const sessionLengths: Record<string, number> = {};
  const sessionRawLines = new Map<string, string[]>();
  for (const [name, entry] of params.sessionTexts.entries()) {
    sessionLengths[name] = entry.text.length;
    sessionRawLines.set(name, sessionLines(entry.text));
  }
  const hasSavedSessions = params.sessionTexts.size > 0;
  const sessionNames = [...params.sessionTexts.keys()];
  const logText = params.logText ?? '';

  if (params.priorPlan && (params.priorPlan.steps.length > 0 || params.priorPlan.blocks.length > 0)) {
    const jobPlanRun = typeof matchedJob.plan_run === 'string' ? matchedJob.plan_run.trim() : '';
    if (params.priorPlan.planRun && jobPlanRun && params.priorPlan.planRun !== jobPlanRun) {
      throw new CallFailure("invalid_parameters", `Prior plan and device returns are from different runs (plan_run mismatch: ${params.priorPlan.planRun} != ${jobPlanRun})`, "Pair the prior plan and device returns from the same plan_run and regenerate the brief");
    }
    const sameRun = Boolean(params.priorPlan.planRun && jobPlanRun && params.priorPlan.planRun === jobPlanRun);
    if (!sameRun) {
    const planCmdsNorm = [
      ...params.priorPlan.steps.map((s) => normWs(s.commandText)),
      ...params.priorPlan.blocks.map((b) => normWs(b.commandText ?? '')),
    ].filter(Boolean);
    const planCmdsUnq = planCmdsNorm.map(unquoteSimpleTokens);

    for (const sr of syntaxRejected) if (!sr.runner_own && !nobodys(sr.command) && !commandMatchesPlanSet(sr.command, planCmdsNorm, planCmdsUnq, true)) {
      throw new CallFailure("invalid_parameters", `Prior plan (--prior-plans) and device returns (--prior-returns) are from different runs (syntax_rejected command "${sr.command}" not in plan steps)`, "Pair --prior-plans and --prior-returns from the same run");
    }
    for (const er of executionRefused) if (!er.runner_own && !nobodys(er.command) && !commandMatchesPlanSet(er.command, planCmdsNorm, planCmdsUnq, er.echo_cut === true)) {
      throw new CallFailure("invalid_parameters", `Prior plan (--prior-plans) and device returns (--prior-returns) are from different runs (execution_refused command "${er.command}" not in plan steps)`, "Pair --prior-plans and --prior-returns from the same run");
    }
    for (const lc of extractExecutedLogCommands(logText)) if (!commandMatchesPlanSet(lc, planCmdsNorm, planCmdsUnq, false)) {
      throw new CallFailure("invalid_parameters", `Prior plan (--prior-plans) and device returns (--prior-returns) are from different runs (log.txt command "${lc}" not in plan steps)`, "Pair --prior-plans and --prior-returns from the same run");
    }
    if (planCmdsNorm.length > 0 && hasSavedSessions && ![...params.sessionTexts].some(([name, { text }]) => sessionCut(text, undefined, name))) {
      const matchedAny = planCmdsNorm.some((cmd) => [...sessionRawLines.values()].some((raw) => findCommandCandidatesInSession(raw, cmd, planCmdsNorm).length > 0));
      if (!matchedAny) {
        const otherPromptedCmds: string[] = [];
        for (const rawLines of sessionRawLines.values()) {
          const typed = rawLines.flatMap((raw, at) => { const info = inspectSessionLine(raw); return info.promptMatched ? [{ info, at }] : []; });
          typed.forEach(({ info, at }, k) => {
            const next = typed[k + 1], leavesMode = next ? next.info.prompt !== info.prompt : !rawLines.slice(at + 1).some((l) => l.trim());
            if (info.body.length >= 3 && !leavesMode && !ownMark(info.body).runner_own) otherPromptedCmds.push(info.body);
          });
        }
        if (otherPromptedCmds.length > 0) throw new CallFailure("invalid_parameters", `Prior plan (--prior-plans) and device returns (--prior-returns) are from different runs (untruncated device session matched no plan commands, executed "${otherPromptedCmds[0]}")`, "Pair --prior-plans with the matching device returns");
      }
    }
    }
  }

  interface LocateTarget { slotIdx: number; stepIndex?: number; label?: string; began?: number; objectName: string; methodName: string; host?: string; file?: string; stepSummary: string; commandText: string; source: StepDeviceExcerpt['source']; preferredSession?: string; important: boolean; again?: RepeatRun; /** Of a step of the plan: its place there from 0, its checks, and whether the program added it to undo something. */ at?: number; checks?: readonly PlanExpectSummary[]; undo?: boolean }
  const locateTargets: LocateTarget[] = [], usedRefusalIndices = new Set<string>();
  const matchRefusalSource = (cmdText: string, own: readonly string[]): { source: 'syntax_rejected' | 'execution_refused'; session?: string } | null => {
    const n = normWs(cmdText), u = unquoteSimpleTokens(n);
    const tryList = <T extends { command: string; session?: string; echo_cut?: true }>(list: readonly T[], prefix: string, source: 'syntax_rejected' | 'execution_refused', allowPrefix: (item: T) => boolean) => {
      for (let i = 0; i < list.length; i++) {
        const key = `${prefix}:${i}`, item = list[i]!, c = normWs(item.command);
        if (!usedRefusalIndices.has(key) && (!own.length || item.session === undefined || own.includes(item.session)) && (c === n || unquoteSimpleTokens(c) === u || hiddenForm(c)?.test(n) || (allowPrefix(item) && c.length >= 16 && n.startsWith(c)))) {
          usedRefusalIndices.add(key);
          return { source, session: item.session };
        }
      }
      return null;
    };
    return tryList(syntaxRejected, 'sr', 'syntax_rejected', () => true) ?? tryList(executionRefused, 'er', 'execution_refused', (er) => er.echo_cut === true);
  };

  const plan = params.priorPlan, planRows = plan ? (plan.isBlocks ? plan.blocks : plan.steps) : [], checksOf = planRows.map((row, at) => plan!.expects.filter((one) => ('id' in row ? one.output === row.id : one.after === at + 1)));
  const seen = plan ? SEEN.get(plan.steps) : undefined, seconds = plan ? stepSeconds(logText, descriptionsOf(plan), seen && params.facts && textsUnder(seen, params.facts)) : new Map<number, number>();
  const steps = planRows.map((row, at) => ({ object: row.object ?? '', command: row.commandText, checks: checksOf[at]!.length, cell: 'kind' in row && row.kind === 'SELECT_CELL' })), repeated = placedRuns(steps, repeatRuns(logText), beginningMissing(logText)), sent = sentIn(logText, steps);
  /**
   * The sessions that bear the name of the device which an object of the plan is. The two devices of a pair are sent many of the same commands, and by these alone the steps of both were looked for in the session of one of them (2026-12-26). None where the log does not say which device that is,
   * or has the steps of the object on two, and where no session is named so.
   */
  const deviceOf = (object = ''): string | undefined => { const [device, ...others] = new Set([...sent].flatMap(([at, one]) => (steps[at]!.object === object ? [one.device] : []))); return others.length ? undefined : device; };
  const sessionsOf = (object = ''): string[] => { const device = deviceOf(object); return device === undefined ? [] : sessionNames.filter((name) => new RegExp(`(?<![A-Za-z0-9.])${escapeRegExp(device)}(?![A-Za-z0-9]|\\.\\d)`, 'i').test(name)); };
  for (const [at, row] of planRows.entries()) {
    // Nothing is looked for where the plan leaves no reply to read: a wait, the line that widens the terminal, a part of a file.
    if (!row.commandText || row.commandText === HOST_WIDTH_LINE || row.sends?.part) continue;
    const refMatch = matchRefusalSource(row.commandText, sessionsOf(row.object)), cleanup = 'index' in row ? row.cleanup : row.isCleanup;
    locateTargets.push({
      slotIdx: locateTargets.length,
      ...('index' in row ? { stepIndex: row.index, label: `Step ${row.index}` } : { label: `Block ${at + 1} ${row.id}` }),
      ...(seconds.has(at) ? { began: seconds.get(at)! } : {}),
      objectName: row.object ?? '',
      methodName: row.method ?? '',
      ...(row.host ? { host: row.host } : {}),
      ...(row.sends ? { file: row.sends.path } : {}),
      stepSummary: row.summary.split('\n', 1)[0]!,
      commandText: row.commandText,
      source: refMatch ? refMatch.source : 'plan_step',
      preferredSession: refMatch?.session,
      important: Boolean(refMatch) || !cleanup,
      ...(repeated.has(at) ? { again: repeated.get(at)! } : {}),
      at, checks: checksOf[at]!, undo: cleanup === true,
    });
  }
  for (let i = 0; i < syntaxRejected.length; i++) {
    if (usedRefusalIndices.has(`sr:${i}`)) continue;
    const sr = syntaxRejected[i];
    locateTargets.push({
      slotIdx: locateTargets.length,
      objectName: '',
      methodName: '',
      stepSummary: `syntax_rejected (${sr.prompt ?? 'unknown prompt'})`,
      commandText: sr.command,
      source: 'syntax_rejected',
      preferredSession: sr.session,
      important: true,
    });
  }
  for (let i = 0; i < executionRefused.length; i++) {
    if (usedRefusalIndices.has(`er:${i}`)) continue;
    const er = executionRefused[i];
    locateTargets.push({
      slotIdx: locateTargets.length,
      objectName: '',
      methodName: '',
      stepSummary: `execution_refused (${er.prompt})`,
      commandText: er.command,
      source: 'execution_refused',
      preferredSession: er.session,
      important: true,
    });
  }

  const resolvedExcerpts: Array<StepDeviceExcerpt | null> = new Array(locateTargets.length).fill(null), readsOf = ({ sends, of, reads, seconds, end }: RepeatRun): NonNullable<StepDeviceExcerpt['again']> => ({ sends, of, reads, seconds, end });
  const settle = (t: LocateTarget, result: Pick<StepDeviceExcerpt, 'found'> & Partial<StepDeviceExcerpt>): void => {
    const call = callName({ object: t.objectName, method: t.methodName, host: t.host });
    resolvedExcerpts[t.slotIdx] = { ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}), ...(t.label ? { label: t.label } : {}), ...(t.began === undefined ? {} : { began: t.began }), ...(call ? { call } : {}), stepSummary: t.stepSummary, commandText: t.commandText, source: t.source, ...(t.again ? { again: readsOf(t.again) } : {}), ...result };
  };

  const rolesOf = (t: LocateTarget): readonly string[] => params.facts?.roles(t.objectName, t.methodName) ?? [];
  /** Whether what a step sends is typed as the plan has it, and is not made from it by the executor, as for a call that brings a certificate. */
  const typed = (t: LocateTarget): boolean => t.host !== undefined || !rolesOf(t).length || rolesOf(t).some((role) => TYPED.has(role));
  /**
   * Whether all of a step that is found is there, and no read before it can be. The log says how often a command was read again (repeat-read.ts), where it has that step whole. Else only a command of a device can have been, for which a check waits.
   */
  const whole = (t: LocateTarget): boolean => t.again !== undefined || sent.get(t.at!)?.whole === true || params.deviceLine?.(t.objectName, t.methodName) === false || !t.checks?.some((check) => check.op !== 'not_found');
  /** The steps whose replies can stand in what did not come back. */
  const away = new Set<LocateTarget>();
  // The row of the workbook that a file is named after, where the executor returns each step in files of its own.
  const rowOf = (name: string | undefined): number | undefined => { const hit = /^(?:(?:cli|diag)-)?(\d+)\.txt$/.exec(name ?? ''); return hit ? Number(hit[1]) : undefined; }, planned = locateTargets.filter((t) => t.label);
  if (!hasSavedSessions) {
    for (const t of locateTargets) if (t.source !== 'plan_step' || t.important) settle(t, { found: false, missingNotice: NO_SESSION_MSG });
    for (const t of planned) away.add(t);
  } else {
    // A host's session bears its name. A step of the host is looked for there and in no other session, and what other steps sent is not looked for in it.
    // The log names the hosts that ran a command: where none of the sessions has the name of one, its session did not come back.
    const plainName = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, ''), ran = new Set([...logText.matchAll(/(\S+) executes command:/g)].map((hit) => plainName(hit[1]!)));
    const hostOf = (t: LocateTarget): string | undefined => t.host ?? [t.methodName, t.objectName].find((name) => ran.has(plainName(name)));
    const ownSessions = locateTargets.map((t) => {
      const names = (t.host ? [t.host] : [t.methodName, t.objectName]).map(plainName).filter(Boolean);
      return sessionNames.filter((name) => names.includes(plainName(name.replace(/\.[^.]+$/, ''))));
    }), owned = new Set(ownSessions.flat());
    const loggedDevices = new Set([...logText.matchAll(/(\S+) - sends command in \w+\s*:/g)].map(hit => hit[1]!));
    const sessionsFor = locateTargets.map((t) => {
      const own = ownSessions[t.slotIdx]!;
      if (hostOf(t) || own.length) return own;
      const theirs = sessionsOf(t.objectName);
      if (theirs.length) return theirs;
      // An identical echo from a peer cannot establish what the device named in the log accepted.
      const device = deviceOf(t.objectName);
      return sessionNames.filter((name) => {
        const address = /(?:^|[^0-9.])((?:\d{1,3}\.){3}\d{1,3})(?!\d|\.\d)/.exec(name)?.[1];
        if (device && address && device !== address && loggedDevices.has(address)) return false;
        return t.preferredSession === name || !(t.objectName || t.methodName) || !owned.has(name);
      });
    });
    const competing = new Map(sessionNames.map((name) => [name, locateTargets.filter((t) => sessionsFor[t.slotIdx]!.includes(name)).map((t) => t.commandText)]));
    const candidatesPerTargetSession = locateTargets.map((t) => new Map(sessionsFor[t.slotIdx]!.map((s) => [s, findCommandCandidatesInSession(sessionRawLines.get(s)!, t.commandText, competing.get(s)!)])));
    const learnedObjectSession = new Map<string, string>(), byObjKey = new Map<string, Map<string, number>>();
    for (const t of locateTargets) {
      if (!t.objectName && !t.methodName) continue;
      const key = callName({ object: t.objectName, method: t.methodName, host: t.host }), counts = byObjKey.get(key) ?? new Map<string, number>();
      for (const sName of inferSessionCandidates(t.objectName, t.methodName, t.preferredSession, sessionsFor[t.slotIdx]!)) {
        if ((candidatesPerTargetSession[t.slotIdx].get(sName)?.length ?? 0) > 0) counts.set(sName, (counts.get(sName) ?? 0) + 1);
      }
      byObjKey.set(key, counts);
    }
    for (const [objKey, counts] of byObjKey.entries()) {
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      if (ranked.length === 1 || (ranked.length > 1 && ranked[0][1] > ranked[1][1])) learnedObjectSession.set(objKey, ranked[0][0]);
    }

    // A numbered file belongs to one step only. Resolve literal echoes before masking can
    // make two commands look alike. For repeated commands, pair equal groups in row order.
    const dealt = new Map<number, string>(), used = new Set<string>(), numbered = new Map<LocateTarget, string[]>();
    for (const t of planned) {
      const hits = sessionsFor[t.slotIdx]!.filter(name => candidatesPerTargetSession[t.slotIdx]!.get(name)?.length);
      if (hits.length && hits.every(name => rowOf(name) !== undefined)) numbered.set(t, hits.sort((a, b) => rowOf(a)! - rowOf(b)!));
    }
    for (const literal of [true, false]) {
      const groups = new Map<string, LocateTarget[]>(), owners = new Map<string, number>();
      for (const [t, hits] of numbered) {
        if (dealt.has(t.slotIdx)) continue;
        const available = hits.filter(name => !used.has(name) && (!literal || candidatesPerTargetSession[t.slotIdx]!.get(name)!.some(hit =>
          normWs(inspectSessionLine(sessionRawLines.get(name)![hit.lineIndex]!).body) === normWs(t.commandText))));
        if (!available.length) continue;
        for (const name of available) owners.set(name, (owners.get(name) ?? 0) + 1);
        const key = JSON.stringify(available);
        groups.set(key, [...(groups.get(key) ?? []), t]);
      }
      for (const [key, targets] of groups) {
        const files = JSON.parse(key) as string[];
        if (files.length !== targets.length || files.some(name => owners.get(name) !== targets.length)) continue;
        for (const [i, name] of files.entries()) {
          dealt.set(targets[i]!.slotIdx, name);
          used.add(name);
        }
      }
    }

    /**
     * Which lines of a session without its beginning are those of a step, by the commands that the log says its device was sent: what came back is the end of them. A command that stands there once can be a later send of it, by a later step or by the executor behind the plan, and a step whose own send
     * is in the part that is left out was given the reply to that one: a refusal in the clean-up of the executor was told as the reply to a step of the plan (2026-12-26). No lines for a step whose reply is not in the part. Only the commands are here whose sends the log and the plan count alike, and
     * whose echo the terminal has room for on one line: of a longer one it is not known whether it is there. Null where the executor sent the command too and it is not known where that begins.
     */
    const byLog = (sName: string, targets: readonly LocateTarget[], rawLines: readonly string[]): Map<LocateTarget, number[] | null> => {
      const out = new Map<LocateTarget, number[] | null>(), devices = new Set([...sent.values()].map((one) => one.device)), named = [...devices].filter((device) => new RegExp(`(?<![A-Za-z0-9.])${escapeRegExp(device)}(?![A-Za-z0-9]|\\.\\d)`, 'i').test(sName));
      if (named.length !== 1) return out;
      const entries = logText.replace(/\r/g, '').split('\n').flatMap((line): Array<{ device?: string; command?: string }> => { const step = /#{3,}\s*step\s*\d+\s*:/i.test(line), [, device, command] = /(\S+) - sends command in \w+\s*:\s*(.*)$/.exec(line) ?? []; return step ? [{}] : device === undefined ? [] : [{ device, command: asSent(command!) }]; });
      const lastStep = entries.findLastIndex((one) => one.command === undefined), own = entries[lastStep + 1];
      let behind = lastStep + 1;
      while (own && behind < entries.length && entries[behind]!.command === own.command) behind++;
      // An answer such as YES is not typed at a prompt.
      const to = (some: typeof entries): string[] => some.flatMap((one) => (one.device === named[0] && !ANSWER.test(one.command!) ? [one.command!] : [])), plans = to(entries.slice(0, behind)), after = to(entries.slice(behind)), [last, first] = [plans.at(-1), after[0]];
      const lines = rawLines.flatMap((line, at) => { const command = showsPrompt(line) ? asSent(inspectSessionLine(line).body) : ''; return command ? [{ at, command }] : []; });
      const unknown = (): typeof out => { for (const t of targets) if (t.label && !t.host && !t.file && after.includes(asSent(t.commandText)) && candidatesPerTargetSession[t.slotIdx]!.get(sName)?.length) out.set(t, null); return out; };
      // How often the plan had sent a command is not known where the log came back without its beginning too.
      if (beginningMissing(logText)) return unknown();
      let ends = rawLines.length;
      if (first !== undefined) {
        // What the executor sends of itself begins where its first command stands close behind the last one of the plan. The log does not have all that it sends: in 34 of 35 real sessions up to two commands more stood between.
        const planAlone = (one: { command: string }): boolean => plans.includes(one.command) && !after.includes(one.command), pair = lines.findLastIndex((one, n) => one.command === last && lines.slice(n + 1, n + 5).some((next) => next.command === first));
        const at = lines.slice(pair + 1).some(planAlone) ? -1 : pair;
        if (at >= 0) ends = lines.slice(at + 1).find((next) => next.command === first)!.at;
        else if (last === undefined || last.length > ONE_LINE || first.length > ONE_LINE || lines.some(planAlone)) return unknown();
        // That place is not in the part, and neither is a command that the plan alone sends: all that came back is the executor's.
        else ends = 0;
      }
      for (const [command, steps] of Map.groupBy(targets.filter((t) => t.label && !t.host && !t.file), (t) => asSent(t.commandText))) {
        const reads = (t: LocateTarget): number => t.again?.sends ?? 1, hits = candidatesPerTargetSession[steps[0]!.slotIdx]!.get(sName) ?? [], mine = hits.filter((one) => one.lineIndex < ends);
        if (ANSWER.test(command) || command.length > ONE_LINE || steps.some((t) => !sent.has(t.at!)) || hits.some((one) => one.kind !== 'exact')) continue;
        const more = plans.filter((one) => one === command).length - steps.reduce((sum, t) => sum + reads(t), 0);
        // Sent more often than these steps say: which of the sends is theirs is not known.
        if (more > 0 && hits.length) for (const t of steps) out.set(t, null);
        if (more !== 0) continue;
        let end = mine.length;
        // Of a command that was read again the last reads can be there alone.
        for (const t of steps.toReversed()) { const from = Math.max(0, end - reads(t)); out.set(t, mine.slice(from, end).map((one) => one.lineIndex)); end = from; }
      }
      // The replies stand in the order of the steps. Where they would not, the log and the session do not fit.
      const found = targets.flatMap((t) => out.get(t) ?? []);
      return found.every((line, n) => n === 0 || line > found[n - 1]!) ? out : new Map();
    };
    const targetsBySession = new Map<string, LocateTarget[]>();
    for (const t of locateTargets) {
      const cMap = candidatesPerTargetSession[t.slotIdx], names = sessionsFor[t.slotIdx]!;
      let chosenSession: string | undefined, ambiguous = false;
      if (numbered.has(t)) { chosenSession = dealt.get(t.slotIdx); ambiguous = !chosenSession; }
      else if (t.preferredSession && sessionNames.includes(t.preferredSession)) chosenSession = t.preferredSession;
      else {
        const learned = learnedObjectSession.get(callName({ object: t.objectName, method: t.methodName, host: t.host }));
        const sessionsWithHits = names.filter((s) => (cMap.get(s)?.length ?? 0) > 0), affinity = inferSessionCandidates(t.objectName, t.methodName, undefined, names);
        const affinityWithHits = affinity.filter((s) => (cMap.get(s)?.length ?? 0) > 0);
        if (affinityWithHits.length === 1) chosenSession = affinityWithHits[0];
        else if (learned && affinity.includes(learned)) chosenSession = learned;
        else if (sessionsWithHits.length > 1) ambiguous = true;
        else if (sessionsWithHits.length === 1) chosenSession = sessionsWithHits[0];
        else chosenSession = learned ?? affinity[0] ?? names[0];
      }
      if (!chosenSession) {
        settle(t, ambiguous ? { found: false, ambiguous: true, missingNotice: AMBIGUOUS_STEP_MSG } : { found: false, missingNotice: `no session of ${hostOf(t) ?? callName({ object: t.objectName, method: t.methodName })} was returned` });
        continue;
      }
      const list = targetsBySession.get(chosenSession) ?? []; list.push(t); targetsBySession.set(chosenSession, list);
    }

    for (const [sName, sTargets] of targetsBySession.entries()) {
      const rawLines = sessionRawLines.get(sName)!, session = params.sessionTexts.get(sName)!, isTruncatedLen = sessionCut(session.text, undefined, sName), place = { sessionName: sName, sessionChars: session.text.length };
      // Of a command that was read again the session has every read, one behind the other: the last one is what is shown, and where the others stand is kept.
      const found = (t: LocateTarget, ...lines: number[]): void => {
        const reads = lines.map((line) => extractExcerptAt(rawLines, line, !t.file, ofOneStep(sName), candidatesPerTargetSession[t.slotIdx]!.get(sName)?.find(hit => hit.lineIndex === line)?.echoEnd)), { excerpt, silent, rows } = reads.at(-1)!, shown = inspectSessionLine(rawLines[lines.at(-1)!]!, true).body, filled = asSent(shown) === asSent(t.commandText) ? undefined : filledIn(shown, t.commandText);
        settle(t, { found: true, ...place, ...(filled === undefined ? {} : { sent: filled }), excerpt, ...(silent ? { silent } : {}), rows, ...(t.again ? { again: { ...readsOf(t.again), rows: reads.map((one) => one.rows) } } : {}) });
      };
      const sends = (t: LocateTarget): number => t.again?.sends ?? 1;
      // Where the gateway hides paths, the commands that differ in one only read alike: they are told apart by their order, as the repeats of one command are.
      const hides = session.text.includes(HIDDEN_PATH), form = (t: LocateTarget): string => (hides ? hidePaths(normWs(t.commandText)) : normWs(t.commandText));
      const cmdPlanCounts = new Map<string, number>();
      for (const t of sTargets) { const cn = form(t); cmdPlanCounts.set(cn, (cmdPlanCounts.get(cn) ?? 0) + sends(t)); }
      const known = isTruncatedLen ? byLog(sName, sTargets, rawLines) : new Map<LocateTarget, number[] | null>();
      const anchors: Array<{ pos: number; lineIndex: number }> = [];
      for (let pos = 0; pos < sTargets.length; pos++) {
        const t = sTargets[pos], lines = known.get(t);
        if (lines !== undefined) { if (lines?.length && (!anchors.length || lines[0]! > anchors.at(-1)!.lineIndex)) anchors.push({ pos, lineIndex: lines.at(-1)! }); continue; }
        if ((cmdPlanCounts.get(form(t)) ?? 0) !== 1) continue;
        const cands = candidatesPerTargetSession[t.slotIdx].get(sName) ?? [];
        if (cands.length === 1 && cands[0].kind !== 'ambiguous' && cands[0].kind !== 'hidden' && (anchors.length === 0 || cands[0].lineIndex > anchors[anchors.length - 1].lineIndex)) anchors.push({ pos, lineIndex: cands[0].lineIndex });
      }
      const anchorSet = new Map<number, number>(anchors.map((a) => [a.pos, a.lineIndex]));
      for (const a of anchors) found(sTargets[a.pos], ...known.get(sTargets[a.pos]!) ?? [a.lineIndex]);
      for (const [t, lines] of known) if (lines === null) settle(t, { found: false, ...place, ambiguous: true, missingNotice: AMBIGUOUS_STEP_MSG }); else if (!lines.length) settle(t, { found: false, ...place, missingNotice: MISSING_STEP_TRUNCATION_MSG });
      const windows: Array<{ startPos: number; endPos: number; lowLine: number; highLine: number }> = [];
      let prevPos = -1, prevLine = -1;
      for (const a of anchors) { if (a.pos > prevPos + 1) windows.push({ startPos: prevPos + 1, endPos: a.pos - 1, lowLine: prevLine, highLine: a.lineIndex }); prevPos = a.pos; prevLine = a.lineIndex; }
      if (prevPos + 1 <= sTargets.length - 1) windows.push({ startPos: prevPos + 1, endPos: sTargets.length - 1, lowLine: prevLine, highLine: Number.POSITIVE_INFINITY });

      for (const win of windows) {
        const groups = new Map<string, LocateTarget[]>();
        for (let pos = win.startPos; pos <= win.endPos; pos++) {
          if (anchorSet.has(pos) || known.has(sTargets[pos]!)) continue;
          const t = sTargets[pos], cn = form(t), g = groups.get(cn) ?? []; g.push(t); groups.set(cn, g);
        }
        for (const grp of groups.values()) {
          const allCands = candidatesPerTargetSession[grp[0].slotIdx].get(sName) ?? [], winCands = allCands.filter((c) => c.lineIndex > win.lowLine && c.lineIndex < win.highLine);
          if (winCands.length === grp.reduce((sum, t) => sum + sends(t), 0) && winCands.length > 0 && !winCands.some((c) => c.kind === 'ambiguous')) { const lines = winCands.map((c) => c.lineIndex); for (const t of grp) found(t, ...lines.splice(0, sends(t))); continue; }
          const missing = winCands.length > 0 ? { ambiguous: true, missingNotice: AMBIGUOUS_STEP_MSG } : { missingNotice: isTruncatedLen && win.lowLine === -1 && allCands.length === 0 ? MISSING_STEP_TRUNCATION_MSG : MISSING_STEP_NOT_FOUND_MSG };
          for (const t of grp) settle(t, { found: false, ...place, ...missing });
        }
      }
      // An answer such as YES is typed at the question of the command before it, and not at a prompt: it stands within the reply to that.
      const inOrder = sTargets.filter((t) => t.label);
      for (const [n, t] of inOrder.entries()) {
        const before = n > 0 ? resolvedExcerpts[inOrder[n - 1]!.slotIdx] : null, answer = t.commandText.trim();
        if (resolvedExcerpts[t.slotIdx]?.found !== false || !before?.found || !before.rows || !/^\S{1,12}$/.test(answer) || !sent.has(t.at!) || t.at !== inOrder[n - 1]!.at! + 1) continue;
        const [from, to] = before.rows, asked = new RegExp(`[?:]\\s*${escapeRegExp(answer)}$`), at = rawLines.slice(from, to).findIndex((line, row, all) => { const text = sanitizeTerminalExcerptLine(line).trim(); return text === answer ? /[?:]\s*$|\b(?:yes|no)\b/i.test(all.slice(0, row).map(sanitizeTerminalExcerptLine).filter((one) => one.trim()).at(-1) ?? '') : asked.test(text); });
        if (at >= 0) found(t, from + at);
      }
      if (!isTruncatedLen) continue;
      // What the plan had sent before a step that is seen in the part that came back was sent. As far as the last command of it that is nowhere there, all stands before that part. What a call types that is no command line is not known here, so that nothing of it is seen says nothing,
      // and neither does it of a step behind the last one that is seen: it may not have been sent.
      const own = sTargets.filter((t) => t.label), seen = (t: LocateTarget): boolean => known.has(t) ? known.get(t)?.length !== 0 : (candidatesPerTargetSession[t.slotIdx]!.get(sName)?.length ?? 0) > 0, there = own.findIndex((t) => resolvedExcerpts[t.slotIdx]!.found);
      const end = there >= 0 ? there : own.findLastIndex(seen), before = own.slice(0, end < 0 ? undefined : end);
      // An echo already assigned after the first retained step says nothing about an earlier occurrence.
      const allocated = new Set(own.slice(there).flatMap(t => {
        const placed = resolvedExcerpts[t.slotIdx];
        return placed?.rows ? (placed.again?.rows ?? [placed.rows]).map(([from]) => from - 1) : [];
      }));
      const lost = before.findLastIndex(t => {
        if (!typed(t) || ANSWER.test(t.commandText.trim())) return false;
        const hits = candidatesPerTargetSession[t.slotIdx]!.get(sName) ?? [];
        if (there >= 0 && hits.length && hits.every(hit => allocated.has(hit.lineIndex))) return true;
        return !seen(t) && (known.has(t) || asSent(t.commandText).length <= ONE_LINE);
      });
      const notSeen = (t: LocateTarget, missingNotice: string): void => settle(t, { found: false, ...place, missingNotice });
      for (const [at, t] of own.slice(0, there < 0 ? undefined : there).entries()) if (at <= lost) notSeen(t, MISSING_STEP_TRUNCATION_MSG); else if (!seen(t)) notSeen(t, MISSING_STEP_NOT_FOUND_MSG);
      for (const t of before) away.add(t);
      // The part begins with the end of a reply, and whose that is is known where the next command of the plan stands at its first prompt, went through the same call and was sent this once: between other calls the executor sends commands of its own, and before a command that it reads again
      // can stand an earlier read of it.
      const rest = own[lost], next = own[lost + 1];
      // Only the last command of a multipart file has a reply of interest, but its first
      // command still delimits the preceding output, even when the file itself succeeded.
      const following = rest && planRows[rest.at! + 1];
      if (rest && following?.sends?.part && following.commandText && following.object === rest.objectName &&
          following.method === rest.methodName && !rest.host && !following.host && rest.undo === false) {
        const at = rawLines.findIndex(showsPrompt);
        if (at >= 0 && hidePaths(following.commandText) === hidePaths(inspectSessionLine(rawLines[at]!).body))
          resolvedExcerpts[rest.slotIdx]!.ending = true;
      }
      const first = next && resolvedExcerpts[next.slotIdx]!;
      if (rest && next && lost + 1 === there && (first!.again?.rows?.[0] ?? first!.rows!)[0] - 1 === rawLines.findIndex((line) => showsPrompt(line) || scrolledTail(line) !== null) && whole(next) && !rest.host && !next.host && callName({ object: rest.objectName, method: rest.methodName }) === callName({ object: next.objectName, method: next.methodName })
        && rest.undo === next.undo && planRows.slice(rest.at! + 1, next.at).every((row) => !row.commandText)) resolvedExcerpts[rest.slotIdx]!.ending = true;
    }
    // Where the log does not say which device a step went to, it can have gone to another session than the one it was looked for in.
    const cut = new Set(sessionNames.filter((name) => sessionCut(params.sessionTexts.get(name)!.text, undefined, name)));
    for (const t of planned) { const names = sessionsFor[t.slotIdx]!, step = resolvedExcerpts[t.slotIdx]; if (!step?.found && (!names.length || names.some((name) => name !== step?.sessionName && cut.has(name)))) away.add(t); }
  }
  // An executor that returns each step in a file of its own (cli-<row>.txt) writes none for a device command that printed nothing. What went wrong with a step, or kept it from being sent, it writes into
  // diag-<row>.txt, and what it measured of a step into <row>.txt: such a step can be without its output although it printed some. So a device command ran and printed nothing where a later step of the plan has
  // its file, and no file at all, kept or not, belongs between the steps around it.
  const rows = planned.map((t) => (resolvedExcerpts[t.slotIdx]?.found ? rowOf(resolvedExcerpts[t.slotIdx]!.sessionName) : undefined)), files = Object.keys(sessionFiles).flatMap((name) => rowOf(name) ?? []);
  for (const [at, t] of planned.entries()) {
    const step = resolvedExcerpts[t.slotIdx], before = rows.slice(0, at).findLast((row) => row !== undefined) ?? 0, after = rows.slice(at + 1).find((row) => row !== undefined);
    if (step?.missingNotice !== MISSING_STEP_NOT_FOUND_MSG || !params.deviceLine?.(t.objectName, t.methodName) || after === undefined || after <= before + 1 || files.some((row) => row > before && row < after)) continue;
    const { sessionName: _name, sessionChars: _chars, ...rest } = step;
    resolvedExcerpts[t.slotIdx] = { ...rest, silent: true, missingNotice: PRINTED_NOTHING_MSG };
  }
  // Of a step that configures a device nothing but its reply says whether the device took it. One with a check is known by that, and one that undoes something comes after all that is checked.
  const configures = (t: LocateTarget): boolean => { const roles = rolesOf(t); return !t.undo && !t.host && !t.checks!.length && roles.length > 0 && (roles.includes('device_cli') ? !t.commandText.split('\n').every((line) => params.facts!.reads(line)) : !roles.some((role) => TYPED.has(role) || /^(?:wait$|cell_|script_)/.test(role))); };
  const unanswered = planned.flatMap((t) => { const step = resolvedExcerpts[t.slotIdx]; return away.has(t) && !step?.found && !step?.silent && configures(t) ? [t.at! + 1] : []; });
  // How often a text stands in an answer is counted here, where the whole of it is at hand: an excerpt is shortened in its middle.
  const counting = plan?.expects.filter(leavesOpen) ?? [], counted = !counting.length ? [] : [...sessionRawLines].flatMap(([name, rawLines]) => countedIn(rawLines, locateTargets.flatMap((t) => {
    const step = t.label ? resolvedExcerpts[t.slotIdx] : undefined;
    return step?.sessionName === name ? [{ step, script: t.host !== undefined, whole: whole(t), checks: counting.filter((check) => (t.stepIndex === undefined ? check.output === t.label!.split(' ')[2] : check.after === t.stepIndex)) }] : [];
  })));
  // A file that came over whole answers FILE_OK, which says nothing of the case, also where a session begins with it. What else its host said of it is given, without the packed text.
  for (const t of locateTargets) {
    const sent = t.file ? resolvedExcerpts[t.slotIdx] : null, said = sent?.ending ? sessionRawLines.get(sent.sessionName!)!.find((line) => line.trim() !== '' && !LEFT_OUT.test(line)) : sent?.found ? sent.excerpt : '';
    if (sent) resolvedExcerpts[t.slotIdx] = /^\s*FILE_OK\b/.test(said ?? '') ? null : { ...sent, commandText: `write ${t.file}` };
  }

  const stepExcerpts = resolvedExcerpts.filter((x): x is StepDeviceExcerpt => x !== null);

  const sessionEntries = [...params.sessionTexts.entries()];
  sessionEntries.sort(([a, ea], [b, eb]) => {
    const aRefused = syntaxRejected.some((s) => s.session === a) || executionRefused.some((e) => e.session === a) ? 1 : 0;
    const bRefused = syntaxRejected.some((s) => s.session === b) || executionRefused.some((e) => e.session === b) ? 1 : 0;
    return bRefused - aRefused || eb.text.length - ea.text.length;
  });
  let inlineTail = '';
  if (sessionEntries.length > 0) {
    const [primaryName, primary] = sessionEntries[0];
    const cleanText = primary.text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(sanitizeTerminalExcerptLine)
      .join('\n');
    // The heading that names the session and what is shown of it has its place: cut with the text, it lost the name.
    const room = INLINE_TAIL_CHARS - 200;
    let slice = cleanText;
    if (cleanText.length > room) {
      const rawSlice = cleanText.slice(-room), nlIdx = rawSlice.indexOf('\n');
      slice = nlIdx >= 0 && nlIdx < rawSlice.length - 1 ? rawSlice.slice(nlIdx + 1) : rawSlice;
    }
    inlineTail = `${cleanText.length > room ? `[${primaryName}: showing decoded tail ${slice.length} / ${cleanText.length} chars] ` : `[${primaryName}: ${cleanText.length} chars (raw ${primary.text.length} chars)] `}\n${slice}`;
  }

  const logLines = logText ? collectCandidateLogLines(logText) : [];
  const logExcerpt = logLines.join('\n').slice(0, 3000);

  const anomalyLines: string[] = [];
  const pushAnomaly = (line: string): void => {
    const clean = line.trim();
    if (!clean || anomalyLines.includes(clean) || anomalyLines.length >= MAX_ANOMALY_LINES) return;
    anomalyLines.push(clean);
  };
  if (passReview) pushAnomaly(`${passReview.where}: ${passReview.line}`);
  for (const sr of syntaxRejected) pushAnomaly(`syntax_rejected[${sr.prompt ?? '?'}]: ${sr.command}${sr.token ? ` (^ ${sr.token})` : ''}`);
  for (const er of executionRefused) pushAnomaly(`execution_refused[${er.prompt}]: ${er.command} => ${er.reply.join(' / ')}`);

  let contractMarkerHitLine: string | null = null;
  if (params.markers?.length) {
    const markerTexts: Record<string, string> = { ...(logText ? { 'log.txt': logText } : {}), ...Object.fromEntries([...params.sessionTexts.entries()].map(([s, e]) => [s, e.text])) };
    const markerHit = failureLine(markerTexts, params.markers, []);
    if (markerHit) { contractMarkerHitLine = markerHit.line; pushAnomaly(`${markerHit.where}: ${markerHit.line}`); }
  }
  const runnerFailLines: string[] = [];
  if (logText) {
    for (const raw of logText.replace(/\r/g, '').split('\n')) {
      const tl = raw.trim();
      if (!tl || !isExecutorFailureLogLine(tl)) continue;
      if (!runnerFailLines.includes(tl)) runnerFailLines.push(tl);
      if (anomalyLines.length < MAX_ANOMALY_LINES) pushAnomaly(tl);
    }
  }
  const verdict = typeof matchedRow.verdict === 'string' ? matchedRow.verdict : 'none';
  const runnerVerdict = typeof matchedRow.runner_verdict === 'string' ? matchedRow.runner_verdict : undefined;
  const endedAt = isRecord(matchedRow.not_executed) ? matchedRow.not_executed.aborted_by : undefined;
  const notExecuted = isRecord(endedAt) && typeof endedAt.item === 'string' ? notExecutedForModel({ item: endedAt.item, step: typeof endedAt.step === 'number' ? endedAt.step : null }) : undefined;
  const withheldNotes: string[] = [];
  if (Array.isArray(params.returnsIndex.withheld)) {
    for (const e of params.returnsIndex.withheld) if (typeof e === 'string' && [...params.caseIds].some((id) => e.includes(id))) withheldNotes.push(e);
  }
  for (const [sName, pathVal] of Object.entries(sessionFiles)) if (pathVal === null) withheldNotes.push(`Session ${sName} unsaved or unreadable (sessions[${sName}]=null)`);

  const errorSignatures: string[] = [];
  const pushSig = (sig: string) => { if (sig && !errorSignatures.includes(sig)) errorSignatures.push(sig); };
  for (const sr of syntaxRejected) pushSig(`syntax:${commandSignatureHead(sr.command)}${sr.token ? `:${sr.token.toLowerCase()}` : ''}`);
  for (const er of executionRefused) pushSig(`exec_refused:${commandSignatureHead(er.command)}:${normalizeErrorToken(er.reply[0] ?? '')}`);
  if (passReview) pushSig(`pass_review:${normalizeErrorToken(passReview.line)}`);
  if (contractMarkerHitLine) pushSig(`contract_marker:${normalizeErrorToken(contractMarkerHitLine)}`);
  for (const rf of runnerFailLines.slice(0, MAX_ANOMALY_LINES)) pushSig(`runner_fail:${normalizeErrorToken(rf)}`);
  if (!errorSignatures.length && verdict !== 'pass' && !notExecuted) pushSig(`device_verdict:${verdict}`);
  const measured = [...params.sessionTexts.values()].flatMap((session) => measuredCriteria(session.text));

  return {
    round: params.round, verificationRun: typeof matchedJob.verification_run === 'string' ? matchedJob.verification_run : String(params.returnsIndex.run ?? ''),
    job: typeof matchedJob.job === 'string' ? matchedJob.job : '', verdict, ...(runnerVerdict ? { runnerVerdict } : {}), passReview,
    syntaxRejected, executionRefused, stepExcerpts, anomalyLines, inlineTail, logExcerpt,
    logFile: params.logPath ?? (typeof matchedRow.log === 'string' ? matchedRow.log : null),
    sessionFiles, sessionLengths, withheldNotes, errorSignatures, ...(notExecuted ? { notExecuted } : {}), ...(measured.length ? { criteria: measured } : {}), ...(counted.length ? { counted } : {}), ...(unanswered.length ? { unanswered } : {}),
  };
}

/** The runner's record of what it measured on the result of one call for the criteria bound to it, or nothing where a text is no such record. */
function measuredCriteria(text: string): string[] {
  if (!text.trimStart().startsWith('{')) return [];
  let record: unknown;
  try { record = JSON.parse(text); } catch { return []; }
  if (!isRecord(record) || !Array.isArray(record.observations)) return [];
  const { object, method } = record;
  return record.observations.filter(isRecord).map((row) => `${String(row.id)} on ${String(object)}.${String(method)}: ${isRecord(row.facts) && Object.keys(row.facts).length ? Object.entries(row.facts).map(([name, value]) => `${name}=${String(value)}`).join(', ') : 'no facts'}${row.complete === false ? ' (the record is not complete)' : ''}`);
}

const matchesItemIdentifier = (candidate: unknown, caseIds: ReadonlySet<string>): boolean | null =>
  typeof candidate !== 'string' || !candidate.trim() ? null : caseIds.size === 0 ? true : caseIds.has(candidate.trim());
const truncateAnswerField = (value: string, maxChars: number): string => {
  const clean = value.replace(/\r/g, '').trim();
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}... (truncated ${clean.length - maxChars} chars)`;
};

function cleanPunctuationRuns(text: string): string {
  let out = text.replace(/\r/g, '');
  for (let i = 0; i < 3; i++) {
    out = out
      .replace(/[（(]\s*[，,；;：:、\s]*[）)]/g, '')
      .replace(/([（(])\s*[；;，,、]+/g, '$1')
      .replace(/[；;，,、]+\s*([）)])/g, '$1')
      .replace(/([；;，,])(?:\s*[；;，,])+/g, '$1')
      .replace(/\s+/g, ' ')
      .replace(/^[；;，,、：\s]+|[；;，,、\s]+$/g, '')
      .trim();
  }
  return out;
}

export function sanitizeHubAnswerField(raw: string, stripMissingFactText?: string): string {
  if (!raw) return '';
  let out = cleanPunctuationRuns(raw
    .replace(/\r/g, '')
    .replace(/(?:请求(?:摘要|记录|编号)?|审计(?:记录|摘要)?|凭据|trace)[：:\s]*rec:[0-9a-f]{16,64}(?:\/[^\s，。；,;）)]*)?/gi, '')
    .replace(/(?:受众|用户|使用者|操作者|发起人)[：:\s]*\busr_[0-9a-z_-]+\b/gi, '')
    .replace(/\brec:[0-9a-f]{16,64}(?:\/[^\s，。；,;）)]*)?/gi, '')
    .replace(/\busr_[0-9a-z_-]+\b/gi, '')
    .replace(/\b(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}\.\d{1,6}Z\b/g, '$1 $2 UTC'));
  const clean = stripMissingFactText ? cleanPunctuationRuns(stripMissingFactText).replace(/[。；;，,]+$/, '').trim() : '';
  if (clean) {
    out = cleanPunctuationRuns(out.replace(new RegExp(`(?:^|[；;\\n])\\s*缺失事实[：:]\\s*${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[。；;]?`, 'g'), ''));
    const filtered = out.split(/(?<=[；;。\n])|[；;\n]+/).map(cleanPunctuationRuns).filter(Boolean).filter((clause) => {
      const m = /^缺失事实[：:]\s*(.+)$/.exec(clause);
      if (m) {
        const body = cleanPunctuationRuns(m[1]).replace(/[。；;，,]+$/, '').trim(), k = Math.min(clean.length, body.length, 16);
        if (body === clean || (k >= 8 && (clean.startsWith(body.slice(0, k)) || body.startsWith(clean.slice(0, k))))) return false;
      }
      return clause.replace(/[。；;，,]+$/, '').trim() !== clean;
    });
    out = cleanPunctuationRuns(filtered.join('；'));
    if (out.replace(/[。；;，,]+$/, '').trim() === clean) return '';
  }
  return out;
}

function parseAcceptanceField(raw: unknown): Acceptance | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (isAcceptance(normalized)) return normalized;
  if (normalized === 'rejected') return 'not_accepted';
  return null;
}

function resolveAnswerAcceptance(parsed: Record<string, unknown>): Acceptance | null {
  const top = parseAcceptanceField(parsed.acceptance);
  if (top !== null) return top;
  const nested = isRecord(parsed.result) ? parseAcceptanceField(parsed.result.acceptance) : null;
  if (nested !== null) return nested;
  const callRes = typeof parsed.call_result === 'string' ? parsed.call_result.trim().toLowerCase() : '';
  if (callRes === 'error' || callRes === 'rejected') return 'not_accepted';
  return null;
}

function extractCompactGateErrorsFromObject(
  parsed: Record<string, unknown>,
  caseIds: ReadonlySet<string>,
  round: number,
  pushItem: (item: GateRefusalItem) => void,
  allowRootFallback = false,
): void {
  let emittedCount = 0;
  const emit = (item: GateRefusalItem): void => {
    emittedCount += 1;
    pushItem(item);
  };
  const originalCases = Array.isArray(parsed.original_cases)
    ? parsed.original_cases.filter((c): c is Record<string, unknown> => isRecord(c))
    : [];
  const otherCaseTokens: string[] = [];
  const indexToIds = new Map<number, string[]>();

  for (let i = 0; i < originalCases.length; i++) {
    const oc = originalCases[i];
    const rowIds = [oc.id, oc.item, oc.autoid, oc.item_id, oc.case_id]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((s) => s.trim());
    indexToIds.set(i, rowIds);
    for (const id of rowIds) {
      if (caseIds.size > 0 && !caseIds.has(id)) otherCaseTokens.push(id);
    }
  }

  const belongsToCaseByPointer = (ptr: string): boolean | null => {
    const m = /^\/items\/(\d+)(?:\/|$)/.exec(ptr);
    if (!m) return null;
    const rowIds = indexToIds.get(Number(m[1]));
    if (!rowIds || rowIds.length === 0) return null;
    if (caseIds.size === 0) return true;
    return rowIds.some((id) => caseIds.has(id));
  };

  const acceptErrorRecord = (err: Record<string, unknown>, inheritedCode?: string): void => {
    const explicitItem =
      typeof err.item === 'string'
        ? err.item
        : typeof err.autoid === 'string'
          ? err.autoid
          : typeof err.item_id === 'string'
            ? err.item_id
            : typeof err.id === 'string'
              ? err.id
              : '';
    const itemMatch = matchesItemIdentifier(explicitItem, caseIds);
    if (itemMatch === false) return;

    const ptr =
      typeof err.pointer === 'string'
        ? err.pointer
        : typeof err.path === 'string'
          ? err.path
          : '';
    if (itemMatch === null) {
      const ptrMatch = belongsToCaseByPointer(ptr);
      if (ptrMatch === false) return;
      if (ptrMatch === null && caseIds.size > 0) {
        const msgRaw = typeof err.message === 'string' ? err.message : '';
        const mentionsOurs = [...caseIds].some((id) => msgRaw.includes(id) || ptr.includes(id));
        if (!mentionsOurs) {
          if (otherCaseTokens.some((tok) => msgRaw.includes(tok))) return;
          if (/(?:item_|99\d{14,}|doc-\d+:c-\d+)/.test(msgRaw)) return;
        }
      }
    }

    const code = typeof err.code === 'string' && err.code.trim()
      ? err.code.trim()
      : (inheritedCode ?? 'GATE_REFUSAL');
    const rawMsg = typeof err.message === 'string' && err.message.trim()
      ? err.message.trim()
      : typeof err.reason === 'string' && err.reason.trim()
        ? err.reason.trim()
        : typeof err.detail === 'string' && err.detail.trim()
          ? err.detail.trim()
          : '';
    const rawFix = typeof err.fix === 'string' ? err.fix : '';
    if (!rawMsg && !ptr && !rawFix && !err.code) return;

    const cleanMsg = sanitizeHubAnswerField(rawMsg);
    const cleanFix = sanitizeHubAnswerField(rawFix, cleanMsg || rawMsg);

    emit({
      round,
      source: 'hub_gate',
      code,
      path: truncateAnswerField(ptr, 200),
      message: truncateAnswerField(cleanMsg || rawMsg || code, 400),
      fix: truncateAnswerField(cleanFix, 300),
    });
  };

  const errorLists: unknown[][] = [];
  if (Array.isArray(parsed.errors)) errorLists.push(parsed.errors);
  if (Array.isArray(parsed.missing_input)) errorLists.push(parsed.missing_input);
  if (isRecord(parsed.result) && Array.isArray(parsed.result.errors)) errorLists.push(parsed.result.errors);
  if (isRecord(parsed.result) && Array.isArray(parsed.result.missing_input)) errorLists.push(parsed.result.missing_input);
  if (isRecord(parsed.acceptance) && Array.isArray(parsed.acceptance.errors)) errorLists.push(parsed.acceptance.errors);
  for (const list of errorLists) {
    for (const err of list) {
      if (isRecord(err)) acceptErrorRecord(err);
    }
  }

  const partitions = isRecord(parsed.result) ? parsed.result.partitions : undefined;
  const inspectPartitionEntry = (entry: unknown, partitionKey?: string): void => {
    if (!isRecord(entry)) return;
    if (partitionKey && /^(?:accept|accepted|pass|passed|ok|success)$/i.test(partitionKey)) return;
    const status = typeof entry.status === 'string'
      ? entry.status
      : typeof entry.outcome === 'string'
        ? entry.outcome
        : typeof entry.verdict === 'string'
          ? entry.verdict
          : '';
    if (status && /^(?:accept|accepted|pass|passed|ok|success)$/i.test(status)) return;

    const code = typeof entry.code === 'string' ? entry.code : partitionKey;
    if (Array.isArray(entry.errors)) {
      for (const err of entry.errors) {
        if (isRecord(err)) acceptErrorRecord(err, code);
      }
    }
    const itemList = Array.isArray(entry.items)
      ? entry.items
      : Array.isArray(entry.cases)
        ? entry.cases
        : undefined;
    if (itemList) {
      for (const item of itemList) {
        if (isRecord(item)) {
          acceptErrorRecord(item, code);
        } else if (typeof item === 'string' && (caseIds.size === 0 || caseIds.has(item))) {
          acceptErrorRecord({
            item,
            code: code ?? 'GATE_REFUSAL',
            message: typeof entry.message === 'string' ? entry.message : `${partitionKey ?? 'partition'} not accepted`,
            fix: typeof entry.fix === 'string' ? entry.fix : '',
          });
        }
      }
      return;
    }
    if (
      typeof entry.item === 'string'
      || typeof entry.autoid === 'string'
      || typeof entry.item_id === 'string'
      || typeof entry.id === 'string'
    ) {
      acceptErrorRecord(entry, code);
    }
  };

  if (Array.isArray(partitions)) {
    for (const part of partitions) inspectPartitionEntry(part);
  } else if (isRecord(partitions)) {
    for (const [key, val] of Object.entries(partitions)) {
      if (Array.isArray(val)) {
        for (const entry of val) inspectPartitionEntry(entry, key);
      } else {
        inspectPartitionEntry(val, key);
      }
    }
  }

  if (
    emittedCount === 0
    && allowRootFallback
    && (
      typeof parsed.code === 'string'
      || typeof parsed.message === 'string'
      || typeof parsed.reason === 'string'
      || typeof parsed.pointer === 'string'
      || typeof parsed.path === 'string'
    )
  ) {
    acceptErrorRecord(parsed);
  }
}

export function parseHubAnswerNotices(answerText: string, caseIds: ReadonlySet<string>, round: number): HubAnswerNotices {
  const trimmed = answerText.trim();
  if (!trimmed) return { acceptanceParsed: false, acceptance: null, refusals: [], acceptedNotices: [] };
  const refusals: GateRefusalItem[] = [], acceptedNotices: GateRefusalItem[] = [];
  const pushDedup = (target: GateRefusalItem[]) => (item: GateRefusalItem): void => {
    if (!target.some((x) => x.code === item.code && x.path === item.path && x.message === item.message)) target.push(item);
  };
  let overallAcceptance: Acceptance | null = null, parsedStructuredJson = false;
  const recordObject = (parsed: Record<string, unknown>): void => {
    const acc = resolveAnswerAcceptance(parsed);
    if (acc === 'not_accepted') overallAcceptance = 'not_accepted';
    else if (acc === 'accepted' && overallAcceptance !== 'not_accepted') overallAcceptance = 'accepted';
    extractCompactGateErrorsFromObject(parsed, caseIds, round, pushDedup(acc === 'accepted' ? acceptedNotices : refusals), acc !== 'accepted');
  };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isRecord(parsed)) { recordObject(parsed); return { acceptanceParsed: overallAcceptance !== null, acceptance: overallAcceptance, refusals, acceptedNotices }; }
  } catch { }
  const lines = trimmed.replace(/\r/g, '').split('\n');
  let markerLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const lineTrim = lines[i].trim();
    if (/^(?:供模型引用|Machine-readable answer)(?:$|[：:])/.test(lineTrim)) { markerLineIdx = i; continue; }
    if (lineTrim.startsWith('{') && lineTrim.endsWith('}')) {
      try { const p: unknown = JSON.parse(lineTrim); if (isRecord(p)) { parsedStructuredJson = true; recordObject(p); } } catch { }
    }
  }
  if (parsedStructuredJson) return { acceptanceParsed: overallAcceptance !== null, acceptance: overallAcceptance, refusals, acceptedNotices };
  const ids = [...caseIds], scanLimit = markerLineIdx >= 0 ? markerLineIdx : lines.length, pushRefusal = pushDedup(refusals);
  for (let i = 0; i < scanLimit; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('{') || line.startsWith('[') || (ids.length > 0 && !ids.some((id) => line.includes(id)))) continue;
    const codeMatch = /\b([A-Z][A-Z0-9_]{2,}|case-compile\.[a-z0-9_]+)\b/.exec(line), pointerMatch = /(\/[A-Za-z0-9_./[\]-]+)/.exec(line);
    const nextLine = i + 1 < scanLimit && /^(?:修复|建议|fix[:：])/i.test(lines[i + 1].trim()) ? lines[i + 1].trim() : '';
    const cleanMsg = sanitizeHubAnswerField(line);
    pushRefusal({
      round, source: 'hub_gate', code: codeMatch ? codeMatch[1] : 'GATE_REFUSAL',
      path: pointerMatch ? truncateAnswerField(pointerMatch[1], 200) : '', message: truncateAnswerField(cleanMsg || line, 400),
      fix: truncateAnswerField(sanitizeHubAnswerField(nextLine, cleanMsg || line), 300),
    });
  }
  return { acceptanceParsed: false, acceptance: null, refusals, acceptedNotices };
}

export const parseGateRefusalsFromAnswer = (answerText: string, caseIds: ReadonlySet<string>, round: number): GateRefusalItem[] =>
  parseHubAnswerNotices(answerText, caseIds, round).refusals;

function parsePositiveRoundValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

export function parsePriorAttribution(
  raw: unknown,
  caseIds: ReadonlySet<string>,
  _cliRoundHint: number | null,
  sourceFile: string,
): PriorAttributionItem | null {
  if (!isRecord(raw)) return null;

  if (isRecord(raw.cases)) {
    const topRound = parsePositiveRoundValue(raw.round);
    for (const id of caseIds) {
      const entry = raw.cases[id];
      if (!isRecord(entry)) continue;
      const entryRound = parsePositiveRoundValue(entry.round) ?? topRound;
      const evidenceQuotes = typeof entry.evidence === 'string' && entry.evidence.trim() ? [entry.evidence.trim()] : [];
      return {
        round: entryRound,
        roundRecorded: entryRound !== null,
        sourceFile,
        confidence: 'hypothesis',
        judged: typeof entry.judged === 'string' ? entry.judged.trim() : '',
        remedy: typeof entry.remedy === 'string' && entry.remedy.trim() !== NO_PROPOSAL ? entry.remedy.trim() : '',
        ...(typeof entry.cause === 'string' && entry.cause.trim() ? { cause: entry.cause.trim() } : {}),
        ...(isAttribution(entry.attribution) ? { label: entry.attribution } : {}),
        evidenceQuotes,
        ...(isRecord(entry.defect_candidate)
          ? {
              defectCandidate: {
                repro: String(entry.defect_candidate.repro ?? ''),
                expected: String(entry.defect_candidate.expected ?? ''),
                actual: String(entry.defect_candidate.actual ?? ''),
              },
            }
          : {}),
        ...(isRecord(entry.author_conflict)
          ? {
              authorConflict: {
                author: String(entry.author_conflict.author ?? ''),
                manual: String(entry.author_conflict.manual ?? ''),
                reference: String(entry.author_conflict.reference ?? ''),
              },
            }
          : {}),
      };
    }
    return null;
  }

  const record = raw;
  const itemKey = [record.item, record.item_id, record.autoid, record.case_id]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (itemKey.length > 0 && caseIds.size > 0 && !itemKey.some((k) => caseIds.has(k.trim()))) {
    return null;
  }
  const judged =
    typeof record.judged === 'string'
      ? record.judged
      : typeof record.conclusion === 'string'
        ? record.conclusion
        : typeof record.summary === 'string'
          ? record.summary
          : '';
  const remedy =
    typeof record.remedy === 'string'
      ? record.remedy
      : typeof record.fix_direction === 'string'
        ? record.fix_direction
        : typeof record.next_step === 'string'
          ? record.next_step
          : '';
  if (!judged && !remedy) return null;

  const evidenceQuotes = Array.isArray(record.evidence_quotes)
    ? record.evidence_quotes.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : typeof record.evidence === 'string' && record.evidence.trim()
      ? [record.evidence.trim()]
      : [];
  const recordRound = parsePositiveRoundValue(record.round);

  return {
    round: recordRound,
    roundRecorded: recordRound !== null,
    sourceFile,
    confidence: 'hypothesis',
    judged: judged.trim(),
    remedy: remedy.trim(),
    ...(typeof record.layer === 'string' ? { layer: record.layer } : {}),
    ...(typeof record.disposition === 'string' ? { disposition: record.disposition } : {}),
    ...(typeof record.fix_direction === 'string' ? { fixDirection: record.fix_direction } : {}),
    evidenceQuotes,
  };
}

const errorSignatureCategory = (sig: string): string => { const colon = sig.indexOf(':'); return colon > 0 ? sig.slice(0, colon) : sig; };

function signaturesMatchAsSameError(prevSigs: readonly string[], currSigs: readonly string[]): string | null {
  const specific = (sigs: readonly string[]) => sigs.filter((s) => !s.startsWith('device_verdict:'));
  const prevSpecific = specific(prevSigs), currSpecific = specific(currSigs);
  for (const sig of currSpecific) if (prevSpecific.includes(sig)) return sig;
  const coarse = (s: string) => { const p = s.split(':'); return p[0] === 'syntax' || p[0] === 'exec_refused' || p[0] === 'gate' ? `${p[0]}:${p[1] ?? ''}` : s; };
  for (const sig of currSpecific) { const c = coarse(sig); if (prevSpecific.some((p) => coarse(p) === c)) return c; }
  return null;
}

export function consecutiveRepeatedGateCodes(rounds: readonly PriorRoundRecord[]): string[] {
  const ordered = [...rounds].sort((a, b) => a.round - b.round);
  if (ordered.length < 2) return [];
  const repeated: string[] = [];
  for (const code of [...new Set(ordered[ordered.length - 1].gateRefusals.map((g) => g.code).filter(Boolean))]) {
    let streak = 1;
    for (let i = ordered.length - 2; i >= 0 && ordered[i].gateRefusals.some((g) => g.code === code); i--) streak++;
    if (streak >= 2) repeated.push(code);
  }
  return repeated;
}

export function analyzeRoundHistory(params: { currentRound: number; attemptLimit?: number; rounds: readonly PriorRoundRecord[]; unrecordedAttribution?: PriorAttributionItem | null }): StreakAnalysis {
  const attemptLimit = params.attemptLimit ?? MAX_ROUNDS, remainingAttempts = Math.max(0, attemptLimit - params.currentRound), finalAttempt = params.currentRound >= attemptLimit;
  const ordered = [...params.rounds].sort((a, b) => a.round - b.round), roundChanges: PlanDiffSummary[] = [];
  for (let i = 1; i < ordered.length; i++) if (ordered[i - 1].plan && ordered[i].plan) roundChanges.push(diffPlanSnapshots(ordered[i - 1].plan!, ordered[i].plan!, ordered[i - 1].round, ordered[i].round));
  let consecutiveSameError = ordered.length > 0 && ordered.at(-1)!.errorSignatures.length > 0 ? 1 : 0;
  let repeatedSignature: string | undefined = ordered.at(-1)?.errorSignatures[0], repeatedCategory: string | undefined = repeatedSignature ? errorSignatureCategory(repeatedSignature) : undefined;
  if (ordered.length >= 2) {
    const latest = ordered[ordered.length - 1];
    for (let i = ordered.length - 2; i >= 0; i--) {
      const matched = signaturesMatchAsSameError(ordered[i].errorSignatures, latest.errorSignatures);
      if (!matched) break;
      consecutiveSameError++; repeatedSignature = matched; repeatedCategory = errorSignatureCategory(matched);
    }
  }
  const repeatedGateCodes = consecutiveRepeatedGateCodes(ordered);
  const latestAttr = [...ordered].reverse().find((r) => r.attribution)?.attribution ?? params.unrecordedAttribution ?? null;
  const varyFormRequired = repeatedGateCodes.length > 0 || (consecutiveSameError >= 2 && Boolean(repeatedSignature?.startsWith('gate:'))) || (typeof latestAttr?.disposition === 'string' && latestAttr.disposition.trim().toLowerCase() === 'frozen');
  return { currentRound: params.currentRound, attemptLimit, remainingAttempts, finalAttempt, consecutiveSameError, ...(repeatedCategory ? { repeatedCategory } : {}), ...(repeatedSignature ? { repeatedSignature } : {}), varyFormRequired, roundChanges };
}

const clipTextTail = (text: string, maxChars: number): string => (text.length <= maxChars ? text : `... (${text.length - maxChars} leading chars omitted)\n${text.slice(text.length - maxChars)}`);

/**
 * A piece of device output without the passages of three lines and more that stand above it in the same order: each is told by the number of its lines and the first of them.
 * added: whether it has anything else than those, bare prompts and the heading of a tail.
 */
function addedTo(above: readonly string[], text: string): { text: string; added: boolean } {
  const places = new Map<string, number[]>(), there = above.map(lineSaid), lines = text.split('\n'), here = lines.map(lineSaid), out: string[] = [];
  let added = false;
  there.forEach((line, at) => places.set(line, [...(places.get(line) ?? []), at]));
  for (let at = 0; at < lines.length;) {
    const alike = Math.max(0, ...(places.get(here[at]!) ?? []).map((from) => { let n = 0; while (at + n < here.length && here[at + n] === there[from + n]) n++; return n; }));
    if (alike > 2) { out.push(`(${alike} lines that stand above, from "${clipMiddle(here.slice(at, at + alike).find((line) => line.trim()) ?? '', 80)}")`); at += alike; continue; }
    if (here[at]!.trim() && !promptAlone(here[at]!) && !(at === 0 && lines[at]!.endsWith('] '))) added = true;
    out.push(lines[at++]!);
  }
  return { text: out.join('\n'), added };
}

function renderAttributionLines(attr: PriorAttributionItem, heading: string, above: readonly string[]): string[] {
  const lines: string[] = ['', heading, `- Note: ${UNCONFIRMED_HYPOTHESIS_NOTE}`, `- Source file: ${attr.sourceFile}`];
  if (attr.layer || attr.disposition) lines.push(`- Layer / disposition: ${[attr.layer, attr.disposition].filter(Boolean).join(' / ')}`);
  if (attr.judged) lines.push(...wrapProseLine('- Attribution conclusion (unconfirmed): ', attr.judged));
  if (attr.cause) lines.push(...wrapProseLine('- Cause it names (unconfirmed): ', attr.cause));
  if (attr.label) lines.push(`- Where it puts the cause: ${attr.label}`);
  if (attr.remedy) lines.push(...wrapProseLine('- Suggested next step: ', attr.remedy));
  for (const q of attr.evidenceQuotes) lines.push(`- Evidence quote: ${addedTo(above, q).text}`);
  if (attr.defectCandidate) lines.push(`- Prior defect_candidate (unverified): expected=${attr.defectCandidate.expected}; actual=${attr.defectCandidate.actual}`);
  if (attr.authorConflict) lines.push(`- Prior author_conflict (unverified): author=${attr.authorConflict.author}; ${quotesSpecification(attr.authorConflict.reference) ? 'specification' : 'manual'}=${attr.authorConflict.manual}`);
  return lines;
}

export function renderPriorRoundsMarkdown(params: {
  caseRef: string; currentRound: number; rounds: readonly PriorRoundRecord[]; streak: StreakAnalysis; unrecordedAttribution?: PriorAttributionItem | null; maxChars?: number;
}): string {
  const ordered = [...params.rounds].sort((a, b) => a.round - b.round), latest = ordered.at(-1), budget = params.maxChars ?? MAX_PRIOR_HISTORY_CHARS;
  /** changesFrom: the first round whose plan is told by its differences; roundsFrom: the first one that is told of at all. textChars: how much is given of each text of the plan. */
  interface RenderState { changesFrom: number; roundsFrom: number; inlineTailMode: 'full' | 'trim' | 'omit'; logMode: 'full' | 'trim' | 'omit'; textChars: number; planMode: 'full' | 'compact' | 'omit'; excerptMaxChars: number | 'omit'; gateLimit: number }
  /** What became of the plan into each round, and for the first one the beginning of the plan itself, unless that plan stands whole below. */
  const first = ordered.find((r) => r.plan), changes = ordered.map((r): string[] => {
    const diff = params.streak.roundChanges.find((d) => d.toRound === r.round);
    if (diff) return diff.lines.map((line) => `  ${line}`);
    if (!r.plan || r !== first || r === latest) return [];
    const calls = planCalls(r.plan), entries = calls.slice(0, 12).map(({ number, call }) => `  · initial step ${number} ${clipMiddle(call, ENTRY_CHARS)}`);
    return [...entries, ...(calls.length > 12 ? [`  · ... (${calls.length} steps total, first 12 shown)`] : []), ...r.plan.expects.slice(0, 8).map((exp) => `  · initial expect ${exp.summary}`)];
  });
  const assemble = (state: RenderState): string => {
    const omissions: string[] = [], headerLines: string[] = [
      '## Prior rounds and recurring error history (this test case only, generated)',
      `- Current round: ${params.currentRound}. ${params.streak.finalAttempt ? 'It is the last one' : `Up to ${params.streak.remainingAttempts} more can follow it`} (test-execution round limit ${params.streak.attemptLimit}).`,
    ];
    if (params.streak.consecutiveSameError >= 2) headerLines.push(`- Warning — recurring error: this test case hit the same error category ${params.streak.consecutiveSameError} rounds in a row (${params.streak.repeatedSignature ?? params.streak.repeatedCategory ?? 'unknown'}). Below are the plan changes and the errors of each round; judge independently.`);
    if (params.streak.varyFormRequired) headerLines.push('- Change approach: the same mechanical gate code recurred for two rounds or prior attribution is frozen—check manual command forms and prerequisites instead of minor tweaks.');

    const historyLines: string[] = [];
    if (ordered.length > 0) {
      historyLines.push('', '### Round-by-round changes and failure summary (this test case, chronological)', ...(ordered.some((r) => r.deviceEvidence?.logFile) ? ['The sessions of the devices and the test hosts in a round stand beside its log.'] : []));
      const startIdx = Math.min(state.roundsFrom, ordered.length - 1), untold = ordered.map((r, idx) => ({ round: r.round, idx, chars: changes[idx].join('\n').length })).filter(({ idx, chars }) => idx >= startIdx && idx < state.changesFrom && chars > 0);
      if (startIdx > 0) omissions.push(`earlier round summaries: ${ordered.slice(0, startIdx).map((r) => `round ${r.round}`).join(', ')} (${startIdx} round(s))`);
      if (untold.length > 0) omissions.push(`plan changes of round(s) ${untold.map(({ round }) => round).join(', ')} (${untold.reduce((sum, { chars }) => sum + chars, 0)} chars); the plan file of a round is named in its line`);
      for (let idx = startIdx; idx < ordered.length; idx++) {
        const r = ordered[idx], errLabel = r.errorSignatures.length ? r.errorSignatures.join('; ') : 'no error signature recorded';
        historyLines.push(`- Round ${r.round} (${[r.planSource ? `plan ${r.planSource}` : 'no plan attached', ...(r.deviceEvidence?.logFile ? [`log ${r.deviceEvidence.logFile}`] : [])].join(', ')}): errors ${errLabel}`);
        if (idx >= state.changesFrom && changes[idx].length > 0) historyLines.push(...changes[idx]);
        else if (r.plan) historyLines.push(`  · plan summary: handling=${r.plan.handling}, ${r.plan.isBlocks ? r.plan.blocks.length + ' block(s)' : r.plan.steps.length + ' step(s)'}, ${r.plan.expects.length} expect(s)`);
        const acceptedNotices = r.acceptedNotices ?? [];
        if (r === latest) {
          if (r.gateRefusals.length > 0) historyLines.push(`  · Hub did not accept (${r.gateRefusals.length}: ${[...new Set(r.gateRefusals.map((g) => g.code))].join(', ')}; see below)`);
          if (acceptedNotices.length > 0) historyLines.push(`  · Hub accepted with pending items (${acceptedNotices.length}: ${[...new Set(acceptedNotices.map((g) => g.code))].join(', ')}; see below)`);
        } else {
          const pushHist = (list: readonly GateRefusalItem[], title: string, fixWord: string, omitWord: string) => {
            if (!list.length) return;
            const limit = Math.min(state.gateLimit, list.length);
            for (const g of list.slice(0, limit)) historyLines.push(`  · ${title} [${g.code}${g.path ? ` @ ${g.path}` : ''}]: ${g.message}${g.fix ? ` (${fixWord}: ${g.fix})` : ''}`);
            if (list.length > limit) omissions.push(`round ${r.round} ${omitWord}: kept first ${limit}, omitted ${list.length - limit}`);
          };
          pushHist(r.gateRefusals, 'Hub did not accept', 'fix', 'refusals');
          pushHist(acceptedNotices, 'Hub accepted with pending items', 'pending', 'accepted notices');
          // What was thought of an older round: a writer that sees only the last analysis tries again what an earlier one had ruled out.
          if (r.attribution) historyLines.push(`  · failure analysis then${r.attribution.label ? ` (${r.attribution.label})` : ''} (a model's judgment, unconfirmed): ${clipMiddle([r.attribution.cause || r.attribution.judged, r.attribution.remedy].filter(Boolean).join(' / '), 700)}`);
        }
      }
    }

    const planLines: string[] = [];
    if (latest?.plan) {
      const plan = latest.plan, given = planShown(plan, state.textChars), calls = planCalls(plan), expects = plan.expects.map((e) => e.summary), indent = (line: string): string => `  ${line}`;
      const fullPlanLines = [
        '', `### Previous round (round ${latest.round}) full plan summary`,
        `- handling: ${plan.handling}${plan.text ? `; note: ${plan.text}` : ''}; replacements=${plan.replacementsCount}`,
        plan.isBlocks ? '- Blocks (blocks):' : '- Steps (steps):', ...(given.calls.length ? given.calls.map(indent) : ['  (no steps)']),
        '- Assertions / expectations (expects):', ...(expects.length ? expects.map(indent) : ['  (no expects)']),
      ];
      if (state.planMode === 'omit') omissions.push(`previous round full plan summary (${fullPlanLines.join('\n').length} chars)`);
      else if (state.planMode === 'compact') {
        const keptCalls = calls.slice(0, 8), keptExpects = expects.slice(0, 5);
        planLines.push('', `### Previous round (round ${latest.round}) plan summary (compact)`, `- handling: ${plan.handling}; ${calls.length} item(s), ${expects.length} expect(s)`,
          ...keptCalls.map(({ number, call }) => indent(`${number} ${clipMiddle(call, ENTRY_CHARS)}`)), ...(calls.length > keptCalls.length ? [`  ... (${calls.length - keptCalls.length} more omitted)`] : []),
          ...keptExpects.map(indent), ...(expects.length > keptExpects.length ? [`  ... (${expects.length - keptExpects.length} more expects omitted)`] : []));
        const origChars = fullPlanLines.join('\n').length, keptChars = planLines.join('\n').length;
        if (origChars > keptChars) omissions.push(`previous round steps/expects (${origChars} -> ${keptChars} chars, omitted ${origChars - keptChars})`);
      } else {
        planLines.push(...fullPlanLines);
        if (given.leftOut.length > 0) omissions.push(`texts of the previous round's plan (${given.leftOut.join('; ')})`);
      }
    }

    const deviceLines: string[] = [];
    if (latest?.deviceEvidence) {
      const dev = latest.deviceEvidence;
      deviceLines.push('', `### Previous round (round ${latest.round}) test-execution returns and verbatim step outputs`,
        `- index.json result: verdict=${dev.verdict}${dev.runnerVerdict ? `, runner_verdict=${dev.runnerVerdict}` : ''}`,
        ...(dev.notExecuted ? [`- Not executed on device (does not count as a test-execution round): ${dev.notExecuted.reason}${dev.notExecuted.next_action ? `. Next: ${dev.notExecuted.next_action}` : ''}`] : []),
        `- Evidence boundary: ${MISSING_EVIDENCE_CAVEAT}`, ...(dev.passReview ? [`- pass_review downgrade basis: ${dev.passReview.where} -> ${dev.passReview.line}`] : []));
      if (Object.keys(dev.sessionLengths).length > 0) deviceLines.push(`- Saved session lengths: ${Object.entries(dev.sessionLengths).map(([n, c]) => `${n}: ${c} chars`).join(', ')}`);
      if (dev.syntaxRejected.length > 0) deviceLines.push('- Syntax rejections (syntax_rejected):', ...dev.syntaxRejected.map((sr) => `  · [${sr.session ?? 'unknown session'}] ${sr.prompt ?? '(unknown prompt)'} ${sr.command}${sr.token ? ` (caret at: ${sr.token})` : ''}${runnerNote(sr)}`));
      if (dev.executionRefused.length > 0) deviceLines.push('- Execution refusals (execution_refused):', ...dev.executionRefused.map((er) => `  · [${er.session ?? 'unknown session'}] ${er.prompt} ${er.command}${er.echo_cut ? ' [long command echo cut by terminal redraw]' : ''}${runnerNote(er)} => ${er.reply.join(' | ')}`));
      if (dev.criteria?.length) deviceLines.push('- Criteria the runner measured, with the facts of its record:', ...dev.criteria.map((row) => `  · ${row}`));
      if (dev.anomalyLines.length > 0) deviceLines.push('- Key anomaly lines (up to 5):', ...dev.anomalyLines.map((l) => `  · ${l}`));
      if (dev.stepExcerpts.length > 0) {
        const stepLines: string[] = [];
        let excerptOmittedChars = 0, excerptTrimmedCount = 0;
        if (state.excerptMaxChars === 'omit') omissions.push(`key step verbatim excerpts (${dev.stepExcerpts.length} step(s), omitted ${dev.stepExcerpts.reduce((sum, step) => sum + (step.excerpt?.length ?? 0), 0)} chars)`);
        else for (const step of dev.stepExcerpts) {
          const hdr = [step.label ?? (step.stepIndex !== undefined ? `Step ${step.stepIndex}` : step.source), step.began === undefined ? '' : `at ${step.began} s`, step.call].filter(Boolean).join(' '), named = `  · ${hdr} \`${clipMiddle(step.commandText, 240)}\``;
          if (step.found) {
            if (step.silent) { stepLines.push(`${named} (from ${step.sessionName}): no output`); continue; }
            const excerpt = step.excerpt ?? '', shown = clipText(excerpt, state.excerptMaxChars);
            if (shown !== excerpt) { excerptOmittedChars += excerpt.length - shown.length; excerptTrimmedCount++; }
            stepLines.push(`${named} (from ${step.sessionName}):`, '```text', shown, '```');
          } else stepLines.push(`${named}: ${step.missingNotice ?? MISSING_STEP_NOT_FOUND_MSG}`);
        }
        if (stepLines.length > 0) deviceLines.push(`- Session excerpts per step, each from its command to the next prompt${dev.stepExcerpts.some((step) => step.began !== undefined) ? '; "at N s" is when a call began by the log, counted from the first call that is in it' : ''}; a step whose output was not returned, not found or not told from another says so:`, ...stepLines);
        if (excerptTrimmedCount > 0) omissions.push(`key step verbatim excerpts (${excerptTrimmedCount} step(s), omitted ${excerptOmittedChars} chars)`);
      }
      const pushClipped = (label: string, text: string, mode: 'full' | 'trim' | 'omit', limit: number, headingLine: string) => {
        if (!text) return;
        if (mode === 'omit') { omissions.push(`${label} (${text.length} chars)`); return; }
        const c = mode === 'trim' && text.length > limit ? clipTextTail(text, limit) : text;
        if (c !== text) omissions.push(`${label} (${text.length} -> ${c.length} chars)`);
        deviceLines.push(headingLine, '```text', c, '```');
      };
      pushClipped('previous round log.txt excerpt', dev.logExcerpt, state.logMode, 1500, '- log.txt excerpt:');
      const tail = addedTo(deviceLines.flatMap((line) => line.split('\n')), dev.inlineTail);
      pushClipped('device session tail excerpt', tail.added ? tail.text : '', state.inlineTailMode, 1200, '- Device session tail excerpt (context only):');
      if (dev.withheldNotes.length > 0) deviceLines.push('- Withheld or unsaved return items:', ...dev.withheldNotes.map((w) => `  · ${w}`));
    } else if (latest && latest.gateRefusals.length === 0) {
      deviceLines.push('', `### Previous round (round ${latest.round}) device returns`, '- No prior returns directory provided; device terminal output unavailable.', `- Evidence boundary: ${MISSING_EVIDENCE_CAVEAT}`);
    } else if (!latest) deviceLines.push(`- Evidence boundary: ${MISSING_EVIDENCE_CAVEAT}`);

    const gateLines: string[] = [];
    const pushNotices = (items: readonly GateRefusalItem[], title: string, fixLabel: string, omitLabel: string) => {
      if (!latest || !items.length) return;
      gateLines.push('', `### Previous round (round ${latest.round}) ${title}`);
      const limit = Math.min(state.gateLimit, items.length);
      for (const g of items.slice(0, limit)) gateLines.push(`- [${g.code}]${g.path ? ` path ${g.path}` : ''}: ${g.message}${g.fix ? `; ${fixLabel}: ${g.fix}` : ''}`);
      if (items.length > limit) omissions.push(`${omitLabel} (kept first ${limit}, omitted ${items.length - limit})`);
    };
    if (latest) pushNotices(latest.gateRefusals, 'Hub did not accept', 'fix', 'previous round Hub refusals');
    if (latest) pushNotices(latest.acceptedNotices ?? [], 'Hub accepted with pending items', 'pending', 'previous round accepted notices');

    const attrLines: string[] = [], above = deviceLines.flatMap((line) => line.split('\n'));
    if (latest?.attribution) {
      const a = latest.attribution, h = a.roundRecorded !== false && a.round !== null ? `### Previous round (round ${a.round}) failure attribution (confidence: "${a.confidence}", unconfirmed hypothesis)` : `### Latest failure attribution (round unrecorded) (confidence: "${a.confidence}", unconfirmed hypothesis)`;
      attrLines.push(...renderAttributionLines(a, h, above));
    }
    if (params.unrecordedAttribution && !(latest?.attribution && latest.attribution.sourceFile === params.unrecordedAttribution.sourceFile && latest.attribution.judged === params.unrecordedAttribution.judged)) {
      attrLines.push(...renderAttributionLines(params.unrecordedAttribution, `### Latest failure attribution (round unrecorded) (confidence: "${params.unrecordedAttribution.confidence}", unconfirmed hypothesis)`, above));
    }
    const allLines = [...headerLines, ...historyLines, ...planLines, ...deviceLines, ...gateLines, ...attrLines];
    if (omissions.length > 0) allLines.push('', `### History context budget and omissions disclosure (cap ${budget} chars)`, '- Budget reached; trimmed in a fixed order, the plan changes of older rounds first and the outputs of the last round last (key errors, mechanical gate refusals, and unconfirmed attribution preserved):', ...omissions.map((o) => `- Omitted/trimmed: ${o}`));
    return allLines.join('\n');
  };

  const state: RenderState = { changesFrom: 0, roundsFrom: 0, inlineTailMode: 'full', logMode: 'full', textChars: Number.POSITIVE_INFINITY, planMode: 'full', excerptMaxChars: Number.POSITIVE_INFINITY, gateLimit: Number.POSITIVE_INFINITY };
  let rendered = assemble(state);
  if (budget <= 0 || rendered.length <= budget) return rendered;
  // What older rounds changed goes first, then the tail and the log, which mostly repeat the outputs, then the last plan, its texts before its calls. The
  // outputs go last: 22 of 29 rework tasks of one compile held not one of them, for older plans and the packed text of files had taken the room.
  const older = ordered.slice(0, -1).map((_, idx) => idx + 1), steps: Array<() => void> = [
    ...older.map((from) => () => { state.changesFrom = from; }),
    () => { state.inlineTailMode = 'trim'; }, () => { state.inlineTailMode = 'omit'; }, () => { state.logMode = 'trim'; }, () => { state.logMode = 'omit'; },
    () => { state.changesFrom = ordered.length; },
    ...[6_000, 2_400, 800, 0].map((chars) => () => { state.textChars = chars; }),
    () => { state.planMode = 'compact'; }, () => { state.planMode = 'omit'; },
    ...older.map((from) => () => { state.roundsFrom = from; }),
    () => { state.gateLimit = 5; }, () => { state.gateLimit = 2; },
    () => { state.excerptMaxChars = 600; }, () => { state.excerptMaxChars = 240; }, () => { state.excerptMaxChars = 'omit'; },
  ];
  for (const applyStep of steps) {
    applyStep(); rendered = assemble(state);
    if (rendered.length > budget) continue;
    // What went before something longer comes back where there is room for it after all: the log first.
    for (const part of ['logMode', 'inlineTailMode'] as const) for (const mode of ['full', 'trim'] as const) {
      const kept = state[part];
      if (kept === 'full' || kept === mode) break;
      state[part] = mode;
      const again = assemble(state);
      if (again.length <= budget) { rendered = again; break; }
      state[part] = kept;
    }
    return rendered;
  }
  const marker = `\n... (reached ${budget}-char budget; truncated ${Math.max(0, rendered.length - budget + 48)} chars)`;
  return `${rendered.slice(0, Math.max(0, budget - marker.length))}${marker}`;
}

const isNonSetupLine = (method: string, expandedLine: string): boolean =>
  WAIT_ONLY_METHOD.test(method) || /^(?:show|cmd_show)$/i.test(method) || /^show(?:\s|$)/i.test(normWs(expandedLine));

const sameSeq = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

interface PlanCommand { command: string; cleanup: boolean; author_step_refs: string[]; object: string; method: string; preceding_setup: string[] }

function extractPlanCommandItems(raw: unknown): PlanCommand[] {
  if (!isRecord(raw)) return [];
  const slots = isRecord(raw.slots) ? raw.slots : null;
  const plan0 = slots && Array.isArray(slots.plan) && isRecord(slots.plan[0]) ? slots.plan[0] : null;
  const data = plan0 && isRecord(plan0.data) ? plan0.data : raw;
  const items: PlanCommand[] = [];
  const setupSoFar: string[] = [];
  const callMeta = (rec: Record<string, unknown>, fallback?: Record<string, unknown>) => {
    const seat = typeof rec.object === 'string' ? rec.object.trim() : fallback && typeof fallback.object === 'string' ? fallback.object.trim() : '';
    const method = typeof rec.method === 'string' ? rec.method.trim() : fallback && typeof fallback.method === 'string' ? fallback.method.trim() : '';
    const kw = isRecord(rec.keywords) ? rec.keywords : fallback && isRecord(fallback.keywords) ? fallback.keywords : null;
    const context = kw && typeof kw.context === 'string' ? kw.context.trim() : '';
    return { seat, method, context, targetTag: `@${seat}|${method}|${context}` };
  };
  const pushLines = (
    rawCmd: unknown,
    cleanup: boolean,
    refs: string[],
    call: CallTarget,
    meta: { seat: string; method: string; context: string; targetTag: string },
    recordZeroArg: boolean,
  ) => {
    const list = Array.isArray(rawCmd) ? rawCmd.map(String) : typeof rawCmd === 'string' ? [rawCmd] : [];
    let pushedCount = 0;
    // A long name stands in a plan as its length placeholder and reaches the device written out: the command is compared as it was sent.
    for (const line of list) {
      for (const part of line.split(/\r?\n/u)) {
        if (!part.trim()) continue;
        const expanded = expandText(part.trim()).text;
        items.push({ command: expanded, cleanup, author_step_refs: refs, ...call, preceding_setup: [...setupSoFar, meta.targetTag] });
        pushedCount++;
        if (!cleanup && !isNonSetupLine(meta.method, expanded)) {
          setupSoFar.push(`${meta.seat}|${meta.method}|${meta.context}|${unquoteSimpleTokens(normWs(expanded))}`);
        }
      }
    }
    if (pushedCount === 0 && recordZeroArg && meta.method && !cleanup && !WAIT_ONLY_METHOD.test(meta.method) && !/^(?:show|cmd_show)$/i.test(meta.method)) {
      setupSoFar.push(`${meta.seat}|${meta.method}|${meta.context}|`);
    }
  };
  const refsOf = (r: Record<string, unknown>): string[] => Array.isArray(r.author_step_refs) ? r.author_step_refs.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
  // The object and the method of a call are its own, else those of the block or step it is part of; empty where the plan does not say them.
  const callOf = (own: Record<string, unknown>, outer?: Record<string, unknown>): CallTarget => {
    const named = (key: 'object' | 'method'): string => [own, outer].map((record) => (typeof record?.[key] === 'string' ? (record[key] as string).trim() : '')).find(Boolean) ?? '';
    return { object: named('object'), method: named('method') };
  };
  for (const b of Array.isArray(data.blocks) ? data.blocks.filter(isRecord) : []) {
    const cleanup = b.cleanup === true || b.role === 'cleanup' || b.kind === 'CLEANUP', refs = refsOf(b);
    const hasNested = isRecord(b.call) || (Array.isArray(b.calls) && b.calls.length > 0);
    pushLines(b.commands ?? b.command ?? b.args, cleanup, refs, callOf(b), callMeta(b), !hasNested);
    // A block of a written plan holds its one call as `call` (object, method, args, keywords): this is the shape the writer produces.
    if (isRecord(b.call)) pushLines(b.call.commands ?? b.call.command ?? b.call.args, cleanup || b.call.cleanup === true, refsOf(b.call).length ? refsOf(b.call) : refs, callOf(b.call, b), callMeta(b.call, b), true);
    for (const c of Array.isArray(b.calls) ? b.calls.filter(isRecord) : []) pushLines(c.commands ?? c.command ?? c.args, cleanup || c.cleanup === true, refsOf(c).length ? refsOf(c) : refs, callOf(c, b), callMeta(c, b), true);
  }
  for (const s of Array.isArray(data.steps) ? data.steps.filter(isRecord) : []) {
    const cleanup = s.cleanup === true || s.role === 'cleanup', refs = refsOf(s);
    const hasNested = Array.isArray(s.calls) && s.calls.length > 0;
    pushLines(s.commands ?? s.command ?? s.args, cleanup, refs, callOf(s), callMeta(s), !hasNested);
    for (const c of Array.isArray(s.calls) ? s.calls.filter(isRecord) : []) pushLines(c.commands ?? c.command ?? c.args, cleanup || c.cleanup === true, refsOf(c).length ? refsOf(c) : refs, callOf(c, s), callMeta(c, s), true);
  }
  return items;
}

/** Whether a command of a plan is the one a rejection names: the same words, quotes around a plain word aside, or, for a cut echo, the one it begins. */
const sameCommand = (entry: PlanCommand, n: string, u: string, allowPrefix: boolean): boolean => {
  const en = normWs(entry.command);
  return en === n || unquoteSimpleTokens(en) === u || (allowPrefix && n.length >= 16 && en.startsWith(n));
};

export function extractPriorDeviceRejections(params: {
  returnsIndex: unknown;
  caseIds: ReadonlySet<string>;
  priorPlanRaw?: unknown;
  round: number;
  logText?: string | null;
}): PriorDeviceRejection[] {
  const ev = extractCaseDeviceEvidence({ round: params.round, returnsIndex: params.returnsIndex, caseIds: params.caseIds, sessionTexts: new Map(), ...(params.logText !== undefined ? { logText: params.logText } : {}) });
  if (!ev) return [];
  const planCmds = extractPlanCommandItems(params.priorPlanRaw);
  const nonCleanupPlanCmds = planCmds.filter((entry) => !entry.cleanup);
  const sentBy = (cmd: string, allowPrefix: boolean): PlanCommand[] => { const n = normWs(cmd), u = unquoteSimpleTokens(n); return planCmds.filter((entry) => sameCommand(entry, n, u, allowPrefix)); };
  const refsFor = (cmd: string, allowPrefix: boolean): string[] => [...new Set(sentBy(cmd, allowPrefix).flatMap((entry) => entry.author_step_refs))];
  // The calls that sent the command, when the plan that ran names the object and the method of every one of them: with one that does not say, the call
  // the device refused is not known and the rejection is compared by its command alone.
  const callsFor = (cmd: string, allowPrefix: boolean): CallTarget[] | undefined => {
    const sent = sentBy(cmd, allowPrefix);
    if (!sent.length || sent.some((entry) => !entry.object || !entry.method)) return undefined;
    return [...new Map(sent.map(({ object, method }) => [`${object}\u0000${method}`, { object, method }] as const)).values()];
  };
  const setupFor = (normCmd: string): string[][] | undefined => {
    const u = unquoteSimpleTokens(normCmd);
    const seqs: string[][] = [];
    const seenSeq = new Set<string>();
    for (const entry of nonCleanupPlanCmds) {
      const en = normWs(entry.command);
      if (en === normCmd || unquoteSimpleTokens(en) === u) {
        const sig = JSON.stringify(entry.preceding_setup);
        if (!seenSeq.has(sig)) { seenSeq.add(sig); seqs.push(entry.preceding_setup); }
      }
    }
    return seqs.length > 0 ? seqs : undefined;
  };
  const out: PriorDeviceRejection[] = [], seen = new Set<string>();
  // An echo the device cut names the command by its beginning only. When exactly one command of the plan that ran begins with it, that is the
  // command that was refused, and it is kept whole: a later plan is compared with it as it was sent, so a name of another length is another command.
  const sentWhole = (cut: string): string | null => {
    if (cut.length < 16) return null;
    const whole = new Set(planCmds.map((entry) => normWs(entry.command)).filter((entry) => entry.startsWith(cut)));
    return whole.size === 1 ? [...whole][0]! : null;
  };
  const add = (source: PriorDeviceRejection['source'], command: string, reply: string, allowPrefix: boolean) => {
    const echoed = normWs(command), cut = allowPrefix && source === 'execution_refused', norm = cut ? sentWhole(echoed) ?? echoed : echoed, key = `${params.round}:${source}:${norm}`;
    if (!norm || seen.has(key)) return;
    seen.add(key);
    const calls = callsFor(command, allowPrefix);
    const priorSetup = source === 'execution_refused' ? setupFor(norm) : undefined;
    out.push({ round: params.round, command, normalized_command: norm, source, device_reply: reply, author_step_refs: refsFor(command, allowPrefix), ...(cut ? { echo_cut: true as const } : {}), ...(calls ? { sent_through: calls } : {}), ...(priorSetup ? { prior_setup: priorSetup } : {}) });
  };
  for (const sr of ev.syntaxRejected) if (!sr.runner_own) add('syntax_rejected', sr.command, [sr.prompt, sr.command, sr.token ? `caret at: ${sr.token}` : ''].filter(Boolean).join(' '), false);
  for (const er of ev.executionRefused) if (!er.runner_own) add('execution_refused', er.command, [er.prompt, er.command, ...er.reply].filter(Boolean).join(' | '), er.echo_cut === true);
  return out;
}

// Keep only the equality key of the full command, never the device reply or a truncated prefix.
export const rejectionDigest = (command: string): string => sha256(unquoteSimpleTokens(command));

// Report only positions from this case's frozen recomposition, never a command or its reply.
export function rejectedAdaptations(proof: unknown, run: string, autoid: string, prior: readonly PriorDeviceRejection[]) {
  const origins: { pointer: string; round: number }[] = [];
  if (!prior.length || !isRecord(proof) || proof.run !== run || !isRecord(proof.record)) return origins;
  const record = proof.record, id = record.test_case_identifier, inputs = record.test_inputs;
  if (record.status !== 'pass' || !isRecord(id) || id.id !== autoid || typeof proof.source !== 'string' ||
      id.source_ref !== proof.source || !isRecord(inputs) || !Array.isArray(inputs.actions) ||
      proof.record_sha256 !== recordSha256(record)) return origins;
  const seen = new Map<string, number>();
  for (const r of prior) {
    if (r.echo_cut || !r.normalized_command || !Number.isSafeInteger(r.round) || r.round < 1) continue;
    seen.set(rejectionDigest(r.normalized_command), r.round);
  }
  for (const [i, action] of inputs.actions.entries()) {
    if (!isRecord(action) || !isRecord(action.adaptation) || !Array.isArray(action.adaptation.commands)) continue;
    for (const [j, line] of action.adaptation.commands.entries()) {
      if (typeof line !== 'string') continue;
      const round = seen.get(rejectionDigest(line));
      if (round !== undefined) origins.push({ pointer: '/record/test_inputs/actions/' + i + '/adaptation/commands/' + j, round });
    }
  }
  return origins;
}

/** The commands of a plan the device rejected before, sent as they were then. */
export function repeatedDeviceRejections(planRaw: unknown, priorRejections: readonly PriorDeviceRejection[]): RepeatedDeviceRejection[] {
  if (!priorRejections.length) return [];
  const found = new Map<PriorDeviceRejection, RepeatedDeviceRejection>();
  for (const item of extractPlanCommandItems(planRaw).filter((one) => !one.cleanup)) {
    const n = normWs(item.command), u = unquoteSimpleTokens(n);
    // What the device refused at execution is what the command says, and quotes around a plain word do not change that. A syntax rejection is about how the
    // command is written: with the word it marked in quotes the device's parser reads another command. On 2026-12-15 a device marked `*.com` in a command sent
    // as the author wrote it; the writer put it in quotes, as the commands of the cases that had passed did, and was told five times that nothing had changed.
    // Either refusal is also about the call that sent the command: the method leaves the session at a prompt and the device takes the line there. On 2026-12-20
    // a device read an enable-level show command at its config prompt, sent through the partition's enable method; the writer sent the line through the global
    // enable method, which is another call, and the plan was sent back four times as the same command sent again. A record that does not know its call, and a
    // call of the plan that names no object and method, are compared by the command alone.
    // An execution refusal also depends on the setup that preceded it on the device. On 2026-12-19 a writer moved `ssl host virtual` before `ssl start` after
    // the device refused `ssl start` for missing host configuration, and comparing the command literal alone rejected the fixed plan five times: a plan whose
    // preceding setup differs from the one the refusal was recorded with is not the same request. A record without its setup is compared without it.
    const hit = priorRejections.find((r) => (r.normalized_command === n || (r.source !== 'syntax_rejected' && unquoteSimpleTokens(r.normalized_command) === u))
      && (!r.sent_through?.length || !item.object || !item.method || r.sent_through.some((call) => call.object === item.object && call.method === item.method))
      && (r.source === 'syntax_rejected' || !r.prior_setup?.length || r.prior_setup.some((seq) => sameSeq(seq, item.preceding_setup))));
    if (hit && !found.has(hit)) found.set(hit, { ...hit, ...(item.object && item.method ? { via: { object: item.object, method: item.method } } : {}) });
  }
  return [...found.values()];
}

/** What the writer is told of them (model-facing): what the device said, for the writer to weigh. The call is named where the rejection is known to have been of it. */
export const repeatedRejectionNote = (hits: readonly RepeatedDeviceRejection[]): string =>
  `The device has rejected ${hits.length} command(s) of this plan before, sent in the same way: ${hits.map((hit) => `round ${hit.round}, "${hit.command}"${hit.sent_through?.length && hit.via ? ` through ${hit.via.object}.${hit.via.method}` : ''}, device reply: ${hit.device_reply}`).join('; ')}`;
