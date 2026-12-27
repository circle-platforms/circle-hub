import '../testing/own-folder.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { canonicalBytes, sha256Hex, type CallLogInput } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { createApp } from './app.ts';
import { formatCallErrorEnglish } from '../../contracts/generated/protocol.ts';
import { clearDistributionCache, digestHeader } from './local-tools.ts';
import { packRefusal } from './pack-words.ts';
const NOTHING = 'Not found: there is no such version or file of local tools.\n';
/** The words list_task_packs has for the same fact. */
const refusal = (category: 'not_found' | 'permission_denied', why: Parameters<typeof packRefusal>[0], name: string): string => { const { message, fix } = packRefusal(why, name, 'workflow'); return formatCallErrorEnglish(category, message, fix); };
const content = Buffer.from('export const fixture = 1;\r\n');
const traffic = { opens: 0, checks: 0 };
let held: 'unknown' | 'unassigned' | 'withdrawn' | 'uninstalled' | 'disabled' | null = null;
const manifest = { schema: 'pack@1', id: 'fixture-tools', version: '10.6.0', kind: 'product', title: '合成包', description: '合成下载测试', files: [{ path: 'product.json', size: 2, sha256: sha256Hex('{}') }, { path: 'tools/fixture.ts', size: content.length, sha256: sha256Hex(content) }] };
const digest = sha256Hex(canonicalBytes(manifest)); const calls: CallLogInput[] = []; const logs: string[] = [];
let directory: string; let url: string; let app: ReturnType<typeof createApp>; let revoked = false;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'local-tools-')); await mkdir(join(directory, 'tools')); await writeFile(join(directory, 'tools/fixture.ts'), content); await writeFile(join(directory, 'product.json'), '{}'); await writeFile(join(directory, 'pack.json'), canonicalBytes(manifest));
  const deps = { config: { host: '127.0.0.1', port: 0, limits: { maxRequestBytes: 1024 } }, records: { principals: { authenticate: async (token: string) => token === 'Bearer fixture-token' && !revoked ? { id: 'fixture-user', name: 'fixture', role: 'user' } : null, authenticateAccessToken: async (token: string) => (token === 'Bearer fixture-token' || token === 'Bearer model-token') && !revoked ? { principal: { id: 'fixture-user', name: 'fixture', role: 'user' }, token_id: token === 'Bearer model-token' ? 'tok_model' : 'tok_fixture', client_id: null, scope: [], model: token === 'Bearer model-token' } : null }, callLog: { append: async (input: CallLogInput) => { calls.push(input); } } }, workflows: { forUser: async (_user: unknown, ref: string) => { traffic.opens += 1; return ref === 'fixture-tools@10.6.0' ? { pack: { digest, directory }, manifest } : ref === 'no-tools@10.6.0' ? { pack: { digest, directory }, manifest: { ...manifest, files: manifest.files.slice(0, 1) } } : null; }, absence: async (_user: unknown, ref: string) => { traffic.checks += 1; if (held !== null && ref === 'fixture-tools@10.6.0') return held; if (ref === 'fixture-tools@10.6.0' || ref === 'no-tools@10.6.0') return null; if (ref.startsWith('unassigned@')) return 'unassigned'; if (ref.startsWith('withdrawn@')) return 'withdrawn'; if (ref.startsWith('uninstalled@')) return 'uninstalled'; return 'unknown'; } } } as unknown as ServerDeps;
  app = createApp(deps, { log: (line) => logs.push(line), codeRoot: directory }); url = (await app.listen()).url;
});
after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true }); });
function get(path: string, method = 'GET', token: string | null = 'fixture-token', headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; bytes: Buffer }>((resolve, reject) => {
    const req = request(url, { path, method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }, (res) => { const chunks: Buffer[] = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, bytes: Buffer.concat(chunks) })); }); req.on('error', reject); req.end();
  });
}
test('authorized manifest and every listed dependency retain canonical identity and exact bytes', async () => {
  const result = await get('/local-tools/fixture-tools@10.6.0'); assert.equal(result.status, 200); assert.equal(sha256Hex(result.bytes), digest); assert.deepEqual(result.bytes, Buffer.from(canonicalBytes(manifest))); assert.equal(result.headers['content-digest'], digestHeader(result.bytes)); assert.equal(result.headers.etag, `"${digest}"`);
  const file = await get('/local-tools/fixture-tools@10.6.0/tools/fixture.ts'); assert.equal(file.status, 200); assert.deepEqual(file.bytes, content); assert.equal(file.headers['content-digest'], digestHeader(content));
  assert.equal((await get('/local-tools/fixture-tools@10.6.0/product.json')).bytes.toString(), '{}');
});
test('the token a start_run answer hands the model downloads the manifest and the files of a version as his own token does (R01 R[16])', async () => {
  const handed = await get('/local-tools/fixture-tools@10.6.0', 'GET', 'model-token');
  assert.equal(handed.status, 200);
  assert.deepEqual(handed.bytes, Buffer.from(canonicalBytes(manifest)));
  const file = await get('/local-tools/fixture-tools@10.6.0/tools/fixture.ts', 'GET', 'model-token');
  assert.equal(file.status, 200);
  assert.deepEqual(file.bytes, content);
  assert.equal(file.headers['content-digest'], digestHeader(content));
});
test('no-tool outside traversal encoded-slash and malformed-reference requests have identical answers', async () => {
  const paths = ['no-tools@10.6.0', 'fixture-tools@10.6.0/tools/absent.ts', 'fixture-tools@10.6.0/../product.json', 'fixture-tools@10.6.0/tools%2ffixture.ts', 'not-a-version'];
  const results = await Promise.all([...paths.map((path) => get('/local-tools/' + path)), get('/local-tools%2ffixture-tools@10.6.0'), get('/local-tools/fixture-tools@10.6.0/%2e%2e/product.json')]);
  for (const result of results) { assert.equal(result.status, 404); assert.deepEqual(result.bytes, results[0]!.bytes); assert.equal(result.headers['content-digest'], undefined); }
  assert.equal(results[0]!.bytes.toString(), NOTHING);
});
test('a version that is unknown, retired or a skill that is not installed says which of the three it is, in one line with its next step', async () => {
  // The words are the ones list_task_packs and start_run use for the same facts; the version is named whole because the answer is about it.
  const cases = [
    ['absent@10.6.0', refusal('not_found', 'unknown', 'absent@10.6.0'), '版本不存在'],
    ['withdrawn@10.6.0', refusal('not_found', 'withdrawn', 'withdrawn@10.6.0'), '版本已退役'],
    ['uninstalled@10.6.0', refusal('not_found', 'uninstalled', 'uninstalled@10.6.0'), 'skill 包版本没有安装'],
  ] as const;
  const bodies = new Set<string>();
  for (const [ref, body, note] of cases) {
    const result = await get('/local-tools/' + ref);
    assert.equal(result.status, 404, ref);
    assert.equal(result.bytes.toString(), body + '\n', ref);
    assert.equal(result.headers['content-digest'], undefined, ref);
    assert.equal(calls.at(-1)?.adminNote, note, ref);
    bodies.add(result.bytes.toString());
  }
  assert.equal(bodies.size, 3, 'each cause has its own answer');
  assert.ok(!bodies.has(NOTHING), 'none of them is the answer for a path or a version without local tools');
  // A path under a version that is not there is the same answer as the version itself.
  assert.equal((await get('/local-tools/uninstalled@10.6.0/tools/fixture.ts')).bytes.toString(), cases[2][1] + '\n');
});
test('an unassigned version is said to exist and not be assigned, with who can assign it (D05 R[3], decision 113)', async () => {
  const result = await get('/local-tools/unassigned@10.6.0');
  assert.equal(result.status, 403);
  assert.equal(result.bytes.toString(), refusal('permission_denied', 'unassigned', 'unassigned') + '\n');
  assert.equal(result.headers['content-digest'], undefined);
  assert.equal(calls.at(-1)?.adminNote, '版本没有分配给这个用户');
});
test('authentication is checked on every request and missing and revoked tokens are identical', async () => {
  const missing = await get('/local-tools/fixture-tools@10.6.0', 'GET', null); revoked = true;
  try { const result = await get('/local-tools/fixture-tools@10.6.0'); assert.equal(result.status, 401); assert.equal(missing.status, 401); assert.deepEqual(result.bytes, missing.bytes); } finally { revoked = false; }
});
test('corrupted file or canonical manifest returns 500 without source bytes', async () => {
  for (const path of ['tools/fixture.ts', 'pack.json']) {
    const original = await readFile(join(directory, path)); await writeFile(join(directory, path), Buffer.concat([original, Buffer.from('x')]));
    try { const result = await get('/local-tools/fixture-tools@10.6.0' + (path === 'pack.json' ? '' : '/' + path)); assert.equal(result.status, 500); assert.ok(!result.bytes.includes(content)); assert.equal(result.headers['content-digest'], undefined); } finally { await writeFile(join(directory, path), original); }
  }
  assert.ok(logs.some((line) => line.includes('存储被改动过')));
});
test('HEAD has no body POST is 405 and shared Host and Origin checks still apply', async () => {
  const head = await get('/local-tools/fixture-tools@10.6.0', 'HEAD'); assert.equal(head.status, 200); assert.equal(head.bytes.length, 0); assert.equal(Number(head.headers['content-length']), canonicalBytes(manifest).length);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0', 'POST')).status, 405);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { origin: 'http://192.0.2.10' })).status, 403);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { host: '192.0.2.10' })).status, 403);
});
test('admin notes name each refusal while the answer bytes stay the same where the answer is the same', async () => {
  const cases = [
    ['/local-tools/absent@10.6.0', '版本不存在', false],
    ['/local-tools/withdrawn@10.6.0', '版本已退役', false],
    ['/local-tools/uninstalled@10.6.0', 'skill 包版本没有安装', false],
    ['/local-tools/no-tools@10.6.0', '这个版本没有本地工具', true],
    ['/local-tools/fixture-tools@10.6.0/tools/absent.ts', '清单外路径', true],
    ['/local-tools/fixture-tools@10.6.0/../product.json', '路径含 ..', true],
    ['/local-tools/fixture-tools@10.6.0/tools%2ffixture.ts', '路径含编码分隔符或保留字符', true],
    ['/local-tools/not-a-version', '版本引用格式不对', true],
  ] as const;
  const shared = [];
  for (const [path, note, sameAnswer] of cases) {
    const result = await get(path);
    if (sameAnswer) shared.push(result);
    assert.equal(result.status, 404, path);
    assert.equal(calls.at(-1)?.adminNote, note, path);
  }
  for (const result of shared) assert.deepEqual(result.bytes, shared[0]!.bytes);
});

