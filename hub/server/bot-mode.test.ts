// The approval mode of a conversation is the member's setting and the Hub keeps it; the decisions he gives are written once. Run against a
// Hub assembled as the runtime role (createTestHub), with a stand-in bot host on the private socket that behaves like a host that says
// its mode in every answer: it starts in auto, only a call it receives changes that, so what it was not told while it was away is what it
// does not know when it is back. Synthetic names; loopback addresses only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import type { BotApprovalMode } from '../../contracts/src/bot.ts';
import type { BotPendingAnswer } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { conversationsIn, pendingIn, withKeptAnswers, withKeptModes } from './bot-mode.ts';
import { channelProfileName, chatPath, identityIssuer, identityProfileName, newChannel, setBotProfile } from './personal-bot.ts';
import { createTestHub, type TestHub, type TestUser } from './testing-real.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

test('conversationsIn names the conversations an answer of the host speaks about, lower case, once each', () => {
  assert.deepEqual(conversationsIn({ conversation: A.toUpperCase(), mode: 'auto' }), [A]);
  assert.deepEqual(conversationsIn({ conversations: [{ conversation_id: A }, { conversation_id: B }, { conversation_id: A }] }), [A, B]);
  assert.deepEqual(conversationsIn({ conversation: A, conversations: [{ conversation_id: B }] }), [A, B]);
  for (const body of [null, 'text', 7, [], {}, { conversation: 'not-a-uuid' }, { conversations: 'x' }, { conversations: [null, 3, { conversation_id: 4 }] }]) assert.deepEqual(conversationsIn(body), [], JSON.stringify(body));
});

test('withKeptModes puts the Hub\'s mode in place of the host\'s and leaves everything else of an answer as it was', () => {
  const kept = new Map<string, BotApprovalMode>([[A, 'manual']]);
  assert.deepEqual(withKeptModes({ conversation: A, mode: 'auto', status: 'idle', last: 3 }, kept), { conversation: A, mode: 'manual', status: 'idle', last: 3 });
  assert.deepEqual(withKeptModes({ conversation: A, status: 'idle' }, kept), { conversation: A, status: 'idle', mode: 'manual' }, 'a host that says no mode is given the kept one');
  assert.deepEqual(
    withKeptModes({ conversations: [{ conversation_id: A, mode: 'auto', messages: 2 }, { conversation_id: B, mode: 'auto' }, 'x'] }, kept),
    { conversations: [{ conversation_id: A, mode: 'manual', messages: 2 }, { conversation_id: B, mode: 'auto' }, 'x'] },
    'only the conversations the Hub keeps a mode for',
  );
  const answer = { conversation: A, mode: 'auto' };
  assert.deepEqual(answer, { conversation: A, mode: 'auto' });
  withKeptModes(answer, kept);
  assert.deepEqual(answer, { conversation: A, mode: 'auto' }, 'the host\'s answer itself is not changed');
  assert.equal(withKeptModes({ conversation: B, mode: 'auto' }, kept) !== null, true);
  assert.deepEqual(withKeptModes({ conversation: B, mode: 'auto' }, kept), { conversation: B, mode: 'auto' }, 'no mode kept: as the host said');
  for (const body of [null, 'text', 4, [{ conversation: A }]]) assert.equal(withKeptModes(body, kept), body);
});

