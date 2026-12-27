// What the story tests of step 17 need to see two things the Hub does for the member's bot while he is away from his computers: the
// credential the bot host acts as him with (and how it is kept good for as long as a request of his is queued or running on the host), and
// the passwords he saved in his own Circle that his bot may use too. Every call that depends on an interface is here; the cases in the test
// files say only what the person must see.
//
// What is real: the Hub (support/story-hub.ts), its member door POST /api/bot/v1 and the doors for the passwords he saved
// (/api/bot/v1/member-secrets), the Hub's MCP endpoint, where the bot host works with the credential the Hub hands it, the console and the
// "circle-hub" commands. The bot host is a stand-in on the Hub's private socket (support/bot-work.ts) that calls no model.
//
// The stand-in is written from the Hub's side of that socket, never from the host program or from how Circle reads it. Where each shape comes from:
//   - the credential: handleBot and handleChannelInbound of hub/server/personal-bot.ts put mcpDelegation { token, url, certificateSha256? } in the
//     frame of a call (BotHostCredential of hub/server/bot-delegation.ts); the token is used at the url and nowhere else;
//   - its renewal: hub/server/bot-renewal.ts. On a timer the Hub asks the host { owner: '_hub', op: { action: 'working' } } and believes the
//     "members" of the answer (ids of the members who have a request queued or running); for each of them who may still use his bot it gives
//     { owner: <member>, op: { action: 'renew' }, mcpDelegation: { token } } (the token alone: the host keeps the address his last call
//     brought) and counts the answer { renewed: true } as taken. The timers are options of createApp (hub/server/app.ts): botCredentialTtlMs
//     (the life of a credential) and botRenewalIntervalMs (how often the Hub asks the host); the Hub's clock is deps.now;
//   - the passwords he saved: MemberSecretEnvelope and EncryptedBlob of contracts/src/bot.ts (AES-256-GCM, the Hub never reads the ciphertext),
//     the routes of hub/server/bot-sync.ts (PUT, GET and DELETE of /api/bot/v1/member-secrets), the header "bot-member-secret-key" of
//     hub/server/personal-bot.ts (memberSecretKeyHeader: a 32-byte key in base64url) and the frame fields memberSecrets and memberSecretKey.
//
// A commit that lacks the credential, its renewal or the doors for the passwords makes each test that needs them fail by itself, with a sentence
// that says what is missing: nothing here imports a module that exists on one version of the Hub only.
import assert from 'node:assert/strict';
import { createDecipheriv } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../../../hub/testing/shared-validator.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../../../hub/server/app.ts';
import type { TestHub, TestUser, ToolCallResult } from '../../../hub/server/testing-real.ts';
import { connect, type McpClient } from '../../acceptance/support/mcp.ts';
import { BOT_CLIENT_VERSION, botManagementPage, type BotAnswer, type HostFrame } from './bot.ts';
import { hubCall, seal, type Envelope, type MemberKey, type Told } from './bot-sessions.ts';
import type { WorkHost } from './bot-work.ts';
import type { StoryHub } from './story-hub.ts';

type Closing = { after(fn: () => Promise<void>): void };

/** A file of the repository, by its parts: the path is built at run time, so that a commit without the file still loads this one. */
const repositoryFile = (...parts: string[]): string => fileURLToPath(new URL(['..', '..', '..', ...parts].join('/'), import.meta.url));

/** Waits, up to a ceiling that only a failure reaches (not a measure of anything), until the check holds. */
export async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail('等了很久，还是没有：' + what);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// ---------------------------------------------------------------- the credential the bot host acts as him with

/** A credential as the host holds it: the token, and the address of the Hub's MCP endpoint it is used at. */
export interface Credential {
  token: string;
  url: string;
}

/** What the Hub's frames carry about a credential: the token and, with the frame of a call (not of a renewal), the address. */
interface DelegatedFrame extends HostFrame {
  mcpDelegation?: { token?: string; url?: string };
}

