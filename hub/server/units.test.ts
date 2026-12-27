import {THEME_TAGS,LIVE_TAG} from './console/html.ts';
import {CONSOLE_CSS,CONSOLE_THEME,CONSOLE_LIVE} from './console/assets.ts';
import {THEME_BOOTSTRAP} from './console/theme.ts';
import {createTestParserRegistry as createDefaultRegistry} from '../testing/parsers.ts';
// Unit tests without a database: trace and session ids, strict base64 and media types, escaping and the CSP hash, origin and
// host rules, request targets, admin notes, the body budget, console sessions, claim display order, terminal symbols, item
// cells and the counts line, the run of a record, JSON Pointers of schema issues, the answer to a skill parser's sandbox failure.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { DISPLAY_ORDER } from '../../contracts/generated/protocol.ts';
import { DELIVERY_DISPOSITION, VERDICT } from '../../contracts/generated/vocabulary.ts';
import { accepted } from '../../contracts/src/fixtures.ts';
import { ListTaskPacksInput, StartRunInput } from '../../contracts/src/tools.ts';
import { LayerResult, ValidationResult, isUnknownVerdict, type DeliveryDispositions } from '../../contracts/src/validation.ts';
import { VIEW_SYSTEM } from '../knowledge/api.ts';
import { SandboxError } from '../rules/api.ts';

import { parseTarget } from './app.ts';
import { SYMBOL, cellText, claimFields, countsLine, terminalKind, terminalSymbol, terminalText } from './claims.ts';
import { CONTENT_SECURITY_POLICY, escapeHtml, href, html, liveModule, page, THEME_SCRIPT_HASH } from './console/html.ts';
import { LIVE_SCRIPT } from './console/script.ts';
import { SessionStore, cookie, csrfOf } from './console/session.ts';
import { BodyBudget, REFERRER_POLICY, allowedHosts, isLoopbackOrigin } from './http.ts';
import { MAX_ADMIN_NOTE, clipNote, describeError, describeInternalError, cleanStack, sanitizeStackLine } from './notes.ts';
import { runOfRecord } from './readers.ts';
import { KNOWLEDGE_VIEW_SYSTEM, isExternalType, pointerOfPath, readsOutside, sandboxError, schemaErrors } from './tools.ts';
import { newTraceId, prefersMinimalReturn, sessionIdOf, traceIdFrom } from './trace.ts';
import { base64Size, decodeBase64Strict, mediaTypeFor, structureOf } from './upload.ts';

test('traceparent: only a valid W3C header gives its trace id', () => {
  const id = '4bf92f3577b34da6a3ce929d0e0e4736';
  assert.equal(traceIdFrom(`00-${id}-00f067aa0ba902b7-01`), id);
  assert.equal(traceIdFrom(`01-${id}-00f067aa0ba902b7-01-future`), id, 'a later version may carry more fields');
  for (const bad of [
    undefined,
    '',
    `00-${id.toUpperCase()}-00f067aa0ba902b7-01`,
    `ff-${id}-00f067aa0ba902b7-01`,
    `00-${id}-00f067aa0ba902b7-01-extra`,
    `00-${'0'.repeat(32)}-00f067aa0ba902b7-01`,
    `00-${id}-${'0'.repeat(16)}-01`,
    `00-${id}-00f067aa0ba902b7`,
    ` 00-${id}-00f067aa0ba902b7-01`,
  ]) {
    assert.equal(traceIdFrom(bad), null, String(bad));
  }
  assert.equal(traceIdFrom([`00-${id}-00f067aa0ba902b7-01`, `00-${id}-00f067aa0ba902b7-01`]), null, 'two headers are ambiguous');
  const fresh = new Set(Array.from({ length: 50 }, () => newTraceId()));
  assert.equal(fresh.size, 50);
  for (const trace of fresh) assert.match(trace, /^(?!0{32})[0-9a-f]{32}$/);
});

test('session ids: printable ASCII is kept, anything else only as its digest', () => {
  assert.equal(sessionIdOf(undefined), null);
  assert.equal(sessionIdOf(''), null);
  assert.equal(sessionIdOf('sess-1'), 'sess-1');
  const digest = (text: string) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  assert.equal(sessionIdOf('会话 1'), digest('会话 1'));
  assert.equal(sessionIdOf('x'.repeat(201)), digest('x'.repeat(201)));
});

