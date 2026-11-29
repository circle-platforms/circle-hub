// What the story tests of steps 18 and 19 need beyond support/bot.ts: the Hub's doors for a member's conversations kept on the Hub
// (GET/PUT/DELETE /api/bot/v1/sessions, the shares under /api/bot/v1/sessions/shares), a Hub that stops and starts again over the same
// data, and richer stand-ins for the two programs on the other side of the Hub: the bot host (Circle's side, on the Hub's machine) and
// the chat platform's adapter. Every call that depends on an interface of the Hub is here, so that when an interface changes only this
// file changes and the cases keep reading as the owner wrote them.
//
// Nothing here imports a module that exists on one version of the Hub only: the doors are reached over HTTP, and a version of the Hub that
// lacks one makes the test that needs it fail with a sentence that says what is missing (needDoor, needCapability).
//
// Where the stand-ins take their shapes (the Hub's side of every wire; nothing is read from Circle's code):
//   - a member's synced conversation and the envelope it is kept in: BotSessionSyncEntry and EncryptedBlob of contracts/src/bot.ts,
//     and the routes of hub/server/bot-sync.ts; a share: SharedSessionSnapshot of contracts/src/bot.ts;
//   - the host: the frames the Hub hands over on <data root>/bot-runtime/host.sock are built in hub/server/personal-bot.ts (handleBot,
//     handleChannelInbound, handleChannelNext): { owner, op, version?, config, configVersion, route?, workspace?, limits?, mcpDelegation?,
//     memberSecrets? }; the operations are ChatOperationV2 of contracts/src/bot.ts; what the host answers to "send", "inbound" and
//     "decide" is read there too (conversation, mode, status, queue_position and pending_interaction are the fields the Hub keeps);
//     what the host gives "claim" is deliverySchema of the same file; where a member's files land is deliverFileToWorkspace of
//     hub/server/bot-files.ts (<workspace>/inbox/<first 16 hex of the sha256>_<name>);
//   - the adapter: channelInput of hub/server/personal-bot.ts (authorize, inbound, decide, next, receipt).
// The one rule of the host that is not a wire shape is the reason a route exists at all: when a frame names the member's chat
// account (route.subject), what the host says in his conversation is also queued for that account, except the words he said there
// himself. Every name is invented and every address is loopback or 192.0.2.0/24.
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { HubApp } from '../../../hub/server/api.ts';
import { createApp } from '../../../hub/server/app.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { botCall, channelCall, discover, startChannelAdapter, type BotAnswer, type BotHost, type ChannelAdapter, type HostFrame, type HostMessage, type HostReply } from './bot.ts';
import { openStoryHub, type StoryHub } from './story-hub.ts';

type Closing = { after(fn: () => Promise<void>): void };

// ---------------------------------------------------------------- calls to the Hub's doors

export interface Told {
  status: number;
  /** The JSON the Hub answered (null when it was not JSON). */
  body: any;
  text: string;
  /** What a person reads when the Hub refuses: the message of the answer. */
  said: string;
}

async function toldOf(response: Response): Promise<Told> {
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: response.status, body, text, said: typeof body?.message === 'string' ? body.message : text };
}

