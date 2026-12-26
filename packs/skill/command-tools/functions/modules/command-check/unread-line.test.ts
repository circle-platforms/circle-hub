import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandIdentity, compileGrammar } from './grammar.ts';
import { argumentReadings, unreadReason } from './unread-line.ts';

const root = 'a'.repeat(64);
const param = (name: string, type: string | undefined, optional = false) => ({ name, ...(type ? { type, native_type: { name: type.toUpperCase(), declaration: 'd' } } : {}), ...(optional ? { optional: true } : {}) });
const signature = (id: string, params: unknown[], access?: string) => ({ reference: `src:${root}/xml@1/x/${id}`, params, ...(access ? { access: { declaration: 'd', value: access } } : {}) });
const grammar = compileGrammar([
  { path: '/commands/widget/set', words: ['widget', 'set'], signatures: [signature('byname', [param('name', 'string'), param('port', 'int')]), signature('again', [param('label', 'string'), param('number', 'int')]), signature('bytag', [param('tag', 'string'), param('text', 'string')])] },
  { path: '/commands/widget/set/all', words: ['widget', 'set', 'all'], signatures: [signature('all', [param('weight', 'int')])] },
  { path: '/commands/widget/raw', words: ['widget', 'raw'], signatures: [signature('raw', [param('blob', undefined)])] },
  { path: '/commands/widget/drop', words: ['widget', 'drop'], signatures: [signature('drop', [param('name', 'string')])] },
  { path: '/commands/show/widget', words: ['show', 'widget'], signatures: [signature('show', [param('count', 'int', true), param('filter', 'string', true)])] },
] as unknown as Parameters<typeof compileGrammar>[0]);

test('a line the tree leaves open is told why: where it fits, how it can be read, or which argument has no type', () => {
  assert.equal(unreadReason(grammar, 'widget drop p1'), null, 'a line that is one command needs no reason');
  assert.equal(unreadReason(grammar, 'widget dorp p1'), null, 'a line that matches none has no other reason');
  assert.equal(unreadReason(grammar, 'widget drop'), 'widget drop needs argument 1, name, and the line ends before it');
  assert.equal(unreadReason(grammar, 'widget set p1'), 'widget set needs argument 2, port, and the line ends before it');
  assert.equal(unreadReason(grammar, 'widget set all'), 'widget set all needs argument 1, weight, and the line ends before it', 'the longest command that the line begins with is the one that is meant');
  assert.equal(unreadReason(grammar, 'widget set all x'), null, 'a wrong value is no missing one');
  assert.equal(unreadReason(grammar, 'widget set p1 80'), '/commands/widget/set reads its arguments in 2 ways: name = p1, port = 80 | tag = p1, text = 80');
  assert.equal(unreadReason(grammar, 'widget set all 80'), 'it is a complete command at 2 places of the locked command tree (/commands/widget/set, /commands/widget/set/all)');
  assert.equal(unreadReason(grammar, 'widget raw p1'), 'the locked command tree declares no type to check an argument of it by at /commands/widget/raw');
  assert.equal(unreadReason(grammar, 'show widget "vs=v1"'), 'argument 1, count, may be left out, but this line has filter, which comes after it. Arguments are read by their position: write count first, or leave out the later ones too', 'what the grammar refuses the line for is passed on, in English');
});

test('the readings are those of the one command a line belongs to', () => {
  assert.deepEqual([argumentReadings(grammar, 'widget drop p1'), argumentReadings(grammar, 'widget set all 80'), argumentReadings(grammar, 'widget dorp p1')], [['name = p1'], [], []]);
  for (const line of ['widget set p1 80', 'widget set all 80', 'widget raw p1']) assert.equal(commandIdentity(grammar, line), null, line);
});