/** Fails, with a sentence that says what this commit lacks, when the Hub cannot renew the credential of the bot host. */
export function needRenewal(): void {
  if (!existsSync(repositoryFile('hub', 'server', 'bot-renewal.ts'))) {
    throw new Error('这个提交上没有续机器人宿主凭据的实现（hub/server/bot-renewal.ts）：宿主拿到的凭据到期就不能再用，他的电脑都关着的时候，机器人替他做不了事');
  }
}

export interface RenewingHub {
  /** The same Hub (database, data root, the host's socket) reached on a second address, where a credential lives a short time and the Hub asks the host often. His calls to the bot go here. */
  renewing: StoryHub;
  /** The Hub's clock moves on by so much, at once. */
  advance(ms: number): void;
  /** The life of a credential this Hub gives, in milliseconds of its clock. */
  lifeMs: number;
}

/**
 * The Hub with a short-lived credential: the same assembly as the story's Hub (its records, its host), a second listener whose clock is the
 * test's own, so that the life of a credential is moved, not waited for, and whose timer asks the host every few milliseconds who has a request.
 */
export async function openRenewingApp(t: Closing, story: StoryHub, options: { lifeMs?: number; askEveryMs?: number } = {}): Promise<RenewingHub> {
  needRenewal();
  const lifeMs = options.lifeMs ?? 60_000;
  let at = Date.now();
  const timers: Record<string, unknown> = {
    codeRoot: story.hub.records.dataDir,
    log: () => undefined,
    closeTimeoutMs: 5000,
    botCredentialTtlMs: lifeMs,
    botRenewalIntervalMs: options.askEveryMs ?? 20,
  };
  const app = createApp({ ...story.hub.deps, now: () => new Date(at) }, timers as never);
  const info = await app.listen();
  t.after(() => app.close());
  return {
    renewing: { ...story, hub: { ...story.hub, app, url: info.url, port: info.port, mcpUrl: info.url + '/mcp' } },
    advance: (ms) => void (at += ms),
    lifeMs,
  };
}

/**
 * The host answers what the Hub asks it about requests, as hub/server/bot-renewal.ts reads the answers: "working" gets the ids of the members who have a
 * request queued or running on the host (WorkHost.jobs), and "renew" gets { renewed: true } for one of them, false for any other. The host then holds the new
 * token (heldFor reads what it holds from the frames it was handed).
 */
export function hostRenews(host: WorkHost): void {
  const working = (): string[] => [...host.jobs().running, ...host.jobs().waiting];
  host.answerWith('working', () => ({ body: { members: working() } }));
  host.answerWith('renew', (frame) => ({ body: { renewed: working().includes(frame.owner) } }));
}

const delegated = (frame: HostFrame): { token?: string; url?: string } | undefined => (frame as DelegatedFrame).mcpDelegation;

/** The credential the Hub gave with the latest call of this action for this member (the one his own call brought, with its address). */
export function givenWithCall(host: WorkHost, owner: string, action: string): Credential {
  const frame = host.calls(action).filter((one) => one.owner === owner && typeof delegated(one)?.token === 'string' && typeof delegated(one)?.url === 'string').at(-1);
  assert.ok(frame !== undefined, '这个提交没有把机器人替他调用 Hub 的凭据（连同它用的地址）转给宿主：宿主收到的调用里没有这样的凭据');
  return { token: delegated(frame)!.token!, url: delegated(frame)!.url! };
}

/** The newest credential the host was given for him, whichever way: with his call, or by the Hub with no call of his. It is used at the address his last call brought. */
export function heldFor(host: WorkHost, owner: string): Credential | null {
  let token: string | null = null;
  let url: string | null = null;
  for (const frame of host.frames) {
    if (frame.owner !== owner) continue;
    const given = delegated(frame);
    if (typeof given?.token !== 'string') continue;
    token = given.token;
    if (typeof given.url === 'string') url = given.url;
  }
  return token === null || url === null ? null : { token, url };
}

