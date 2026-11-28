// The Hub runs as a role that may only do what RUNTIME_GRANTS lists, and a decision is a record that is written once, so
// bot_interaction_decisions carries no UPDATE for it. These tests run the bot store as that role (the owner role has every
// privilege and hides a statement that needs one the grants lack): the first answer to a question wins without a row lock, and
// every statement the store runs is one the grants allow. Synthetic names only.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test, type TestContext } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords } from '../testing/records.ts';
import { PgBotStore } from './bot-store.ts';
import { Database, createPool } from './db.ts';
import { ConflictError } from './errors.ts';
import { RUNTIME_GRANTS, grantRuntime } from './migrations.ts';

let postgres: TemporaryPostgres;
let clockMs = Date.parse('2026-11-28T06:00:00.000Z');
const now = (): Date => new Date((clockMs += 1000));

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

const blob = (text: string) => ({
  schema: 'encrypted-blob@1' as const,
  alg: 'A256GCM' as const,
  kid: 'synthetic-key',
  iv: 'dGVzdC1pdi0xMjM0NTY',
  tag: 'dGVzdC10YWctMTIzNDU2',
  aad: 'synthetic-aad',
  ciphertext: Buffer.from(text, 'utf8').toString('base64url'),
});

/** The records kit (owner role), and the bot store over a fresh runtime role granted exactly RUNTIME_GRANTS. */
async function world(t: TestContext) {
  const kit = await openTestRecords({ postgres, now });
  t.after(() => kit.close());
  const owner = new Database(createPool(kit.database, 2));
  t.after(() => owner.end());
  const role = 'synthetic_bot_' + randomBytes(4).toString('hex');
  const password = randomBytes(20).toString('hex');
  await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
  await owner.query(`REVOKE TEMPORARY ON DATABASE "${kit.database.database}" FROM PUBLIC`);
  await grantRuntime(owner, role);
  const runtime = new Database(createPool({ ...kit.database, user: role, password }, 10));
  t.after(() => runtime.end());
  const admin = await kit.principals.bootstrapAdmin('synthetic-bot-admin');
  const alice = await kit.principals.createUser(admin.user, 'synthetic-alice');
  const bob = await kit.principals.createUser(admin.user, 'synthetic-bob');
  return { kit, owner, runtime, role, store: new PgBotStore(runtime, now), admin: admin.user, alice, bob };
}

const decisionsOf = async (owner: Database, member: string) =>
  (await owner.query('SELECT conversation_id, interaction_id, decision, answers FROM bot_interaction_decisions WHERE owner = $1 ORDER BY interaction_id', [member])).rows;

test('the grants keep a decision write-once: the runtime role can read and add decisions and cannot change or lock one', async (t) => {
  const w = await world(t);
  assert.equal(RUNTIME_GRANTS.bot_interaction_decisions, 'SELECT, INSERT, DELETE');
  for (const [privilege, expected] of [['SELECT', true], ['INSERT', true], ['UPDATE', false]] as const) {
    assert.equal((await w.owner.query<{ ok: boolean }>('SELECT has_table_privilege($1, $2, $3) AS ok', [w.role, 'public.bot_interaction_decisions', privilege])).rows[0]!.ok, expected, privilege);
  }
  assert.equal((await w.owner.query<{ ok: boolean }>("SELECT has_any_column_privilege($1, 'public.bot_interaction_decisions', 'UPDATE') AS ok", [w.role])).rows[0]!.ok, false, 'no column either');
  // Why the store cannot lock the row it reads: a lock needs the UPDATE privilege.
  await assert.rejects(w.runtime.query('SELECT 1 FROM bot_interaction_decisions FOR UPDATE'), /permission denied for table bot_interaction_decisions/);
  await assert.rejects(w.runtime.query("UPDATE bot_interaction_decisions SET decision = 'deny'"), /permission denied/);
});

