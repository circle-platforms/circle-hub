// Which specifications a compile is bound to is a list of files that the user or the model names. Until 3.52.0 a file was taken only with the number of a requirement that stood in it and in the mind map, and a mind map
// without one was compiled by the manual alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpecBindings } from './open-compile.ts';

test('the --spec file is a list of one to three files of the manual store or the document library', () => {
  const one = { file: 'manual:file:spec/synthetic.md' };
  assert.deepEqual(parseSpecBindings(JSON.stringify([one, { file: ' openkm:file:team/other.md ' }])), [one, { file: 'openkm:file:team/other.md' }]);
  for (const bad of ['{', '{}', '[]', '[null]', JSON.stringify([1, 2, 3, 4].map(() => one)), JSON.stringify([{ file: 'agile:mindmap:1' }]), JSON.stringify([{ file: 7 }]), JSON.stringify([{ requirement: '12345' }])]) assert.throws(() => parseSpecBindings(bad), /--spec/, bad);
});

test('a file as an earlier version asked for it is taken, and what it has beside the name is not read', () => {
  const old = (more: Record<string, unknown>): unknown => ({ file: 'manual:file:spec/synthetic.md', requirement: '12345', spec_quote: '| 需求号 | 12345 |', subject_quote: '合成需求 12345', ...more });
  assert.deepEqual(parseSpecBindings(JSON.stringify([old({}), old({ requirement: 'none', subject_quote: '' })])), [{ file: 'manual:file:spec/synthetic.md' }, { file: 'manual:file:spec/synthetic.md' }]);
});
