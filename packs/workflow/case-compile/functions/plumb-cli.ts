import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { type CallErrorCategory as CallErrorCode } from './generated/vocabulary.ts';
import {
  DEFAULT_JEV_ENDPOINT, evaluateJudgments, JEV_EXACT_VERSION, JevJudgmentProvider, JudgeCallError,
  PlumbJudgmentProvider, validatePlumbBaseUrl, writeJudgmentPrivateFile,
  type JevAnswer, type JevQuestion, type JevState, type JudgmentGate, type JudgmentOutcome,
} from './generated/skills/judge-tools/judgment/index.ts';
import {
  CircuitOpenError, EndpointCircuitBreaker, fetchWithResilience,
  formatCallError as formatHttpCallError, redactSecret, sha256Hex, stableStringify,
} from './generated/skills/run-tools/http-resilience/index.ts';
import { SYSEXITS, type SysExitCode } from './sysexits.ts';
import { CallFailure, formatCallError, isRecord } from './text.ts';

export { DEFAULT_JEV_ENDPOINT, JEV_EXACT_VERSION, sha256Hex, stableStringify, writeJudgmentPrivateFile as writePrivateFile };
export type PlumbErrorCategory = '参数无效' | '无权限' | '不存在' | '已被占用' | '暂时不可用';
export const formatPlumbCallError = formatHttpCallError;
export type PlumbGateAction = 'pass' | 'review' | 'reject';
export interface PlumbGate { action: PlumbGateAction; calibrated: boolean; calibration_source?: string | null; threshold?: number | null; reject_threshold?: number | null; score_for_gate?: number | null; none_threshold?: number | null }
export interface PlumbNormalizedAnswer { kind: 'noul' | 'choice'; choice: string; value: string | number; confidence: number; match?: number; probabilities?: Record<string, number>; gate?: PlumbGate }
export interface PlumbMindmapNode { line?: string; module?: string | null; path?: string[]; title?: string }
export type PlumbCandidate = string | { name: string; text?: string };
export interface PlumbBatchQuestion {
  type?: string; task?: string; state?: string | Record<string, unknown> | unknown[]; step_n?: number; with_ctx?: boolean;
  instructions?: string; criteria?: Record<string, string> | PlumbCandidate[]; candidates?: PlumbCandidate[]; options?: PlumbCandidate[];
  node?: PlumbMindmapNode; command?: string; commands?: string[] | string; document?: string; definition?: string; metadata?: Record<string, unknown>;
}
export interface PlumbBatchAnswer { type?: string; choice?: string; value?: string | number; match?: number; confidence?: number; probabilities?: Record<string, number>; gate?: PlumbGate; status?: 'unconfirmed' | '未确认'; decided_by?: 'model' | '模型'; model_version?: string }
export interface JevRequest { state: unknown; questions: Record<string, JevQuestion>; model?: string }
export interface JevResponse { status: 'unconfirmed' | '未确认'; decided_by: 'model' | '模型'; model_version: string; model?: string; answers?: Record<string, JevAnswer>; usage?: { input_tokens?: number; output_tokens?: number } }
export interface JevTransportRequest { url: string; headers: Record<string, string>; body: string; timeoutMs: number }
export type JevTransport = (req: JevTransportRequest) => Promise<{ status: number; headers?: Record<string, string>; body: string }>;
export interface JevAsker { ask(request: JevRequest): Promise<JevResponse>; sent?: () => number }
export interface JevUnanswered { code: string; status: number; reason: string }

