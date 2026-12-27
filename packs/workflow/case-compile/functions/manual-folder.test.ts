import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lookupFixture, writeLookupDownload } from '../../../skill/command-tools/testing/lookup-fixture.ts';
import { main as lookUp } from '../../../skill/command-tools/tools/cmd-lookup.ts';
import { nodeLines } from './generated/skills/command-tools/command-check/knowledge-text.ts';
import { isManualFile, manualFolder, sectionFiles, sectionPlaces } from './manual-folder.ts';
import { shortReference } from './plan-defaults.ts';

const ROOT = 'a'.repeat(64), ref = (path: string): string => `tree:${ROOT}${path}@${'b'.repeat(64)}`;
/** The text of knowledge/manual.txt as the download of a run writes it: each section with a line of its subsections and with its words. */
const manualOf = (sections: Record<string, [children: string[], ...words: string[]]>): string => Object.entries(sections).flatMap(([path, [children, ...words]]) => [...nodeLines(path, children, words.map((statement) => ({ reference: ref(path), statement }))), '']).join('\n') + '\n';
const MANUAL = manualOf({ '/manual': [['book']], '/manual/book': [['HTTP/2 支持', '部件']], '/manual/book/HTTP%2F2%20支持': [[], '默认停用。'], '/manual/book/部件': [['启用'], '部件的说明。', '第一行\n\n# 标题\n第三行'], '/manual/book/部件/启用': [[], '用 widget on 启用。'] });

test('a section has its text in a file of its name and its subsections in the folder of that name, its place in the tree as the first line', () => {
  const files = sectionFiles(MANUAL);
  assert.deepEqual(files.map(({ file }) => file), ['book/HTTP%2F2 支持.txt', 'book/部件.txt', 'book/部件/启用.txt'], 'a section without words has its folder alone');
  assert.equal(files[2]!.text, `# /manual/book/部件/启用\n· Ref ${ref('/manual/book/部件/启用')}\n用 widget on 启用。\n`);
  assert.equal(files[1]!.text, ['# /manual/book/部件', `· Ref ${ref('/manual/book/部件')}`, '部件的说明。', `· Ref ${ref('/manual/book/部件')}`, '第一行', '', '# 标题', '第三行', ''].join('\n'), 'without the line that names its subsections, and with every line of its words');
  assert.deepEqual(sectionFiles(manualOf({ '/manual': [['manual'], '全书的说明。'], '/manual/manual': [[], '一章。'] })).map(({ file }) => file), ['manual.txt', 'manual~2.txt'], 'words above the first section are not lost');
});

test('a name that a file cannot have is written so that it reads back, and no two sections share a file', () => {
  const long = '长'.repeat(90), places = sectionPlaces(['/manual/b', '/manual/b/a%3Ab%3F', '/manual/b/100%25', '/manual/b/..%2Fc', '/manual/b/end.', '/manual/b/Widget', '/manual/b/widget', '/manual/b/widget.txt', `/manual/b/${long}一`, `/manual/b/${long}二`, `/manual/b/${long}二/x`, '/manual/lost/x']);
  assert.deepEqual([...places.values()], ['manual', 'b', 'b/a%3Ab%3F', 'b/100%25', 'b/%2E%2E%2Fc', 'b/end%2E', 'b/Widget', 'b/widget~2', 'b/widget.txt~2', `b/${'长'.repeat(66)}~2`, `b/${'长'.repeat(66)}~3`, `b/${'长'.repeat(66)}~3/x`]);
  for (const place of places.values()) for (const name of place.split('/')) assert.ok(Buffer.byteLength(`${name}.txt`) <= 255 && !/[\\:*?"<>|]|^\./.test(name), name);
});

test('the folder is made once for a run, also for one that an earlier version downloaded or that a killed call left half made, and is there whole or not at all', async (t) => {
  const run = await mkdtemp(join(tmpdir(), 'cc-manual-folder-')), knowledge = join(run, 'knowledge'), section = join(knowledge, 'manual/book/部件/启用.txt');
  t.after(() => rm(run, { recursive: true, force: true }));
  assert.equal(await manualFolder(run), null, 'a run without a manual has none');
  await mkdir(join(knowledge, '.manual-killed/book'), { recursive: true }); await mkdir(join(knowledge, '.manual-at-work'));
  await utimes(join(knowledge, '.manual-killed'), new Date(0), new Date(0));
  await writeFile(join(knowledge, 'manual.txt'), MANUAL);
  // Tasks are made side by side: each gets the whole folder, whichever wrote it.
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 4 }, () => manualFolder(run, shortReference)))), new Set([join(knowledge, 'manual')]));
  assert.deepEqual(readdirSync(knowledge).sort(), ['.manual-at-work', 'manual', 'manual.txt']);
  assert.deepEqual(readdirSync(join(knowledge, 'manual/book')).sort(), ['HTTP%2F2 支持.txt', '部件', '部件.txt']);
  assert.equal(readFileSync(section, 'utf8'), `# /manual/book/部件/启用\n· Ref tree:${'a'.repeat(12)}/manual/book/部件/启用@${'b'.repeat(12)}\n用 widget on 启用。\n`);
  assert.equal(readFileSync(join(knowledge, 'manual.txt'), 'utf8'), MANUAL, 'the file of the tools stays as it is');
  await rm(section);
  assert.equal(await manualFolder(run), join(knowledge, 'manual'));
  assert.ok(!existsSync(section), 'one that is there is not written again');
  // The compile that was killed goes on within the hour, and what it left has its hour after the folder is there.
  await utimes(join(knowledge, '.manual-at-work'), new Date(0), new Date(0));
  await manualFolder(run);
  assert.deepEqual(readdirSync(knowledge).sort(), ['manual', 'manual.txt']);
});

