import { beginningMissing } from './failure-packet.ts';
import { recordSha256 } from './recomposition.ts';
import { recompositionRecordOf } from './late.ts';
import { failureLine, LEADING_PROMPT, LOG_STAMP, MAX_ROUNDS, type RowAudit } from './delivery.ts';
import { isAcceptance, type Acceptance } from './generated/vocabulary.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { expandText, expandValue } from './length-literals.ts';
import { PLAN_IR_SCHEMA_VERSION } from './plan-ir.ts';
import { hostFileTexts } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { planScripts, scriptCall, scriptLine, scriptTexts, type PlanScript } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { CallFailure, isRecord, wrapProseLine } from './text.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { selectedCatalog, type LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';

export const SESSION_RETAINED_CHARS = 12_000;
export const SESSION_RETENTION_NEAR_CHARS = 11_000;
/** A session without its beginning: it says so, or it is as long as the gateway alone keeps one (returns made before the component said it). */
const sessionCut = (text: string): boolean => beginningMissing(text) || (text.length >= SESSION_RETENTION_NEAR_CHARS && text.length <= SESSION_RETAINED_CHARS);
export const INLINE_TAIL_CHARS = 6_000;
export const MAX_PRIOR_HISTORY_CHARS = 48_000;
export const MAX_TASK_BRIEF_CHARS = 80_000;
export const MAX_ANOMALY_LINES = 5;

export const MISSING_STEP_TRUNCATION_MSG = 'device output for this step stands before the part of the session that was returned';
export const MISSING_STEP_NOT_FOUND_MSG = 'step not found in retained device output';
export const AMBIGUOUS_STEP_MSG = 'step output could not be uniquely located';
export const MISSING_EVIDENCE_CAVEAT = "Don't treat steps without located evidence as passing or irrelevant.";
export const UNCONFIRMED_HYPOTHESIS_NOTE = 'All failure-attribution conclusions below are unconfirmed hypotheses (confidence: "hypothesis"); verify independently against the raw device outputs above before adopting or discarding them.';

export interface PlanStepSummary { index: number; object: string; method: string; args: string[]; keywords?: Record<string, unknown>; description?: string; cleanup?: boolean; commandText: string; summary: string }
export interface PlanBlockSummary { id: string; kind: string; object?: string; method?: string; target?: string; commandText?: string; summary: string; isCleanup?: boolean }
export interface PlanExpectSummary { index: number; text: string; after?: number; op?: string; basis?: string; quoteText?: string; summary: string }
export interface PriorPlanSnapshot { item: string; planRun?: string; handling: string; text: string; isBlocks: boolean; replacementsCount: number; steps: PlanStepSummary[]; blocks: PlanBlockSummary[]; expects: PlanExpectSummary[] }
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
export interface PriorAttributionItem {
  round: number | null; roundRecorded?: boolean; sourceFile: string; confidence: 'hypothesis'; judged: string; remedy: string;
  layer?: string; disposition?: string; fixDirection?: string; evidenceQuotes: string[];
  defectCandidate?: { repro: string; expected: string; actual: string }; authorConflict?: { author: string; manual: string; reference: string };
}
export interface StepDeviceExcerpt {
  stepIndex?: number; stepSummary: string; commandText: string; source: 'syntax_rejected' | 'execution_refused' | 'pass_review' | 'log_step' | 'plan_step';
  found: boolean; ambiguous?: boolean; sessionName?: string; sessionChars?: number; missingNotice?: string; excerpt?: string;
}
export interface DeviceReturnEvidence {
  round: number; verificationRun: string; job: string; verdict: string; runnerVerdict?: string; passReview: RowAudit | null;
  syntaxRejected: SyntaxRejectionItem[]; executionRefused: ExecutionRefusalItem[]; stepExcerpts: StepDeviceExcerpt[];
  anomalyLines: string[]; inlineTail: string; logExcerpt: string; logFile: string | null;
  sessionFiles: Record<string, string | null>; sessionLengths: Record<string, number>; withheldNotes: string[]; errorSignatures: string[];
  notExecuted?: { reason: string; next_action: string };
}
export interface HubAnswerNotices { acceptanceParsed: boolean; acceptance: Acceptance | null; refusals: GateRefusalItem[]; acceptedNotices: GateRefusalItem[] }
export interface PriorRoundRecord {
  round: number; planSource?: string; plan?: PriorPlanSnapshot | null; deviceEvidence?: DeviceReturnEvidence | null;
  gateRefusals: GateRefusalItem[]; acceptedNotices?: GateRefusalItem[]; attribution?: PriorAttributionItem | null; errorSignatures: string[];
}
export interface StreakAnalysis {
  currentRound: number; attemptLimit: number; remainingAttempts: number; finalAttempt: boolean;
  consecutiveSameError: number; repeatedCategory?: string; repeatedSignature?: string; varyFormRequired: boolean; roundChanges: PlanDiffSummary[];
}

const WAIT_ONLY_METHOD = /^(?:sleep|wait|pause|delay)$/i;
const ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const CTRL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

function lastCrSegment(rawNoAnsi: string): string {
  const parts = rawNoAnsi.split('\r');
  if (parts[parts.length - 1]) return parts[parts.length - 1]!;
  for (let idx = parts.length - 1; idx >= 0; idx--) if (parts[idx]) return parts[idx]!;
  return '';
}

const collapseAnsiCrLine = (rawLine: string): string => lastCrSegment(rawLine.replace(ANSI_ESCAPE, ''));

export function decodeHorizontalScrollRedraw(rawLine: string): string | null {
  const lastCr = collapseAnsiCrLine(rawLine);
  if (!lastCr.includes('\x08')) return null;
  const prompted = LEADING_PROMPT.exec(lastCr), tsPrefixed = !prompted ? /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+Z?)?\s+)/.exec(lastCr) : null;
  const prompt = prompted ? prompted[1] : tsPrefixed ? tsPrefixed[1] : '', rest = lastCr.slice(prompt.length);
  const tokens: Array<{ bs: number } | { text: string }> = [];
  for (let i = 0; i < rest.length;) {
    let j = i;
    if (rest[i] === '\x08') { while (j < rest.length && rest[j] === '\x08') j++; tokens.push({ bs: j - i }); }
    else { while (j < rest.length && rest[j] !== '\x08') j++; tokens.push({ text: rest.slice(i, j) }); }
    i = j;
  }
  if (tokens.length < 3 || !('text' in tokens[0]) || !('bs' in tokens[1]) || tokens[0].text.length < 20) return null;
  const width = tokens[0].text.length;
  let out = tokens[0].text, scrolled = false, k = 1;
  const isEnterResetFrame = (txt: string) => txt.length >= Math.min(20, width - 2) && txt.length <= width && txt.endsWith('$') && out.startsWith(txt.slice(0, -1));
  while (k < tokens.length) {
    const t = tokens[k], nxt = tokens[k + 1];
    if (!('bs' in t)) return null;
    if (!nxt) { k++; break; }
    if (!('text' in nxt)) return null;
    if (scrolled && isEnterResetFrame(nxt.text)) { k += k + 2 === tokens.length - 1 && 'bs' in tokens[k + 2] ? 3 : 2; break; }
    if (t.bs === width && nxt.text.startsWith('$') && nxt.text.length === width) {
      scrolled = true;
      const after = tokens[k + 2], nextChunk = tokens[k + 3];
      if (after && 'bs' in after && after.bs < width && nextChunk && 'text' in nextChunk && !isEnterResetFrame(nextChunk.text)) {
        const vis = nxt.text.slice(1, width - after.bs);
        if (!vis) return null;
        out += vis.slice(-1) + nextChunk.text; k += 4; continue;
      }
      const nextIsScroll = Boolean(after && 'bs' in after && after.bs === width && nextChunk && 'text' in nextChunk && nextChunk.text.startsWith('$') && !isEnterResetFrame(nextChunk.text));
      const visTrimmed = nextIsScroll ? nxt.text.slice(1) : nxt.text.slice(1).replace(/ +$/, '');
      if (!visTrimmed) return null;
      out += visTrimmed.slice(-1); k += 2; continue;
    }
    return null;
  }
  return scrolled && k === tokens.length ? prompt + out : null;
}

