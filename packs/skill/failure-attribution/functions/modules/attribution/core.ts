import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { ATTRIBUTION, isAttribution, labelOf, type Attribution, type CallErrorCategory } from './vocabulary.ts';

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TOKEN = /[\x21\x23-\x26\x28-\x5b\x5d-\x5f\x61-\x7e]+/g;
const LONG_NAME_CHARS = 64, NAME_EDGE_CHARS = 16;
const NAME_OPENING = /^[(\[{<,;:!?]+/, NAME_CLOSING = /[)\]}>,;:!?]+$/, NAME_DOTS = /\.+$/;
export const NOTE_MAX = 4000;
const REPLY_LINES = 6, REPLY_CHARS = 400, CONFLICT_MIN_QUOTE = 4;
const NOTE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FAILING_SOURCE = /^>\s{3,}\S/, EXCEPTION_TEXT = /^E\s{3,}\S/, STEP_LINE = /^#{2,}\s+step(\d+):/;
const PROMPT_LOOKBACK = 8;

export const MAX_ROUNDS = 3;
export type Ieee1044AnomalyCode =
  | 'IEEE1044.SPEC.INCOMPLETE_INFO'
  | 'IEEE1044.SPEC.DEFECT_CONFLICT'
  | 'IEEE1044.PRODUCER.LOGIC_OR_SYNTAX'
  | 'IEEE1044.INFRA.TRANSIENT_FAULT'
  | 'IEEE1044.SUT.BEHAVIOR_ANOMALY'
  | 'IEEE1044.INVESTIGATION.OPEN';

/** Closed IEEE Std 1044-2009 internal classification mapped 1-to-1 from V04 attribution codes. */
export const ATTRIBUTION_TO_IEEE1044 = {
  data_gap: 'IEEE1044.SPEC.INCOMPLETE_INFO',
  author_input: 'IEEE1044.SPEC.DEFECT_CONFLICT',
  producer_error: 'IEEE1044.PRODUCER.LOGIC_OR_SYNTAX',
  transient: 'IEEE1044.INFRA.TRANSIENT_FAULT',
  target_side: 'IEEE1044.SUT.BEHAVIOR_ANOMALY',
  unattributed: 'IEEE1044.INVESTIGATION.OPEN',
} as const satisfies Record<Attribution, Ieee1044AnomalyCode>;