test('pendingIn names the questions an answer of the host says wait, as the conversation (lower case) and the id of the question', () => {
  assert.deepEqual(pendingIn({ conversation: A.toUpperCase(), status: 'awaiting_decision', pending_interaction: { interactionId: 'ask-1' } }), [{ conversation_id: A, interaction_id: 'ask-1' }]);
  assert.deepEqual(
    pendingIn({ conversations: [{ conversation_id: A, pending_interaction: { id: 'ask-a' } }, { conversation_id: B, pending_interaction: { interaction_id: 'ask-b' } }, { conversation_id: B, pending_interaction: null }] }),
    [{ conversation_id: A, interaction_id: 'ask-a' }, { conversation_id: B, interaction_id: 'ask-b' }],
  );
  // What the Hub cannot name: no conversation, no question, a question without an id it can read, a document that is not one.
  for (const body of [null, 'text', 7, [], {}, { pending_interaction: { id: 'ask-1' } }, { conversation: A }, { conversation: A, pending_interaction: null }, { conversation: A, pending_interaction: { kind: 'approval' } }, { conversation: A, pending_interaction: 'ask-1' }, { conversation: 'not-a-uuid', pending_interaction: { id: 'ask-1' } }, { conversations: [null, 3, { conversation_id: A }, { pending_interaction: { id: 'ask-1' } }] }]) {
    assert.deepEqual(pendingIn(body), [], JSON.stringify(body));
  }
});

test('withKeptAnswers puts his answer beside the question it was given to, in the answer about that conversation and in a list, and nowhere else', () => {
  const answer: BotPendingAnswer = { interaction_id: 'ask-1', decision: 'allow_once', decided_at: '2026-11-29T01:02:03.000Z', delivered: false };
  const answers = new Map<string, BotPendingAnswer>([[A, answer]]);
  const waiting = { conversation: A, status: 'awaiting_decision', pending_interaction: { id: 'ask-1' } };
  assert.deepEqual(withKeptAnswers(waiting, answers), { ...waiting, pending_answer: answer });
  assert.deepEqual(
    withKeptAnswers({ conversations: [{ conversation_id: A, pending_interaction: { id: 'ask-1' } }, { conversation_id: B, pending_interaction: { id: 'ask-1' } }, 'x'] }, answers),
    { conversations: [{ conversation_id: A, pending_interaction: { id: 'ask-1' }, pending_answer: answer }, { conversation_id: B, pending_interaction: { id: 'ask-1' } }, 'x'] },
    'only the conversation he answered in',
  );
  // The question that waits is another one than the one he answered, or nothing waits, or the question has no id the Hub can read: no answer is shown.
  for (const other of [{ id: 'ask-2' }, null, { kind: 'approval' }]) {
    const body = { conversation: A, pending_interaction: other };
    assert.deepEqual(withKeptAnswers(body, answers), body, JSON.stringify(other));
  }
  assert.deepEqual(withKeptAnswers({ conversation: A }, answers), { conversation: A });
  const same = { conversation: A, pending_interaction: { id: 'ask-1' } };
  withKeptAnswers(same, answers);
  assert.deepEqual(same, { conversation: A, pending_interaction: { id: 'ask-1' } }, 'the host\'s answer itself is not changed');
  assert.equal(withKeptAnswers(same, new Map()), same, 'no answers kept: as the host said');
  for (const body of [null, 'text', 4, [{ conversation: A }]]) assert.equal(withKeptAnswers(body, answers), body);
});

interface Frame {
  owner: string;
  op: { action: string; conversation?: string; mode?: BotApprovalMode; interactionId?: string; decision?: string };
}

interface StandIn {
  frames: Frame[];
  /** The frames of one action handed for this member. */
  calls(owner: string, action: string): Frame[];
  /** The mode this host works with in the conversation. */
  modeOf(conversation: string): BotApprovalMode | undefined;
  stop(): Promise<void>;
  start(): Promise<void>;
}