test('a Prefer header asks for a minimal return only by return=minimal, among any other preferences', () => {
  for (const header of ['return=minimal', 'Return=Minimal', 'respond-async, return=minimal', 'return=minimal; foo=bar, wait=10', 'return="minimal"', ['wait=10', 'return=minimal'], 'return=minimal, return=representation']) assert.equal(prefersMinimalReturn(header), true, String(header));
  // of a preference given more than once the first counts (RFC 7240, section 2)
  for (const header of [undefined, '', 'return=representation', 'minimal', 'return=minimalist', 'handling=lenient; return=minimal', 'return=representation, return=minimal', ['return=representation', 'return=minimal']]) assert.equal(prefersMinimalReturn(header), false, String(header));
});

test('base64 is decoded strictly: one text for one byte string', () => {
  assert.deepEqual(decodeBase64Strict('QQ=='), Buffer.from('A'));
  assert.deepEqual(decodeBase64Strict(''), Buffer.alloc(0));
  for (const bad of ['QR==', 'QQ=', 'Q===', 'QQ==QQ==', 'Q Q=', 'QQ-_']) assert.equal(decodeBase64Strict(bad), null, bad);
  for (const text of ['', 'QQ==', 'QUI=', 'QUJD', Buffer.alloc(1000, 7).toString('base64')]) assert.equal(base64Size(text), Buffer.from(text, 'base64').length);
});

test('media types: the caller\'s, then the file name, then the bytes', () => {
  const json = Buffer.from('{"a":[1]}');
  assert.equal(mediaTypeFor(json, 'text/plain; charset=utf-8', 'x.json'), 'text/plain; charset=utf-8');
  assert.equal(mediaTypeFor(Buffer.from('# x'), undefined, '说明.MD'), 'text/markdown');
  assert.equal(mediaTypeFor(json, undefined, undefined), 'application/json');
  assert.equal(mediaTypeFor(Buffer.from('{not json'), undefined, undefined), 'text/plain');
  assert.equal(mediaTypeFor(Buffer.from('<!DOCTYPE html><p>x'), undefined, undefined), 'text/html');
  assert.equal(mediaTypeFor(Buffer.from('<?xml version="1.0"?><a/>'), undefined, undefined), 'application/xml');
  assert.equal(mediaTypeFor(Buffer.from('普通文本\n第二行'), undefined, undefined), 'text/plain');
  assert.equal(mediaTypeFor(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]), undefined, undefined), 'application/octet-stream');
  const parsers = createDefaultRegistry();
  const mindmap = Buffer.from(JSON.stringify({ root: { data: { id: 'n1', text: '根' }, children: [] } }));
  assert.equal(structureOf(parsers, mindmap, 'application/json')?.parser, 'kityminder@1');
  assert.equal(structureOf(parsers, mindmap, 'application/octet-stream'), null);
});

test('html escapes every interpolation once, keeps nested markup and encodes link parameters', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  const inner = html`<b>${'<i>'}</b>`;
  assert.equal(html`<p>${inner}${['<', '>']}${null}${undefined}${false}${0}</p>`.text, '<p><b>&lt;i&gt;</b>&lt;&gt;0</p>');
  assert.equal(href('/console/runs', { pack: 'a&b"c', cursor: undefined, empty: '' }), '/console/runs?pack=a%26b%22c');
  assert.equal(html`<a href="${href('/x', { q: '"><script>' })}">t</a>`.text, '<a href="/x?q=%22%3E%3Cscript%3E">t</a>');
});

test('the CSP pins every script by hash and permits only the same-origin stylesheet', () => {
  const text = page({ title: 't', user: null, csrf: null }, html``).text;
  assert.ok(text.includes(`href="${CONSOLE_CSS.path}" integrity="${CONSOLE_CSS.integrity}"`));
  assert.doesNotMatch(text, /<style\b/);
  assert.ok(CONTENT_SECURITY_POLICY.includes("default-src 'none'"));
  assert.ok(CONTENT_SECURITY_POLICY.includes("style-src 'self'"));
  const themeHash = createHash('sha256').update(THEME_BOOTSTRAP, 'utf8').digest('base64');
  assert.equal(THEME_SCRIPT_HASH, themeHash);
  const scriptSrc = /script-src ([^;]*)/.exec(CONTENT_SECURITY_POLICY)?.[1]?.trim();
  assert.equal(scriptSrc, `'sha256-${themeHash}'`);
  assert.ok(CONTENT_SECURITY_POLICY.includes("connect-src 'self'"));
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /unsafe|\*/);
  const themeOnly = (doc: string, label: string) => {
    assert.equal([...doc.matchAll(/<script\b/gi)].length, 2, label);
    assert.ok(doc.includes(THEME_TAGS), label);
  };
  themeOnly(text, 'a page without an account has only the theme script');
  const user = { name: '合成', role: '成员', admin: false };
  themeOnly(page({ title: 't', user, csrf: 'c' }, html`<p>x</p>`).text, 'and so has a page without a live module');
  const lively = page({ title: 't', user, csrf: 'c' }, liveModule('m', ['task.updated'], html`<p>x</p>`)).text;
  assert.equal([...lively.matchAll(/<script\b/g)].length, 3, 'the theme script and the live module');
  assert.ok(lively.includes(THEME_TAGS));
  assert.ok(lively.includes(LIVE_TAG));
  assert.match(lively, /<div class="ch-contents" id="live-m" data-live="task\.updated"><p>x<\/p><\/div>/);
});

