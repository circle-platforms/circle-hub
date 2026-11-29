// What waits for the member keeps waiting until the host has his answer, and a message of the chat platform works with the approval he set.
// Run against a Hub assembled as the runtime role (createTestHub) with a stand-in bot host on the private socket: it keeps one current
// conversation per member, works with the approval mode it was told (auto until then), asks the member before it acts when its mode is
// manual and acts without asking when it is auto, and says in every answer what it waits on. Where the host was away, what it was not told
// is what it does not know when it is back. Synthetic names; loopback addresses only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import type { BotApprovalMode } from '../../contracts/src/bot.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { channelProfileName, chatPath, identityIssuer, identityProfileName, newChannel, setBotProfile } from './personal-bot.ts';
import { createTestHub, type TestHub, type TestUser } from './testing-real.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

interface Frame {
  owner: string;
  op: { action: string; conversation?: string; mode?: BotApprovalMode; modeConversation?: string; interactionId?: string; decision?: string; interaction?: { conversation?: string; interactionId: string; decision: string }; text?: string };
}

interface Question {
  interactionId: string;
  command: string;
}

interface StandIn {
  frames: Frame[];
  /** The frames of one action handed for this member. */
  calls(owner: string, action: string): Frame[];
  /** The mode this host works with in the conversation: auto until it is told otherwise. */
  modeOf(conversation: string): BotApprovalMode;
  /** The commands it ran for the member. */
  ran(owner: string): string[];
  /** The member's next message makes the host act on this command: in a conversation it works with in manual it asks him first, in auto it runs it. */
  willAsk(owner: string, question: Question): void;
  /** The question the host waits on in the member's current conversation. */
  waitsOn(owner: string): string | null;
  /** The host answers this action with this body (and no other) until it is told null. */
  answerWith(action: string, body: unknown): void;
  /** Whether the host says, when it is asked (discover), which conversation is the member's current one, as `current`. It does not until told so. */
  saysCurrent(says: boolean): void;
  stop(): Promise<void>;
  start(): Promise<void>;
}

