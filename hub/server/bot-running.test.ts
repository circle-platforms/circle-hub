// A member's bot may not be cancelled while it runs a task (the owner's decision of 2026-11-29: 「成员的机器人在跑的时候不允许取消」). What the Hub asks the host
// and how it reads the answer, and the rule on top of it: which of the three ways to take a bot away (one member's, the narrower scope, the model connection)
// is refused, for whom, and with which words. The host and the stores here are stand-ins that answer what hub/server/bot-running.ts asks of the real ones: no
// database, no socket (the command and the console are tested with the database and a host on a socket in bot-cancel-running.test.ts and the story tests
// of step 17). Synthetic names only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROTOCOL_CODES, callErrorCategory, formatCallError } from '../../contracts/generated/protocol.ts';
import { labelOf, uiLabelOf } from '../../contracts/generated/vocabulary.ts';
import type { BotConversationStatus, BotEnabledScope } from '../../contracts/src/bot.ts';
import { ConflictError, RecordsError } from '../records/api.ts';
import { askWhoWorks, refuseWhileRunning, type CancelScene, type Cancelling, type HostAnswer } from './bot-running.ts';

const ALICE = 'usr_' + 'a'.repeat(26);
const BOB = 'usr_' + 'b'.repeat(26);
const CAROL = 'usr_' + 'c'.repeat(26);
const DAVE = 'usr_' + 'd'.repeat(26);
const ELLEN = 'usr_' + 'e'.repeat(26);

/** An instant as the administrator reads it: the local time, to the minute (written here on its own, not with the code under test). */
const minute = (iso: string): string => {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

const NEXT_WHILE_RUNNING = '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以取消。';
const NEXT_UNANSWERED = '请管理员检查机器人宿主（「Bot 管理」页上的运行状态），宿主回答以后再试。';
type Code = 'BOT_CONFLICT' | 'BOT_UPSTREAM_UNAVAILABLE';
const category = (code: Code): string => labelOf('call_error_category', code === 'BOT_CONFLICT' ? 'occupied' : 'temporarily_unavailable');

/**
 * The refusal as the command prints it: the category word and the fact are the message (the line after "错误："), the next step is the fix (the line after
 * "处理："). Put together they are the call error of the repository, which the Hub's other doors write in one line: category word, a sentence of fact, a
 * sentence of next step.
 */
function words(error: RecordsError, code: Code, fact: string, next: string): void {
  assert.equal(error.code, code, 'a registered code');
  assert.ok(Object.hasOwn(PROTOCOL_CODES, code));
  assert.equal(error.message, `${category(code)}：${fact}。`);
  assert.equal(error.fix, next);
  assert.equal(error.message + error.fix, formatCallError(callErrorCategory(code)!, fact, next), 'the same words as the call error of the repository');
}

const answered = (...members: string[]): HostAnswer => ({ status: 200, body: { members } });

interface Kept {
  status: BotConversationStatus;
  updated_at: string;
}

/** The stores and the host as the rule reads them: accounts, who is enabled one by one, what the Hub kept of each conversation, and what the host answers. */
function world(options: { model?: boolean; scope?: BotEnabledScope; host?: HostAnswer | (() => HostAnswer | Promise<HostAnswer>) } = {}) {
  const accounts = new Map<string, { name: string; disabled: boolean; deleted_at?: string | null }>([
    [ALICE, { name: '合成成员甲', disabled: false }],
    [BOB, { name: '合成成员乙', disabled: false }],
    [CAROL, { name: '合成成员丙', disabled: false }],
    [DAVE, { name: '合成成员丁', disabled: true }],
    [ELLEN, { name: '合成成员戊', disabled: false, deleted_at: '2026-11-01T00:00:00.000Z' }],
  ]);
  const explicit = new Map<string, boolean>();
  const kept = new Map<string, Kept[]>();
  const state = { model: options.model ?? true, scope: options.scope ?? 'all', host: options.host ?? answered() };
  const asked: unknown[] = [];
  const scene: CancelScene = {
    modelConfigured: async () => state.model,
    bot: {
      isMemberEnabled: async (id) => {
        const row = explicit.get(id);
        return state.scope === 'all' ? row !== false : row === true;
      },
      getSettings: async () => ({ enabled_scope: state.scope }),
      listMemberEnablements: async () => [...explicit].map(([user_id, enabled]) => ({ user_id, enabled })),
      listConversationStates: async (owner) => kept.get(owner) ?? [],
    },
    principals: { get: async (id) => accounts.get(id) ?? null },
    callHost: async (frame) => {
      asked.push(frame);
      return typeof state.host === 'function' ? state.host() : state.host;
    },
  };
  return { scene, state, explicit, kept, asked, accounts };
}

const refusal = async (promise: Promise<unknown>): Promise<RecordsError> => {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof RecordsError, '拒绝是一个带登记码的类型错误：' + String(error));
    return error;
  }
  assert.fail('应当被拒绝，却放行了');
};

