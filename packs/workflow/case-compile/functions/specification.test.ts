import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { BriefKnowledge } from './authoring-brief.ts';
import { commandPassages, commandsDescribedAt, documentLines, manualParts, specificationLine, specificationPlaces, specificationsOf } from './specification.ts';

/** A locked tree with these commands, each given by its words. */
function treeOf(...commands: string[]): BriefKnowledge {
  const children = new Map<string, Set<string>>([['/commands', new Set()]]);
  for (const command of commands) {
    let path = '/commands';
    for (const word of command.split(' ')) { children.get(path)!.add(word); path += `/${word}`; if (!children.has(path)) children.set(path, new Set()); }
  }
  return { root: 't', lines: new Map(), nodes: new Map([...children].map(([path, names]) => [path, { path, children: [...names].map((name) => ({ name, path: `${path}/${name}` })), entries: names.size ? [] : [{}] }])) } as unknown as BriefKnowledge;
}
const KNOWLEDGE = treeOf('show widget stats', 'widget on', 'widget off', 'widget name', 'write', 'gadget show');
const passages = (...lines: string[]): Record<string, string[]> => Object.fromEntries([...commandPassages(lines.join('\n'), KNOWLEDGE)].map(([path, found]) => [path.split('/').slice(2).join(' '), found.map(({ from, to }) => `${from}-${to}`)]));

test('a command that begins a line is described from there to the next one that does or to the next heading, and commands without a text between them share the text after them', () => {
  assert.deepEqual(passages('## 命令', '', '**show widget stats**', '', '查看统计。', '输出 hits 与 pool 两列。', '', '1. `widget on`', '', '2. `widget off`', '', '开启与关闭。', '', '## 其他', '后文。'),
    { 'show widget stats': ['3-6'], 'widget on': ['8-12'], 'widget off': ['10-12'] });
});

test('a line ends where the file reader of the client ends it, at a line separator too', () => {
  const [on, off] = ['**widget on**\u2028开启。', '**widget off**\r停用。'], text = [on, off, ''].join('\n');
  assert.deepEqual(passages(text), { 'widget on': ['1-2'], 'widget off': ['3-4'] });
  assert.deepEqual(['开启。', '停用。'].map((words) => commandsDescribedAt(text, words, KNOWLEDGE)), [['/commands/widget/on'], ['/commands/widget/off']]);
});

test('a command that begins no line has the paragraphs that name it, one that does has not, and a word of any text is no command', () => {
  assert.deepEqual(passages('**widget on**', '', '开启。', '', '# 说明', '', '先执行 widget name "a"，', '再执行 widget on。', '', '设备会 write 一条日志。', '', '改名用 widget name，见上。'), { 'widget on': ['1-3'], 'widget name': ['7-8', '12-12'] });
  assert.deepEqual(passages('| 命令 | 说明 |', '|---|---|', '| widget name | 命名 |', '| show widget stats | 统计 |'), { 'widget name': ['3-3'], 'show widget stats': ['4-4'] }, 'the cell of a table begins a line');
  assert.deepEqual(passages('write', '', '保存配置。'), { write: ['1-3'] });
});

test('the places where the specifications describe the commands asked for stand with their files, a few of many', () => {
  const text = ['**widget on**', '', '开启。', '', '# 说明', ...Array.from({ length: 6 }, (_, n) => ['', `第 ${n} 处用 widget name。`]).flat()].join('\n');
  const both = [{ reference: 'src:1', document: 'spec-1.md', path: 'recompose-run/sources/evidence', bytes: 2048, text }, { reference: 'src:2', document: null, path: 'recompose-run/sources/evidence.2', bytes: 10, text: null }];
  assert.deepEqual(specificationPlaces(both, ['/commands/widget/name', '/commands/widget/on', '/commands/widget/off'], KNOWLEDGE), ['Where they describe the commands of this case:',
    '- widget on: recompose-run/sources/evidence lines 1-3', '- widget name: recompose-run/sources/evidence line 7, line 9, line 11, line 13 and 2 more']);
  assert.deepEqual([specificationPlaces(both, ['/commands/widget/off'], KNOWLEDGE), specificationPlaces([], ['/commands/widget/on'], KNOWLEDGE)], [[], []], 'a command the specifications do not name has no place');
});