export const JEV_STATE_BUDGET_EST_TOKENS = 32_768, JEV_COMMAND_PROMPT = 'jev-noul@command-v1', JEV_FIDELITY_PROMPT = 'jev-choice@fidelity-v1';
export const FIDELITY_CHOICES = ['preserved', 'changed', 'unrealized'] as const;
export const JEV_FIRST_MODEL = 'jev-latest', JEV_LOG_FAILED = 'Jev 的请求记录没有写成', JEV_ASK_SPACING_MS = 0, JEV_REQUEST_TIMEOUT_MS = 60_000;
export const SINGLE_INSTRUCTIONS = [
  'The request state is an object with the fields `context`, `command` and, when present, `definition`.',
  '`context` describes one automated test case: its title, the steps that were already executed with their command lines,',
  'and the current step with its intent and its candidate command.',
  'Judge whether `command` is a command line that the current step calls for, with the right arguments:',
  'it does what the step intends, it addresses what the step addresses, and its argument values are the ones',
  'this step and the earlier steps call for.',
  'When `definition` is present it is the syntax reference of the command; use it for the syntax and the meaning of the arguments.',
  'Answer yes only when the command line is right for the current step; answer no when it does something else,',
  'addresses something else or carries other values.',
].join('\n');
export const LIST_INSTRUCTIONS = [
  'The request state is an object with the fields `context`, `commands` (an ordered list of command lines) and, when present, `definition`.',
  '`context` describes one automated test case: its title, the steps that were already executed with their command lines,',
  'and the current step with its intent and its candidate command.',
  'Judge whether `commands` is the correct list of command lines for the current step: the right commands, with the',
  'arguments this step and the earlier steps call for, nothing missing and nothing extra.',
  'When `definition` is present it is the syntax reference of the commands (several references are separated by a line of three hyphens).',
  'Answer yes only when the whole list is right for the current step; answer no when a command is wrong, missing or superfluous.',
].join('\n');
export const COMMAND_CRITERIA = { true: 'the command line (the list) is what the current step calls for', false: 'it is not' };
export const FIDELITY_CRITERIA: Record<(typeof FIDELITY_CHOICES)[number], string> = {
  preserved: "the bound blocks realize this step's scenario as the author wrote it",
  changed: 'the blocks realize a different scenario or alter a condition the author stated',
  unrealized: 'no block realizes this step',
};
export const fidelityInstructions = (step: string): string => `Do the blocks realize author step ${step}'s scenario as the author wrote it? Judge only scenario fidelity of this step; pick exactly one verdict.`;

const PLUMB_CATEGORY_TO_CODE: Record<PlumbErrorCategory, CallErrorCode> = { 参数无效: 'invalid_parameters', 无权限: 'permission_denied', 不存在: 'not_found', 已被占用: 'occupied', 暂时不可用: 'temporarily_unavailable' };
const JEV_CAT_COPY: Partial<Record<CallErrorCode, { prefix: string; next: string }>> = {
  permission_denied: { prefix: 'Jev 拒绝了密钥', next: '请用户向管理员重新领取 Jev 密钥，保存为客户端密钥 JEV_API_KEY，再启动 compile-flow；计划不用改' },
  temporarily_unavailable: { prefix: 'Jev 暂时不可用', next: '稍后再启动 compile-flow 重试；计划不用改' },
};
const JEV_DEFAULT_COPY = { prefix: 'Jev 拒收了这道题', next: '按这条说明缩短题面或改正后重跑' };
const JEV_AUDIT_NEXT = '先修好请求记录的位置和权限，再启动 compile-flow；计划不用改';

export class JevJudgeFailure extends CallFailure {
  readonly status: number; readonly code: string;
  constructor(category: CallErrorCode, fact: string, nextAction: string, status = 0, code = '') { super(category, fact, nextAction); this.name = 'JevJudgeFailure'; this.status = status; this.code = code; }
}
export const plumbFailure = (category: PlumbErrorCategory, fact: string, nextAction: string): CallFailure => new CallFailure(PLUMB_CATEGORY_TO_CODE[category], fact, nextAction);

export function normalizeJudgeAnswer(raw: PlumbBatchAnswer): PlumbNormalizedAnswer {
  const inner = (isRecord((raw as { answer?: unknown }).answer) ? (raw as { answer: PlumbBatchAnswer }).answer : raw) as PlumbBatchAnswer;
  const gate = raw.gate ?? inner.gate;
  if (inner.type === 'noul' || (inner.choice === undefined && typeof (inner.match ?? inner.value) === 'number')) {
    const score = Number(inner.match ?? inner.value ?? inner.probabilities?.yes ?? 0);
    return { kind: 'noul', choice: score >= 0.5 ? 'yes' : 'no', value: score, confidence: score, match: score, probabilities: inner.probabilities ?? { yes: score, no: Math.round((1 - score) * 1e9) / 1e9 }, ...(gate ? { gate } : {}) };
  }
  const choice = String(inner.choice ?? inner.value ?? '');
  return { kind: 'choice', choice, value: choice, confidence: Number(inner.confidence ?? (choice ? inner.probabilities?.[choice] : undefined) ?? 0), probabilities: inner.probabilities ?? {}, ...(gate ? { gate } : {}) };
}

