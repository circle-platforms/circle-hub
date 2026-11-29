// What the story tests of steps 16 and 17 need on top of support/bot.ts: the administrator's choice of who has the bot, a bot host
// that also speaks the second set of operations, the credential the Hub gives that host, and the places the Hub keeps a member's
// conversation state. Every call that depends on an interface is here; the cases in the two test files say only what the person
// must see.
//
// What is real: the Hub (support/story-hub.ts), the commands of "circle-hub bot ..." (scope, member-enable, member-disable, limit),
// the console's "Bot 管理" page and its forms, the member door POST /api/bot/v1, and the Hub's MCP endpoint, where the bot host
// works with the credential the Hub hands it. Nothing here calls a model: the host is a stand-in on the Hub's private socket.
//
// The stand-in (WorkHost below) is written from the Hub's side of that socket, never from Circle's bot host or from how Circle
// reads it. Where each shape comes from:
//   - the frame it receives is what handleBot of hub/server/personal-bot.ts hands over: owner (the member's id), op, version,
//     config, configVersion, route, workspace, limits.concurrencyLimit, mcpDelegation.token, memberSecrets;
//   - the operations it understands are the ones of ChatOperationV2 in contracts/src/bot.ts: discover, list_conversations,
//     history, send, new, stop, set_mode, decide, queue_status (their argument names are the contract's; send and new carry an
//     optional approval mode, which the host takes when it is started with the option reportsMode);
//   - what it answers is what handleBot reads from an answer and keeps for the conversation: conversation (a UUID), mode
//     ("auto" or "manual"), status (the values of BotConversationStatusSchema in contracts/src/bot.ts), queue_position (a number
//     or null) and pending_interaction (a document or null); a refusal carries the code and the status mapHostError of the same
//     file knows (not_found as 404, model_quota_exhausted, model_auth_failed, bot_busy).
// The contract has no shape for what a stop reports, for the question a pending approval holds or for the notice of a finished
// job: the stand-in says them in its own words, in the answer and as a line of the conversation, and a case only asks that what the
// host said reaches the member on whichever computer he reads it.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-16-bot-enable.test.ts tests/story/step-17-bot-work.test.ts
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import type { ConsoleReply } from '../../acceptance/support/console.ts';
import type { McpClient } from '../../acceptance/support/mcp.ts';
import {
  BOT_MODEL, botCall, botManagementPage, formsOf, newModelKey, submit, tokenIdOf, type BotAnswer, type BotHost, type HostFrame, type HostMessage, type HostReply, type PageForm,
} from './bot.ts';
import { BUG, MIND_MAP, openStory, openStoryHub, pageText, type CommandRun, type Systems, type StoryHub } from './story-hub.ts';

// ---------------------------------------------------------------- who has the bot: the administrator's choice

/** The administrator chooses that only the members he enables have the bot ("circle-hub bot scope selected"). */
export async function chooseSelectedMembers(story: StoryHub): Promise<void> {
  const run = await story.circleHub(['bot', 'scope', 'selected']);
  assert.equal(run.code, 0, '管理员选不了「只有启用的成员才有机器人」：这个提交没有 circle-hub bot scope，或它失败了：\n' + run.text);
}

export async function enableMember(story: StoryHub, member: Pick<TestUser, 'user'>): Promise<void> {
  const run = await story.circleHub(['bot', 'member-enable', member.user.name]);
  assert.equal(run.code, 0, '管理员给不了成员启用机器人：这个提交没有 circle-hub bot member-enable，或它失败了：\n' + run.text);
}

export async function disableMember(story: StoryHub, member: Pick<TestUser, 'user'>): Promise<void> {
  const run = await story.circleHub(['bot', 'member-disable', member.user.name]);
  assert.equal(run.code, 0, '管理员停不了成员的机器人：这个提交没有 circle-hub bot member-disable，或它失败了：\n' + run.text);
}