const ALICE_ASKED = { what: 'member', member: { id: ALICE, name: '合成成员甲' } } as const;

// ---- the question to the host and how its answer is read ------------------------------------------------------------------------------

test('the Hub asks the host the question its renewal asks, who has a request queued or running, and believes the members it names', async () => {
  const frames: unknown[] = [];
  const asked = await askWhoWorks(async (frame) => {
    frames.push(frame);
    return answered(ALICE, 'not-a-member-id', ALICE, 'usr_' + 'A'.repeat(26), BOB);
  });
  assert.deepEqual(frames, [{ owner: '_hub', op: { action: 'working' } }], 'the same frame the renewal timer sends');
  assert.equal(asked.kind, 'named');
  assert.deepEqual([...(asked as { members: ReadonlySet<string> }).members].sort(), [ALICE, BOB], 'ids of the form the Hub gives, once each');
});

test('a host that names many members is believed for all of them: the Hub does not cut the list off where its renewal round does', async () => {
  const many = Array.from({ length: 300 }, (_, index) => 'usr_' + index.toString(36).padStart(26, '0'));
  const asked = await askWhoWorks(async () => answered(...many));
  assert.equal(asked.kind, 'named');
  assert.equal((asked as { members: ReadonlySet<string> }).members.size, 300);
});

test('no host on this machine is told from a socket nobody answers on (a host taken as stopped, the ruling of 2026-11-30), and both from a host that is there and gives no usable answer', async () => {
  // No runtime folder or socket: no host, and the answer is silent about it.
  assert.deepEqual(await askWhoWorks(async () => ({ status: 503, body: {}, adminDetail: 'no socket', socketAbsent: true })), { kind: 'no-host' });
  // The socket is there and nobody listens on it (a host that died and left it behind), or nothing answers within the limit of the call: not running, and said so.
  assert.deepEqual(await askWhoWorks(async () => ({ status: 503, body: {}, adminDetail: 'refused', connectionRefused: true })), { kind: 'taken-as-stopped', why: '套接字还在，但没有进程在听' });
  assert.deepEqual(await askWhoWorks(async () => ({ status: 503, body: {}, adminDetail: 'aborted', timedOut: true })), { kind: 'taken-as-stopped', why: '没有按时回答' });
  // Whatever else goes wrong is not known: the folder is not trusted, the connection broke, the answer is no JSON or an error.
  for (const answer of [{ status: 503, body: {}, adminDetail: 'bot-runtime 异常' }, { status: 503, body: {}, adminDetail: 'reset' }, { status: 500, body: {} }] as const) {
    assert.equal((await askWhoWorks(async () => answer)).kind, 'no-answer');
  }
});