export const anomalyCodeForAttribution = (code: Attribution): Ieee1044AnomalyCode => ATTRIBUTION_TO_IEEE1044[code];
export const LOG_STAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\s+/;
// The prompt a typed line begins with, read by its shape and not by any name: a host name, or a bracketed group (a build may
// write the device's role beside the name, "[name:Standalone Mode]"), then an optional mode in parentheses, then "#" or ">";
// or what a Linux host shows of itself, "root@name:/directory#". The directory may be a word the gateway put there, "<user-home>".
// A reply line that merely holds a "#" (a transfer tool's "(#0)") is no typed line: it does not begin with any of these forms.
export const LEADING_PROMPT = /^((?:\[[^\]\r\n]{1,48}\]|[A-Za-z][A-Za-z0-9_.-]{0,20})(?:\([A-Za-z0-9_\- ]+\))?[#>]|[a-z_][a-z0-9_-]{0,31}@[A-Za-z0-9][A-Za-z0-9_.-]{0,62}:[^#\r\n]{0,120}#)/;

export interface RowAudit { where: string; line: string }
export interface RunnerAbort { step: number | null }
export interface LongName { chars: number; in: 'command' | 'reply'; head: string; tail: string; final_dot?: true }
export interface SyntaxRejection { command: string; token?: string; prompt?: string; names?: LongName[] }
export interface ExecutionRefusal { command: string; prompt: string; reply: string[]; echo_cut?: true; names?: LongName[] }
/** `in_force`: what the device printed that shows that the function under test took effect in this run; null where the analysis names nothing of the kind. An analysis made before it was asked for has no such field. */
export interface DefectCandidate { repro: string; expected: string; actual: string; in_force?: string | null }
export interface AuthorConflict { author: string; manual: string; reference: string }
/** `root_cause`: the one sentence the reports show of the case. `cause`: how the device answered, for whoever writes the next plan. */
export interface CaseNote { attribution?: Attribution; absent?: true; judged: string; remedy: string; cause?: string; root_cause?: string; round?: number; evidence?: string; defect_candidate?: DefectCandidate; author_conflict?: AuthorConflict }
export interface Notes { round?: number; batch?: string; cases: Record<string, CaseNote> }
export interface ConflictGround { authored: Readonly<Record<string, readonly string[]>>; statements: ReadonlyMap<string, string>; unavailable?: ReadonlyMap<string, string> }
export type AttributionAudience = 'model' | 'user';
export interface ReadNotesOptions { guideHint?: string; nextHint?: string; audience?: AttributionAudience }
export interface EvidenceProblemsOptions { audience?: AttributionAudience }

const CATEGORY_TEXT: Record<CallErrorCategory, string> = {
  invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable',
};

export class AttributionCallError extends Error {
  readonly category: CallErrorCategory;
  readonly fact: string;
  readonly next_action: string;
  constructor(category: CallErrorCategory, fact: string, next_action: string, audience: AttributionAudience = 'model') {
    super(formatAttributionCallError(category, fact, next_action, audience));
    this.category = category;
    this.fact = fact;
    this.next_action = next_action;
  }
}

export function formatAttributionCallError(category: CallErrorCategory, fact: string, nextAction: string, audience: AttributionAudience = 'model'): string {
  const f = fact.trim().replace(/[。.]+$/u, ''), n = nextAction.trim().replace(/[。.]+$/u, '');
  return audience === 'user' ? `${labelOf('call_error_category', category)}：${f}。下一步：${n}。` : `${CATEGORY_TEXT[category]}: ${f}. Next: ${n}.`;
}

function failCall(category: CallErrorCategory, fact: string, next: string, audience: AttributionAudience = 'user'): never {
  throw new AttributionCallError(category, fact, next, audience);
}

// A normal CRLF has the LF display spelling. Keep a run of CRs before LF intact: reading and later
// checking the note must not turn a second CR into part of another CRLF and discard it.
const quoteText = (text: string): string => text.replace(/(?<!\r)\r\n/g, '\n');

export const quoteMatches = (fragment: string, quote: string): boolean =>
  typeof fragment === 'string' && typeof quote === 'string' && quote.isWellFormed() && /[^\p{White_Space}]/u.test(quote) && fragment.includes(quote);

export const deviceQuoteMatches = (fragment: string, quote: string): boolean => quoteMatches(quoteText(fragment), quoteText(quote));

/**
 * The reference a conflict names: that of an entry of the manual, or that of a specification, which is the digest of its bytes. The material prints an entry with its file, its line
 * and its source around the reference, and the whole of that line is often handed back: of 199 real claims 109 had such words with them. Where the words hold one reference, that is the one.
 */
const TREE_REFERENCE = /tree:\S+?@[0-9a-f]{64}/g, SPECIFICATION_REFERENCE = /src:[0-9a-f]{64}(?![0-9a-f])/g;
export function conflictReference(words: string): string {
  const named = new Set(words.match(TREE_REFERENCE) ?? words.match(SPECIFICATION_REFERENCE) ?? []);
  return named.size === 1 ? [...named][0]! : words;
}
/** Whether the second quote of a conflict is of a specification and not of the manual. */
export const quotesSpecification = (reference: string): boolean => /^src:[0-9a-f]{64}$/.test(reference);

/**
 * Whether a sentence of the manual speaks of "this command" without anything that says which one. An entry on the node of a command (/commands/<words>)
 * is that command's; a paragraph of a chapter may stand under any of the commands the chapter describes, and one quoted for another
 * command had a case left out that the manual does not speak of (2026-12-22). What a passage of a specification speaks of is told by its place in the file.
 */
const THIS_COMMAND = /[该此本]命令/, NAMED_COMMAND = /[“"「*`][A-Za-z][^”"」*`]*[”"」*`]/;
export function commandLeftUnnamed(reference: string, statement: string, quote: string): boolean {
  if (/^tree:[0-9a-f]{64}\/commands\//.test(reference) || quotesSpecification(reference) || !THIS_COMMAND.test(quote)) return false;
  return !NAMED_COMMAND.test(statement.slice(0, statement.search(THIS_COMMAND)));
}

export const tokensOf = (text: string): Array<{ token: string; index: number }> =>
  [...text.matchAll(TOKEN)].map((m) => ({ token: m[0], index: m.index! }));

export function failureLine(texts: Readonly<Record<string, string>>, markers: readonly string[], assertions: readonly string[]): RowAudit | null {
  for (const [where, text] of Object.entries(texts)) {
    for (const raw of text.replace(/\r/g, '').split('\n')) {
      const line = raw.trim();
      if (!line || !markers.some((m) => line.includes(m)) || STEP_LINE.test(line.replace(LOG_STAMP, '')) || assertions.some((a) => a.length > 0 && line.includes(a))) continue;
      return { where, line };
    }
  }
  return null;
}

export function runnerAbort(log: string): RunnerAbort | null {
  const lines = log.replace(/\r/g, '').split('\n').map((l) => l.replace(LOG_STAMP, ''));
  const exception = lines.findIndex((l) => EXCEPTION_TEXT.test(l));
  if (exception < 0) return null;
  const source = lines.findLastIndex((l, i) => i < exception && FAILING_SOURCE.test(l));
  if (source < 0) return null;
  for (let i = source - 1; i >= 0; i--) { const m = STEP_LINE.exec(lines[i]!); if (m) return { step: Number(m[1]) }; }
  return { step: null };
}

function nameWithin(token: string): { name: string; finalDot: boolean } {
  let name = token.replace(NAME_OPENING, ''), finalDot = false;
  for (;;) {
    const closed = name.replace(NAME_CLOSING, ''), undotted = closed.replace(NAME_DOTS, '');
    if (undotted.length === name.length) return { name, finalDot };
    if (undotted.length !== closed.length) finalDot = true;
    name = undotted;
  }
}

export function longNames(command: string, reply: readonly string[] = []): LongName[] {
  const found = new Map<string, LongName>();
  const take = (text: string, place: LongName['in']) => {
    for (const { token } of tokensOf(text)) {
      const { name, finalDot } = nameWithin(token);
      if (name.length < LONG_NAME_CHARS) continue;
      const key = `${place}\0${name}`, known = found.get(key);
      if (known) { if (finalDot) known.final_dot = true; continue; }
      found.set(key, { chars: name.length, in: place, head: name.slice(0, NAME_EDGE_CHARS), tail: name.slice(-NAME_EDGE_CHARS), ...(finalDot ? { final_dot: true as const } : {}) });
    }
  };
  take(command, 'command');
  for (const line of reply) take(line, 'reply');
  return [...found.values()];
}

const isCaretLine = (line: string): boolean => { const s = line.trim(); return s === '^' || (s.length <= 3 && s.includes('^')); };
function wordAt(line: string, column: number): string | null {
  const words = [...line.matchAll(/\S+/g)];
  return (words.find((w) => w.index! <= column && column < w.index! + w[0].length) ?? words.find((w) => w.index! > column))?.[0] ?? null;
}

export function syntaxRejections(session: string): SyntaxRejection[] {
  const lines = session.replace(/\r/g, '').split('\n'), found: SyntaxRejection[] = [], seen = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    if (!isCaretLine(lines[i]!) || !lines[i - 1]!.trim()) continue;
    const above = lines[i - 1]!, prompted = LEADING_PROMPT.exec(above);
    const rejection: SyntaxRejection = { command: (prompted ? above.slice(prompted[1].length) : above).trim() };
    if (!rejection.command) continue;
    if (prompted) rejection.prompt = prompted[1];
    else {
      const word = wordAt(above, lines[i]!.indexOf('^'));
      if (word) rejection.token = word;
      for (let j = i - 2; j >= 0 && j >= i - PROMPT_LOOKBACK; j--) {
        const typed = LEADING_PROMPT.exec(lines[j]!);
        if (typed && lines[j]!.slice(typed[1].length).trim() === rejection.command) { rejection.prompt = typed[1]; break; }
      }
    }
    const names = longNames(rejection.command);
    if (names.length) rejection.names = names;
    const key = JSON.stringify([rejection.command, rejection.token ?? null, rejection.prompt ?? null]);
    if (!seen.has(key)) { seen.add(key); found.push(rejection); }
  }
  return found;
}

export function executionRefusals(session: string, markers: readonly string[]): ExecutionRefusal[] {
  if (!markers.length) return [];
  const lines = session.replace(/\r/g, '').split('\n'), found: ExecutionRefusal[] = [], seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const typed = LEADING_PROMPT.exec(lines[i]!);
    if (!typed) continue;
    const echoed = lines[i]!.slice(typed[1].length), control = echoed.search(/[\u0000-\u001f\u007f]/);
    const command = (control < 0 ? echoed : echoed.slice(0, control)).trim();
    if (!command) continue;
    const reply: string[] = [], said: string[] = [];
    let markerHit = false;
    for (let j = i + 1; j < lines.length && !LEADING_PROMPT.test(lines[j]!); j++) {
      const line = lines[j]!.trim();
      if (!line) continue;
      said.push(line);
      reply.push(line.length > REPLY_CHARS ? line.slice(0, REPLY_CHARS) + '…' : line);
      if (markers.some((m) => line.includes(m))) { markerHit = true; break; }
    }
    if (!markerHit) continue;
    const trimmedReply = reply.slice(-REPLY_LINES), names = longNames(command, said.slice(-REPLY_LINES));
    const refusal: ExecutionRefusal = { command, prompt: typed[1], reply: trimmedReply, ...(control < 0 ? {} : { echo_cut: true as const }), ...(names.length ? { names } : {}) };
    const key = JSON.stringify([refusal.command, refusal.prompt, refusal.reply]);
    if (!seen.has(key)) { seen.add(key); found.push(refusal); }
  }
  return found;
}

