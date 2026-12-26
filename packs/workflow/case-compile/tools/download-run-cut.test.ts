// A compile takes a folder that has the run in it for a downloaded one and reads the cases from its items. A download that was stopped in the middle of a write must
// therefore not look like one. On 2026-12-23 a review stopped it there: half an item kept every later start from going on, and missing items left the compile with
// fewer cases than the mind map has, without a word.
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { writeBriefs } from './authoring-brief.ts';
import { main as planRun } from './download-run.ts';
import { main as recomposeRun } from '../recompose/tools/download-run.ts';

const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', TOKEN = 'synthetic-token-1234', SOURCE = Buffer.from('{"contract":1}'), digest = createHash('sha256').update(SOURCE).digest('hex');
const ROOT = 'a'.repeat(64), ENTRY = 'e'.repeat(64);
const node = (path: string, children: unknown[], entries: unknown[]) => ({ path, reference: `tree:${ROOT}${path}`, name: path.split('/').at(-1), level: entries.length ? 'leaf' : 'trunk', digest: ROOT, children, entries });
const KNOWLEDGE = Buffer.from([{ schema: 'run-knowledge@1', run: RUN, root: ROOT, composition: null, nodes: 2, entries: 1 },
  node('/', [{ name: 'widgets', path: '/widgets', digest: ROOT }], []), node('/widgets', [], [{ entry: ENTRY, kind: 'definition', statement: 'widget init <name:string>', reference: `tree:${ROOT}/widgets@${ENTRY}`, data: { words: ['widget', 'init'] } }]),
].map((line) => JSON.stringify(line)).join('\n') + '\n');
const RECORD = { schema: 'recompose-record@2', traceability: { source_atoms: [] }, preconditions: [], test_inputs: { actions: [{ atom_id: 'a1', adaptation: { commands: [], equivalence_refs: [`tree:${ROOT}/widgets@${ENTRY}`] } }] }, open_issues: [] };
const files = (dir: string): Record<string, string> => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter((name) => statSync(join(dir, name)).isFile() && name !== 'history.json').sort().map((name) => [name, readFileSync(join(dir, name), 'utf8')]));

test('a folder with a run in it is a whole download, wherever an earlier download was stopped', { timeout: 120_000 }, async (t) => {
  const run = { run: RUN, items: [0, 1, 2].map((n) => ({ id: `case-${n}`, fields: n === 1 ? { title: '合成用例', recomposition: { record: RECORD } } : {} })), sources: [{ slot: 'contract', role: 'expected', reference: `src:${digest}`, media_type: 'application/json' }] };
  const server = createServer((request, response) => {
    if (request.url === `/run-export/${RUN}/run`) response.end(JSON.stringify({ schema: 'run-export@1', run, run_reference: 'rec:' + 'e'.repeat(64) }));
    else if (request.url === `/run-export/${RUN}/sources/${digest}`) response.end(SOURCE);
    else if (request.url === `/run-export/${RUN}/knowledge`) { response.setHeader('content-digest', `sha-256=:${createHash('sha256').update(KNOWLEDGE).digest('base64')}:`); response.end(KNOWLEDGE); }
    else { response.statusCode = 404; response.end('没有\n'); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const hub = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`, retry = { sourceCacheDirectory: false as const }, quiet = process.stderr.write, said = process.stdout.write;
  t.after(() => { process.stderr.write = quiet; process.stdout.write = said; });
  process.stderr.write = process.stdout.write = (() => true) as typeof process.stdout.write;
  for (const [name, tool] of [['plan-run', (out: string) => planRun(['--hub', hub, '--run', RUN, '--out', out], async () => TOKEN, undefined, retry, { inline: true })], ['recompose-run', (out: string) => recomposeRun(['--hub', hub, '--run', RUN, '--out', out], async () => TOKEN, retry)]] as const) {
    const at = (cut: number): string => { cutAt(cut); return join(mkdtempSync(join(tmpdir(), 'cc-cut-')), name); };
    const first = at(0); assert.equal(await tool(first), 0);
    const whole = files(first), writes = power.writes;
    assert.ok(writes >= 6 && whole['run.json'] && whole[join('items', '2.json')], `${name}: ${Object.keys(whole)}`);
    for (let cut = 1; cut <= writes; cut++) {
      const out = at(cut); await tool(out); power.off = false;
      if (!existsSync(join(out, 'run.json'))) assert.equal(await tool(out), 0, `${name}: the download after the one that was stopped at ${power.cut}`);
      assert.deepEqual(files(out), whole, `${name}: stopped at ${power.cut}`);
    }
    if (name === 'recompose-run') continue;
    // The briefs of the cases whose records are accepted later are written into the folder one by one. A case that has a brief is not given another.
    const brief = join('briefs', '1.md'); assert.ok(whole[brief], Object.keys(whole).join());
    const again = (): string => { const dir = join(mkdtempSync(join(tmpdir(), 'cc-cut-')), name); cpSync(first, dir, { recursive: true }); for (const part of ['briefs', 'records']) rmSync(join(dir, part), { recursive: true }); return dir; };
    cutAt(0); await writeBriefs(again());
    for (let cut = 1, last = power.writes; cut <= last; cut++) {
      const dir = again(); cutAt(cut); await writeBriefs(dir).catch(() => undefined); power.off = false;
      await writeBriefs(dir);
      assert.deepEqual(files(dir), whole, `the briefs: stopped at ${power.cut}`);
    }
  }
});