test('the first answer wins as the runtime role: the same answer again is harmless, a different one is refused and changes nothing', async (t) => {
  const w = await world(t);
  const conversation = randomUUID();
  await w.store.upsertConversationState(w.alice.id, { conversation_id: conversation, mode: 'manual', status: 'awaiting_decision', pending_interaction: { id: 'ask-1', kind: 'approval' } });
  assert.notEqual((await w.store.getConversationState(w.alice.id, conversation))?.pending_interaction, null, 'the question is waiting');

  const first = await w.store.recordDecision(w.alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'allow_once' });
  assert.equal(first.status, 'recorded');
  assert.equal(first.row.decision, 'allow_once');
  // The answer is on record and the host has not taken it: the question still waits, with the member's answer beside it.
  const answered = await w.store.getConversationState(w.alice.id, conversation);
  assert.deepEqual(answered?.pending_interaction, { id: 'ask-1', kind: 'approval' }, 'the question is still waiting');
  assert.deepEqual([answered?.pending_answer?.interaction_id, answered?.pending_answer?.decision, answered?.pending_answer?.delivered], ['ask-1', 'allow_once', false]);

  const again = await w.store.recordDecision(w.alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'allow_once' });
  assert.equal(again.status, 'duplicate');
  assert.equal(again.row.decided_at, first.row.decided_at, 'the first answer stays as it was written');

  const other = await w.store.recordDecision(w.alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'deny' });
  assert.equal(other.status, 'conflict');
  assert.equal(other.row.decision, 'allow_once', 'the refused answer reports what is stored');
  assert.deepEqual((await decisionsOf(w.owner, w.alice.id)).map((row) => [row.interaction_id, row.decision]), [['ask-1', 'allow_once']]);
  assert.equal((await w.store.getConversationState(w.alice.id, conversation))?.pending_answer?.decision, 'allow_once', 'the answer shown is the first one');

  // The host takes the answer: the question goes with it.
  assert.equal(await w.store.answerTaken(w.alice.id, { conversation_id: conversation, interaction_id: 'ask-1' }), true);
  const taken = await w.store.getConversationState(w.alice.id, conversation);
  assert.deepEqual([taken?.pending_interaction, taken?.pending_answer], [null, null], 'the question is answered and taken');

  // An answer that carries words is the same answer only with the same words.
  const worded = { conversation_id: conversation, interaction_id: 'ask-2', decision: 'answer' as const };
  assert.equal((await w.store.recordDecision(w.alice.id, { ...worded, answers: { 范围: ['一', '二'], 原因: '合成' } })).status, 'recorded');
  assert.equal((await w.store.recordDecision(w.alice.id, { ...worded, answers: { 原因: '合成', 范围: ['一', '二'] } })).status, 'duplicate', 'key order is not a difference');
  assert.equal((await w.store.recordDecision(w.alice.id, { ...worded, answers: { 范围: ['一'], 原因: '合成' } })).status, 'conflict');
  assert.equal((await w.store.recordDecision(w.alice.id, worded)).status, 'conflict', 'no words is not the same words');

  // A decision belongs to the member who gave it: the same ids under another member are another record.
  assert.equal((await w.store.recordDecision(w.bob.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'deny' })).status, 'recorded');
  assert.equal((await decisionsOf(w.owner, w.alice.id)).find((row) => row.interaction_id === 'ask-1')?.decision, 'allow_once', 'his answer did not touch hers');
  assert.deepEqual((await decisionsOf(w.owner, w.bob.id)).map((row) => row.decision), ['deny']);
});

test('answers arriving together: exactly one is recorded, whichever it is, and every other one is told the truth about it', async (t) => {
  const w = await world(t);
  const conversation = randomUUID();
  const decisions = ['allow_once', 'deny', 'allow_session', 'deny', 'allow_once', 'allow_session', 'deny', 'allow_once', 'deny', 'allow_session', 'allow_once', 'deny'] as const;
  const answers = await Promise.all(decisions.map((decision) => w.store.recordDecision(w.alice.id, { conversation_id: conversation, interaction_id: 'ask-race', decision })));
  const stored = await decisionsOf(w.owner, w.alice.id);
  assert.equal(stored.length, 1, 'one row');
  const winner = stored[0]!.decision as string;
  assert.equal(answers.filter((answer) => answer.status === 'recorded').length, 1, 'one answer was the first');
  decisions.forEach((decision, at) => {
    const answer = answers[at]!;
    assert.equal(answer.row.decision, winner, 'every caller is told what is stored');
    assert.equal(answer.status, decision === winner ? (answer.status === 'recorded' ? 'recorded' : 'duplicate') : 'conflict');
  });
});