test('loopback origins and the Host values the server answers to', () => {
  for (const origin of ['http://127.0.0.1:7420', 'http://localhost:6274', 'https://localhost', 'http://[::1]:8080', 'http://127.1.2.3:9']) assert.ok(isLoopbackOrigin(origin), origin);
  for (const origin of ['null', 'http://attacker.example', 'http://localhost.attacker.example', 'file://', 'ftp://127.0.0.1', 'http://127.0.0.1:7420/', 'http://user@127.0.0.1', 'http://0.0.0.0:1', 'http://127.1:80']) {
    assert.ok(!isLoopbackOrigin(origin), origin);
  }
  assert.deepEqual([...allowedHosts('127.0.0.1', 7420)].sort(), ['127.0.0.1:7420', 'localhost:7420']);
  assert.ok(allowedHosts('::1', 7420).has('[::1]:7420'));
  assert.ok(allowedHosts('127.0.0.1', 80).has('localhost'));
});

test('console sessions: cookie is the token; CSRF is derived; idle is by digest; restart with no prior seen still works', () => {
  let now = 1_000_000;
  const store = new SessionStore(() => now, { idleMs: 1000, absoluteMs: 5000, nonceMs: 100, maxSessions: 2, maxNonces: 2 });
  const nonce = store.issueNonce();
  assert.ok(store.takeNonce(nonce));
  assert.ok(!store.takeNonce(nonce), 'once');
  const late = store.issueNonce();
  now += 101;
  assert.ok(!store.takeNonce(late), 'expired');
  const [a, b, c] = [store.issueNonce(), store.issueNonce(), store.issueNonce()];
  assert.ok(!store.takeNonce(a) && store.takeNonce(b) && store.takeNonce(c), 'the oldest nonce is dropped beyond the limit');
  const session = store.open('token-a');
  assert.equal(session.id, 'token-a');
  assert.equal(session.token, 'token-a');
  assert.equal(session.csrf, csrfOf('token-a'));
  assert.equal(store.get(session.token)?.token, 'token-a');
  now += 999;
  assert.ok(store.get(session.token), 'still within the idle limit');
  now += 1001;
  assert.equal(store.get(session.token), null, 'idle too long');
  const kept = store.open('token-b');
  for (let i = 0; i < 5; i++) {
    now += 900;
    assert.ok(store.get(kept.token), `used every 900 ms: still open after ${(i + 1) * 900} ms`);
  }
  assert.ok(store.get(kept.token), 'idle activity keeps the in-memory row; absolute expiry is the token record');
  store.open('1');
  store.open('2');
  store.open('3');
  assert.ok(store.get('1'), 'a dropped row is re-admitted as just seen');
  const restarted = new SessionStore(() => now, { idleMs: 1000 });
  const again = restarted.get('token-after-restart');
  assert.ok(again);
  assert.equal(again.token, 'token-after-restart');
  assert.equal(again.csrf, csrfOf('token-after-restart'));
  now += 1001;
  assert.equal(restarted.get('token-after-restart'), null, 'idle after the post-restart first look');
  assert.equal(cookie('n', 'v', '/console'), 'n=v; Path=/console; HttpOnly; SameSite=Strict');
  assert.equal(cookie('n', '', '/console', 0), 'n=; Path=/console; HttpOnly; SameSite=Strict; Max-Age=0');
});