const clipText = (t: string, chars: number): string => { const flat = t.replace(/\s+/gu, ' ').trim(); return [...flat].length > chars ? `${[...flat].slice(0, chars).join('')}…` : flat; };
export function jevFailure(error: unknown, secret = ''): unknown {
  if (error instanceof CallFailure) return error;
  if (error instanceof CircuitOpenError) return new JevJudgeFailure('temporarily_unavailable', error.message.replace(/^暂时不可用：/u, ''), JEV_CAT_COPY.temporarily_unavailable!.next, 503, 'circuit_open');
  const buildFallback = (cat: CallErrorCode, status: number, code: string, text: string): JevJudgeFailure => {
    const where = [status > 0 ? `HTTP ${status}` : '', code].filter(Boolean).join('，') || '没有应答';
    const said = text ? `：${clipText(text, 200)}` : '';
    if (code === 'audit_failed') return new JevJudgeFailure(cat, `${JEV_LOG_FAILED}（${where}）${said}`, JEV_AUDIT_NEXT, status, code);
    if (code === 'invalid_key') return new JevJudgeFailure(cat, `Jev 密钥照现在的写法用不了（密钥为空、太长或含不允许的字符），没有发出任何请求（${where}）`, JEV_CAT_COPY.permission_denied!.next, status, code);
    const outCat: CallErrorCode = code === 'unauthorized' || code === 'forbidden' ? 'permission_denied' : cat;
    const copy = JEV_CAT_COPY[outCat] ?? JEV_DEFAULT_COPY;
    return new JevJudgeFailure(outCat, `${copy.prefix}（${where}）${said}`, copy.next, status, code);
  };
  if (error instanceof JudgeCallError) {
    const where = [error.status > 0 ? `HTTP ${error.status}` : '', error.code].filter(Boolean).join('，') || '没有应答';
    const clean = redactSecret(error.message.replace(/^(?:参数无效|无权限|暂时不可用)：/u, ''), [secret]).split('。')[0]!.trim();
    if (clean.startsWith('Jev ') || clean.startsWith(JEV_LOG_FAILED)) {
      const fact = error.code === 'invalid_key' && !clean.includes('invalid_key') ? `${clean}（${where}）` : clean;
      const next = error.code === 'audit_failed' ? JEV_AUDIT_NEXT : (JEV_CAT_COPY[error.category]?.next ?? JEV_DEFAULT_COPY.next);
      return new JevJudgeFailure(error.category, fact, next, error.status, error.code);
    }
    return buildFallback(error.category, error.status, error.code, clean);
  }
  if (!isRecord(error) || typeof error.category !== 'string' || !Object.hasOwn(PLUMB_CATEGORY_TO_CODE, error.category)) return error;
  const status = typeof error.status === 'number' && Number.isFinite(error.status) ? error.status : 0, named = typeof error.code === 'string' ? error.code : '';
  const own = typeof error.message === 'string' ? redactSecret(error.message.replace(/^(?:参数无效|无权限|暂时不可用)：/u, ''), [secret]).trim() : '';
  return buildFallback(PLUMB_CATEGORY_TO_CODE[error.category as PlumbErrorCategory]!, status, named, own);
}

export function formatPlumbCliError(error: unknown): string {
  if (error instanceof CallFailure) return formatCallError(error);
  if (error instanceof JudgeCallError || error instanceof CircuitOpenError) return error.message;
  if (error instanceof Error && /^(?:参数无效|无权限|不存在|已被占用|暂时不可用)：/u.test(error.message)) return error.message;
  return formatCallError(error);
}

export type PlumbGateErrorCode =
  | 'jev_key_refused'
  | 'jev_key_unusable'
  | 'jev_log_failed'
  | 'temporarily_unavailable'
  | 'invalid_parameters'
  | 'permission_denied'
  | 'not_found'
  | 'occupied'
  | 'internal_error';

export interface PlumbGateErrorPayload {
  schema: 'plumb-gate-error@1';
  code: PlumbGateErrorCode;
  message: string;
}

export function plumbGatePayloadError(
  code: PlumbGateErrorCode,
  exitCode: SysExitCode,
  message: string,
  stdout = '',
): { code: number; stdout: string; stderr: string } {
  const payload: PlumbGateErrorPayload = { schema: 'plumb-gate-error@1', code, message };
  return { code: exitCode, stdout, stderr: `${message}\n${JSON.stringify(payload)}\n` };
}

