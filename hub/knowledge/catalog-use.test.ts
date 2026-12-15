// What the checks of a workflow read of a catalog member (decision 254, W03 R[9]): its syntax, the access level of each signature and
// the native type of each parameter. A member that differs in a description, in a per-root id or in the source file its declarations
// name is the same member; one whose access level, native type or range differs is another. The syntax canon of the impact view leaves
// the access level and the native types out, which is right for a version difference and not for what a compile depends on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogCanon, catalogUse } from './produce.ts';

const FILE = 'src:' + 'a'.repeat(64), EDITED = 'src:' + 'b'.repeat(64);
interface Change { summary?: string; description?: string; file?: string; id?: string; access?: string; native?: string; maximum?: number }
const member = (change: Change = {}): Record<string, unknown> => ({
  words: ['widget', 'health', 'retries'],
  summary: change.summary ?? 'retries (synthetic)',
  signatures: [{
    id: change.id ?? 'widget health retries#1',
    access: { name: change.access ?? 'DEMO_LEVEL_CONFIG', declaration: change.file ?? FILE, grammar: 'demo-tree@1' },
    params: [
      { name: 'pool', type: 'string', native_type: { name: 'STRING', declaration: change.file ?? FILE, grammar: 'demo-tree@1' }, minLength: 1, maxLength: 32, description: 'Pool name' },
      { name: 'count', type: 'int', native_type: { name: change.native ?? 'U32', declaration: change.file ?? FILE, grammar: 'demo-tree@1' }, minimum: 1, maximum: change.maximum ?? 10, description: change.description ?? 'Retries before a member is down' },
    ],
  }],
});

test('a member whose descriptions, signature id or source file changed is the same member for a workflow', () => {
  const base = catalogUse(member());
  assert.ok(base !== null, 'the synthetic member is catalog data');
  for (const change of [{ summary: 'retries, described again' }, { description: 'Another description' }, { file: EDITED }, { id: 'widget health retries#2' }]) {
    assert.equal(catalogUse(member(change)), base, JSON.stringify(change));
  }
});

test('a member whose access level, native type or range changed is another member, also where the syntax canon is the same', () => {
  const base = catalogUse(member());
  for (const change of [{ access: 'DEMO_LEVEL_ENABLE' }, { native: 'U64' }, { maximum: 20 }]) assert.notEqual(catalogUse(member(change)), base, JSON.stringify(change));
  assert.equal(catalogCanon(member({ access: 'DEMO_LEVEL_ENABLE' })), catalogCanon(member()), 'the impact view compares syntax: the access level is no part of it');
  assert.equal(catalogCanon(member({ native: 'U64' })), catalogCanon(member()), 'nor is the native type');
  assert.equal(catalogUse({ words: 'not the words of a member' }), null);
});
