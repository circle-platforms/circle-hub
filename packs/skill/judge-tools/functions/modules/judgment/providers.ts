import { createHash, X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { formatJudgmentCallError } from './calibration.ts';
import type { JevAnswer, JevQuestion, JudgeBatchInput, JudgmentGate, JudgmentOutcome, JudgmentProvider, JudgmentResilienceGuard, JudgmentResultEntry, NormalizedJudgmentAnswer } from './types.ts';
import type { CallErrorCategory } from './vocabulary.ts';

export const DEFAULT_JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const JEV_EXACT_VERSION = /^[A-Za-z][A-Za-z0-9_-]*-\d+\.\d+\.\d+$/u;
export const PLUMB_GATEWAY_LIMITS = Object.freeze({ maxQuestions: 32, maxPairs: 256, maxBodyBytes: 1_048_576, stateEstTokens: 1_400, fidelityStateEstTokens: 2_400 });
const API_KEY_PATTERN = /^[A-Za-z0-9._~+/-]+=*$/, MAX_KEY_LENGTH = 4096, MAX_ANSWERS_BYTES = 16 * 1024 * 1024;
const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/gu, BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/giu;

export interface JudgmentClock { now: () => number; pause: (ms: number) => Promise<void>; random?: () => number }
export interface JudgmentRetryPolicy { maxElapsedMs?: number; baseDelayMs?: number; maxDelayMs?: number; jitter?: 'none' | 'full'; maxZeroDelayRetries?: number }
export type ResilientHttpFetch = (input: string | URL, init: RequestInit, opts: {
  clock?: JudgmentClock; fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  breaker?: JudgmentResilienceGuard; breakerKey?: string; timeoutMs?: number; extraRetryStatuses?: ReadonlySet<number>;
  retryTransientNetwork?: boolean; policy?: Partial<JudgmentRetryPolicy>;
}) => Promise<Response>;

const defaultHttpFetch: ResilientHttpFetch = async (input, init, opts) => {
  const signal = opts.timeoutMs && !init.signal ? AbortSignal.timeout(opts.timeoutMs) : init.signal;
  return (opts.fetch ?? fetch)(input, { ...init, ...(signal ? { signal } : {}) });
};
export const estimateJudgmentTokens = (text: string): number => !text ? 0 : Math.ceil((text.match(CJK_RE)?.length ?? 0) + (text.length - (text.match(CJK_RE)?.length ?? 0)) / 3.5);
export const judgmentSha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
export const redactJudgmentSecret = (text: string, extra: readonly (string | undefined)[] = []): string => {
  let out = text.replace(BEARER_RE, 'Bearer [REDACTED]').replace(/\bplumb_sk_[A-Za-z0-9_-]{8,}\b/gu, 'plumb_sk_[REDACTED]');
  for (const s of extra) if (typeof s === 'string' && s.length >= 6) out = out.split(s).join('[REDACTED]');
  return out;
};
export const stableJson = (value: unknown): string => {
  const norm = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(norm);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) { const m = (v as Record<string, unknown>)[k]; if (m !== undefined) out[k] = norm(m); }
    return out;
  };
  return JSON.stringify(norm(value));
};
export async function writeJudgmentPrivateFile(filePath: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const h = await open(filePath, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
  try { await h.writeFile(content); } finally { await h.close(); }
}
async function appendPrivateJsonl(filePath: string, line: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const h = await open(filePath, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try { await h.writeFile(line.endsWith('\n') ? line : `${line}\n`, 'utf8'); } finally { await h.close(); }
}

export class JudgeCallError extends Error {
  readonly category: CallErrorCategory; readonly status: number; readonly code: string; readonly retryable: boolean; readonly requestId?: string;
  constructor(category: CallErrorCategory, fact: string, next: string, opts: { status?: number; code?: string; retryable?: boolean; requestId?: string; cause?: unknown } = {}) {
    super(formatJudgmentCallError(category, fact, next), opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'JudgeCallError'; this.category = category; this.status = opts.status ?? 0; this.code = opts.code ?? ''; this.retryable = opts.retryable ?? false; this.requestId = opts.requestId;
  }
}

// The X509 verification codes exposed by Node (nodejs.org/api/tls.html#x509-certificate-error-codes), plus the host-name
// check's alternative-name error. The historical Plumb transport (0abe2caa7a) classified certificate errors at the
// request boundary, but its broad TLS/SSL match also included transport failures such as ERR_TLS_HANDSHAKE_TIMEOUT.
const X509_VERIFICATION_ERRORS = new Set([
  'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_CRL', 'UNABLE_TO_DECRYPT_CERT_SIGNATURE', 'UNABLE_TO_DECRYPT_CRL_SIGNATURE',
  'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY', 'CERT_SIGNATURE_FAILURE', 'CRL_SIGNATURE_FAILURE', 'CERT_NOT_YET_VALID',
  'CERT_HAS_EXPIRED', 'CRL_NOT_YET_VALID', 'CRL_HAS_EXPIRED', 'ERROR_IN_CERT_NOT_BEFORE_FIELD', 'ERROR_IN_CERT_NOT_AFTER_FIELD',
  'ERROR_IN_CRL_LAST_UPDATE_FIELD', 'ERROR_IN_CRL_NEXT_UPDATE_FIELD', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_CHAIN_TOO_LONG', 'CERT_REVOKED', 'INVALID_CA',
  'PATH_LENGTH_EXCEEDED', 'INVALID_PURPOSE', 'CERT_UNTRUSTED', 'CERT_REJECTED', 'HOSTNAME_MISMATCH', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);
const CONNECTION_ERRORS = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'ERR_TLS_HANDSHAKE_TIMEOUT',
]);
export function isTlsVerificationErrorCode(code: unknown): code is string {
  return typeof code === 'string' && X509_VERIFICATION_ERRORS.has(code);
}
/** Native request errors can be direct or the cause of a fetch TypeError. A connection outage keeps the plan waiting;
 * a failed certificate check stops the judge call at this gate. */
export function plumbTransportFailure(error: unknown): JudgeCallError | undefined {
  if (!(error instanceof Error) || error instanceof JudgeCallError) return undefined;
  const direct = (error as NodeJS.ErrnoException).code;
  const cause = error.cause instanceof Error ? (error.cause as NodeJS.ErrnoException).code : undefined;
  const certificate = [direct, cause].find(isTlsVerificationErrorCode);
  if (certificate !== undefined) return new JudgeCallError('permission_denied', `TLS 证书校验失败（${certificate}）`, '请确认 --ca-file（或 PLUMB_CA_FILE）与网关主机匹配', { code: certificate, cause: error });
  const connection = [direct, cause].find(code => typeof code === 'string' && CONNECTION_ERRORS.has(code));
  const code = connection ?? (error.name === 'TimeoutError' ? 'timeout' : undefined);
  return code === undefined ? undefined : new JudgeCallError('temporarily_unavailable', `连接操作失败（${code}）`, '由运行者检查当前连接目标与服务状态后重试同一请求', { code, cause: error });
}

export interface ScriptedJudgmentProviderOptions { modelVersion?: string; advisoryOnly?: boolean; handler: (input: JudgeBatchInput) => Promise<JudgmentOutcome> | JudgmentOutcome }
export class ScriptedJudgmentProvider implements JudgmentProvider {
  readonly id = 'scripted' as const; readonly breakerKey = 'scripted:local'; private readonly options: ScriptedJudgmentProviderOptions;
  constructor(options: ScriptedJudgmentProviderOptions) { this.options = options; }
  async judgeBatch(input: JudgeBatchInput): Promise<JudgmentOutcome> {
    const out = await this.options.handler(input);
    return { ...out, provider: 'scripted', model_version: out.model_version ?? this.options.modelVersion ?? input.model ?? 'scripted-1.0', advisory_only: out.advisory_only ?? this.options.advisoryOnly ?? !input.calibration.calibrated };
  }
}
export class ModelJudgmentProvider implements JudgmentProvider {
  readonly id = 'model' as const; readonly breakerKey = 'model:client'; private readonly runModel: (input: JudgeBatchInput) => Promise<JudgmentOutcome>;
  constructor(runModel: (input: JudgeBatchInput) => Promise<JudgmentOutcome>) { this.runModel = runModel; }
  async judgeBatch(input: JudgeBatchInput): Promise<JudgmentOutcome> { return this.runModel(input); }
}

const isLoopback = (host: string): boolean => { const h = host.toLowerCase().replace(/\.+$/u, ''); return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || h === '::1' || /^127(?:\.\d{1,3}){3}$/u.test(h); };
export function validatePlumbBaseUrl(rawUrl: string, allowInsecureHttp = false): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new JudgeCallError('invalid_parameters', '未提供 Plumb 网关地址（--base-url 或 PLUMB_BASE_URL）', '请配置有效网关地址后重试');
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { throw new JudgeCallError('invalid_parameters', `网关地址格式无效（${redactJudgmentSecret(trimmed)}）`, '请传入合法的 http(s) URL'); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new JudgeCallError('invalid_parameters', '网关 URL 不允许包含凭据、查询参数或片段', '请仅保留协议、主机、端口与可选基础路径');
  if (parsed.protocol === 'https:') return trimmed.replace(/\/+$/u, '');
  if (parsed.protocol === 'http:') {
    if (!isLoopback(parsed.hostname) && !allowInsecureHttp) throw new JudgeCallError('permission_denied', `非回环地址不能使用明文 HTTP（${parsed.hostname}）`, '请改用 https:// 与 --ca-file（或显式启用非安全本地调试选项）');
    return trimmed.replace(/\/+$/u, '');
  }
  throw new JudgeCallError('invalid_parameters', `不支持的网关协议 ${parsed.protocol}`, '仅支持 https:（及回环地址 http:）');
}

function normalizeAnswerEntry(raw: Record<string, unknown>): { answer: NormalizedJudgmentAnswer; gate?: JudgmentGate } {
  const inner = (typeof raw.answer === 'object' && raw.answer !== null && !Array.isArray(raw.answer) ? raw.answer : raw) as Record<string, unknown>;
  const rg = (typeof raw.gate === 'object' && raw.gate !== null ? raw.gate : typeof inner.gate === 'object' && inner.gate !== null ? inner.gate : undefined) as Record<string, unknown> | undefined;
  const gate: JudgmentGate | undefined = rg && (rg.action === 'pass' || rg.action === 'review' || rg.action === 'reject') ? {
    action: rg.action, advisory_only: rg.calibrated === false,
    ...(typeof rg.calibration_source === 'string' ? { reason: `source=${rg.calibration_source}` } : typeof rg.reason === 'string' ? { reason: rg.reason } : {}),
    ...(typeof rg.calibrated === 'boolean' ? { calibrated: rg.calibrated } : {}), ...(rg.calibration_source !== undefined ? { calibration_source: rg.calibration_source as string | null } : {}),
    ...(rg.threshold !== undefined ? { threshold: rg.threshold as number | null } : {}), ...(rg.reject_threshold !== undefined ? { reject_threshold: rg.reject_threshold as number | null } : {}),
    ...(rg.score_for_gate !== undefined ? { score_for_gate: rg.score_for_gate as number | null } : {}), ...(rg.none_threshold !== undefined ? { none_threshold: rg.none_threshold as number | null } : {}),
  } : undefined;
  const probs = (typeof inner.probabilities === 'object' && inner.probabilities !== null ? inner.probabilities : undefined) as Record<string, number> | undefined;
  if (inner.type === 'noul' || (inner.choice === undefined && typeof (inner.match ?? inner.value) === 'number')) {
    const s = Number(inner.noul ?? inner.match ?? inner.value ?? probs?.yes ?? 0);
    return { answer: { type: 'noul', noul: s, choice: typeof inner.value === 'string' ? inner.value : s >= 0.5 ? 'yes' : 'no', confidence: s, probabilities: probs ?? { yes: s, no: Math.round((1 - s) * 1e9) / 1e9 } }, gate };
  }
  const choice = String(inner.choice ?? inner.value ?? '');
  return { answer: { type: 'choice', choice, confidence: Number(inner.confidence ?? (probs && choice ? probs[choice] : undefined) ?? 0), probabilities: probs ?? {} }, gate };
}

function gateForAnswer(answer: NormalizedJudgmentAnswer, input: JudgeBatchInput, rawGate?: JudgmentGate): JudgmentGate {
  if (!input.calibration.calibrated) return { action: 'review', advisory_only: true, reason: '该题型未完成标定，只作参考' };
  if (rawGate) return rawGate;
  const passAt = input.calibration.pass_threshold ?? 0.8, rejectAt = input.calibration.reject_threshold ?? 0.2, s = answer.type === 'noul' ? answer.noul : (answer.confidence ?? 0);
  return s >= passAt ? { action: 'pass', advisory_only: false } : s <= rejectAt ? { action: 'reject', advisory_only: false } : { action: 'review', advisory_only: false, reason: '分数位于复核区间' };
}

const isWireUnconfirmed = (v: unknown): boolean => v === 'unconfirmed' || v === '未确认';
const isWireModel = (v: unknown): boolean => v === 'model' || v === '模型';

const buildResult = (rawAns: Record<string, unknown>, input: JudgeBatchInput, mv: string, keepChoiceProb = false): JudgmentResultEntry => {
  const { answer, gate } = normalizeAnswerEntry(rawAns);
  if (keepChoiceProb && answer.type === 'choice' && answer.probabilities?.[answer.choice] !== undefined) answer.confidence = answer.probabilities[answer.choice];
  return { answer, gate: gateForAnswer(answer, input, gate), disclosure: { status: 'unconfirmed', decided_by: 'model', model_version: mv } };
};

function caFingerprintOk(sock: TLSSocket, sha: string, caPem?: string): boolean {
  let cur = sock.getPeerCertificate(true); const seen = new Set<string>();
  while (cur && typeof cur.fingerprint256 === 'string') {
    const hex = cur.fingerprint256.replace(/:/gu, '').toLowerCase();
    if (hex === sha) return true;
    if (!cur.issuerCertificate || cur.issuerCertificate === cur || (hex && seen.has(hex))) break;
    if (hex) seen.add(hex); cur = cur.issuerCertificate;
  }
  return Boolean(sock.authorized && caPem && (caPem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu) ?? []).some((pem) => {
    try { return new X509Certificate(pem).fingerprint256.replace(/:/gu, '').toLowerCase() === sha; } catch { return false; }
  }));
}

function pairCost(q: Record<string, unknown>, task: string): number {
  if (task === 'single_cmd_judge' || task === 'steplist_judge' || task === 'match') return 1;
  const raw = q.candidates ?? q.criteria;
  if (Array.isArray(raw)) { const n = raw.map((c) => typeof c === 'string' ? c : (c as { name?: string })?.name); return n.length >= 2 && n.filter((x) => x === '都不是').length === 1 ? n.length - 1 : raw.length || 1; }
  return typeof raw === 'object' && raw !== null ? Object.keys(raw).length || 1 : task === 'sequence' ? 3 : 1;
}

export interface PlumbProviderConfig {
  baseUrl: string; apiKey?: string; defaultModel?: string; caFile?: string; caSha256?: string; allowInsecureHttp?: boolean;
  cacheDir?: string; noCache?: boolean; auditOut?: string; maxBodyBytes?: number; batchSize?: number; clock?: JudgmentClock;
  retryPolicy?: Partial<JudgmentRetryPolicy>; fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  httpFetch?: ResilientHttpFetch; wireQuestions?: Record<string, Record<string, unknown>>;
}

export class PlumbJudgmentProvider implements JudgmentProvider {
  readonly id = 'plumb' as const; readonly breakerKey: string;
  private readonly config: PlumbProviderConfig; private readonly baseUrl: string; private readonly caSha?: string; private cachedCaPem?: string;
  constructor(config: PlumbProviderConfig) {
    this.config = config; this.baseUrl = validatePlumbBaseUrl(config.baseUrl, config.allowInsecureHttp); this.breakerKey = new URL(this.baseUrl).origin;
    if (config.caSha256?.trim()) {
      const cleaned = config.caSha256.trim().replace(/^sha256:/iu, '').replace(/:/gu, '').toLowerCase();
      if (!/^[0-9a-f]{64}$/u.test(cleaned)) throw new JudgeCallError('invalid_parameters', 'CA 指纹格式无效', '请提供 64 位 SHA-256 十六进制字符串');
      this.caSha = cleaned;
    }
  }
  private async tlsCaPem(): Promise<string | undefined> {
    if (!this.config.caFile) return undefined;
    if (this.cachedCaPem !== undefined) return this.cachedCaPem;
    const h = await open(this.config.caFile, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { return (this.cachedCaPem = await h.readFile('utf8')); } finally { await h.close(); }
  }
  private async tlsFetch(urlStr: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const t = new URL(urlStr), ca = t.protocol === 'https:' ? await this.tlsCaPem() : undefined, bodyStr = typeof init.body === 'string' ? init.body : undefined;
    const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined), ...(bodyStr ? { 'Content-Length': String(Buffer.byteLength(bodyStr)) } : {}) };
    return await new Promise((resolve, reject) => {
      const req = (t.protocol === 'https:' ? https : http).request({ protocol: t.protocol, hostname: t.hostname, port: t.port || (t.protocol === 'https:' ? 443 : 80), path: `${t.pathname}${t.search}`, method: init.method ?? 'GET', headers, timeout: timeoutMs, ...(t.protocol === 'https:' ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : {}) }, (res) => {
        if (t.protocol === 'https:' && this.caSha && !caFingerprintOk(res.socket as TLSSocket, this.caSha, ca)) { res.resume(); req.destroy(); reject(new JudgeCallError('permission_denied', '网关 TLS 证书链路指纹与预设 --ca-sha256 不匹配', '请检查网关证书后再连接', { code: 'ca_fingerprint_mismatch' })); return; }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500, headers: Object.fromEntries(Object.entries(res.headers).flatMap(([k, v]) => typeof v === 'string' ? [[k, v]] : Array.isArray(v) && v[0] ? [[k, v[0]]] : [])) })));
      });
      req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))); req.on('error', reject);
      if (bodyStr !== undefined) req.write(bodyStr);
      req.end();
    });
  }
  private async send(url: string, init: RequestInit, timeoutMs: number, resilience?: JudgmentResilienceGuard): Promise<Response> {
    const baseFetch = this.config.fetch ?? ((this.config.caFile || this.caSha) ? ((u: string | URL | Request, i?: RequestInit) => this.tlsFetch(String(u), i ?? {}, timeoutMs)) : fetch);
    const wrappedFetch = async (u: string | URL | Request, i?: RequestInit): Promise<Response> => {
      const res = await baseFetch(u, i).catch(error => { throw plumbTransportFailure(error) ?? error; });
      if (res.status !== 503 && res.status !== 429) return res;
      const raw = await res.text();
      try {
        const p = JSON.parse(raw) as { retryable?: boolean; error?: { type?: string; code?: string; message?: string; retryable?: boolean } };
        if ((p.error?.retryable ?? p.retryable) === false) throw new JudgeCallError('temporarily_unavailable', p.error?.message || `Plumb 判别失败（HTTP ${res.status}）`, '请确认网关状态或联系管理员检查服务状态', { status: res.status, code: p.error?.code ?? p.error?.type ?? '', retryable: false });
      } catch (err) { if (err instanceof JudgeCallError) throw err; }
      return new Response(raw, { status: res.status, headers: res.headers });
    };
    return (this.config.httpFetch ?? defaultHttpFetch)(url, init, { clock: this.config.clock, fetch: wrappedFetch, breaker: resilience, breakerKey: this.breakerKey, timeoutMs, extraRetryStatuses: new Set([429]), retryTransientNetwork: false, policy: this.config.retryPolicy });
  }
  async status(): Promise<{ ready: boolean; detail: string }> {
    const res = await this.send(`${this.baseUrl}/v1/status`, { method: 'GET', headers: { Accept: 'application/json', ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}) } }, 30_000);
    if (!res.ok) return { ready: false, detail: `HTTP ${res.status}` };
    const body = (await res.json()) as { status?: string };
    return { ready: body.status === 'ready', detail: String(body.status ?? 'unknown') };
  }
  async judgeBatch(input: JudgeBatchInput, resilience: JudgmentResilienceGuard): Promise<JudgmentOutcome> {
    const model = input.model ?? this.config.defaultModel, maxBody = this.config.maxBodyBytes ?? PLUMB_GATEWAY_LIMITS.maxBodyBytes, maxQ = Math.min(PLUMB_GATEWAY_LIMITS.maxQuestions, this.config.batchSize ?? PLUMB_GATEWAY_LIMITS.maxQuestions);
    const frameBytes = Buffer.byteLength(JSON.stringify({ ...(model ? { model } : {}), task: input.task, questions: {} })), chunks: Array<Array<readonly [string, Record<string, unknown>]>> = [];
    let chunk: Array<readonly [string, Record<string, unknown>]> = [], pairs = 0, bytes = frameBytes;
    for (const [qid, entry] of Object.entries(input.questions)) {
      const q = this.config.wireQuestions?.[qid] ?? { ...entry.question, state: entry.state }, cost = pairCost(q, input.task), own = Buffer.byteLength(JSON.stringify(qid)) + 1 + Buffer.byteLength(JSON.stringify(q));
      if (cost > PLUMB_GATEWAY_LIMITS.maxPairs || frameBytes + own > maxBody) throw new JudgeCallError('invalid_parameters', `题目 ${qid} 超出 Plumb 网关单次请求上限`, '请拆分题目或缩减上下文后重试', { status: 413, code: 'request_too_large' });
      const next = bytes + (chunk.length > 0 ? 1 : 0) + own;
      if (chunk.length > 0 && (chunk.length >= maxQ || pairs + cost > PLUMB_GATEWAY_LIMITS.maxPairs || next > maxBody)) { chunks.push(chunk); chunk = []; pairs = 0; bytes = frameBytes; }
      bytes += (chunk.length > 0 ? 1 : 0) + own; pairs += cost; chunk.push([qid, q]);
    }
    if (chunk.length > 0) chunks.push(chunk);
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json; charset=utf-8', ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}) };
    const results: JudgmentOutcome['results'] = {}, versions = new Set<string>(), requestIds: string[] = [];
    for (const part of chunks) {
      const bodyStr = JSON.stringify({ ...(model ? { model } : {}), task: input.task, questions: Object.fromEntries(part) }), reqSha = judgmentSha256(bodyStr);
      let payload: Record<string, unknown> | null = null, cacheHit = false;
      const cacheFile = !this.config.noCache && this.config.cacheDir ? join(this.config.cacheDir, `${reqSha}.json`) : null;
      if (cacheFile) { try { const h = await open(cacheFile, constants.O_RDONLY | constants.O_NOFOLLOW); try { payload = JSON.parse(await h.readFile('utf8')) as Record<string, unknown>; cacheHit = true; } finally { await h.close(); } } catch { } }
      if (!payload) {
        const res = await this.send(`${this.baseUrl}/v1/judge`, { method: 'POST', headers, body: bodyStr }, input.budget.timeoutMs, resilience), rawText = await res.text();
        if (!res.ok) {
          let code = '', msg = `Plumb 判别失败（HTTP ${res.status}）`;
          try { const e = JSON.parse(rawText) as { error?: { type?: string; code?: string; message?: string } }; code = e.error?.code ?? e.error?.type ?? ''; if (e.error?.message) msg = e.error.message; } catch { }
          if (!code && res.status === 413) code = 'request_too_large';
          if (!code && res.status === 422 && rawText.includes('max_tokens_exceeded')) code = 'context_too_long';
          const cat: CallErrorCategory = res.status === 401 || res.status === 403 ? 'permission_denied' : (res.status === 413 || res.status === 400 || res.status === 422) ? 'invalid_parameters' : 'temporarily_unavailable';
          throw new JudgeCallError(cat, msg, '请确认网关状态或调整请求大小后重试', { status: res.status, code });
        }
        payload = JSON.parse(rawText) as Record<string, unknown>;
        if (cacheFile && isWireUnconfirmed(payload.status) && isWireModel(payload.decided_by)) await writeJudgmentPrivateFile(cacheFile, rawText).catch(() => {});
      }
      if (!isWireUnconfirmed(payload.status) || !isWireModel(payload.decided_by) || typeof payload.model_version !== 'string' || !payload.model_version.trim()) throw new JudgeCallError('temporarily_unavailable', 'Plumb 响应缺少未确认模型披露字段', '不能消费未携带完整披露的响应');
      const mv = payload.model_version; versions.add(mv);
      if (typeof payload.request_id === 'string' && payload.request_id) requestIds.push(payload.request_id);
      const rawAnswers = (payload.answers ?? {}) as Record<string, Record<string, unknown>>;
      for (const [id] of part) if (rawAnswers[id]) results[id] = buildResult(rawAnswers[id]!, input, mv);
      if (this.config.auditOut) await appendPrivateJsonl(this.config.auditOut, JSON.stringify({ ts: new Date((this.config.clock?.now ?? Date.now)()).toISOString(), endpoint: '/v1/judge', task: input.task, model_version: mv, request_sha256: reqSha, status: 'unconfirmed', decided_by: 'model', cache_hit: cacheHit })).catch(() => {});
    }
    if (versions.size > 1) throw new JudgeCallError('temporarily_unavailable', `分片批调期间服务端模型版本发生切换（${[...versions].join(', ')}）`, '请显式传入锁定 --model 版本并重跑');
    return { provider: 'plumb', model_version: [...versions][0] ?? model ?? '', advisory_only: !input.calibration.calibrated, ...(requestIds[0] ? { request_id: requestIds[0] } : {}), results, unanswered: {} };
  }
}

