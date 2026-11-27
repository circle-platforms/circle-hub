import { createHash } from 'node:crypto';

export type BreakerState = 'closed' | 'open' | 'half_open';
export type HttpRetryAction = 'retry' | 'conflict_reread' | 'fast_fail';
export type CallErrorCategory = '参数无效' | '无权限' | '不存在' | '已被占用' | '暂时不可用';

export interface ResilienceClock { now(): number; pause(ms: number): Promise<void>; random(): number }
export interface RetryPolicy { maxElapsedMs: number; baseDelayMs: number; maxDelayMs: number; jitter: 'full' | 'none'; maxZeroDelayRetries: number; retryOnConflictHook?: () => Promise<boolean> }
export interface BreakerStateChangeEvent { key: string; from: BreakerState; to: BreakerState; reason: string }
export interface CircuitBreakerOptions { failureThreshold: number; openCooldownMs: number; halfOpenMaxProbes: number; onStateChange?: (event: BreakerStateChangeEvent) => void }
export interface FetchWithResilienceOptions {
  clock?: ResilienceClock; policy?: Partial<RetryPolicy>; breaker?: EndpointCircuitBreaker; breakerKey?: string;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  timeoutMs?: number; extraRetryStatuses?: ReadonlySet<number>; retryTransientNetwork?: boolean; classifyErrorRetryable?: (error: unknown) => boolean;
}

export const DEFAULT_RESILIENCE_CLOCK: ResilienceClock = { now: () => Date.now(), pause: (ms) => new Promise((r) => setTimeout(r, ms)), random: () => Math.random() };
export const DEFAULT_RETRY_POLICY: RetryPolicy = Object.freeze({ maxElapsedMs: 60_000, baseDelayMs: 1_000, maxDelayMs: 16_000, jitter: 'full', maxZeroDelayRetries: 3 });
export const DEFAULT_CIRCUIT_BREAKER_OPTIONS: CircuitBreakerOptions = Object.freeze({ failureThreshold: 5, openCooldownMs: 30_000, halfOpenMaxProbes: 1 });

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/giu;
const PLUMB_KEY_PATTERN = /\bplumb_sk_[A-Za-z0-9_-]{8,}\b/gu;
const CLAIM_HEADER_PATTERN = /(x-claim-code\s*[:=]\s*)([^\s,;]+)/giu;
const HTTP_DATE_PREFIX = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[, ]/iu;
const sentence = (t: string): string => `${t.trim().replace(/[。.!！?？]+$/u, '')}。`;

export const formatCallError = (category: CallErrorCategory, fact: string, nextAction: string): string => `${category}：${sentence(fact)}${sentence(nextAction)}`;
export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

export function redactSecret(text: string, extraSecrets: readonly (string | undefined)[] = []): string {
  let out = text.replace(BEARER_PATTERN, 'Bearer [REDACTED]').replace(PLUMB_KEY_PATTERN, 'plumb_sk_[REDACTED]').replace(CLAIM_HEADER_PATTERN, '$1[REDACTED]');
  for (const s of extraSecrets) if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]');
  return out;
}

export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  const encode = (node: unknown): unknown => {
    if (node === null || typeof node !== 'object') return node;
    if (seen.has(node)) throw new Error(formatCallError('参数无效', '请求载荷包含循环引用', '请移除循环引用后重试'));
    seen.add(node);
    try {
      if (Array.isArray(node)) return node.map((item) => encode(item));
      const rec = node as Record<string, unknown>, out: Record<string, unknown> = {};
      for (const k of Object.keys(rec).sort()) if (rec[k] !== undefined) out[k] = encode(rec[k]);
      return out;
    } finally { seen.delete(node); }
  };
  return JSON.stringify(encode(value));
}

export function parseRetryAfterMs(headerValue: string | string[] | null | undefined, nowMs: number, maxMs?: number): number | null {
  const trimmed = (Array.isArray(headerValue) ? headerValue[0] : headerValue)?.trim();
  if (!trimmed) return null;
  let ms: number | null = null;
  if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
    const s = Number(trimmed);
    if (Number.isFinite(s) && s >= 0) ms = Math.ceil(s * 1000);
  } else if (HTTP_DATE_PREFIX.test(trimmed)) {
    const ts = Date.parse(trimmed);
    if (Number.isFinite(ts)) ms = Math.max(0, ts - nowMs);
  }
  if (ms === null) return null;
  return maxMs !== undefined && Number.isFinite(maxMs) ? Math.min(Math.max(0, maxMs), ms) : ms;
}

