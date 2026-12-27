// Step 12, a member names a mind map by its title alone. The workflow has a program read the directory of the agile platform through the Hub (tools/find-mind-map.ts): the Hub here is the real one, the platform a loopback stub with
// invented folders and as many documents as a directory in real use has.
import '../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { agileFixture, startAgileStub, type AgileStub, type AgileTreeNode } from '../../hub/connectors/testing/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { ACCOUNT, MIND_MAP, PASSWORD, openStoryHub, resourceAdd, setSecrets, type StoryHub } from './support/story-hub.ts';

const TOOL = fileURLToPath(new URL('../../packs/workflow/case-compile/tools/find-mind-map.ts', import.meta.url)), ROOTS = ['8100', '8200'], TITLE = '合成网关的回环用例', TWICE = '合成探活检查用例';
const leaf = (id: string, label: string): AgileTreeNode => ({ id, label, cases: [], children: [] });
const folder = (id: string, label: string, children: AgileTreeNode[]): AgileTreeNode => ({ id, label, children, cases: children.flatMap((one) => (one.children.length ? one.cases : [one.id])) });
/** Two roots, 5,400 documents: some 640,000 characters as the Hub gives them. */
const trees = Object.fromEntries(ROOTS.map((root, at) => [root, [folder(root, `合成 10.${at + 6}`, [
  ...Array.from({ length: 45 }, (_, n) => folder(`${root}${n}`, `合成需求目录 ${n}`, Array.from({ length: 60 }, (_, k) => leaf(String(700_000 + at * 10_000 + n * 60 + k), `合成组件 ${n} 的第 ${k} 份用例，含基本功能和异常处理`)))),
  folder(`${root}90`, '回环', [leaf(`90000${at + 1}`, at ? TITLE + '（重构）' : TITLE), leaf(`90001${at + 1}`, TWICE)]),
])]]));

let postgres: TemporaryPostgres, agile: AgileStub, story: StoryHub, token = '', outsider = '';
before(async () => {
  postgres = await startPostgres();
  agile = await startAgileStub({ ...agileFixture(MIND_MAP, { username: ACCOUNT, password: PASSWORD.agile }), roots: ROOTS.map((id, at) => ({ id, label: `合成 10.${at + 6}` })), trees });
  story = await openStoryHub({ postgres, packs: ['agile-platform', 'source-read'] });
  await setSecrets(story, 'STORY_AGILE', PASSWORD.agile);
  const added = await story.circleHub([...resourceAdd({ system: 'agile-platform', name: '合成敏捷平台', prefix: 'STORY_AGILE', origins: { 'agile-oauth': agile.origin, 'agile-api': agile.origin } }), '--setting-json', 'roots=' + JSON.stringify(ROOTS)]);
  assert.equal(added.code, 0, added.text);
  token = (await story.member('synthetic-member-a', ['source-read'])).token;
  outsider = (await story.member('synthetic-member-b')).token;
}, { timeout: 240_000 });
after(async () => { await story?.close(); await agile?.close(); await postgres?.stop(); });

const inFolder = (cwd: string, title: string, as = token): Promise<{ code: number | null; lines: string[] }> => new Promise((done, failed) => {
  const child = spawn(process.execPath, [TOOL, '--hub', new URL(story.hub.mcpUrl).origin + '/mcp', '--title', Buffer.from(title).toString('base64'), '--open', 'open-compile.json'], { cwd, stdio: ['pipe', 'pipe', 'inherit'] }), out: Buffer[] = [];
  child.stdout.on('data', (part: Buffer) => out.push(part)); child.on('error', failed);
  child.on('close', (code) => done({ code, lines: Buffer.concat(out).toString('utf8').trim().split('\n') }));
  child.stdin.end(as + '\n');
});

test('a member who knows the title of a mind map alone: the program reads the whole directory through the Hub, finds the one that has it, and lists those that share one', { timeout: 240_000 }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'story-mind-map-')), one = await inFolder(cwd, TITLE);
  assert.deepEqual([one.code, one.lines.map((line) => JSON.parse(line))], [0, [{ schema: 'mind-map-search@1', title: TITLE, found: { subject: 'agile:mindmap:900001', title: TITLE, folders: ['合成 10.6', '回环'] }, offered: [], count: 1 }]]);
  const two = JSON.parse((await inFolder(cwd, TWICE)).lines[0]!) as { offered: Array<{ subject: string; folders: string[] }> };
  assert.deepEqual(two.offered.map((map) => [map.subject, ...map.folders]), [['agile:mindmap:900011', '合成 10.6', '回环'], ['agile:mindmap:900012', '合成 10.7', '回环']]);
  assert.equal(agile.count('/agile/get_case_data/'), 0, 'no mind map is read for it');
  // A root that the platform does not give: the one that is found is taken, and that not all was read is told.
  delete trees['8200'];
  const partly = JSON.parse((await inFolder(cwd, TITLE)).lines[0]!) as Record<string, unknown>;
  assert.deepEqual([(partly.found as { subject?: string } | undefined)?.subject, partly.partly, partly.count], ['agile:mindmap:900001', true, 1]);
  const refused = await inFolder(cwd, TITLE, outsider);
  assert.deepEqual([refused.code === 0, (JSON.parse(refused.lines.at(-1)!) as { kind: string }).kind], [false, 'mind_maps_unread']);
});
