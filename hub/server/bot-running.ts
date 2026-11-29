// A member's bot may not be cancelled while it runs a task (the owner's decision of 2026-11-29: 「成员的机器人在跑的时候不允许取消」).
//
// Three commands of the administrator take a bot away from members: `bot member-disable` (one member's), `bot scope selected` (every member who is not
// enabled one by one) and `bot disable` (the model connection, and with it every member's). The console's forms run these commands (decision 122), so the
// rule lives in the commands (cli-admin.ts calls refuseWhileRunning before it writes anything) and holds for the console as for the command line, with the
// same answer. Not touched: his own `stop` (a call of his at the member door), replacing the model connection (`bot set`: the bot stays and a leaked key must
// stay replaceable while members work) and what happens to his account (`user disable` and `user delete` cut his credentials at once, as before).
//
// How the Hub knows that a bot works. Only the host does: the Hub asks it what its renewal timer asks (bot-renewal.ts), who has a request queued or
// running, and believes the members it names. What the Hub keeps for a conversation (bot_conversation_states: the status of the host's latest report on it
// and the time of that report) can be old, so it never decides whether a task runs now; it only dates the task for the administrator. The host reports no
// time at which a request began and the Hub keeps none, so the answer gives the latest time the Hub recorded one of his conversations as running (or
// queued, or waiting for his decision), and says that it recorded none when it did not.
//
// When the Hub cannot tell. A host that is there and gives no usable answer (an error, no list, no answer in time, a runtime folder the Hub does not trust)
// leaves the Hub not knowing whether a task runs: nothing is taken away, and the answer names what is missing and what the administrator does next. No host
// on this machine (no socket, or a socket nobody listens on any more) is different: there is nothing to run a task, as bot-renewal.ts already reads it, and
// the command goes on as it always did. Otherwise an administrator could not withdraw a bot from a host that is down, which is what he needs to do then.
import type { BotEnabledScope, BotConversationStatus } from '../../contracts/src/bot.ts';
import { ConflictError, RecordsError } from '../records/api.ts';
import { botError } from './access-auth.ts';
import { isMemberId } from './bot-delegation.ts';
import { WORKING_QUESTION } from './bot-renewal.ts';

/** What the host answered to a frame (callBot of personal-bot.ts). */
export interface HostAnswer {
  status: number;
  body: unknown;
  /** Set when the call itself failed (no connection, no answer in time, an answer that is no JSON, a runtime folder the Hub does not trust). */
  adminDetail?: string;
  /** The runtime folder or the socket in it is not there. */
  socketAbsent?: boolean;
  /** The socket is there and nobody listens on it: a host that died without taking it away. */
  connectionRefused?: boolean;
}

export type HostCall = (frame: unknown) => Promise<HostAnswer>;