test('a task says where the specifications and the manual are and how each is read, and which of them holds where they do not agree', () => {
  const lines = [{ reference: 'src:1', document: 'spec-1.md', path: 'recompose-run/sources/evidence', bytes: 2048 }, { reference: 'src:2', document: null, path: 'recompose-run/sources/evidence.2', bytes: 10 }].map((one) => specificationLine(one)), manual = 'plan-run/knowledge/manual';
  const heading = '## The specification and the manual', read = 'In a specification, grep "# " with output_mode content lists the headings with their line numbers, and read_file reads from any line on.';
  const folder = `- Manual of this build: the folder ${manual}. The text of a section is <section>.txt, and its subsections are in the folder <section>. ls lists them; grep finds words in all of it. The line above a passage has its reference, tree:...`;
  assert.deepEqual(documentLines(lines, manual), [heading, '- Specification: recompose-run/sources/evidence (spec-1.md, 2.0 KB), reference src:1', '- Specification: recompose-run/sources/evidence.2 (10 B), reference src:2', read, folder, 'Where the two do not agree, the specification takes precedence over the manual.']);
  // Without a specification there is nothing to weigh, and without a manual neither.
  assert.deepEqual(documentLines([], manual), [heading, '- Specification: none is bound to this compile.', folder]);
  assert.deepEqual(documentLines(lines, null), [heading, ...lines, read]);
  assert.deepEqual(documentLines(['- Specification: not known'], manual, { bound: false }), [heading, '- Specification: not known', folder]);
  assert.deepEqual(documentLines(lines, manual, { text: false }), [heading, ...lines, folder, 'Where the two do not agree, the specification takes precedence over the manual.'], 'of one that is no text nothing is said of its lines');
  assert.deepEqual(documentLines([], null), []);
  assert.deepEqual(documentLines([], 'recompose-run/knowledge/manual.txt'), [heading, '- Specification: none is bound to this compile.', '- Manual of this build: the file recompose-run/knowledge/manual.txt. A section starts with its place, "# /manual/..."; grep finds words in it, and read_file reads from any line on. The line above a passage has its reference, tree:...'], 'where the folder could not be made');
});

test('the parts of a manual are told apart by what they hold, counted from their text', () => {
  const section = (path: string, ...entries: Array<{ statement: string; under?: string }>): [unknown, unknown] => [path, { path, children: [], entries }];
  const knowledge = { ...KNOWLEDGE, nodes: new Map<unknown, unknown>([...KNOWLEDGE.nodes, section('/manual'), section('/manual/guide', { statement: '入门。' }), section('/manual/guide/start', { statement: 'Box(config)#widget on\nBox(config)# widget name "a"\nBox#unknown words' }, { statement: '选择监控>详情。' }),
    section('/manual/guide/empty'), section('/manual/%E5%91%BD%E4%BB%A4', { statement: '开启。', under: 'widget on' }, { statement: '说明。', under: 'widget on' }, { statement: '命名。', under: 'widget name <name>' })]) } as unknown as BriefKnowledge;
  const parts = manualParts(knowledge);
  assert.deepEqual(parts, ['guide has 2 sections, with no headings of commands and 2 example command lines', '命令 has 1 section, with 2 headings of commands and no example command lines']);
  assert.ok(documentLines([], 'run/knowledge/manual', { parts })[2]!.endsWith(` Its parts: ${parts.join('; ')}.`));
  assert.ok(!documentLines([], 'run/knowledge/manual', { parts: parts.slice(1) })[2]!.includes('Its parts'), 'of one part there is nothing to tell apart');
  assert.deepEqual(manualParts(KNOWLEDGE), []);
});