/** The stand-in host. It keeps one current conversation per member and a mode per conversation, and says that mode in every answer. */
async function startHost(t: TestContext, hub: TestHub): Promise<StandIn> {
  const frames: Frame[] = [];
  const current = new Map<string, string>();
  const modes = new Map<string, BotApprovalMode>();
  const known = (owner: string, conversation: unknown): boolean => typeof conversation === 'string' && current.get(owner) === conversation;
  const view = (conversation: string) => ({ conversation, mode: modes.get(conversation) ?? 'auto', status: 'idle', queue_position: null, pending_interaction: null });
  const answer = (frame: Frame): { status: number; body: unknown } => {
    const { owner, op } = frame;
    if (owner === '_hub' || owner === 'channel') return { status: 200, body: { ok: true } };
    const missing = { status: 404, body: { code: 'not_found', message: 'no such conversation' } };
    switch (op.action) {
      case 'discover': {
        if (!current.has(owner)) current.set(owner, randomUUID());
        return { status: 200, body: { ...view(current.get(owner)!), last: 0 } };
      }
      case 'new': {
        const fresh = randomUUID();
        current.set(owner, fresh);
        if (op.mode !== undefined) modes.set(fresh, op.mode);
        return { status: 200, body: view(fresh) };
      }
      case 'set_mode':
        if (!known(owner, op.conversation)) return missing;
        modes.set(op.conversation!, op.mode!);
        return { status: 200, body: view(op.conversation!) };
      case 'send':
        if (!known(owner, op.conversation)) return missing;
        if (op.mode !== undefined) modes.set(op.conversation!, op.mode);
        return { status: 200, body: { accepted: true, ...view(op.conversation!) } };
      case 'inbound':
        return { status: 200, body: { accepted: true } };
      case 'list_conversations':
        return { status: 200, body: { conversations: [...current.values()].map((conversation) => ({ conversation_id: conversation, mode: modes.get(conversation) ?? 'auto', status: 'idle' })) } };
      case 'decide':
        return known(owner, op.conversation) ? { status: 200, body: { ...view(op.conversation!), decided: true } } : missing;
      default: // history, queue_status, stop
        return known(owner, op.conversation ?? current.get(owner)) ? { status: 200, body: view((op.conversation ?? current.get(owner))!) } : missing;
    }
  };
  const server: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const frame = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Frame;
    frames.push(frame);
    const reply = answer(frame);
    response.statusCode = reply.status;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(reply.body));
  });
  const socket = join(hub.records.dataDir, 'bot-runtime', 'host.sock');
  let listening = false;
  const host: StandIn = {
    frames,
    calls: (owner, action) => frames.filter((frame) => frame.owner === owner && frame.op.action === action),
    modeOf: (conversation) => modes.get(conversation),
    async stop() {
      if (!listening) return;
      listening = false;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    async start() {
      if (listening) return;
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(socket, resolve);
      });
      listening = true;
    },
  };
  await host.start();
  t.after(() => host.stop());
  return host;
}

async function openHub(t: TestContext): Promise<{ hub: TestHub; host: StandIn; alice: TestUser; bob: TestUser }> {
  const hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false, requireOsIsolation: false });
  t.after(() => hub.close());
  const host = await startHost(t, hub);
  await setBotProfile(hub.records.vault, { name: '合成机器人', protocol: 'openai', endpoint: 'https://model.example.invalid/v1', model: 'demo', key: 'synthetic-model-key' });
  return { hub, host, alice: await hub.createUser('合成成员甲'), bob: await hub.createUser('合成成员乙') };
}

interface Answered {
  status: number;
  body: any;
}