test('a member who is not there gets no decision recorded, and a malformed conversation is refused before anything is written', async (t) => {
  const w = await world(t);
  await assert.rejects(w.store.recordDecision('usr_' + '0'.repeat(26), { conversation_id: randomUUID(), interaction_id: 'ask-1', decision: 'allow_once' }), ConflictError);
  await assert.rejects(w.store.recordDecision(w.alice.id, { conversation_id: 'not-a-uuid', interaction_id: 'ask-1', decision: 'allow_once' }), TypeError);
  assert.deepEqual(await decisionsOf(w.owner, w.alice.id), []);
});

test('every statement of the bot store runs under the runtime role\'s grants', async (t) => {
  const w = await world(t);
  const { store, admin, alice, bob } = w;
  // Settings and who has the bot.
  assert.equal((await store.setScope(admin, 'selected')).enabled_scope, 'selected');
  assert.equal((await store.setConcurrencyLimit(admin, 6)).concurrency_limit, 6);
  assert.equal((await store.setMemberEnabled(admin, alice.id, true)).enabled, true);
  assert.equal((await store.setMemberEnabled(admin, alice.id, false)).enabled, false);
  assert.deepEqual((await store.listMemberEnablements()).map((row) => row.user_id), [alice.id]);
  assert.equal(await store.isMemberEnabled(alice.id), false);
  assert.deepEqual(await store.enabledUsers(), []);
  // Encrypted sessions: first write, a later one over it, reads, delete.
  const entry = { schema: 'bot-session-sync@1' as const, sessionId: 'synthetic-session', seq: 1, origin: 'local' as const, originDeviceLabel: 'synthetic-laptop', blindMindmapTags: ['tag-1'], startedAt: '2026-11-28T05:00:00.000Z', updatedAt: '2026-11-28T05:10:00.000Z', ciphertextEnvelope: blob('one') };
  assert.equal((await store.putSession(alice.id, entry)).created, true);
  assert.equal((await store.putSession(alice.id, { ...entry, seq: 2, ciphertextEnvelope: blob('two') })).created, false);
  assert.equal((await store.listSessions(alice.id)).length, 1);
  assert.equal((await store.getSession(alice.id, 'synthetic-session'))?.seq, 2);
  assert.equal((await store.listSessions(bob.id)).length, 0);
  assert.equal(await store.deleteSession(alice.id, 'synthetic-session'), true);
  // Shares.
  const share = { schema: 'bot-session-share@1' as const, shareId: 'synthetic-share', sourceSessionId: 'synthetic-session', owner: alice.id, audience: 'user' as const, recipient: bob.id, title: '合成分享', messages: [{ role: 'assistant' as const, text: '合成摘录' }], createdAt: '2026-11-28T05:30:00.000Z' };
  assert.equal((await store.createShare(alice.id, share)).shareId, 'synthetic-share');
  assert.equal((await store.createShare(alice.id, share)).shareId, 'synthetic-share', 'the same share again is the same share');
  assert.equal((await store.listSharesFor(bob.id)).length, 1);
  assert.equal((await store.getShare(bob.id, 'synthetic-share'))?.title, '合成分享');
  assert.equal(await store.revokeShare(alice.id, 'synthetic-share'), true);
  assert.equal(await store.getShare(bob.id, 'synthetic-share'), null);
  // Member secrets.
  await store.putSecret(alice.id, { schema: 'bot-member-secret@1', name: 'SYNTHETIC_TOKEN', updatedAt: '2026-11-28T05:35:00.000Z', envelope: blob('secret') });
  await store.putSecret(alice.id, { schema: 'bot-member-secret@1', name: 'SYNTHETIC_TOKEN', updatedAt: '2026-11-28T05:36:00.000Z', envelope: blob('secret-2') });
  assert.equal((await store.listSecrets(alice.id)).length, 1);
  assert.equal(await store.deleteSecret(alice.id, 'SYNTHETIC_TOKEN'), true);
  // Conversation states.
  const conversation = randomUUID();
  assert.equal((await store.upsertConversationState(alice.id, { conversation_id: conversation, mode: 'manual', status: 'queued', queue_position: 2 })).mode, 'manual');
  assert.equal((await store.upsertConversationState(alice.id, { conversation_id: conversation, status: 'running', queue_position: null })).mode, 'manual', 'a write that names no mode keeps the mode');
  assert.equal((await store.getConversationState(alice.id, conversation))?.status, 'running');
  assert.equal((await store.listConversationStates(alice.id)).length, 1);
  assert.equal((await store.listConversationStates(bob.id)).length, 0);
});

