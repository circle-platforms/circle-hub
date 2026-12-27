import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalizeMindmap } from '../api.ts';
import { main, readMindmapBytes, readMindmapFromHub, uploadedMindmapBytes } from './read-mindmap.ts';

const sha = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');

test('an uploaded source needs the authorized full KityMinder bytes bound to its exact digest', async () => {
  const make = (text: string) => ({ text, readable: true, read_tier: 'model_readable', sha256: sha(text), reference: 'src:' + sha(text) });
  const original = make('{"root":{"data":{"id":"synthetic","text":"脑图"},"children":[]}}\n');
  const bytes = uploadedMindmapBytes(original.reference, original);
  assert.equal(sha(bytes), original.sha256);
  assert.equal((await readMindmapBytes(bytes, { format: 'kityminder' })).document_id, 'synthetic');
  for (const changed of [
    { readable: false }, { read_tier: 'function_bytes_only' }, { read_tier: 'retain_only' },
    { text: original.text.trim() }, { sha256: '0'.repeat(64) }, { reference: original.reference + '/kityminder@1/i' },
  ]) assert.throws(() => uploadedMindmapBytes(original.reference, { ...original, ...changed }), { name: 'MindmapCallError' });
  const other = make('{"note":"ordinary JSON"}');
  assert.throws(() => uploadedMindmapBytes(other.reference, original), { name: 'MindmapCallError' });
  await assert.rejects(readMindmapBytes(uploadedMindmapBytes(other.reference, other), { format: 'kityminder' }), { name: 'MindmapCallError' });
});

test('normalizeMindmap preserves KityMinder export bytes and long autoid literals', () => {
  const head = Buffer.concat([Buffer.from([0xef, 0xbf, 0xbf, 0xef, 0xbb, 0xbf]), Buffer.from('[{"data":{"id":"fixture","autoid":990000000000000031},"children":[]}]')]);
  const res = normalizeMindmap(head);
  assert.deepEqual(res.transformations, ['Removed KityMinder export header U+FFFF U+FEFF', 'Unwrapped single-element array into root object without rewriting element text']);
  assert.equal(Buffer.from(res.bytes).toString(), '{"root":{"data":{"id":"fixture","autoid":990000000000000031},"children":[]}}');
  for (const bad of ['[]', '[{},{}]', '\ufeff\uffff[{"data":{},"children":[]}]', '{"root":null}']) assert.throws(() => normalizeMindmap(Buffer.from(bad)), { name: 'MindmapCallError', message: /^Invalid parameters: / });
});

test('read-mindmap CLI reads local exports standalone and refuses missing/occupied paths cleanly', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'mm-read-cli-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const raw = '\uffff\uffff' + JSON.stringify([{ data: { id: 'doc1', text: '根脑图' }, children: [{ data: { id: 'm1', text: '模块A', priority: 1 }, children: [{ data: { id: 'c1', text: '用例1', autoid: '990000000000000031', priority: 2, resource: ['功能'] }, children: [{ data: { text: '执行步骤' }, children: [{ data: { text: '期望结果' } }] }] }] }] }]);
  const src = join(dir, 'export.km.json'), norm = join(dir, 'norm.json'), out = join(dir, 'report.json');
  await writeFile(src, raw);
  const ok = spawnSync(process.execPath, ['packs/skill/mindmap-format/tools/read-mindmap.ts', 'file', '--source', src, '--normalize-out', norm, '--out', out, '--autoid-pattern', '^[0-9]{18}$'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const summary = JSON.parse(ok.stdout), report = JSON.parse(await readFile(out, 'utf8'));
  assert.deepEqual([summary.before_sha256, summary.after_sha256, report.schema, report.modules.length, report.cases.length], [sha(raw), sha(await readFile(norm)), 'mindmap-read@1', 1, 1]);
  assert.equal(report.modules[0].cases, 1);
  assert.equal(spawnSync(process.execPath, ['packs/skill/mindmap-format/tools/read-mindmap.ts', 'file', '--source', join(dir, 'none.json')], { encoding: 'utf8' }).stderr.startsWith('Not found: '), true);
  assert.equal(spawnSync(process.execPath, ['packs/skill/mindmap-format/tools/read-mindmap.ts', 'file', '--source', src, '--out', out], { encoding: 'utf8' }).stderr.startsWith('Occupied: '), true);
});

test('read-mindmap hub mode reads via source-read, verifies sha256, and translates remote refusals', async (t) => {
  const bytes = Buffer.from(JSON.stringify({ root: { data: { id: 'r1', text: '远端脑图' }, children: [{ data: { id: 'm1', text: '模块一', priority: 1 }, children: [{ data: { id: 'c1', text: '用例', autoid: '990000000000000031', resource: ['功能'] }, children: [{ data: { text: '动作' }, children: [{ data: { text: '期望' } }] }] }] }] } }));
  const digest = sha(bytes);
  const srv = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer tok') { res.statusCode = 401; res.end('unauthorized'); return; }
    if (req.url === '/mcp') {
      const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c));
      const reqBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const ext = reqBody.params.arguments.inputs.mindmap.external;
      if (ext === 'agile:mindmap:404') { res.end(JSON.stringify({ result: { isError: true, content: [{ text: '供模型引用\n' + JSON.stringify({ errors: [{ code: 'SOURCE_ABSENT', message: '敏捷平台上没有文档 404', fix: '核对文档号' }] }) }] } })); return; }
      res.end(JSON.stringify({ result: { isError: false, content: [{ text: 'Machine-readable answer\n' + JSON.stringify({ run: { run: 'run_01source', sources: [{ slot: 'mindmap', external: ext, reference: `src:${digest}` }] } }) }] } }));
      return;
    }
    if (req.url === `/run-export/run_01source/sources/${digest}`) { res.end(bytes); return; }
    res.statusCode = 404; res.end('not found');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const hub = `http://127.0.0.1:${(srv.address() as any).port}/mcp`;
  const report = await readMindmapFromHub({ hub, bearer: 'tok', subject: 'agile:mindmap:888' });
  assert.equal(report.document_id, '888'); assert.equal(report.modules[0].cases, 1);
  await assert.rejects(readMindmapFromHub({ hub, bearer: 'tok', subject: 'agile:mindmap:404' }), { name: 'MindmapCallError', message: /^Not found: / });
  assert.equal(await main(['hub', '--hub', hub, '--id', '888'], async () => '%HUB_TOKEN%'), 1);
});

test('read-mindmap schemas and files match pack contract without caller words', async () => {
  const inSchema = JSON.parse(await readFile(new URL('../tables/read-mindmap.input.schema.json', import.meta.url), 'utf8'));
  const outSchema = JSON.parse(await readFile(new URL('../tables/read-mindmap.output.schema.json', import.meta.url), 'utf8'));
  assert.equal(inSchema.$id, 'mindmap-read-input@1'); assert.equal(outSchema.$id, 'mindmap-read@1');
  const readMe = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  assert.doesNotMatch(readMe + JSON.stringify(inSchema) + JSON.stringify(outSchema), /case-compile|case-review|\bcompile\b|编译/i);
});