/** The stand-in host. */
async function startHost(t: TestContext, hub: TestHub): Promise<StandIn> {
  interface Conversation {
    id: string;
    owner: string;
    mode: BotApprovalMode | null;
    question: Question | null;
  }
  const frames: Frame[] = [];
  const conversations = new Map<string, Conversation>();
  const current = new Map<string, string>();
  const asks = new Map<string, Question>();
  const executed = new Map<string, string[]>();
  const overrides = new Map<string, unknown>();
  let namesCurrent = false;

  const fresh = (owner: string): Conversation => {
    const made: Conversation = { id: randomUUID(), owner, mode: null, question: null };
    conversations.set(made.id, made);
    current.set(owner, made.id);
    return made;
  };
  const currentOf = (owner: string): Conversation => conversations.get(current.get(owner) ?? '') ?? fresh(owner);
  const ownOf = (owner: string, id: unknown): Conversation | undefined => {
    const found = typeof id === 'string' ? conversations.get(id) : undefined;
    return found !== undefined && found.owner === owner ? found : undefined;
  };
  const entry = (conversation: Conversation) => ({
    mode: conversation.mode ?? 'auto',
    status: conversation.question === null ? 'idle' : 'awaiting_decision',
    queue_position: null,
    pending_interaction: conversation.question === null ? null : { interactionId: conversation.question.interactionId, kind: 'approval', command: conversation.question.command },
  });
  const view = (conversation: Conversation) => ({ conversation: conversation.id, ...entry(conversation) });
  const run = (owner: string, command: string): void => void executed.set(owner, [...(executed.get(owner) ?? []), command]);
  /** A message arrives in the conversation: the host asks him (manual) or acts (auto). */
  const work = (conversation: Conversation): void => {
    const ask = asks.get(conversation.owner);
    if (ask === undefined) return;
    asks.delete(conversation.owner);
    if ((conversation.mode ?? 'auto') === 'manual') conversation.question = ask;
    else run(conversation.owner, ask.command);
  };
  const answerTo = (conversation: Conversation, interactionId: string, decision: string | undefined): boolean => {
    if (conversation.question === null || conversation.question.interactionId !== interactionId) return false;
    if (decision === 'allow_once' || decision === 'allow_session') run(conversation.owner, conversation.question.command);
    conversation.question = null;
    return true;
  };

  const answer = (frame: Frame): { status: number; body: unknown } => {
    const { owner, op } = frame;
    if (owner === '_hub' || owner === 'channel') return { status: 200, body: { ok: true } };
    const missing = { status: 404, body: { code: 'not_found', message: 'no such conversation' } };
    if (overrides.has(op.action)) return { status: 200, body: overrides.get(op.action) };
    switch (op.action) {
      case 'discover':
        return { status: 200, body: { ...view(currentOf(owner)), last: 0, ...(namesCurrent ? { current: currentOf(owner).id } : {}) } };
      case 'new': {
        const made = fresh(owner);
        if (op.mode !== undefined) made.mode = op.mode;
        return { status: 200, body: view(made) };
      }
      case 'set_mode': {
        const found = ownOf(owner, op.conversation);
        if (found === undefined) return missing;
        found.mode = op.mode!;
        return { status: 200, body: view(found) };
      }
      case 'send': {
        const found = ownOf(owner, op.conversation);
        if (found === undefined) return missing;
        if (op.mode !== undefined) found.mode = op.mode;
        work(found);
        return { status: 200, body: { accepted: true, ...view(found) } };
      }
      case 'inbound': {
        const found = currentOf(owner);
        // The mode is for the conversation the Hub named with it, or, when it named none, for the one the message goes in.
        const told = op.modeConversation === undefined ? found : ownOf(owner, op.modeConversation);
        if (op.mode !== undefined && told !== undefined) told.mode = op.mode;
        if (op.interaction !== undefined) {
          const named = op.interaction.conversation === undefined
            ? [...conversations.values()].find((one) => one.owner === owner && one.question?.interactionId === op.interaction!.interactionId)
            : ownOf(owner, op.interaction.conversation);
          if (named === undefined || !answerTo(named, op.interaction.interactionId, op.interaction.decision)) return missing;
          return { status: 200, body: { accepted: true, ...view(named) } };
        }
        work(found);
        return { status: 200, body: { accepted: true, ...view(found) } };
      }
      case 'decide': {
        const found = ownOf(owner, op.conversation);
        if (found === undefined || !answerTo(found, op.interactionId!, op.decision)) return missing;
        return { status: 200, body: { ...view(found), decided: true } };
      }
      case 'list_conversations':
        return { status: 200, body: { conversations: [...conversations.values()].filter((one) => one.owner === owner).map((one) => ({ conversation_id: one.id, ...entry(one) })) } };
      default: {
        // history, queue_status, stop
        const found = op.conversation === undefined ? currentOf(owner) : ownOf(owner, op.conversation);
        return found === undefined ? missing : { status: 200, body: view(found) };
      }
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
    modeOf: (conversation) => conversations.get(conversation)?.mode ?? 'auto',
    ran: (owner) => [...(executed.get(owner) ?? [])],
    willAsk: (owner, question) => void asks.set(owner, question),
    waitsOn: (owner) => currentOf(owner).question?.interactionId ?? null,
    answerWith(action, body) {
      if (body === null) overrides.delete(action);
      else overrides.set(action, body);
    },
    saysCurrent(says) {
      namesCurrent = says;
    },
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

interface Answered {
  status: number;
  body: any;
}

/** A Hub with the stand-in host, two members who have the bot, and the chat platform's channel with each member's chat account bound. */
async function openHub(t: TestContext) {
  const hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false, requireOsIsolation: false });
  t.after(() => hub.close());
  const host = await startHost(t, hub);
  await setBotProfile(hub.records.vault, { name: '合成机器人', protocol: 'openai', endpoint: 'https://model.example.invalid/v1', model: 'demo', key: 'synthetic-model-key' });
  const alice = await hub.createUser('合成成员甲');
  const bob = await hub.createUser('合成成员乙');
  await hub.records.vault.put(identityProfileName, JSON.stringify({ tenant: 't1', application: 'app1', secret: 'id-sec' }));
  const channel = newChannel({ bot: 'bot-1', hub: hub.url + '/', secret: 'chan-sec' });
  await hub.records.vault.put(channelProfileName, JSON.stringify({ ...channel, enabled: true }));
  await hub.records.principals.bindExternalIdentity(alice.principal, identityIssuer('t1'), 'wx-alice');
  await hub.records.principals.bindExternalIdentity(bob.principal, identityIssuer('t1'), 'wx-bob');
  const read = async (response: Response): Promise<Answered> => {
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  return {
    hub,
    host,
    alice,
    bob,
    /** A call a computer of the member makes to his bot (POST /api/bot/v1). */
    call: async (who: TestUser, op: Record<string, unknown>): Promise<Answered> =>
      read(await fetch(hub.url + chatPath, { method: 'POST', headers: { authorization: 'Bearer ' + who.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' }, body: JSON.stringify(op) })),
    /** A call the chat platform's adapter makes (POST /api/bot-channel/v1). */
    adapter: async (op: Record<string, unknown>): Promise<Answered> =>
      read(await fetch(hub.url + '/api/bot-channel/v1', { method: 'POST', headers: { authorization: 'Bearer ' + channel.token, 'content-type': 'application/json' }, body: JSON.stringify(op) })),
  };
}

type World = Awaited<ReturnType<typeof openHub>>;

const COMMAND = '登录设备 192.0.2.77';
const opened = async (w: World, who: TestUser): Promise<string> => (await w.call(who, { action: 'discover' })).body.conversation as string;
const send = (w: World, who: TestUser, conversation: string, extra: Record<string, unknown> = {}) => w.call(who, { action: 'send', conversation, request: randomUUID(), text: '合成的话', ...extra });
const decide = (w: World, who: TestUser, conversation: string, interactionId: string, decision: string) => w.call(who, { action: 'decide', conversation, interactionId, decision });
const said = (subject: string, extra: Record<string, unknown> = {}) => ({ action: 'inbound', subject, platformId: randomUUID(), text: '合成的话', ...extra });
const status = (w: World, who: TestUser, conversation: string) => w.call(who, { action: 'queue_status', conversation });

/** He sets his conversation to manual, and a message of his makes the host ask him: gives the conversation and the id of the question. */
async function askedInManual(w: World, who: TestUser, interactionId: string) {
  const conversation = await opened(w, who);
  assert.equal((await w.call(who, { action: 'set_mode', conversation, mode: 'manual' })).status, 200);
  w.host.willAsk(who.user.id, { interactionId, command: COMMAND });
  const sent = await send(w, who, conversation);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.pending_interaction.interactionId, interactionId, 'the host asked him');
  assert.deepEqual(w.host.ran(who.user.id), [], 'and did nothing before he answered');
  return conversation;
}

test('an answer that did not reach the host leaves the question waiting, with his answer beside it, for as long as the host has not taken it', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');

  await host.stop();
  const lost = await decide(w, alice, conversation, 'ask-1', 'allow_once');
  assert.equal(lost.status, 503, JSON.stringify(lost.body));
  assert.equal(lost.body.code, 'BOT_UPSTREAM_UNAVAILABLE');
  assert.match(lost.body.message, /这个答案已记下.*宿主还没有收到.*同一个答案再回答一次/, 'he is told it is not delivered, and what to do');
  assert.equal(lost.body.message.includes('ask-1'), false);

  // The host is away: what he reads comes from the Hub, and the question is in it, answered and not delivered.
  const waiting = { interaction_id: 'ask-1', decision: 'allow_once', delivered: false };
  const away = await status(w, alice, conversation);
  assert.equal(away.status, 200, JSON.stringify(away.body));
  assert.equal(away.body.state.pending_interaction.interactionId, 'ask-1');
  assert.deepEqual({ ...away.body.state.pending_answer, decided_at: undefined }, { ...waiting, decided_at: undefined });
  assert.equal(typeof away.body.state.pending_answer.decided_at, 'string');
  const listed = await w.call(alice, { action: 'list_conversations' });
  assert.equal(listed.body.conversations[0].pending_interaction.interactionId, 'ask-1');
  assert.equal(listed.body.conversations[0].pending_answer.interaction_id, 'ask-1');

  // The host is back, and still waits: the member reads the question from it, and his answer is shown beside it.
  await host.start();
  assert.equal(host.waitsOn(alice.user.id), 'ask-1');
  assert.deepEqual(host.ran(alice.user.id), [], 'the host never had his answer');
  for (const read of [await status(w, alice, conversation), await w.call(alice, { action: 'history', conversation, after: 0 }), await w.call(alice, { action: 'discover' })]) {
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.pending_interaction.interactionId, 'ask-1');
    assert.equal(read.body.pending_answer.decision, 'allow_once', 'the host says it waits and the Hub knows he answered');
    assert.equal(read.body.pending_answer.delivered, false);
  }
  const everything = await w.call(alice, { action: 'list_conversations' });
  assert.equal(everything.body.conversations[0].pending_answer.interaction_id, 'ask-1');

  // The same answer sent again goes through: the host takes it, runs the command once, and the question and the mark are gone.
  const again = await decide(w, alice, conversation, 'ask-1', 'allow_once');
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(host.calls(alice.user.id, 'decide').length, 1, 'the host had one answer: the first never reached it');
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);
  const done = await status(w, alice, conversation);
  assert.equal(done.body.pending_interaction, null);
  assert.equal(done.body.pending_answer, undefined);
  const kept = await w.hub.records.bot!.getConversationState(alice.user.id, conversation);
  assert.deepEqual([kept?.pending_interaction, kept?.pending_answer], [null, null], 'the Hub no longer keeps the question');
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'deny')).status, 409, 'his first answer still counts');
});

