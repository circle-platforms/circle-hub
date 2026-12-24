import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { BriefKnowledge } from './authoring-brief.ts';
import { commandPassages, headingLines, specificationLines, specificationsOf } from './specification.ts';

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

test('a command that begins no line has the paragraphs that name it, one that does has not, and a word of any text is no command', () => {
  assert.deepEqual(passages('**widget on**', '', '开启。', '', '# 说明', '', '先执行 widget name "a"，', '再执行 widget on。', '', '设备会 write 一条日志。', '', '改名用 widget name，见上。'), { 'widget on': ['1-3'], 'widget name': ['7-8', '12-12'] });
  assert.deepEqual(passages('| 命令 | 说明 |', '|---|---|', '| widget name | 命名 |', '| show widget stats | 统计 |'), { 'widget name': ['3-3'], 'show widget stats': ['4-4'] }, 'the cell of a table begins a line');
  assert.deepEqual(passages('write', '', '保存配置。'), { write: ['1-3'] });
});

test('the specifications are named with their files and the places of the commands asked for, and one that is no text with its file alone', () => {
  const text = ['**widget on**', '', '开启。', '', '# 说明', ...Array.from({ length: 6 }, (_, n) => ['', `第 ${n} 处用 widget name。`]).flat()].join('\n');
  const both = [{ reference: 'src:1', document: 'spec-1.md', path: 'recompose-run/sources/evidence', bytes: 2048, text }, { reference: 'src:2', document: null, path: 'recompose-run/sources/evidence.2', bytes: 10, text: null }];
  assert.deepEqual(specificationLines(both, ['/commands/widget/name', '/commands/widget/on', '/commands/widget/off'], KNOWLEDGE), ['## Specifications bound to this compile',
    '- recompose-run/sources/evidence (the file of spec-1.md, 2.0 KB), cited as src:1', '- recompose-run/sources/evidence.2 (10 B), cited as src:2', 'Where they describe the commands of this case:',
    '- widget on: recompose-run/sources/evidence lines 1-3', '- widget name: recompose-run/sources/evidence line 7, line 9, line 11, line 13 and 2 more']);
  assert.deepEqual(specificationLines(both, ['/commands/widget/off'], KNOWLEDGE).length, 3, 'a command the specifications do not name has no place');
  assert.deepEqual(specificationLines([], ['/commands/widget/on'], KNOWLEDGE), []);
});

test('the headings of a specification stand behind its file with the lines they start at: as many levels as there is room for in all of them together, with a word on it where one is left out, and none where a text has no headings', () => {
  const text = ['# 概述', '说明。', '## **行为** ##', '```sh', '# not a heading', '```', '### 细节', '#hashtag', '# 界面'].join('\n'), many = Array.from({ length: 60 }, (_, n) => `# 第 ${n} 章\n## 一个相当长的小节标题，它说的是第 ${n} 章里的内容`).join('\n');
  assert.deepEqual(headingLines([text, null], 100), ['Its headings, by line: 1 概述; 3 行为; 7 细节; 9 界面', null]);
  assert.match(headingLines([many], 1_000)[0]!, /^Its headings of level 1, by line: 1 第 0 章; 3 第 1 章; .*; 119 第 59 章$/);
  assert.deepEqual(headingLines(['1.1 概述\n说明。\n1.2 界面', '# 只有题目\n说明。', many.replaceAll('章', '章'.repeat(20))], 1_000), [null, null, null]);
  // Ten specifications have no more room than one: the task of every writer and every analysis has them.
  const ten = headingLines(Array.from({ length: 10 }, () => many), 2_000), given = ten.filter((line) => line !== null);
  assert.ok(given.length > 0 && given.length < 10 && ten[0] === given[0] && given.join('').length <= 2_000, `${given.length} of 10, ${given.join('').length} characters`);
  const file = { reference: 'src:1', document: null, path: 'recompose-run/sources/evidence', bytes: 10, text };
  assert.deepEqual(specificationLines([file, { ...file, text: '没有标题。' }], [], KNOWLEDGE), ['## Specifications bound to this compile', '- recompose-run/sources/evidence (10 B), cited as src:1', '  Its headings, by line: 1 概述; 3 行为; 7 细节; 9 界面', '- recompose-run/sources/evidence (10 B), cited as src:1']);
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
