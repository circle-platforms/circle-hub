// The bot of a Hub, as the story tests of steps 16 to 19 see it. Everything the four files share is here, so that when an
// interface changes (the page that enables the bot, the way a computer signs in, the way a member disconnects one) only this
// file changes and the cases keep reading as the owner wrote them.
//
// What is real: the Hub (support/story-hub.ts), its commands (circle-hub bot ..., token ..., user ...), its console, its member
// door POST /api/bot/v1 with its file doors, the channel door POST /api/bot-channel/v1, and the standard authorization a
// computer signs in with (OAuth: the authorization code for the desktop version, the device code for the terminal version).
// What is a stand-in, because it lives outside the Hub (on the owner's side it is Circle's bot host on the Hub's machine and
// the chat platform's adapter): BotHost listens on the private socket the Hub hands the host over, and ChannelAdapter on the
// adapter's socket. Neither calls a model; the host answers from memory, per member, the way the Hub's contract says it keeps a
// conversation (one per member, by the owner the Hub names). Every name is invented and every address is loopback or
// 192.0.2.0/24; nothing outside the machine is reached.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import { requestHttp, openConsole, type ConsoleClient, type ConsoleReply } from '../../acceptance/support/console.ts';
import { hiddenFields } from './s02-04/browser.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { mainText, openStoryHub, pageText, type CommandRun, type StoryHub } from './story-hub.ts';

// ---------------------------------------------------------------- what the administrator gives the bot

export interface BotModel {
  name: string;
  protocol: string;
  model: string;
  endpoint: string;
}
/** The model service the administrator connects the bot to: a documentation address, never reached (no model is ever called here). */
export const BOT_MODEL: BotModel = { name: '合成机器人', protocol: 'openai', model: 'synthetic-model-1', endpoint: 'https://192.0.2.80/v1' };

/** A model key no other test and no real service has; tests look for it in every place the Hub speaks. */
export const newModelKey = (): string => 'synthetic-model-key-' + randomBytes(8).toString('hex');

export interface Enabled {
  /** The model connection as saved (the key included: only this test knows it). */
  profile: { name: string; protocol: string; model: string; endpoint: string; key: string };
  key: string;
  run: CommandRun;
}

/**
 * The administrator switches the bot on. Today that is one thing for the whole Hub: the model connection is saved (the "机器人"
 * tab of the console's settings page, or "circle-hub bot set" with the connection on standard input), and every member may then
 * use the bot. The goal has the "Bot 管理" page enable it member by member; "members" is how a test says who, and is not looked
 * at until that page has an entry for it (then only this function changes).
 */
export async function enableBot(story: StoryHub, options: { key?: string; model?: Partial<BotModel>; members?: readonly TestUser[] } = {}): Promise<Enabled> {
  const key = options.key ?? newModelKey();
  const profile = { ...BOT_MODEL, ...options.model, key };
  const run = await story.circleHub(['bot', 'set'], { secrets: { 'bot-model': JSON.stringify(profile) } });
  assert.equal(run.code, 0, '管理员保存机器人的模型连接：\n' + run.text);
  return { profile, key, run };
}

// ---------------------------------------------------------------- the host: Circle's bot host on the Hub's machine

export interface HostFrame {
  /** The member the Hub says the call is for (a member's id), or '_hub' for the Hub's own notice, or 'channel'. */
  owner: string;
  op: { action: string; [field: string]: unknown };
  version?: string;
  /** The model connection the Hub hands over with every call (null when the bot is not enabled). */
  config?: { name: string; protocol: string; model: string; endpoint: string; key: string; family?: string } | null;
  configVersion?: number;
  route?: { source: string; issuer: string; subject: string };
}

export interface HostMessage {
  seq: number;
  id: string;
  role: 'user' | 'assistant' | 'notice';
  text: string;
  /** Where it was said: Circle (the member's computer), the chat platform's channel, or the host itself. */
  via: 'circle' | 'channel' | 'host';
  replyTo?: string;
}

export interface HostReply {
  status?: number;
  body: unknown;
}

export interface BotHost {
  /** Every frame the Hub handed over, in order. */
  frames: HostFrame[];
  /** The frames about a conversation: everything but the Hub's own notices of a changed configuration. */
  calls(action?: string): HostFrame[];
  /** What the host keeps of a member's conversation, in order. */
  messagesOf(owner: string): HostMessage[];
  /** The id of the member's current conversation (made when the member is first seen). */
  conversationOf(owner: string): string;
  /** The bot says something in a member's conversation (a question, a progress line). */
  say(owner: string, text: string, role?: 'assistant' | 'notice'): HostMessage;
  /** The next frames of this action get this answer instead of the host's own (until cleared with null). */
  answerWith(action: string, reply: HostReply | ((frame: HostFrame) => HostReply) | null): void;
  /**
   * The host holds the answer to the next "send" until released: "arrived" is settled when that call has reached the host,
   * "finished" when the host has done its work and is about to answer.
   */
  holdNextSend(): { arrived: Promise<void>; finished: Promise<void>; release(): void };
  /** How many calls the Hub gave up on before the host had answered (a Hub that cancels the bot's work when a computer goes away raises it). */
  readonly cancelled: number;
  /** Puts a file the bot made into the member's space, as the host does: under the data directory of the Hub, by the member's id. */
  deliverFile(owner: string, bytes: Uint8Array, name: string): Promise<{ sha256: string; size: number; name: string }>;
  /** The host process goes away (its socket is gone) and comes back with everything it kept. */
  stop(): Promise<void>;
  start(): Promise<void>;
}