test('an answer the host took leaves nothing waiting, though the host says nothing of the question in its answer to the decision', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  // A host whose answer to a decision does not report what it waits on: only the Hub's own record that the host took the answer tells.
  host.answerWith('decide', { conversation, decided: true });
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'allow_once')).status, 200);
  await host.stop();
  const away = await status(w, alice, conversation);
  assert.equal(away.status, 200, JSON.stringify(away.body));
  assert.equal(away.body.state.pending_interaction, null, 'the host has the answer, nothing waits');
  assert.equal(away.body.state.pending_answer, null);
});

test('a question the host asked after the answered one is not dropped with it, and is not shown as answered', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-first');
  host.answerWith('decide', { conversation, decided: true, status: 'awaiting_decision', pending_interaction: { interactionId: 'ask-second', kind: 'approval' } });
  assert.equal((await decide(w, alice, conversation, 'ask-first', 'allow_once')).status, 200);
  await host.stop();
  const away = await status(w, alice, conversation);
  assert.equal(away.body.state.pending_interaction.interactionId, 'ask-second');
  assert.equal(away.body.state.pending_answer, null, 'his answer was to the first question');
});

test('an answer the host did not take for another reason than its absence is told with the host\'s reason, and the question waits too', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  // The host does not know the question any more (it was restarted): its reason is told as it is, the answer stays his first answer.
  const refused = await decide(w, alice, conversation, 'ask-unknown', 'allow_once');
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
  assert.doesNotMatch(refused.body.message, /已记下/, 'the host\'s own reason is not replaced');
  await host.stop();
  const away = await status(w, alice, conversation);
  assert.equal(away.body.state.pending_interaction.interactionId, 'ask-1', 'the question that waits is not the one he answered');
  assert.equal(away.body.state.pending_answer, null);
});

