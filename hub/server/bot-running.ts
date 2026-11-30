// A member's bot is not taken away, changed or cut off while it runs a task (the owner's decision of 2026-11-29: 「成员的机器人在跑的时候不允许取消」,
// widened by his ruling of 2026-11-30 to the commands below).
//
// The actions this rule holds back, by the member whose bot would be disturbed: `bot member-disable` (his bot is cancelled), `bot scope selected` (every member
// who is not enabled one by one loses his), `bot disable` (the model connection goes, and with it every member's bot), `bot set` (the model connection is
// replaced under every member's bot), `user disable` and `user delete` (his account goes, and with it the credential his bot acts as him with) and `reset` (the
// Hub is stopped and its data rebuilt, so any bot that runs is disturbed). The console's forms run these commands (decision 122; the reset has its own preview and
// asks the same question there), so the rule lives in the commands and holds for the console as for the command line, with the same answer. Not touched: his own
// `stop` (a call of his at the member door, which a cancelled member could no longer make), `member-enable` and `scope all` (they give a bot, they take none) and
// `bot limit`, `bot test` and the channel and identity commands.
//
// How the Hub knows that a bot works. Only the host does: the Hub asks it what its renewal timer asks (bot-renewal.ts), who has a request queued or
// running, and believes the members it names. What the Hub keeps for a conversation (bot_conversation_states: the status of the host's latest report on it
// and the time of that report) can be old, so it never decides whether a task runs; it only dates the task for the administrator. The Hub keeps no time at
// which a request began (the time of a report is rewritten by every report), so the start comes from the host when it says it: the answer to the question may
// carry `since`, the instant of each named member's earliest request that is still queued or running. Without it the answer gives the latest time the Hub
// recorded one of his conversations as running (or queued, or waiting for his decision), and says that it recorded none when it did not.
//
// When the Hub cannot tell. A host that is there and gives no usable answer (an error, no list, an answer that is no JSON, a runtime folder the Hub does not
// trust) leaves the Hub not knowing whether a task runs: nothing is done, and the answer names what is missing and what the administrator does next. A host that
// is not there is different, and so is one that nobody answers for: no runtime folder or socket, a socket nobody listens on any more (a host that died without
// taking it away) and a socket that takes no answer within the limit of the call are all a host that is not running (the ruling of 2026-11-30). There is nothing
// to run a task, as bot-renewal.ts already reads it, and the action goes on: otherwise an administrator could not withdraw a bot from a host that is down, which
// is what he needs to do then. When the host did not answer the answer says so, and that it was taken as stopped; with no host at all it is silent, as before.
import type { BotEnabledScope, BotConversationStatus } from '../../contracts/src/bot.ts';
import { IsoTime } from '../../contracts/src/common.ts';
import { uiLabelOf } from '../../contracts/generated/vocabulary.ts';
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
  /** Nothing answered within the limit of the call. */
  timedOut?: boolean;
}

export type HostCall = (frame: unknown) => Promise<HostAnswer>;

