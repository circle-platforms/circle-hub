import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockPositions, entryLines, nodeLines, placeUnderCommands, type EntryText } from './knowledge-text.ts';

const SOURCE = 'a'.repeat(64);
const entry = (line: string, data: Record<string, unknown>, statement = 'text'): EntryText & { data: unknown } => ({ reference: `tree:r/x@${line}`, statement, fragments: [`src:${SOURCE}/text@1/l/${line}`], data });

test('a text of the manual is told the command it stands under: the one its table row names, or the last heading above it in its section', () => {
  const section = ['Widgets', 'Basics'], signature = (line: string, words: string, path = section) => entry(line, { form: 'signature', signature: words, section_path: path });
  const opening = entry('5', { form: 'text', section_path: section }), size = entry('33', { form: 'text', section_path: section }), row = entry('37-38', { form: 'table_row', section_path: section, parameter: { commands: ['widget size'], name: 'n' } });
  const next = entry('43', { form: 'text', section_path: section }), elsewhere = entry('44', { form: 'text', section_path: ['Widgets', 'Other'] }), loose: EntryText = { reference: 'tree:r/y', statement: 'no place' };
  const command = signature('31', 'widget size');
  placeUnderCommands([{ path: '/commands/widget/size', entries: [command] }, { path: '/commands/widget/rate', entries: [signature('41', 'widget rate')] }, { path: '/manual/w/basics', entries: [opening, size, row, next, elsewhere, loose] }]);
  assert.deepEqual([opening, size, row, next, elsewhere, loose].map((e) => e.under), [undefined, 'widget size', 'widget size', 'widget rate', undefined, undefined]);
  assert.equal(command.under, undefined, 'a command entry is its own name');
  assert.deepEqual(entryLines(size), [`· Ref tree:r/x@33  src ${SOURCE.slice(0, 12)} line 33  under widget size`, 'text']);
  assert.equal(entryLines(loose)[0], '· Ref tree:r/y');
});

test('the program names the children of a node in English on one line and gives the entries as they are; the line of an earlier download is one line too', () => {
  const words: EntryText = { reference: 'tree:r/a@1', statement: '合成条目\n  级别：DEMO_LEVEL_CONFIG' };
  const lines = nodeLines('/a', ['b', '手册 一'], [words]);
  assert.deepEqual(lines, ['# /a', '  children (2): b, 手册 一', '· Ref tree:r/a@1', words.statement]);
  assert.deepEqual(nodeLines('/a', [], [words]).slice(0, 2), ['# /a', '· Ref tree:r/a@1']);
  const file = [...lines, '', '# /a/b', ''].join('\n'), earlier = file.replace('  children (2): b, 手册 一', '  子节点 2 个：b、手册 一');
  assert.notEqual(earlier, file);
  assert.deepEqual(blockPositions('a.txt', earlier), blockPositions('a.txt', file));
});
