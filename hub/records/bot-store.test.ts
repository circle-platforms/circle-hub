import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords, type TestRecordsKit } from '../testing/records.ts';
import { Database, createPool } from './db.ts';
import { interactionIdOf } from './bot-store.ts';
import { AccessError, ConflictError } from './errors.ts';

let pg: TemporaryPostgres;
let kit: TestRecordsKit;
let clockMs = Date.parse('2026-11-28T06:00:00.000Z');
const advance = (ms: number) => {
  clockMs += ms;
};

before(async () => {
  pg = await startPostgres();
  kit = await openTestRecords({ postgres: pg, now: () => new Date(clockMs) });
});

after(async () => {
  await kit?.close();
  await pg?.stop();
});

const blob = (text: string, kid = 'key-1') => ({
  schema: 'encrypted-blob@1' as const,
  alg: 'A256GCM' as const,
  kid,
  iv: 'dGVzdC1pdi0xMjM0NTY',
  tag: 'dGVzdC10YWctMTIzNDU2',
  aad: 'session-v1',
  ciphertext: Buffer.from(text, 'utf8').toString('base64url'),
});

test('PgBotStore manages enabled_scope, concurrency_limit, and per-member enablements', async () => {
  const admin = await kit.principals.bootstrapAdmin('bot-admin');
  const alice = await kit.principals.createUser(admin.user, 'alice-bot');
  const bob = await kit.principals.createUser(admin.user, 'bob-bot');
  const store = kit.bot!;

  const initial = await store.getSettings();
  assert.equal(initial.enabled_scope, 'all');
  assert.equal(initial.concurrency_limit, 4);
  assert.equal(await store.isMemberEnabled(alice.id), true);

  await assert.rejects(() => store.setScope(alice, 'selected'), AccessError);
  await store.setScope(admin.user, 'selected');
  assert.equal(await store.isMemberEnabled(alice.id), false);
  assert.equal(await store.isMemberEnabled(bob.id), false);

  await store.setMemberEnabled(admin.user, alice.id, true);
  assert.equal(await store.isMemberEnabled(alice.id), true);
  assert.equal(await store.isMemberEnabled(bob.id), false);

  await store.setConcurrencyLimit(admin.user, 8);
  assert.equal((await store.getSettings()).concurrency_limit, 8);
  assert.deepEqual(await store.enabledUsers(), [admin.user.id].filter(Boolean).length ? [alice.id] : []);

  await store.setScope(admin.user, 'all');
  await store.setMemberEnabled(admin.user, bob.id, false);
  assert.equal(await store.isMemberEnabled(alice.id), true);
  assert.equal(await store.isMemberEnabled(bob.id), false);

  const resetDb = new Database(createPool(kit.database, 1));
  try {
    await resetDb.query('DELETE FROM bot_settings');
    const cleared = await store.getSettings();
    assert.equal(cleared.enabled_scope, 'all');
    assert.equal(cleared.concurrency_limit, 4);
    assert.equal(await store.isMemberEnabled(alice.id), true);
    assert.equal((await store.setConcurrencyLimit(admin.user, 6)).concurrency_limit, 6);
    assert.equal((await store.setScope(admin.user, 'selected')).enabled_scope, 'selected');
  } finally {
    await resetDb.end();
  }
});