export function plumbGateErrorResult(error: unknown, judge?: JudgeName): { code: number; stdout: string; stderr: string } {
  const message = formatPlumbCliError(error);
  if (error instanceof JevJudgeFailure) {
    if (error.code === 'audit_failed') return plumbGatePayloadError('jev_log_failed', error.category === 'temporarily_unavailable' ? SYSEXITS.EX_UNAVAILABLE : SYSEXITS.EX_DATAERR, message);
    if (error.code === 'invalid_key') return plumbGatePayloadError('jev_key_unusable', SYSEXITS.EX_NOPERM, message);
    if (error.category === 'permission_denied') return plumbGatePayloadError('jev_key_refused', SYSEXITS.EX_NOPERM, message);
    if (error.category === 'temporarily_unavailable') return plumbGatePayloadError('temporarily_unavailable', SYSEXITS.EX_UNAVAILABLE, message);
    if (error.category === 'invalid_parameters') return plumbGatePayloadError('invalid_parameters', SYSEXITS.EX_DATAERR, message);
    return plumbGatePayloadError('internal_error', SYSEXITS.EX_SOFTWARE, message);
  }
  if (error instanceof CircuitOpenError) return plumbGatePayloadError('temporarily_unavailable', SYSEXITS.EX_UNAVAILABLE, message);
  if (error instanceof JudgeCallError) {
    if (error.code === 'audit_failed') return plumbGatePayloadError('jev_log_failed', error.category === 'temporarily_unavailable' ? SYSEXITS.EX_UNAVAILABLE : SYSEXITS.EX_DATAERR, message);
    if (error.code === 'invalid_key') return plumbGatePayloadError('jev_key_unusable', SYSEXITS.EX_NOPERM, message);
    if (error.category === 'permission_denied') return plumbGatePayloadError(judge === 'jev' ? 'jev_key_refused' : 'permission_denied', SYSEXITS.EX_NOPERM, message);
    if (error.category === 'temporarily_unavailable') return plumbGatePayloadError('temporarily_unavailable', SYSEXITS.EX_UNAVAILABLE, message);
    if (error.category === 'invalid_parameters') return plumbGatePayloadError('invalid_parameters', SYSEXITS.EX_DATAERR, message);
    return plumbGatePayloadError('internal_error', SYSEXITS.EX_SOFTWARE, message);
  }
  if (error instanceof CallFailure) {
    if (error.category === 'permission_denied') return plumbGatePayloadError(judge === 'jev' ? 'jev_key_refused' : 'permission_denied', SYSEXITS.EX_NOPERM, message);
    if (error.category === 'temporarily_unavailable') return plumbGatePayloadError('temporarily_unavailable', SYSEXITS.EX_UNAVAILABLE, message);
    if (error.category === 'invalid_parameters') return plumbGatePayloadError('invalid_parameters', SYSEXITS.EX_DATAERR, message);
    if (error.category === 'not_found') return plumbGatePayloadError('not_found', SYSEXITS.EX_DATAERR, message);
    if (error.category === 'occupied') return plumbGatePayloadError('occupied', SYSEXITS.EX_TEMPFAIL, message);
  }
  return plumbGatePayloadError('internal_error', SYSEXITS.EX_SOFTWARE, message);
}

export function parsePlumbGateError(stderr: string): PlumbGateErrorPayload | null {
  const line = stderr.split(/\r?\n/u).map((l) => l.trim()).findLast((l) => l.startsWith('{'));
  if (!line) return null;
  try {
    const parsed: unknown = JSON.parse(line);
    if (isRecord(parsed) && parsed.schema === 'plumb-gate-error@1' && typeof parsed.code === 'string' && typeof parsed.message === 'string') {
      return parsed as unknown as PlumbGateErrorPayload;
    }
  } catch { /* ignore */ }
  return null;
}

const MAX_STDIN_BYTES = 64 * 1024, FORBIDDEN_SECRET_FLAGS = new Set(['--api-key', '--token', '--claim-code']), KEY_PLACEHOLDER = /^%[A-Z][A-Z0-9_]*%$/u;
export interface PlumbCliOptions { judge?: string; baseUrl?: string; model?: string; caFile?: string; caSha256?: string; allowInsecureHttp?: boolean; cacheDir?: string; noCache?: boolean; auditOut?: string; jevAnswers?: string; keyStdin?: boolean }
export type JevFactory = (config: { apiKey: string; auditPath?: string; transport?: JevTransport; timeoutMs?: number }) => JevAsker | Promise<JevAsker>;
export interface PlumbToolIo { stdinText?: string; env?: NodeJS.ProcessEnv; jev?: JevFactory; jevTransport?: JevTransport }