test('after an answer that did not reach the host, a different answer is refused whichever way it comes, and the same answer goes through by any way', async (t) => {
  const w = await openHub(t);
  const { host, hub, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  await host.stop();
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'allow_once')).status, 503);
  await host.start();

  const different: Array<[string, () => Promise<Answered>]> = [
    ['his own computer', () => decide(w, alice, conversation, 'ask-1', 'deny')],
    ['the chat platform, a decision', () => w.adapter({ action: 'decide', subject: 'wx-alice', platformId: randomUUID(), conversation, interactionId: 'ask-1', decision: 'deny' })],
    ['the chat platform, a message with the answer and the conversation named', () => w.adapter(said('wx-alice', { interaction: { conversation, interactionId: 'ask-1', decision: 'deny' } }))],
    ['the chat platform, a message with the answer and no conversation', () => w.adapter(said('wx-alice', { interaction: { interactionId: 'ask-1', decision: 'deny' } }))],
  ];
  for (const [way, answer] of different) {
    const refused = await answer();
    assert.equal(refused.status, 409, way + ': ' + JSON.stringify(refused.body));
    assert.equal(refused.body.code, 'BOT_CONFLICT', way);
  }
  assert.equal(host.calls(alice.user.id, 'decide').length, 0, 'the host heard none of them');
  assert.equal(host.calls(alice.user.id, 'inbound').length, 0);
  assert.deepEqual(host.ran(alice.user.id), []);
  assert.equal(host.waitsOn(alice.user.id), 'ask-1', 'and the question still waits for his answer');
  assert.equal((await hub.records.bot!.getConversationState(alice.user.id, conversation))?.pending_answer?.decision, 'allow_once', 'his answer is the first one');

  // The same answer, by the way he chooses this time, goes through, once.
  const same = await w.adapter(said('wx-alice', { interaction: { interactionId: 'ask-1', decision: 'allow_once' } }));
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.deepEqual(same.body, { accepted: true });
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);
  assert.equal(host.calls(alice.user.id, 'inbound').length, 1);
  assert.equal(host.calls(alice.user.id, 'inbound')[0]!.op.interaction?.decision, 'allow_once', 'the host is given the answer as the adapter gave it');
  assert.equal((await hub.records.bot!.getConversationState(alice.user.id, conversation))?.pending_interaction, null, 'the host took it, the question is gone');
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'deny')).status, 409);
});