function sanitizeTerminalExcerptLine(rawLine: string): string {
  const decoded = decodeHorizontalScrollRedraw(rawLine);
  if (decoded !== null) return decoded.replace(CTRL_CHARS, '');
  const lastCr = collapseAnsiCrLine(rawLine);
  if (!lastCr.includes('\x08')) return lastCr.replace(CTRL_CHARS, '');
  const chars: string[] = [];
  let col = 0;
  for (const ch of lastCr) { if (ch === '\x08') col = Math.max(0, col - 1); else chars[col++] = ch; }
  return chars.join('').replace(CTRL_CHARS, '').trimEnd();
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
const asText = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value));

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
  const scripts = planScripts(data), scriptOf = scriptTexts(rawSteps, scripts), scriptOfBlock = scriptTexts(rawBlocks.map((block) => (isRecord(block.call) ? block.call : {})), scripts);
  const stepTexts = hostFileTexts(rawSteps.map((step) => ({ object: asText(step.object), line: Array.isArray(step.args) ? asText(step.args[0]) : '' })));
  const blockTexts = hostFileTexts(rawBlocks.map((block) => ({ object: isRecord(block.call) ? asText(block.call.object) : '', line: blockCommandText(block, scripts) ?? '' })));

  const steps: PlanStepSummary[] = rawSteps.map((step, i) => {
    const object = typeof step.object === 'string' ? step.object : '';
    const method = typeof step.method === 'string' ? step.method : '';
    const written = Array.isArray(step.args) ? step.args.map(asText) : [], file = written.length > 0 && stepTexts[i] !== written[0] ? stepTexts[i]! : null;
    const sentStep = sentSteps[i] ?? step;
    const args = Array.isArray(sentStep.args) ? sentStep.args.map(asText) : [];
    const keywords = isRecord(step.keywords) ? step.keywords : undefined;
    const description = typeof step.description === 'string' ? step.description.trim() : undefined;
    const cleanup = step.cleanup === true;
    const firstArg = args[0] ?? '';
    const isWait = WAIT_ONLY_METHOD.test(method) || WAIT_ONLY_METHOD.test(object);
    const commandText = scriptCall(sentStep, planScripts(sent)) ?? (!isWait && firstArg && !/^\d+$/.test(firstArg.trim()) ? firstArg.trim() : '');
    const kwNote = keywords && Object.keys(keywords).length > 0 ? ` ${JSON.stringify(keywords)}` : '';
    const cleanTag = cleanup ? ' [cleanup]' : '';
    const descTag = description ? ` // ${description}` : '';
    const summary = `[${i + 1}] ${object}.${method}(${file === null ? written.map((a) => JSON.stringify(a)).join(', ') : file.split('\n', 1)[0]})${kwNote}${cleanTag}${descTag}${[file?.includes('\n') ? file.slice(file.indexOf('\n') + 1).trimEnd() : '', scriptOf[i]!].filter(Boolean).map((text) => `\n${text}`.replaceAll('\n', '\n      | ')).join('')}`;
    return {
      index: i + 1,
      object,
      method,
      args,
      ...(keywords ? { keywords } : {}),
      ...(description ? { description } : {}),
      ...(cleanup ? { cleanup } : {}),
      commandText,
      summary,
    };
  });

  const blocks: PlanBlockSummary[] = rawBlocks.map((block, i) => {
    const id = typeof block.id === 'string' ? block.id : `b${i + 1}`;
    const kind = typeof block.kind === 'string' ? block.kind : 'unknown';
    const object = typeof block.object === 'string' ? block.object : typeof block.device === 'string' ? block.device : undefined;
    const method = typeof block.method === 'string' ? block.method : undefined;
    const target = typeof block.target === 'string' ? block.target : typeof block.for === 'string' ? block.for : undefined;
    const writtenLine = blockCommandText(block, scripts), writtenCommand = blockTexts[i] !== (writtenLine ?? '') ? blockTexts[i]! : writtenLine;
    const commandText = blockCommandText(sentBlocks[i] ?? block, planScripts(sent));
    const isCleanup = kind === 'RESTORE_FROM' || block.cleanup === true || block.phase === 'cleanup';
    const bodyParts = [
      `${id}:${kind}`,
      object || method ? `${object ?? ''}${method ? '.' + method : ''}` : '',
      writtenCommand ? JSON.stringify(writtenCommand) : '',
      typeof block.literal === 'string' ? `literal=${JSON.stringify(block.literal)}` : '',
      typeof block.text === 'string' ? `text=${JSON.stringify(block.text)}` : '',
      typeof block.pattern === 'string' ? `pattern=${JSON.stringify(block.pattern)}` : '',
      target ? `target=${target}` : '',
      typeof block.op === 'string' ? `op=${block.op}` : '',
    ].filter(Boolean);
    return {
      id,
      kind,
      ...(object ? { object } : {}),
      ...(method ? { method } : {}),
      ...(target ? { target } : {}),
      ...(commandText ? { commandText } : {}),
      ...(isCleanup ? { isCleanup } : {}),
      summary: `[block ${i + 1}] ${bodyParts.join(' | ')}${scriptOfBlock[i] ? `\n${scriptOfBlock[i]}`.replaceAll('\n', '\n      | ') : ''}`,
    };
  });

  const expects: PlanExpectSummary[] = rawExpects.map((exp, i) => {
    const expText = typeof exp.text === 'string' ? exp.text : '';
    const after = typeof exp.after === 'number' ? exp.after : undefined;
    const op = typeof exp.op === 'string' ? exp.op : undefined;
    const basis = typeof exp.basis === 'string' ? exp.basis : undefined;
    const quoteText = isRecord(exp.quote) && typeof exp.quote.text === 'string' ? exp.quote.text : undefined;
    const flags = [
      after !== undefined ? `after=${after}` : '',
      op ? `op=${op}` : '',
      basis ? `basis=${basis}` : '',
    ].filter(Boolean).join(', ');
    const summary = `[expect ${i + 1}] ${flags ? `(${flags}) ` : ''}${JSON.stringify(expText)}`;
    return {
      index: i + 1,
      text: expText,
      ...(after !== undefined ? { after } : {}),
      ...(op ? { op } : {}),
      ...(basis ? { basis } : {}),
      ...(quoteText ? { quoteText } : {}),
      summary,
    };
  });

  return {
    item,
    ...(planRun ? { planRun } : {}),
    handling,
    text,
    isBlocks: blocks.length > 0 && steps.length === 0,
    replacementsCount,
    steps,
    blocks,
    expects,
  };
}