test('one download reuses the verified open and a later withdrawal is refused from the cache', async () => {
  clearDistributionCache();
  const before = traffic.opens;
  assert.equal((await get('/local-tools/fixture-tools@10.6.0')).status, 200);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0/tools/fixture.ts')).status, 200);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0/product.json')).status, 200);
  assert.equal(traffic.opens - before, 1);
  held = 'withdrawn';
  try {
    const blocked = await get('/local-tools/fixture-tools@10.6.0');
    assert.equal(blocked.status, 404);
    assert.equal(blocked.bytes.toString(), refusal('not_found', 'withdrawn', 'fixture-tools@10.6.0') + '\n');
    assert.equal(calls.at(-1)?.adminNote, '版本已退役');
    held = null;
    assert.equal((await get('/local-tools/fixture-tools@10.6.0')).status, 200, 'the open is cached again');
    held = 'uninstalled';
    const removed = await get('/local-tools/fixture-tools@10.6.0/tools/fixture.ts');
    assert.equal(removed.status, 404);
    assert.equal(removed.bytes.toString(), refusal('not_found', 'uninstalled', 'fixture-tools@10.6.0') + '\n');
    assert.equal(calls.at(-1)?.adminNote, 'skill 包版本没有安装');
  } finally {
    held = null;
    clearDistributionCache();
  }
});

