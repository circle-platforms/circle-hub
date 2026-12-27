import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { labelOf, type CallErrorCategory as HubErrorCategory } from './vocabulary.ts';

export const MAX_BYTES = 16 * 1024 * 1024, KNOWLEDGE_MAX_BYTES = 256 * 1024 * 1024;
export const READ_TIMEOUT_MS = 120_000, KNOWLEDGE_TIMEOUT_MS = 300_000, SUBMIT_TIMEOUT_MS = 300_000;
export const READ_RETRY_BUDGET_MS = 60_000, SUBMIT_RETRY_BUDGET_MS = 60_000;
export const BACKOFF_STEPS_MS: readonly number[] = [2_000, 4_000, 8_000];
/** A Hub that restarts answers 503 and says in the header `circle-hub-call` that it did not execute the call. A Hub of before 2026-12-25 says it only in these words of its answer. */
export const NOT_EXECUTED = { header: 'circle-hub-call', value: 'not-executed' } as const;
export const RETRY_BODY_MARKER = '这次调用没有执行', RUN_ID = /^run_[a-z0-9]+$/;
const MAX_ZERO_DELAY_RETRIES = 3, SOURCE_REFERENCE = /^src:([0-9a-f]{64})(?:\/|$)/, SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2) + '\n');
const sentence = (t: string): string => `${t.trim().replace(/[。.!！;；?？]+$/u, '')}。`;
export const sha256 = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');
export type { HubErrorCategory };

/** What a failed call says to a model, in English. The fact, the next step and the correct form of the failure itself are for people. */
export interface HubCallForModel { fact: string; next_action: string; legal_form?: string }

export class HubCallError extends Error {
  readonly category: HubErrorCategory; readonly fact: string; readonly next_action: string; readonly path?: string; readonly legal_form?: string;
  /** Given where a tool that a model runs can meet the failure, or where its reason is handed on to a model. */
  readonly for_model?: HubCallForModel;
  constructor(category: HubErrorCategory, fact: string, next_action: string, extra?: { path?: string; legal_form?: string; cause?: unknown; for_model?: HubCallForModel }) {
    super(`${labelOf('call_error_category', category)}：${sentence(fact)}${sentence(next_action)}${extra?.path ? `位置：${extra.path}。` : ''}${extra?.legal_form ? `合法写法：${extra.legal_form}。` : ''}`, extra?.cause !== undefined ? { cause: extra.cause } : undefined);
    this.name = 'HubCallError'; this.category = category; this.fact = fact; this.next_action = next_action; this.path = extra?.path; this.legal_form = extra?.legal_form; this.for_model = extra?.for_model;
  }
}

export class InputFileError extends Error {
  readonly argument: string; readonly reason: 'read' | 'json' | 'size';
  constructor(argument: string, reason: 'read' | 'json' | 'size') {
    super(`${reason === 'read' ? '无法读取' : reason === 'json' ? '不是完整的 UTF-8 JSON' : '超过 16 MiB 上限'}：--${argument} 指定的输入；重新导出该运行对应输入的原始字节`);
    this.name = 'InputFileError'; this.argument = argument; this.reason = reason;
  }
}

export async function readBytes(path: string, argument = 'input'): Promise<Uint8Array> {
  let bytes: Buffer; try { bytes = await readFile(path); } catch { throw new InputFileError(argument, 'read'); }
  if (bytes.length > MAX_BYTES) throw new InputFileError(argument, 'size');
  return bytes;
}
export function jsonBytes(bytes: Uint8Array, argument = 'input'): unknown { try { return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)); } catch { throw new InputFileError(argument, 'json'); } }
export async function writeNew(path: string, bytes: Uint8Array): Promise<void> { try { await writeFile(path, bytes, { flag: 'wx', mode: 0o600 }); } catch { throw new Error('输出文件无法新建；不覆盖已有文件，请另选中性文件名'); } }
export function argumentsOf(argv: string[], required: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) { const k = argv[i]; if (!k?.startsWith('--') || !argv[i + 1] || Object.hasOwn(values, k.slice(2))) throw new Error('参数必须是唯一的 --名字 文件'); values[k.slice(2)] = argv[i + 1]; }
  if (required.some((n) => !values[n]) || Object.keys(values).some((k) => !required.includes(k))) throw new Error(`需要参数：${required.map((k) => '--' + k).join('、')}`);
  return values;
}

export async function tokenFromStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8').trim();
}
export const readTokenFromStdin = tokenFromStdin;

/** english says to a model what message says to people. */
export class HubReplyError extends Error {
  readonly status: number; readonly english: string;
  constructor(status: number, message: string, english: string = message) { super(message); this.name = 'HubReplyError'; this.status = status; this.english = english; }
}
export class TransientHubReplyError extends HubReplyError {
  readonly retryAfterMs: number | null; readonly summary: string;
  constructor(status: number, summary: string, retryAfterMs: number | null, english?: string) { super(status, summary, english); this.name = 'TransientHubReplyError'; this.retryAfterMs = retryAfterMs; this.summary = summary; }
}
export class RetryExhaustedError extends HubCallError {
  readonly status?: number; readonly code?: string; readonly waitedMs: number; readonly attempts: number;
  constructor(category: HubErrorCategory, fact: string, nextAction: string, details: { status?: number; code?: string; waitedMs: number; attempts: number; cause?: unknown; for_model?: HubCallForModel }) {
    super(category, fact, nextAction, { cause: details.cause, for_model: details.for_model });
    this.name = 'RetryExhaustedError'; this.status = details.status; this.code = details.code; this.waitedMs = details.waitedMs; this.attempts = details.attempts;
  }
}