function diffLineLists(prevLines: readonly string[], currLines: readonly string[]): Array<{ kind: 'same' | 'del' | 'add'; line: string }> {
  const n = prevLines.length, m = currLines.length, dp: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = prevLines[i] === currLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops: Array<{ kind: 'same' | 'del' | 'add'; line: string }> = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (prevLines[i] === currLines[j]) { ops.push({ kind: 'same', line: prevLines[i++] }); j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push({ kind: 'del', line: prevLines[i++] });
    else ops.push({ kind: 'add', line: currLines[j++] });
  }
  while (i < n) ops.push({ kind: 'del', line: prevLines[i++] });
  while (j < m) ops.push({ kind: 'add', line: currLines[j++] });
  return ops;
}

export function diffPlanSnapshots(prev: PriorPlanSnapshot, curr: PriorPlanSnapshot, fromRound: number, toRound: number): PlanDiffSummary {
  const entries = (s: PriorPlanSnapshot) => [...(s.isBlocks ? s.blocks.map((b) => b.summary) : s.steps.map((st) => st.summary)), ...s.expects.map((e) => e.summary)];
  const ops = diffLineLists(entries(prev), entries(curr));
  const added: string[] = [], removed: string[] = [], modified: string[] = [], lines: string[] = [];
  const handlingChanged = prev.handling !== curr.handling ? { from: prev.handling, to: curr.handling } : undefined;
  const replacementsChanged = prev.replacementsCount !== curr.replacementsCount ? { from: prev.replacementsCount, to: prev.replacementsCount } : undefined;
  if (handlingChanged) lines.push(`~ handling: ${handlingChanged.from} -> ${handlingChanged.to}`);
  if (replacementsChanged) lines.push(`~ replacements count: ${replacementsChanged.from} -> ${replacementsChanged.to}`);
  for (let idx = 0; idx < ops.length;) {
    if (ops[idx].kind === 'same') { idx++; continue; }
    const dels: string[] = [], adds: string[] = [];
    while (idx < ops.length && ops[idx].kind !== 'same') { if (ops[idx].kind === 'del') dels.push(ops[idx].line); else adds.push(ops[idx].line); idx++; }
    const paired = Math.min(dels.length, adds.length);
    for (let k = 0; k < paired; k++) { modified.push(`${dels[k]} ==> ${adds[k]}`); lines.push(`~ changed: ${dels[k]}  ==>  ${adds[k]}`); }
    for (let k = paired; k < dels.length; k++) { removed.push(dels[k]); lines.push(`- removed: ${dels[k]}`); }
    for (let k = paired; k < adds.length; k++) { added.push(adds[k]); lines.push(`+ added: ${adds[k]}`); }
  }
  const unchanged = lines.length === 0;
  if (unchanged) lines.push('(no diff in steps/blocks/expects/handling compared with previous round)');
  return { fromRound, toRound, ...(handlingChanged ? { handlingChanged } : {}), ...(replacementsChanged ? { replacementsChanged } : {}), added, removed, modified, unchanged, lines };
}