async function call(hub: TestHub, who: TestUser, op: Record<string, unknown>): Promise<Answered> {
  const response = await fetch(hub.url + chatPath, { method: 'POST', headers: { authorization: 'Bearer ' + who.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' }, body: JSON.stringify(op) });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : JSON.parse(text) };
}

const opened = async (hub: TestHub, who: TestUser): Promise<string> => (await call(hub, who, { action: 'discover' })).body.conversation as string;
const kept = async (hub: TestHub, who: TestUser, conversation: string) => hub.records.bot!.getConversationState(who.user.id, conversation);
const send = (hub: TestHub, who: TestUser, conversation: string, extra: Record<string, unknown> = {}) => call(hub, who, { action: 'send', conversation, request: randomUUID(), text: '合成的话', ...extra });

test('an answer that names no conversation is about the conversation the call was about: its mode is replaced and his answer shown, and an answer that says nothing of a conversation is left as it is', () => {
  const answer: BotPendingAnswer = { interaction_id: 'ask-1', decision: 'allow_once', decided_at: '2026-01-01T00:00:00.000Z', delivered: false };
  // What Circle's host answers to history: no conversation named, its own mode, the question under `id`.
  const history = { mode: 'auto', status: 'awaiting_decision', pending_interaction: { id: 'ask-1', kind: 'approval' }, events: [] };
  assert.deepEqual(conversationsIn(history, A.toUpperCase()), [A]);
  assert.deepEqual(conversationsIn(history), [], 'with no conversation of the call there is none to name');
  assert.deepEqual(withKeptModes(history, new Map([[A, 'manual']]), A), { ...history, mode: 'manual' });
  assert.deepEqual(pendingIn(history, A), [{ conversation_id: A, interaction_id: 'ask-1' }]);
  assert.deepEqual(withKeptAnswers(history, new Map([[A, answer]]), A), { ...history, pending_answer: answer });
  // The conversation an answer names itself wins over the one the call was about.
  const named = { conversation: B, mode: 'auto', pending_interaction: { id: 'ask-1' } };
  assert.deepEqual(conversationsIn(named, A), [B]);
  assert.deepEqual(withKeptModes(named, new Map([[A, 'manual']]), A), named);
  assert.deepEqual(pendingIn(named, A), [{ conversation_id: B, interaction_id: 'ask-1' }]);
  assert.deepEqual(withKeptAnswers(named, new Map([[A, answer]]), A), named);
  // An answer that says no mode gets none, and one with no question gets no answer: nothing is put into an answer that speaks of something else.
  const other = { stopped: true };
  assert.deepEqual(conversationsIn(other, A), []);
  assert.deepEqual(withKeptModes(other, new Map([[A, 'manual']]), A), other);
  assert.deepEqual(pendingIn(other, A), []);
  assert.deepEqual(withKeptAnswers(other, new Map([[A, answer]]), A), other);
  // A different question than the one he answered is not shown as answered.
  const later = { mode: 'auto', pending_interaction: { id: 'ask-2', kind: 'approval' } };
  assert.deepEqual(withKeptAnswers(later, new Map([[A, answer]]), A), later);
});

test('a setting made while the host is away is kept, and holds when the host is back: what he reads, and what the host is told with the next send', async (t) => {
  const { hub, host, alice } = await openHub(t);
  const conversation = await opened(hub, alice);
  assert.equal((await kept(hub, alice, conversation))?.mode, 'auto');

  await host.stop();
  const set = await call(hub, alice, { action: 'set_mode', conversation, mode: 'manual' });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.mode, 'manual');
  assert.equal(set.body.host_told, false, 'the answer says the host has not been told, so kept is not read as done');
  assert.match(set.body.note, /宿主暂不可用.*已由 Hub 记下.*宿主回来后/);
  assert.equal(host.calls(alice.user.id, 'set_mode').length, 0, 'the host did not hear of it');
  assert.equal((await kept(hub, alice, conversation))?.mode, 'manual');
  assert.equal((await call(hub, alice, { action: 'queue_status', conversation })).body.state.mode, 'manual', 'he reads it while the host is away');

  await host.start();
  assert.equal(host.modeOf(conversation) ?? 'auto', 'auto', 'the host is back and still does not know');
  for (const op of [{ action: 'queue_status', conversation }, { action: 'history', conversation, after: 0 }, { action: 'discover' }]) {
    const read = await call(hub, alice, op);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.mode, 'manual', op.action + ': he reads what he set, not the host\'s default');
  }
  const listed = await call(hub, alice, { action: 'list_conversations' });
  assert.deepEqual(listed.body.conversations.map((entry: { conversation_id: string; mode: string }) => [entry.conversation_id, entry.mode]), [[conversation, 'manual']]);
  assert.equal((await kept(hub, alice, conversation))?.mode, 'manual', 'the host\'s answers did not replace it');

  const sent = await send(hub, alice, conversation);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(host.calls(alice.user.id, 'send').at(-1)?.op.mode, 'manual', 'the next send tells the host');
  assert.equal(host.modeOf(conversation), 'manual');
  assert.equal(sent.body.mode, 'manual');
  const present = await call(hub, alice, { action: 'set_mode', conversation, mode: 'auto' });
  assert.equal(present.status, 200, JSON.stringify(present.body));
  assert.equal(present.body.host_told, undefined, 'with the host there it is told, and nothing says otherwise');
  assert.equal(host.modeOf(conversation), 'auto');
});

test('a setting for a conversation the Hub knows nothing of is not taken while the host is away, and nothing is written for it', async (t) => {
  const { hub, host, alice, bob } = await openHub(t);
  const conversation = await opened(hub, alice);
  await host.stop();
  const strange = randomUUID();
  for (const [who, id] of [[bob, conversation], [alice, strange]] as const) {
    const refused = await call(hub, who, { action: 'set_mode', conversation: id, mode: 'manual' });
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.equal(refused.body.code, 'BOT_UPSTREAM_UNAVAILABLE');
    assert.match(refused.body.message, /没有保存/);
    assert.equal(await kept(hub, who, id), null, 'no row was made');
  }
  await host.start();
  assert.equal((await kept(hub, alice, conversation))?.mode, 'auto', 'her own setting is as it was');
  assert.equal((await send(hub, alice, conversation)).body.mode, 'auto');
});

test('a setting the host refuses is not kept, and he is told what the host said', async (t) => {
  const { hub, alice, bob } = await openHub(t);
  const conversation = await opened(hub, alice);
  await opened(hub, bob);
  const refused = await call(hub, bob, { action: 'set_mode', conversation, mode: 'manual' });
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
  assert.equal(await kept(hub, bob, conversation), null);
  assert.equal((await kept(hub, alice, conversation))?.mode, 'auto');
  const unknown = await call(hub, alice, { action: 'set_mode', conversation: randomUUID(), mode: 'manual' });
  assert.equal(unknown.status, 404);
});

test('the mode he puts on a send or a new is his setting too: kept, told to the host with later sends, and what he reads', async (t) => {
  const { hub, host, alice } = await openHub(t);
  const conversation = await opened(hub, alice);
  const first = await send(hub, alice, conversation, { mode: 'manual' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal((await kept(hub, alice, conversation))?.mode, 'manual');
  const later = await send(hub, alice, conversation);
  assert.equal(host.calls(alice.user.id, 'send').at(-1)?.op.mode, 'manual', 'a send that names no mode carries the kept one');
  assert.equal(later.body.mode, 'manual');
  const back = await send(hub, alice, conversation, { mode: 'auto' });
  assert.equal(back.body.mode, 'auto');
  assert.equal((await kept(hub, alice, conversation))?.mode, 'auto', 'he can change it with a send');

  const fresh = await call(hub, alice, { action: 'new', request: randomUUID(), mode: 'manual' });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.notEqual(fresh.body.conversation, conversation);
  assert.equal((await kept(hub, alice, fresh.body.conversation))?.mode, 'manual');
  const plain = await call(hub, alice, { action: 'new', request: randomUUID() });
  assert.equal(plain.body.mode, 'auto', 'a new conversation that names no mode starts as the host\'s default');
  assert.equal((await kept(hub, alice, plain.body.conversation))?.mode, 'auto');
});

test('another member\'s conversation id does not reach his setting, with the host there or away', async (t) => {
  const { hub, host, alice, bob } = await openHub(t);
  const conversation = await opened(hub, alice);
  await opened(hub, bob);
  assert.equal((await call(hub, alice, { action: 'set_mode', conversation, mode: 'manual' })).status, 200);
  assert.equal((await send(hub, bob, conversation, { mode: 'auto' })).status, 404, 'a send into her conversation is not his');
  await host.stop();
  assert.equal((await call(hub, bob, { action: 'set_mode', conversation, mode: 'auto' })).status, 503);
  assert.equal((await call(hub, bob, { action: 'queue_status', conversation })).body.state, null, 'nor can he read her state while the host is away');
  await host.start();
  assert.equal((await kept(hub, alice, conversation))?.mode, 'manual');
  assert.equal((await call(hub, alice, { action: 'queue_status', conversation })).body.mode, 'manual');
});

const decide = (hub: TestHub, who: TestUser, conversation: string, interactionId: string, decision: string) => call(hub, who, { action: 'decide', conversation, interactionId, decision });

test('his decision is recorded as the runtime role: the first answer wins, the same answer again goes through, a different one is refused and never reaches the host', async (t) => {
  const { hub, host, alice, bob } = await openHub(t);
  const conversation = await opened(hub, alice);
  await opened(hub, bob);
  const first = await decide(hub, alice, conversation, 'ask-1', 'allow_once');
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(host.calls(alice.user.id, 'decide').length, 1);
  assert.equal((await decide(hub, alice, conversation, 'ask-1', 'allow_once')).status, 200, 'the same answer again is harmless');
  const refused = await decide(hub, alice, conversation, 'ask-1', 'deny');
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'BOT_CONFLICT');
  assert.equal(host.calls(alice.user.id, 'decide').filter((frame) => frame.op.decision === 'deny').length, 0, 'the refused answer was not passed on');
  assert.deepEqual(host.calls(alice.user.id, 'decide').map((frame) => frame.op.decision), ['allow_once', 'allow_once']);
  // Another member answering her question reaches neither her host conversation nor her record.
  const other = await decide(hub, bob, conversation, 'ask-1', 'deny');
  assert.equal(other.status, 404, JSON.stringify(other.body));
  assert.equal(host.calls(alice.user.id, 'decide').length, 2);
  assert.equal((await decide(hub, alice, conversation, 'ask-1', 'allow_once')).status, 200, 'hers is unchanged');
});

test('two answers at once to one question: one is taken, the other is refused, and the host hears only the one that was taken', async (t) => {
  const { hub, host, alice } = await openHub(t);
  const conversation = await opened(hub, alice);
  const answers = await Promise.all([decide(hub, alice, conversation, 'ask-2', 'allow_once'), decide(hub, alice, conversation, 'ask-2', 'deny')]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409]);
  const taken = host.calls(alice.user.id, 'decide');
  assert.equal(taken.length, 1);
  assert.equal(taken[0]!.op.decision, answers[0]!.status === 200 ? 'allow_once' : 'deny');
});

test('the chat platform\'s decision goes through the same rule: the first answer wins, whichever door it came by', async (t) => {
  const { hub, host, alice } = await openHub(t);
  await hub.records.vault.put(identityProfileName, JSON.stringify({ tenant: 't1', application: 'app1', secret: 'id-sec' }));
  const channel = newChannel({ bot: 'bot-1', hub: hub.url + '/', secret: 'chan-sec' });
  await hub.records.vault.put(channelProfileName, JSON.stringify({ ...channel, enabled: true }));
  await hub.records.principals.bindExternalIdentity(alice.principal, identityIssuer('t1'), 'wx-alice');
  const conversation = await opened(hub, alice);
  const adapter = async (decision: string) => {
    const response = await fetch(hub.url + '/api/bot-channel/v1', { method: 'POST', headers: { authorization: 'Bearer ' + channel.token, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'decide', subject: 'wx-alice', platformId: randomUUID(), conversation, interactionId: 'ask-3', decision }) });
    return response.status;
  };
  assert.equal(await adapter('allow_once'), 200);
  assert.equal(await adapter('allow_once'), 200);
  assert.equal(await adapter('deny'), 409);
  assert.equal((await decide(hub, alice, conversation, 'ask-3', 'deny')).status, 409, 'and in Circle too');
  assert.equal((await decide(hub, alice, conversation, 'ask-3', 'allow_once')).status, 200);
  assert.deepEqual(host.calls(alice.user.id, 'decide').map((frame) => frame.op.decision), ['allow_once', 'allow_once', 'allow_once']);
});