test('they are found from the plan run, by the reference it has of its recomposition run, wherever the states of the compile put that run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-specification-')), sha = (text: string): string => createHash('sha256').update(text).digest('hex');
  const put = async (file: string, value: unknown): Promise<void> => { await mkdir(dirname(join(root, file)), { recursive: true }); await writeFile(join(root, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const recomposition = async (dir: string, reference: string, text: string): Promise<void> => {
    await put(`${dir}/references.json`, { run_reference: reference });
    await put(`${dir}/run.json`, { sources: [{ reference: `src:${sha(text)}`, external: 'doc:team/one.md' }] });
    await put(`${dir}/sources.json`, [{ slot: 'evidence', reference: `src:${sha(text)}`, file: 'sources/evidence', media_type: 'text/markdown' }, { slot: 'cases', reference: `src:${sha('cases')}`, file: null }]);
    await put(`${dir}/sources/evidence`, text);
  };
  const found = async (): Promise<unknown> => (await specificationsOf(root, join(root, 'renew-1', 'plan-run'))).map(({ path, document, bytes, text }) => ({ path, document, bytes, text }));
  try {
    await recomposition('recompose-run', 'rec:old', 'the one before');
    await recomposition('compile-scopes/b/recompose-2', 'rec:new', 'the one bound');
    await put('renew-1/plan-run/sources.json', [{ slot: 'recomposition_run', reference: 'rec:new', file: null }]);
    assert.deepEqual(await found(), [], 'no state names the folder');
    await put('pipeline.json', { recompose_dir: 'recompose-run' });
    await put('compile-scopes/b/pipeline.json', { recompose_dir: '../elsewhere', recompose_history: [{ dir: 'compile-scopes/b/recompose-2' }] });
    assert.deepEqual(await found(), [{ path: 'compile-scopes/b/recompose-2/sources/evidence', document: 'one.md', bytes: 13, text: 'the one bound' }]);
    await put('renew-1/plan-run/sources.json', [{ slot: 'recomposition_run', reference: 'rec:old', file: null }]);
    assert.deepEqual(await found(), [{ path: 'recompose-run/sources/evidence', document: 'one.md', bytes: 14, text: 'the one before' }]);
    await put('renew-1/plan-run/sources.json', []);
    assert.deepEqual(await found(), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a plan can quote a specification that its own run is bound to and has the text of', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-specification-')), sha = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const put = async (file: string, value: unknown): Promise<void> => { await mkdir(dirname(join(root, file)), { recursive: true }); await writeFile(join(root, file), typeof value === 'string' || value instanceof Uint8Array ? value : JSON.stringify(value)); };
  const files = { read: ['# 概述\n上限为 16 个。\n', 'text/markdown; charset=utf-8'], unbound: ['# 别的\n', 'text/markdown'], withheld: ['# 不给读\n', 'text/plain'], page: ['<h1>概述</h1>', 'text/html'], other: [Uint8Array.of(0xc9, 0xcf, 0xcf, 0xde), 'text/plain'] } as const;
  const rows = Object.entries(files).map(([name, [bytes, media_type]]) => ({ slot: 'evidence', reference: `src:${sha(bytes)}`, file: `sources/${name}`, media_type }));
  try {
    for (const [name, [bytes]] of Object.entries(files)) await put(`recompose-run/sources/${name}`, bytes);
    await put('recompose-run/references.json', { run_reference: 'rec:one' }); await put('recompose-run/run.json', { sources: [] }); await put('recompose-run/sources.json', rows); await put('pipeline.json', { recompose_dir: 'recompose-run' });
    await put('plan-run/sources.json', [{ slot: 'recomposition_run', reference: 'rec:one', file: null }, ...rows.filter((row) => !row.file.endsWith('unbound')).map((row) => (row.file.endsWith('withheld') ? { ...row, file: null } : row))]);
    assert.deepEqual((await specificationsOf(root, join(root, 'plan-run'))).map(({ path, quotable }) => [path.split('/').at(-1), quotable]), [['read', true], ['unbound', undefined], ['withheld', undefined], ['page', undefined], ['other', undefined]]);
    // The recomposition run of a run of all cases is not downloaded. A plan run on it is bound to the same files and has them itself, for its writers and for the analyses of its failures.
    await put('round-2/plan-run/sources.json', [{ slot: 'recomposition_run', reference: 'rec:all', file: null }, rows[0], { slot: 'subject', reference: `src:${sha('{}')}`, file: 'sources/subject.json', media_type: 'application/json' }]);
    await put('round-2/plan-run/sources/read', files.read[0]); await put('round-2/plan-run/sources/subject.json', '{}');
    assert.deepEqual(await specificationsOf(root, join(root, 'round-2/plan-run')), [{ reference: rows[0]!.reference, document: null, path: 'round-2/plan-run/sources/read', bytes: Buffer.byteLength(files.read[0]), text: files.read[0], quotable: true }]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