type MatchKind = 'exact' | 'redraw' | 'ambiguous';
interface SessionLineCandidate { lineIndex: number; kind: MatchKind }
const normWs = (text: string): string => text.replace(/\s+/g, ' ').trim();
const unquoteSimpleTokens = (text: string): string => normWs(text).replace(/"([^"\s]+)"/g, '$1');
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function inspectSessionLine(rawLine: string) {
  const rawNoAnsi = rawLine.replace(ANSI_ESCAPE, ''), decodedScroll = decodeHorizontalScrollRedraw(rawLine);
  if (decodedScroll !== null) {
    const cleaned = decodedScroll.replace(CTRL_CHARS, '').trim(), prompted = LEADING_PROMPT.exec(cleaned);
    return { rawNoAnsi, cleaned, body: prompted ? cleaned.slice(prompted[1].length).trim() : cleaned, prompt: prompted ? prompted[1] : '', promptMatched: prompted !== null, isRedraw: true, redrawHead: '', redrawTail: '', collapsedAll: normWs(cleaned) };
  }
  const crParts = rawNoAnsi.split('\r'), lastCr = lastCrSegment(rawNoAnsi), cleaned = lastCr.replace(CTRL_CHARS, '').trim(), prompted = LEADING_PROMPT.exec(cleaned);
  const typed = prompted ? cleaned.slice(prompted[1].length).trim() : cleaned, body = prompted ? scriptLine(typed) ?? typed : typed, afterPromptRaw = prompted ? lastCr.slice(prompted[1].length) : lastCr;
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

/** The gateway writes a path of a test host as this word in the sessions and the log it returns; the plan has the path itself. */
const HIDDEN_PATH = '<internal-path>', HOST_PATH = /\/(?:tmp|var|home|root|opt|etc|usr)\/[^\s'";|&<>()]*/g;
const hidePaths = (text: string): string => normWs(text.replace(HOST_PATH, HIDDEN_PATH));
/** A line longer than the terminal scrolls sideways: the shell writes its prompt again, a carriage return, "<" and the end of the command. */
const scrolledTail = (rawLine: string): string | null => {
  const parts = rawLine.replace(ANSI_ESCAPE, '').split('\r').filter(Boolean), last = parts.at(-1) ?? '';
  return parts.length > 1 && last.startsWith('<') && !last.startsWith(HIDDEN_PATH) && LEADING_PROMPT.test(parts[0]!) ? normWs(last.slice(1).replace(CTRL_CHARS, '')) : null;
};

function findCommandCandidatesInSession(rawLines: readonly string[], command: string, competingCommands: readonly string[] = []): SessionLineCandidate[] {
  const cmdNorm = normWs(command);
  if (!cmdNorm) return [];
  const cmdUnq = unquoteSimpleTokens(cmdNorm), peers = [...new Set(competingCommands.map(normWs).filter(Boolean))];
  if (!peers.includes(cmdNorm)) peers.push(cmdNorm);
  const candidates: SessionLineCandidate[] = [], hidden = hidePaths(cmdNorm);
  // A session that shows prompts shows one before every command it ran. A line that is only the command is the echo of input sent ahead, and
  // what follows it is the output of the command before: 592 steps of three compiles were handed the wrong output that way.
  const prompts = rawLines.some((line) => LEADING_PROMPT.test(line.replace(ANSI_ESCAPE, '').split('\r').find(Boolean) ?? ''));
  for (let i = 0; i < rawLines.length; i++) {
    const tail = scrolledTail(rawLines[i]!);
    if (tail !== null) {
      if (tail.length < 8 || !(cmdNorm.endsWith(tail) || hidden.endsWith(tail))) continue;
      candidates.push({ lineIndex: i, kind: peers.filter((peer) => peer.endsWith(tail) || hidePaths(peer).endsWith(tail)).length > 1 ? 'ambiguous' : 'exact' });
      continue;
    }
    const info = inspectSessionLine(rawLines[i]);
    if (!info.cleaned || !info.body) continue;
    if (prompts && !info.promptMatched && !info.isRedraw) continue;
    if (info.promptMatched && info.body.includes(HIDDEN_PATH) && normWs(info.body) === hidden) {
      candidates.push({ lineIndex: i, kind: peers.filter((peer) => hidePaths(peer) === hidden).length > 1 ? 'ambiguous' : 'exact' });
      continue;
    }
    if (normWs(info.body) === cmdNorm || normWs(info.cleaned) === cmdNorm || unquoteSimpleTokens(info.body) === cmdUnq || unquoteSimpleTokens(info.cleaned) === cmdUnq) {
      candidates.push({ lineIndex: i, kind: 'exact' }); continue;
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
  return candidates;
}

function extractExcerptAt(rawLines: readonly string[], matchIndex: number): string {
  const start = Math.max(0, matchIndex - 1);
  let end = matchIndex + 1;
  while (end < rawLines.length && end < matchIndex + 18) {
    const cleaned = cleanLineForMatch(rawLines[end]), prompted = LEADING_PROMPT.exec(cleaned);
    if (prompted && end > matchIndex) { if (!cleaned.slice(prompted[1].length).trim()) end++; break; }
    end++;
  }
  const sliceText = rawLines.slice(start, end).map(sanitizeTerminalExcerptLine).join('\n').trimEnd();
  return sliceText.length > 1600 ? sliceText.slice(0, 1600) + '\n... (step output clipped at length cap; see session file for full text)' : sliceText;
}

export function findCommandInSession(sessionText: string, command: string, options?: { occurrence?: number; minLine?: number; competingCommands?: readonly string[] }): { found: boolean; ambiguous?: boolean; lineIndex?: number; excerpt?: string } {
  const cmdTrim = cleanLineForMatch(command);
  if (!cmdTrim) return { found: false };
  const rawLines = sessionText.replace(/\r\n/g, '\n').split('\n'), minLine = options?.minLine ?? 0, occ = options?.occurrence ?? 0;
  const cands = findCommandCandidatesInSession(rawLines, cmdTrim, options?.competingCommands).filter((c) => c.lineIndex >= minLine);
  if (occ >= cands.length) return { found: false };
  const chosen = cands[occ]!;
  return chosen.kind === 'ambiguous' ? { found: false, ambiguous: true, lineIndex: chosen.lineIndex } : { found: true, lineIndex: chosen.lineIndex, excerpt: extractExcerptAt(rawLines, chosen.lineIndex) };
}

const STRUCTURED_LOG_MARKER = /(?:^#{4,}\s+|^step\s+\d+\s+(?:dispatched|failed|timed out)\b|executes command:|end case:|\bdispatched\s+)/i;

function isExecutorFailureLogLine(line: string): boolean {
  const s = line.replace(LOG_STAMP, '').trim();
  return /^#{4}\s+Fail Num\s+\d+\s*:/i.test(s) || /^#{4,}\s+The failed check point num:/i.test(s) || /^step\s+\d+\s+(?:failed|timed out)\b/i.test(s);
}

function extractExecutedLogCommands(logText: string): string[] {
  const cmds: string[] = [];
  for (const raw of logText.replace(/\r/g, '').split('\n')) {
    const s = raw.replace(LOG_STAMP, '').trim();
    if (!s) continue;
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
  const ofSteps = new Set<string>();
  marks.forEach((mark, n) => {
    const end = marks[n + 1] ?? lines.length;
    for (let at = mark + 1; at < end; at++) { const command = sentCommand(lines[at]!); if (command) { ofSteps.add(normWs(command)); break; } }
  });
  // What stands before the first step is the runner's own, unless the log came back without its beginning: then it is the rest of a step.
  if (!beginningMissing(logText)) for (let at = 0; at < marks[0]!; at++) { const command = sentCommand(lines[at]!); if (command) own.add(normWs(command)); }
  let stepsOwn = true;
  for (let at = marks.at(-1)! + 1; at < lines.length; at++) {
    if (/#######\s+end case\b/.test(lines[at]!)) break;
    const command = sentCommand(lines[at]!);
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
  const hitIndices = new Set<number>();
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
    sessionRawLines.set(name, entry.text.replace(/\r\n/g, '\n').split('\n'));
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
    if (planCmdsNorm.length > 0 && hasSavedSessions && ![...params.sessionTexts.values()].some((e) => sessionCut(e.text))) {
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

  interface LocateTarget { slotIdx: number; stepIndex?: number; objectName: string; methodName: string; stepSummary: string; commandText: string; source: StepDeviceExcerpt['source']; preferredSession?: string; important: boolean }
  const locateTargets: LocateTarget[] = [], usedRefusalIndices = new Set<string>();
  const matchRefusalSource = (cmdText: string): { source: 'syntax_rejected' | 'execution_refused'; session?: string } | null => {
    const n = normWs(cmdText), u = unquoteSimpleTokens(n);
    const tryList = <T extends { command: string; session?: string; echo_cut?: true }>(list: readonly T[], prefix: string, source: 'syntax_rejected' | 'execution_refused', allowPrefix: (item: T) => boolean) => {
      for (let i = 0; i < list.length; i++) {
        const key = `${prefix}:${i}`, item = list[i]!, c = normWs(item.command);
        if (!usedRefusalIndices.has(key) && (c === n || unquoteSimpleTokens(c) === u || (allowPrefix(item) && c.length >= 16 && n.startsWith(c)))) {
          usedRefusalIndices.add(key);
          return { source, session: item.session };
        }
      }
      return null;
    };
    return tryList(syntaxRejected, 'sr', 'syntax_rejected', () => true) ?? tryList(executionRefused, 'er', 'execution_refused', (er) => er.echo_cut === true);
  };

  if (params.priorPlan) {
    if (!params.priorPlan.isBlocks) {
      for (const step of params.priorPlan.steps) {
        if (!step.commandText) continue;
        const refMatch = matchRefusalSource(step.commandText);
        locateTargets.push({
          slotIdx: locateTargets.length,
          stepIndex: step.index,
          objectName: step.object,
          methodName: step.method,
          stepSummary: step.summary,
          commandText: step.commandText,
          source: refMatch ? refMatch.source : 'plan_step',
          preferredSession: refMatch?.session,
          important: Boolean(refMatch) || !step.cleanup,
        });
      }
    } else {
      for (const block of params.priorPlan.blocks) {
        if (!block.commandText) continue;
        const refMatch = matchRefusalSource(block.commandText);
        locateTargets.push({
          slotIdx: locateTargets.length,
          objectName: block.object ?? '',
          methodName: block.method ?? '',
          stepSummary: block.summary,
          commandText: block.commandText,
          source: refMatch ? refMatch.source : 'plan_step',
          preferredSession: refMatch?.session,
          important: Boolean(refMatch) || !block.isCleanup,
        });
      }
    }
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

  const allCompetingCommands = locateTargets.map((t) => t.commandText);
  const resolvedExcerpts: Array<StepDeviceExcerpt | null> = new Array(locateTargets.length).fill(null);

  if (!hasSavedSessions) {
    for (const t of locateTargets) if (t.source !== 'plan_step' || t.important) resolvedExcerpts[t.slotIdx] = { ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}), stepSummary: t.stepSummary, commandText: t.commandText, source: t.source, found: false, missingNotice: 'No device session text was saved in this returns directory; terminal output for this step cannot be inspected line-by-line.' };
  } else {
    const candidatesPerTargetSession = locateTargets.map((t) => new Map(sessionNames.map((s) => [s, findCommandCandidatesInSession(sessionRawLines.get(s)!, t.commandText, allCompetingCommands)])));
    const learnedObjectSession = new Map<string, string>(), byObjKey = new Map<string, Map<string, number>>();
    for (const t of locateTargets) {
      if (!t.objectName && !t.methodName) continue;
      const key = `${t.objectName}::${t.methodName}`, counts = byObjKey.get(key) ?? new Map<string, number>();
      for (const sName of inferSessionCandidates(t.objectName, t.methodName, t.preferredSession, sessionNames)) {
        if ((candidatesPerTargetSession[t.slotIdx].get(sName)?.length ?? 0) > 0) counts.set(sName, (counts.get(sName) ?? 0) + 1);
      }
      byObjKey.set(key, counts);
    }
    for (const [objKey, counts] of byObjKey.entries()) {
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      if (ranked.length === 1 || (ranked.length > 1 && ranked[0][1] > ranked[1][1])) learnedObjectSession.set(objKey, ranked[0][0]);
    }

    const targetsBySession = new Map<string, LocateTarget[]>(), ambiguousAcrossSessions = new Set<number>();
    for (const t of locateTargets) {
      const cMap = candidatesPerTargetSession[t.slotIdx];
      let chosenSession: string | undefined;
      if (t.preferredSession && sessionNames.includes(t.preferredSession)) chosenSession = t.preferredSession;
      else {
        const objKey = t.objectName || t.methodName ? `${t.objectName}::${t.methodName}` : '', learned = objKey ? learnedObjectSession.get(objKey) : undefined;
        const sessionsWithHits = sessionNames.filter((s) => (cMap.get(s)?.length ?? 0) > 0), affinity = inferSessionCandidates(t.objectName, t.methodName, undefined, sessionNames);
        const affinityWithHits = affinity.filter((s) => (cMap.get(s)?.length ?? 0) > 0);
        if (affinityWithHits.length === 1) chosenSession = affinityWithHits[0];
        else if (learned && affinity.includes(learned)) chosenSession = learned;
        else if (sessionsWithHits.length > 1) ambiguousAcrossSessions.add(t.slotIdx);
        else if (sessionsWithHits.length === 1) chosenSession = sessionsWithHits[0];
        else chosenSession = learned ?? affinity[0] ?? sessionNames[0];
      }
      if (ambiguousAcrossSessions.has(t.slotIdx) || !chosenSession) {
        resolvedExcerpts[t.slotIdx] = { ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}), stepSummary: t.stepSummary, commandText: t.commandText, source: t.source, found: false, ambiguous: true, missingNotice: AMBIGUOUS_STEP_MSG };
        continue;
      }
      const list = targetsBySession.get(chosenSession) ?? []; list.push(t); targetsBySession.set(chosenSession, list);
    }

    for (const [sName, sTargets] of targetsBySession.entries()) {
      const rawLines = sessionRawLines.get(sName)!, sLength = entryTextLength(params.sessionTexts.get(sName)!), isTruncatedLen = sessionCut(params.sessionTexts.get(sName)!.text);
      const cmdPlanCounts = new Map<string, number>();
      for (const t of sTargets) { const cn = normWs(t.commandText); cmdPlanCounts.set(cn, (cmdPlanCounts.get(cn) ?? 0) + 1); }
      const anchors: Array<{ pos: number; lineIndex: number }> = [];
      for (let pos = 0; pos < sTargets.length; pos++) {
        const t = sTargets[pos];
        if ((cmdPlanCounts.get(normWs(t.commandText)) ?? 0) !== 1) continue;
        const cands = candidatesPerTargetSession[t.slotIdx].get(sName) ?? [];
        if (cands.length === 1 && cands[0].kind !== 'ambiguous' && (anchors.length === 0 || cands[0].lineIndex > anchors[anchors.length - 1].lineIndex)) anchors.push({ pos, lineIndex: cands[0].lineIndex });
      }
      const anchorSet = new Map<number, number>(anchors.map((a) => [a.pos, a.lineIndex]));
      for (const a of anchors) {
        const t = sTargets[a.pos];
        resolvedExcerpts[t.slotIdx] = { ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}), stepSummary: t.stepSummary, commandText: t.commandText, source: t.source, found: true, sessionName: sName, sessionChars: sLength, excerpt: extractExcerptAt(rawLines, a.lineIndex) };
      }
      const windows: Array<{ startPos: number; endPos: number; lowLine: number; highLine: number }> = [];
      let prevPos = -1, prevLine = -1;
      for (const a of anchors) { if (a.pos > prevPos + 1) windows.push({ startPos: prevPos + 1, endPos: a.pos - 1, lowLine: prevLine, highLine: a.lineIndex }); prevPos = a.pos; prevLine = a.lineIndex; }
      if (prevPos + 1 <= sTargets.length - 1) windows.push({ startPos: prevPos + 1, endPos: sTargets.length - 1, lowLine: prevLine, highLine: Number.POSITIVE_INFINITY });

      for (const win of windows) {
        const groups = new Map<string, LocateTarget[]>();
        for (let pos = win.startPos; pos <= win.endPos; pos++) {
          if (anchorSet.has(pos)) continue;
          const t = sTargets[pos], cn = normWs(t.commandText), g = groups.get(cn) ?? []; g.push(t); groups.set(cn, g);
        }
        for (const grp of groups.values()) {
          const allCands = candidatesPerTargetSession[grp[0].slotIdx].get(sName) ?? [], winCands = allCands.filter((c) => c.lineIndex > win.lowLine && c.lineIndex < win.highLine);
          if (winCands.some((c) => c.kind === 'ambiguous')) {
            for (const t of grp) {
              resolvedExcerpts[t.slotIdx] = { ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}), stepSummary: t.stepSummary, commandText: t.commandText, source: t.source, found: false, ambiguous: true, sessionName: sName, sessionChars: sLength, missingNotice: AMBIGUOUS_STEP_MSG,
              };
            }
            continue;
          }
          if (winCands.length === grp.length && winCands.length > 0) {
            for (let j = 0; j < grp.length; j++) {
              const t = grp[j];
              resolvedExcerpts[t.slotIdx] = {
                ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}),
                stepSummary: t.stepSummary,
                commandText: t.commandText,
                source: t.source,
                found: true,
                sessionName: sName,
                sessionChars: sLength,
                excerpt: extractExcerptAt(rawLines, winCands[j].lineIndex),
              };
            }
            continue;
          }
          if (winCands.length === 0) {
            const beforeRetained =
              isTruncatedLen
              && win.lowLine === -1
              && allCands.length === 0;
            const notice = beforeRetained ? MISSING_STEP_TRUNCATION_MSG : MISSING_STEP_NOT_FOUND_MSG;
            for (const t of grp) {
              resolvedExcerpts[t.slotIdx] = {
                ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}),
                stepSummary: t.stepSummary,
                commandText: t.commandText,
                source: t.source,
                found: false,
                sessionName: sName,
                sessionChars: sLength,
                missingNotice: notice,
              };
            }
            continue;
          }
          for (const t of grp) {
            resolvedExcerpts[t.slotIdx] = {
              ...(t.stepIndex !== undefined ? { stepIndex: t.stepIndex } : {}),
              stepSummary: t.stepSummary,
              commandText: t.commandText,
              source: t.source,
              found: false,
              ambiguous: true,
              sessionName: sName,
              sessionChars: sLength,
              missingNotice: AMBIGUOUS_STEP_MSG,
            };
          }
        }
      }
    }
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
    let slice = cleanText;
    if (cleanText.length > INLINE_TAIL_CHARS) {
      const rawSlice = cleanText.slice(-INLINE_TAIL_CHARS);
      const nlIdx = rawSlice.indexOf('\n');
      slice = nlIdx >= 0 && nlIdx < rawSlice.length - 1 ? rawSlice.slice(nlIdx + 1) : rawSlice;
    }
    const prefixNote =
      cleanText.length > INLINE_TAIL_CHARS
        ? `[${primaryName}: showing decoded tail ${slice.length} / ${cleanText.length} chars] `
        : `[${primaryName}: ${cleanText.length} chars (raw ${primary.text.length} chars)] `;
    const candidateTail = `${prefixNote}\n${slice}`;
    inlineTail =
      candidateTail.length > INLINE_TAIL_CHARS
        ? candidateTail.slice(-INLINE_TAIL_CHARS)
        : candidateTail;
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
  const notExecuted = isRecord(matchedRow.not_executed) && typeof matchedRow.not_executed.reason === 'string' && matchedRow.not_executed.reason.trim()
    ? { reason: matchedRow.not_executed.reason, next_action: typeof matchedRow.not_executed.next_action === 'string' ? matchedRow.not_executed.next_action : '' } : undefined;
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

  return {
    round: params.round, verificationRun: typeof matchedJob.verification_run === 'string' ? matchedJob.verification_run : String(params.returnsIndex.run ?? ''),
    job: typeof matchedJob.job === 'string' ? matchedJob.job : '', verdict, ...(runnerVerdict ? { runnerVerdict } : {}), passReview,
    syntaxRejected, executionRefused, stepExcerpts, anomalyLines, inlineTail, logExcerpt,
    logFile: params.logPath ?? (typeof matchedRow.log === 'string' ? matchedRow.log : null),
    sessionFiles, sessionLengths, withheldNotes, errorSignatures, ...(notExecuted ? { notExecuted } : {}),
  };
}

