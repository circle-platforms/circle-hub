import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandIdentity, compileGrammar, parseCommandState } from './grammar.ts';

const root = 'a'.repeat(64);
const param = (name: string, type: string, optional = false) => ({ name, type, native_type: { name: type.toUpperCase(), declaration: 'd' }, ...(optional ? { optional: true } : {}) });
const grammar = compileGrammar([
  { path: '/commands/show/widget/table', words: ['show', 'widget', 'table'], signatures: [{ reference: `src:${root}/xml@1/x/table`, params: [param('count', 'int', true), param('filter', 'string', true)] }] },
  { path: '/commands/widget/pool', words: ['widget', 'pool'], signatures: [{ reference: `src:${root}/xml@1/x/pool`, params: [param('weight', 'int', true), param('name', 'string')] }] },
] as unknown as Parameters<typeof compileGrammar>[0]);
const parsed = (line: string) => (commandIdentity(grammar, line) as { parameters: Array<{ name: string }> } | null)?.parameters.map((p) => p.name) ?? null;

test('a line that leaves an optional parameter out leaves out the optional ones after it, as the device reads it', () => {
  assert.deepEqual(parsed('show widget table'), []);
  assert.deepEqual(parsed('show widget table 100'), ['count']);
  assert.deepEqual(parsed('show widget table 100 "vs=v1"'), ['count', 'filter']);
  assert.equal(parsed('show widget table "vs=v1"'), null);
  const refused = parseCommandState(grammar, 'show widget table "vs=v1"');
  assert.equal(refused.status, 'not_command');
  assert.match(refused.lexer_refusal ?? '', /count.*filter.*要先写出 count/);
});

test('a required parameter may still follow an optional one that is left out', () => {
  assert.deepEqual(parsed('widget pool p1'), ['name']);
  assert.deepEqual(parsed('widget pool 5 p1'), ['weight', 'name']);
});