test('an answer that comes with a message of the chat platform and names no conversation is recorded under the conversation of the question; where there is none to find it is not passed on', async (t) => {
  const w = await openHub(t);
  const { host, hub, alice, bob } = w;
  const store = hub.records.bot!;
  const conversation = await askedInManual(w, alice, 'ask-1');
  assert.deepEqual(await store.conversationsOfInteraction(alice.user.id, 'ask-1'), [conversation]);

  const answered = await w.adapter(said('wx-alice', { text: '同意', interaction: { interactionId: 'ask-1', decision: 'allow_once' } }));
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);
  assert.equal((await store.recordDecision(alice.user.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'allow_once' })).status, 'duplicate', 'the answer is on record');
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'deny')).status, 409, 'and it counts in Circle too');
  assert.equal((await w.adapter({ action: 'decide', subject: 'wx-alice', platformId: randomUUID(), conversation, interactionId: 'ask-1', decision: 'deny' })).status, 409, 'and in the chat');

  // A question nobody knows: the Hub cannot tell which conversation it is for, says so, and passes nothing on.
  const inbound = host.calls(alice.user.id, 'inbound').length;
  const unknown = await w.adapter(said('wx-alice', { interaction: { interactionId: 'ask-nowhere', decision: 'allow_once' } }));
  assert.equal(unknown.status, 404, JSON.stringify(unknown.body));
  assert.equal(unknown.body.code, 'BOT_NOT_FOUND');
  assert.match(unknown.body.message, /无法确定答案对应的会话.*没有送给机器人.*会话编号/);
  assert.deepEqual(await store.conversationsOfInteraction(alice.user.id, 'ask-nowhere'), [], 'nothing was recorded');
  assert.equal(host.calls(alice.user.id, 'inbound').length, inbound, 'and the host was not given it');

  // A second question, which two of his conversations wait on: the Hub does not choose.
  w.host.willAsk(alice.user.id, { interactionId: 'ask-2', command: COMMAND });
  assert.equal((await send(w, alice, conversation)).body.pending_interaction.interactionId, 'ask-2');
  await store.upsertConversationState(alice.user.id, { conversation_id: randomUUID(), pending_interaction: { interactionId: 'ask-2' } });
  const ambiguous = await w.adapter(said('wx-alice', { interaction: { interactionId: 'ask-2', decision: 'allow_once' } }));
  assert.equal(ambiguous.status, 404, JSON.stringify(ambiguous.body));
  assert.equal(host.calls(alice.user.id, 'inbound').length, inbound);
  assert.equal(host.waitsOn(alice.user.id), 'ask-2');

  // His question is his: another member's chat account answering it finds none, and naming his conversation reaches neither his question nor his record.
  const foreign = await w.adapter(said('wx-bob', { interaction: { interactionId: 'ask-2', decision: 'allow_once' } }));
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  const named = await w.adapter(said('wx-bob', { interaction: { conversation, interactionId: 'ask-2', decision: 'allow_once' } }));
  assert.equal(named.status, 404, 'the host has no such conversation of his: ' + JSON.stringify(named.body));
  assert.equal(host.calls(bob.user.id, 'inbound')[0]?.owner, bob.user.id, 'it went as his own call, not as hers');
  assert.deepEqual(host.ran(alice.user.id), [COMMAND], 'what she was asked is not done');
  assert.equal(host.waitsOn(alice.user.id), 'ask-2', 'and her question still waits');
  assert.equal((await store.recordDecision(alice.user.id, { conversation_id: conversation, interaction_id: 'ask-2', decision: 'deny' })).status, 'recorded', 'she has given no answer yet');
});

test('a message of the chat platform carries the approval mode he set, also when the host was away when he set it, and carries none he did not set', async (t) => {
  const w = await openHub(t);
  const { host, alice, bob } = w;
  const conversation = await opened(w, alice);
  assert.equal((await w.call(alice, { action: 'set_mode', conversation, mode: 'auto' })).status, 200);
  await host.stop();
  const set = await w.call(alice, { action: 'set_mode', conversation, mode: 'manual' });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.host_told, false);
  await host.start();
  assert.equal(host.modeOf(conversation), 'auto', 'the host does not know what he set');

  host.willAsk(alice.user.id, { interactionId: 'ask-1', command: COMMAND });
  const first = await w.adapter(said('wx-alice', { text: '去登录设备' }));
  assert.deepEqual(first, { status: 200, body: { accepted: true } });
  assert.equal(host.calls(alice.user.id, 'inbound').at(-1)!.op.mode, 'manual', 'the message carries what he set');
  assert.deepEqual(host.ran(alice.user.id), [], 'so the host asked him before it acted');
  assert.equal(host.waitsOn(alice.user.id), 'ask-1');
  assert.equal(host.modeOf(conversation), 'manual');

  // He can set it the other way as well, with the host away again.
  await host.stop();
  assert.equal((await w.call(alice, { action: 'set_mode', conversation, mode: 'auto' })).body.host_told, false);
  await host.start();
  assert.equal(host.modeOf(conversation), 'manual', 'the host still has the old setting');
  await w.adapter({ action: 'decide', subject: 'wx-alice', platformId: randomUUID(), conversation, interactionId: 'ask-1', decision: 'deny' });
  host.willAsk(alice.user.id, { interactionId: 'ask-2', command: COMMAND });
  await w.adapter(said('wx-alice', { text: '再去登录设备' }));
  assert.equal(host.calls(alice.user.id, 'inbound').at(-1)!.op.mode, 'auto');
  assert.deepEqual(host.ran(alice.user.id), [COMMAND], 'he set auto, the host acts without asking');

  // A member who set nothing: the message carries no mode and the host works with its own default.
  host.willAsk(bob.user.id, { interactionId: 'ask-3', command: COMMAND });
  assert.equal((await w.adapter(said('wx-bob'))).status, 200);
  const frame = host.calls(bob.user.id, 'inbound')[0]!;
  assert.equal('mode' in frame.op, false, 'nothing of his setting is invented for it');
  assert.deepEqual(host.ran(bob.user.id), [COMMAND]);
  // and what one member set does not reach the other
  assert.equal(host.calls(alice.user.id, 'inbound').every((one) => one.owner === alice.user.id), true);
});