test('a host that is there and gives no usable answer is a host that did not answer, and the reason says which kind of silence it was', async () => {
  const cases: Array<[string, () => Promise<HostAnswer>, string]> = [
    ['answers 200 with no list of members', async () => ({ status: 200, body: { ok: true } }), '它的回答里没有成员清单'],
    ['answers 200 with a list that is not one', async () => ({ status: 200, body: { members: 'everybody' } }), '它的回答里没有成员清单'],
    ['answers 200 with nothing', async () => ({ status: 200, body: null }), '它的回答里没有成员清单'],
    ['answers an error (an older host does not know the question)', async () => ({ status: 400, body: { code: 'invalid_request' } }), '它回答了错误，状态 400'],
    ['answers a failure', async () => ({ status: 500, body: { message: 'secret-host-text' } }), '它回答了错误，状态 500'],
    ['could not be reached, or whose answer is no JSON', async () => ({ status: 503, body: {}, adminDetail: 'connection reset' }), '没有连上它，或它的回答不能用'],
    ['makes the call itself fail', async () => Promise.reject(new Error('secret-host-text')), '向它提问时出了错'],
  ];
  for (const [what, call, why] of cases) {
    const asked = await askWhoWorks(call);
    assert.deepEqual(asked, { kind: 'no-answer', why }, 'a host that ' + what);
    assert.ok(!JSON.stringify(asked).includes('secret-host-text'), 'what the host said is not repeated');
  }
});

// ---- cancelling one member's bot -------------------------------------------------------------------------------------------------------

test('one member\'s bot is not cancelled while the host says it runs a task: the answer names whose it is, when the Hub last recorded it running and what to do next', async () => {
  const w = world({ host: answered(ALICE) });
  w.kept.set(ALICE, [
    { status: 'done', updated_at: '2026-11-29T09:00:00.000Z' },
    { status: 'running', updated_at: '2026-11-29T10:12:30.000Z' },
    { status: 'running', updated_at: '2026-11-29T10:41:10.000Z' },
    { status: 'idle', updated_at: '2026-11-29T11:59:00.000Z' },
  ]);
  const error = await refusal(refuseWhileRunning(w.scene, ALICE_ASKED));
  assert.ok(error instanceof ConflictError);
  words(error, 'BOT_CONFLICT', `成员 合成成员甲 的机器人正在运行任务，Hub 最近一次记下它在运行是 ${minute('2026-11-29T10:41:10.000Z')}，这次操作会取消它`, NEXT_WHILE_RUNNING);
  assert.deepEqual(w.asked, [{ owner: '_hub', op: { action: 'working' } }], 'the host was asked once, and nothing else was told to it');
});

test('the wording of the refusal, in full, as the administrator reads it', async () => {
  const w = world({ host: answered(ALICE) });
  w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:41:10.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, ALICE_ASKED));
  assert.equal(error.message, '已被占用：成员 合成成员甲 的机器人正在运行任务，Hub 最近一次记下它在运行是 ' + minute('2026-11-29T10:41:10.000Z') + '，这次操作会取消它。');
  assert.equal(error.fix, '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以取消。');
  const silent = world({ host: { status: 500, body: {} } });
  const unanswered = await refusal(refuseWhileRunning(silent.scene, ALICE_ASKED));
  assert.equal(unanswered.message, '暂时不可用：机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（它回答了错误，状态 500），Hub 不知道成员 合成成员甲 的机器人是不是正在运行任务，所以没有取消它。');
  assert.equal(unanswered.fix, '请管理员检查机器人宿主（「Bot 管理」页上的运行状态），宿主回答以后再试。');
});

test('a queued request and one that waits for his decision count as the bot at work: the host names him, and the Hub dates it by what it recorded', async () => {
  for (const status of ['queued', 'awaiting_decision'] as const) {
    const w = world({ host: answered(BOB) });
    w.kept.set(BOB, [{ status, updated_at: '2026-11-29T08:05:00.000Z' }]);
    const error = await refusal(refuseWhileRunning(w.scene, { what: 'member', member: { id: BOB, name: '合成成员乙' } }));
    assert.match(error.message, new RegExp(minute('2026-11-29T08:05:00.000Z')), status);
  }
});