/**
 * The administrator saves the model connection and enables the bot for exactly these members: the Bot 管理 page's choice of who
 * has it (the goal: "选择给哪些成员启用机器人。被启用的成员才有机器人"). Every other member has none.
 */
export async function enableOnly(story: StoryHub, members: readonly TestUser[], options: { key?: string } = {}): Promise<{ key: string }> {
  const saved = await saveModel(story, options.key);
  await chooseSelectedMembers(story);
  for (const member of members) await enableMember(story, member);
  return saved;
}

/** The model connection of the Bot 管理 page, saved with "circle-hub bot set" (the key from standard input). */
export async function saveModel(story: StoryHub, key: string = newModelKey()): Promise<{ key: string }> {
  const run = await story.circleHub(['bot', 'set'], { secrets: { 'bot-model': JSON.stringify({ ...BOT_MODEL, key }) } });
  assert.equal(run.code, 0, '管理员保存机器人的模型连接：\n' + run.text);
  return { key };
}

// ---------------------------------------------------------------- the Bot 管理 page: one row a member

export interface MemberRow {
  /** The row as the administrator reads it, the buttons left out: the name, the role, whether the bot is enabled. */
  text: string;
  /** The forms of the row: the buttons that enable or disable the member. */
  forms: PageForm[];
}

/** The row of a member on the page. Null when the page has no row for him. */
export function memberRow(html: string, name: string): MemberRow | null {
  for (const [, inner] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (!pageText(inner!).includes(name)) continue;
    return { text: pageText(inner!.replace(/<form\b[\s\S]*?<\/form>/g, ' ')), forms: formsOf(inner!) };
  }
  return null;
}

/** What a row says about the bot of its member: enabled, not enabled, or nothing the reader can tell. */
export function rowSays(row: MemberRow): 'enabled' | 'not-enabled' | 'unclear' {
  if (/未启用|尚未启用|没有启用|停用/.test(row.text)) return 'not-enabled';
  return /启用/.test(row.text) ? 'enabled' : 'unclear';
}

/** The button of a member's row that enables him (or the one that disables him). */
export function rowButton(row: MemberRow, member: Pick<TestUser, 'user'>, what: 'enable' | 'disable'): PageForm | null {
  const wanted = what === 'enable' ? /启用/ : /停用/;
  return row.forms.find((form) => Object.values(form.fields).includes(member.user.id) && wanted.test(form.text) && !(what === 'enable' && /停用/.test(form.text))) ?? null;
}