export const ranJob = <T extends { rows?: unknown }>(jobs: readonly T[]): T | undefined => jobs.filter((j) => Array.isArray(j.rows) && j.rows.length > 0).at(-1);
export function ranRows(index: unknown): Record<string, unknown>[] | null {
  const ran = ranJob(isRecord(index) && Array.isArray(index.jobs) ? index.jobs.filter(isRecord) : []);
  return ran ? (ran.rows as unknown[]).filter(isRecord) : null;
}

export async function deviceOutputs(returnsDir: string, autoid: string): Promise<string[]> {
  let index: unknown = null;
  try { index = JSON.parse(await readFile(join(returnsDir, 'index.json'), 'utf8')); } catch { return []; }
  const row = ranRows(index)?.find((c) => String(c.item) === autoid);
  if (!row) return [];
  const root = resolve(returnsDir), names = [row.log, ...(isRecord(row.sessions) ? Object.values(row.sessions) : [])].filter((n): n is string => typeof n === 'string' && n !== '');
  const texts: string[] = [];
  for (const name of names) {
    const file = resolve(root, name);
    if (isAbsolute(name) || !(file === root || file.startsWith(root + sep))) continue;
    const t = await readFile(file, 'utf8').catch(() => null);
    if (t !== null) texts.push(t);
  }
  return texts;
}