/** How many times the Hub gave the host a new credential of his, with no call of his. */
export const renewalsFor = (host: WorkHost, owner: string): number => host.calls('renew').filter((frame) => frame.owner === owner).length;

/** How many times the Hub asked the host who has a request. */
const askedWho = (host: WorkHost): number => host.frames.filter((frame) => frame.owner === '_hub' && frame.op.action === 'working').length;

/** Waits until the Hub has asked the host who has a request this many more times: the rounds of before are over by then. */
export async function afterRounds(host: WorkHost, rounds: number): Promise<void> {
  const seen = askedWho(host);
  await until(() => askedWho(host) >= seen + rounds, rounds + ' 轮 Hub 问宿主谁有活在做');
}

/** Waits for a renewal issued after this call. A frame already in transit may have been signed before the test advanced the clock. */
export async function nextRenewal(host: WorkHost, owner: string): Promise<Credential> {
  await afterRounds(host, 1);
  const before = renewalsFor(host, owner);
  await until(() => renewalsFor(host, owner) > before, 'Hub 又给宿主一份他的凭据');
  return heldFor(host, owner)!;
}

/** The question the host asks the Hub's MCP endpoint first: is this credential taken at this address (the same one mcpAccepts of support/bot.ts asks). */
export async function takenAt(credential: Credential): Promise<boolean> {
  const response = await fetch(credential.url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + credential.token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  await response.text();
  return response.status === 200;
}

/** The host works with the Hub's tools as the host does: the MCP endpoint at the credential's address, with the credential and nothing else. */
export async function actingWith(credential: Credential): Promise<McpClient> {
  const hub = {
    async client(token: string) {
      const client = new Client({ name: 'synthetic-bot-host', version: '0.0.0' }, sharedValidator);
      await client.connect(new StreamableHTTPClientTransport(new URL(credential.url), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
      await client.listTools();
      return {
        client,
        listTools: () => client.listTools(),
        call: async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as ToolCallResult,
        close: () => client.close(),
      };
    },
  };
  try {
    return await connect(hub as unknown as TestHub, credential.token);
  } catch (error) {
    assert.fail('宿主拿着自己手里的凭据，连不上它的地址上的 Hub：' + (error instanceof Error ? error.message : String(error)));
  }
}

// ---------------------------------------------------------------- the passwords he saved in his own Circle

/** The header his own Circle puts on each call of his to carry the key his saved passwords are sealed with. */
export const SECRET_KEY_HEADER = 'bot-member-secret-key';

export interface SavedSecret {
  schema: 'bot-member-secret@1';
  name: string;
  updatedAt: string;
  envelope: Envelope;
}

/** What his Circle keeps on the Hub of a password it saved: the name, and the value sealed with his key. The Hub is never given the value or the key. */
export function savedSecret(key: MemberKey, owner: Pick<TestUser, 'user'>, name: string, value: string): SavedSecret {
  return { schema: 'bot-member-secret@1', name, updatedAt: new Date().toISOString(), envelope: seal(key, owner.user.id + ':member-secret:' + name, value) };
}

/** The key as his Circle writes it in the header: 32 bytes in base64url. */
export const keyHeaderOf = (key: MemberKey): string => key.key.toString('base64url');

const secretPath = (name?: string): string => '/api/bot/v1/member-secrets' + (name === undefined ? '' : '/' + encodeURIComponent(name));

/** His Circle saves a sealed password on the Hub (a new value of the same name replaces the old one). */
export const saveSecret = (story: StoryHub, token: string, secret: SavedSecret): Promise<Told> => hubCall(story, token, 'PUT', secretPath(secret.name), secret);
/** The same, with more in the request than the contract has (a name of someone else as the owner, say): what a member could write by hand, and the Hub must refuse. */
export const saveSecretWith = (story: StoryHub, token: string, secret: SavedSecret, extra: Record<string, unknown>): Promise<Told> => hubCall(story, token, 'PUT', secretPath(secret.name), { ...secret, ...extra });
/** The sealed passwords the Hub keeps for whoever holds this token. */
export const listSecrets = (story: StoryHub, token: string): Promise<Told> => hubCall(story, token, 'GET', secretPath());
/** He removes one of his saved passwords. */
export const removeSecret = (story: StoryHub, token: string, name: string): Promise<Told> => hubCall(story, token, 'DELETE', secretPath(name));

/** The names the Hub lists in an answer about the saved passwords. */
export const secretNamesIn = (told: Told): string[] => (Array.isArray(told.body?.secrets) ? (told.body.secrets as SavedSecret[]).map((secret) => secret.name).sort() : []);

/** Fails, with a sentence that says what this commit lacks, when the Hub has no door for the passwords he saved in his own Circle. */
export async function needSecretDoor(story: StoryHub, token: string): Promise<void> {
  const probe = await listSecrets(story, token);
  if (probe.status !== 200 || !Array.isArray(probe.body?.secrets)) {
    throw new Error('这个版本的 Hub 没有存他自己电脑 Circle 里密码的入口：GET /api/bot/v1/member-secrets 得到 ' + probe.status + '，' + probe.said.slice(0, 160));
  }
}

/** A call of his own Circle to the bot, with the key of his saved passwords in its header when it has one. */
export async function callWithKey(story: StoryHub, token: string, op: Record<string, unknown>, key?: string): Promise<BotAnswer> {
  const response = await fetch(story.hub.url + '/api/bot/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'bot-client-version': BOT_CLIENT_VERSION, ...(key === undefined ? {} : { [SECRET_KEY_HEADER]: key }) },
    body: JSON.stringify(op),
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: response.status, headers: response.headers, body, text, said: typeof body?.message === 'string' ? body.message : text };
}

/** What a frame the Hub hands the host holds of his saved passwords. */
export interface SecretFrame extends HostFrame {
  memberSecrets?: SavedSecret[];
  memberSecretKey?: string;
}

/** The frames the Hub handed the host for this member, in order (of one action, when one is named). */
export function framesFor(host: { frames: HostFrame[] }, owner: string, action?: string): SecretFrame[] {
  return host.frames.filter((frame) => frame.owner === owner && (action === undefined || frame.op.action === action)) as SecretFrame[];
}

/** What the host does with a frame: opens each sealed copy with the key the frame came with. Without a key it opens nothing. */
export function openedIn(frame: SecretFrame): { names: string[]; values: Record<string, unknown>; keyGiven: boolean } {
  const copies = frame.memberSecrets ?? [];
  const names = copies.map((copy) => copy.name).sort();
  if (typeof frame.memberSecretKey !== 'string') return { names, values: {}, keyGiven: false };
  const values: Record<string, unknown> = {};
  for (const copy of copies) {
    try {
      values[copy.name] = openedWith(Buffer.from(frame.memberSecretKey, 'base64url'), copy.envelope);
    } catch {
      // sealed with another key: it stays shut
    }
  }
  return { names, values, keyGiven: true };
}

/** Opens one sealed copy with a key (AES-256-GCM, as his Circle sealed it); throws when the key is not the one it was sealed with. */
export function openedWith(key: Buffer, envelope: Envelope): unknown {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
  decipher.setAAD(Buffer.from(envelope.aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString('utf8'));
}

/** Places only the administrator reads, beyond the ones everyPlace of support/bot.ts reads: the page that manages the bot, the member's page, the exported call log. */
export async function placesOfTheAdministrator(story: StoryHub, member: Pick<TestUser, 'user'>): Promise<Record<string, string>> {
  const admin = await story.console();
  const places: Record<string, string> = {};
  places['管理员的「Bot 管理」页'] = (await botManagementPage(admin)).page.body;
  places['管理员看成员的页面'] = (await admin.get('/console/team/' + member.user.id)).body;
  places['管理员导出的调用日志（circle-hub logs export）'] = (await story.circleHub(['logs', 'export'])).text;
  return places;
}