test('when the Hub recorded nothing of his conversation running, the answer says so instead of a time: the host says it runs, and when it began is not known', async () => {
  const w = world({ host: answered(ALICE) });
  w.kept.set(ALICE, [{ status: 'idle', updated_at: '2026-11-29T09:00:00.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, ALICE_ASKED));
  words(error, 'BOT_CONFLICT', '成员 合成成员甲 的机器人正在运行任务，Hub 没有记下它是什么时候开始运行的，这次操作会取消它', NEXT_WHILE_RUNNING);
});

test('his bot is cancelled when the host does not name him, whoever else it names, and the host is asked once', async () => {
  for (const host of [answered(), answered(BOB, CAROL)]) {
    const w = world({ host });
    w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:00:00.000Z' }]);
    await refuseWhileRunning(w.scene, ALICE_ASKED);
    assert.equal(w.asked.length, 1);
  }
});

test('what the Hub recorded long ago does not hold a bot: the host decides whether a task runs now', async () => {
  const w = world({ host: answered() });
  w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-01T10:00:00.000Z' }]);
  await refuseWhileRunning(w.scene, ALICE_ASKED);
});

test('a host that does not answer leaves the Hub not knowing: the bot is not cancelled, and the answer names the missing fact and the next step', async () => {
  const silences: Array<[HostAnswer, string]> = [
    [{ status: 500, body: {} }, '它回答了错误，状态 500'],
    [{ status: 200, body: { ok: true } }, '它的回答里没有成员清单'],
    [{ status: 503, body: {}, adminDetail: 'x' }, '没有连上它，或它的回答不能用'],
  ];
  for (const [host, why] of silences) {
    const w = world({ host });
    w.kept.set(ALICE, [{ status: 'idle', updated_at: '2026-11-29T09:00:00.000Z' }]);
    const error = await refusal(refuseWhileRunning(w.scene, ALICE_ASKED));
    words(error, 'BOT_UPSTREAM_UNAVAILABLE', `机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（${why}），Hub 不知道成员 合成成员甲 的机器人是不是正在运行任务，所以没有取消它`, NEXT_UNANSWERED);
  }
});

test('with no host on this machine nothing runs: the bot is cancelled as it always was, whatever the Hub recorded of it', async () => {
  const w = world({ host: { status: 503, body: {}, adminDetail: 'no socket', socketAbsent: true } });
  w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:00:00.000Z' }]);
  await refuseWhileRunning(w.scene, ALICE_ASKED);
  w.state.host = { status: 503, body: {}, adminDetail: 'refused', connectionRefused: true };
  await refuseWhileRunning(w.scene, ALICE_ASKED);
});

test('a bot that is not his to use any more has nothing to cancel, so the host is not asked: not enabled for him, his account stopped or deleted, or no model connection', async () => {
  const cases: Array<[string, (w: ReturnType<typeof world>) => void, string]> = [
    ['he is switched off one by one', (w) => w.explicit.set(ALICE, false), ALICE],
    ['the scope is the enabled ones and he is not one', (w) => void (w.state.scope = 'selected'), ALICE],
    ['his account is stopped', () => undefined, DAVE],
    ['his account is deleted', () => undefined, ELLEN],
    ['the Hub has no model connection', (w) => void (w.state.model = false), ALICE],
  ];
  for (const [what, arrange, id] of cases) {
    const w = world({ host: answered(id) });
    arrange(w);
    await refuseWhileRunning(w.scene, { what: 'member', member: { id, name: '合成成员' } });
    assert.equal(w.asked.length, 0, what);
  }
});

// ---- the narrower scope and the model connection ---------------------------------------------------------------------------------------

test('the scope "only the members enabled one by one" takes the bot from every member without a mark of his own: those who work are named, the ones it keeps are not', async () => {
  const w = world({ host: answered(ALICE, BOB, CAROL, DAVE, ELLEN) });
  w.explicit.set(ALICE, true);
  w.explicit.set(CAROL, false);
  w.kept.set(BOB, [{ status: 'running', updated_at: '2026-11-29T10:12:30.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, { what: 'scope-selected' }));
  words(
    error,
    'BOT_CONFLICT',
    `成员 合成成员乙 的机器人正在运行任务，Hub 最近一次记下它在运行是 ${minute('2026-11-29T10:12:30.000Z')}，这次操作会取消它`,
    NEXT_WHILE_RUNNING,
  );
  // alice is enabled one by one, carol is off already, dave and ellen have no account to use it with: none of them is named
  w.explicit.set(BOB, true);
  await refuseWhileRunning(w.scene, { what: 'scope-selected' });
});

test('the scope that is already that narrow takes nothing from anyone, so the host is not asked; no more does the host naming nobody', async () => {
  const narrow = world({ scope: 'selected', host: answered(ALICE) });
  await refuseWhileRunning(narrow.scene, { what: 'scope-selected' });
  assert.equal(narrow.asked.length, 0);
  const idle = world({ host: answered() });
  await refuseWhileRunning(idle.scene, { what: 'scope-selected' });
  assert.equal(idle.asked.length, 1);
  const noModel = world({ model: false, host: answered(ALICE) });
  await refuseWhileRunning(noModel.scene, { what: 'scope-selected' });
  assert.equal(noModel.asked.length, 0, 'with no model connection nobody has a bot to lose');
});

test('removing the model connection takes the bot from every member who has it: all those who work are named in one answer, in the fixed order of their ids', async () => {
  const w = world({ host: answered(CAROL, ALICE, BOB, DAVE) });
  w.explicit.set(BOB, false);
  w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:12:30.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, { what: 'model' }));
  words(
    error,
    'BOT_CONFLICT',
    `这 2 位成员的机器人正在运行任务，这次操作会取消它们：合成成员甲（Hub 最近一次记下它在运行是 ${minute('2026-11-29T10:12:30.000Z')}）、合成成员丙（Hub 没有记下它是什么时候开始运行的）`,
    NEXT_WHILE_RUNNING,
  );
});

test('a host that does not answer stops the narrower scope and the removal of the model connection too, and the answer says it is not known whether any bot works', async () => {
  for (const cancelling of [{ what: 'scope-selected' }, { what: 'model' }] as const) {
    const w = world({ host: { status: 500, body: {} } });
    const error = await refusal(refuseWhileRunning(w.scene, cancelling));
    words(
      error,
      'BOT_UPSTREAM_UNAVAILABLE',
      '机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（它回答了错误，状态 500），Hub 不知道有没有成员的机器人正在运行任务，所以没有做这次操作',
      NEXT_UNANSWERED,
    );
  }
});

test('removing the model connection when there is none, and the host naming nobody who has a bot, go on as before', async () => {
  const none = world({ model: false, host: { status: 500, body: {} } });
  await refuseWhileRunning(none.scene, { what: 'model' });
  assert.equal(none.asked.length, 0);
  const idle = world({ host: answered() });
  await refuseWhileRunning(idle.scene, { what: 'model' });
  const unknown = world({ host: answered('usr_' + 'z'.repeat(26)) });
  await refuseWhileRunning(unknown.scene, { what: 'model' });
});

// ---- since when the task runs ----------------------------------------------------------------------------------------------------------

const answeredSince = (since: Record<string, unknown>, ...members: string[]): HostAnswer => ({ status: 200, body: { members, since } });
const HOST_SINCE = '2026-11-29T08:30:15.000Z';

test('the instants the host gives are believed for the members it names, as valid UTC instants, and for no one else', async () => {
  const asked = await askWhoWorks(async () =>
    answeredSince({ [ALICE]: HOST_SINCE, [BOB]: 'yesterday', [CAROL]: 42, [DAVE]: HOST_SINCE, [ELLEN]: '2026-11-29T08:30:15+08:00', stranger: HOST_SINCE }, ALICE, BOB, CAROL, ELLEN),
  );
  assert.equal(asked.kind, 'named');
  assert.deepEqual([...(asked as { since: ReadonlyMap<string, string> }).since], [[ALICE, HOST_SINCE]], 'a text that is no instant, a number, an offset instead of Z, a member it did not name: none of them');
  const silent = await askWhoWorks(async () => answered(ALICE));
  assert.equal(silent.kind, 'named');
  assert.equal((silent as { since: ReadonlyMap<string, string> }).since.size, 0, 'a host that does not say since when (an older one) gives none');
  const wrong = await askWhoWorks(async () => ({ status: 200, body: { members: [ALICE], since: [HOST_SINCE] } }));
  assert.equal((wrong as { since: ReadonlyMap<string, string> }).since.size, 0, 'a list is not a table of instants');
});

test('the host says since when a member\'s task runs: the refusal gives that time, not the latest time the Hub recorded him running', async () => {
  const w = world({ host: answeredSince({ [ALICE]: HOST_SINCE }, ALICE) });
  w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:41:10.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, ALICE_ASKED));
  assert.ok(error instanceof ConflictError);
  words(error, 'BOT_CONFLICT', `成员 合成成员甲 的机器人正在运行任务，它从 ${minute(HOST_SINCE)} 开始运行，这次操作会取消它`, NEXT_WHILE_RUNNING);
  assert.doesNotMatch(error.message, /最近一次记下/, 'the time of the host replaces the time of the last report');
});

test('each member is dated by what there is for him: the start the host gave, else the latest time the Hub recorded him at work, else that nothing is known', async () => {
  const w = world({ host: answeredSince({ [ALICE]: HOST_SINCE }, CAROL, BOB, ALICE) });
  w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:41:10.000Z' }]);
  w.kept.set(CAROL, [{ status: 'queued', updated_at: '2026-11-29T09:05:00.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, { what: 'model' }));
  words(
    error,
    'BOT_CONFLICT',
    `这 3 位成员的机器人正在运行任务，这次操作会取消它们：合成成员甲（它从 ${minute(HOST_SINCE)} 开始运行）、合成成员乙（Hub 没有记下它是什么时候开始运行的）、合成成员丙（Hub 最近一次记下它在运行是 ${minute('2026-11-29T09:05:00.000Z')}）`,
    NEXT_WHILE_RUNNING,
  );
});

test('a start the Hub cannot believe is not shown: the refusal dates the task by what the Hub recorded', async () => {
  for (const given of ['yesterday', 42, '2026-11-29T08:30:15+08:00', '2026-11-29 08:30:15', null]) {
    const w = world({ host: answeredSince({ [ALICE]: given }, ALICE) });
    w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:41:10.000Z' }]);
    const error = await refusal(refuseWhileRunning(w.scene, ALICE_ASKED));
    assert.match(error.message, new RegExp(`Hub 最近一次记下它在运行是 ${minute('2026-11-29T10:41:10.000Z')}`), String(given));
    assert.doesNotMatch(error.message, /开始运行，/, String(given));
  }
});

// ---- the commands the owner's ruling of 2026-11-30 adds ---------------------------------------------------------------------------------

const ALICE_ACCOUNT = { id: ALICE, name: '合成成员甲' };
/** The five actions the ruling adds, with what each says it does to a bot that works, and what the administrator does once the task is over. */
const ADDED: ReadonlyArray<readonly [string, Cancelling, string, string]> = [
  ['bot set', { what: 'model-replace' }, '这次操作会换掉它正在用的模型连接', '换模型连接'],
  ['user disable', { what: 'account', action: 'disable', member: ALICE_ACCOUNT }, '这次操作会停用他的账号，机器人用的凭据随之失效', '停用账号'],
  ['user delete', { what: 'account', action: 'delete', member: ALICE_ACCOUNT }, '这次操作会永久删除他的账号，机器人用的凭据随之失效', '删除账号'],
  ['reset', { what: 'reset' }, '这次重置会先停掉 Hub，它用的凭据随之失效', '重置'],
];
/** Every action the rule holds back. */
const ALL_ACTIONS: ReadonlyArray<readonly [string, Cancelling]> = [
  ['bot member-disable', ALICE_ASKED],
  ['bot scope selected', { what: 'scope-selected' }],
  ['bot disable', { what: 'model' }],
  ...ADDED.map(([what, cancelling]) => [what, cancelling] as const),
];

test('bot set, user disable, user delete and reset are refused while the bot works, each in its own words: whose bot, since when, what the action would do, and when to try again', async () => {
  for (const [what, cancelling, effect, verb] of ADDED) {
    const w = world({ host: answeredSince({ [ALICE]: HOST_SINCE }, ALICE) });
    const error = await refusal(refuseWhileRunning(w.scene, cancelling));
    assert.ok(error instanceof ConflictError, what);
    words(error, 'BOT_CONFLICT', `成员 合成成员甲 的机器人正在运行任务，它从 ${minute(HOST_SINCE)} 开始运行，${effect}`, `请等任务结束后再试；成员自己可以停止他的任务，停止后就可以${verb}。`);
    assert.deepEqual(w.asked, [{ owner: '_hub', op: { action: 'working' } }], what + '：the host was asked once, and nothing else was told to it');
  }
});

test('bot set and a reset name every member who works, in one answer, in the order of their ids', async () => {
  const w = world({ host: answeredSince({ [CAROL]: HOST_SINCE }, CAROL, ALICE) });
  const set = await refusal(refuseWhileRunning(w.scene, { what: 'model-replace' }));
  words(
    set,
    'BOT_CONFLICT',
    `这 2 位成员的机器人正在运行任务，这次操作会换掉它们正在用的模型连接：合成成员甲（Hub 没有记下它是什么时候开始运行的）、合成成员丙（它从 ${minute(HOST_SINCE)} 开始运行）`,
    '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以换模型连接。',
  );
  const reset = await refusal(refuseWhileRunning(w.scene, { what: 'reset' }));
  words(
    reset,
    'BOT_CONFLICT',
    `这 2 位成员的机器人正在运行任务，这次重置会先停掉 Hub，它们用的凭据随之失效：合成成员甲（Hub 没有记下它是什么时候开始运行的）、合成成员丙（它从 ${minute(HOST_SINCE)} 开始运行）`,
    '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以重置。',
  );
});

test('the account of a member whose bot does not work is stopped and deleted as before: the host does not name him, whoever else it names', async () => {
  for (const [what, cancelling] of ADDED.filter(([, cancelling]) => cancelling.what === 'account')) {
    const w = world({ host: answered(BOB, CAROL) });
    w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:00:00.000Z' }]);
    assert.equal(await refuseWhileRunning(w.scene, cancelling), null, what);
    assert.equal(w.asked.length, 1, what);
  }
});

test('a host that does not answer holds back these too, and the answer says what was left undone', async () => {
  const undone: Record<string, string> = {
    'bot set': 'Hub 不知道有没有成员的机器人正在运行任务，所以没有换模型连接',
    'user disable': 'Hub 不知道成员 合成成员甲 的机器人是不是正在运行任务，所以没有停用他的账号',
    'user delete': 'Hub 不知道成员 合成成员甲 的机器人是不是正在运行任务，所以没有删除他的账号',
    reset: 'Hub 不知道有没有成员的机器人正在运行任务，所以没有重置',
  };
  for (const [what, cancelling] of ADDED) {
    const w = world({ host: { status: 500, body: {} } });
    const error = await refusal(refuseWhileRunning(w.scene, cancelling));
    words(error, 'BOT_UPSTREAM_UNAVAILABLE', `机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（它回答了错误，状态 500），${undone[what]}`, NEXT_UNANSWERED);
  }
});

test('the host is not asked when the action disturbs nobody\'s bot: no model connection to replace, an account that is stopped or deleted, a member whose bot is not enabled', async () => {
  const noModel = world({ model: false, host: answered(ALICE) });
  assert.equal(await refuseWhileRunning(noModel.scene, { what: 'model-replace' }), null);
  assert.equal(noModel.asked.length, 0, 'the first model connection has no bot under it');
  for (const [what, arrange, id] of [
    ['his bot is not enabled for him', (w: ReturnType<typeof world>) => w.explicit.set(ALICE, false), ALICE],
    ['his account is stopped', () => undefined, DAVE],
    ['his account is deleted', () => undefined, ELLEN],
    ['the Hub has no model connection', (w: ReturnType<typeof world>) => void (w.state.model = false), ALICE],
  ] as const) {
    for (const action of ['disable', 'delete'] as const) {
      const w = world({ host: answered(id) });
      arrange(w);
      assert.equal(await refuseWhileRunning(w.scene, { what: 'account', action, member: { id, name: '合成成员' } }), null, what + ' ' + action);
      assert.equal(w.asked.length, 0, what + ' ' + action);
    }
  }
});

test('a reset is held back by every member the host names, whatever the stores say of his bot: switched off, stopped, deleted, or with no account the Hub can find', async () => {
  const STRANGER = 'usr_' + 'f'.repeat(26);
  const w = world({ model: false, host: answered(ELLEN, STRANGER, DAVE, BOB) });
  w.explicit.set(BOB, false);
  w.kept.set(BOB, [{ status: 'awaiting_decision', updated_at: '2026-11-29T07:20:00.000Z' }]);
  const error = await refusal(refuseWhileRunning(w.scene, { what: 'reset' }));
  words(
    error,
    'BOT_CONFLICT',
    `这 4 位成员的机器人正在运行任务，这次重置会先停掉 Hub，它们用的凭据随之失效：合成成员乙（Hub 最近一次记下它在运行是 ${minute('2026-11-29T07:20:00.000Z')}）、合成成员丁（Hub 没有记下它是什么时候开始运行的）、${uiLabelOf('account_display_name', 'deleted_member')}（Hub 没有记下它是什么时候开始运行的）、一位 Hub 里找不到账号的成员（Hub 没有记下它是什么时候开始运行的）`,
    '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以重置。',
  );
  assert.equal(w.asked.length, 1, 'asked even with no model connection: a reset does not decide by the stores');
  const nobody = world({ host: answered() });
  assert.equal(await refuseWhileRunning(nobody.scene, { what: 'reset' }), null, 'nobody works: the reset goes on');
});

// ---- a socket nobody answers on is a host that is stopped -----------------------------------------------------------------------------------

test('a socket nobody answers on is a host that is stopped: every action goes on, and the answer says that the host did not answer and was taken as stopped', async () => {
  const silences: Array<[HostAnswer, string]> = [
    [{ status: 503, body: {}, adminDetail: 'connect ECONNREFUSED', connectionRefused: true }, '套接字还在，但没有进程在听'],
    [{ status: 503, body: {}, adminDetail: 'The operation was aborted', timedOut: true }, '没有按时回答'],
  ];
  for (const [host, why] of silences) {
    for (const [what, cancelling] of ALL_ACTIONS) {
      const w = world({ host });
      w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:00:00.000Z' }]);
      const stopped = await refuseWhileRunning(w.scene, cancelling);
      const fact = `机器人宿主没有回答 Hub 的提问（${why}），Hub 把它当作已经停止，照常做了这次操作`;
      const next = '宿主应该在运行时，请检查并重启宿主进程';
      assert.deepEqual(stopped, { fact, next, text: `${fact}。${next}。` }, what + '：' + why);
      assert.equal(w.asked.length, 1, what);
    }
  }
});

test('with no host at all the answer is silent, as it was: nothing is said about a host that is not there', async () => {
  for (const [what, cancelling] of ALL_ACTIONS) {
    const w = world({ host: { status: 503, body: {}, adminDetail: 'no socket', socketAbsent: true } });
    w.kept.set(ALICE, [{ status: 'running', updated_at: '2026-11-29T10:00:00.000Z' }]);
    assert.equal(await refuseWhileRunning(w.scene, cancelling), null, what);
  }
});

test('nothing is said when no member works either: the words are only for a host that did not answer', async () => {
  for (const [what, cancelling] of ALL_ACTIONS) {
    const w = world({ host: answered() });
    assert.equal(await refuseWhileRunning(w.scene, cancelling), null, what);
  }
});