export type WhoWorks =
  /** The host named the members who have a request queued or running, and for some of them since when (an instant each, as the host gave it). */
  | { kind: 'named'; members: ReadonlySet<string>; since: ReadonlyMap<string, string> }
  /** No runtime folder or socket: no host on this machine. */
  | { kind: 'no-host' }
  /** A socket nobody answers on: taken as a host that is stopped. `why` says in which way it did not answer. */
  | { kind: 'taken-as-stopped'; why: string }
  /** A host that is there and gave no usable answer: the Hub does not know. `why` says in which way. */
  | { kind: 'no-answer'; why: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The instants the host gave for the members it named: a valid UTC instant each, for a member it named; anything else is not believed. */
function sinceOf(body: Record<string, unknown>, members: ReadonlySet<string>): Map<string, string> {
  const given = isRecord(body.since) ? body.since : {};
  const believed = new Map<string, string>();
  for (const id of members) {
    const value = given[id];
    if (typeof value === 'string' && IsoTime.safeParse(value).success) believed.set(id, value);
  }
  return believed;
}

/** Asks the host which members have a request queued or running. What the host names is believed as far as ids of the form the Hub gives, once each. */
export async function askWhoWorks(callHost: HostCall): Promise<WhoWorks> {
  let answer: HostAnswer;
  try {
    answer = await callHost(WORKING_QUESTION);
  } catch {
    return { kind: 'no-answer', why: '向它提问时出了错' };
  }
  if (answer.socketAbsent === true) return { kind: 'no-host' };
  if (answer.connectionRefused === true) return { kind: 'taken-as-stopped', why: '套接字还在，但没有进程在听' };
  if (answer.timedOut === true) return { kind: 'taken-as-stopped', why: '没有按时回答' };
  if (answer.status === 200) {
    if (isRecord(answer.body) && Array.isArray(answer.body.members)) {
      const members = new Set(answer.body.members.filter(isMemberId));
      return { kind: 'named', members, since: sinceOf(answer.body, members) };
    }
    return { kind: 'no-answer', why: '它的回答里没有成员清单' };
  }
  // What the host said is not repeated: only that it did not give an answer, and in which way.
  return { kind: 'no-answer', why: answer.adminDetail !== undefined ? '没有连上它，或它的回答不能用' : `它回答了错误，状态 ${answer.status}` };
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

/** What the administrator is about to do to a bot, or to the Hub it works through. */
export type Cancelling =
  | { what: 'member'; member: { id: string; name: string } }
  | { what: 'scope-selected' }
  | { what: 'model' }
  | { what: 'model-replace' }
  | { what: 'account'; action: 'disable' | 'delete'; member: { id: string; name: string } }
  | { what: 'reset' };

/** The statuses of a conversation that say the bot has a task of his: the ones the host's own question counts (queued or running) and one that waits for his decision. */
const AT_WORK: ReadonlySet<BotConversationStatus> = new Set(['running', 'queued', 'awaiting_decision']);

/** What an action says of itself in the refusals: what it does to a bot that works, what the administrator does once the task is over, and what was left undone. */
interface Wording {
  effect(several: boolean): string;
  next: string;
  undone: string;
}

function wordingOf(cancelling: Cancelling): Wording {
  const cancel = (undone: string): Wording => ({ effect: (several) => `这次操作会取消${several ? '它们' : '它'}`, next: '取消', undone });
  switch (cancelling.what) {
    case 'member':
      return cancel('所以没有取消它');
    case 'scope-selected':
    case 'model':
      return cancel('所以没有做这次操作');
    case 'model-replace':
      return { effect: (several) => `这次操作会换掉${several ? '它们' : '它'}正在用的模型连接`, next: '换模型连接', undone: '所以没有换模型连接' };
    case 'account':
      return cancelling.action === 'disable'
        ? { effect: () => '这次操作会停用他的账号，机器人用的凭据随之失效', next: '停用账号', undone: '所以没有停用他的账号' }
        : { effect: () => '这次操作会永久删除他的账号，机器人用的凭据随之失效', next: '删除账号', undone: '所以没有删除他的账号' };
    case 'reset':
      return { effect: (several) => `这次重置会先停掉 Hub，${several ? '它们' : '它'}用的凭据随之失效`, next: '重置', undone: '所以没有重置' };
  }
}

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

/**
 * What the administrator reads when the Hub went on although the host did not answer: that it did not, in which way, that it was taken as stopped, and what
 * to do if it should be running. `text` is the two sentences in one line, to add to the answer of a command; a reset keeps them apart in its notice.
 */
export interface StoppedHost {
  fact: string;
  next: string;
  text: string;
}

function stoppedHost(why: string): StoppedHost {
  const fact = `机器人宿主没有回答 Hub 的提问（${why}），Hub 把它当作已经停止，照常做了这次操作`;
  const next = '宿主应该在运行时，请检查并重启宿主进程';
  return { fact, next, text: sentence(fact) + sentence(next) };
}

/** A member who works, as the refusal names him: his name, since when the host says his task runs, and the latest time the Hub recorded one of his conversations as at work. */
interface Working {
  name: string;
  since: string | null;
  at: string | null;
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

/** The member the host names, as a reset names him: whatever account he has, since the Hub stops for every task, and a name that cannot be read is said so. */
async function namedMember(scene: CancelScene, id: string): Promise<{ name: string }> {
  const account = await scene.principals.get(id);
  if (account === null) return { name: '一位 Hub 里找不到账号的成员' };
  return { name: (account.deleted_at ?? null) !== null ? uiLabelOf('account_display_name', 'deleted_member') : account.name };
}

/**
 * Throws when this action would disturb a member whose bot works (ConflictError, BOT_CONFLICT), or when the Hub cannot tell whether one does because the host
 * gave no usable answer (RecordsError, BOT_UPSTREAM_UNAVAILABLE). Returns null when nothing is taken from anyone who has a task, or when there is no host on this
 * machine; returns the words to add to the answer when the host did not answer and was taken as stopped (askWhoWorks), and then the action goes on. It writes
 * nothing and tells the host nothing but the question.
 */
export async function refuseWhileRunning(scene: CancelScene, cancelling: Cancelling): Promise<StoppedHost | null> {
  // Can this action disturb anyone's bot at all? If not, the host is not asked. A reset disturbs every task, whatever the stores say.
  if (cancelling.what !== 'reset') {
    if (!(await scene.modelConfigured())) return null;
    if ((cancelling.what === 'member' || cancelling.what === 'account') && (await ownerOfBot(scene, cancelling.member.id)) === null) return null;
    if (cancelling.what === 'scope-selected' && (await scene.bot.getSettings()).enabled_scope === 'selected') return null;
  }

  const wording = wordingOf(cancelling);
  const asked = await askWhoWorks(scene.callHost);
  if (asked.kind === 'no-host') return null;
  if (asked.kind === 'taken-as-stopped') return stoppedHost(asked.why);
  if (asked.kind === 'no-answer') {
    const subject = cancelling.what === 'member' || cancelling.what === 'account' ? `成员 ${cancelling.member.name} 的机器人是不是正在运行任务` : '有没有成员的机器人正在运行任务';
    const { message, fix } = words('BOT_UPSTREAM_UNAVAILABLE', `机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（${asked.why}），Hub 不知道${subject}，${wording.undone}`, NEXT_UNANSWERED);
    throw new RecordsError(message, { code: 'BOT_UPSTREAM_UNAVAILABLE', fix });
  }

  // The members of the host's answer to whom this action would do it: those who have the bot now and would still have it, or would not have it afterwards.
  const kept = cancelling.what === 'scope-selected' ? new Map((await scene.bot.listMemberEnablements()).map((row) => [row.user_id, row.enabled])) : null;
  const single = cancelling.what === 'member' || cancelling.what === 'account' ? cancelling.member.id : null;
  const named = single !== null ? (asked.members.has(single) ? [single] : []) : [...asked.members].sort();
  const losing: Working[] = [];
  for (const id of named) {
    if (kept?.get(id) === true) continue;
    const owner = cancelling.what === 'reset' ? await namedMember(scene, id) : await ownerOfBot(scene, id);
    if (owner !== null) losing.push({ name: owner.name, since: asked.since.get(id) ?? null, at: await latestAtWork(scene, id) });
  }
  if (losing.length === 0) return null;

  const when = (one: Working): string =>
    one.since !== null ? `它从 ${minuteOf(one.since)} 开始运行` : one.at !== null ? `Hub 最近一次记下它在运行是 ${minuteOf(one.at)}` : 'Hub 没有记下它是什么时候开始运行的';
  const effect = wording.effect(losing.length > 1);
  const fact =
    losing.length === 1
      ? `成员 ${losing[0]!.name} 的机器人正在运行任务，${when(losing[0]!)}，${effect}`
      : `这 ${losing.length} 位成员的机器人正在运行任务，${effect}：${losing.map((member) => `${member.name}（${when(member)}）`).join('、')}`;
  const { message, fix } = words('BOT_CONFLICT', fact, `请等任务结束后再试；成员自己可以停止他的任务，停止后就可以${wording.next}`);
  throw new ConflictError(message, { code: 'BOT_CONFLICT', fix });
}