const entryTextLength = (entry: { path: string; text: string }): number => entry.text.length;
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
    if (lineTrim === '供模型引用' || lineTrim.startsWith('供模型引用：') || lineTrim.startsWith('供模型引用:')) { markerLineIdx = i; continue; }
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
        remedy: typeof entry.remedy === 'string' ? entry.remedy.trim() : '',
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

function clipTextHeadTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 60) return text.slice(0, maxChars);
  const headLen = Math.floor(maxChars * 0.58), tailLen = Math.max(0, maxChars - headLen - 24);
  return `${text.slice(0, headLen)}\n... (${text.length - headLen - tailLen} chars omitted)\n${text.slice(text.length - tailLen)}`;
}

const clipTextTail = (text: string, maxChars: number): string => (text.length <= maxChars ? text : `... (${text.length - maxChars} leading chars omitted)\n${text.slice(text.length - maxChars)}`);

function renderAttributionLines(attr: PriorAttributionItem, heading: string): string[] {
  const lines: string[] = ['', heading, `- Note: ${UNCONFIRMED_HYPOTHESIS_NOTE}`, `- Source file: ${attr.sourceFile}`];
  if (attr.layer || attr.disposition) lines.push(`- Layer / disposition: ${[attr.layer, attr.disposition].filter(Boolean).join(' / ')}`);
  if (attr.judged) lines.push(...wrapProseLine('- Attribution conclusion (unconfirmed): ', attr.judged));
  if (attr.remedy) lines.push(...wrapProseLine('- Suggested next step: ', attr.remedy));
  for (const q of attr.evidenceQuotes) lines.push(`- Evidence quote: ${q}`);
  if (attr.defectCandidate) lines.push(`- Prior defect_candidate (unverified): expected=${attr.defectCandidate.expected}; actual=${attr.defectCandidate.actual}`);
  if (attr.authorConflict) lines.push(`- Prior author_conflict (unverified): author=${attr.authorConflict.author}; manual=${attr.authorConflict.manual}`);
  return lines;
}