export function parseFlagMap(argv: readonly string[], spec: { booleanFlags?: ReadonlySet<string>; valueFlags?: ReadonlySet<string>; usage: string }): { help: boolean; flags: Map<string, string | true> } {
  if (argv.includes('--help') || argv.includes('-h')) return { help: true, flags: new Map() };
  const boolSet = spec.booleanFlags ?? new Set<string>(), valSet = spec.valueFlags ?? new Set<string>(), flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (!token.startsWith('--')) throw plumbFailure('参数无效', `未识别的参数 ${token}`, `用法：${spec.usage}`);
    const eqIndex = token.indexOf('='), name = eqIndex === -1 ? token : token.slice(0, eqIndex);
    if (FORBIDDEN_SECRET_FLAGS.has(name)) throw plumbFailure('参数无效', `不能通过命令行参数 ${name} 传入凭据`, '请改用 --key-stdin（标准输入第一行）或环境变量 PLUMB_API_KEY');
    if (eqIndex !== -1) throw plumbFailure('参数无效', `参数 ${token} 不允许使用 = 连接`, '请改用空格分隔：--选项 值');
    if (boolSet.has(name)) { flags.set(name, true); continue; }
    if (!valSet.has(name)) throw plumbFailure('参数无效', `不支持的参数 ${name}`, `用法：${spec.usage}`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) throw plumbFailure('参数无效', `参数 ${name} 缺少取值`, `用法：${spec.usage}`);
    flags.set(name, next); i += 1;
  }
  return { help: false, flags };
}

export const SHARED_PLUMB_BOOL_FLAGS = new Set(['--allow-insecure-http', '--no-cache', '--key-stdin']);
export const SHARED_PLUMB_VALUE_FLAGS = new Set(['--base-url', '--model', '--ca-file', '--ca-sha256', '--cache-dir', '--audit-out']);
export function extractPlumbCliOptions(flags: ReadonlyMap<string, string | true>): PlumbCliOptions {
  const str = (k: string) => { const v = flags.get(k); return typeof v === 'string' ? v : undefined; };
  return { judge: str('--judge'), baseUrl: str('--base-url'), model: str('--model'), caFile: str('--ca-file'), caSha256: str('--ca-sha256'), allowInsecureHttp: flags.get('--allow-insecure-http') === true, cacheDir: str('--cache-dir'), noCache: flags.get('--no-cache') === true, auditOut: str('--audit-out'), keyStdin: flags.get('--key-stdin') === true };
}

async function readFirstLineStdin(io: PlumbToolIo, what = 'Plumb API Key'): Promise<string> {
  if (io.stdinText !== undefined) { const first = io.stdinText.split(/\r?\n/u)[0]?.trim() ?? ''; if (!first) throw plumbFailure('无权限', '标准输入第一行为空', `请通过标准输入传入 ${what}`); return first; }
  if (process.stdin.isTTY) throw plumbFailure('无权限', '已启用 --key-stdin 但未检测到管道输入', '请用 heredoc 或管道在同一步传入密钥');
  const chunks: Buffer[] = []; let total = 0;
  for await (const c of process.stdin) { const b = Buffer.isBuffer(c) ? c : Buffer.from(c); total += b.length; if (total > MAX_STDIN_BYTES) throw plumbFailure('参数无效', '标准输入内容超过上限', `第一行仅传 ${what}`); chunks.push(b); }
  const first = Buffer.concat(chunks).toString('utf8').split(/\r?\n/u)[0]?.trim() ?? '';
  if (!first) throw plumbFailure('无权限', '标准输入第一行为空', `请确保第一行为有效 ${what}`);
  return first;
}

const wiredHttpFetch: NonNullable<ConstructorParameters<typeof PlumbJudgmentProvider>[0]['httpFetch']> = (input, init, opts) =>
  fetchWithResilience(typeof input === 'string' ? input : input.toString(), init, { ...opts, breaker: opts.breaker as never, clock: opts.clock as never });
