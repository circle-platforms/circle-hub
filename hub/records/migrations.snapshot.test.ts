// Freeze the applied baseline; future migrations append and preserve every existing SQL digest.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MIGRATIONS, migrationChecksum } from './migrations.ts';

const APPLIED = [
  { version: 1, name: 'baseline', sha256: '95e22210e2340c8898e0eda032870c00b449edbd082ac0c7ad141c7d54931e27' },
  { version: 2, name: 'external_member_identities', sha256: '5b7691464e3116b4876e874e06d5b2c3c6eb7ff94c2dca04dfc327b8748fe049' },
  { version: 3, name: 'token_scope', sha256: 'bdbcede0468911370e604fd95d44beeef2e29bc10462cbf09718ba587e892c89' },
  { version: 4, name: 'plugin_login_tokens', sha256: '663e141b0140c9434127c79f01cee215a12ece76375fa38c7c68c0293ab2d4fe' },
  { version: 5, name: 'knowledge_space_search_record', sha256: 'acf4f4c4181cefd35d2c42e4cec25a66a385ed6c08ded367be8a18f0e4616e6e' },
  { version: 6, name: 'bot_management_and_private_runs', sha256: '7573566c2bf597910ebc3c4277b3019d3f4929e76a925512febe97b58b71e322' },
  { version: 7, name: 'drop_invitations', sha256: '3b1abbb659bf8431031c21a16852c5d4e0ab4bd574766eb2fda3ca2341e5db9c' },
  { version: 8, name: 'member_full_name', sha256: 'aee8c708d846cb338f60e5b5c860cdacad762f556fa7c58b5b1f5e43396b461e' },
];

test('the applied migration source file keeps its reviewed bytes', () => {
  // An append requires reviewing this file digest; the per-migration SQL snapshots below stay fixed.
  const bytes = readFileSync(new URL('./migrations.ts', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '740048527b909fa87d37203aba1a3dc9ae9c7544727db132e5b184cdfbbcb392');
});

test('every applied SQL migration retains its identity and exact bytes', () => {
  for (const frozen of APPLIED) {
    const migration = MIGRATIONS.find(m => m.version === frozen.version);
    assert.ok(migration, 'an applied migration cannot disappear');
    assert.equal(migration.name, frozen.name);
    assert.equal(migrationChecksum(migration), frozen.sha256);
    assert.notEqual(migrationChecksum({ ...migration, sql: migration.sql + '\n-- changed' }), frozen.sha256);
  }
});