test('the approval mode is the member\'s: a host\'s report never replaces it, a first write of either kind cannot undo the other, and a read gives back what is kept', async (t) => {
  const w = await world(t);
  const { store, alice, bob } = w;
  const kept = randomUUID();
  // The host reports a conversation the Hub has not seen: the row starts with the mode it reports, or auto.
  assert.equal((await store.recordHostState(alice.id, { conversation_id: kept, mode: 'auto', status: 'running', queue_position: 1 })).mode, 'auto');
  const fresh = randomUUID();
  assert.equal((await store.recordHostState(alice.id, { conversation_id: fresh, mode: 'manual' })).mode, 'manual', 'a conversation new to the Hub starts as the host says');
  assert.equal((await store.recordHostState(alice.id, { conversation_id: randomUUID(), status: 'queued' })).mode, 'auto', 'and as auto when it says nothing');

  // He sets the mode: only the mode changes.
  await store.upsertConversationState(alice.id, { conversation_id: kept, status: 'awaiting_decision', pending_interaction: { id: 'ask-1' }, queue_position: 2 });
  const set = await store.setConversationMode(alice.id, kept, 'manual');
  assert.deepEqual([set.mode, set.status, set.pending_interaction, set.queue_position], ['manual', 'awaiting_decision', { id: 'ask-1' }, 2], 'the other fields are as they were');

  // The host, which was not told, reports its default: everything it says is taken except the mode.
  const reported = await store.recordHostState(alice.id, { conversation_id: kept, mode: 'auto', status: 'running', queue_position: null, pending_interaction: null });
  assert.deepEqual([reported.mode, reported.status, reported.pending_interaction, reported.queue_position], ['manual', 'running', null, null]);
  assert.equal((await store.recordHostState(alice.id, { conversation_id: kept, mode: 'auto' })).mode, 'manual');
  assert.equal((await store.upsertConversationState(alice.id, { conversation_id: kept, status: 'idle' })).mode, 'manual', 'a write that names no mode keeps it');

  // What is read: the kept modes of the conversations asked for, of this member only.
  await store.setConversationMode(bob.id, randomUUID(), 'manual');
  const modes = await store.conversationModes(alice.id, [kept, kept.toUpperCase(), fresh, randomUUID(), 'not-a-uuid']);
  assert.deepEqual([...modes].sort(), [[fresh, 'manual'], [kept, 'manual']].sort());
  assert.equal((await store.conversationModes(bob.id, [kept, fresh])).size, 0, 'another member\'s conversations are not his');
  assert.equal((await store.conversationModes(alice.id, [])).size, 0);
  assert.equal((await store.conversationModes('not-a-member', [kept])).size, 0);
  await assert.rejects(store.setConversationMode(alice.id, 'not-a-uuid', 'manual'), TypeError);
  await assert.rejects(store.setConversationMode('usr_' + '0'.repeat(26), kept, 'manual'), ConflictError);
});

