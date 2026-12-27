import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BriefKnowledge } from './authoring-brief.ts';
import { treeTexts, underTree } from './carry-knowledge.ts';
import { elsewhereLines } from './manual-elsewhere.ts';

const ROOT = 'a'.repeat(64);
type Entry = Record<string, unknown> & { statement: string; reference: string };
let count = 0;
const entry = (path: string, statement: string, more: Record<string, unknown> = {}): Entry => ({ kind: 'behaviour', statement, reference: `tree:${ROOT}${path}@${String(++count).padStart(64, '0')}`, ...more });
const treeOf = (nodes: Record<string, Entry[]>): BriefKnowledge => ({ root: ROOT, lines: new Map(), nodes: new Map(Object.entries(nodes).map(([path, entries]) => [path, { path, children: [], entries }])) }) as unknown as BriefKnowledge;
const also = (text: string, ...commands: string[]) => ({ data: { also_describes: [{ text, commands }] } }), METHOD = ['/commands/pool/method'];

test('a passage is told with the command it stands beneath, and not for one whose own heading or node has it', () => {
  const tree = treeOf({ '/manual/box/A': [entry('/manual/box/A', 'This command enables the function, which is off by default.', { under: 'pool on', commands: ['pool on'], ...also('off by default', 'pool method', 'pool on') })], '/commands/pool/off': [entry('/commands/pool/off', 'It is off by default.', also('off by default', 'pool method'))] });
  assert.deepEqual(elsewhereLines(tree, METHOD).map((line) => line.replace(/tree:\S+/, 'tree')), ['- pool method, beneath pool on: tree\n  This command enables the function, which is off by default.', '- pool method, beneath pool off: tree\n  It is off by default.']);
  assert.deepEqual(elsewhereLines(tree, ['/commands/pool/on', '/commands/pool/off']), []);
});

test('the declared words of a long entry are always shown, and what the reader has of an entry is judged by them', () => {
  const said = `${'x'.repeat(520)} A widget is off by default. ${'y'.repeat(520)}`, tree = treeOf({ '/manual/box/A': [entry('/manual/box/A', said, also('A widget is off by default.', 'pool method'))] });
  const [line] = elsewhereLines(tree, METHOD);
  assert.ok(line!.includes('A widget is off by default.') && /\n  \.\.\.x+ A/.test(line!) && /y+\.\.\.$/.test(line!) && line!.length < 620, line);
  // Words that the reader has already, by their place alone, do not say which command they were declared for, nor beneath which they stand.
  assert.match(elsewhereLines(tree, METHOD, (_, text) => said.includes(text)).join('|'), /^- pool method: tree:\S+, given above$/); assert.deepEqual(elsewhereLines(tree, METHOD, (_, text) => said.slice(0, 420).includes(text)), [line]);
});

test('one text of two books is told once, and passages beyond the room are named by their commands and places', () => {
  const twice = treeOf(Object.fromEntries(['one', 'two'].map((book) => [`/manual/${book}/A`, [entry(`/manual/${book}/A`, 'Off by default.', { under: 'pool on', ...also('Off by default.', 'pool method') })]])));
  assert.equal(elsewhereLines(twice, METHOD).length, 1);
  assert.match(elsewhereLines(twice, METHOD, (reference) => reference.includes('/two/')).join('|'), /^- pool method, beneath pool on: tree:\S+two\/A\S+, given above$/);
  const lines = elsewhereLines(treeOf(Object.fromEntries(Array.from({ length: 14 }, (_, n) => [`/manual/box/${n}`, [entry(`/manual/box/${n}`, `Off by default, ${n}.`, also('Off by default', 'pool method'))]]))), METHOD);
  assert.equal(lines.length, 13); assert.match(lines[12]!, /^- 2 more passages, by their places: pool method: tree:\S+; pool method: tree:\S+$/);
});

test('a passage that a new product pack declares changes no text that a record or a plan cites', () => {
  const nodes = (root: string, digest: string, data: Record<string, unknown>): string => `${JSON.stringify({ schema: 'run-knowledge@1', root })}\n${JSON.stringify({ path: '/manual/box/A', children: [], entries: [{ kind: 'behaviour', statement: 'Off by default.', reference: `tree:${root}/manual/box/A@${digest}`, data }] })}\n`;
  const [b, c, d, e] = ['b', 'c', 'd', 'e'].map((sign) => sign.repeat(64)) as [string, string, string, string];
  const before = treeTexts(nodes(b, c, { form: 'text' }))!, now = treeTexts(nodes(d, e, { form: 'text', also_describes: [{ text: 'Off', commands: ['pool method'] }] }))!;
  assert.deepEqual(underTree({ reference: `tree:${b}/manual/box/A@${c}` }, [before], now), { value: { reference: `tree:${d}/manual/box/A@${e}` }, changed: [] });
});

test('the rows of a table stand together below its head, in the order of the manual', () => {
  const row = (line: number, statement: string) => entry('/manual/box/A', statement, { under: 'pool cipher', commands: ['pool cipher'], fragments: [`src:${'c'.repeat(64)}/text@1/l/${line}`], ...also(statement, 'pool method') });
  const lines = elsewhereLines(treeOf({ '/manual/box/A': [row(7, '| A-1 | Y |'), row(5, '| suite | v3 |'), row(8, '| A-2 | Y |')] }), METHOD);
  assert.deepEqual(lines.map((line) => line.replace(/tree:\S+/, 'tree')), ['- pool method, beneath pool cipher: tree and 2 more entries of this place, a line each\n  | suite | v3 |\n  | A-1 | Y |\n  | A-2 | Y |']);
});

test('the head of a table stands above each row of it, also where the rows speak of different commands and where another table has the same head', () => {
  const HEAD = '| suite | v3 |', row = (path: string, line: number, statement: string, ...commands: string[]) => entry(path, statement, { fragments: [`src:${'c'.repeat(64)}/text@1/l/${line}`], ...also(statement, ...commands) });
  const lines = elsewhereLines(treeOf({
    '/manual/box/A': [row('/manual/box/A', 5, HEAD, 'pool method', 'pool size'), row('/manual/box/A', 7, '| A-1 | Y |', 'pool method'), row('/manual/box/A', 8, '| A-2 | Y |', 'pool size')],
    '/manual/box/B': [row('/manual/box/B', 25, HEAD, 'pool method'), row('/manual/box/B', 27, '| B-1 | N |', 'pool method')],
  }), [...METHOD, '/commands/pool/size']).map((line) => line.split('\n').slice(1));
  assert.deepEqual(lines.map((shown) => [HEAD, '| A-1 | Y |', '| A-2 | Y |', '| B-1 | N |'].filter((text) => shown.some((line) => line.endsWith(text)))), [[HEAD, '| A-1 | Y |', '| A-2 | Y |'], [HEAD, '| B-1 | N |']]);
  assert.ok(lines[0]!.every((line, n) => line.includes('pool method') === (n < 2) && line.includes('pool size') === (n !== 1)), lines[0]!.join('\n'));
});