test('claims are shown in DISPLAY_ORDER; unknown terminals have their own symbol, never success or failure', () => {
  const claim = {
    item: 'doc-1:n7',
    requirement: 'catalog',
    pointer: '/items/0/slots/findings/0',
    statement: { text: '参数超出范围', verdict: 'fail' as const, code: 'core.catalog.param_out_of_range' },
    qualifier: { epistemic: 'verified' as const, provenance: 'projected' as const, basis_rank: 'rule_over_observation' as const, source_role: 'expected' as const, marks: ['partial' as const] },
    grounds: [`tree:${'a'.repeat(64)}/catalog`],
    warrant: { producer: 'function' as const, id: 'catalog@1' },
    resolution: 'resolved' as const,
    validity: { status: 'valid' as const, bound: ['b'.repeat(64)], premises: [] },
  };
  const fields = claimFields(claim);
  assert.deepEqual(fields.map(([label]) => label), [...DISPLAY_ORDER]);
  assert.match(fields[1][1], /参数超出范围，不通过，core\.catalog\.param_out_of_range/);
  assert.equal(fields[2][1], '已验证，观察上的规则');
  for (const verdict of VERDICT) {
    const layer = LayerResult.parse({ layer: 'static', verdict, ...(verdict === 'fail' ? { code: 'x' } : {}), ...(['inconc', 'error'].includes(verdict) ? { reason: 'no_check', missing:'合成观察尚未提供',exit:{action:'request',request_kind:'repair',audience:{user:'usr_00000000000000000000000001'},due:'2026-10-25T00:00:00.000Z'} } : {}) });
    const symbol = terminalSymbol(layer);
    if (isUnknownVerdict(layer)) assert.equal(symbol, SYMBOL.unknown, verdict);
    else assert.notEqual(symbol, SYMBOL.unknown, verdict);
    assert.match(terminalText(layer), /^.\s静态：/);
  }
  for (const verdict of VERDICT) {
    const layer = LayerResult.parse({ layer: 'dynamic', verdict, ...(verdict === 'fail' ? { code: 'x' } : {}), ...(['inconc', 'error'].includes(verdict) ? { reason: 'no_check', missing:'合成观察尚未提供',exit:{action:'request',request_kind:'repair',audience:{user:'usr_00000000000000000000000001'},due:'2026-10-25T00:00:00.000Z'} } : {}) });
    const symbol = terminalSymbol(layer);
    // A layer that never ran is unknown with a mark of its own; the question mark is for a look that reached no conclusion (issue 241).
    if (verdict === 'none') assert.equal(symbol, SYMBOL.not_run, verdict);
    else if (isUnknownVerdict(layer)) assert.equal(symbol, SYMBOL.unknown, verdict);
    else assert.ok(symbol !== SYMBOL.unknown && symbol !== SYMBOL.not_run, verdict);
    if (verdict === 'none' || verdict === 'inconc' || verdict === 'error') assert.ok(symbol !== SYMBOL.pass && symbol !== SYMBOL.failure);
    if (verdict === 'none') assert.equal(terminalKind(layer), 'unknown', 'its colour is the unknown\'s');
  }
});

test('the counts line names every partition in vocabulary order and the unknown count', () => {
  const empty = Object.fromEntries(DELIVERY_DISPOSITION.map((p) => [p, []])) as unknown as DeliveryDispositions;
  assert.equal(countsLine('accepted', empty), '回执：已受理；交付处置：已采纳 0，已拒收 0，已隔离 0，待完成 0；未知 0');
  assert.equal(countsLine('not_accepted', undefined), '回执：未受理；没有分区（未受理的提交不分区）');
});

test('the counts line tells a declared skip from an item the submission did not cover', () => {
  const { partitions } = ValidationResult.parse(accepted);
  const line = countsLine('accepted', partitions);
  assert.match(line, /待完成 1（模型声明跳过 1）/);
  assert.doesNotMatch(line, /已采纳 2（/, 'a partition whose items carry no reason shows none');
  const mixed = structuredClone(partitions);
  mixed.pending.push({ ...mixed.pending[0], item: 'doc-1:n10', reason: 'not_covered' });
  assert.match(countsLine('accepted', mixed), /待完成 2（模型声明跳过 1，提交未覆盖 1）/);
});

