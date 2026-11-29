import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { HubReplyError } from './generated/skills/run-tools/hub-client/index.ts';
import { formatCallError } from './text.ts';
import {
  BACKOFF_STEPS_MS,
  fetchBytesRetrying,
  getRetrying,
  KNOWLEDGE_MAX_BYTES,
  READ_RETRY_BUDGET_MS,
  RETRY_BODY_MARKER,
  submitResultRetrying,
  type RetryTiming,
} from './hub-retry.ts';

function fakeClock(startAt = 0): RetryTiming & { pauses: number[]; elapsed: () => number } {
  let at = startAt;
  const pauses: number[] = [];
  return { pauses, now: () => at, pause: async (ms: number) => { pauses.push(ms); at += ms; }, elapsed: () => at - startAt };
}

function connRefusedError(nested: 'direct' | 'cause' | 'aggregate' = 'cause'): Error {
  const leaf = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:49152'), { code: 'ECONNREFUSED' });
  if (nested === 'direct') return leaf;
  if (nested === 'aggregate') {
    const v6 = Object.assign(new Error('connect ECONNREFUSED ::1:49152'), { code: 'ECONNREFUSED' });
    return new TypeError('fetch failed', { cause: new AggregateError([v6, leaf], 'ECONNREFUSED') });
  }
  return new TypeError('fetch failed', { cause: leaf });
}

test('read retries recover across 503 + ECONNREFUSED backoff and fail closed at 60s budget', async () => {
  const timing = fakeClock();
  const responses: Array<() => Response> = [
    () => new Response(`Hub 正在重启，${RETRY_BODY_MARKER}，稍后原样重试`, { status: 503, headers: { 'retry-after': '5' } }),
    () => { throw connRefusedError('cause'); },
    () => { throw connRefusedError('aggregate'); },
    () => new Response(Buffer.from('{"ok":true}'), { status: 200 }),
  ];
  let calls = 0;
  const bytes = await getRetrying('http://127.0.0.1:49152/run-export/run_01/run', 'token', { timing, fetch: async () => { calls++; return responses.shift()!(); } });
  assert.equal(calls, 4);
  assert.deepEqual(timing.pauses, [5_000, BACKOFF_STEPS_MS[0], BACKOFF_STEPS_MS[1]]);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), { ok: true });

  const capClock = fakeClock();
  let capCalls = 0;
  await assert.rejects(
    () => fetchBytesRetrying('http://127.0.0.1:49152/run-export/run_01/knowledge', 'token', KNOWLEDGE_MAX_BYTES, { timing: capClock, fetch: async () => { capCalls++; return new Response('正在排水', { status: 503 }); } }),
    (error: unknown) => /^暂时不可用：Hub 答复 503.*已等待 60 秒并尝试 10 次.*。请.*。$/.test(formatCallError(error)),
  );
  assert.equal(capCalls, 10);
  assert.equal(capClock.elapsed(), READ_RETRY_BUDGET_MS);

  const overBudgetClock = fakeClock();
  await assert.rejects(
    () => getRetrying('http://127.0.0.1:49152/x', 'token', { timing: overBudgetClock, fetch: async () => new Response('过载', { status: 503, headers: { 'retry-after': '120' } }) }),
    (error: unknown) => /^暂时不可用：Hub 答复 503.*120 秒/.test(formatCallError(error)),
  );
  for (const status of [400, 403, 404, 409, 500]) {
    await assert.rejects(() => getRetrying('http://127.0.0.1:49152/x', 'token', { timing: fakeClock(), fetch: async () => new Response('nope', { status }) }), (e: unknown) => e instanceof HubReplyError && e.status === status);
  }
});

test('submit retries ONLY on 503 containing 这次调用没有执行 and NEVER retries ambiguous or ECONNREFUSED failures', async () => {
  const timing = fakeClock();
  const replies = [
    new Response(`Hub 正在重启，${RETRY_BODY_MARKER}`, { status: 503, headers: { 'retry-after': '5' } }),
    new Response(RETRY_BODY_MARKER, { status: 503 }),
    new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '受理' }] } }), { status: 200 }),
  ];
  const out = await submitResultRetrying('http://127.0.0.1:49152', 'token', { run: 'run_01' }, { timing, fetch: async () => replies.shift()! });
  assert.deepEqual(out, { text: '受理', failed: false });
  assert.deepEqual(timing.pauses, [5_000, 2_000]);

  for (const respond of [
    async () => new Response('upstream overload', { status: 503 }),
    async () => new Response('bad gateway', { status: 502 }),
    async () => { throw connRefusedError('cause'); },
    async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); },
  ]) {
    const t = fakeClock();
    let calls = 0;
    await assert.rejects(() => submitResultRetrying('http://127.0.0.1:49152', 'token', { run: 'run_01' }, { timing: t, fetch: async () => { calls++; return respond(); } }), (e: unknown) => /先查回原调用/.test(formatCallError(e)));
    assert.equal(calls, 1);
    assert.deepEqual(t.pauses, []);
  }
});

test('real loopback HTTP server recovers on 503 with Retry-After for both read and submit', async (t) => {
  let getHits = 0, postHits = 0;
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/run-export/run_01/run') {
      if (++getHits === 1) { res.writeHead(503, { 'retry-after': '0' }); res.end(`Hub 正在重启，${RETRY_BODY_MARKER}`); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ schema: 'run-export@1', run: { run: 'run_01' } })); return;
    }
    if (req.method === 'POST' && req.url === '/mcp') {
      if (++postHits === 1) { res.writeHead(503, { 'retry-after': '0' }); res.end(`Hub 正在重启，${RETRY_BODY_MARKER}`); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '受理' }] } })); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  assert.equal(JSON.parse(new TextDecoder().decode(await getRetrying(`${origin}/run-export/run_01/run`, 'token'))).schema, 'run-export@1');
  assert.deepEqual(await submitResultRetrying(origin, 'token', { run: 'run_01' }), { text: '受理', failed: false });
  assert.deepEqual([getHits, postHits], [2, 2]);
});
