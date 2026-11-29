import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CircuitOpenError,
  EndpointCircuitBreaker,
  classifyHttpRetry,
  computeRetryDelayMs,
  fetchWithResilience,
  formatCallError,
  parseRetryAfterMs,
  redactSecret,
  sha256Hex,
  stableStringify,
  type BreakerStateChangeEvent,
  type ResilienceClock,
  type RetryPolicy,
} from './index.ts';

function fakeClock(startMs = 1_700_000_000_000, randomValues: readonly number[] = [0.5]): {
  clock: ResilienceClock;
  advance(ms: number): void;
  pauses: number[];
} {
  let now = startMs;
  let idx = 0;
  const pauses: number[] = [];
  return {
    clock: {
      now: () => now,
      pause: async (ms: number) => {
        pauses.push(ms);
        now += ms;
      },
      random: () => {
        const value = randomValues[Math.min(idx, randomValues.length - 1)]!;
        idx += 1;
        return value;
      },
    },
    advance: (ms: number) => { now += ms; },
    pauses,
  };
}

const basePolicy: RetryPolicy = {
  maxElapsedMs: 20_000,
  baseDelayMs: 1_000,
  maxDelayMs: 16_000,
  jitter: 'full',
  maxZeroDelayRetries: 2,
};

describe('http-resilience pure rules', () => {
  it('parses Retry-After integer, decimal, and HTTP-date values relative to clock', () => {
    const nowMs = Date.parse('2026-11-26T10:00:00.000Z');
    assert.equal(parseRetryAfterMs('3', nowMs), 3_000);
    assert.equal(parseRetryAfterMs('1.5', nowMs), 1_500);
    assert.equal(parseRetryAfterMs('0', nowMs), 0);
    assert.equal(parseRetryAfterMs(['2', '9'], nowMs), 2_000);
    assert.equal(parseRetryAfterMs('Thu, 26 Nov 2026 10:00:05 GMT', nowMs), 5_000);
    assert.equal(parseRetryAfterMs('Thu, 26 Nov 2026 09:59:55 GMT', nowMs), 0);
    assert.equal(parseRetryAfterMs('90', nowMs, 30_000), 30_000);
    assert.equal(parseRetryAfterMs('-2', nowMs), null);
    assert.equal(parseRetryAfterMs('invalid', nowMs), null);
    assert.equal(parseRetryAfterMs(null, nowMs), null);
  });

  it('classifies T20 HTTP statuses into retry, conflict_reread, and fast_fail', () => {
    for (const s of [423, 429, 503]) assert.equal(classifyHttpRetry(s), 'retry', String(s));
    assert.equal(classifyHttpRetry(409), 'conflict_reread');
    for (const s of [400, 401, 403, 404, 410, 413, 422, 500, 502, 504]) {
      assert.equal(classifyHttpRetry(s), 'fast_fail', String(s));
    }
    assert.equal(classifyHttpRetry(529, new Set([529])), 'retry');
  });

  it('computes Full Jitter backoff, respects Retry-After floor, zero-delay limit, and elapsed budget', () => {
    const { clock } = fakeClock(0, [0.5, 0.25, 0.75]);
    assert.equal(computeRetryDelayMs(0, null, basePolicy, clock), 500);
    assert.equal(computeRetryDelayMs(1, null, basePolicy, clock), 500);
    assert.equal(computeRetryDelayMs(4, 5_000, basePolicy, clock), 12_000);
    assert.equal(computeRetryDelayMs(0, 7_500, { ...basePolicy, jitter: 'none' }, clock), 7_500);
    assert.equal(computeRetryDelayMs(0, 0, basePolicy, clock, { zeroDelayRetries: 1 }), 0);
    assert.equal(computeRetryDelayMs(0, 0, basePolicy, clock, { zeroDelayRetries: 2 }), 750);
    assert.equal(computeRetryDelayMs(0, null, basePolicy, clock, { elapsedMs: 20_000 }), null);
    assert.equal(computeRetryDelayMs(0, 6_000, basePolicy, clock, { elapsedMs: 15_000 }), null);
  });

  it('redacts secrets, formats call errors, and hashes canonical JSON deterministically', () => {
    assert.equal(
      formatCallError('参数无效', '缺少输入。', '请补全!'),
      '参数无效：缺少输入。请补全。',
    );
    const cleaned = redactSecret('Authorization: Bearer secret_token_1234 x-claim-code: abc999 my_key_abcd', ['my_key_abcd']);
    assert.equal(cleaned, 'Authorization: Bearer [REDACTED] x-claim-code: [REDACTED] [REDACTED]');
    assert.equal(stableStringify({ b: 1, a: { y: 2, x: undefined } }), '{"a":{"y":2},"b":1}');
    assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('EndpointCircuitBreaker and fetchWithResilience (deterministic fake clock)', () => {
  it('transitions closed -> open -> half_open -> open -> closed without real timers', () => {
    const events: BreakerStateChangeEvent[] = [];
    const { clock, advance } = fakeClock(10_000);
    const breaker = new EndpointCircuitBreaker(
      { failureThreshold: 2, openCooldownMs: 30_000, halfOpenMaxProbes: 1, onStateChange: (e) => events.push(e) },
      clock,
    );
    assert.deepEqual(breaker.allowRequest('https://hub.example'), { allowed: true });
    breaker.recordFailure('https://hub.example', 'http_503');
    assert.equal(breaker.stateOf('https://hub.example'), 'closed');
    breaker.recordFailure('https://hub.example', 'http_503');
    assert.equal(breaker.stateOf('https://hub.example'), 'open');

    const blocked = breaker.allowRequest('https://hub.example');
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) assert.equal(blocked.retryAfterMs, 30_000);

    advance(30_000);
    assert.deepEqual(breaker.allowRequest('https://hub.example'), { allowed: true });
    assert.equal(breaker.stateOf('https://hub.example'), 'half_open');
    assert.equal(breaker.allowRequest('https://hub.example').allowed, false);

    breaker.recordFailure('https://hub.example', 'probe_503');
    assert.equal(breaker.stateOf('https://hub.example'), 'open');

    advance(30_000);
    assert.deepEqual(breaker.allowRequest('https://hub.example'), { allowed: true });
    breaker.recordSuccess('https://hub.example');
    assert.equal(breaker.stateOf('https://hub.example'), 'closed');
    assert.deepEqual(
      events.map((e) => `${e.from}->${e.to}`),
      ['closed->open', 'open->half_open', 'half_open->open', 'open->half_open', 'half_open->closed'],
    );
  });

  it('retries 429/503/network, invokes 409 reread hook, fast-fails 400/500, and trips open breaker', async () => {
    const { clock, pauses } = fakeClock(1_000, [0.5, 0.5]);
    const breaker = new EndpointCircuitBreaker({ failureThreshold: 3, openCooldownMs: 30_000, halfOpenMaxProbes: 1 }, clock);
    let rereads = 0;
    const replies = [
      new Response('locked', { status: 423 }),
      new Response('conflict', { status: 409 }),
      new Response('ok', { status: 200 }),
    ];
    let calls = 0;
    const okRes = await fetchWithResilience('http://127.0.0.1:9000/runs', {}, {
      clock,
      breaker,
      policy: {
        maxElapsedMs: 20_000,
        baseDelayMs: 1_000,
        maxDelayMs: 4_000,
        jitter: 'full',
        maxZeroDelayRetries: 1,
        retryOnConflictHook: async () => { rereads += 1; return true; },
      },
      fetch: async () => replies[calls++]!,
    });
    assert.equal(okRes.status, 200);
    assert.equal(calls, 3);
    assert.equal(rereads, 1);
    assert.deepEqual(pauses, [500, 1_000]);
    assert.equal(breaker.stateOf('http://127.0.0.1:9000'), 'closed');

    // Fast-fail on 400 / 500 without retrying
    let fastCalls = 0;
    const bad = await fetchWithResilience('http://127.0.0.1:9000/bad', {}, {
      clock,
      fetch: async () => { fastCalls += 1; return new Response('bad', { status: 400 }); },
    });
    assert.equal(bad.status, 400);
    assert.equal(fastCalls, 1);

    // Trips breaker when transient 503 hits threshold mid-retry
    const tripClock = fakeClock(1_000, [0.5, 0.5, 0.5]);
    const tripBreaker = new EndpointCircuitBreaker({ failureThreshold: 2, openCooldownMs: 10_000, halfOpenMaxProbes: 1 }, tripClock.clock);
    await assert.rejects(
      () => fetchWithResilience('http://127.0.0.1:9001/v1/judge', {}, {
        clock: tripClock.clock,
        breaker: tripBreaker,
        policy: { maxElapsedMs: 20_000, baseDelayMs: 500, maxDelayMs: 2_000, jitter: 'full', maxZeroDelayRetries: 1 },
        fetch: async () => new Response('busy', { status: 503, headers: { 'Retry-After': '1' } }),
      }),
      (error: unknown) => error instanceof CircuitOpenError && error.retryAfterMs === 9_000,
    );
  });
});
