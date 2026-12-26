import assert from 'node:assert/strict';
import { test } from 'node:test';
import { treeTexts, underTree } from './carry-knowledge.ts';

const root = (letter: string) => letter.repeat(64), digest = (n: number) => String(n).padStart(64, '0');
const node = (at: string, path: string, entries: Array<[number, string, Record<string, unknown>?]>) => JSON.stringify({ path: `/${path}`, reference: `tree:${root(at)}/${path}`, entries: entries.map(([n, statement, data]) => ({ entry: digest(n), kind: 'definition', statement, reference: `tree:${root(at)}/${path}@${digest(n)}`, ...(data ? { data } : {}) })) });
const tree = (at: string, ...nodes: string[]) => treeTexts([JSON.stringify({ schema: 'run-knowledge@1', run: 'run_synthetic', root: root(at) }), ...nodes, ''].join('\n'))!;
const reference = (at: string, path: string, n: number) => `tree:${root(at)}/${path}@${digest(n)}`;

test('a reference goes under the new tree while its text stands at the same place; one whose text changed, or that no tree read before holds, is named and stays', () => {
  const before = tree('a', node('a', 'commands/pool', [[1, 'pool <name>', { missing: '合成：待核对', drift: { missing: ['pool'], next_action: '合成：核对这条定义' }, parameters: ['name'] }], [2, 'show pool']]), node('a', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5', [[3, 'A pool has 8 members at most.']]));
  const now = tree('b', node('b', 'commands/pool', [[11, 'pool <name>', { missing: '合成：待检查', drift: { missing: ['pool'], next_action: '合成：检查这条定义' }, parameters: ['name'] }], [2, 'show pool']]), node('b', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5', [[13, 'A pool has 16 members at most.']]));
  // The digest of the first moved with a note of the Hub that is no part of the text. The second did not move at all.
  const record = { item: 'n/1', note: `见 ${reference('a', 'commands/pool', 1)}，和下一条`, sources: [reference('a', 'commands/pool', 2)], lines: 3 };
  assert.deepEqual(underTree(record, [before], now), { value: { item: 'n/1', note: `见 ${reference('b', 'commands/pool', 11)}，和下一条`, sources: [reference('b', 'commands/pool', 2)], lines: 3 }, changed: [] });
  assert.deepEqual(underTree(underTree(record, [before], now).value, [before], now), underTree(record, [before], now), 'written once more it is the same');
  // A reference to a whole node stands while everything the node says does.
  const whole = (letter: string, path: string) => `tree:${root(letter)}/${path}`;
  assert.deepEqual(underTree([whole('a', 'commands/pool'), whole('a', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5')], [before], now), { value: [whole('b', 'commands/pool'), whole('a', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5')], changed: ['manual/合成 页'] });
  const page = reference('a', 'manual/%E5%90%88%E6%88%90%20%E9%A1%B5', 3), unknown = reference('c', 'commands/pool', 9);
  assert.deepEqual(underTree([page, unknown, page], [before], now), { value: [page, unknown, page], changed: ['manual/合成 页', 'commands/pool'] });
  // A model copied these wrong: the tree that was read has no such digest there, or has the entry at another place. No text of the manuals changed behind them.
  const page2 = tree('b', node('b', 'commands/pool', [[2, 'show pool']]), node('b', 'manual/pages', [[3, 'A pool has 8 members at most.']]));
  assert.deepEqual(underTree([reference('a', 'commands/pool', 77), reference('a', 'manual/%20pages', 3), whole('a', 'commands/pol')], [before], page2), { value: [reference('b', 'commands/pool', 77), reference('b', 'manual/pages', 3), whole('b', 'commands/pol')], changed: [] });
  // The Hub names a command by the file of the command tree and its item there. Both change with any other command of that file: the text is the one it was.
  const placed = (letter: string, item: number, syntax: string) => ({ signatures: [{ syntax, reference: `src:${root(letter)}/commands/${item}`, access: { level: 'config', declaration: `src:${root(letter)}/commands/${item}/level` } }], parameters: ['name'] });
  const published = (letter: string, item: number, syntax: string) => tree(letter, node(letter, 'commands/pool', [[item, 'pool <name>', placed(letter, item, syntax)]]));
  const first = published('e', 31, 'pool <name>'), asked = reference('e', 'commands/pool', 31);
  assert.deepEqual(underTree(asked, [first], published('f', 32, 'pool <name>')), { value: reference('f', 'commands/pool', 32), changed: [] });
  assert.deepEqual(underTree(asked, [first], published('f', 32, 'pool <name> [size]')).changed, ['commands/pool'], 'what the command takes is part of the text');
  // A draft may cite a reference with its hashes cut short: it stands for the one entry that begins so, and for none where two do.
  const cut = (at: string, sign: string): string => `tree:${root(at).slice(0, 12)}/commands/pool@${sign.repeat(12)}`, entries = (at: string, signs: string[]) => treeTexts(JSON.stringify({ path: '/commands/pool', root: root(at), entries: signs.map((sign, n) => ({ entry: sign, kind: 'definition', statement: `pool ${n}`, reference: `tree:${root(at)}/commands/pool@${sign}` })) }))!;
  const old = entries('a', ['7'.repeat(64), '8'.repeat(64)]), next = entries('b', ['9'.repeat(64), '8'.repeat(64)]);
  assert.deepEqual(underTree([cut('a', '7'), cut('a', '8')], [old], next), { value: [`tree:${root('b')}/commands/pool@${'9'.repeat(64)}`, `tree:${root('b')}/commands/pool@${'8'.repeat(64)}`], changed: [] });
  assert.deepEqual(underTree(cut('a', '0'), [before], now), { value: `tree:${root('b')}/commands/pool@${'0'.repeat(12)}`, changed: [] }, 'two entries begin with twelve zeros: the check of the plan refuses it under the new tree as under the old one');
  // A checkpoint of a plan names its tree by the root alone. Another digest is left as it is.
  const checkpoints = (letter: string) => ({ criteria: [{ scope_root: root(letter), literal: 'pool a' }], receipt: root('9') });
  assert.deepEqual(underTree(checkpoints('a'), [before], now), { value: checkpoints('b'), changed: [] });
  // A parameter that is declared otherwise is another text, though the line reads the same.
  const declared = tree('d', node('d', 'commands/pool', [[21, 'pool <name>', { parameters: ['name', 'size'] }]]));
  assert.deepEqual(underTree(reference('a', 'commands/pool', 1), [before], declared).changed, ['commands/pool']);
});