const gateToPlumb = (g: JudgmentGate, isJev: boolean): PlumbGate => ({
  action: g.action, calibrated: isJev ? false : (g.calibrated ?? !g.advisory_only),
  ...(g.calibration_source !== undefined ? { calibration_source: g.calibration_source } : isJev ? { calibration_source: 'uncalibrated' } : {}),
  ...(g.threshold !== undefined ? { threshold: g.threshold } : {}), ...(g.reject_threshold !== undefined ? { reject_threshold: g.reject_threshold } : {}),
  ...(g.score_for_gate !== undefined ? { score_for_gate: g.score_for_gate } : {}), ...(g.none_threshold !== undefined ? { none_threshold: g.none_threshold } : {}),
});
const outcomeToAnswers = (outcome: JudgmentOutcome, isJev: boolean): Record<string, PlumbBatchAnswer> => {
  const mv = outcome.model_version ?? '', out: Record<string, PlumbBatchAnswer> = {};
  for (const [qid, entry] of Object.entries(outcome.results)) {
    const gate = gateToPlumb(entry.gate, isJev);
    out[qid] = entry.answer.type === 'noul'
      ? { type: 'noul', value: entry.answer.noul, match: entry.answer.noul, confidence: entry.answer.confidence ?? entry.answer.noul, probabilities: entry.answer.probabilities, status: 'unconfirmed', decided_by: 'model', model_version: mv, gate }
      : { type: 'choice', choice: entry.answer.choice, value: entry.answer.choice, confidence: entry.answer.confidence, probabilities: entry.answer.probabilities, status: 'unconfirmed', decided_by: 'model', model_version: mv, gate };
  }
  return out;
};

const toJevQuestionEntry = (id: string, q: PlumbBatchQuestion, fallbackTask?: string): { state: JevState; question: JevQuestion } => {
  const task = q.task ?? fallbackTask;
  if (task === 'single_cmd_judge' || task === 'steplist_judge') {
    const context = q.state !== undefined ? q.state : q.node;
    if (context === undefined) throw new JevJudgeFailure('invalid_parameters', `题目 ${id} 缺少上下文（state 或 node）`, '请检查命令验证为这道题准备的上下文');
    const list = task === 'steplist_judge', commands = Array.isArray(q.commands) ? q.commands : typeof q.commands === 'string' ? q.commands.split(/\r?\n/u).filter(Boolean) : [];
    if (list ? commands.length === 0 : typeof q.command !== 'string' || !q.command.trim()) throw new JevJudgeFailure('invalid_parameters', `题目 ${id} 没有要判断的命令`, '请检查命令验证为这道题取出的命令');
    return { state: { context, ...(list ? { commands } : { command: q.command }), ...(q.definition ? { definition: q.definition } : {}) } as JevState, question: { type: 'noul', instructions: list ? LIST_INSTRUCTIONS : SINGLE_INSTRUCTIONS, criteria: COMMAND_CRITERIA } };
  }
  if (task === 'sequence') {
    if (typeof q.state !== 'string' || !q.state) throw new JevJudgeFailure('invalid_parameters', `题目 ${id} 缺少场景保真的题面`, '请检查场景保真为这道题准备的题面');
    const label = isRecord(q.metadata) && typeof q.metadata.author_step === 'string' && q.metadata.author_step ? q.metadata.author_step : String(q.step_n ?? '');
    if (!label) throw new JevJudgeFailure('invalid_parameters', `题目 ${id} 没有写测试步骤编号`, '请检查场景保真为这道题写的 metadata.author_step 或 step_n');
    return { state: q.state as JevState, question: { type: 'choice', instructions: fidelityInstructions(label), criteria: FIDELITY_CRITERIA } };
  }
  throw new JevJudgeFailure('invalid_parameters', `Jev 不支持任务 ${task ?? '（未写）'}`, '只有命令验证和场景保真审计可以问 Jev');
};

const toPlumbQuestionEntry = (q: PlumbBatchQuestion, fallbackTask?: string): { state: JevState; question: JevQuestion } => {
  const task = q.task ?? fallbackTask ?? 'judge';
  if (task === 'choice') {
    const cands = q.candidates ?? q.options ?? [], criteria = Object.fromEntries(cands.map((c, i) => [`c_${i}`, typeof c === 'string' ? c : c.text || c.name || `c_${i}`]));
    if (Object.keys(criteria).length === 0) criteria.c_0 = 'none';
    return { state: (q.state ?? q.node ?? '') as JevState, question: { type: 'choice', instructions: q.instructions || 'choice', criteria } };
  }
  if (q.type === 'choice' || task === 'sequence') return { state: (q.state ?? '') as JevState, question: { type: 'choice', instructions: q.instructions || 'sequence', criteria: isRecord(q.criteria) ? q.criteria as Record<string, string> : FIDELITY_CRITERIA } };
  return { state: (q.state ?? q.command ?? q.node ?? '') as JevState, question: { type: 'noul', instructions: q.instructions || 'judge', criteria: isRecord(q.criteria) ? q.criteria as Record<string, string> : COMMAND_CRITERIA } };
};