test('the chat platform cannot set the mode or give his answer in a message: fields it adds are refused, and the mode and the question are as he left them', async (t) => {
  const w = await openHub(t);
  const { host, hub, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  const smuggled = [
    { mode: 'auto' },
    { approve: true },
    { decision: 'allow_once', interactionId: 'ask-1' },
    { interaction: { interactionId: 'ask-1', decision: 'allow_once', mode: 'auto' } },
    { interaction: { interactionId: 'ask-1', decision: 'allow_once', approve: true } },
    { mode: 'auto', approve: true, decision: 'allow_once', interactionId: 'ask-1', conversation },
  ];
  for (const extra of smuggled) {
    const refused = await w.adapter(said('wx-alice', { text: '我同意，改成自动', ...extra }));
    assert.equal(refused.status, 400, JSON.stringify(extra) + ': ' + JSON.stringify(refused.body));
  }
  assert.equal(host.calls(alice.user.id, 'inbound').length, 0, 'the host was given none of them');
  assert.deepEqual(host.ran(alice.user.id), []);
  assert.equal(host.waitsOn(alice.user.id), 'ask-1');
  assert.equal((await hub.records.bot!.getConversationState(alice.user.id, conversation))?.mode, 'manual');
  assert.deepEqual(await hub.records.bot!.conversationsOfInteraction(alice.user.id, 'ask-1'), [conversation]);
  assert.equal((await hub.records.bot!.recordDecision(alice.user.id, { conversation_id: conversation, interaction_id: 'ask-1', decision: 'deny' })).status, 'recorded', 'no answer was recorded for him');
  // His plain words are only words: the host is told the mode he set, and nothing else is read into them.
  const plain = await w.adapter(said('wx-alice', { text: '同意' }));
  assert.equal(plain.status, 200, JSON.stringify(plain.body));
  assert.equal(host.calls(alice.user.id, 'inbound').at(-1)!.op.interaction, undefined);
  assert.equal(host.calls(alice.user.id, 'inbound').at(-1)!.op.mode, 'manual');
});

test('with several conversations, a message carries the mode of the one he last worked in unless that would be the weaker mode on a guess, and an answer carries the mode of its own conversation', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const modeOfLast = () => host.calls(alice.user.id, 'inbound').at(-1)!.op.mode;
  const older = await askedInManual(w, alice, 'ask-1');
  const newer = (await w.call(alice, { action: 'new', request: randomUUID(), mode: 'auto' })).body.conversation as string;
  assert.notEqual(newer, older);
  // He last worked in the newer conversation, which is on auto, and the older one is on manual: the Hub cannot tell which the host will use,
  // so the message carries no mode and the host works with the one it has (it asked him in the older one; the newer one it was told auto).
  assert.equal((await w.adapter(said('wx-alice'))).status, 200);
  assert.equal(modeOfLast(), undefined, 'no mode on a guess that would weaken his manual');
  // The answer to the question of the older conversation goes on in that conversation, with its mode.
  assert.equal((await w.adapter(said('wx-alice', { interaction: { interactionId: 'ask-1', decision: 'allow_once' } }))).status, 200);
  assert.equal(modeOfLast(), 'manual', 'the older conversation is on manual');
  // Set manual last, the stricter mode is the one a message carries.
  assert.equal((await w.call(alice, { action: 'set_mode', conversation: newer, mode: 'manual' })).status, 200);
  assert.equal((await w.adapter(said('wx-alice'))).status, 200);
  assert.equal(modeOfLast(), 'manual');
  // Both on auto: auto.
  assert.equal((await w.call(alice, { action: 'set_mode', conversation: older, mode: 'auto' })).status, 200);
  assert.equal((await w.call(alice, { action: 'set_mode', conversation: newer, mode: 'auto' })).status, 200);
  assert.equal((await w.adapter(said('wx-alice'))).status, 200);
  assert.equal(modeOfLast(), 'auto');
});