/** One call a computer of the member makes to a door of the Hub, with this access token. */
export async function hubCall(story: StoryHub, token: string, method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<Told> {
  return toldOf(await fetch(story.hub.url + path, {
    method,
    headers: { authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}

/** Fails, with a sentence that says what this version of the Hub lacks, when a door is not there. */
export async function needDoor(story: StoryHub, token: string, door: 'sessions' | 'shares'): Promise<void> {
  const path = door === 'sessions' ? '/api/bot/v1/sessions' : '/api/bot/v1/sessions/shares';
  const probe = await hubCall(story, token, 'GET', path);
  if (probe.status !== 200 || !Array.isArray(probe.body?.[door])) {
    throw new Error(
      (door === 'sessions' ? '这个版本的 Hub 没有同步会话的入口' : '这个版本的 Hub 没有分享会话的入口') + '：GET ' + path + ' 得到 ' + probe.status + '，' + probe.said.slice(0, 160),
    );
  }
}

/** What the bot door of the Hub lists in its answer to "discover" when it can do something, and what that something is called here. */
const CAPABILITIES = {
  decide: '回答机器人的审批和提问',
  queue_status: '查看机器人会话的状态',
  mode_switch: '把机器人的审批改成手动',
  sessions: '列出机器人的会话',
} as const;

/** Fails, with a sentence of its own, when the bot door of this Hub does not say it can do what a test needs. */
export async function needCapability(story: StoryHub, token: string, capability: keyof typeof CAPABILITIES): Promise<void> {
  const found = await discover(story, token);
  const listed = found.body?.capabilities;
  if (!Array.isArray(listed) || !listed.includes(capability)) {
    throw new Error('这个版本的 Hub 没有「' + CAPABILITIES[capability] + '」的入口：打开机器人的回答里没有说明它能做「' + capability + '」，得到 ' + found.status + '，' + found.text.slice(0, 200));
  }
}

// ---------------------------------------------------------------- what the bot door does besides chatting (ChatOperationV2 of contracts/src/bot.ts)

/** He switches the approval of his conversation between automatic and manual (the setting of the bot page). */
export const setApprovalMode = (story: StoryHub, token: string, conversation: string, mode: 'auto' | 'manual'): Promise<BotAnswer> => botCall(story, token, { action: 'set_mode', conversation, mode });

/** He answers what the bot asked (approve it once, approve it for the conversation, or refuse), on whichever computer he is. */
export const answerBot = (story: StoryHub, token: string, conversation: string, interactionId: string, decision: 'allow_once' | 'allow_session' | 'deny'): Promise<BotAnswer> =>
  botCall(story, token, { action: 'decide', conversation, interactionId, decision });

/** He asks in what state a conversation is (what it waits for, where it is in the queue). */
export const botState = (story: StoryHub, token: string, conversation: string): Promise<BotAnswer> => botCall(story, token, { action: 'queue_status', conversation });

/** He asks for the list of his conversations with the bot. */
export const botConversations = (story: StoryHub, token: string): Promise<BotAnswer> => botCall(story, token, { action: 'list_conversations' });

/** Whether the Hub answers at all (its health address); false while its machine is down. */
export async function hubAnswers(story: StoryHub): Promise<boolean> {
  try {
    return (await fetch(story.hub.url + '/healthz')).status === 200;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- the member's key, and what is kept on the Hub of a session

/** What the member's computers hold and the Hub never does: the key a session is encrypted with. How a new computer gets it is not on the goal page, and not tested. */
export interface MemberKey {
  kid: string;
  key: Buffer;
}

export function memberKey(label: string): MemberKey {
  const digest = createHash('sha256').update('synthetic member key ' + label).digest();
  return { kid: 'k-' + digest.toString('hex').slice(0, 12), key: digest };
}

export interface Envelope {
  schema: 'encrypted-blob@1';
  alg: 'A256GCM';
  kid: string;
  iv: string;
  tag: string;
  aad: string;
  ciphertext: string;
}

export function seal(key: MemberKey, aad: string, plain: unknown): Envelope {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key.key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
  return { schema: 'encrypted-blob@1', alg: 'A256GCM', kid: key.kid, iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), aad, ciphertext: ciphertext.toString('base64url') };
}

/** Decrypts an envelope with the key; throws when it was not encrypted with this key. */
export function unseal(key: MemberKey, envelope: Envelope): PlainSession {
  const decipher = createDecipheriv('aes-256-gcm', key.key, Buffer.from(envelope.iv, 'base64url'));
  decipher.setAAD(Buffer.from(envelope.aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString('utf8')) as PlainSession;
}

/** What the Hub is told of a mind map instead of its name: a keyed digest only the member's computers can make, to find the sessions of one mind map. */
export function blindTag(key: MemberKey, mindmap: string): string {
  return createHmac('sha256', key.key).update('mindmap:' + mindmap).digest('hex');
}

export interface PlainSession {
  title: string;
  device: string;
  mindmaps: string[];
  messages: Array<{ role: 'user' | 'assistant' | 'notice'; text: string }>;
  toolResults: string[];
}

export interface SyncEntry {
  schema: 'bot-session-sync@1';
  sessionId: string;
  seq: number;
  origin: 'bot' | 'local';
  originDeviceLabel: string;
  blindMindmapTags: string[];
  startedAt: string;
  updatedAt: string;
  ciphertextEnvelope: Envelope;
}

export interface MadeSession {
  entry: SyncEntry;
  plain: PlainSession;
}

export interface SessionInput {
  id?: string;
  origin: 'bot' | 'local';
  /** The computer it was made on, as that computer calls itself. */
  device: string;
  mindmaps?: string[];
  /** When it was last said in (ISO, UTC). */
  at: string;
  seq?: number;
  /** The blind tags the Hub is told instead of the mind maps' names (default: made from the names with the member's key). */
  tags?: string[];
  /** Words only this session has (so that a place that must not hold them can be searched for them). */
  words?: string;
  /** More messages and bytes, for a long session. */
  extraMessages?: number;
  paddingBytes?: number;
}

/** A session as one of the member's computers builds it before it syncs: the record encrypted with the member's key, a few plain facts beside it. */
export function makeSession(key: MemberKey, owner: TestUser, input: SessionInput): MadeSession {
  const sessionId = input.id ?? 'session-' + randomUUID();
  const mindmaps = input.mindmaps ?? [];
  const words = input.words ?? 'synthetic-words-' + randomBytes(5).toString('hex');
  const messages: PlainSession['messages'] = [
    { role: 'user', text: '帮我编译这张脑图：' + (mindmaps.join('、') || '没有指定') + '。' + words },
    { role: 'assistant', text: '好，开始读脑图。' + words },
    { role: 'notice', text: '进度：第 1 步完成' },
    { role: 'assistant', text: '编译完成，结果在 ' + sessionId + '。' + words },
  ];
  for (let index = 0; index < (input.extraMessages ?? 0); index++) messages.push({ role: index % 2 === 0 ? 'user' : 'assistant', text: '第 ' + (index + 5) + ' 句：' + words + ' ' + 'x'.repeat(60) });
  const plain: PlainSession = {
    title: '编译 ' + (mindmaps.join('、') || '脑图') + '（' + input.device + '）',
    device: input.device,
    mindmaps,
    messages,
    toolResults: ['synthetic tool result ' + words + (input.paddingBytes === undefined ? '' : ' ' + 'y'.repeat(input.paddingBytes))],
  };
  const updatedAt = new Date(input.at).toISOString();
  const startedAt = new Date(Date.parse(updatedAt) - 3600_000).toISOString();
  const seq = input.seq ?? 1;
  return {
    plain,
    entry: {
      schema: 'bot-session-sync@1',
      sessionId,
      seq,
      origin: input.origin,
      originDeviceLabel: input.device,
      blindMindmapTags: input.tags ?? mindmaps.map((name) => blindTag(key, name)),
      startedAt,
      updatedAt,
      ciphertextEnvelope: seal(key, owner.user.id + ':session:' + sessionId + ':' + seq, plain),
    },
  };
}

const sessionPath = (id: string): string => '/api/bot/v1/sessions/' + encodeURIComponent(id);

/** A computer syncs a session to the Hub. */
export const syncSession = (story: StoryHub, token: string, made: Pick<MadeSession, 'entry'>): Promise<Told> => hubCall(story, token, 'PUT', sessionPath(made.entry.sessionId), made.entry);
/** The list of the member's own sessions, with the filters the door has (from, to, mindmap_tag, origin, limit). */
export function listSessions(story: StoryHub, token: string, filters: Record<string, string> = {}): Promise<Told> {
  const query = new URLSearchParams(filters).toString();
  return hubCall(story, token, 'GET', '/api/bot/v1/sessions' + (query === '' ? '' : '?' + query));
}
export const readSession = (story: StoryHub, token: string, id: string): Promise<Told> => hubCall(story, token, 'GET', sessionPath(id));
export const deleteSession = (story: StoryHub, token: string, id: string): Promise<Told> => hubCall(story, token, 'DELETE', sessionPath(id));

/** The ids of the sessions in a list answer. */
export const idsOf = (listed: Told): string[] => (Array.isArray(listed.body?.sessions) ? (listed.body.sessions as SyncEntry[]).map((entry) => entry.sessionId) : []);

/**
 * Every session a computer can reach through the list, as the door gives it: one answer holds the newest sessions and at most
 * `limit` of them (the door takes 1 to 200), and the list can be narrowed to a time. The computer asks for the most the door gives,
 * and while an answer is full asks again for the sessions up to the oldest time it has got (the end of the time is part of it, so
 * sessions with the same time are not lost), until an answer brings nothing new. `answers` is how many answers it took.
 */
export async function listEverySession(story: StoryHub, token: string, limit = 200): Promise<{ entries: SyncEntry[]; answers: number; first: Told }> {
  const found = new Map<string, SyncEntry>();
  let first: Told | null = null;
  let to: string | undefined;
  let answers = 0;
  for (; answers < 100; ) {
    const told = await listSessions(story, token, { limit: String(limit), ...(to === undefined ? {} : { to }) });
    answers += 1;
    first ??= told;
    if (told.status !== 200) throw new Error('新电脑列会话得到 ' + told.status + '：' + told.said.slice(0, 200));
    const entries = (Array.isArray(told.body?.sessions) ? told.body.sessions : []) as SyncEntry[];
    const known = found.size;
    for (const entry of entries) found.set(entry.sessionId, entry);
    if (entries.length < limit || found.size === known) break;
    to = entries.map((entry) => entry.updatedAt).sort()[0];
  }
  return { entries: [...found.values()], answers, first: first! };
}

// ---------------------------------------------------------------- sharing a session with a colleague

export interface ShareInput {
  shareId?: string;
  sourceSessionId: string;
  audience: 'team' | 'user';
  recipient?: string;
  title: string;
  mindmapId?: string;
  messages: Array<{ role: 'user' | 'assistant' | 'notice'; text: string }>;
  [more: string]: unknown;
}

const sharePath = (id: string): string => '/api/bot/v1/sessions/shares/' + encodeURIComponent(id);

export const shareSession = (story: StoryHub, token: string, input: ShareInput): Promise<Told> => hubCall(story, token, 'POST', '/api/bot/v1/sessions/shares', input);
export const listShares = (story: StoryHub, token: string): Promise<Told> => hubCall(story, token, 'GET', '/api/bot/v1/sessions/shares');
export const readShare = (story: StoryHub, token: string, id: string): Promise<Told> => hubCall(story, token, 'GET', sharePath(id));
export const takeBackShare = (story: StoryHub, token: string, id: string): Promise<Told> => hubCall(story, token, 'DELETE', sharePath(id));
/** The ids of the shares in a list answer. */
export const shareIdsOf = (listed: Told): string[] => (Array.isArray(listed.body?.shares) ? (listed.body.shares as Array<{ shareId: string }>).map((share) => share.shareId) : []);

// ---------------------------------------------------------------- the Hub's machine stops and starts again

/** The Hub's machine goes down: its listener is gone, what it keeps (the database, the data root) stays. */
export async function stopHub(story: StoryHub): Promise<void> {
  await story.hub.app.close();
}

/** The Hub's machine comes back over the same database and data root: a new listener on a new port. Returns the scene as it is reached now. */
export async function startHub(t: Closing, story: StoryHub): Promise<StoryHub> {
  const app: HubApp = createApp(story.hub.deps, { codeRoot: story.hub.records.dataDir, log: (line) => void story.hub.logs.push(line), closeTimeoutMs: 5000 });
  const info = await app.listen();
  t.after(() => app.close());
  return { ...story, hub: { ...story.hub, app, url: info.url, port: info.port, mcpUrl: info.url + '/mcp' } };
}

// ---------------------------------------------------------------- the bot host, richer than the one in support/bot.ts

export interface Delivery {
  id: string;
  owner: string;
  subject: string;
  receipt: string;
  role: 'user' | 'assistant' | 'notice';
  code?: string;
  text: string;
}

export interface Pending {
  conversation: string;
  interactionId: string;
  command: string;
}

/** The frame as the Hub builds it, with the fields the story's cases look at. */
export interface Handed extends HostFrame {
  workspace?: string;
  limits?: { concurrencyLimit?: number };
  mcpDelegation?: { token?: string };
}

export interface SessionHost extends BotHost {
  /** The frames of this conversation's owner as the Hub builds them, in order. */
  handed(action?: string): Handed[];
  /** The commands the host ran for a member after he agreed (or while he let it, on auto), in order. */
  ran(owner: string): string[];
  /** What the host waits for the member to agree to: the command and the question it put; null when it waits for nothing. */
  pending(owner: string): Pending | null;
  /** The next message of this member (while his conversation is on manual) makes the host stop and ask whether it may run this command. */
  mustAsk(owner: string, ask: { interactionId: string; command: string }): void;
  /** What the host found of the files the Hub handed it, read from the member's workspace (what the Hub says is there, not what the host was told). */
  received(owner: string): Array<{ name: string; sha256: string; bytes: Buffer }>;
  /** What the adapter said of each delivery it was given. */
  receipts(): Array<{ receipt: string; state: string }>;
  /** The host addresses something to a chat account itself (it may be the wrong one: the Hub checks the account is the owner's). */
  address(delivery: Omit<Delivery, 'id' | 'receipt'>): Delivery;
}

interface Conv {
  id: string;
  seq: number;
  mode: 'auto' | 'manual';
  messages: HostMessage[];
  requests: Map<string, unknown>;
  pending: (Pending & { decided?: { decision: string; reply: unknown } }) | null;
  decided: Map<string, { decision: string; reply: unknown }>;
}

const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');

async function readJson(request: IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

function answerWith(response: ServerResponse, reply: HostReply): void {
  response.statusCode = reply.status ?? 200;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(reply.body));
}

/** Starts the stand-in bot host on the socket the Hub hands the real one its work over; closed when the test ends. */
export async function startSessionHost(story: StoryHub, t?: Closing): Promise<SessionHost> {
  const folder = join(story.hub.records.dataDir, 'bot-runtime');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  const socket = join(folder, 'host.sock');
  const frames: Handed[] = [];
  const members = new Map<string, { current: string; conversations: Map<string, Conv> }>();
  const subjects = new Map<string, string>();
  const asks = new Map<string, { interactionId: string; command: string }>();
  const executed = new Map<string, string[]>();
  const found = new Map<string, Array<{ name: string; sha256: string; bytes: Buffer }>>();
  const outbox: Delivery[] = [];
  const acknowledged: Array<{ receipt: string; state: string }> = [];
  const overrides = new Map<string, HostReply | ((frame: HostFrame) => HostReply)>();
  let gate: { arrived: PromiseWithResolvers<void>; finished: PromiseWithResolvers<void>; released: PromiseWithResolvers<void> } | null = null;
  let cancelled = 0;

  const fresh = (): Conv => ({ id: randomUUID(), seq: 0, mode: 'auto', messages: [], requests: new Map(), pending: null, decided: new Map() });
  const member = (owner: string) => {
    let found = members.get(owner);
    if (found === undefined) {
      const first = fresh();
      found = { current: first.id, conversations: new Map([[first.id, first]]) };
      members.set(owner, found);
    }
    return found;
  };
  const current = (owner: string): Conv => member(owner).conversations.get(member(owner).current)!;
  const known = (owner: string, id: unknown): Conv | undefined => (typeof id === 'string' ? member(owner).conversations.get(id) : undefined);

  /** What the host says in a conversation; and, when it knows the member's chat account, to that account too (but not his own words said there). */
  function append(owner: string, conv: Conv, role: HostMessage['role'], text: string, via: HostMessage['via'], extra: { code?: string; replyTo?: string } = {}): HostMessage {
    conv.seq += 1;
    const message: HostMessage = { seq: conv.seq, id: randomUUID(), role, text, via, ...(extra.replyTo === undefined ? {} : { replyTo: extra.replyTo }) };
    conv.messages.push(message);
    const subject = subjects.get(owner);
    if (subject !== undefined && !(role === 'user' && via === 'channel')) {
      outbox.push({ id: randomUUID(), owner, subject, receipt: randomUUID(), role, ...(extra.code === undefined ? {} : { code: extra.code }), text });
    }
    return message;
  }

  /** What the Hub put into the member's workspace for the files of this message, read the way a program on the Hub's machine reads it. */
  async function readFiles(frame: Handed): Promise<void> {
    const files = (frame.op.files as Array<{ sha256: string; name: string; size: number }> | undefined) ?? [];
    if (files.length === 0 || typeof frame.workspace !== 'string') return;
    const inbox = join(frame.workspace, 'inbox');
    const names = await readdir(inbox).catch(() => [] as string[]);
    for (const file of files) {
      const name = names.find((candidate) => candidate.startsWith(file.sha256.slice(0, 16) + '_'));
      if (name === undefined) continue;
      const bytes = await readFile(join(inbox, name));
      if (sha256(bytes) !== file.sha256) continue;
      const list = found.get(frame.owner) ?? [];
      list.push({ name: file.name, sha256: file.sha256, bytes });
      found.set(frame.owner, list);
    }
  }

  function run(owner: string, command: string): void {
    executed.set(owner, [...(executed.get(owner) ?? []), command]);
  }

  async function answer(frame: Handed): Promise<HostReply> {
    const action = frame.op.action;
    const wanted = overrides.get(action);
    if (wanted !== undefined) return typeof wanted === 'function' ? wanted(frame) : wanted;
    // The Hub's own questions. "working" is the one it asks before it takes a bot away from a member (hub/server/bot-running.ts) and on
    // its renewal timer (hub/server/bot-renewal.ts): this host answers it the way the real one does and works for nobody.
    if (frame.owner === '_hub') return { body: action === 'working' ? { members: [] } : { ok: true } };
    if (frame.owner === 'channel') {
      if (action === 'claim') {
        const next = outbox.shift();
        return { body: { delivery: next ?? null } };
      }
      if (action === 'receipt') {
        acknowledged.push({ receipt: String(frame.op.receipt), state: String(frame.op.state) });
        return { body: {} };
      }
      return { body: { ok: true } };
    }
    if (frame.config === null || frame.config === undefined) return { status: 503, body: { code: 'bot_not_enabled', message: 'the host has no model connection' } };
    if (typeof frame.route?.subject === 'string' && frame.route.subject !== '') subjects.set(frame.owner, frame.route.subject);
    else if (frame.route !== undefined) subjects.delete(frame.owner);
    const missing: HostReply = { status: 404, body: { code: 'not_found', message: 'no such conversation' } };
    const owner = frame.owner;
    switch (action) {
      case 'test':
        return { body: { tested: true } };
      case 'discover':
        return { body: { conversation: current(owner).id, last: current(owner).seq } };
      case 'list_conversations':
        return { body: { conversations: [...member(owner).conversations.values()].map((conv) => ({ conversation_id: conv.id, mode: conv.mode, status: conv.pending === null ? 'idle' : 'awaiting_decision', messages: conv.messages.length })) } };
      case 'queue_status': {
        const conv = frame.op.conversation === undefined ? current(owner) : known(owner, frame.op.conversation);
        if (conv === undefined) return missing;
        return { body: { conversation: conv.id, status: conv.pending === null ? 'idle' : 'awaiting_decision', queue_position: null } };
      }
      case 'set_mode': {
        const conv = known(owner, frame.op.conversation);
        if (conv === undefined) return missing;
        conv.mode = frame.op.mode === 'manual' ? 'manual' : 'auto';
        return { body: { conversation: conv.id, mode: conv.mode } };
      }
      case 'history': {
        const conv = known(owner, frame.op.conversation);
        if (conv === undefined) return missing;
        const after = Number(frame.op.after ?? 0);
        return { body: { conversation: conv.id, messages: conv.messages.filter((message) => message.seq > after), last: conv.seq } };
      }
      case 'new': {
        const next = fresh();
        if (frame.op.mode === 'manual') next.mode = 'manual';
        const state = member(owner);
        state.conversations.set(next.id, next);
        state.current = next.id;
        return { body: { conversation: next.id } };
      }
      case 'stop': {
        const conv = known(owner, frame.op.conversation);
        if (conv === undefined) return missing;
        append(owner, conv, 'notice', '已停止', 'host');
        return { body: { stopped: true, conversation: conv.id } };
      }
      case 'send':
      case 'inbound': {
        const conv = action === 'send' ? known(owner, frame.op.conversation) : current(owner);
        if (conv === undefined) return missing;
        const request = String(frame.op.request);
        if (conv.requests.has(request)) return { body: conv.requests.get(request) };
        if (frame.op.mode === 'manual' || frame.op.mode === 'auto') conv.mode = frame.op.mode;
        await readFiles(frame);
        const via = action === 'send' ? 'circle' : 'channel';
        const said = append(owner, conv, 'user', String(frame.op.text ?? ''), via, typeof frame.op.replyTo === 'string' ? { replyTo: frame.op.replyTo } : {});
        const held = gate;
        gate = null;
        if (held !== null) {
          held.arrived.resolve();
          await held.released.promise;
        }
        const ask = asks.get(owner);
        let done: Record<string, unknown>;
        if (ask !== undefined && conv.mode === 'manual') {
          asks.delete(owner);
          conv.pending = { conversation: conv.id, interactionId: ask.interactionId, command: ask.command };
          append(owner, conv, 'assistant', '要执行命令「' + ask.command + '」，需要你同意。回复「同意」或「不同意」。', 'host', { code: 'approval_required' });
          done = { accepted: true, seq: said.seq, conversation: conv.id, status: 'awaiting_decision', pending_interaction: { id: ask.interactionId, kind: 'approval', command: ask.command } };
        } else {
          if (ask !== undefined) {
            asks.delete(owner);
            run(owner, ask.command);
          }
          append(owner, conv, 'assistant', '合成回答：' + String(frame.op.text ?? ''), 'host');
          done = { accepted: true, seq: said.seq };
        }
        conv.requests.set(request, done);
        held?.finished.resolve();
        return { body: done };
      }
      case 'decide': {
        const conv = known(owner, frame.op.conversation);
        if (conv === undefined) return missing;
        const key = String(frame.op.interactionId);
        const earlier = conv.decided.get(key);
        if (earlier !== undefined) return earlier.decision === frame.op.decision ? { body: earlier.reply } : { status: 409, body: { code: 'conflict', message: 'already decided' } };
        if (conv.pending === null || conv.pending.interactionId !== key) return missing;
        const asked = conv.pending;
        conv.pending = null;
        const allowed = frame.op.decision === 'allow_once' || frame.op.decision === 'allow_session';
        if (allowed) {
          run(owner, asked.command);
          append(owner, conv, 'assistant', '已执行命令「' + asked.command + '」', 'host');
        } else {
          append(owner, conv, 'notice', '没有执行命令「' + asked.command + '」：你没有同意', 'host');
        }
        const reply = { conversation: conv.id, status: 'idle', pending_interaction: null };
        conv.decided.set(key, { decision: String(frame.op.decision), reply });
        return { body: reply };
      }
      default:
        return { status: 400, body: { code: 'invalid_request', message: 'unknown action' } };
    }
  }

  const server: Server = createServer(async (request, response) => {
    response.once('close', () => {
      if (!response.writableFinished) cancelled += 1;
    });
    try {
      const frame = (await readJson(request)) as Handed;
      frames.push(frame);
      answerWith(response, await answer(frame));
    } catch (error) {
      answerWith(response, { status: 500, body: { code: 'host_failed', message: String(error) } });
    }
  });
  let listening = false;
  const host: SessionHost = {
    frames,
    calls: (action) => frames.filter((frame) => frame.owner !== '_hub' && (action === undefined || frame.op.action === action)),
    handed: (action) => frames.filter((frame) => frame.owner !== '_hub' && frame.owner !== 'channel' && (action === undefined || frame.op.action === action)),
    messagesOf: (owner) => [...current(owner).messages],
    conversationOf: (owner) => current(owner).id,
    say: (owner, text, role = 'assistant') => append(owner, current(owner), role, text, 'host'),
    answerWith(action, next) {
      if (next === null) overrides.delete(action);
      else overrides.set(action, next);
    },
    get cancelled() {
      return cancelled;
    },
    holdNextSend() {
      const held = { arrived: Promise.withResolvers<void>(), finished: Promise.withResolvers<void>(), released: Promise.withResolvers<void>() };
      gate = held;
      return { arrived: held.arrived.promise, finished: held.finished.promise, release: () => held.released.resolve() };
    },
    async deliverFile(owner, bytes, name) {
      const digest = sha256(bytes);
      const folderOfOwner = join(story.hub.records.dataDir, 'bot-runtime', 'files', sha256(owner));
      await mkdir(folderOfOwner, { recursive: true, mode: 0o700 });
      await writeFile(join(folderOfOwner, digest), bytes, { mode: 0o600 });
      return { sha256: digest, size: bytes.length, name };
    },
    ran: (owner) => [...(executed.get(owner) ?? [])],
    pending: (owner) => {
      const waiting = [...member(owner).conversations.values()].find((conv) => conv.pending !== null)?.pending;
      return waiting === undefined || waiting === null ? null : { conversation: waiting.conversation, interactionId: waiting.interactionId, command: waiting.command };
    },
    mustAsk: (owner, ask) => void asks.set(owner, ask),
    received: (owner) => [...(found.get(owner) ?? [])],
    receipts: () => [...acknowledged],
    address(delivery) {
      const made: Delivery = { ...delivery, id: randomUUID(), receipt: randomUUID() };
      outbox.push(made);
      return made;
    },
    async stop() {
      if (!listening) return;
      listening = false;
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    async start() {
      if (listening) return;
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(socket, () => resolve());
      });
      listening = true;
    },
  };
  await host.start();
  t?.after(() => host.stop());
  return host;
}

/** A Hub with the richer stand-in bot host on its private socket; both are closed when the test ends. */
export async function openSessionHub(t: Closing, options: { postgres: TemporaryPostgres; packs?: string[] }): Promise<{ story: StoryHub; host: SessionHost }> {
  const story = await openStoryHub({ postgres: options.postgres, packs: options.packs ?? [] });
  t.after(() => story.close());
  const host = await startSessionHost(story, t);
  return { story, host };
}

/** The same, with the chat platform's adapter on its private socket as well. */
export async function openSessionWecomHub(t: Closing, options: { postgres: TemporaryPostgres; packs?: string[] }): Promise<{ story: StoryHub; host: SessionHost; adapter: ChannelAdapter }> {
  const { story, host } = await openSessionHub(t, options);
  const adapter = await startChannelAdapter(story, t);
  return { story, host, adapter };
}

// ---------------------------------------------------------------- the chat platform's adapter, as a program that asks the Hub for what to send

export interface Delivered {
  subject: string;
  receipt: string;
  role: 'user' | 'assistant' | 'notice';
  code?: string;
  text: string;
  sha256: string;
}

/**
 * The adapter sends everything the Hub gives it, one after the other: it asks "next" until there is nothing, and tells the Hub for each
 * that the platform took it (acknowledged with code 0).
 */
export async function adapterSends(story: StoryHub, adapter: ChannelAdapter): Promise<Delivered[]> {
  const sent: Delivered[] = [];
  for (let round = 0; round < 100; round++) {
    const next = await channelCall(story, adapter, { action: 'next' });
    assert.equal(next.status, 200, '适配器向 Hub 要下一条要发的话：' + next.said);
    const delivery = next.body?.delivery as Delivered | null | undefined;
    if (delivery === null || delivery === undefined) return sent;
    sent.push(delivery);
    const told = await channelCall(story, adapter, {
      action: 'receipt',
      receipt: delivery.receipt,
      state: 'issued',
      acknowledgment: { request: delivery.sha256, code: 0 },
      reached_target: true,
    });
    assert.equal(told.status, 200, '适配器告诉 Hub 平台对这一条的回应：' + told.said);
  }
  throw new Error('适配器一直有话要发：Hub 没有停下来');
}

/** One call to the channel's door made with a credential that is not the adapter's (a member's own token, the administrator's, the bot host's). */
export async function channelCallWith(story: StoryHub, token: string, op: Record<string, unknown>): Promise<{ status: number; body: any; said: string }> {
  const answered = await toldOf(await fetch(story.hub.url + '/api/bot-channel/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(op),
  }));
  return { status: answered.status, body: answered.body, said: answered.said };
}

/** The adapter puts a file a person sent into the Hub's staging area for his account (the channel's file door), before it reports the message that holds it. */
export async function stageFile(story: StoryHub, adapter: ChannelAdapter, subject: string, bytes: Uint8Array): Promise<{ status: number; sha256: string; said: string }> {
  const digest = sha256(bytes);
  const answered = await toldOf(await fetch(story.hub.url + '/api/bot-channel/v1/files/' + digest, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + String(adapter.token()), 'bot-member-subject': Buffer.from(subject, 'utf8').toString('base64url'), 'content-length': String(bytes.length) },
    body: Buffer.from(bytes),
  }));
  return { status: answered.status, sha256: digest, said: answered.said };
}

/** The workflow packs the Hub shows to whoever holds this token (a member's own, or the credential the host was given to act as him). */
export async function workflowsOf(story: StoryHub, token: string): Promise<string[]> {
  return (await (await story.mcp({ token })).call('list_task_packs', {})).out.packs.map((pack) => pack.id).sort();
}

/** What a person answers when the bot asks him, as the adapter turns it into what it tells the Hub (the words are the goal page's: 同意 or 不同意). */
export function readReply(text: string): 'allow_once' | 'deny' | null {
  const said = text.trim();
  if (said === '同意') return 'allow_once';
  if (said === '不同意') return 'deny';
  return null;
}

/** A person writes this to the chat bot, and the adapter tells the Hub which question he answers and how. */
export async function wechatAnswers(story: StoryHub, adapter: ChannelAdapter, subject: string, text: string, pending: Pending) {
  const decision = readReply(text);
  assert.ok(decision, '回复要是「同意」或「不同意」：' + text);
  return channelCall(story, adapter, { action: 'decide', subject, platformId: randomUUID(), conversation: pending.conversation, interactionId: pending.interactionId, decision });
}

/** The receipts the Hub keeps of what the adapter says the platform did with each delivery (one record each, whatever was said). */
export async function receiptRecords(story: StoryHub): Promise<Array<{ receipt: string; outcome: string; member: string }>> {
  const listed = await story.hub.records.store.list({ kind: 'effect', limit: 500 });
  return listed.items
    .filter((item) => item.schema === 'member-notification-receipt@1')
    .map((item) => {
      const body = item.body as { receipt: string; outcome: string; member: string };
      return { receipt: body.receipt, outcome: body.outcome, member: body.member };
    });
}

// ---------------------------------------------------------------- his conversations with the bot, more than the one he is in

// Shapes (the Hub's side of the host's socket): the "new" operation of ChatOperationV2 in contracts/src/bot.ts, which the host answers with the id of the conversation it made; and the answer to
// "list_conversations", whose entries name their conversation with conversation_id (conversationsIn of hub/server/bot-mode.ts reads it). The stand-in host of this file keeps every conversation of a member.

/** He opens a new conversation with the bot (the old ones stay); the id of the new one. */
export async function newConversation(story: StoryHub, token: string): Promise<string> {
  const opened = await botCall(story, token, { action: 'new', request: randomUUID() });
  assert.equal(opened.status, 200, '他开一个新会话：' + opened.text);
  assert.equal(typeof opened.body?.conversation, 'string', opened.text);
  return opened.body.conversation as string;
}

/** The ids of the conversations in the answer to his asking for the list of them. */
export const conversationIdsOf = (answer: BotAnswer): string[] =>
  Array.isArray(answer.body?.conversations) ? (answer.body.conversations as Array<{ conversation_id?: unknown }>).map((entry) => String(entry.conversation_id)) : [];