export type WhoWorks =
  | { kind: 'named'; members: ReadonlySet<string> }
  | { kind: 'no-host' }
  | { kind: 'no-answer'; why: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Asks the host which members have a request queued or running. What the host names is believed as far as ids of the form the Hub gives, once each. */
export async function askWhoWorks(callHost: HostCall): Promise<WhoWorks> {
  let answer: HostAnswer;
  try {
    answer = await callHost(WORKING_QUESTION);
  } catch {
    return { kind: 'no-answer', why: '向它提问时出了错' };
  }
  if (answer.socketAbsent === true || answer.connectionRefused === true) return { kind: 'no-host' };
  if (answer.status === 200) {
    if (isRecord(answer.body) && Array.isArray(answer.body.members)) return { kind: 'named', members: new Set(answer.body.members.filter(isMemberId)) };
    return { kind: 'no-answer', why: '它的回答里没有成员清单' };
  }
  // What the host said is not repeated: only that it did not give an answer, and in which way.
  return { kind: 'no-answer', why: answer.adminDetail !== undefined ? '没有连上它，或它没有按时回答' : `它回答了错误，状态 ${answer.status}` };
}

/** What the rule reads of the Hub's stores (PgBotStore and Principals satisfy it). */
export interface CancelScene {
  /** Whether the Hub has a model connection: without one nobody has a bot to lose. */
  modelConfigured(): Promise<boolean>;
  bot: {
    isMemberEnabled(userId: string): Promise<boolean>;
    getSettings(): Promise<{ enabled_scope: BotEnabledScope }>;
    listMemberEnablements(): Promise<ReadonlyArray<{ user_id: string; enabled: boolean }>>;
    listConversationStates(owner: string): Promise<ReadonlyArray<{ status: BotConversationStatus; updated_at: string }>>;
  };
  principals: { get(id: string): Promise<{ name: string; disabled: boolean; deleted_at?: string | null } | null> };
  callHost: HostCall;
}

/** What the administrator is about to do to a bot. */
export type Cancelling = { what: 'member'; member: { id: string; name: string } } | { what: 'scope-selected' } | { what: 'model' };

/** The statuses of a conversation that say the bot has a task of his: the ones the host's own question counts (queued or running) and one that waits for his decision. */
const AT_WORK: ReadonlySet<BotConversationStatus> = new Set(['running', 'queued', 'awaiting_decision']);

const NEXT_WHILE_RUNNING = '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以取消';
const NEXT_UNANSWERED = '请管理员检查机器人宿主（「Bot 管理」页上的运行状态），宿主回答以后再试';

const sentence = (text: string): string => text.trim().replace(/[。.!！?？]+$/u, '') + '。';

/** An instant as the administrator reads it: its local time, to the minute. */
function minuteOf(iso: string): string {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/**
 * The call error of the repository (hub/server/call-error-category.ts: the category word of the code, a sentence of fact, a sentence of next step) in the two
 * parts a command prints, the message after "错误：" and the fix after "处理：".
 */
function words(code: 'BOT_CONFLICT' | 'BOT_UPSTREAM_UNAVAILABLE', fact: string, next: string): { message: string; fix: string } {
  const whole = botError(code, fact, next).message;
  const fix = sentence(next);
  return { message: whole.slice(0, whole.length - fix.length), fix };
}

/** The latest time the Hub recorded one of his conversations as at work, or null when it recorded none. */
async function latestAtWork(scene: CancelScene, id: string): Promise<string | null> {
  let latest: string | null = null;
  for (const row of await scene.bot.listConversationStates(id)) {
    if (AT_WORK.has(row.status) && (latest === null || Date.parse(row.updated_at) > Date.parse(latest))) latest = row.updated_at;
  }
  return latest;
}

/** The member who has a bot to lose now (an account that can use it, a model connection, the bot enabled for him); null for anyone else. */
async function ownerOfBot(scene: CancelScene, id: string): Promise<{ name: string } | null> {
  const account = await scene.principals.get(id);
  if (account === null || account.disabled || (account.deleted_at ?? null) !== null) return null;
  return (await scene.modelConfigured()) && (await scene.bot.isMemberEnabled(id)) ? { name: account.name } : null;
}

/**
 * Throws when this action would take the bot from a member whose bot works (ConflictError, BOT_CONFLICT), or when the Hub cannot tell whether one does
 * because the host gave no usable answer (RecordsError, BOT_UPSTREAM_UNAVAILABLE). Returns when nothing is taken from anyone who has a task, or when there
 * is no host on this machine. It writes nothing and tells the host nothing but the question.
 */
export async function refuseWhileRunning(scene: CancelScene, cancelling: Cancelling): Promise<void> {
  // Can this action take a bot from anyone at all? If not, the host is not asked.
  if (!(await scene.modelConfigured())) return;
  if (cancelling.what === 'member' && (await ownerOfBot(scene, cancelling.member.id)) === null) return;
  if (cancelling.what === 'scope-selected' && (await scene.bot.getSettings()).enabled_scope === 'selected') return;

  const asked = await askWhoWorks(scene.callHost);
  if (asked.kind === 'no-host') return;
  if (asked.kind === 'no-answer') {
    const what = cancelling.what === 'member' ? `成员 ${cancelling.member.name} 的机器人是不是正在运行任务，所以没有取消它` : '有没有成员的机器人正在运行任务，所以没有做这次操作';
    const { message, fix } = words('BOT_UPSTREAM_UNAVAILABLE', `机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（${asked.why}），Hub 不知道${what}`, NEXT_UNANSWERED);
    throw new RecordsError(message, { code: 'BOT_UPSTREAM_UNAVAILABLE', fix });
  }

  // The members of the host's answer to whom this action would do it: those who have the bot now and would not have it afterwards.
  const kept = cancelling.what === 'scope-selected' ? new Map((await scene.bot.listMemberEnablements()).map((row) => [row.user_id, row.enabled])) : null;
  const named = cancelling.what === 'member' ? (asked.members.has(cancelling.member.id) ? [cancelling.member.id] : []) : [...asked.members].sort();
  const losing: Array<{ name: string; at: string | null }> = [];
  for (const id of named) {
    if (kept?.get(id) === true) continue;
    const owner = await ownerOfBot(scene, id);
    if (owner !== null) losing.push({ name: owner.name, at: await latestAtWork(scene, id) });
  }
  if (losing.length === 0) return;

  const when = (at: string | null): string => (at === null ? 'Hub 没有记下它是什么时候开始运行的' : `Hub 最近一次记下它在运行是 ${minuteOf(at)}`);
  const fact =
    losing.length === 1
      ? `成员 ${losing[0]!.name} 的机器人正在运行任务，${when(losing[0]!.at)}，这次操作会取消它`
      : `这 ${losing.length} 位成员的机器人正在运行任务，这次操作会取消它们：${losing.map((member) => `${member.name}（${when(member.at)}）`).join('、')}`;
  const { message, fix } = words('BOT_CONFLICT', fact, NEXT_WHILE_RUNNING);
  throw new ConflictError(message, { code: 'BOT_CONFLICT', fix });
}