const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');

async function readJson(request: IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

function reply(response: ServerResponse, answer: HostReply): void {
  response.statusCode = answer.status ?? 200;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(answer.body));
}

/** The folder of the Hub's data (its bot-runtime folder is made here, mode 0700, as the Hub itself makes it). */
async function runtimeFolder(story: StoryHub): Promise<string> {
  const folder = join(story.hub.records.dataDir, 'bot-runtime');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  return folder;
}

interface Conversation {
  id: string;
  seq: number;
  messages: HostMessage[];
  requests: Map<string, unknown>;
}

/** The model services the stand-in host lists: a custom one, a synthetic one, and one whose protocol the Hub does not take. */
export const SYNTHETIC_PROVIDERS = [
  { id: 'custom', name: 'custom', protocol: null, base_url: '', needs_url: true, source: 'endpoint' },
  { id: 'synthetic-service', name: 'Synthetic Service', protocol: 'openai', base_url: 'https://192.0.2.80/v1', needs_url: false, source: 'endpoint' },
  { id: 'synthetic-signin', name: 'Synthetic Sign-in', protocol: 'chatgpt', base_url: 'https://192.0.2.81/v1', needs_url: false, source: 'signin' },
];
/** A key the stand-in host's service refuses: it lists no model for it. */
export const SYNTHETIC_WRONG_KEY = 'synthetic-wrong-key';