test('the member\'s setting and the host\'s report arriving together on a conversation neither has written yet: the mode is his whichever lands first', async (t) => {
  const w = await world(t);
  const conversations = Array.from({ length: 24 }, () => randomUUID());
  await Promise.all(
    conversations.flatMap((conversation) => [
      w.store.setConversationMode(w.alice.id, conversation, 'manual'),
      w.store.recordHostState(w.alice.id, { conversation_id: conversation, mode: 'auto', status: 'running', queue_position: 3 }),
    ]),
  );
  for (const conversation of conversations) {
    const row = await w.store.getConversationState(w.alice.id, conversation);
    assert.deepEqual([row?.mode, row?.status, row?.queue_position], ['manual', 'running', 3], conversation);
  }
});

test('a question the member has answered keeps waiting, with his answer beside it, until the host has taken the answer', async (t) => {
  const w = await world(t);
  const { store, alice } = w;
  const conversation = randomUUID();
  const question = { id: 'ask-1', kind: 'approval' };
  await store.upsertConversationState(alice.id, { conversation_id: conversation, mode: 'manual', status: 'awaiting_decision', pending_interaction: question });
  assert.equal((await store.getConversationState(alice.id, conversation))?.pending_answer, null, 'nothing answered yet');

  assert.equal((await store.recordDecision(alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'allow_once' })).status, 'recorded');
  // Whichever way the state is read or written, the question is there and his answer is beside it.
  const states = [
    await store.getConversationState(alice.id, conversation),
    (await store.listConversationStates(alice.id))[0],
    await store.setConversationMode(alice.id, conversation, 'manual'),
    await store.recordHostState(alice.id, { conversation_id: conversation, status: 'awaiting_decision' }),
    await store.upsertConversationState(alice.id, { conversation_id: conversation, status: 'awaiting_decision' }),
  ];
  for (const state of states) {
    assert.deepEqual(state?.pending_interaction, question);
    assert.deepEqual(
      { ...state?.pending_answer, decided_at: typeof state?.pending_answer?.decided_at },
      { interaction_id: 'ask-1', decision: 'allow_once', decided_at: 'string', delivered: false },
    );
  }
  // The same answer sent again, and a different one that is refused, change neither the question nor the answer shown.
  assert.equal((await store.recordDecision(alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'allow_once' })).status, 'duplicate');
  assert.equal((await store.recordDecision(alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'deny' })).status, 'conflict');
  const still = await store.getConversationState(alice.id, conversation);
  assert.deepEqual([still?.pending_interaction, still?.pending_answer?.decision], [question, 'allow_once']);

  // The host takes the answer: the question and the mark go; the answer stays on record.
  assert.equal(await store.answerTaken(alice.id, { conversation_id: conversation, interaction_id: 'ask-1' }), true);
  const gone = await store.getConversationState(alice.id, conversation);
  assert.deepEqual([gone?.pending_interaction, gone?.pending_answer], [null, null]);
  assert.equal(await store.answerTaken(alice.id, { conversation_id: conversation, interaction_id: 'ask-1' }), false, 'nothing is left to take');
  assert.equal((await store.recordDecision(alice.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'deny' })).status, 'conflict', 'and his first answer still counts');
});