export function classifyHttpRetry(status: number, extraRetryStatuses?: ReadonlySet<number>): HttpRetryAction {
  if (status === 423 || status === 429 || status === 503 || extraRetryStatuses?.has(status)) return 'retry';
  return status === 409 ? 'conflict_reread' : 'fast_fail';
}

export function computeRetryDelayMs(
  attempt: number, retryAfterMs: number | null, policy: RetryPolicy, clock: ResilienceClock, state?: { elapsedMs?: number; zeroDelayRetries?: number },
): number | null {
  const remainingMs = policy.maxElapsedMs - Math.max(0, state?.elapsedMs ?? 0);
  if (remainingMs <= 0) return null;
  const expCap = Math.min(policy.maxDelayMs, policy.baseDelayMs * (2 ** Math.max(0, attempt)));
  const unitRandom = Math.min(1, Math.max(0, clock.random()));
  const jitterBackoff = policy.jitter === 'full' ? Math.floor(unitRandom * expCap) : expCap;
  if (retryAfterMs !== null) {
    if (retryAfterMs > remainingMs) return null;
    if (retryAfterMs === 0) return (state?.zeroDelayRetries ?? 0) < policy.maxZeroDelayRetries ? 0 : Math.min(jitterBackoff, remainingMs);
    return Math.min(Math.max(jitterBackoff, retryAfterMs), remainingMs);
  }
  return Math.min(jitterBackoff, remainingMs);
}

interface BreakerEntry { state: BreakerState; consecutiveFailures: number; openedAt: number | null; halfOpenInFlight: number }

export class EndpointCircuitBreaker {
  private readonly options: CircuitBreakerOptions;
  private readonly clock: ResilienceClock;
  private readonly entries = new Map<string, BreakerEntry>();

  constructor(options: Partial<CircuitBreakerOptions> = {}, clock: ResilienceClock = DEFAULT_RESILIENCE_CLOCK) {
    this.options = {
      failureThreshold: Math.max(1, options.failureThreshold ?? DEFAULT_CIRCUIT_BREAKER_OPTIONS.failureThreshold),
      openCooldownMs: Math.max(0, options.openCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_OPTIONS.openCooldownMs),
      halfOpenMaxProbes: Math.max(1, options.halfOpenMaxProbes ?? DEFAULT_CIRCUIT_BREAKER_OPTIONS.halfOpenMaxProbes),
      onStateChange: options.onStateChange,
    };
    this.clock = clock;
  }

  private getOrCreate(key: string): BreakerEntry {
    let entry = this.entries.get(key);
    if (!entry) { entry = { state: 'closed', consecutiveFailures: 0, openedAt: null, halfOpenInFlight: 0 }; this.entries.set(key, entry); }
    return entry;
  }

  private transition(key: string, entry: BreakerEntry, to: BreakerState, reason: string): void {
    const from = entry.state;
    if (from === to) return;
    entry.state = to;
    this.options.onStateChange?.({ key, from, to, reason });
  }

  stateOf(key: string): BreakerState { return this.entries.get(key)?.state ?? 'closed'; }

  allowRequest(key: string): { allowed: true } | { allowed: false; retryAfterMs: number; reason: string } {
    const entry = this.getOrCreate(key);
    if (entry.state === 'closed') return { allowed: true };
    if (entry.state === 'open') {
      const sinceOpen = entry.openedAt === null ? 0 : Math.max(0, this.clock.now() - entry.openedAt);
      if (sinceOpen < this.options.openCooldownMs) return { allowed: false, retryAfterMs: Math.max(1, this.options.openCooldownMs - sinceOpen), reason: `端点 ${key} 断路器处于断开冷却期` };
      entry.halfOpenInFlight = 1;
      this.transition(key, entry, 'half_open', 'cooldown_elapsed');
      return { allowed: true };
    }
    if (entry.halfOpenInFlight < this.options.halfOpenMaxProbes) { entry.halfOpenInFlight += 1; return { allowed: true }; }
    return { allowed: false, retryAfterMs: Math.max(1, this.options.openCooldownMs), reason: `端点 ${key} 半开探测在途数已达上限` };
  }