export function readNotes(value: unknown, undelivered: string[], opts: ReadNotesOptions = {}): Notes {
  const audience: AttributionAudience = opts.audience ?? 'user';
  const model = audience === 'model';
  const guideHint = opts.guideHint ?? (model ? 'the analysis tool specification' : '分析工具说明');
  const nextHint = opts.nextHint ?? (model ? 'Fix the notes JSON to match the schema and retry' : '请按分析说明提供模型说明文件并保留原句');
  function fail(category: CallErrorCategory, fact: string, next: string): never {
    failCall(category, fact, next, audience);
  }
  if (!isRecord(value) || !isRecord(value.cases) || Object.keys(value).some((k) => k !== 'cases' && k !== 'batch' && k !== 'round')) {
    return fail('invalid_parameters', model ? `Notes must be an object with cases (and optional batch, round); see ${guideHint}` : `说明文件请按测试用例分别写结论、下一步和设备输出，格式见${guideHint}`, nextHint);
  }
  const rawCases = value.cases;
  const parseRound = (v: unknown, where: string): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
      return fail(
        'invalid_parameters',
        model ? `${where}.round must be a positive integer (>= 1)` : `${where} 的轮次（round）须是大于等于 1 的整数`,
        model ? 'Omit round if never executed on a device, or pass the positive integer round number' : '没有到过设备的条目不写 round，有测试执行记录时填写对应的正整数轮次',
      );
    }
    return v;
  };
  const readText = (v: unknown, where: string, deviceOutput = false): string => {
    const given = typeof v === 'string' ? v : '';
    // Edge CRs do not count toward the length limit. Try a trailing run only at its first CR so an
    // interior run is not searched again from each character.
    const said = deviceOutput ? quoteText(given).replace(/^\r+|(?<!\r)\r+$/g, '') : given.replace(/\r/g, '');
    if (!said.trim()) return fail('invalid_parameters', model ? `${where} is empty` : `${where}没有写`, nextHint);
    if (said.length > NOTE_MAX) {
      return fail(
        'invalid_parameters',
        model ? `${where} has ${said.length} characters (limit: ${NOTE_MAX})` : `${where}有 ${said.length} 字，上限 ${NOTE_MAX} 字`,
        model ? 'Keep only the relevant excerpt verbatim within the character limit' : '请只引用说明问题的那一段原文',
      );
    }
    const control = given.search(NOTE_CONTROL);
    if (control >= 0) {
      const code = given.charCodeAt(control).toString(16).toUpperCase().padStart(4, '0');
      return fail(
        'invalid_parameters',
        model ? `${where} contains control character U+${code} at offset ${control + 1} (only newlines and tabs are allowed)` : `${where}的第 ${control + 1} 个字符是控制字符 U+${code}，这里只能有换行和制表符`,
        model ? 'Remove that control character and retry; preserve tabs verbatim in device excerpts' : '去掉该控制字符后重试（制表符按原样保留）',
      );
    }
    return said.trim();
  };
  // Either cause is kept on one line: a line break in it is written as a space. It is not held to 200 characters and one line any more:
  // a conclusion was refused for a longer sentence, and the whole analysis was made again for it (2026-12-16: seven of the first 21).
  // The length every field of a note may have applies to it as to the others.
  const oneLine = (v: unknown, where: string): string => readText(v, where).replace(/\s*\n\s*/g, ' ');
  const keys = Object.keys(rawCases), missing = undelivered.filter((a) => !keys.includes(a)), extra = keys.filter((a) => !undelivered.includes(a));
  if (extra.length) {
    return fail(
      'invalid_parameters',
      model
        ? `cases keys must cover only undelivered items${missing.length ? ` (missing: ${missing.join(', ')})` : ''}${extra.length ? ` (unexpected: ${extra.join(', ')})` : ''}`
        : `说明要恰好覆盖没有交付的用例：${missing.length ? `缺 ${missing.join('、')}` : ''}${missing.length && extra.length ? '；' : ''}${extra.length ? `多了 ${extra.join('、')}（交付的用例不写说明）` : ''}`,
      nextHint,
    );
  }
  const cases: Record<string, CaseNote> = {};
  for (const autoid of undelivered) {
    const note = rawCases[autoid];
    if (note === undefined) { cases[autoid] = { judged: '尚未提供模型说明', remedy: '尚未提供模型建议', absent: true }; continue; }
    if (!isRecord(note) || Object.keys(note).some((k) => !['judged', 'remedy', 'cause', 'root_cause', 'round', 'evidence', 'defect_candidate', 'author_conflict', 'attribution'].includes(k))) {
      fail(
        'invalid_parameters',
        model ? `cases.${autoid} only allows keys: judged, remedy, cause, root_cause, round, evidence, defect_candidate, author_conflict, attribution` : `用例 ${autoid} 的说明请只写结论、下一步、可选的一句话原因 cause、可选的根本原因 root_cause、可选轮次 round、设备输出，以及判断设备问题或测试用例问题所需的原文`,
        nextHint,
      );
    }
    // The refusal names what was received and every value allowed: a cause written as its label is corrected in one try.
    if (note.attribution !== undefined && !isAttribution(note.attribution)) {
      fail(
        'invalid_parameters',
        model
          ? `cases.${autoid}.attribution received "${String(note.attribution).slice(0, 40)}"; allowed codes: ${ATTRIBUTION.join(', ')}`
          : `用例 ${autoid} 的 attribution 收到“${String(note.attribution).slice(0, 40)}”，不是已登记的原因代码；可用的代码：${ATTRIBUTION.map((code) => `${code}（${labelOf('attribution', code)}）`).join('、')}`,
        model ? 'Set attribution to one of the allowed codes above, or omit it if uncertain' : '把 attribution 改成上面的一个代码后重新提交；拿不准时不写这一项',
      );
    }
    const candidate = note.defect_candidate, conflict = note.author_conflict;
    if (candidate !== undefined && (!isRecord(candidate) || Object.keys(candidate).filter((key) => key !== 'in_force').sort().join() !== 'actual,expected,repro')) {
      fail(
        'invalid_parameters',
        model ? `cases.${autoid}.defect_candidate must contain exactly: repro, expected, actual, and in_force where it is known` : `用例 ${autoid} 判断设备的问题时，请只写复现步骤、测试用例预期结果原句和设备输出三项，有的话再写证明功能起了作用的设备输出`,
        nextHint,
      );
    }
    if (conflict !== undefined && (!isRecord(conflict) || Object.keys(conflict).sort().join() !== 'author,manual,reference')) {
      fail(
        'invalid_parameters',
        model ? `cases.${autoid}.author_conflict must contain exactly: author, manual, reference` : `用例 ${autoid} 判断测试用例的问题时，请只写测试用例原句、手册或规格书的原话和它的引用三项`,
        nextHint,
      );
    }
    if (candidate !== undefined && conflict !== undefined) {
      fail(
        'invalid_parameters',
        model ? `cases.${autoid} cannot set both defect_candidate and author_conflict` : `用例 ${autoid} 不能同时判断为设备的问题和测试用例的问题；手册排除这个取值时请检查测试用例，手册支持这个取值时请检查设备输出`,
        nextHint,
      );
    }
    cases[autoid] = {
      judged: readText(note.judged, model ? `cases.${autoid}.judged` : `用例 ${autoid} 的结论`),
      remedy: readText(note.remedy, model ? `cases.${autoid}.remedy` : `用例 ${autoid} 的下一步`),
      ...(isAttribution(note.attribution) ? { attribution: note.attribution } : {}),
      ...(note.cause === undefined ? {} : { cause: oneLine(note.cause, model ? `cases.${autoid}.cause` : `用例 ${autoid} 的一句话原因`) }),
      ...(note.root_cause === undefined ? {} : { root_cause: oneLine(note.root_cause, model ? `cases.${autoid}.root_cause` : `用例 ${autoid} 的根本原因`) }),
      ...(note.round === undefined ? {} : { round: parseRound(note.round, model ? `cases.${autoid}` : `用例 ${autoid}`) }),
      ...(note.evidence === undefined ? {} : { evidence: readText(note.evidence, model ? `cases.${autoid}.evidence` : `用例 ${autoid} 的设备输出`, true) }),
      ...(isRecord(candidate) ? { defect_candidate: { repro: readText(candidate.repro, model ? `cases.${autoid}.defect_candidate.repro` : `用例 ${autoid} 的复现步骤`), expected: readText(candidate.expected, model ? `cases.${autoid}.defect_candidate.expected` : `用例 ${autoid} 的预期结果原句`), actual: readText(candidate.actual, model ? `cases.${autoid}.defect_candidate.actual` : `用例 ${autoid} 的设备输出`, true), ...(candidate.in_force === undefined ? {} : { in_force: candidate.in_force === null ? null : readText(candidate.in_force, model ? `cases.${autoid}.defect_candidate.in_force` : `用例 ${autoid} 证明功能起了作用的设备输出`, true) }) } } : {}),
      ...(isRecord(conflict) ? { author_conflict: { author: readText(conflict.author, model ? `cases.${autoid}.author_conflict.author` : `用例 ${autoid} 的测试用例原句`), manual: readText(conflict.manual, model ? `cases.${autoid}.author_conflict.manual` : `用例 ${autoid} 的手册原话`), reference: conflictReference(readText(conflict.reference, model ? `cases.${autoid}.author_conflict.reference` : `用例 ${autoid} 对应的手册`)) } } : {}),
    };
  }
  return {
    ...(value.round === undefined ? {} : { round: parseRound(value.round, model ? 'notes' : '说明文件') }),
    ...(value.batch === undefined ? {} : { batch: readText(value.batch, model ? 'notes.batch' : '补充说明') }),
    cases,
  };
}