export function renderPriorRoundsMarkdown(params: {
  caseRef: string; currentRound: number; rounds: readonly PriorRoundRecord[]; streak: StreakAnalysis; unrecordedAttribution?: PriorAttributionItem | null; maxChars?: number;
}): string {
  const ordered = [...params.rounds].sort((a, b) => a.round - b.round), latest = ordered.at(-1), budget = params.maxChars ?? MAX_PRIOR_HISTORY_CHARS;
  interface RenderState { inlineTailMode: 'full' | 'trim' | 'omit'; logMode: 'full' | 'trim' | 'omit'; excerptMaxChars: number | 'omit'; planMode: 'full' | 'compact' | 'omit'; keepHistoryFromIndex: number; gateLimit: number }
  const assemble = (state: RenderState): { text: string; omissions: string[] } => {
    const omissions: string[] = [], headerLines: string[] = [
      '## Prior rounds and recurring error history (this test case only, generated)',
      `- Current round: ${params.currentRound} (test-execution round limit ${params.streak.attemptLimit}, remaining rounds ${params.streak.remainingAttempts}${params.streak.finalAttempt ? '; final test-execution round' : ''})`,
    ];
    if (params.streak.consecutiveSameError >= 2) headerLines.push(`- Warning — recurring error: this test case hit the same error category ${params.streak.consecutiveSameError} rounds in a row (${params.streak.repeatedSignature ?? params.streak.repeatedCategory ?? 'unknown'}). Below are verbatim diffs and errors across rounds; judge independently.`);
    if (params.streak.varyFormRequired) headerLines.push('- Change approach: the same mechanical gate code recurred for two rounds or prior attribution is frozen—check manual command forms and prerequisites instead of minor tweaks.');

    const historyLines: string[] = [];
    if (ordered.length > 0) {
      historyLines.push('', '### Round-by-round changes and failure summary (this test case, chronological)');
      const startIdx = Math.min(state.keepHistoryFromIndex, ordered.length - 1);
      if (startIdx > 0) omissions.push(`earlier round summaries: ${ordered.slice(0, startIdx).map((r) => `round ${r.round}`).join(', ')} (${startIdx} round(s))`);
      for (let idx = startIdx; idx < ordered.length; idx++) {
        const r = ordered[idx], errLabel = r.errorSignatures.length ? r.errorSignatures.join('; ') : 'no error signature recorded';
        historyLines.push(`- Round ${r.round} (${r.planSource ? `plan ${r.planSource}` : 'no plan attached'}): errors ${errLabel}`);
        if (idx === startIdx && r.plan) {
          const entries = r.plan.isBlocks ? r.plan.blocks.map((b) => b.summary) : r.plan.steps.map((s) => s.summary);
          for (const line of entries.slice(0, 12)) historyLines.push(`  · initial step ${line}`);
          if (entries.length > 12) historyLines.push(`  · ... (${entries.length} steps total, first 12 shown)`);
          for (const exp of r.plan.expects.slice(0, 8)) historyLines.push(`  · initial expect ${exp.summary}`);
        } else {
          const diff = params.streak.roundChanges.find((d) => d.toRound === r.round);
          if (diff) for (const line of diff.lines) historyLines.push(`  ${line}`);
          else if (r.plan) historyLines.push(`  · plan summary: handling=${r.plan.handling}, ${r.plan.isBlocks ? r.plan.blocks.length + ' block(s)' : r.plan.steps.length + ' step(s)'}, ${r.plan.expects.length} expect(s)`);
        }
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
        }
      }
    }

    const planLines: string[] = [];
    if (latest?.plan) {
      const plan = latest.plan, list = plan.isBlocks ? plan.blocks.map((b) => b.summary) : plan.steps.map((s) => s.summary);
      const fullPlanLines = [
        '', `### Previous round (round ${latest.round}) full plan summary`,
        `- handling: ${plan.handling}${plan.text ? `; note: ${plan.text}` : ''}; replacements=${plan.replacementsCount}`,
        plan.isBlocks ? '- Blocks (blocks):' : '- Steps (steps):', ...(list.length ? list.map((l) => `  ${l}`) : ['  (no steps)']),
        '- Assertions / expectations (expects):', ...(plan.expects.length ? plan.expects.map((e) => `  ${e.summary}`) : ['  (no expects)']),
      ];
      if (state.planMode === 'omit') omissions.push(`previous round full plan summary (${fullPlanLines.join('\n').length} chars)`);
      else if (state.planMode === 'compact') {
        const keptSteps = list.slice(0, 8), keptExpects = plan.expects.slice(0, 5);
        planLines.push('', `### Previous round (round ${latest.round}) plan summary (compact)`, `- handling: ${plan.handling}; ${list.length} item(s), ${plan.expects.length} expect(s)`,
          ...keptSteps.map((l) => `  ${l}`), ...(list.length > keptSteps.length ? [`  ... (${list.length - keptSteps.length} more omitted)`] : []),
          ...keptExpects.map((e) => `  ${e.summary}`), ...(plan.expects.length > keptExpects.length ? [`  ... (${plan.expects.length - keptExpects.length} more expects omitted)`] : []));
        const origChars = fullPlanLines.join('\n').length, keptChars = planLines.join('\n').length;
        if (origChars > keptChars) omissions.push(`previous round steps/expects (${origChars} -> ${keptChars} chars, omitted ${origChars - keptChars})`);
      } else planLines.push(...fullPlanLines);
    }

    const deviceLines: string[] = [];
    if (latest?.deviceEvidence) {
      const dev = latest.deviceEvidence;
      deviceLines.push('', `### Previous round (round ${latest.round}) test-execution returns and verbatim step outputs`,
        `- index.json result: run=${dev.verificationRun}, job=${dev.job}, verdict=${dev.verdict}${dev.runnerVerdict ? `, runner_verdict=${dev.runnerVerdict}` : ''}${dev.logFile ? `, log=${dev.logFile}` : ''}`,
        ...(dev.notExecuted ? [`- Not executed on device (does not count as a test-execution round): ${dev.notExecuted.reason}${dev.notExecuted.next_action ? `. Next: ${dev.notExecuted.next_action}` : ''}`] : []),
        `- Evidence boundary: ${MISSING_EVIDENCE_CAVEAT}`, ...(dev.passReview ? [`- pass_review downgrade basis: ${dev.passReview.where} -> ${dev.passReview.line}`] : []));
      if (Object.keys(dev.sessionLengths).length > 0) deviceLines.push(`- Saved session lengths: ${Object.entries(dev.sessionLengths).map(([n, c]) => `${n}: ${c} chars`).join(', ')}`);
      if (dev.syntaxRejected.length > 0) deviceLines.push('- Syntax rejections (syntax_rejected):', ...dev.syntaxRejected.map((sr) => `  · [${sr.session ?? 'unknown session'}] ${sr.prompt ?? '(unknown prompt)'} ${sr.command}${sr.token ? ` (caret at: ${sr.token})` : ''}${runnerNote(sr)}`));
      if (dev.executionRefused.length > 0) deviceLines.push('- Execution refusals (execution_refused):', ...dev.executionRefused.map((er) => `  · [${er.session ?? 'unknown session'}] ${er.prompt} ${er.command}${er.echo_cut ? ' [long command echo cut by terminal redraw]' : ''}${runnerNote(er)} => ${er.reply.join(' | ')}`));
      if (dev.anomalyLines.length > 0) deviceLines.push('- Key anomaly lines (up to 5):', ...dev.anomalyLines.map((l) => `  · ${l}`));
      if (dev.stepExcerpts.length > 0) {
        deviceLines.push('- Verbatim session excerpts per key step/command (distinguishing steps before the part that was returned, ambiguous location, and not found):');
        let excerptOmittedChars = 0, excerptTrimmedCount = 0;
        for (const step of dev.stepExcerpts) {
          const hdr = step.stepIndex !== undefined ? `Step ${step.stepIndex}` : step.source;
          if (step.found && step.excerpt) {
            if (state.excerptMaxChars === 'omit') { excerptOmittedChars += step.excerpt.length; excerptTrimmedCount++; deviceLines.push(`  · ${hdr} \`${step.commandText}\` (from ${step.sessionName}): omitted ${step.excerpt.length} chars`); }
            else if (step.excerpt.length > state.excerptMaxChars) { const c = clipTextHeadTail(step.excerpt, state.excerptMaxChars); excerptOmittedChars += step.excerpt.length - c.length; excerptTrimmedCount++; deviceLines.push(`  · ${hdr} \`${step.commandText}\` (from ${step.sessionName}):`, '```text', c, '```'); }
            else deviceLines.push(`  · ${hdr} \`${step.commandText}\` (from ${step.sessionName}):`, '```text', step.excerpt, '```');
          } else deviceLines.push(`  · ${hdr} \`${step.commandText}\`: ${step.missingNotice ?? MISSING_STEP_NOT_FOUND_MSG}`);
        }
        if (excerptOmittedChars > 0) omissions.push(`key step verbatim excerpts (${excerptTrimmedCount} step(s), omitted ${excerptOmittedChars} chars)`);
      }
    const pushClipped = (label: string, text: string, mode: 'full' | 'trim' | 'omit', limit: number, headingLine: string) => {
      if (!text) return;
      if (mode === 'omit') { omissions.push(`${label} (${text.length} chars)`); return; }
      const c = mode === 'trim' && text.length > limit ? clipTextTail(text, limit) : text;
      if (c !== text) omissions.push(`${label} (${text.length} -> ${c.length} chars)`);
      deviceLines.push(headingLine, '```text', c, '```');
    };
    pushClipped('previous round log.txt excerpt', dev.logExcerpt, state.logMode, 1500, '- log.txt excerpt:');
    pushClipped('device session tail excerpt', dev.inlineTail, state.inlineTailMode, 1200, '- Device session tail excerpt (context only):');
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

  const attrLines: string[] = [];
  if (latest?.attribution) {
    const a = latest.attribution, h = a.roundRecorded !== false && a.round !== null ? `### Previous round (round ${a.round}) failure attribution (confidence: "${a.confidence}", unconfirmed hypothesis)` : `### Latest failure attribution (round unrecorded) (confidence: "${a.confidence}", unconfirmed hypothesis)`;
    attrLines.push(...renderAttributionLines(a, h));
  }
  if (params.unrecordedAttribution && !(latest?.attribution && latest.attribution.sourceFile === params.unrecordedAttribution.sourceFile && latest.attribution.judged === params.unrecordedAttribution.judged)) {
    attrLines.push(...renderAttributionLines(params.unrecordedAttribution, `### Latest failure attribution (round unrecorded) (confidence: "${params.unrecordedAttribution.confidence}", unconfirmed hypothesis)`));
  }
  const allLines = [...headerLines, ...historyLines, ...planLines, ...deviceLines, ...gateLines, ...attrLines];
  if (omissions.length > 0) allLines.push('', `### History context budget and omissions disclosure (cap ${budget} chars)`, '- Budget reached; trimmed lower-priority raw text in fixed order (key errors, mechanical gate refusals, and unconfirmed attribution preserved):', ...omissions.map((o) => `- Omitted/trimmed: ${o}`));
  return { text: allLines.join('\n'), omissions };
  };

  const state: RenderState = { inlineTailMode: 'full', logMode: 'full', excerptMaxChars: Number.POSITIVE_INFINITY, planMode: 'full', keepHistoryFromIndex: 0, gateLimit: Number.POSITIVE_INFINITY };
  let rendered = assemble(state);
  if (budget <= 0 || rendered.text.length <= budget) return rendered.text;
  const steps: Array<() => void> = [
    () => { state.inlineTailMode = 'trim'; }, () => { state.inlineTailMode = 'omit'; }, () => { state.logMode = 'trim'; }, () => { state.logMode = 'omit'; },
    () => { state.excerptMaxChars = 600; }, () => { state.excerptMaxChars = 240; }, () => { state.excerptMaxChars = 'omit'; },
    () => { state.planMode = 'compact'; }, () => { state.planMode = 'omit'; },
    ...ordered.slice(0, Math.max(0, ordered.length - 1)).map((_, idx) => () => { state.keepHistoryFromIndex = Math.max(state.keepHistoryFromIndex, idx + 1); }),
    () => { state.gateLimit = 5; }, () => { state.gateLimit = 2; },
  ];
  for (const applyStep of steps) { applyStep(); rendered = assemble(state); if (rendered.text.length <= budget) return rendered.text; }
  const marker = `\n... (reached ${budget}-char budget; truncated ${Math.max(0, rendered.text.length - budget + 48)} chars)`;
  return `${rendered.text.slice(0, Math.max(0, budget - marker.length))}${marker}`;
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

export function findRepeatedDeviceRejection(planRaw: unknown, priorRejections: readonly PriorDeviceRejection[]): RepeatedDeviceRejection | null {
  if (!priorRejections.length) return null;
  const cmds = extractPlanCommandItems(planRaw).filter((item) => !item.cleanup);
  for (const item of cmds) {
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
    if (hit) return { ...hit, ...(item.object && item.method ? { via: { object: item.object, method: item.method } } : {}) };
  }
  return null;
}

/**
 * The access levels (`CLI_LEVEL_*`) the locked command tree gives a command: those of the signatures of the deepest entry whose words the command begins
 * with. None where the tree does not know the command.
 */
export function commandLevels(tree: LockedTree, command: string): string[] {
  const tokens = commandTokens(command);
  const selected = tokens ? selectedCatalog(tree, { base: '/commands', lines: [command] }, { allowMissingSignatures: true }) : null;
  if (!tokens || !selected || !('entries' in selected)) return [];
  const fits = selected.entries.filter((entry) => (entry.words as string[]).every((word, at) => tokens[at]?.value === word && !tokens[at]!.quoted));
  const deepest = Math.max(0, ...fits.map((entry) => (entry.words as string[]).length));
  const levels = new Set<string>();
  for (const entry of fits) if ((entry.words as string[]).length === deepest) for (const signature of entry.signatures as unknown[]) if (isRecord(signature) && isRecord(signature.access) && typeof signature.access.name === 'string') levels.add(signature.access.name);
  return [...levels];
}

/** The call the gate names: the one of the plan, when the rejection is known to have been of that call. */
const namedCall = (hit: RepeatedDeviceRejection): string | null => (hit.sent_through?.length && hit.via ? `${hit.via.object}.${hit.via.method}` : null);

/** What the writer is told when its plan sends again a command the device rejected through the same call (model-facing). */
export function repeatedRejectionNote(hit: RepeatedDeviceRejection, levels: readonly string[]): string {
  const call = namedCall(hit);
  return [
    `Round ${hit.round}: the device rejected "${hit.command}"${call ? ` sent through ${call}` : ''} (device reply: ${hit.device_reply})`,
    ...(levels.length ? [`The command tree lists the command at level ${levels.join(' / ')}`] : []),
    `This plan sends it ${call ? `through ${call} ` : ''}again`,
  ].join('. ');
}

/** The same fact for the person who reads why the case stopped. */
export function repeatedRejectionReason(hit: RepeatedDeviceRejection, levels: readonly string[]): string {
  const call = namedCall(hit), level = levels.length ? `；命令树里它的级别是 ${levels.join('、')}` : '';
  return call
    ? `重复第 ${hit.round} 轮已遭设备拒收的命令“${hit.command}”，仍经 ${call} 下发（设备回复：${hit.device_reply}）${level}；命令和下发方法都没有改，禁止直接重发`
    : `重复第 ${hit.round} 轮已遭设备拒收的命令“${hit.command}”（设备回复：${hit.device_reply}）${level}；禁止未改写命令直接重发`;
}
