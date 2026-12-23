import assert from 'node:assert/strict';
import { test } from 'node:test';
import { treeTexts, underTree } from './carry-knowledge.ts';

const root = (letter: string) => letter.repeat(64), digest = (n: number) => String(n).padStart(64, '0');
const node = (at: string, path: string, entries: Array<[number, string, Record<string, unknown>?]>) => JSON.stringify({ path: `/${path}`, reference: `tree:${root(at)}/${path}`, entries: entries.map(([n, statement, data]) => ({ entry: digest(n), kind: 'definition', statement, reference: `tree:${root(at)}/${path}@${digest(n)}`, ...(data ? { data } : {}) })) });
const tree = (at: string, ...nodes: string[]) => treeTexts([JSON.stringify({ schema: 'run-knowledge@1', run: 'run_synthetic', root: root(at) }), ...nodes, ''].join('\n'))!;
const reference = (at: string, path: string, n: number) => `tree:${root(at)}/${path}@${digest(n)}`;

test('a reference goes under the new tree while its text stands at the same place; one whose text changed, or that no tree read before holds, is named and stays', () => {
  const before = tree('a', node('a', 'commands/pool', [[1, 'pool <name>', { missing: '合成：待核对', parameters: ['name'] }], [2, 'show pool']]), node('a', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5', [[3, 'A pool has 8 members at most.']]));
  const now = tree('b', node('b', 'commands/pool', [[11, 'pool <name>', { missing: '合成：待检查', parameters: ['name'] }], [2, 'show pool']]), node('b', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5', [[13, 'A pool has 16 members at most.']]));
  // The digest of the first moved with a note of the Hub that is no part of the text. The second did not move at all.
  const record = { item: 'n/1', note: `见 ${reference('a', 'commands/pool', 1)}，和下一条`, sources: [reference('a', 'commands/pool', 2)], lines: 3 };
  assert.deepEqual(underTree(record, [before], now), { value: { item: 'n/1', note: `见 ${reference('b', 'commands/pool', 11)}，和下一条`, sources: [reference('b', 'commands/pool', 2)], lines: 3 }, changed: [] });
  assert.deepEqual(underTree(underTree(record, [before], now).value, [before], now), underTree(record, [before], now), 'written once more it is the same');
  const page = reference('a', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5', 3), unknown = reference('c', 'commands/pool', 9);
  assert.deepEqual(underTree([page, unknown, page], [before], now), { value: [page, unknown, page], changed: ['manual/合成 页', 'commands/pool'] });
  // A parameter that is declared otherwise is another text, though the line reads the same.
  const declared = tree('d', node('d', 'commands/pool', [[21, 'pool <name>', { parameters: ['name', 'size'] }]]));
  assert.deepEqual(underTree(reference('a', 'commands/pool', 1), [before], declared).changed, ['commands/pool']);
});