  recordSuccess(key: string): void {
    const entry = this.getOrCreate(key);
    entry.consecutiveFailures = 0; entry.openedAt = null; entry.halfOpenInFlight = 0;
    this.transition(key, entry, 'closed', 'probe_succeeded');
  }

  recordFailure(key: string, reason = 'transient_failure'): void {
    const entry = this.getOrCreate(key), nowMs = this.clock.now();
    if (entry.state === 'half_open') {
      entry.halfOpenInFlight = Math.max(0, entry.halfOpenInFlight - 1);
      entry.openedAt = nowMs; entry.consecutiveFailures = this.options.failureThreshold;
      this.transition(key, entry, 'open', reason);
      return;
    }
    entry.consecutiveFailures += 1;
    if (entry.state === 'closed' && entry.consecutiveFailures >= this.options.failureThreshold) { entry.openedAt = nowMs; this.transition(key, entry, 'open', reason); }
  }
}

export class CircuitOpenError extends Error {
  readonly category: CallErrorCategory = '暂时不可用';
  readonly key: string;
  readonly retryAfterMs: number;
  constructor(key: string, retryAfterMs: number, detail: string) {
    super(formatCallError('暂时不可用', detail, `请等待 ${Math.ceil(retryAfterMs / 1000)} 秒冷却后重试`));
    this.name = 'CircuitOpenError'; this.key = key; this.retryAfterMs = retryAfterMs;
  }
}

export async function fetchWithResilience(url: string, init: RequestInit = {}, opts: FetchWithResilienceOptions = {}): Promise<Response> {
  const clock = opts.clock ?? DEFAULT_RESILIENCE_CLOCK, policy: RetryPolicy = { ...DEFAULT_RETRY_POLICY, ...opts.policy };
  const fetchFn = opts.fetch ?? fetch, breakerKey = opts.breakerKey ?? new URL(url).origin, startedAt = clock.now();
  let zeroDelayRetries = 0;
  for (let attempt = 0; ; attempt += 1) {
    if (opts.breaker) { const gate = opts.breaker.allowRequest(breakerKey); if (!gate.allowed) throw new CircuitOpenError(breakerKey, gate.retryAfterMs, gate.reason); }
    const elapsedBeforeAttempt = Math.max(0, clock.now() - startedAt), controller = new AbortController();
    const timer = opts.timeoutMs !== undefined && opts.timeoutMs > 0 ? setTimeout(() => controller.abort(new Error('timeout')), opts.timeoutMs) : undefined;
    const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
    let response: Response;
    try {
      response = await fetchFn(url, { ...init, signal });
    } catch (error) {
      if (timer !== undefined) clearTimeout(timer);
      const retryable = opts.classifyErrorRetryable ? opts.classifyErrorRetryable(error) : opts.retryTransientNetwork !== false;
      opts.breaker?.recordFailure(breakerKey, error instanceof Error ? error.name : 'network_error');
      const waitMs = retryable ? computeRetryDelayMs(attempt, null, policy, clock, { elapsedMs: elapsedBeforeAttempt, zeroDelayRetries }) : null;
      if (waitMs === null) throw error;
      await clock.pause(waitMs);
      continue;
    }
    if (timer !== undefined) clearTimeout(timer);
    if (response.status >= 200 && response.status < 300) { opts.breaker?.recordSuccess(breakerKey); return response; }
    const action = classifyHttpRetry(response.status, opts.extraRetryStatuses);
    if (action === 'fast_fail') { if (response.status >= 500) opts.breaker?.recordFailure(breakerKey, `http_${response.status}`); return response; }
    if (action === 'conflict_reread') {
      if (!policy.retryOnConflictHook || !(await policy.retryOnConflictHook())) return response;
      const waitMs = computeRetryDelayMs(attempt, null, policy, clock, { elapsedMs: Math.max(0, clock.now() - startedAt), zeroDelayRetries });
      if (waitMs === null) return response;
      await clock.pause(waitMs);
      continue;
    }
    opts.breaker?.recordFailure(breakerKey, `http_${response.status}`);
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), clock.now());
    const waitMs = computeRetryDelayMs(attempt, retryAfterMs, policy, clock, { elapsedMs: Math.max(0, clock.now() - startedAt), zeroDelayRetries });
    if (waitMs === null) return response;
    zeroDelayRetries = retryAfterMs === 0 && waitMs === 0 ? zeroDelayRetries + 1 : 0;
    await clock.pause(waitMs);
  }
}