/** Starts the stand-in bot host on the socket the Hub hands the real one its work over; closed when the test ends. */
export async function startBotHost(story: StoryHub, t?: { after(fn: () => Promise<void>): void }): Promise<BotHost> {
  const folder = await runtimeFolder(story);
  const socket = join(folder, 'host.sock');
  const frames: HostFrame[] = [];
  const conversations = new Map<string, Conversation>();
  const overrides = new Map<string, HostReply | ((frame: HostFrame) => HostReply)>();
  let gate: { arrived: PromiseWithResolvers<void>; finished: PromiseWithResolvers<void>; released: PromiseWithResolvers<void> } | null = null;
  let cancelled = 0;

  const conversation = (owner: string): Conversation => {
    let found = conversations.get(owner);
    if (found === undefined) {
      found = { id: randomUUID(), seq: 0, messages: [], requests: new Map() };
      conversations.set(owner, found);
    }
    return found;
  };
  const append = (owner: string, role: HostMessage['role'], text: string, via: HostMessage['via'], replyTo?: string): HostMessage => {
    const where = conversation(owner);
    where.seq += 1;
    const message: HostMessage = { seq: where.seq, id: randomUUID(), role, text, via, ...(replyTo === undefined ? {} : { replyTo }) };
    where.messages.push(message);
    return message;
  };

  async function answer(frame: HostFrame): Promise<HostReply> {
    const action = frame.op.action;
    const wanted = overrides.get(action);
    if (wanted !== undefined) return typeof wanted === 'function' ? wanted(frame) : wanted;
    // The Hub's own questions. "working" is the one it asks before it takes a bot away from a member (hub/server/bot-running.ts) and on
    // its renewal timer (hub/server/bot-renewal.ts): this host answers it the way the real one does, with the members who have a request
    // queued or running, and it works for nobody (every send is answered at once).
    // The model services and their models (decision 231), which Circle's host answers from its own presets and the service: synthetic here.
    if (frame.owner === '_hub' && action === 'providers') return { body: { providers: SYNTHETIC_PROVIDERS } };
    if (frame.owner === '_hub' && action === 'models') {
      const op = frame.op as { base_url?: string; key?: string };
      const base = op.base_url ?? 'https://192.0.2.80/v1';
      return op.key === SYNTHETIC_WRONG_KEY
        ? { body: { protocol: 'openai', base_url: base, models: [], status: 'failed', inferred: false, detail: 'http 401' } }
        : { body: { protocol: 'openai', base_url: base, models: ['synthetic-model-a', 'synthetic-model-b'], status: 'discovered', inferred: false } };
    }
    if (frame.owner === '_hub') return { body: action === 'working' ? { members: [] } : { ok: true } };
    if (frame.owner === 'channel') return action === 'claim' ? { body: { delivery: null } } : { body: { ok: true } };
    // Without a model connection the host has nothing to answer with.
    if (frame.config === null || frame.config === undefined) return { status: 503, body: { code: 'bot_not_enabled', message: 'the host has no model connection' } };
    const where = conversation(frame.owner);
    const known = (id: unknown): boolean => id === where.id;
    const missing: HostReply = { status: 404, body: { code: 'not_found', message: 'no such conversation' } };
    switch (action) {
      case 'test':
        return { body: { tested: true } };
      case 'discover':
        return { body: { conversation: where.id, last: where.seq } };
      case 'history': {
        if (!known(frame.op.conversation)) return missing;
        const after = Number(frame.op.after ?? 0);
        return { body: { conversation: where.id, messages: where.messages.filter((message) => message.seq > after), last: where.seq } };
      }
      case 'new': {
        const fresh: Conversation = { id: randomUUID(), seq: 0, messages: [], requests: new Map() };
        conversations.set(frame.owner, fresh);
        return { body: { conversation: fresh.id } };
      }
      case 'stop':
        if (!known(frame.op.conversation)) return missing;
        append(frame.owner, 'notice', '已停止', 'host');
        return { body: { stopped: true, conversation: where.id } };
      case 'send': {
        if (!known(frame.op.conversation)) return missing;
        const request = String(frame.op.request);
        if (where.requests.has(request)) return { body: where.requests.get(request) };
        const said = append(frame.owner, 'user', String(frame.op.text ?? ''), 'circle', typeof frame.op.replyTo === 'string' ? frame.op.replyTo : undefined);
        const held = gate;
        gate = null;
        if (held !== null) {
          held.arrived.resolve();
          await held.released.promise;
        }
        append(frame.owner, 'assistant', '合成回答：' + String(frame.op.text ?? ''), 'host');
        const done = { accepted: true, seq: said.seq };
        where.requests.set(request, done);
        held?.finished.resolve();
        return { body: done };
      }
      case 'inbound': {
        const request = String(frame.op.request);
        if (where.requests.has(request)) return { body: where.requests.get(request) };
        append(frame.owner, 'user', String(frame.op.text ?? ''), 'channel');
        append(frame.owner, 'assistant', '合成回答：' + String(frame.op.text ?? ''), 'host');
        const done = { accepted: true };
        where.requests.set(request, done);
        return { body: done };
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
      const frame = (await readJson(request)) as HostFrame;
      frames.push(frame);
      reply(response, await answer(frame));
    } catch (error) {
      reply(response, { status: 500, body: { code: 'host_failed', message: String(error) } });
    }
  });
  let listening = false;
  const host: BotHost = {
    frames,
    calls: (action) => frames.filter((frame) => frame.owner !== '_hub' && (action === undefined || frame.op.action === action)),
    messagesOf: (owner) => [...conversation(owner).messages],
    conversationOf: (owner) => conversation(owner).id,
    say: (owner, text, role = 'assistant') => append(owner, role, text, 'host'),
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

/** A Hub with the stand-in bot host listening on its private socket; both are closed when the test ends. */
export async function openBotHub(t: { after(fn: () => Promise<void>): void }, options: { postgres: TemporaryPostgres; packs?: string[] }): Promise<{ story: StoryHub; host: BotHost }> {
  const story = await openStoryHub({ postgres: options.postgres, packs: options.packs ?? [] });
  t.after(() => story.close());
  const host = await startBotHost(story, t);
  return { story, host };
}

// ---------------------------------------------------------------- the member's door: POST /api/bot/v1 and its files

export const BOT_CLIENT_VERSION = '1.18.1';

export interface BotAnswer {
  status: number;
  headers: Headers;
  /** The JSON the Hub answered (null when it was not JSON). */
  body: any;
  text: string;
  /** What the member reads when the Hub refuses: the message of the answer. */
  said: string;
}

async function answerOf(response: Response): Promise<BotAnswer> {
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: response.status, headers: response.headers, body, text, said: typeof body?.message === 'string' ? body.message : text };
}

/** One call a member's Circle makes to the bot's door, with this access token. */
export async function botCall(story: StoryHub, token: string, op: Record<string, unknown>, options: { signal?: AbortSignal } = {}): Promise<BotAnswer> {
  return answerOf(await fetch(story.hub.url + '/api/bot/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'bot-client-version': BOT_CLIENT_VERSION },
    body: JSON.stringify(op),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  }));
}

export const discover = (story: StoryHub, token: string) => botCall(story, token, { action: 'discover' });
export const history = (story: StoryHub, token: string, conversation: string, after = 0) => botCall(story, token, { action: 'history', conversation, after });
export const send = (story: StoryHub, token: string, conversation: string, text: string, extra: Record<string, unknown> = {}) =>
  botCall(story, token, { action: 'send', conversation, request: randomUUID(), text, ...extra });
export const stop = (story: StoryHub, token: string, conversation: string) => botCall(story, token, { action: 'stop', conversation, request: randomUUID() });