test('PgBotStore syncs encrypted sessions monotonically, shares sanitized snapshots, and stores member secrets & decisions', async () => {
  const admin = await kit.principals.bootstrapAdmin('bot-admin-2').catch(() => null);
  const actor = admin ? admin.user : (await kit.principals.list()).find((u) => u.role === 'admin')!;
  const alice = await kit.principals.createUser(actor, 'alice-sync');
  const bob = await kit.principals.createUser(actor, 'bob-sync');
  const store = kit.bot!;

  const s1 = {
    schema: 'bot-session-sync@1' as const,
    sessionId: 'sess-local-1',
    seq: 1,
    origin: 'local' as const,
    originDeviceLabel: 'Laptop-Win10',
    blindMindmapTags: ['tag_alpha'],
    startedAt: '2026-11-28T05:00:00.000Z',
    updatedAt: '2026-11-28T05:10:00.000Z',
    ciphertextEnvelope: blob('cipher-v1'),
  };
  const put1 = await store.putSession(alice.id, s1);
  assert.equal(put1.created, true);
  assert.equal(put1.seq, 1);

  await assert.rejects(() => store.putSession(alice.id, { ...s1, ciphertextEnvelope: blob('different-cipher') }), ConflictError);
  await assert.rejects(() => store.putSession(alice.id, { ...s1, seq: 0 }), ConflictError);

  const put2 = await store.putSession(alice.id, {
    ...s1,
    seq: 2,
    origin: 'bot',
    updatedAt: '2026-11-28T05:20:00.000Z',
    ciphertextEnvelope: blob('cipher-v2'),
  });
  assert.equal(put2.created, false);
  assert.equal(put2.seq, 2);

  assert.equal((await store.listSessions(bob.id)).length, 0);
  assert.equal((await store.listSessions(alice.id, { mindmap_tag: 'tag_alpha', origin: 'bot' })).length, 1);
  assert.equal((await store.listSessions(alice.id, { query: 'Win10' })).length, 1);
  assert.equal((await store.listSessions(alice.id, { from: '2026-11-28T06:00:00.000Z' })).length, 0);

  const share = await store.createShare(alice.id, {
    schema: 'bot-session-share@1',
    shareId: 'share-1',
    sourceSessionId: 'sess-local-1',
    owner: alice.id,
    audience: 'user',
    recipient: bob.id,
    title: '已脱敏排查结论',
    messages: [{ role: 'assistant', text: '仅共享可核对的脱敏摘录' }],
    createdAt: '2026-11-28T05:30:00.000Z',
  });
  assert.equal((await store.getShare(bob.id, share.shareId))?.title, '已脱敏排查结论');
  assert.equal((await store.getShare(actor.id, share.shareId)), null);
  assert.equal(await store.revokeShare(bob.id, share.shareId), false);
  assert.equal(await store.revokeShare(alice.id, share.shareId), true);
  assert.equal((await store.getShare(bob.id, share.shareId)), null);

  await store.putSecret(alice.id, {
    schema: 'bot-member-secret@1',
    name: 'LOCAL_JIRA_TOKEN',
    updatedAt: '2026-11-28T05:35:00.000Z',
    envelope: blob('encrypted-secret-bytes'),
  });
  assert.equal((await store.listSecrets(alice.id)).length, 1);
  assert.equal((await store.listSecrets(bob.id)).length, 0);
  assert.equal(await store.deleteSecret(alice.id, 'LOCAL_JIRA_TOKEN'), true);

  advance(1000);
  const convId = randomUUID();
  const st = await store.upsertConversationState(alice.id, {
    conversation_id: convId,
    mode: 'manual',
    status: 'awaiting_decision',
    pending_interaction: { id: 'int-1', kind: 'approval' },
  });
  assert.equal(st.mode, 'manual');
  const d1 = await store.recordDecision(alice.id, {
    conversation_id: convId,
    interaction_id: 'int-1',
    decision: 'allow_once',
  });
  assert.equal(d1.status, 'recorded');
  const dDup = await store.recordDecision(alice.id, {
    conversation_id: convId,
    interaction_id: 'int-1',
    decision: 'allow_once',
  });
  assert.equal(dDup.status, 'duplicate');
  const dConflict = await store.recordDecision(alice.id, {
    conversation_id: convId,
    interaction_id: 'int-1',
    decision: 'deny',
  });
  assert.equal(dConflict.status, 'conflict');
  // An answer on record does not take the question away: the host has not taken the answer yet.
  const waiting = await store.getConversationState(alice.id, convId);
  assert.deepEqual(waiting?.pending_interaction, { id: 'int-1', kind: 'approval' });
  assert.equal(waiting?.pending_answer?.decision, 'allow_once');
  assert.equal(await store.answerTaken(alice.id, { conversation_id: convId, interaction_id: 'int-1' }), true);
  assert.equal((await store.getConversationState(alice.id, convId))?.pending_interaction, null);
});

test('interactionIdOf reads the id of the question from the host\'s document under the names the host uses, and from nothing else', () => {
  assert.equal(interactionIdOf({ interactionId: 'a-1', id: 'other' }), 'a-1', 'interactionId first');
  assert.equal(interactionIdOf({ interaction_id: 'b-2', id: 'other' }), 'b-2');
  assert.equal(interactionIdOf({ id: 'c-3', kind: 'approval' }), 'c-3');
  for (const document of [null, undefined, 'text', 7, ['a'], {}, { kind: 'approval' }, { id: 5 }, { id: '' }, { interactionId: 'x'.repeat(129) }, { interactionId: { nested: 'a' } }]) {
    assert.equal(interactionIdOf(document), null, JSON.stringify(document));
  }
  assert.equal(interactionIdOf({ id: 'x'.repeat(128) }), 'x'.repeat(128));
});