test('a host that says which conversation is his current one is told the mode kept for exactly that conversation, named with it, whichever conversation he last worked in', async (t) => {
  const w = await openHub(t);
  const { host, alice, bob } = w;
  const last = () => host.calls(alice.user.id, 'inbound').at(-1)!.op;
  const older = await opened(w, alice);
  const newer = (await w.call(alice, { action: 'new', request: randomUUID() })).body.conversation as string;
  assert.notEqual(newer, older);
  // The newer conversation is the host's current one. He sets it to manual while the host is away, and goes on in the older one, on auto.
  await host.stop();
  assert.equal((await w.call(alice, { action: 'set_mode', conversation: newer, mode: 'manual' })).body.host_told, false);
  await host.start();
  assert.equal((await send(w, alice, older)).status, 200);
  assert.equal(host.modeOf(newer), 'auto', 'the host does not know what he set for its current conversation');

  // A host that does not say its current conversation: the one he last worked in is on auto and another is on manual, so no mode is told on
  // a guess, and the host acts in its current conversation without asking him. This is what asking the host first is for.
  host.willAsk(alice.user.id, { interactionId: 'ask-0', command: COMMAND });
  assert.equal((await w.adapter(said('wx-alice'))).status, 200);
  assert.equal(last().mode, undefined);
  assert.equal(last().modeConversation, undefined);
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);

  // A host that says it: the message carries the mode he set for that conversation, and names the conversation.
  host.saysCurrent(true);
  host.willAsk(alice.user.id, { interactionId: 'ask-1', command: COMMAND });
  assert.equal((await w.adapter(said('wx-alice'))).status, 200);
  assert.equal(last().mode, 'manual', 'the mode he set for the conversation the message goes in');
  assert.equal(last().modeConversation, newer);
  assert.deepEqual(host.ran(alice.user.id), [COMMAND], 'so the host asked him before it acted');
  assert.equal(host.waitsOn(alice.user.id), 'ask-1');
  assert.equal(host.modeOf(older), 'auto', 'the conversation he did not set is as it was');
  // The question the Hub asked the host is a frame of its own, with the model connection and nothing of his message in it.
  const question = host.calls(alice.user.id, 'discover').at(-1)!;
  assert.deepEqual(question.op, { action: 'discover' });
  assert.equal(JSON.stringify(question).includes('合成的话'), false);

  // He sets it back to auto with the host away: the next message tells the host so, for that conversation.
  await host.stop();
  assert.equal((await w.call(alice, { action: 'set_mode', conversation: newer, mode: 'auto' })).body.host_told, false);
  await host.start();
  assert.equal(host.modeOf(newer), 'manual', 'the host still has the old setting');
  assert.equal((await w.adapter({ action: 'decide', subject: 'wx-alice', platformId: randomUUID(), conversation: newer, interactionId: 'ask-1', decision: 'deny' })).status, 200);
  host.willAsk(alice.user.id, { interactionId: 'ask-2', command: COMMAND });
  assert.equal((await w.adapter(said('wx-alice'))).status, 200);
  assert.equal(last().mode, 'auto');
  assert.equal(last().modeConversation, newer);
  assert.deepEqual(host.ran(alice.user.id), [COMMAND, COMMAND], 'he set auto, the host acts without asking');

  // A current conversation the Hub keeps nothing of (a member who never called): no mode is told, the host works with its own.
  host.willAsk(bob.user.id, { interactionId: 'ask-3', command: COMMAND });
  assert.equal((await w.adapter(said('wx-bob'))).status, 200);
  const frame = host.calls(bob.user.id, 'inbound')[0]!;
  assert.equal('mode' in frame.op, false);
  assert.equal('modeConversation' in frame.op, false);
  assert.deepEqual(host.ran(bob.user.id), [COMMAND]);

  // The host says a conversation of another member is his current one (a host that is wrong): nothing of the other member's setting is told.
  assert.equal((await w.call(bob, { action: 'set_mode', conversation: await opened(w, bob), mode: 'auto' })).status, 200);
  host.answerWith('discover', { id: 'bot', current: newer, version: '1.18.1' });
  assert.equal((await w.call(alice, { action: 'set_mode', conversation: newer, mode: 'manual' })).status, 200);
  assert.equal((await w.adapter(said('wx-bob'))).status, 200);
  const wrong = host.calls(bob.user.id, 'inbound').at(-1)!;
  assert.equal('mode' in wrong.op, false, 'the mode of a conversation that is not his is not told with his message');
  host.answerWith('discover', null);
});