/** The form of the page that chooses who has the bot, and the value of its option that means "only the members enabled one by one". */
export function scopeChoice(html: string): { form: PageForm; field: string; selected: string } | null {
  const form = formsOf(html).find((candidate) => 'scope' in candidate.fields);
  if (form === undefined) return null;
  const options = [...form.html.matchAll(/<option\b[^>]*\svalue="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(([, value, label]) => ({ value: value!, label: label!.trim() }));
  const only = options.find((option) => /仅|只|勾选/.test(option.label));
  return only === undefined ? null : { form, field: 'scope', selected: only.value };
}

// ---------------------------------------------------------------- the host: Circle's bot host, with the second set of operations

export type Mode = 'auto' | 'manual';
export type Status = 'idle' | 'queued' | 'running' | 'awaiting_decision' | 'interrupted' | 'done';

export interface WorkFrame extends HostFrame {
  /** The member's own folder on the Hub's machine, where the host works for him (handleBot: workspace). */
  workspace?: string;
  limits?: { concurrencyLimit?: number };
  /** The credential the host calls the Hub's MCP endpoint with, for this member (handleBot: mcpDelegation.token). */
  mcpDelegation?: { token?: string };
  memberSecrets?: unknown[];
}

export interface PendingApproval {
  interactionId: string;
  kindType: 'approval';
  prompt: string;
  command: string;
}

export interface StopReport {
  activeStep: string;
  completedSteps: string[];
  notDone: string[];
}

export interface WorkHost extends BotHost {
  frames: WorkFrame[];
  calls(action?: string): WorkFrame[];
  /** The approval mode of the member's conversation as the host works with it: auto until he sets manual. */
  modeOf(owner: string): Mode;
  /** The member's next message needs his approval before the host acts (in manual mode the host asks and waits; in auto it just acts). */
  willAsk(owner: string, ask: { prompt: string; command: string }): void;
  /** From now on every message starts a long job; the Hub's concurrency limit decides how many run at once and the rest wait. */
  workInBackground(): void;
  /** The member's long job ends: his answer is written and the next one waiting starts. */
  finishJob(owner: string): HostMessage;
  jobs(): { running: string[]; waiting: string[] };
  /** What the host says when this member stops it. */
  stopReport(owner: string, report: StopReport): void;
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

interface Conv {
  id: string;
  seq: number;
  messages: HostMessage[];
  requests: Map<string, unknown>;
  /** What the member set (null until he sets one: the host keeps its default to itself and does not announce it). */
  mode: Mode | null;
  status: Status;
  pending: PendingApproval | null;
  job: 'running' | 'waiting' | null;
  lastText: string;
}

const freshConversation = (): Conv => ({ id: randomUUID(), seq: 0, messages: [], requests: new Map(), mode: null, status: 'idle', pending: null, job: null, lastText: '' });

/** How the stand-in host behaves where the contract leaves it open. */
export interface WorkHostOptions {
  /**
   * The host keeps the approval mode the way a host that is the source of it does: it says its mode in every answer it gives about a
   * conversation (auto until a mode is set to it, the default of the page) and takes the mode a send or a new carries (ChatOperationV2 of
   * contracts/src/bot.ts has an optional mode on both). What the Hub keeps for a conversation is what handleBot reads out of these answers.
   * Without the option the host says its mode only after it was set and ignores the mode of a send.
   */
  reportsMode?: boolean;
}

/** Starts the stand-in bot host on the socket the Hub hands the real one its work over; closed when the test ends. */
export async function startWorkHost(story: StoryHub, t?: { after(fn: () => Promise<void>): void }, options: WorkHostOptions = {}): Promise<WorkHost> {
  const folder = join(story.hub.records.dataDir, 'bot-runtime');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  const socket = join(folder, 'host.sock');
  const frames: WorkFrame[] = [];
  const conversations = new Map<string, Conv>();
  const overrides = new Map<string, HostReply | ((frame: HostFrame) => HostReply)>();
  const asks = new Map<string, { prompt: string; command: string }>();
  const stopReports = new Map<string, StopReport>();
  const running: string[] = [];
  const waiting: string[] = [];
  let gate: { arrived: PromiseWithResolvers<void>; finished: PromiseWithResolvers<void>; released: PromiseWithResolvers<void> } | null = null;
  let cancelled = 0;
  let background = false;
  let limit = Number.POSITIVE_INFINITY;

  const conversation = (owner: string): Conv => {
    let found = conversations.get(owner);
    if (found === undefined) {
      found = freshConversation();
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
  const positionOf = (owner: string): number | null => (waiting.includes(owner) ? waiting.indexOf(owner) + 1 : null);
  /** What the host reports about a conversation with every answer: the fields the Hub keeps for it. */
  const view = (owner: string, where: Conv) => ({
    ...(where.mode === null && options.reportsMode !== true ? {} : { mode: where.mode ?? 'auto' }),
    status: where.status,
    queue_position: positionOf(owner),
    pending_interaction: where.pending,
  });
  const carriedMode = (frame: WorkFrame): Mode | null => (options.reportsMode === true && (frame.op.mode === 'manual' || frame.op.mode === 'auto') ? frame.op.mode : null);
  const leave = (owner: string): void => {
    for (const line of [running, waiting]) {
      const at = line.indexOf(owner);
      if (at >= 0) line.splice(at, 1);
    }
  };
  const promote = (): void => {
    while (waiting.length > 0 && running.length < limit) {
      const next = waiting.shift()!;
      running.push(next);
      const where = conversation(next);
      where.job = 'running';
      where.status = 'running';
    }
  };

  async function answer(frame: WorkFrame): Promise<HostReply> {
    const action = frame.op.action;
    const wanted = overrides.get(action);
    if (wanted !== undefined) return typeof wanted === 'function' ? wanted(frame) : wanted;
    // The Hub's own questions. "working" is the one it asks before it takes a bot away from a member (hub/server/bot-running.ts) and on
    // its renewal timer (hub/server/bot-renewal.ts): the members who have a request queued or running, the ones of the two lines of jobs.
    if (frame.owner === '_hub') return { body: action === 'working' ? { members: [...running, ...waiting] } : { ok: true } };
    if (frame.owner === 'channel') return action === 'claim' ? { body: { delivery: null } } : { body: { ok: true } };
    // Without a model connection the host has nothing to answer with.
    if (frame.config === null || frame.config === undefined) return { status: 503, body: { code: 'bot_not_enabled', message: 'the host has no model connection' } };
    if (typeof frame.limits?.concurrencyLimit === 'number') limit = frame.limits.concurrencyLimit;
    const owner = frame.owner;
    const where = conversation(owner);
    const known = (id: unknown): boolean => id === where.id;
    const missing: HostReply = { status: 404, body: { code: 'not_found', message: 'no such conversation' } };
    switch (action) {
      case 'test':
        return { body: { tested: true } };
      case 'discover':
        return { body: { conversation: where.id, last: where.seq, ...view(owner, where) } };
      case 'history': {
        if (!known(frame.op.conversation)) return missing;
        const after = Number(frame.op.after ?? 0);
        return { body: { conversation: where.id, messages: where.messages.filter((message) => message.seq > after), last: where.seq, ...view(owner, where) } };
      }
      case 'new': {
        leave(owner);
        const fresh = freshConversation();
        fresh.mode = carriedMode(frame);
        conversations.set(owner, fresh);
        return { body: { conversation: fresh.id, ...view(owner, fresh) } };
      }
      case 'list_conversations':
        return { body: { conversations: [{ conversation_id: where.id, messages: where.messages.length, ...view(owner, where) }] } };
      case 'queue_status':
        if (frame.op.conversation !== undefined && !known(frame.op.conversation)) return missing;
        return { body: { conversation: where.id, ...view(owner, where) } };
      case 'set_mode':
        if (!known(frame.op.conversation)) return missing;
        where.mode = frame.op.mode === 'manual' ? 'manual' : 'auto';
        return { body: { conversation: where.id, ...view(owner, where) } };
      case 'decide': {
        if (!known(frame.op.conversation)) return missing;
        const pending = where.pending;
        let decided = false;
        if (pending !== null && pending.interactionId === frame.op.interactionId) {
          decided = true;
          where.pending = null;
          where.status = 'idle';
          if (frame.op.decision === 'deny') append(owner, 'notice', '没有执行：' + pending.command + '（他没有同意）', 'host');
          else if (frame.op.decision === 'answer') append(owner, 'notice', '收到他的回答，接着做', 'host');
          else {
            append(owner, 'notice', '已执行：' + pending.command + '（他同意了）', 'host');
            append(owner, 'assistant', '合成回答：' + where.lastText, 'host');
          }
        }
        return { body: { conversation: where.id, decided, ...view(owner, where) } };
      }
      case 'stop': {
        if (!known(frame.op.conversation)) return missing;
        leave(owner);
        where.job = null;
        where.pending = null;
        where.status = 'interrupted';
        const report = stopReports.get(owner);
        append(owner, 'notice', report === undefined ? '已停止' : '已停止：停在「' + report.activeStep + '」；已经做完、不会撤销的：' + report.completedSteps.join('、') + '；没有做的：' + report.notDone.join('、'), 'host');
        promote();
        return { body: { stopped: true, conversation: where.id, ...(report === undefined ? {} : report), ...view(owner, where) } };
      }
      case 'send': {
        if (!known(frame.op.conversation)) return missing;
        const request = String(frame.op.request);
        if (where.requests.has(request)) return { body: where.requests.get(request) };
        where.mode = carriedMode(frame) ?? where.mode;
        const text = String(frame.op.text ?? '');
        const said = append(owner, 'user', text, 'circle', typeof frame.op.replyTo === 'string' ? frame.op.replyTo : undefined);
        where.lastText = text;
        const held = gate;
        gate = null;
        if (held !== null) {
          held.arrived.resolve();
          await held.released.promise;
        }
        const ask = asks.get(owner);
        if (ask !== undefined) {
          asks.delete(owner);
          if (where.mode === 'manual') {
            where.pending = { interactionId: randomUUID(), kindType: 'approval', prompt: ask.prompt, command: ask.command };
            where.status = 'awaiting_decision';
            append(owner, 'assistant', ask.prompt + '（要他同意）', 'host');
          } else {
            append(owner, 'notice', '已执行：' + ask.command + '（自动模式，没有问他）', 'host');
            append(owner, 'assistant', '合成回答：' + text, 'host');
          }
        } else if (background) {
          if (where.job === null) {
            if (running.length < limit) {
              running.push(owner);
              where.job = 'running';
              where.status = 'running';
            } else {
              waiting.push(owner);
              where.job = 'waiting';
              where.status = 'queued';
            }
          }
        } else {
          append(owner, 'assistant', '合成回答：' + text, 'host');
        }
        const done = { accepted: true, conversation: where.id, seq: said.seq, ...view(owner, where) };
        where.requests.set(request, done);
        held?.finished.resolve();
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
      const frame = (await readJson(request)) as WorkFrame;
      frames.push(frame);
      reply(response, await answer(frame));
    } catch (error) {
      reply(response, { status: 500, body: { code: 'host_failed', message: String(error) } });
    }
  });
  let listening = false;
  const host: WorkHost = {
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
    modeOf: (owner) => conversation(owner).mode ?? 'auto',
    willAsk(owner, ask) {
      asks.set(owner, ask);
    },
    workInBackground() {
      background = true;
    },
    finishJob(owner) {
      const where = conversation(owner);
      leave(owner);
      where.job = null;
      where.status = 'idle';
      const written = append(owner, 'assistant', '合成回答：' + where.lastText, 'host');
      promote();
      return written;
    },
    jobs: () => ({ running: [...running], waiting: [...waiting] }),
    stopReport(owner, report) {
      stopReports.set(owner, report);
    },
  };
  await host.start();
  t?.after(() => host.stop());
  return host;
}

/** A Hub with the stand-in host listening on its private socket; both are closed when the test ends. */
export async function openWorkHub(t: { after(fn: () => Promise<void>): void }, options: { postgres: TemporaryPostgres; packs?: string[]; host?: WorkHostOptions }): Promise<{ story: StoryHub; host: WorkHost }> {
  const story = await openStoryHub({ postgres: options.postgres, packs: options.packs ?? [] });
  t.after(() => story.close());
  const host = await startWorkHost(story, t, options.host);
  return { story, host };
}

/** The same with the Hub's business systems (the synthetic PLM and agile platform) and the workflows that read them. */
export async function openWorkStory(t: { after(fn: () => Promise<void>): void }, options: { postgres: TemporaryPostgres; packs?: string[] }): Promise<{ story: StoryHub; systems: Systems; host: WorkHost }> {
  const { story, systems } = await openStory(t, { postgres: options.postgres, ...(options.packs === undefined ? {} : { packs: options.packs }) });
  const host = await startWorkHost(story, t);
  return { story, systems, host };
}

// ---------------------------------------------------------------- the credential the Hub gives the host for a member

export const NO_CREDENTIAL = '这个提交没有把机器人代他调用 Hub 的凭据转给机器人宿主：宿主收到的调用里没有这样的凭据';

/**
 * The member's computer talks to his bot; the Hub then hands the host a credential for this member with the call, and the host
 * calls the Hub's MCP endpoint with it. This is that credential, as the host received it.
 */
export async function botCredential(story: StoryHub, host: WorkHost, member: Pick<TestUser, 'token' | 'user'>): Promise<string> {
  const opened = await botCall(story, member.token, { action: 'discover' });
  assert.equal(opened.status, 200, '他的电脑打开机器人：' + opened.text);
  const handed = host.calls().filter((frame) => frame.owner === member.user.id && typeof frame.mcpDelegation?.token === 'string' && frame.mcpDelegation.token.length > 0).at(-1);
  assert.ok(handed !== undefined, NO_CREDENTIAL);
  return handed.mcpDelegation!.token!;
}

/** The Hub's MCP endpoint, as the host reaches it: with the credential and nothing else. Fails with a sentence when the Hub does not accept it. */
export async function asHost(story: StoryHub, credential: string): Promise<McpClient> {
  try {
    return await story.mcp({ token: credential });
  } catch (error) {
    assert.fail('机器人宿主拿着 Hub 转给它的凭据，连不上 Hub 的 MCP 入口：' + (error instanceof Error ? error.message : String(error)));
  }
}

/** The names of the tools the Hub lists for a credential (a member's own token or the host's). */
export async function toolNames(story: StoryHub, token: string): Promise<string[]> {
  const client = await story.hub.client(token);
  return (await client.listTools()).tools.map((tool) => tool.name).sort();
}

// ---------------------------------------------------------------- what an answer tells about a conversation

function objectsOf(value: unknown): Array<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = [];
  const queue: unknown[] = [value];
  while (queue.length > 0) {
    const item = queue.shift();
    if (Array.isArray(item)) queue.push(...item);
    else if (item !== null && typeof item === 'object') {
      found.push(item as Record<string, unknown>);
      queue.push(...Object.values(item));
    }
  }
  return found;
}

export interface ConversationState {
  mode: string | undefined;
  status: string | undefined;
  position: number | null;
  pending: unknown;
}

/** What an answer tells about one conversation: the object in it that names the conversation and carries its mode, status, place in the queue or pending approval. */
export function stateIn(body: unknown, conversation: string): ConversationState | null {
  const named = objectsOf(body).filter((item) => [item.conversation_id, item.conversation, item.conversationId].includes(conversation));
  const carrying = named.find((item) => 'mode' in item) ?? named.find((item) => 'status' in item || 'queue_position' in item || 'pending_interaction' in item);
  if (carrying === undefined) return null;
  return {
    mode: typeof carrying.mode === 'string' ? carrying.mode : undefined,
    status: typeof carrying.status === 'string' ? carrying.status : undefined,
    position: typeof carrying.queue_position === 'number' ? carrying.queue_position : null,
    pending: carrying.pending_interaction ?? null,
  };
}

/** The interaction a pending approval holds, as the id the member answers it with (null when nothing is pending). */
export function pendingId(state: ConversationState | null): string | null {
  const pending = state?.pending;
  if (pending === null || pending === undefined || typeof pending !== 'object') return null;
  const id = (pending as Record<string, unknown>).interactionId ?? (pending as Record<string, unknown>).interaction_id ?? (pending as Record<string, unknown>).id;
  return typeof id === 'string' ? id : null;
}

// ---------------------------------------------------------------- the member's own folder on the Hub's machine

/** The files that lie in the member's workspace, in its inbox: name and bytes. */
export async function inboxOf(workspace: string): Promise<Array<{ name: string; bytes: Buffer }>> {
  const names = await readdir(join(workspace, 'inbox')).catch(() => [] as string[]);
  const files: Array<{ name: string; bytes: Buffer }> = [];
  for (const name of names) files.push({ name, bytes: await readFile(join(workspace, 'inbox', name)) });
  return files;
}

/** Whether a path is a folder on the Hub's machine. */
export async function isFolder(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() === true;
}

/** Whether one path lies inside the other (or is it). */
export const lieWithin = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(outer.endsWith('/') ? outer : outer + '/');

// ---------------------------------------------------------------- comparing two answers of the same question

/** What an answer of a tool tells, to compare two answers to one question: whether it failed, what it says and what it carries (the trace is new every time). */
export function factsOf(answer: { isError: boolean; text: string; out: unknown }): { isError: boolean; text: string; out: unknown } {
  const { trace: _trace, ...rest } = answer.out as Record<string, unknown>;
  return { isError: answer.isError, text: answer.text, out: rest };
}

/** The business system is given to a team of exactly these members (circle-hub team create, team add, resource assign --team). */
export async function giveResourceToOnly(story: StoryHub, resource: string, members: readonly TestUser[], team: string = 'synthetic-team-' + randomUUID().slice(0, 6)): Promise<void> {
  const created = await story.circleHub(['team', 'create', team]);
  assert.equal(created.code, 0, created.text);
  for (const member of members) {
    const added = await story.circleHub(['team', 'add', team, member.user.name]);
    assert.equal(added.code, 0, added.text);
  }
  const assigned = await story.circleHub(['resource', 'assign', await story.resourceId(resource), '--team=' + team]);
  assert.equal(assigned.code, 0, assigned.text);
}

/** The administrator sets how many members' bots work at once (circle-hub bot limit). */
export async function setLimit(story: StoryHub, limit: number): Promise<void> {
  const run = await story.circleHub(['bot', 'limit', String(limit)]);
  assert.equal(run.code, 0, '管理员定不了机器人同时做的上限：这个提交没有 circle-hub bot limit，或它失败了：\n' + run.text);
}

// ---------------------------------------------------------------- the second set of operations of the member door (POST /api/bot/v1)

export type Decision = 'allow_once' | 'allow_session' | 'deny' | 'answer';

/** He sets the approval of a conversation ("auto" or "manual"). */
export const setMode = (story: StoryHub, token: string, conversation: string, mode: Mode): Promise<BotAnswer> => botCall(story, token, { action: 'set_mode', conversation, mode });

/** He answers something the bot left in the conversation for him: allows it, denies it, or answers it. */
export const decide = (story: StoryHub, token: string, conversation: string, interaction: string, decision: Decision): Promise<BotAnswer> =>
  botCall(story, token, { action: 'decide', conversation, interactionId: interaction, decision });

/** What the Hub tells of a conversation's approval mode, pending approval and place in the queue (of the member's current conversation when none is named). */
export const queueStatus = (story: StoryHub, token: string, conversation?: string): Promise<BotAnswer> =>
  botCall(story, token, conversation === undefined ? { action: 'queue_status' } : { action: 'queue_status', conversation });

export const listConversations = (story: StoryHub, token: string): Promise<BotAnswer> => botCall(story, token, { action: 'list_conversations' });

/** A message with files attached; the files were put in his space first (support/bot.ts putFile). */
export const sendWithFiles = (story: StoryHub, token: string, conversation: string, text: string, files: Array<{ sha256: string; size: number; name: string }>): Promise<BotAnswer> =>
  botCall(story, token, { action: 'send', conversation, request: randomUUID(), text, files });

// ---------------------------------------------------------------- what an administrator, a member or the host does through the commands and the console

export interface Attempt {
  command: CommandRun;
  form: ConsoleReply;
  scope: ConsoleReply;
}

/** The member himself tries to enable the bot: the command with his own token, and the console's two forms with his own session. */
export async function tryEnablingAsMember(story: StoryHub, member: TestUser): Promise<Attempt> {
  const command = await story.circleHub(['bot', 'member-enable', member.user.name], { token: member.token });
  const web = await story.console(member);
  const csrf = formsOf((await web.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const form = await web.post('/console/admin/do/bot-member-enable', { csrf, user: member.user.id });
  const scope = await web.post('/console/admin/do/bot-scope', { csrf, scope: 'all' });
  return { command, form, scope };
}

/** The member himself tries to change how many bots work at once. */
export const tryLimitAsMember = (story: StoryHub, member: TestUser, limit: number): Promise<CommandRun> => story.circleHub(['bot', 'limit', String(limit)], { token: member.token });

/** The administrator sets that limit with the form of the Bot 管理 page. Null as the status when the page has no such form. */
export async function setLimitOnPage(story: StoryHub, limit: number): Promise<{ named: boolean; status: number | null }> {
  const web = await story.console();
  const { named, page } = await botManagementPage(web);
  const form = formsOf(page.body).find((candidate) => 'limit' in candidate.fields);
  if (form === undefined) return { named, status: null };
  return { named, status: (await submit(web, form, { limit: String(limit) })).status };
}

/** One of his computers is disconnected: its token is revoked. */
export async function revokeComputer(story: StoryHub, member: TestUser, computer: { name: string }): Promise<void> {
  const run = await story.circleHub(['token', 'revoke', await tokenIdOf(story, member, computer)]);
  assert.equal(run.code, 0, run.text);
}

/** The administrator stops a member's account. */
export async function disableAccount(story: StoryHub, member: Pick<TestUser, 'user'>): Promise<void> {
  const run = await story.circleHub(['user', 'disable', member.user.name]);
  assert.equal(run.code, 0, run.text);
}

/** The administrator gives a business system (by the name it was connected with) to every member. */
export async function giveResourceToAll(story: StoryHub, resource: string): Promise<void> {
  const run = await story.circleHub(['resource', 'assign', await story.resourceId(resource), '--all']);
  assert.equal(run.code, 0, run.text);
}

// ---------------------------------------------------------------- what a member's Circle (or the host, with its credential) asks the Hub's tools

/** The questions to the knowledge of the Hub that a member's Circle can ask: read a skill's description, find by words. */
export const knowledgeQuestions = (skill: string): Array<['list_task_packs' | 'get_nodes', Record<string, unknown>]> => [
  ['list_task_packs', { pack_id: skill }],
  ['get_nodes', { pack: skill }],
  ['get_nodes', { search: '并发连接数', scope: 'all' }],
];

/** The description (SKILL.md) of a skill the Hub carries, as a client reads it. */
export async function skillTextOf(client: McpClient, skill: string): Promise<string> {
  return (await client.call('get_nodes', { pack: skill })).out.skill_file?.text ?? '';
}

/** Starts the workflow that reads a defect of the connected business system. */
export const startReadOfDefect = (client: McpClient, bug: string = BUG.readable) => client.call('start_run', { pack: 'source-read', inputs: { defect: { external: 'plm:bug:' + bug } } });

/** Starts the workflow that reads the mind map of the connected agile platform. */
export const startReadOfMindMap = (client: McpClient) => client.call('start_run', { pack: 'source-read', inputs: { mindmap: { external: 'agile:mindmap:' + MIND_MAP } } });

/** Reads what a reference points at (a source a run read, or the record of a run). */
export const readReference = (client: McpClient, reference: string) => client.call('get_nodes', { reference });

/** The calls of the Hub's call record that this member may see, narrowed by a run or by an account. */
export async function observedCalls(story: StoryHub, who: Pick<TestUser, 'token'>, filter: { run?: string; user?: string }): Promise<Array<{ user: string | null; tool: string; run: string | null }>> {
  const seen = (await (await story.mcp(who)).call('get_nodes', { observability: { calls: filter } })).out.observability;
  return seen !== undefined && 'calls' in seen ? seen.calls : [];
}

/** The ids of the workflows and skills the Hub lists for whoever holds this token (a member's own or the host's credential). */
export async function packsOf(story: StoryHub, token: string): Promise<string[]> {
  return (await (await story.mcp({ token })).call('list_task_packs', {})).out.packs.map((pack) => pack.id);
}