export interface RetryTiming { now: () => number; pause: (ms: number) => Promise<void> }
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export interface LocalSourceCacheHandle { digest: string; load(): Promise<Uint8Array | null>; save(bytes: Uint8Array): Promise<void> }
export interface LocalKnowledgeCacheHandle { load(run: string): Promise<{ bytes: Uint8Array } | null>; save(bytes: Uint8Array, etag?: string): Promise<void> }
/** An entry of sources.json, which tools and models read. withheld says in English why the file is not there: a task file gives it to a model. */
export interface DownloadSourceMaterial { slot: string | null; role: string | null; reference: string; label: string | null; media_type: string | null; file: string | null; sha256: string | null; withheld?: string }
export interface RetryHooks {
  localSourceCache?: (url: string, bearer: string, limit: number, dir?: string | false) => LocalSourceCacheHandle | null;
  localKnowledgeCache?: (origin: string, bearer: string, root: string, composition: string | null, limit: number, dir?: string | false) => LocalKnowledgeCacheHandle | null;
  sourceMaterialNames?: (bindings: readonly Record<string, unknown>[]) => Array<string | null>;
  knowledgeFiles?: (bytes: Uint8Array, run: string) => { outputs: Array<{ name: string; bytes: Uint8Array }>; knowledge: RunKnowledge };
  assertEmptyOutput?: (out: string) => Promise<void>;
}
export interface RetryControl { timing?: RetryTiming; fetch?: FetchLike; maxWaitMs?: number; timeoutMs?: number; sourceCacheDirectory?: string | false; hooks?: RetryHooks }
export interface RunKnowledge { root: string; composition: string | null; nodes: number; entries: number; sha256: string; files: string[] }
export interface SubmittedItemFilesOptions { flag: string; itemKind: string; repairHint: string; validateItem: (value: unknown, fileName: string) => { [key: string]: unknown } }
export const DEFAULT_TIMING: RetryTiming = { now: () => Date.now(), pause: (ms) => new Promise((r) => setTimeout(r, ms)) };

const errorWithCode = (fact: string, next: string, code?: string, cause?: unknown, for_model?: HubCallForModel): Error => Object.assign(new HubCallError('temporarily_unavailable', fact, next, { cause, for_model }), code ? { code } : {});
const fmtSec = (ms: number): string => ms <= 0 ? '0' : ms < 100 ? '0.1' : (() => { const r = Math.round(ms / 100) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); })();
const directCode = (e: unknown): string | undefined => typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' && (e as { code: string }).code ? (e as { code: string }).code : undefined;

export function extractErrorCode(error: unknown, seen = new Set<unknown>()): string | undefined {
  if (typeof error !== 'object' || error === null || seen.has(error)) return undefined;
  seen.add(error);
  const direct = directCode(error);
  if (direct) return direct;
  const errors = (error as { errors?: unknown }).errors;
  if (Array.isArray(errors)) {
    for (const i of errors) if (extractErrorCode(i, seen) === 'ECONNREFUSED') return 'ECONNREFUSED';
    for (const i of errors) { const c = extractErrorCode(i, seen); if (c) return c; }
  }
  const cause = (error as { cause?: unknown }).cause;
  return cause !== undefined ? extractErrorCode(cause, seen) : undefined;
}

export function isConnectionRefused(error: unknown, stack = new Set<unknown>()): boolean {
  if (typeof error !== 'object' || error === null || stack.has(error)) return false;
  stack.add(error);
  try {
    if (directCode(error) === 'ECONNREFUSED') return true;
    const errors = (error as { errors?: unknown }).errors;
    if (Array.isArray(errors) && errors.length > 0 && errors.every((i) => isConnectionRefused(i, stack) || directCode(i) === 'EADDRNOTAVAIL') && errors.some((i) => isConnectionRefused(i, stack))) return true;
    const cause = (error as { cause?: unknown }).cause;
    return cause !== undefined ? isConnectionRefused(cause, stack) : false;
  } finally { stack.delete(error); }
}