/** The member's conversation as this computer finds it: its id from "discover". */
export async function conversationOn(story: StoryHub, token: string): Promise<string> {
  const found = await discover(story, token);
  assert.equal(found.status, 200, '这台电脑打开机器人：\n' + found.text);
  assert.equal(typeof found.body.conversation, 'string', found.text);
  return found.body.conversation as string;
}

export async function putFile(story: StoryHub, token: string, bytes: Uint8Array): Promise<{ status: number; sha256: string; answer: BotAnswer }> {
  const digest = sha256(bytes);
  const response = await fetch(story.hub.url + '/api/bot/v1/files/' + digest, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + token, 'content-length': String(bytes.length) },
    body: Buffer.from(bytes),
  });
  return { status: response.status, sha256: digest, answer: await answerOf(response) };
}

export async function getFile(story: StoryHub, token: string, digest: string): Promise<{ status: number; bytes: Buffer; said: string }> {
  const response = await fetch(story.hub.url + '/api/bot/v1/files/' + digest, { headers: { authorization: 'Bearer ' + token } });
  const bytes = Buffer.from(await response.arrayBuffer());
  let said = '';
  try {
    said = String(JSON.parse(bytes.toString('utf8')).message ?? '');
  } catch {
    // the file itself
  }
  return { status: response.status, bytes, said };
}

// ---------------------------------------------------------------- a member's computers

export interface Computer {
  /** What the computer is called on the Hub's page of the member's clients. */
  name: string;
  token: string;
  /** How it got the token: issued to it directly, or signed in with the standard authorization. */
  kind: 'issued' | 'signed-in';
  /** The text of the confirmation page it was shown (signed-in computers), to read what it asked the member to agree to. */
  page?: string;
}

/** A computer the administrator gave a token (the way the bot has been reached so far): "circle-hub token issue". */
export async function issuedComputer(story: StoryHub, member: TestUser, name: string): Promise<Computer> {
  const issued = await story.circleHub(['token', 'issue', member.user.name, '--label', name, '--raw']);
  assert.equal(issued.code, 0, issued.text);
  return { name, token: issued.stdout[0]!, kind: 'issued' };
}

/** The id of the token a computer holds, from "circle-hub token list <member>" (the computer is told by its name). */
export async function tokenIdOf(story: StoryHub, member: TestUser, computer: Pick<Computer, 'name'>): Promise<string> {
  const listed = await story.circleHub(['token', 'list', member.user.name]);
  const rows = listed.stdout.map((line) => line.split('\t')).filter((cells) => cells[2] === computer.name && cells.at(-1) === '有效');
  assert.equal(rows.length, 1, '令牌列表里应当有一条名为 ' + computer.name + ' 的有效令牌：\n' + listed.text);
  return rows[0]![0]!;
}

const REDIRECT = 'http://127.0.0.1:43123/callback';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const valueOf = (header: string | undefined): string => (header ?? '').split(';')[0]!.split('=').slice(1).join('=');
const cookieOf = (reply: ConsoleReply, name: string): string | undefined => ([] as string[]).concat(reply.headers['set-cookie'] ?? []).find((value) => value.startsWith(name + '='));
const csrfOf = (body: string): string => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';

export interface SignIn {
  /** The computer asks for the bot's scope when it signs in (what Circle does when the Hub says it has one). */
  scope?: 'bot';
  /** What the member does with the question "allow this client to use my bot" when the page asks it: tick it, or leave it. */
  consent?: 'tick-if-asked' | 'never';
}

/**
 * A computer signs in with the standard authorization (the desktop version: authorization code): it registers under its name,
 * the member, signed in to the console in a browser, allows it on the page the Hub shows, and it exchanges the code for its
 * access token. Returns the token and the page the member was shown.
 */
export async function signedInComputer(story: StoryHub, member: TestUser, name: string, options: SignIn = {}): Promise<Computer> {
  const port = story.hub.port;
  const origin = story.hub.url;
  const session = 'circle_hub_session=' + (await openConsole({ port }, member.token)).sessionCookie;
  const registered = await requestHttp(port, '/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }),
  });
  assert.equal(registered.status, 201, registered.body);
  const client = JSON.parse(registered.body).client_id as string;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const asked = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', resource: origin + '/mcp' });
  if (options.scope !== undefined) asked.set('scope', options.scope);
  const start = await requestHttp(port, '/oauth/authorize?' + asked, { headers: { cookie: session } });
  assert.equal(start.status, 303, start.body);
  const path = new URL(String(start.headers.location), origin).pathname;
  const cookie = [session, 'circle_hub_authorize=' + valueOf(cookieOf(start, 'circle_hub_authorize'))].join('; ');
  const page = await requestHttp(port, path, { headers: { cookie } });
  assert.equal(page.status, 200, page.body);
  const code = await approve(port, path, page.body, cookie, options.consent ?? 'never');
  const exchanged = await requestHttp(port, '/oauth/token', {
    method: 'POST',
    headers: FORM,
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: REDIRECT, code_verifier: verifier, resource: origin + '/mcp' }).toString(),
  });
  assert.equal(exchanged.status, 200, exchanged.body);
  return { name, token: JSON.parse(exchanged.body).access_token as string, kind: 'signed-in', page: page.body };
}