test('the host taking an answer removes the question that answer is for and no other; a question is not dropped for an answer nobody gave, nor for another member\'s', async (t) => {
  const w = await world(t);
  const { store, alice, bob } = w;
  const answer = (conversation: string, interaction: string) => store.recordDecision(alice.id, { conversation_id: conversation, interaction_id: interaction, decision: 'allow_once' });
  const waits = async (conversation: string) => (await store.getConversationState(alice.id, conversation))?.pending_interaction ?? null;

  // The host asked a newer question after the answered one: the answer was for the old one, the new one stays and is not shown as answered.
  const moved = randomUUID();
  await store.upsertConversationState(alice.id, { conversation_id: moved, status: 'awaiting_decision', pending_interaction: { interactionId: 'ask-old' } });
  await answer(moved, 'ask-old');
  await store.recordHostState(alice.id, { conversation_id: moved, pending_interaction: { interactionId: 'ask-new' } });
  assert.equal((await store.getConversationState(alice.id, moved))?.pending_answer, null, 'his answer was to another question');
  assert.equal(await store.answerTaken(alice.id, { conversation_id: moved, interaction_id: 'ask-old' }), false);
  assert.deepEqual(await waits(moved), { interactionId: 'ask-new' });

  // The id of a question may be written in any of the three names, and the Hub tells the same question in each.
  for (const [name, document] of [['interaction_id', { interaction_id: 'ask-2' }], ['id', { id: 'ask-3' }]] as const) {
    const conversation = randomUUID();
    await store.upsertConversationState(alice.id, { conversation_id: conversation, pending_interaction: document });
    await answer(conversation, Object.values(document)[0]!);
    assert.equal((await store.getConversationState(alice.id, conversation))?.pending_answer?.interaction_id, Object.values(document)[0], name);
    assert.equal(await store.answerTaken(alice.id, { conversation_id: conversation, interaction_id: Object.values(document)[0]! }), true, name);
    assert.equal(await waits(conversation), null, name);
  }

  // A document that names no id: the Hub cannot tell which question it keeps, so it shows no answer beside it, and it goes when the host has taken an answer.
  const unnamed = randomUUID();
  await store.upsertConversationState(alice.id, { conversation_id: unnamed, pending_interaction: { prompt: '合成的问题' } });
  await answer(unnamed, 'ask-9');
  assert.equal((await store.getConversationState(alice.id, unnamed))?.pending_answer, null);
  assert.equal(await store.answerTaken(alice.id, { conversation_id: unnamed, interaction_id: 'ask-9' }), true);
  assert.equal(await waits(unnamed), null);

  // No answer on record: nothing goes.
  const unanswered = randomUUID();
  await store.upsertConversationState(alice.id, { conversation_id: unanswered, pending_interaction: { id: 'ask-5' } });
  assert.equal(await store.answerTaken(alice.id, { conversation_id: unanswered, interaction_id: 'ask-5' }), false);
  assert.deepEqual(await waits(unanswered), { id: 'ask-5' });

  // Another member's rows and answers are not his: the same ids under bob change nothing of hers, and hers nothing of his.
  await store.upsertConversationState(bob.id, { conversation_id: unanswered, pending_interaction: { id: 'ask-5' } });
  await store.recordDecision(bob.id, { conversation_id: unanswered, interaction_id: 'ask-5', decision: 'deny' });
  assert.equal(await store.answerTaken(bob.id, { conversation_id: unanswered, interaction_id: 'ask-5' }), true);
  assert.deepEqual(await waits(unanswered), { id: 'ask-5' }, 'his question is still waiting');
  assert.equal((await store.getConversationState(bob.id, unanswered))?.pending_interaction, null);
  assert.equal(await store.answerTaken('usr_' + '0'.repeat(26), { conversation_id: unanswered, interaction_id: 'ask-5' }), false);
  assert.equal(await store.answerTaken(alice.id, { conversation_id: 'not-a-uuid', interaction_id: 'ask-5' }), false);

  // The host says nothing waits any more: the question is gone without an answer being taken, and the answer stays on record.
  const reported = randomUUID();
  await store.upsertConversationState(alice.id, { conversation_id: reported, pending_interaction: { id: 'ask-6' } });
  await answer(reported, 'ask-6');
  await store.recordHostState(alice.id, { conversation_id: reported, pending_interaction: null });
  const emptied = await store.getConversationState(alice.id, reported);
  assert.deepEqual([emptied?.pending_interaction, emptied?.pending_answer], [null, null]);
  assert.equal((await answer(reported, 'ask-6')).status, 'duplicate');
});