test('each endpoint request is logged without raw paths file contents or tokens', async () => {
  const count = calls.length; await get('/local-tools/fixture-tools@10.6.0/tools/fixture.ts'); assert.equal(calls.length, count + 1);
  const last = calls.at(-1)!; assert.equal(last.tool, 'local-tools'); const args = JSON.stringify(last.arguments); assert.ok(!args.includes('fixture') && !args.includes('export')); assert.match(args, /sha256/); assert.ok(!JSON.stringify(calls).includes('fixture-token'));
});

test('immutable Cache-Control, If-None-Match 304, and Accept gzip bundle negotiation honor authz and integrity', async () => {
  const { unpackTarGz } = await import('./archive.ts');
  const jsonRes = await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { accept: '*/*' });
  assert.equal(jsonRes.status, 200);
  assert.equal(jsonRes.headers['content-type'], 'application/json');
  assert.equal(jsonRes.headers.vary, 'accept');
  assert.equal(jsonRes.headers['cache-control'], 'private, max-age=31536000, immutable');
  const hitJson = await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { 'if-none-match': String(jsonRes.headers.etag) });
  assert.equal(hitJson.status, 304); assert.equal(hitJson.bytes.length, 0);
  assert.equal(hitJson.headers.etag, jsonRes.headers.etag);
  assert.equal(hitJson.headers['cache-control'], 'private, max-age=31536000, immutable');
  assert.equal(hitJson.headers.vary, 'accept');
  assert.equal(calls.at(-1)?.callResult, 'ok');
  const gz = await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { accept: 'application/gzip, application/json;q=0.9' });
  assert.equal(gz.status, 200); assert.equal(gz.headers['content-type'], 'application/gzip');
  assert.equal(gz.headers.vary, 'accept'); assert.notEqual(gz.headers.etag, jsonRes.headers.etag);
  assert.equal(gz.headers['content-digest'], digestHeader(gz.bytes));
  const gzAgain = await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { accept: 'application/gzip' });
  assert.deepEqual(gzAgain.bytes, gz.bytes);
  const unpacked = unpackTarGz(gz.bytes, 1024 * 1024);
  assert.deepEqual([...unpacked.keys()], ['pack.json', 'product.json', 'tools/fixture.ts']);
  assert.deepEqual(unpacked.get('tools/fixture.ts'), content);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { accept: 'application/gzip', 'if-none-match': String(jsonRes.headers.etag) })).status, 200);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0', 'GET', 'fixture-token', { accept: 'application/gzip', 'if-none-match': String(gz.headers.etag) })).status, 304);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0', 'GET', null, { 'if-none-match': String(jsonRes.headers.etag) })).status, 401);
  assert.equal((await get('/local-tools/fixture-tools@10.6.0?format=tar.gz', 'GET', 'fixture-token', { accept: 'application/gzip' })).status, 404);
});