/** What the member presses on the confirmation page: allow; the box for the bot is ticked only when the page has one and he is willing. */
async function approve(port: number, path: string, page: string, cookie: string, consent: 'tick-if-asked' | 'never'): Promise<string> {
  const fields: Record<string, string> = { csrf: csrfOf(page), step: 'decide', decision: 'approve', account: /name="account" value="([^"]+)"/.exec(page)?.[1] ?? '' };
  if (consent === 'tick-if-asked' && /name="scope_bot"/.test(page)) fields.scope_bot = '1';
  const approved = await requestHttp(port, path, { method: 'POST', headers: { ...FORM, origin: 'http://127.0.0.1:' + port, cookie }, body: new URLSearchParams(fields).toString() });
  assert.equal(approved.status, 303, approved.body);
  const code = new URL(String(approved.headers.location)).searchParams.get('code');
  assert.ok(code, '确认页允许以后应当带着连接码回到客户端：' + approved.headers.location);
  return code;
}

/**
 * The terminal version signs in with the device code: it asks the Hub for a code, the member types the short code on the
 * Hub's page in a browser and allows it, and the terminal polls until it gets its access token.
 */
export async function signedInTerminal(story: StoryHub, member: TestUser, name: string, options: SignIn = {}): Promise<Computer> {
  const port = story.hub.port;
  const origin = story.hub.url;
  const session = 'circle_hub_session=' + (await openConsole({ port }, member.token)).sessionCookie;
  const registered = await requestHttp(port, '/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'urn:ietf:params:oauth:grant-type:device_code'] }),
  });
  assert.equal(registered.status, 201, registered.body);
  const client = JSON.parse(registered.body).client_id as string;
  const asked = new URLSearchParams({ client_id: client, resource: origin + '/mcp', ...(options.scope === undefined ? {} : { scope: options.scope }) });
  const codes = await requestHttp(port, '/oauth/device_authorization', { method: 'POST', headers: FORM, body: asked.toString() });
  assert.equal(codes.status, 200, codes.body);
  const device = JSON.parse(codes.body) as { device_code: string; user_code: string };
  const typedPage = await requestHttp(port, '/console/device?user_code=' + encodeURIComponent(device.user_code), { headers: { cookie: session } });
  assert.equal(typedPage.status, 200, typedPage.body);
  const nonce = valueOf(cookieOf(typedPage, 'circle_hub_device'));
  const typed = await requestHttp(port, '/console/device', {
    method: 'POST',
    headers: { ...FORM, origin: 'http://127.0.0.1:' + port, cookie: [session, 'circle_hub_device=' + nonce].join('; ') },
    body: new URLSearchParams({ csrf: csrfOf(typedPage.body), user_code: device.user_code }).toString(),
  });
  assert.equal(typed.status, 303, typed.body);
  const path = new URL(String(typed.headers.location), origin).pathname;
  const cookie = [session, 'circle_hub_authorize=' + valueOf(cookieOf(typed, 'circle_hub_authorize'))].join('; ');
  const page = await requestHttp(port, path, { headers: { cookie } });
  assert.equal(page.status, 200, page.body);
  const approved = await requestHttp(port, path, {
    method: 'POST',
    headers: { ...FORM, origin: 'http://127.0.0.1:' + port, cookie },
    body: new URLSearchParams({
      csrf: csrfOf(page.body), step: 'decide', decision: 'approve', account: /name="account" value="([^"]+)"/.exec(page.body)?.[1] ?? '',
      ...((options.consent ?? 'never') === 'tick-if-asked' && /name="scope_bot"/.test(page.body) ? { scope_bot: '1' } : {}),
    }).toString(),
  });
  assert.equal(approved.status, 303, approved.body);
  const polled = await requestHttp(port, '/oauth/token', {
    method: 'POST',
    headers: FORM,
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.device_code, client_id: client, resource: origin + '/mcp' }).toString(),
  });
  assert.equal(polled.status, 200, polled.body);
  return { name, token: JSON.parse(polled.body).access_token as string, kind: 'signed-in', page: page.body };
}