/** What a connection fails with that did stand, or that the network could not make at this moment. A wrong address or a certificate that is not trusted fails in another way, and stays wrong. */
const LOST = new Set(['ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);
/** No answer came, or not a whole one, because of the network. A read may be repeated then: it changes nothing. A submission may not, for the Hub may have taken it. */
export const isConnectionLost = (error: unknown): boolean => isConnectionRefused(error) || LOST.has(extractErrorCode(error) ?? '');

/** The read ran into the time limit it was given, and not into one of the network. */
const timedOut = (error: unknown): boolean => error instanceof Error && (error.name === 'TimeoutError' || error.cause !== undefined && timedOut(error.cause));

const netReason = (e: unknown, otherwise = '未知原因'): string => extractErrorCode(e)?.slice(0, 120) ?? (e instanceof Error && e.message ? e.message.slice(0, 120) : otherwise);
const snippetOf = (t: string): string => t.trim().replace(/[。\r\n]+/g, '；').slice(0, 300);
const AGAIN = 'Run the same command again later', CHECK_ADDRESS = 'Check the address given with --hub and the network, then run the same command again', UNREACHABLE = 'The Hub cannot be reached (ECONNREFUSED)';
/** The words of the Hub are quoted: they are in its own language. */
const answered = (status: number, said: string): string => `The Hub answered ${status}${said ? `: ${JSON.stringify(said)}` : ''}`;

export function parseRetryAfterMs(header: string | null, nowMs: number): number | null {
  const t = header?.trim();
  if (!t) return null;
  if (/^\d+(?:\.\d+)?$/.test(t)) { const s = Number(t); return Number.isFinite(s) && s >= 0 ? Math.ceil(s * 1000) : null; }
  if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[, ]/i.test(t)) return null;
  const ts = Date.parse(t);
  return Number.isFinite(ts) ? Math.max(0, ts - nowMs) : null;
}

type WaitDecision = { retry: true; waitMs: number } | { retry: false; reason: 'exceeds_budget' | 'exhausted'; elapsedMs: number; requestedMs?: number };
function decideRetryWait(retryAfterMs: number | null, elapsedMs: number, maxWaitMs: number, state: { backoffIndex: number; zeroDelayRetries: number }): WaitDecision {
  const remainingMs = Math.max(0, maxWaitMs - elapsedMs);
  if (remainingMs <= 0) return { retry: false, reason: 'exhausted', elapsedMs };
  if (retryAfterMs !== null) {
    if (retryAfterMs > remainingMs) return { retry: false, reason: 'exceeds_budget', elapsedMs, requestedMs: retryAfterMs };
    if (retryAfterMs === 0) { if (state.zeroDelayRetries < MAX_ZERO_DELAY_RETRIES) { state.zeroDelayRetries++; return { retry: true, waitMs: 0 }; } }
    else { state.zeroDelayRetries = 0; return { retry: true, waitMs: retryAfterMs }; }
  } else state.zeroDelayRetries = 0;
  return { retry: true, waitMs: Math.min(BACKOFF_STEPS_MS[Math.min(state.backoffIndex++, BACKOFF_STEPS_MS.length - 1)]!, remainingMs) };
}

function exhaustedError(kind: 'read' | 'submit', factSummary: string, attempts: number, maxWaitMs: number, decision: Extract<WaitDecision, { retry: false }>, extra: { status?: number; code?: string; cause?: unknown }, english?: string): RetryExhaustedError {
  const head = kind === 'submit' ? `${factSummary}（这次提交没有执行）` : factSummary, wait = `已等待 ${fmtSec(decision.elapsedMs)} 秒并尝试 ${attempts} 次`;
  const fact = decision.reason === 'exceeds_budget' ? `${head}，${wait}，Hub 要求等待 ${fmtSec(decision.requestedMs!)} 秒超过最多等待 ${fmtSec(maxWaitMs)} 秒上限` : `${head}，${wait}仍未恢复`;
  const next = kind === 'submit' ? (decision.reason === 'exceeds_budget' ? '请等待 Hub 恢复后原样重新提交' : '请待 Hub 恢复后原样重新提交') : (decision.reason === 'exceeds_budget' ? '请等待 Hub 恢复后用同一命令重试' : '请等待 Hub 恢复或确认网络可达后用同一命令重试');
  const tried = `after ${fmtSec(decision.elapsedMs)} s and ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}`;
  const lasted = decision.reason === 'exceeds_budget' ? `${tried} the Hub asks for a wait of ${fmtSec(decision.requestedMs!)} s, more than the ${fmtSec(maxWaitMs)} s allowed` : `it was the same ${tried}`;
  const for_model = english === undefined ? undefined : { fact: `${english}; ${lasted}`, next_action: 'Run the same command again when the Hub is back' };
  return new RetryExhaustedError('temporarily_unavailable', fact, next, { ...extra, for_model, waitedMs: decision.elapsedMs, attempts });
}

export async function fetchBytesOnce(
  url: string, bearer: string, limit: number,
  options?: { fetch?: FetchLike; timeoutMs?: number; timing?: RetryTiming; oversizeMessage?: string; ifNoneMatch?: string; cachedBytes?: Uint8Array },
): Promise<{ bytes: Uint8Array; digest: string | null; etag: string | null; cached?: true }> {
  const fetchFn = options?.fetch ?? fetch, timeoutMs = options?.timeoutMs ?? READ_TIMEOUT_MS, nowMs = (options?.timing ?? DEFAULT_TIMING).now();
  let reply: Response;
  try {
    reply = await fetchFn(url, { headers: { authorization: `Bearer ${bearer}`, ...(options?.ifNoneMatch ? { 'if-none-match': options.ifNoneMatch } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') throw errorWithCode(`Hub ${fmtSec(timeoutMs)} 秒内没有答复`, '请稍后用同一命令重试', 'ETIMEDOUT', error, { fact: `The Hub gave no answer within ${fmtSec(timeoutMs)} s`, next_action: AGAIN });
    if (isConnectionRefused(error)) throw errorWithCode('Hub 不可达（ECONNREFUSED）', '请确认 --hub 地址与网络连接后用同一命令重试', 'ECONNREFUSED', error, { fact: UNREACHABLE, next_action: CHECK_ADDRESS });
    throw errorWithCode(`未取得 Hub 答复（${netReason(error)}）`, '请检查 --hub 地址与网络可达后用同一命令重试', extractErrorCode(error), error, { fact: `No answer came from the Hub (${netReason(error, 'cause unknown')})`, next_action: CHECK_ADDRESS });
  }
  if (reply.status === 503) {
    const retryAfterMs = parseRetryAfterMs(reply.headers.get('retry-after'), nowMs);
    let snip = ''; try { snip = snippetOf(await reply.text()); } catch { snip = ''; }
    throw new TransientHubReplyError(503, snip ? `Hub 答复 503：${snip}` : 'Hub 答复 503', retryAfterMs, answered(503, snip));
  }
  if (reply.status === 304 && options?.cachedBytes !== undefined && options.cachedBytes.byteLength <= limit) {
    return { bytes: options.cachedBytes, digest: sha256(options.cachedBytes), etag: reply.headers.get('etag') ?? options.ifNoneMatch ?? null, cached: true };
  }
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await reply.arrayBuffer()); }
  catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') throw errorWithCode(`Hub ${fmtSec(timeoutMs)} 秒内没有传完答复`, '请稍后用同一命令重试', 'ETIMEDOUT', error, { fact: `The Hub did not finish its answer within ${fmtSec(timeoutMs)} s`, next_action: AGAIN });
    throw errorWithCode(`未完整取得 Hub 答复（${netReason(error)}）`, '请稍后用同一命令重试', extractErrorCode(error), error, { fact: `The answer of the Hub did not arrive whole (${netReason(error, 'cause unknown')})`, next_action: AGAIN });
  }
  if (!reply.ok) { const snip = snippetOf(new TextDecoder().decode(bytes)); throw new HubReplyError(reply.status, `Hub 答复 ${reply.status}：${snip}`, answered(reply.status, snip)); }
  if (bytes.length > limit) throw new HubCallError('invalid_parameters', options?.oversizeMessage ?? `Hub 答复超过 ${Math.floor(limit / (1024 * 1024))} MiB 上限`, '按本次读取限额缩小来源，或由维护者检查声明后重试', { for_model: { fact: `The answer of the Hub is over the limit of ${Math.floor(limit / (1024 * 1024))} MiB`, next_action: 'Read a smaller source, or the maintainer checks the limit' } });
  const digest = /^sha-256=:([A-Za-z0-9+/=]+):$/.exec(reply.headers.get('content-digest') ?? '');
  return { bytes, digest: digest ? Buffer.from(digest[1], 'base64').toString('hex') : null, etag: reply.headers.get('etag') };
}
export const getOnce = async (url: string, bearer: string, options?: { fetch?: FetchLike; timeoutMs?: number; timing?: RetryTiming }): Promise<Uint8Array> => (await fetchBytesOnce(url, bearer, MAX_BYTES, options)).bytes;
export const get = (url: string, bearer: string): Promise<Uint8Array> => getOnce(url, bearer);

export async function fetchBytesRetrying(
  url: string, bearer: string, limit: number, control?: RetryControl & { oversizeMessage?: string; ifNoneMatch?: string; cachedBytes?: Uint8Array },
): Promise<{ bytes: Uint8Array; digest: string | null; etag?: string | null; cached?: true }> {
  const cache = control?.hooks?.localSourceCache?.(url, bearer, limit, control.sourceCacheDirectory) ?? null, hit = await cache?.load();
  if (hit) return { bytes: hit, digest: null, cached: true };
  const timing = control?.timing ?? DEFAULT_TIMING, maxWaitMs = control?.maxWaitMs ?? READ_RETRY_BUDGET_MS, startedAt = timing.now(), state = { backoffIndex: 0, zeroDelayRetries: 0 };
  for (let attempts = 1; ; attempts++) {
    try {
      const result = await fetchBytesOnce(url, bearer, limit, { fetch: control?.fetch, timeoutMs: control?.timeoutMs ?? READ_TIMEOUT_MS, timing, oversizeMessage: control?.oversizeMessage, ifNoneMatch: control?.ifNoneMatch, cachedBytes: control?.cachedBytes });
      if (!result.cached) {
        if (cache && sha256(result.bytes) !== cache.digest) throw new HubCallError('invalid_parameters', '来源字节与运行绑定摘要不一致', '重新获取与声明摘要一致的原件，检查运行绑定后重试', { for_model: { fact: 'The bytes of the source do not have the digest that the run binds', next_action: 'The maintainer checks the source that the run binds; then read it again' } });
        if (cache && result.digest !== null && result.digest !== sha256(result.bytes)) throw new HubCallError('invalid_parameters', '来源响应的摘要头与字节不一致', '恢复摘要头与来源字节一致的原件后重试', { for_model: { fact: 'The digest in the header of the answer is not the digest of the bytes of the source', next_action: 'The maintainer checks the source on the Hub; then read it again' } });
        await cache?.save(result.bytes);
      }
      return result;
    } catch (error) {
      // A connection that breaks once ended a whole compile until 2026-12-24, and somebody had to start it again. Its own time limit has passed where the Hub did not answer in time.
      const transient = error instanceof TransientHubReplyError, refused = isConnectionRefused(error), lost = refused || isConnectionLost(error) && !timedOut(error);
      if (!transient && !lost) throw error;
      const decision = decideRetryWait(transient ? error.retryAfterMs : null, Math.max(0, timing.now() - startedAt), maxWaitMs, state);
      if (!decision.retry) throw exhaustedError('read', transient ? error.summary : refused ? 'Hub 不可达（ECONNREFUSED）' : `未取得 Hub 答复（${netReason(error)}）`, attempts, maxWaitMs, decision, { status: transient ? 503 : undefined, code: transient ? undefined : extractErrorCode(error), cause: error }, transient ? error.english : refused ? UNREACHABLE : `No answer came from the Hub (${netReason(error, 'cause unknown')})`);
      await timing.pause(decision.waitMs);
    }
  }
}
export const getRetrying = async (url: string, bearer: string, control?: RetryControl): Promise<Uint8Array> => (await fetchBytesRetrying(url, bearer, MAX_BYTES, control)).bytes;

export function knowledgeFiles(bytes: Uint8Array, run: string): { outputs: Array<{ name: string; bytes: Uint8Array }>; knowledge: RunKnowledge } {
  let lines: unknown[];
  try { lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
  catch { throw new Error('Hub 给的知识根不是逐行的 UTF-8 JSON，什么都没有写入'); }
  const [head, ...nodes] = lines;
  if (!isRecord(head) || head.schema !== 'run-knowledge@1' || head.run !== run || typeof head.root !== 'string' || head.nodes !== nodes.length) throw new Error(`Hub 给的知识根不是 --run 指定的 ${run} 的，或行数与首行不符，什么都没有写入`);
  const texts = new Map<string, string[]>(); let entries = 0;
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.path !== 'string' || !node.path.startsWith('/') || !Array.isArray(node.children) || !Array.isArray(node.entries)) throw new Error('Hub 给的知识根里有不合式的节点，什么都没有写入');
    const top = node.path.split('/')[1] ?? '', file = top === '' ? 'root.txt' : `${SAFE_FILE.test(top) ? top : `subtree-${sha256(top).slice(0, 12)}`}.txt`;
    const block = texts.get(file) ?? []; texts.set(file, block);
    block.push(`# ${node.path}`);
    const children = node.children.filter(isRecord).map((c) => String(c.name));
    if (children.length) block.push(`  子节点 ${children.length} 个：${children.join('、')}`);
    for (const entry of node.entries) {
      if (!isRecord(entry) || typeof entry.statement !== 'string' || typeof entry.reference !== 'string') throw new Error('Hub 给的知识根里有不合式的条目，什么都没有写入');
      entries++; block.push(`· ${entry.statement}`);
      if (typeof entry.applicability === 'string' && entry.applicability) block.push(`  适用 ${entry.applicability}`);
      block.push(`  引用 ${entry.reference}`);
    }
    block.push('');
  }
  const outputs: Array<{ name: string; bytes: Uint8Array }> = [{ name: join('knowledge', 'nodes.jsonl'), bytes }], files: Array<{ file: string; bytes: number }> = [];
  for (const [file, block] of texts) { const text = Buffer.from(block.join('\n') + '\n'); outputs.push({ name: join('knowledge', file), bytes: text }); files.push({ file, bytes: text.length }); }
  const knowledge: RunKnowledge = { root: head.root, composition: typeof head.composition === 'string' ? head.composition : null, nodes: nodes.length, entries, sha256: sha256(bytes), files: files.map((f) => f.file) };
  outputs.push({ name: join('knowledge', 'index.json'), bytes: json({ run, root: knowledge.root, composition: knowledge.composition, nodes: knowledge.nodes, entries, sha256: knowledge.sha256, files }) });
  return { outputs, knowledge };
}

export async function downloadRunRetrying(origin: string, bearer: string, run: string, out: string, control?: RetryControl): Promise<{ run: string; out: string; items: number; sources: number; withheld: string[]; knowledge: RunKnowledge | null; files: Record<string, string> }> {
  const hooks = control?.hooks;
  if (hooks?.assertEmptyOutput) await hooks.assertEmptyOutput(out);
  const raw = await getRetrying(`${origin}/run-export/${run}/run`, bearer, control);
  let exported: unknown;
  try { exported = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { throw new HubCallError('invalid_parameters', 'Hub 的运行导出不是完整的 UTF-8 JSON', '重新下载完整运行导出，检查编码与协议版本后重试'); }
  if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run)) throw new HubCallError('invalid_parameters', 'Hub 的运行导出不合式', '按 run-export@1 检查运行导出与协议版本后重新下载');
  const record = exported.run;
  if (record.run !== run) throw new HubCallError('invalid_parameters', 'Hub 导出的运行不是 --run 指定的运行，什么都没有写入', '检查本次运行号和导出身份后重新下载');
  const items = Array.isArray(record.items) ? record.items : [], bindings = Array.isArray(record.sources) ? record.sources.filter(isRecord) : [];
  const outputs: Array<{ name: string; bytes: Uint8Array }> = [{ name: 'run.json', bytes: json(record) }], width = String(Math.max(items.length - 1, 0)).length;
  items.forEach((item, index) => outputs.push({ name: join('items', `${String(index).padStart(width, '0')}.json`), bytes: json(item) }));
  const fetched = new Map<string, Uint8Array | 'withheld'>(), names = hooks?.sourceMaterialNames?.(bindings), manifest: DownloadSourceMaterial[] = [], withheld: string[] = [];
  const str = (v: unknown) => typeof v === 'string' ? v : null;
  for (const [index, b] of bindings.entries()) {
    const digest = SOURCE_REFERENCE.exec(String(b.reference))?.[1];
    if (typeof b.reference !== 'string') throw new HubCallError('invalid_parameters', '来源清单缺少可核验的引用身份', '重新下载正确运行记录，按原声明绑定来源后重试');
    if (!digest) { manifest.push({ slot: str(b.slot), role: str(b.role), reference: b.reference, label: str(b.label), media_type: str(b.media_type), file: null, sha256: null }); continue; }
    if (!fetched.has(digest)) {
      try { const bytes = await getRetrying(`${origin}/run-export/${run}/sources/${digest}`, bearer, control); if (sha256(bytes) !== digest) throw new HubCallError('invalid_parameters', '来源字节与运行绑定摘要不一致', '重新获取与声明摘要一致的原件后重试'); fetched.set(digest, bytes); }
      catch (error) { if (!(error instanceof HubReplyError && error.status === 403)) throw error; fetched.set(digest, 'withheld'); withheld.push(digest); }
    }
    const bytes = fetched.get(digest)!, file = bytes === 'withheld' ? null : (names ? names[index] ?? null : `sources/${digest}`);
    if (file && !outputs.some((o) => o.name === file)) outputs.push({ name: file, bytes: bytes as Uint8Array });
    manifest.push({ slot: str(b.slot), role: str(b.role), reference: String(b.reference), label: str(b.label), media_type: str(b.media_type), file, sha256: digest, ...(bytes === 'withheld' ? { withheld: 'the Hub does not give this account the bytes of this source' } : {}) });
  }
  outputs.push({ name: 'sources.json', bytes: json(manifest) });
  let knowledge: RunKnowledge | null = null;
  const rootId = str(record.root);
  const basisIds = rootId && Array.isArray(record.target_basis) ? record.target_basis.flatMap((c) => isRecord(c) && isRecord(c.statement) && isRecord(c.statement.data) && c.statement.data.root === rootId && typeof c.statement.data.composition === 'string' ? [c.statement.data.composition] : []) : [];
  const knowledgeCache = rootId ? hooks?.localKnowledgeCache?.(origin, bearer, rootId, new Set(basisIds).size === 1 ? basisIds[0]! : null, KNOWLEDGE_MAX_BYTES, control?.sourceCacheDirectory) ?? null : null;
  const toKnowledge = hooks?.knowledgeFiles ?? knowledgeFiles;
  const cachedKnowledge = await knowledgeCache?.load(run);
  if (cachedKnowledge) try { const made = toKnowledge(cachedKnowledge.bytes, run); outputs.push(...made.outputs); knowledge = made.knowledge; } catch { }
  if (!knowledge) {
    try {
      const batch = await fetchBytesRetrying(`${origin}/run-export/${run}/knowledge`, bearer, KNOWLEDGE_MAX_BYTES, control);
      if (batch.digest === null || sha256(batch.bytes) !== batch.digest) throw new HubCallError('invalid_parameters', '知识根的字节与 Hub 给的摘要不符，什么都没有写入', '按绑定摘要恢复知识根原件，检查完整性后重新下载');
      let made: ReturnType<typeof knowledgeFiles>;
      try { made = toKnowledge(batch.bytes, run); } catch (error) { throw new HubCallError('invalid_parameters', error instanceof Error ? error.message : '知识根批量资料格式不完整', '按锁定运行与知识根声明恢复完整批量资料后重试'); }
      outputs.push(...made.outputs); knowledge = made.knowledge; await knowledgeCache?.save(batch.bytes, batch.etag ?? undefined);
    } catch (error) { if (!(error instanceof HubReplyError && error.status === 404)) throw error; }
  }
  const present = await readdir(out).catch(() => []);
  if (present.length) throw new HubCallError('occupied', hooks ? '输出目录在下载期间出现已有文件，不覆盖' : `--out 目录 ${out} 里已有文件（${present.slice(0, 3).join('、')}），不覆盖；另选一个新目录重取`, '另选新的空目录下载', { path: out });
  await mkdir(join(out, 'items'), { recursive: true, mode: 0o700 }); await mkdir(join(out, 'sources'), { recursive: true, mode: 0o700 });
  if (knowledge) await mkdir(join(out, 'knowledge'), { recursive: true, mode: 0o700 });
  const files: Record<string, string> = {}, written: string[] = [];
  try { for (const { name, bytes } of outputs) { const path = join(out, name); await writeNew(path, bytes); written.push(path); files[name] = sha256(bytes); } }
  catch (error) { await Promise.all(written.map((path) => rm(path, { force: true }))); throw error; }
  return { run, out, items: items.length, sources: [...fetched.values()].filter((v) => v !== 'withheld').length, withheld, knowledge, files };
}
export const downloadRun = (origin: string, bearer: string, run: string, out: string) => downloadRunRetrying(origin, bearer, run, out, { maxWaitMs: 0 });