test('the conversation an interaction id belongs to is found among the member\'s own conversations: where the question waits and where the answer is on record', async (t) => {
  const w = await world(t);
  const { store, alice, bob } = w;
  const [waiting, answered, both, apart] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await store.upsertConversationState(alice.id, { conversation_id: waiting, pending_interaction: { id: 'ask-A' } });
  await store.recordDecision(alice.id, { conversation_id: answered, interaction_id: 'ask-B', decision: 'deny' });
  await store.upsertConversationState(alice.id, { conversation_id: both, pending_interaction: { interactionId: 'ask-C' } });
  await store.recordDecision(alice.id, { conversation_id: both, interaction_id: 'ask-C', decision: 'allow_once' });
  await store.upsertConversationState(bob.id, { conversation_id: apart, pending_interaction: { id: 'ask-A' } });
  await store.recordDecision(bob.id, { conversation_id: apart, interaction_id: 'ask-D', decision: 'deny' });

  assert.deepEqual(await store.conversationsOfInteraction(alice.id, 'ask-A'), [waiting]);
  assert.deepEqual(await store.conversationsOfInteraction(alice.id, 'ask-B'), [answered]);
  assert.deepEqual(await store.conversationsOfInteraction(alice.id, 'ask-C'), [both], 'once, though it waits and is answered there');
  assert.deepEqual(await store.conversationsOfInteraction(alice.id, 'ask-D'), [], 'his question is his');
  assert.deepEqual(await store.conversationsOfInteraction(bob.id, 'ask-A'), [apart]);
  assert.deepEqual(await store.conversationsOfInteraction(alice.id, 'ask-unknown'), []);
  // The same id in two conversations is two answers: the Hub says so and does not choose.
  const second = randomUUID();
  await store.upsertConversationState(alice.id, { conversation_id: second, pending_interaction: { id: 'ask-A' } });
  assert.deepEqual(await store.conversationsOfInteraction(alice.id, 'ask-A'), [waiting, second].sort());
  for (const nothing of ['', 'x'.repeat(129)]) assert.deepEqual(await store.conversationsOfInteraction(alice.id, nothing), []);
  assert.deepEqual(await store.conversationsOfInteraction('not-a-member', 'ask-A'), []);
});

test('the mode to tell the host with a message that names no conversation is the mode of the one he last worked in, and never the weaker one on a guess', async (t) => {
  const w = await world(t);
  const { store, alice, bob } = w;
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  assert.equal(await store.modeOfCurrentConversation(alice.id), null, 'none kept yet: nothing to tell');

  // One conversation, or all on one mode: that mode, whichever it is.
  await store.recordHostState(alice.id, { conversation_id: first, mode: 'auto', status: 'running' });
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'auto');
  await store.recordHostState(alice.id, { conversation_id: second, mode: 'auto', status: 'idle' });
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'auto');
  await store.setConversationMode(alice.id, second, 'manual');
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'manual', 'he set manual last, and it is the weaker mode that a guess may not choose');

  // The conversations differ and the one he worked in last is on auto: the Hub cannot tell which of them the host will use, so it tells nothing.
  await store.recordHostState(alice.id, { conversation_id: first, status: 'queued' });
  assert.equal(await store.modeOfCurrentConversation(alice.id), null, 'the latest is auto and another is on manual');
  await store.setConversationMode(alice.id, first, 'manual');
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'manual');
  await store.setConversationMode(alice.id, second, 'auto');
  assert.equal(await store.modeOfCurrentConversation(alice.id), null, 'now the latest is auto and the first is on manual');
  await store.setConversationMode(alice.id, first, 'auto');
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'auto', 'all on auto: auto');

  // The latest is on manual whichever other conversation is on auto.
  await store.recordHostState(alice.id, { conversation_id: third, mode: 'manual', status: 'idle' });
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'manual');

  // Another member's conversations are not his, and a member who is not there has none.
  await store.setConversationMode(bob.id, randomUUID(), 'auto');
  assert.equal(await store.modeOfCurrentConversation(bob.id), 'auto');
  assert.equal(await store.modeOfCurrentConversation(alice.id), 'manual');
  assert.equal(await store.modeOfCurrentConversation('not-a-member'), null);
});