/** Whether the Hub still accepts a computer's token at the door every tool goes through (MCP's tools/list). */
export async function mcpAccepts(story: StoryHub, token: string): Promise<boolean> {
  const response = await fetch(story.hub.mcpUrl, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  await response.text();
  return response.status === 200;
}

// ---------------------------------------------------------------- the chat platform's channel: its adapter and the member's scan

export interface ChannelAdapter {
  /** Every frame the Hub handed the adapter on its socket, in order (the QR request, the scan's answer, the configuration). */
  frames: Array<Record<string, any>>;
  /** The credential the Hub gave the adapter for the channel door when the channel started (null while it is not started). */
  token(): string | null;
  /** Who the next scan turns out to be (the platform's own id of the person who scanned). */
  scanned(subject: string): void;
  /** How the next configuration ends on the platform (connected unless said otherwise), as the adapter answers `status`. */
  willConnectAs(state: string, errcode?: number): void;
  stop(): Promise<void>;
}

/** Starts the stand-in for the chat platform's adapter on the channel socket; closed when the test ends. */
export async function startChannelAdapter(story: StoryHub, t?: { after(fn: () => Promise<void>): void }): Promise<ChannelAdapter> {
  const folder = await runtimeFolder(story);
  const frames: Array<Record<string, any>> = [];
  let token: string | null = null;
  let subject = 'synthetic-platform-user';
  let state = 'not_configured';
  let errcode: number | undefined;
  let next: { state: string; errcode?: number } = { state: 'connected' };
  const server = createServer(async (request, response) => {
    try {
      const frame = await readJson(request);
      frames.push(frame);
      if (frame.action === 'qr') return reply(response, { body: { location: 'https://192.0.2.60/scan?state=' + encodeURIComponent(frame.state) } });
      if (frame.action === 'identity') return reply(response, { body: { subject } });
      if (frame.action === 'status') return reply(response, { body: { state, ...(errcode === undefined ? {} : { errcode }) } });
      if (frame.action === 'notify') return reply(response, { body: { sent: state === 'connected' } });
      if (frame.action === 'configure') {
        token = typeof frame.channel?.token === 'string' ? frame.channel.token : null;
        ({ state, errcode } = next);
      }
      if (frame.action === 'disconnect') {
        token = null;
        state = 'not_configured';
        errcode = undefined;
      }
      reply(response, { body: { ok: true } });
    } catch (error) {
      reply(response, { status: 500, body: { message: String(error) } });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(join(folder, 'channel.sock'), () => resolve());
  });
  let closed = false;
  const adapter: ChannelAdapter = {
    frames,
    token: () => token,
    scanned(next) {
      subject = next;
    },
    willConnectAs(wanted, code) {
      next = { state: wanted, ...(code === undefined ? {} : { errcode: code }) };
    },
    async stop() {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  t?.after(() => adapter.stop());
  return adapter;
}

/** A Hub with the stand-in bot host and the stand-in chat-platform adapter listening on their private sockets; closed when the test ends. */
export async function openWecomHub(t: { after(fn: () => Promise<void>): void }, options: { postgres: TemporaryPostgres }): Promise<{ story: StoryHub; host: BotHost; adapter: ChannelAdapter }> {
  const { story, host } = await openBotHub(t, options);
  const adapter = await startChannelAdapter(story, t);
  return { story, host, adapter };
}

/** A member who has scanned the QR code once: his chat-platform account is bound to his account. */
export async function boundMember(story: StoryHub, adapter: ChannelAdapter, name: string, subject: string): Promise<{ member: TestUser; web: ConsoleClient; scan: Scan }> {
  const member = await story.member(name);
  const web = await story.console(member);
  const scan = await bindByScan(web, adapter, subject);
  assert.equal(scan.callback.status, 303, '扫码绑定要成功：' + scan.callback.status + ' ' + pageText(scan.callback.body).slice(0, 200));
  return { member, web, scan };
}

export const CHANNEL = { tenant: 'synthetic-tenant', application: 'synthetic-scan-app', bot: 'synthetic-chat-bot' } as const;

/**
 * What the administrator gets from the chat platform's own administrator and gives the Hub: the scan application (tenant, application,
 * secret) and the chat bot (its id and secret), and then starts the channel. The address the adapter reaches the Hub at is the one
 * the Hub declares for itself, which for a Hub assembled in a test on an ephemeral port is port 0.
 */
export async function openChannel(story: StoryHub, adapter: ChannelAdapter, options: { adminLogin?: boolean; scanApp?: boolean } = {}): Promise<{ identity: CommandRun | null; channel: CommandRun; started: CommandRun }> {
  // Without the scan application (scanApp: false) the channel names a sender by the bot's own id (decision 230).
  const identity = options.scanApp === false
    ? null
    : await story.circleHub(['bot', 'identity-set'], {
      secrets: { 'personal-bot.identity': JSON.stringify({ tenant: CHANNEL.tenant, application: CHANNEL.application, secret: 'synthetic-scan-secret-' + randomBytes(4).toString('hex'), ...(options.adminLogin ? { adminLogin: true } : {}) }) },
    });
  if (identity !== null) assert.equal(identity.code, 0, identity.text);
  const channel = await story.circleHub(['bot', 'channel-set'], {
    secrets: { 'personal-bot.channel': JSON.stringify({ bot: CHANNEL.bot, hub: 'http://127.0.0.1:0/', secret: 'synthetic-channel-secret-' + randomBytes(4).toString('hex') }) },
  });
  assert.equal(channel.code, 0, channel.text);
  const started = await story.circleHub(['bot', 'channel-start']);
  assert.equal(started.code, 0, started.text);
  assert.ok(adapter.token(), '通道启动以后，Hub 应当把通道的凭据交给适配器');
  return { identity, channel, started };
}

export interface ChannelAnswer {
  status: number;
  body: any;
  said: string;
}

/** One call the adapter makes to the channel door with the credential the Hub gave it. */
export async function channelCall(story: StoryHub, adapter: ChannelAdapter, op: Record<string, unknown>): Promise<ChannelAnswer> {
  const response = await fetch(story.hub.url + '/api/bot-channel/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + String(adapter.token()), 'content-type': 'application/json' },
    body: JSON.stringify(op),
  });
  const answer = await answerOf(response);
  return { status: answer.status, body: answer.body, said: answer.said };
}

/** A message a person sent to the chat bot in a one-to-one chat, as the adapter hands it to the Hub. */
export const channelMessage = (subject: string, text: string, platformId: string = randomUUID()) => ({ action: 'inbound', subject, platformId, text });

export interface Scan {
  /** What the member's press of "扫码绑定本人身份" got: the redirect to the platform's QR page. */
  begin: ConsoleReply;
  /** What the platform's redirect back, after the scan, got. */
  callback: ConsoleReply;
}

/**
 * The member binds his chat-platform account: he presses the scan button on his settings page, scans the QR code with the
 * platform's app (here: "platform" says who scanned), and the platform sends his browser back to the Hub. Through the same
 * listener of the console all the way, as a browser does.
 */
export async function bindByScan(web: ConsoleClient, adapter: ChannelAdapter, subject: string): Promise<Scan> {
  const settings = await web.get('/console/settings');
  const form = formsOf(settings.body).find((candidate) => candidate.action === '/console/identity/bind');
  assert.ok(form, '成员的设置页上应当有「扫码绑定本人身份」：\n' + pageText(settings.body).slice(0, 600));
  const begin = await web.post(form.action, form.fields);
  assert.equal(begin.status, 303, begin.body);
  const state = new URL(String(begin.headers.location)).searchParams.get('state');
  assert.ok(state, '扫码页的地址里应当有 state：' + begin.headers.location);
  adapter.scanned(subject);
  const callback = await web.send('/console/identity/callback?code=synthetic-scan-code&state=' + encodeURIComponent(state), {
    headers: { cookie: 'circle_hub_session=' + web.sessionCookie + '; hub_identity=' + state },
  });
  return { begin, callback };
}

// ---------------------------------------------------------------- the console's pages and forms

/** The address a link with this visible text points to on a page (the navigation included), or null when the page has none. */
export function linkNamed(html: string, label: string): string | null {
  for (const [, href, inner] of html.matchAll(/<a\b[^>]*\shref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    if (pageText(inner!) === label) return href!;
  }
  return null;
}

export interface PageForm {
  action: string;
  /** Every field of the form with the value it carries on the page (hidden ones and the ones a person types, empty). */
  fields: Record<string, string>;
  /** The visible text of the form: its labels and buttons. */
  text: string;
  html: string;
}

/** The forms of a page. */
export function formsOf(html: string): PageForm[] {
  return [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)].map(([, attributes, inner]) => {
    const action = /\saction="([^"]*)"/.exec(' ' + attributes!)?.[1] ?? '';
    const fields: Record<string, string> = { ...hiddenFields(inner!) };
    for (const [tag] of inner!.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
      const name = /\sname="([^"]+)"/.exec(tag)?.[1];
      if (name !== undefined && !(name in fields)) fields[name] = /\svalue="([^"]*)"/.exec(tag)?.[1] ?? '';
    }
    return { action, fields, text: pageText(inner!), html: inner! };
  });
}