test('where the folder cannot be made the run has the one file with the whole manual, and nothing is left behind', async (t) => {
  const run = await mkdtemp(join(tmpdir(), 'cc-manual-folder-')), knowledge = join(run, 'knowledge'), whole = join(knowledge, 'manual.txt');
  t.after(async () => { await chmod(knowledge, 0o700); await rm(run, { recursive: true, force: true }); });
  await mkdir(knowledge); await writeFile(whole, MANUAL);
  // A file has the name of the folder.
  await writeFile(join(knowledge, 'manual'), 'something else');
  assert.equal(await manualFolder(run), whole);
  assert.deepEqual(readdirSync(knowledge).sort(), ['manual', 'manual.txt']);
  await rm(join(knowledge, 'manual'));
  if (process.platform !== 'win32' && process.getuid?.() !== 0) { await chmod(knowledge, 0o500); assert.equal(await manualFolder(run), whole, 'the directory takes no new file'); await chmod(knowledge, 0o700); }
  assert.deepEqual([whole, 'run\\knowledge\\manual.txt', 'manual.txt', join(knowledge, 'manual'), 'run/manual.txt/knowledge/manual'].map(isManualFile), [true, true, true, false, false]);
  assert.equal(await manualFolder(run), join(knowledge, 'manual'), 'the next task makes it');
});

test('a look-up of a command names the files of the folder where the run has one, each place at the line it stands in, and the one file where it has none', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-manual-folder-')), knowledge = join(root, 'run', 'knowledge');
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeLookupDownload(join(root, 'run'), lookupFixture());
  const asked = async (...argv: string[]): Promise<string> => { let said = ''; assert.equal(await lookUp(['--run', 'run', ...argv], { cwd: root, out: (text) => { said += text; }, err: (text) => { said += text; } }), 0, said); return said; };
  const places = (said: string): string[] => [...said.matchAll(/^# (\/manual\S*) \(knowledge\/(.+):(\d+)\)$/gm)].map(([, path, file, line]) => { assert.equal(readFileSync(join(knowledge, file!), 'utf8').split('\n')[Number(line) - 1], `# ${path}`); return file!; });
  const examples = (said: string): string[] => /^# Example locations: (.*)\.$/m.exec(said)![1]!.split(', knowledge/').map((one) => { const [, file, line] = /^(?:knowledge\/)?(.+):(\d+)$/.exec(one)!; assert.match(readFileSync(join(knowledge, file!), 'utf8').split('\n')[Number(line) - 1]!, /^· Ref tree:/, one); return file!; });
  const before = await asked('--param', 'orbit beacon add');
  assert.deepEqual(new Set([...places(before), ...examples(before)]), new Set(['manual.txt']));
  assert.ok((await asked('--param', 'orbit beacon add', '--json')).includes('knowledge/manual.txt'));
  await manualFolder(join(root, 'run'), shortReference);
  const after = await asked('--param', 'orbit beacon add');
  assert.deepEqual([...places(after), ...examples(after)].filter((file) => !file.startsWith('manual/')), []);
  assert.equal(places(after).length, places(before).length); assert.equal(examples(after).length, examples(before).length);
  assert.equal(after.replace(/ \(knowledge\/manual[^)]*\)|^# Example locations.*$/gm, ''), before.replace(/ \(knowledge\/manual[^)]*\)|^# Example locations.*$/gm, ''), 'only the places differ');
  const { searched_scope } = JSON.parse(await asked('--param', 'orbit beacon add', '--json')) as { searched_scope: { sources: string[] } };
  assert.deepEqual(searched_scope.sources.filter((one) => one.startsWith('knowledge/')), ['knowledge/manual/', 'knowledge/commands.txt'], 'the folder is one source');
});