test('schema issues become protocol errors with JSON Pointers; an unknown key points at the key', () => {
  assert.equal(pointerOfPath(['a/b', 'c~d', 0]), '/a~1b/c~0d/0');
  const unknownArgs = { knd: 'x', 'a/b': 1 };
  const unknown = ListTaskPacksInput.safeParse(unknownArgs);
  assert.ok(!unknown.success);
  const unknownErrors = schemaErrors('list_task_packs', unknown.error, unknownArgs);
  assert.deepEqual(unknownErrors.map((e) => e.path).sort(), ['/a~1b', '/knd']);
  assert.ok(unknownErrors.every((e) => e.message.includes('pack_id') && e.fix === `Leave out ${e.path}`), 'each names the parameters there are');
  const nestedArgs = { pack: 'p', inputs: { s: { reference: 'nope' } } };
  const nested = StartRunInput.safeParse(nestedArgs);
  assert.ok(!nested.success);
  const errors = schemaErrors('start_run', nested.error, nestedArgs);
  assert.ok(errors.every((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION' && e.fix && !/undefined/i.test(`${e.message}${e.fix}`)));
  assert.ok(errors.some((e) => e.path?.startsWith('/inputs/s')));
});

test('request targets are parsed once and never throw: a path stays a path, an absolute target names its authority', () => {
  assert.equal(parseTarget('//')?.url.pathname, '//');
  assert.equal(parseTarget('//x/mcp')?.url.pathname, '//x/mcp');
  assert.equal(parseTarget('//x/mcp')?.authority, null);
  assert.equal(parseTarget('/console/runs?pack=a&b=%zz')?.url.searchParams.get('pack'), 'a');
  assert.equal(parseTarget('/console/%2e%2e/mcp')?.url.pathname, '/mcp', 'dot segments are resolved as the URL standard says');
  const absolute = parseTarget('http://LOCALHOST:7420/healthz?x=1');
  assert.equal(absolute?.url.pathname, '/healthz');
  assert.equal(absolute?.authority, 'localhost:7420');
  for (const bad of [undefined, '', '*', 'http://a:b/', 'http://%zz/', 'https://127.0.0.1/', ["http:/","/user:","pw@127",".0.0.1","/"].join(''), 'mcp', 'ftp://127.0.0.1/']) {
    assert.equal(parseTarget(bad), null, String(bad));
  }
});

test('admin notes are what records accept: no NUL, no lone surrogate, cut between code points', () => {
  assert.equal(clipNote('a\u0000b'), 'ab');
  assert.equal(clipNote('x\ud800y'), 'x�y');
  const cut = clipNote(`${'a'.repeat(298)}😀tail`, 300);
  assert.ok(cut.isWellFormed());
  assert.ok(cut.length <= 300);
  assert.equal(cut, `${'a'.repeat(298)}…`);
  const long = clipNote('字'.repeat(5000));
  assert.equal(long.length, MAX_ADMIN_NOTE);
  assert.ok(long.endsWith('…'));
  assert.equal(describeError(Object.assign(new Error('坏\u0000了'), { name: 'TypeError' })), 'TypeError: 坏了');
  assert.equal(describeError('plain'), 'plain');

  const mockError = new Error('simulated failure');
  mockError.stack = [
    'Error: simulated failure',
    '    at callTool (/synthetic/circle-hub/hub/server/tools.ts:163:10)',
    '    at async guarded (file:///synthetic/circle-hub/hub/server/mcp.ts:244:14)',
    '    at runScriptInThisContext (node:internal/vm:219:10)',
  ].join('\n');
  const cleaned = cleanStack(mockError);
  assert.match(cleaned, /^Error: simulated failure\nat callTool \(hub\/server\/tools\.ts:163:10\)\nat async guarded \(hub\/server\/mcp\.ts:244:14\)/);
  assert.doesNotMatch(cleaned, /\/Users\//);
  assert.doesNotMatch(cleaned, /file:\/\//);
  assert.equal(describeInternalError('string error'), 'string error');
});

test('the body budget takes what fits and gives everything back on release', () => {
  const budget = new BodyBudget(100);
  const a = budget.hold();
  const b = budget.hold();
  assert.ok(a.take(60));
  assert.ok(!b.take(41), 'over the capacity');
  assert.ok(b.take(40));
  assert.equal(budget.used, 100);
  a.release();
  a.release();
  assert.equal(budget.used, 40, 'a release gives back only what that hold took, once');
  b.release();
  assert.equal(budget.used, 0);
  assert.equal(REFERRER_POLICY, 'same-origin', 'same-origin form posts carry their real Origin');
});

test('the item cell of a layer: the conjunction terminal first, then the other non-pass values in vocabulary order', () => {
  assert.equal(cellText('static', { verdict: 'pass', counts: {} }), '✓ 静态：通过');
  assert.equal(cellText('static', { verdict: 'inconc', counts: { inconc: 2, fail: 1 } }), '？ 静态：未知（未知 2，不通过 1）');
  assert.equal(cellText('static', { verdict: 'fail', counts: { inconc: 1, fail: 1, error: 1 } }), '✗ 静态：不通过（不通过 1，未知 1，出错 1）');
  assert.equal(cellText('dynamic', { verdict: 'none', counts: { none: 3 } }), '○ 动态：未触发（未触发 3）');
});

test('the run of a run-scoped record, by the runs engine\'s shapes; other kinds belong to no run', () => {
  const run = 'run_0123456789abcdefghjkmnpqrs';
  assert.equal(runOfRecord('validation_result', { run }), run);
  assert.equal(runOfRecord('submission', { run, model: 'm' }), run);
  assert.equal(runOfRecord('submission', { received: { object: 'a'.repeat(64), size: 3, non_canonical_path: '/x', run } }), run);
  assert.equal(runOfRecord('submission', { run, received: { run: 'run_other' } }), run, 'a canonical submission names its run first');
  assert.equal(runOfRecord('claim', { run }), null);
  assert.equal(runOfRecord('call_log', { run }), null);
  assert.equal(runOfRecord('action', { run: null }), null);
});

test('a document too large for its parse is answered with a smaller original, any other sandbox failure goes to the administrator', () => {
  assert.deepEqual(sandboxError(new SandboxError('SANDBOX_OUTPUT_TOO_LARGE', { limit: 'document_cache_bytes' })), {
    code: 'SOURCE_RETRYABLE',
    message: '文档缓存估算超过预算：SANDBOX_OUTPUT_TOO_LARGE',
    fix: '请来源维护者拆分原件，或请解析器维护者缩小保留结构后重读',
  });
  // The memory watchdog's own detail, as the sandbox gives it, and the output limit.
  for (const [error, message] of [
    [new SandboxError('SANDBOX_VIOLATION', { limit: 'memory', residentBytes: 495_583_232, memoryMb: 256 }), '解析原件超过沙箱内存上限：SANDBOX_VIOLATION'],
    [new SandboxError('SANDBOX_OUTPUT_TOO_LARGE', { outputBytes: 67_108_865 }), '解析结果超过沙箱输出上限：SANDBOX_OUTPUT_TOO_LARGE'],
  ] as const) {
    const answer = sandboxError(error);
    assert.equal(answer.code, 'SOURCE_RETRYABLE');
    assert.equal(answer.message, message);
    assert.match(answer.fix ?? '', /^原样重读仍会失败；请来源维护者拆分原件后重读/);
  }
  for (const error of [new SandboxError('SANDBOX_VIOLATION', { reason: 'symbolic_link' }), new SandboxError('SANDBOX_TIMEOUT'), new SandboxError('FUNCTION_THREW')]) {
    assert.equal(sandboxError(error).fix, '管理员检查通用 skill 和沙箱状态，恢复后重新读取', error.code);
  }
});

test('an input slot reads an external system when it accepts system:type, never a media type', () => {
  assert.ok(isExternalType('tracker:document'));
  assert.ok(isExternalType('mind-map:document'));
  for (const accepts of ['application/json', 'text/markdown', 'tracker', 'tracker:document:1', 'Tracker:doc']) assert.ok(!isExternalType(accepts), accepts);
});

test('the Hub\'s own knowledge views are external object types to bind but no external system: start_run reads them inside the Hub', () => {
  for (const view of ['knowledge:impact', 'knowledge:facets', 'knowledge:index']) {
    assert.ok(isExternalType(view), `${view} is bound as {external: …}`);
    assert.ok(!readsOutside(view), `${view} is read inside the Hub`);
  }
  assert.ok(readsOutside('tracker:document'));
  assert.ok(readsOutside('knowledge-base:document'), 'only the system named knowledge is the Hub\'s');
  assert.ok(!readsOutside('application/json'));
  assert.equal(KNOWLEDGE_VIEW_SYSTEM, VIEW_SYSTEM, 'the server names the views\' system as hub/knowledge does');
});

test('historical transitional layers disclose unwritten exits without mutating the result', () => {
  const legacy = { layer: 'static', verdict: 'inconc', reason: 'missing_input' } as const;
  const before = JSON.stringify(legacy);
  assert.match(terminalText(legacy), /下一步处理安排未记录/);
  assert.equal(JSON.stringify(legacy), before);
});