/** Submits a form of a page as the console's signed-in person does: its own fields, then what the person typed. */
export function submit(console: ConsoleClient, form: PageForm, typed: Record<string, string>): Promise<ConsoleReply> {
  return console.post(form.action, { ...form.fields, ...typed });
}

/** The page of the console where the administrator manages the bot: the "Bot 管理" page of the goal, else today's 机器人 tab of the settings. */
export async function botManagementPage(console: ConsoleClient): Promise<{ path: string; named: boolean; page: ConsoleReply }> {
  const overview = await console.get('/console/overview');
  const found = linkNamed(overview.body, 'Bot 管理');
  const path = found ?? '/console/settings?tab=bot';
  return { path, named: found !== null, page: await console.get(path) };
}

/**
 * The administrator saves the model connection on the console. Since decision 231 that takes two steps, as Circle's login does: the
 * service (here 自定义 with the address) and the key, then the model out of the host's list or typed in.
 */
export async function saveModelOnConsole(console: ConsoleClient, model: { name: string; protocol: string; model: string; endpoint: string; key: string }): Promise<{ page: ConsoleReply; text: string }> {
  const { page } = await botManagementPage(console);
  const first = formsOf(page.body).find((candidate) => 'provider' in candidate.fields && 'value' in candidate.fields);
  assert.ok(first, '管理员的机器人页上应当有选模型服务、填密钥的表单');
  const listed = await submit(console, first, { provider: 'custom', base_url: model.endpoint, value: model.key });
  const second = formsOf(listed.body).find((candidate) => candidate.action.endsWith('/bot-model-save'));
  assert.ok(second, '列出模型以后，应当有选模型的表单：\n' + pageText(listed.body).slice(0, 400));
  const saved = await submit(console, second, { model_manual: model.model });
  return { page: saved, text: pageText(saved.body) };
}