export function evidenceProblems(notes: Notes, deviceTexts: Record<string, string[]>, opts: EvidenceProblemsOptions = {}): string[] {
  const model = opts.audience === 'model';
  const problems: string[] = [];
  for (const [autoid, texts] of Object.entries(deviceTexts)) {
    if (!texts.length) continue;
    const ev = notes.cases[autoid]?.evidence;
    if (ev === undefined) {
      problems.push(model
        ? `Case ${autoid} ran on the device, but evidence is missing; copy the relevant verbatim excerpt from the latest test execution output.`
        : `用例 ${autoid} 已做测试执行，但未附带最近一次测试执行的设备输出引文`);
    } else if (!texts.some((text) => deviceQuoteMatches(text, ev))) {
      problems.push(model
        ? `Case ${autoid} evidence does not match the latest test execution output verbatim; copy a contiguous excerpt without editing or joining.`
        : `用例 ${autoid} 附带的设备输出引文与最近一次测试执行记录不一致`);
    }
  }
  return problems;
}

export interface ConflictOptions { sourceHint?: string; manualHint?: string }

export function authorConflictProblems(autoid: string, conflict: AuthorConflict, ground: ConflictGround | undefined, opts: ConflictOptions = {}): string[] {
  const plain = (t: string) => t.replace(/\r/g, ''), wrong: string[] = [], specification = quotesSpecification(conflict.reference), source = specification ? '规格书' : '手册';
  if (plain(conflict.author).length < CONFLICT_MIN_QUOTE || plain(conflict.manual).length < CONFLICT_MIN_QUOTE) {
    wrong.push(`测试用例原句和${source}原话各要逐字引用一整句，至少 ${CONFLICT_MIN_QUOTE} 个字，几个字指不出用例要的是什么、${source}排除的是什么`);
  } else {
    const words = ground?.authored[autoid];
    if (!words?.length) wrong.push(`这条测试用例的原文取不到，请补齐${opts.sourceHint ?? '引用或来源时的测试用例'}`);
    else if (!words.some((line) => quoteMatches(plain(line), plain(conflict.author)))) wrong.push('测试用例引文不是标题、步骤或预期结果的原句');
    const statement = ground?.statements.get(conflict.reference);
    if (statement === undefined && !specification && conflict.reference.match(TREE_REFERENCE)?.join() !== conflict.reference) wrong.push('手册引用一栏写的不是单独一条手册引用');
    else if (statement === undefined) wrong.push(ground?.unavailable?.get(conflict.reference) ?? (specification ? '所选规格书不在绑定的规格书里' : `所选手册不属于${opts.manualHint ?? '本次检查时使用的手册和命令树'}，请使用同一构建的手册和命令树`));
    else if (!quoteMatches(plain(statement), plain(conflict.manual))) wrong.push(`${source}引文不是所选${source}的原话`);
    else if (commandLeftUnnamed(conflict.reference, plain(statement), plain(conflict.manual))) wrong.push('手册这一段只写“该命令”，没有写明是哪条命令，不能确定它说的是这条测试用例用的命令');
  }
  return wrong.length ? [`用例 ${autoid} 拟判测试用例的问题，但${wrong.join('；')}，该冲突声明未通过逐字检查`] : [];
}