export async function createCasePlumbClient(opts: PlumbCliOptions, io: PlumbToolIo = {}): Promise<BatchJudgeClient> {
  const env = io.env ?? process.env, baseUrl = (opts.baseUrl ?? env.PLUMB_BASE_URL ?? '').trim();
  if (!baseUrl) throw plumbFailure('参数无效', '缺少 --base-url 或环境变量 PLUMB_BASE_URL', '请提供 Plumb 网关 HTTPS 地址');
  try { validatePlumbBaseUrl(baseUrl, opts.allowInsecureHttp); } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw plumbFailure(msg.startsWith('无权限：') ? '无权限' : '参数无效', msg.replace(/^(?:无权限|参数无效)：/, ''), '请提供合法的 Plumb 网关 HTTPS 地址（回环调试可用 http://）');
  }
  const caFile = (opts.caFile ?? env.PLUMB_CA_FILE ?? '').trim() || undefined, caSha256 = (opts.caSha256 ?? env.PLUMB_CA_SHA256 ?? '').trim() || undefined;
  if (caFile) try { const fh = await open(caFile, constants.O_RDONLY | constants.O_NOFOLLOW); await fh.close(); } catch (err) { throw plumbFailure('无权限', `无法读取 CA 证书 ${caFile}: ${err instanceof Error ? err.message : String(err)}`, '请提供非符号链接的常规证书文件路径'); }
  const apiKey = opts.keyStdin ? await readFirstLineStdin(io) : (env.PLUMB_API_KEY ?? '').trim();
  if (!apiKey) throw plumbFailure('无权限', '缺少 Plumb API 密钥', '请设置 PLUMB_API_KEY 或通过 --key-stdin 传入');
  const defaultModel = (opts.model ?? env.PLUMB_MODEL ?? '').trim() || undefined, breaker = new EndpointCircuitBreaker();
  return {
    async judgeBatched({ task = 'judge', questions }) {
      const qEntries: Record<string, { state: JevState; question: JevQuestion }> = {}, wireQuestions: Record<string, Record<string, unknown>> = {};
      for (const [id, q] of Object.entries(questions)) { qEntries[id] = toPlumbQuestionEntry(q, task); wireQuestions[id] = q as unknown as Record<string, unknown>; }
      const provider = new PlumbJudgmentProvider({ baseUrl, apiKey, defaultModel, caFile, caSha256, allowInsecureHttp: opts.allowInsecureHttp, cacheDir: opts.cacheDir, noCache: opts.noCache, auditOut: opts.auditOut, httpFetch: wiredHttpFetch, wireQuestions });
      const outcome = await evaluateJudgments(provider, { provider: 'plumb', task, ...(defaultModel ? { model: defaultModel } : {}), questions: qEntries, calibration: { provider: 'plumb', question_type: Object.values(qEntries)[0]?.question.type ?? 'noul', task, calibrated: true }, budget: { maxEstTokens: 32_768, maxBytes: 1_048_576, maxConcurrency: 4, timeoutMs: 120_000 } }, breaker);
      return { model_version: outcome.model_version, request_id: outcome.request_id, cache_hit: false, answers: outcomeToAnswers(outcome, false) };
    },
  };
}

export type JudgeName = 'plumb' | 'jev';
export interface BatchJudgeClient { judgeBatched(params: { task?: string; questions: Record<string, PlumbBatchQuestion> }): Promise<{ model_version: string | null; request_id?: string; cache_hit?: boolean; answers: Record<string, PlumbBatchAnswer>; unanswered?: Record<string, JevUnanswered> }> }
export interface CaseJudge { judge: JudgeName; client: BatchJudgeClient; jev?: { readonly requests: number; readonly modelVersion: string | null } }

export function judgeOf(opts: PlumbCliOptions): JudgeName {
  const judge = opts.judge ?? 'plumb';
  if (judge !== 'plumb' && judge !== 'jev') throw plumbFailure('参数无效', `--judge 只能写 plumb 或 jev（看到 ${judge.slice(0, 40)}）`, '这个选项由 pipeline.ts 按这次编译的判断方式带上，不手写');
  return judge;
}