/** The administrator's pages that a secret must not be on, by address: read as the administrator. */
export const ADMIN_PAGES = [
  '/console/overview', '/console/settings', '/console/settings?tab=secrets', '/console/settings?tab=hub', '/console/settings?tab=bot', '/console/team', '/console/team?tab=members',
  '/console/team?tab=clients', '/console/connections', '/console/workflows', '/console/runs', '/console/records', '/console/health',
] as const;

export async function readPages(console: ConsoleClient, paths: readonly string[] = ADMIN_PAGES): Promise<Record<string, string>> {
  const pages: Record<string, string> = {};
  for (const path of paths) pages[path] = (await console.get(path)).body;
  return pages;
}

/**
 * The control on the member's own page of clients that disconnects one computer: a form in that computer's row, or else a form
 * anywhere on the page that is about that computer (its name or its token's id) and says 断开. Null when the page has none:
 * today the row only says that an administrator disconnects.
 */
export function disconnectControl(html: string, computer: string, tokenId?: string): PageForm | null {
  const says = (form: PageForm): boolean => /断开/.test(form.text);
  for (const [, row] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (!pageText(row!).includes(computer)) continue;
    const found = formsOf(row!).find(says);
    if (found !== undefined) return found;
  }
  return formsOf(html).find((form) => says(form) && (form.html.includes(computer) || (tokenId !== undefined && form.html.includes(tokenId)))) ?? null;
}

/** The member's own page of clients, as the member reads it (its text, with the rows of the table): the 我的客户端 tab of the settings. */
export async function myClients(web: ConsoleClient): Promise<{ html: string; text: string }> {
  const page = await web.get('/console/settings?tab=clients');
  assert.equal(page.status, 200, page.body);
  return { html: page.body, text: pageText(page.body) };
}

/** The member's own settings, the first tab of the settings page (decision 225), where he binds his chat account by scanning. */
export async function mySettings(web: ConsoleClient): Promise<{ html: string; text: string }> {
  const page = await web.get('/console/settings');
  assert.equal(page.status, 200, page.body);
  return { html: page.body, text: pageText(page.body) };
}

/** The member bot records of the Hub (what it appends when a chat platform's message is accepted): digests only, never the words. */
export async function inboundRecords(story: StoryHub): Promise<unknown[]> {
  const listed = await story.hub.records.store.list({ kind: 'action', limit: 500 });
  return listed.items.filter((item: { schema: string }) => item.schema === 'member-bot-inbound@1');
}

export interface PlacesToRead {
  members?: readonly TestUser[];
  named?: Record<string, string>;
}

/**
 * Every place the Hub speaks, read as the administrator (his pages, the commands he runs, the operator's log, the records) and as
 * these members (their pages), with the texts the test names itself. Read once, it can be searched for several texts.
 */
export async function everyPlace(story: StoryHub, options: PlacesToRead = {}): Promise<Record<string, string>> {
  const places: Record<string, string> = { ...(options.named ?? {}) };
  const admin = await story.console();
  for (const [path, body] of Object.entries(await readPages(admin))) places['管理员的页面 ' + path] = body;
  for (const member of options.members ?? []) {
    const web = await story.console(member);
    for (const path of ['/console/overview', '/console/settings', '/console/settings?tab=clients', '/console/settings?tab=bot', '/console/team']) places['成员 ' + member.user.name + ' 的页面 ' + path] = (await web.get(path)).body;
  }
  for (const argv of [['bot', 'test'], ['secret', 'list'], ['user', 'list'], ['token', 'list'], ['resource', 'list'], ['pack', 'list']]) {
    places['命令 circle-hub ' + argv.join(' ')] = (await story.circleHub(argv)).text;
  }
  places['Hub 的运行日志'] = story.hub.logs.join('\n');
  places['Hub 的记录（动作）'] = JSON.stringify((await story.hub.records.store.list({ kind: 'action', limit: 500 })).items);
  return places;
}

/** The places a text shows up in (a key, something a member said). */
export const placesWith = (places: Record<string, string>, needle: string): string[] => Object.entries(places).filter(([, text]) => text.includes(needle)).map(([place]) => place);

/** Reads every place and says where one text shows up. */
export const whereItAppears = async (story: StoryHub, needle: string, options: PlacesToRead = {}): Promise<string[]> => placesWith(await everyPlace(story, options), needle);

export { mainText, pageText };