export async function submitResultRetrying(origin: string, bearer: string, submission: unknown, control?: RetryControl): Promise<{ text: string; failed: boolean }> {
  const fetchFn = control?.fetch ?? fetch, timing = control?.timing ?? DEFAULT_TIMING, timeoutMs = control?.timeoutMs ?? SUBMIT_TIMEOUT_MS, maxWaitMs = control?.maxWaitMs ?? SUBMIT_RETRY_BUDGET_MS;
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'submit_result', arguments: submission } }), startedAt = timing.now(), state = { backoffIndex: 0, zeroDelayRetries: 0 };
  for (let attempts = 1; ; attempts++) {
    let reply: Response, body: string;
    try {
      reply = await fetchFn(`${origin}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: payload, signal: AbortSignal.timeout(timeoutMs) });
      body = await reply.text();
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') throw errorWithCode(`Hub ${fmtSec(timeoutMs)} 秒内没有答复，核验可能还在进行，没有自动重发`, '请先查回原调用读运行记录确认是否已受理再决定是否重新提交', 'ETIMEDOUT', error);
      if (isConnectionRefused(error)) throw errorWithCode('Hub 不可达（ECONNREFUSED），连接被拒且提交未确认，没有自动重发', '请先查回原调用或确认 Hub 恢复后再决定是否重新提交', 'ECONNREFUSED', error);
      throw errorWithCode(`未完整取得提交答复（${netReason(error)}），这次提交结果不明，没有自动重发`, '请先查回原调用确认是否已受理再决定是否重新提交', extractErrorCode(error), error);
    }
    if (reply.status === 503 && (reply.headers.get(NOT_EXECUTED.header) === NOT_EXECUTED.value || body.includes(RETRY_BODY_MARKER))) {
      const decision = decideRetryWait(parseRetryAfterMs(reply.headers.get('retry-after'), timing.now()), Math.max(0, timing.now() - startedAt), maxWaitMs, state);
      const snip = snippetOf(body), summary = snip ? `Hub 答复 503：${snip}` : 'Hub 答复 503';
      if (!decision.retry) throw exhaustedError('submit', summary, attempts, maxWaitMs, decision, { status: 503 });
      await timing.pause(decision.waitMs);
      continue;
    }
    if (!reply.ok) {
      const snip = snippetOf(body), summary = snip ? `Hub 答复 ${reply.status}：${snip}` : `Hub 答复 ${reply.status}`;
      if (reply.status === 503) throw new HubCallError('temporarily_unavailable', `${summary}，未能确认这次调用是否执行，没有自动重发`, '请先查回原调用确认是否已受理再决定是否重新提交');
      if (reply.status >= 500 || reply.status === 408 || reply.status === 429) throw new HubCallError('temporarily_unavailable', `${summary}，提交结果不明，没有自动重发`, '请先查回原调用确认是否已受理再决定是否重新提交');
      throw new HubReplyError(reply.status, summary, answered(reply.status, snip));
    }
    let answer: unknown;
    try { answer = JSON.parse(body); } catch { throw new HubCallError('temporarily_unavailable', 'Hub 的答复不是完整的 JSON，提交结果不明，没有自动重发', '请先查回原调用确认是否已受理再决定是否重新提交'); }
    if (isRecord(answer) && isRecord(answer.error)) throw new HubCallError('temporarily_unavailable', `Hub 以 JSON-RPC code ${typeof answer.error.code === 'number' ? answer.error.code : '未声明'} 拒绝本次调用`, '请检查原调用的结构化 RPC 错误和运行记录；没有明确未执行证明时先查回原调用，不自动重发');
    const result = isRecord(answer) && isRecord(answer.result) ? answer.result : null, content = Array.isArray(result?.content) ? result.content : [];
    const text = content.flatMap((part) => (isRecord(part) && typeof part.text === 'string' ? [part.text] : [])).join('\n');
    if (result === null || !text) throw new HubCallError('temporarily_unavailable', 'Hub 的答复没有文字内容，提交结果未确认', '请先查回原调用的运行记录确认结果，不自动重新提交');
    return { text, failed: result.isError === true };
  }
}
export const submitResult = (origin: string, bearer: string, submission: unknown) => submitResultRetrying(origin, bearer, submission, { maxWaitMs: 0 });

export async function requireBearerToken(readToken: () => Promise<string> = tokenFromStdin): Promise<string> {
  const bearer = await readToken(), placeholder = /^%([A-Z][A-Z0-9_]*)%$/.exec(bearer);
  if (placeholder) throw new HubCallError('permission_denied', `Circle 里没有存密钥 ${placeholder[1]}（标准输入收到的是原样的占位符），什么都没有发出`, `请所有者/管理员用 /secrets ${placeholder[1]} 存入 Hub 令牌后，再重跑本命令`, { for_model: { fact: `Circle holds no secret ${placeholder[1]} (standard input brought the placeholder as it stands); nothing was sent`, next_action: `The owner or an administrator stores the Hub token with /secrets ${placeholder[1]}; then run this command again` } });
  if (!/^[\x21-\x7e]{8,4096}$/.test(bearer)) {
    const detail = bearer.length ? '标准输入收到的令牌包含空白、换行或长度不在 8..4096 可见 ASCII 范围内' : "标准输入为空，常见原因是 node 命令行与 <<'EOF' 之间多打了换行或漏了 <<'EOF'";
    const why = bearer.length ? 'what came has white space or a line break in it, or is not 8 to 4096 visible ASCII characters' : "it is empty; often a line break stands between the node command and <<'EOF', or <<'EOF' is missing";
    throw new HubCallError('invalid_parameters', `标准输入里没有令牌（${detail}）`, "请把 node 命令行与 <<'EOF' 写在同一行（空格隔开，切勿在 <<'EOF' 前换行），下一行只写 %HUB_TOKEN%，再一行只写 EOF", { for_model: { fact: `There is no token on standard input (${why})`, next_action: "Write <<'EOF' on the line of the node command, behind a space, then a line with %HUB_TOKEN% alone and a line with EOF alone" } });
  }
  return bearer;
}
export const bearerFrom = requireBearerToken;

export function hubOrigin(value: string): string {
  try { const url = new URL(value); if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(); return url.origin; }
  catch { throw new Error('--hub 必须是 Hub 的 http 或 https 地址（与 MCP 条目同一台）'); }
}

const ENTRY = { file: { message: '普通文件', english: 'regular file' }, directory: { message: '普通目录', english: 'regular directory' } } as const;
function submittedError(error: unknown, flag: string, path: string, entry: keyof typeof ENTRY): never {
  if (error instanceof HubCallError) throw error;
  const { message: kind, english: named } = ENTRY[entry];
  const code = typeof (error as Error & { code?: unknown })?.code === 'string' ? (error as Error & { code: string }).code : '';
  const cat: HubErrorCategory = code === 'ENOENT' || code === 'ENOTDIR' ? 'not_found' : code === 'EACCES' || code === 'EPERM' ? 'permission_denied' : code === 'EEXIST' || code === 'EBUSY' ? 'occupied' : 'invalid_parameters';
  const fact = code === 'ENOENT' || code === 'ENOTDIR' ? `文件位置不存在或不是目录${path ? '：' + path : ''}` : code === 'EACCES' || code === 'EPERM' ? `本机文件操作被系统权限拒绝${path ? '：' + path : ''}` : '本机读取失败';
  const why = code === 'ENOENT' || code === 'ENOTDIR' ? 'the path does not exist or is not a directory' : code === 'EACCES' || code === 'EPERM' ? 'the operating system refused access to it' : 'reading it failed';
  throw new HubCallError(cat, `--${flag} 指定的${kind}无法读取：${fact}`, `检查 --${flag} 的${kind}；按本次文件参数检查位置，提供存在的普通文件或目录后重试`, {
    path, legal_form: `--${flag} <${kind}>`, cause: error, for_model: { fact: `The ${named} for --${flag} cannot be read: ${why}${path ? `: ${path}` : ''}`, next_action: `Give an existing ${named} with --${flag}`, legal_form: `--${flag} <${named}>` },
  });
}

export async function readSubmittedFileBytes(filePath: string, flag: string): Promise<Buffer> {
  const info = await lstat(filePath).catch((e) => submittedError(e, flag, filePath, 'file'));
  if (info.isSymbolicLink() || !info.isFile()) throw new HubCallError('invalid_parameters', `--${flag} 指定的路径不是普通文件`, `请为 --${flag} 提供工作目录内的普通文件后重试`, { path: filePath, for_model: { fact: `The path for --${flag} is not a regular file`, next_action: `Give a regular file inside the working directory with --${flag}` } });
  const tooLarge = () => new HubCallError('invalid_parameters', `--${flag} 文件超过 16 MiB 上限`, '请拆分或精简该文件后重试', { path: filePath, for_model: { fact: `The file for --${flag} is over the limit of 16 MiB`, next_action: 'Split the file or make it shorter' } });
  if (info.size > MAX_BYTES) throw tooLarge();
  const bytes = await readFile(filePath).catch((e) => submittedError(e, flag, filePath, 'file'));
  if (bytes.length > MAX_BYTES) throw tooLarge();
  return bytes;
}

export function parseSubmittedJson(flag: string, fileName: string, bytes: Uint8Array, repairHint: string): unknown {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new HubCallError('invalid_parameters', `--${flag} 目录下的 ${fileName} 不是有效的 UTF-8 JSON 文本`, `请检查编码并用 UTF-8 重写该文件后${repairHint}`, { path: fileName, for_model: { fact: `${fileName} for --${flag} is not valid UTF-8`, next_action: 'Write the file again as UTF-8 JSON' } }); }
  try { return JSON.parse(text); }
  catch (error) { throw new HubCallError('invalid_parameters', `--${flag} 目录下的 ${fileName} 不是合法的 UTF-8 JSON（${error instanceof Error ? error.message : '无法解析'}）`, `请按 JSON 格式修改该文件后${repairHint}`, { path: fileName, for_model: { fact: `${fileName} for --${flag} is not valid JSON: ${(error as Error).message}`, next_action: 'Correct the JSON there' } }); }
}

export async function readSubmittedItemFiles(directory: string, options: SubmittedItemFilesOptions): Promise<Array<{ [key: string]: unknown }>> {
  const names = (await readdir(directory).catch((e) => submittedError(e, options.flag, directory, 'directory'))).filter((n) => n.endsWith('.json')).sort();
  if (!names.length) throw new HubCallError('not_found', `--${options.flag} 目录里没有 .json 文件`, `请先写入${options.itemKind} JSON 文件再${options.repairHint}`, { path: directory });
  const items: Array<{ [key: string]: unknown }> = [], seen = new Map<string, string>();
  for (const name of names) {
    const validated = options.validateItem(parseSubmittedJson(options.flag, name, await readSubmittedFileBytes(join(directory, name), options.flag), options.repairHint), name);
    if (typeof validated.item !== 'string' || !validated.item) throw new HubCallError('invalid_parameters', `--${options.flag} 目录下的 ${name} 缺少非空字符串字段 "item"`, `请补齐后${options.repairHint}`, { path: name });
    const earlier = seen.get(validated.item);
    if (earlier !== undefined) throw new HubCallError('occupied', `${earlier} 和 ${name} 是同一个条目`, '每个条目只留一个文件后重试', { path: name });
    seen.set(validated.item, name); items.push(validated);
  }
  return items;
}

export async function itemFiles(directory: string, shape: (value: { [key: string]: unknown }) => { [key: string]: unknown } = (v) => v): Promise<Array<{ [key: string]: unknown }>> {
  return readSubmittedItemFiles(directory, { flag: 'plans', itemKind: '条目', repairHint: '重试', validateItem: (v, name) => {
    const row = isRecord(v) ? shape(v) : v;
    if (!isRecord(row) || typeof row.item !== 'string' || !row.item || typeof row.handling !== 'string') throw new HubCallError('invalid_parameters', `${name} 不是一个条目；写 {"item":"<编号>","handling":"handled","slots":{"plan":[…]}}`, '请按格式修正条目后重试', { path: name });
    return row;
  } });
}