export async function createCaseJudge(opts: PlumbCliOptions, io: PlumbToolIo = {}): Promise<CaseJudge> {
  if (judgeOf(opts) === 'plumb') return { judge: 'plumb', client: await createCasePlumbClient(opts, io) };
  if (!opts.keyStdin) throw plumbFailure('无权限', 'Jev 密钥只从标准输入第一行读入，没有带 --key-stdin', '这个选项由 pipeline.ts 带上，不手写');
  const apiKey = await readFirstLineStdin(io, 'Jev 密钥');
  if (KEY_PLACEHOLDER.test(apiKey)) throw plumbFailure('无权限', 'Jev 密钥没有展开，标准输入第一行还是占位符', '请用户把 Jev 密钥保存为客户端密钥 JEV_API_KEY，再启动 compile-flow');
  const rejected = new Map<string, JevUnanswered>(), breaker = new EndpointCircuitBreaker();
  let customTransport = io.jevTransport;
  if (io.jev) {
    let asker: JevAsker;
    try { asker = await io.jev({ apiKey, ...(opts.auditOut ? { auditPath: opts.auditOut } : {}), ...(io.jevTransport ? { transport: io.jevTransport } : {}) }); } catch (error) { throw jevFailure(error, apiKey); }
    customTransport = async ({ body }) => {
      try { return { status: 200, headers: {}, body: JSON.stringify(await asker.ask(JSON.parse(body) as JevRequest)) }; } catch (err) {
        const mapped = jevFailure(err, apiKey);
        if (mapped instanceof JevJudgeFailure && ['request_rejected', 'request_too_large', 'context_too_long', 'invalid_request'].includes(mapped.code)) {
          return { status: mapped.status || (mapped.code === 'request_too_large' ? 413 : 422), headers: {}, body: mapped.code === 'context_too_long' ? JSON.stringify({ error: { type: 'max_tokens_exceeded' } }) : '' };
        }
        throw mapped;
      }
    };
  }
  const provider = new JevJudgmentProvider({ apiKey, ...(opts.model ? { model: opts.model } : {}), ...(opts.auditOut ? { auditOut: opts.auditOut } : {}), ...(opts.jevAnswers ? { answersFile: opts.jevAnswers } : {}), ...(customTransport ? { transport: customTransport } : {}), httpFetch: wiredHttpFetch, redact: redactSecret, singleQuestionMode: true, enforceExactVersion: true });
  return {
    judge: 'jev',
    jev: { get requests() { return provider.requests; }, get modelVersion() { return provider.modelVersion; } },
    client: {
      async judgeBatched({ task, questions }) {
        const entries = Object.entries(questions);
        if (entries.length === 0) throw new JevJudgeFailure('invalid_parameters', '批量判别题目列表为空', '请至少传入 1 道待判题目');
        const jobs: Record<string, { state: JevState; question: JevQuestion }> = {}, jobKeys = new Map<string, string>(), unanswered: Record<string, JevUnanswered> = {};
        for (const [id, q] of entries) {
          const entry = toJevQuestionEntry(id, q, task), k = createHash('sha256').update(JSON.stringify([task ?? q.task ?? '', entry.state, entry.question])).digest('hex');
          jobKeys.set(id, k);
          if (rejected.has(k)) unanswered[id] = rejected.get(k)!; else jobs[id] = entry;
        }
        if (Object.keys(jobs).length === 0) return { model_version: provider.modelVersion, answers: {}, unanswered };
        try {
          const outcome = await evaluateJudgments(provider, { provider: 'jev', task: task ?? 'judge', ...(opts.model ? { model: opts.model } : {}), questions: jobs, calibration: { provider: 'jev', question_type: Object.values(jobs)[0]?.question.type ?? 'noul', task: task ?? 'judge', calibrated: false }, budget: { maxEstTokens: JEV_STATE_BUDGET_EST_TOKENS, maxBytes: 1_048_576, maxConcurrency: 2, timeoutMs: JEV_REQUEST_TIMEOUT_MS } }, breaker);
          for (const [id, why] of Object.entries(outcome.unanswered)) { unanswered[id] = why; rejected.set(jobKeys.get(id)!, why); }
          return { model_version: outcome.model_version, answers: outcomeToAnswers(outcome, true), unanswered };
        } catch (error) { throw jevFailure(error, apiKey); }
      },
    },
  };
}