export function lockedStatements(bytes: Uint8Array, run: string, wanted: ReadonlySet<string>, ownerHint = '本次检查'): { root: string; statements: Map<string, string> } {
  let head: Record<string, unknown> | null = null, nodes = 0;
  const statements = new Map<string, string>();
  let lines: string[];
  try { lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\n'); } catch { return failCall('temporarily_unavailable', '手册和命令树无法读取', '请维护者恢复与原摘要和冻结根一致的完整手册字节后重试'); }
  for (const line of lines) {
    if (!line.length) continue;
    let value: unknown;
    try { value = JSON.parse(line); } catch { return failCall('temporarily_unavailable', '手册和命令树内容不完整', '请维护者恢复与原摘要和冻结根一致的完整手册字节后重试'); }
    if (head === null) {
      if (!isRecord(value) || value.schema !== 'run-knowledge@1' || value.run !== run || typeof value.root !== 'string') return failCall('temporarily_unavailable', `手册和命令树不属于${ownerHint}或内容不完整`, '请维护者恢复与原摘要和冻结根一致的完整手册字节后重试');
      head = value; continue;
    }
    if (!isRecord(value) || !Array.isArray(value.entries)) return failCall('temporarily_unavailable', '手册和命令树内容不完整', '请维护者恢复与原摘要和冻结根一致的完整手册字节后重试');
    nodes++;
    for (const entry of value.entries) if (isRecord(entry) && typeof entry.reference === 'string' && typeof entry.statement === 'string' && wanted.has(entry.reference)) statements.set(entry.reference, entry.statement);
  }
  if (head === null || head.nodes !== nodes) return failCall('temporarily_unavailable', '手册和命令树缺少内容', '请维护者恢复与原摘要和冻结根一致的完整手册字节后重试');
  return { root: head.root as string, statements };
}