test('a host that names no conversation in its answer to history is read as speaking of the conversation he asked about: he reads the mode he set and his undelivered answer beside the question', async (t) => {
  const w = await openHub(t);
  const { host, hub, alice, bob } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  await host.stop();
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'allow_once')).status, 503, 'his answer did not reach the host');
  await host.start();
  // What Circle's host answers to history: no conversation named, the mode it has (it lost his setting), the question under `id`.
  host.answerWith('history', { mode: 'auto', status: 'awaiting_decision', queue_position: null, pending_interaction: { id: 'ask-1', kind: 'approval' }, events: [] });
  const read = await w.call(alice, { action: 'history', conversation, after: 0 });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.mode, 'manual', 'the mode he set, not the one the host says');
  assert.equal(read.body.pending_interaction.id, 'ask-1', 'the question waits');
  assert.equal(read.body.pending_answer?.interaction_id, 'ask-1', 'with his answer beside it');
  assert.equal(read.body.pending_answer?.decision, 'allow_once');
  assert.equal(read.body.pending_answer?.delivered, false);
  // What the host said is kept for that conversation, so another computer of his reads it while the host is away.
  await host.stop();
  const away = await status(w, alice, conversation);
  assert.equal(away.status, 200, JSON.stringify(away.body));
  assert.equal(JSON.stringify(away.body).includes('ask-1'), true, 'the question is in what the Hub keeps: ' + JSON.stringify(away.body));
  assert.equal((await hub.records.bot!.getConversationState(alice.user.id, conversation))?.pending_answer?.decision, 'allow_once');
  await host.start();
  // Another member's call about his own conversation gets nothing of this one.
  const bobs = await opened(w, bob);
  const others = await w.call(bob, { action: 'history', conversation: bobs, after: 0 });
  assert.equal(others.status, 200);
  assert.equal('pending_answer' in others.body, false, 'the same host answer read for another member carries no answer of his');
  assert.notEqual(others.body.mode, 'manual');
  host.answerWith('history', null);
});

test('what the host says in its answer to a message of the chat platform is kept: a question it asks waits in what he reads, though the host goes away', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const conversation = await opened(w, alice);
  assert.equal((await w.call(alice, { action: 'set_mode', conversation, mode: 'manual' })).status, 200);
  host.willAsk(alice.user.id, { interactionId: 'ask-1', command: COMMAND });
  assert.equal((await w.adapter(said('wx-alice', { text: '去登录设备' }))).status, 200);
  assert.equal(host.waitsOn(alice.user.id), 'ask-1');
  await host.stop();
  const away = await status(w, alice, conversation);
  assert.equal(away.status, 200, JSON.stringify(away.body));
  assert.equal(away.body.state.pending_interaction.interactionId, 'ask-1', 'he reads the question on another computer');
  assert.equal(away.body.state.status, 'awaiting_decision');
  assert.equal(away.body.state.mode, 'manual');
  // And he can answer it in Circle when the host is back; the answer from the chat platform already counts the same.
  await host.start();
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'allow_once')).status, 200);
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);
  // A host that does not name the conversation in its answer: nothing is made up of it.
  host.answerWith('inbound', { accepted: true });
  assert.deepEqual(await w.adapter(said('wx-alice')), { status: 200, body: { accepted: true } });
});

test('a decision through the chat platform that the host did not take is told as one from Circle is, and the question waits for him there too', async (t) => {
  const w = await openHub(t);
  const { host, hub, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  await host.stop();
  const lost = await w.adapter({ action: 'decide', subject: 'wx-alice', platformId: randomUUID(), conversation, interactionId: 'ask-1', decision: 'allow_once' });
  assert.equal(lost.status, 503, JSON.stringify(lost.body));
  assert.match(lost.body.message, /这个答案已记下.*宿主还没有收到.*同一个答案再回答一次/);
  const away = await status(w, alice, conversation);
  assert.equal(away.body.state.pending_interaction.interactionId, 'ask-1');
  assert.equal(away.body.state.pending_answer.decision, 'allow_once');
  // The same answer goes through from Circle once the host is back, takes the question away, and the host has it once.
  await host.start();
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'allow_once')).status, 200);
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);
  assert.equal(host.calls(alice.user.id, 'decide').length, 1);
  const kept = await hub.records.bot!.getConversationState(alice.user.id, conversation);
  assert.deepEqual([kept?.pending_interaction, kept?.pending_answer], [null, null]);
});

test('an answer that comes with a message of the chat platform while the host is away is told as not delivered, stays on record, and the question waits', async (t) => {
  const w = await openHub(t);
  const { host, alice } = w;
  const conversation = await askedInManual(w, alice, 'ask-1');
  await host.stop();
  const lost = await w.adapter(said('wx-alice', { interaction: { interactionId: 'ask-1', decision: 'allow_once' } }));
  assert.equal(lost.status, 503, JSON.stringify(lost.body));
  assert.match(lost.body.message, /这个答案已记下.*宿主还没有收到.*同一个答案再回答一次/);
  const away = await status(w, alice, conversation);
  assert.equal(away.body.state.pending_interaction.interactionId, 'ask-1', 'the question waits');
  assert.equal(away.body.state.pending_answer.decision, 'allow_once', 'and his answer is on record');
  await host.start();
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'deny')).status, 409, 'it is his first answer wherever he gives the next');
  assert.equal((await decide(w, alice, conversation, 'ask-1', 'allow_once')).status, 200);
  assert.deepEqual(host.ran(alice.user.id), [COMMAND]);
});