export interface JevProviderConfig {
  apiKey: string; model?: string; endpoint?: string; clock?: JudgmentClock; retryPolicy?: Partial<JudgmentRetryPolicy>;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>; httpFetch?: ResilientHttpFetch;
  redact?: (text: string, extra: readonly (string | undefined)[]) => string; singleQuestionMode?: boolean; enforceExactVersion?: boolean;
  concurrency?: number; answersFile?: string; auditOut?: string;
  transport?: (req: { url: string; headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<{ status: number; headers?: Record<string, string>; body: string }>;
}
const JEV_REJECTIONS = new Set(['request_rejected', 'request_too_large', 'context_too_long', 'invalid_request']);
const JEV_REJECTION_TEXT: Record<string, string> = { request_too_large: '题面超过 Jev 服务的大小上限', context_too_long: '题面超过 Jev 模型的上下文上限', request_rejected: 'Jev 服务拒绝了这个请求', invalid_request: '这道题没有通过客户端的本地检查，没有发出' };

export class JevJudgmentProvider implements JudgmentProvider {
  readonly id = 'jev' as const; readonly breakerKey: string;
  private readonly config: JevProviderConfig; private readonly endpoint: string; private pinned: string | null = null; private sentCount = 0; private readonly kept = new Map<string, JevAnswer>(); private loaded = false;
  constructor(config: JevProviderConfig) { this.config = config; this.endpoint = config.endpoint ?? DEFAULT_JEV_ENDPOINT; this.breakerKey = new URL(this.endpoint).origin; }
  get requests(): number { return this.sentCount; }
  get modelVersion(): string | null { return this.pinned; }

  private validateKey(): void {
    const k = this.config.apiKey;
    if (typeof k !== 'string' || !k.length || k.length > MAX_KEY_LENGTH || !API_KEY_PATTERN.test(k)) {
      throw new JudgeCallError('permission_denied', 'Jev 密钥照现在的写法用不了（密钥为空、太长或含不允许的字符），没有发出任何请求', '请用户向管理员重新领取 Jev 密钥，保存为客户端密钥 JEV_API_KEY，再启动 compile-flow', { code: 'invalid_key' });
    }
  }
  private async loadAnswersFile(): Promise<void> {
    if (this.loaded || !this.config.answersFile) { this.loaded = true; return; }
    this.loaded = true;
    try {
      const h = await open(this.config.answersFile, constants.O_RDONLY | constants.O_NOFOLLOW); let text = '';
      try { if ((await h.stat()).size <= MAX_ANSWERS_BYTES) text = await h.readFile('utf8'); } finally { await h.close(); }
      let v: string | null = null;
      for (const line of text.split('\n')) {
        try {
          const r = JSON.parse(line) as Record<string, unknown>;
          if (typeof r?.key !== 'string' || !/^[0-9a-f]{64}$/u.test(r.key) || typeof r.model_version !== 'string' || !JEV_EXACT_VERSION.test(r.model_version) || typeof r.answer !== 'object' || r.answer === null) continue;
          v ??= r.model_version; if (r.model_version === v) this.kept.set(r.key, r.answer as JevAnswer);
        } catch { }
      }
      this.pinned = v;
    } catch { }
  }
  private async callWire(bodyObj: Record<string, unknown>, timeoutMs: number, resilience: JudgmentResilienceGuard, questionTypes: string[], expectedTypes?: Record<string, string>): Promise<{ status: number; text: string }> {
    const body = JSON.stringify(bodyObj), redact = this.config.redact ?? redactJudgmentSecret, clockNow = this.config.clock?.now ?? Date.now, sha = judgmentSha256(body), bytes = Buffer.byteLength(body);
    let attempt = 0, lastText = '', lastStatus = 0;
    const writeAudit = async (entry: { http_status: number | null; model: string | null; usage: unknown; duration_ms: number; error_code: string | null; att: number }) => {
      if (!this.config.auditOut) return;
      const row = { ts: new Date(clockNow()).toISOString(), endpoint_host: new URL(this.endpoint).host, questions: Object.keys(bodyObj.questions as object).length, question_types: questionTypes, body_bytes: bytes, body_sha256: sha, attempt: entry.att, http_status: entry.http_status, model: entry.model, usage: entry.usage ?? null, duration_ms: entry.duration_ms, error_code: entry.error_code };
      try { await appendPrivateJsonl(this.config.auditOut, JSON.stringify(row)); } catch (e) { if (!entry.error_code) throw new JudgeCallError('invalid_parameters', 'Jev 的请求记录没有写成', '先修好请求记录的位置和权限，再启动 compile-flow', { code: 'audit_failed', cause: e }); }
    };
    const baseFetch = this.config.transport
      ? async (_u: string | URL | Request, init?: RequestInit) => { const r = await this.config.transport!({ url: this.endpoint, headers: { Authorization: `Bearer ${this.config.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: String(init?.body ?? body), timeoutMs }); return new Response(r.body, { status: r.status, headers: r.headers }); }
      : (this.config.fetch ?? fetch);
    const wrappedFetch = async (u: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const att = ++attempt, started = clockNow(); this.sentCount += 1; let res: Response;
      try { res = await baseFetch(u, init); } catch (err) {
        if (err instanceof JudgeCallError || (typeof err === 'object' && err !== null && 'category' in err && 'status' in err)) throw err;
        await writeAudit({ http_status: null, model: null, usage: null, duration_ms: Math.max(0, clockNow() - started), error_code: 'connection_lost', att });
        throw new JudgeCallError('temporarily_unavailable', 'Jev 暂时不可用（connection_lost）', '请确认网络通畅或稍后再启动 compile-flow 重试', { code: 'connection_lost', cause: new Error(redact(err instanceof Error ? err.message : String(err), [this.config.apiKey])) });
      }
      const text = await res.text(); lastText = text; lastStatus = res.status;
      if (redact(text, [this.config.apiKey]) !== text) {
        await writeAudit({ http_status: res.status, model: null, usage: null, duration_ms: Math.max(0, clockNow() - started), error_code: 'invalid_response', att });
        throw new JudgeCallError('temporarily_unavailable', `Jev 暂时不可用（HTTP ${res.status}，invalid_response）：Jev 的应答里出现了 API 密钥`, '请联系服务方检查并轮换密钥', { status: res.status, code: 'invalid_response' });
      }
      let parsed: { model?: string; model_version?: string; answers?: Record<string, Record<string, unknown>>; usage?: unknown } | null = null;
      try { const j: unknown = JSON.parse(text); if (typeof j === 'object' && j !== null) parsed = j as { model?: string; model_version?: string; answers?: Record<string, Record<string, unknown>>; usage?: unknown }; } catch { }
      let errCode: string | null = res.status === 401 ? 'unauthorized' : res.status === 403 ? 'forbidden' : res.status === 429 ? 'rate_limited' : res.status === 413 ? 'request_too_large' : text.includes('max_tokens_exceeded') ? 'context_too_long' : (res.status === 400 || res.status === 422) ? 'request_rejected' : (res.status < 200 || res.status >= 300) ? 'temporarily_unavailable' : null;
      let shapeProblem = '';
      if (!errCode && (parsed === null || typeof parsed.answers !== 'object' || parsed.answers === null)) { errCode = 'invalid_response'; shapeProblem = '应答不是合法的 answers JSON 对象'; }
      else if (!errCode && expectedTypes) for (const [qid, exp] of Object.entries(expectedTypes)) { const a = parsed!.answers![qid]; if (a && typeof a.type === 'string' && a.type !== exp) { errCode = 'invalid_response'; shapeProblem = `题目 ${qid} 的回答类型不是 ${exp}`; break; } }
      await writeAudit({ http_status: res.status, model: (parsed?.model_version ?? parsed?.model) || null, usage: parsed?.usage ?? null, duration_ms: Math.max(0, clockNow() - started), error_code: errCode, att });
      if (shapeProblem) throw new JudgeCallError('temporarily_unavailable', `Jev 暂时不可用（HTTP ${res.status}，invalid_response）：${shapeProblem}`, '请稍后重试', { status: res.status, code: 'invalid_response' });
      return new Response(text, { status: res.status, headers: res.headers });
    };
    const finalRes = await (this.config.httpFetch ?? defaultHttpFetch)(this.endpoint, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.apiKey}` }, body }, { clock: this.config.clock, fetch: wrappedFetch, breaker: resilience, breakerKey: this.breakerKey, timeoutMs, extraRetryStatuses: new Set([429, 529]), retryTransientNetwork: false, policy: { maxElapsedMs: 60_000, baseDelayMs: 500, maxDelayMs: 30_000, jitter: 'none', maxZeroDelayRetries: 1, ...this.config.retryPolicy } });
    const status = finalRes.status || lastStatus;
    if (status === 401 || status === 403) { const code = status === 401 ? 'unauthorized' : 'forbidden'; throw new JudgeCallError('permission_denied', `Jev 拒绝了密钥（HTTP ${status}，${code}）`, '请用户向管理员重新领取 Jev 密钥，保存为客户端密钥 JEV_API_KEY，再启动 compile-flow', { status, code }); }
    return { status, text: lastText };
  }
  async judgeBatch(input: JudgeBatchInput, resilience: JudgmentResilienceGuard): Promise<JudgmentOutcome> {
    this.validateKey(); await this.loadAnswersFile();
    const keys = Object.keys(input.questions), results: JudgmentOutcome['results'] = {}, unanswered: JudgmentOutcome['unanswered'] = {};
    const checkVersion = (raw: string): string => {
      const v = raw.trim();
      if (!v) throw new JudgeCallError('temporarily_unavailable', 'Jev 响应缺少模型版本字段', '请稍后重试');
      if (this.config.enforceExactVersion && !JEV_EXACT_VERSION.test(v)) throw new JudgeCallError('temporarily_unavailable', `Jev 答出来的模型名是 ${v.slice(0, 60)}，不是确切版本（要写成 名称-X.Y.Z）；这份答案没有记下，报告里也不写它`, '稍后再启动 compile-flow 重试');
      if (this.pinned !== null && v !== this.pinned) throw new JudgeCallError('temporarily_unavailable', `Jev 在一次检查里换了模型版本（${this.pinned}、${v}）`, '稍后再启动 compile-flow 重试');
      this.pinned ??= v; return v;
    };
    if (!this.config.singleQuestionMode) {
      const qMap: Record<string, JevQuestion> = {}, expTypes: Record<string, string> = {};
      for (const k of keys) { qMap[k] = input.questions[k]!.question; expTypes[k] = input.questions[k]!.question.type; }
      const { status, text } = await this.callWire({ state: keys.length === 1 ? input.questions[keys[0]!]!.state : Object.fromEntries(keys.map((k) => [k, input.questions[k]!.state])), model: input.model ?? this.config.model ?? 'jev-latest', questions: qMap }, input.budget.timeoutMs, resilience, keys.map((k) => input.questions[k]!.question.type), expTypes);
      if (status < 200 || status >= 300) throw new JudgeCallError(status === 413 || status === 422 || status === 400 ? 'invalid_parameters' : 'temporarily_unavailable', `Jev 服务拒绝（HTTP ${status}）`, '请确认密钥与请求后重试', { status });
      const parsed = JSON.parse(text) as { model?: string; model_version?: string; answers?: Record<string, JevAnswer> }, mv = checkVersion(parsed.model_version ?? parsed.model ?? '');
      for (const id of keys) if (parsed.answers?.[id]) results[id] = buildResult(parsed.answers[id]! as unknown as Record<string, unknown>, input, mv, true);
      return { provider: 'jev', model_version: mv, advisory_only: !input.calibration.calibrated, results, unanswered };
    }
    const askOne = async (id: string): Promise<void> => {
      const entry = input.questions[id]!;
      if (this.pinned) { const cached = this.kept.get(judgmentSha256(JSON.stringify([this.pinned, entry.state, entry.question]))); if (cached) { results[id] = buildResult(cached as unknown as Record<string, unknown>, input, this.pinned, true); return; } }
      const { status, text } = await this.callWire({ state: entry.state, model: this.pinned ?? input.model ?? this.config.model ?? 'jev-latest', questions: { q1: entry.question } }, input.budget.timeoutMs, resilience, [entry.question.type], { q1: entry.question.type });
      if (status < 200 || status >= 300) {
        const code = status === 413 ? 'request_too_large' : text.includes('max_tokens_exceeded') ? 'context_too_long' : (status === 400 || status === 422) ? 'request_rejected' : 'temporarily_unavailable';
        if (JEV_REJECTIONS.has(code)) { unanswered[id] = { code, status, reason: `${JEV_REJECTION_TEXT[code] ?? 'Jev 没有答复这道题'}（HTTP ${status}，${code}）` }; return; }
        throw new JudgeCallError('temporarily_unavailable', `Jev 暂时不可用（HTTP ${status}，${code}）`, '稍后再启动 compile-flow 重试', { status, code });
      }
      const parsed = JSON.parse(text) as { model?: string; model_version?: string; answers?: Record<string, JevAnswer> }, mv = checkVersion(parsed.model_version ?? parsed.model ?? ''), rawAns = parsed.answers?.q1 ?? parsed.answers?.[id];
      if (!rawAns) throw new JudgeCallError('temporarily_unavailable', 'Jev 回答缺少这道题的答案', '稍后再启动 compile-flow 重试');
      results[id] = buildResult(rawAns as unknown as Record<string, unknown>, input, mv, true);
      const cacheKey = judgmentSha256(JSON.stringify([mv, entry.state, entry.question])); this.kept.set(cacheKey, rawAns);
      if (this.config.answersFile) await appendPrivateJsonl(this.config.answersFile, JSON.stringify({ key: cacheKey, model_version: mv, answer: rawAns })).catch(() => {});
    };
    const queue = [...keys];
    while (this.pinned === null && queue.length > 0) await askOne(queue.shift()!);
    await Promise.all(Array.from({ length: Math.min(this.config.concurrency ?? 2, queue.length) }, async () => { while (queue.length > 0) await askOne(queue.shift()!); }));
    return { provider: 'jev', model_version: this.pinned, advisory_only: !input.calibration.calibrated, results, unanswered };
  }
}
