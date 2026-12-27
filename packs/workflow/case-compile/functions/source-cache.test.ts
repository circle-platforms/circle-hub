import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, readdir, rm, symlink, unlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchBytesRetrying, downloadRunRetrying } from './hub-retry.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
const bytes = Buffer.from('synthetic immutable source');
const digest = sha256(bytes);
const url = `http://127.0.0.1:1/run-export/run_${'a'.repeat(26)}/sources/${digest}`;
const credential = 'synthetic-cache-credential';
function entry(root: string) { return join(root, 'sources-v1', sha256(Buffer.from(new URL(url).origin + '\0' + credential)), `${digest}.bytes`); }
function control(root: string | false) {
  let calls = 0;
  return { value: { sourceCacheDirectory: root, fetch: async () => { calls++; return new Response(bytes); } }, calls: () => calls };
}
test('low-level source reads are uncached by default and never manufacture an HTTP digest', async () => {
  let calls = 0; const options = { fetch: async () => { calls++; return new Response(bytes); } };
  await fetchBytesRetrying(url, credential, 100, options); await fetchBytesRetrying(url, credential, 100, options);
  assert.equal(calls, 2);
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-off-'));
  try {
    const c = control(root); await fetchBytesRetrying(url, credential, 100, c.value);
    const cached = await fetchBytesRetrying(url, credential, 100, c.value);
    assert.equal(c.calls(), 1); assert.equal(cached.cached, true); assert.equal(cached.digest, null); assert.deepEqual(Buffer.from(cached.bytes), bytes);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('scope includes both origin and credential while state routes and disabled caching always read remotely', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-scope-'));
  try {
    const c = control(root); await fetchBytesRetrying(url, credential, 100, c.value);
    await fetchBytesRetrying(url.replace(':1/', ':2/'), credential, 100, c.value);
    await fetchBytesRetrying(url, 'another-synthetic-credential', 100, c.value);
    assert.equal(c.calls(), 3);
    const state = url.replace(/sources\/[a-f0-9]+$/, 'jobs');
    await fetchBytesRetrying(state, credential, 100, c.value); await fetchBytesRetrying(state, credential, 100, c.value); assert.equal(c.calls(), 5);
    await fetchBytesRetrying(url, credential, 100, { ...c.value, sourceCacheDirectory: false }); assert.equal(c.calls(), 6);
    assert.ok(!(await readdir(join(root, 'sources-v1'))).some(name => name.includes(credential)));
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('a corrupt owned regular cache entry refetches and recovers without trusting the corrupt bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-repair-'));
  try {
    const c = control(root); await fetchBytesRetrying(url, credential, 100, c.value); await writeFile(entry(root), 'corrupt');
    assert.deepEqual(Buffer.from((await fetchBytesRetrying(url, credential, 100, c.value)).bytes), bytes); assert.equal(c.calls(), 2);
    await fetchBytesRetrying(url, credential, 100, c.value); assert.equal(c.calls(), 2); assert.deepEqual(await readFile(entry(root)), bytes);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('symlinked cache roots and entries are never read through or overwritten', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-link-'));
  try {
    const cache = join(root, 'cache'), outside = join(root, 'outside'); await writeFile(outside, 'outside untouched');
    const c = control(cache); await fetchBytesRetrying(url, credential, 100, c.value); await unlink(entry(cache));
    try {
      await symlink(outside, entry(cache));
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('creating a file symlink needs Windows Developer Mode or elevation');
        return;
      }
      throw error;
    }
    await fetchBytesRetrying(url, credential, 100, c.value); assert.equal(c.calls(), 2); assert.equal(await readFile(outside, 'utf8'), 'outside untouched');
    await unlink(entry(cache)); await link(outside, entry(cache)); await fetchBytesRetrying(url, credential, 100, c.value); assert.equal(c.calls(), 3); assert.equal(await readFile(outside, 'utf8'), 'outside untouched');
    const linkedRoot = join(root, 'linked'); await symlink(cache, linkedRoot, process.platform === 'win32' ? 'junction' : undefined); const linked = control(linkedRoot); await fetchBytesRetrying(url, credential, 100, linked.value); assert.equal(linked.calls(), 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('cache hits obey the current read limit and a wrong network source is never cached', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-limit-'));
  try {
    const c = control(root); await fetchBytesRetrying(url, credential, 100, c.value);
    await assert.rejects(() => fetchBytesRetrying(url, credential, 1, c.value)); assert.equal(c.calls(), 2);
    const other = join(root, 'wrong'); await assert.rejects(() => fetchBytesRetrying(url, credential, 100, { sourceCacheDirectory: other, fetch: async () => new Response('different source') }));
    assert.deepEqual(await readdir(root), ['sources-v1']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('download reauthenticates current metadata before source reuse and survives explicit cache cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-download-'));
  const cache = join(root, 'cache');
  const run = 'run_' + 'a'.repeat(26), origin = 'http://127.0.0.1:1';
  let metadata = 0, sources = 0, deny = false;
  const control = { sourceCacheDirectory: cache, fetch: async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/run')) { metadata++; return deny ? new Response('', { status: 403 }) : Response.json({ schema: 'run-export@1', run: { run, items: [], sources: [{ slot: 'subject', reference: 'src:' + digest, media_type: 'text/plain' }] } }); }
    if (path.includes('/sources/')) { sources++; return new Response(bytes); }
    return new Response('', { status: 404 });
  } };
  try {
    await downloadRunRetrying(origin, credential, run, join(root, 'one'), control);
    await downloadRunRetrying(origin, credential, run, join(root, 'two'), control);
    assert.equal(metadata, 2); assert.equal(sources, 1);
    deny = true;
    await assert.rejects(() => downloadRunRetrying(origin, credential, run, join(root, 'denied'), control));
    assert.equal(metadata, 3); assert.equal(sources, 1);
    deny = false; await rm(cache, { recursive: true });
    await downloadRunRetrying(origin, credential, run, join(root, 'three'), control);
    assert.equal(metadata, 4); assert.equal(sources, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('knowledge batch cache keys by (origin, bearer, root, composition), reconstructs header per run, verifies body sha256, and handles 304', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-cache-know-'));
  const cache = join(root, 'cache');
  const rootId = 'a'.repeat(64), compA = 'b'.repeat(64), compB = 'c'.repeat(64);
  const run1 = 'run_' + '1'.repeat(26), run2 = 'run_' + '2'.repeat(26), run3 = 'run_' + '3'.repeat(26), run4 = 'run_' + '4'.repeat(26);
  const node = { path: '/widgets', reference: `tree:${rootId}/widgets`, name: 'widgets', level: 'leaf', digest: 'd'.repeat(64), children: [], entries: [{ entry: 'e'.repeat(64), kind: 'definition', statement: '合成知识条目', reference: `tree:${rootId}/widgets@${'e'.repeat(64)}` }] };
  const makeBatch = (run: string, composition: string) => Buffer.from(JSON.stringify({ schema: 'run-knowledge@1', run, root: rootId, composition, nodes: 1, entries: 1 }) + '\n' + JSON.stringify(node) + '\n');
  let kCalls = 0;
  const runComp = new Map([[run1, compA], [run2, compA], [run3, compB], [run4, compA]]);
  const control = {
    sourceCacheDirectory: cache,
    fetch: async (input: string | URL | Request) => {
      const p = new URL(String(input)).pathname;
      const run = p.split('/')[2]!;
      const comp = runComp.get(run)!;
      if (p.endsWith('/run')) return Response.json({ schema: 'run-export@1', run: { run, root: rootId, target_basis: [{ statement: { data: { root: rootId, composition: comp } } }], items: [], sources: [] } });
      if (p.endsWith('/knowledge')) {
        kCalls++;
        const payload = makeBatch(run, comp);
        return new Response(payload, { headers: { 'content-digest': `sha-256=:${Buffer.from(sha256(payload), 'hex').toString('base64')}:`, etag: `"${sha256(payload)}"` } });
      }
      return new Response('', { status: 404 });
    },
  };
  try {
    const out1 = await downloadRunRetrying('http://127.0.0.1:1', credential, run1, join(root, 'r1'), control);
    const out2 = await downloadRunRetrying('http://127.0.0.1:1', credential, run2, join(root, 'r2'), control);
    assert.equal(kCalls, 1, 'same (origin, bearer, root, composition) across runs downloads /knowledge once');
    assert.equal(out2.knowledge?.root, rootId); assert.equal(out2.knowledge?.composition, compA);
    assert.deepEqual(await readFile(join(root, 'r2', 'knowledge', 'widgets.txt')), await readFile(join(root, 'r1', 'knowledge', 'widgets.txt')));
    const expectedRun2 = makeBatch(run2, compA);
    assert.deepEqual(await readFile(join(root, 'r2', 'knowledge', 'nodes.jsonl')), expectedRun2);
    assert.equal(JSON.parse(await readFile(join(root, 'r2', 'knowledge', 'index.json'), 'utf8')).sha256, sha256(expectedRun2));
    await downloadRunRetrying('http://127.0.0.1:1', credential, run3, join(root, 'r3'), control);
    assert.equal(kCalls, 2, 'composition change misses cache');
    const scopeDir = join(cache, 'knowledge-v1', sha256(Buffer.from('http://127.0.0.1:1\0' + credential)));
    await writeFile(join(scopeDir, `${sha256(Buffer.from(`${rootId}\u0000${compA}`))}.jsonl`), 'tampered');
    await downloadRunRetrying('http://127.0.0.1:1', credential, run4, join(root, 'r4'), control);
    assert.equal(kCalls, 3, 'tampered body refetches and repairs without trusting bad bytes');
    const cond = await fetchBytesRetrying('http://127.0.0.1:1/run-export/' + run1 + '/knowledge', credential, 1024, {
      ifNoneMatch: '"etag-1"', cachedBytes: expectedRun2,
      fetch: async () => new Response(null, { status: 304, headers: { etag: '"etag-1"' } }),
    });
    assert.equal(cond.cached, true); assert.deepEqual(Buffer.from(cond.bytes), expectedRun2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
