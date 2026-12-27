// Step 18, the member's conversations live on the Hub: two computers at once, a new computer, a computer that is no longer used, who can
// read a conversation, and the Hub's machine being down. Written from the owner's target page, not from the code, and only through the
// doors a person or a client has: the member door POST /api/bot/v1 and its files, the doors of the conversations kept on the Hub
// (GET/PUT/DELETE /api/bot/v1/sessions and the shares under /api/bot/v1/sessions/shares; what they keep is encrypted with a key only the
// member's computers hold, support/bot-sessions.ts), the standard authorization a computer signs in with, the member's own page of
// clients in the console, and the "circle-hub" commands. The bot host on the Hub's machine (Circle's side) is a stand-in on the private
// socket (support/bot.ts, and the richer one of support/bot-sessions.ts where a case needs the host to ask him or to say something to
// his chat account) that calls no model. Names and addresses are invented.
//
// The doors are asked for what the goal page says, never for how they are built. A version of the Hub that lacks a door makes the test
// that needs it fail with a sentence that says what is missing. What the Hub cannot show from its side (a Windows computer, a compile
// that is really made) is said in the comment of the case.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal and
// fail until it is built.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-18-sessions.test.ts
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  conversationOn, disconnectControl, discover, enableBot, everyPlace, formsOf, getFile, history, issuedComputer, mcpAccepts, myClients, openBotHub, placesWith, putFile, send, signedInComputer, stop,
  submit, tokenIdOf, whereItAppears,
  type Computer,
} from './support/bot.ts';
import {
  answerBot, blindTag as blindTagOf, botConversations, botState, conversationIdsOf, deleteSession, hubAnswers, idsOf, listEverySession, listSessions, listShares, makeSession, memberKey, needCapability,
  needDoor, newConversation, openSessionHub, readSession, readShare, setApprovalMode, shareIdsOf, shareSession, startHub, stopHub, syncSession, takeBackShare, unseal, workflowsOf,
  type Handed, type SessionInput,
} from './support/bot-sessions.ts';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { sendWithFiles } from './support/bot-work.ts';
import { lacks, tableRows, type StoryHub } from './support/story-hub.ts';

const SLOW = { timeout: 120_000 } as const;
const A = 'synthetic-member-a';
const B = 'synthetic-member-b';
const C = 'synthetic-member-c';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/** Two computers of one member, both able to use the bot today (a computer that signs in agrees to it when the page asks). */
async function twoComputers(story: StoryHub, member: TestUser): Promise<{ macbook: Computer; windows: Computer }> {
  return {
    macbook: await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' }),
    windows: await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' }),
  };
}

// ------------------------------------------------------------------------------------------------------------------ S18-1

// S18-1 Two computers are open at once.
// Target: they see the same session. What is said on one appears on the other at once.
// Today (holds): both computers enter the same bot session. What is said on one appears on the other within about a second.

const textsOf = (read: { body: any }): string[] => (read.body?.messages ?? []).map((message: { text: string }) => message.text);

test('S18-1、S18-2 他的几台电脑看到的是同一个会话：一台上说的话，另一台马上读得到；同样的话从哪台说，Hub 转给宿主的都一样；新电脑第一次登录就看到全部记录，一条不少', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const { macbook, windows } = await twoComputers(story, member);
  const first = await discover(story, macbook.token);
  const second = await discover(story, windows.token);
  assert.equal(first.status, 200, first.text);
  assert.equal(second.status, 200, second.text);
  assert.equal(first.body.conversation, second.body.conversation);
  assert.deepEqual(new Set(host.calls('discover').map((frame) => frame.owner)), new Set([member.user.id]));

  const conversation = first.body.conversation as string;
  const readOnWindows = (await history(story, windows.token, conversation, 0)).body.last as number;
  const readOnMac = (await history(story, macbook.token, conversation, 0)).body.last as number;
  assert.equal((await send(story, macbook.token, conversation, '这句话是在 MacBook 上说的')).status, 200);
  const onWindows = await history(story, windows.token, conversation, readOnWindows);
  assert.ok(textsOf(onWindows).includes('这句话是在 MacBook 上说的'), 'Windows 上马上读得到 MacBook 上说的话：' + onWindows.text);
  assert.equal((await send(story, windows.token, conversation, '这句话是在 Windows 上说的')).status, 200);
  const onMac = await history(story, macbook.token, conversation, readOnMac);
  assert.ok(textsOf(onMac).includes('这句话是在 Windows 上说的'), 'MacBook 上马上读得到 Windows 上说的话：' + onMac.text);
  assert.ok(textsOf(onMac).includes('这句话是在 MacBook 上说的'), 'MacBook 上读到的是整个会话，不是另一个：' + onMac.text);

  // The same words from either computer. What differs between two calls is only what is new each time: the number of the request and the credential itself.
  const words = '帮我用 192.0.2.40 那套环境编译这张脑图';
  assert.equal((await send(story, macbook.token, conversation, words)).status, 200);
  host.say(member.user.id, '进度：编到一半了', 'notice');
  assert.equal((await send(story, windows.token, conversation, words)).status, 200);
  const alike = (frame: Handed) => ({ ...frame, op: { ...frame.op, request: null }, mcpDelegation: { given: typeof frame.mcpDelegation?.token === 'string' } });
  const [fromMacbook, fromWindows] = host.handed('send').slice(-2).map(alike);
  assert.deepEqual(fromWindows, fromMacbook, 'Hub 转给宿主的活，从哪台电脑说都一样');
  assert.equal(fromWindows?.mcpDelegation.given, true, '这个版本的 Hub 没有给宿主一个替他调用 Hub 的凭据');
  const readBack = await history(story, windows.token, conversation, 0);
  assert.equal(readBack.status, 200, readBack.text);
  assert.deepEqual(readBack.body.messages, (await history(story, macbook.token, conversation, 0)).body.messages, '两台电脑读回的是同一个会话');

  // A third computer signs in for the first time; nothing is carried over to it.
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'tick-if-asked' });
  const opened = await discover(story, fresh.token);
  assert.equal(opened.status, 200, opened.text);
  assert.equal(opened.body.conversation, conversation, '新电脑看到的就是原来的会话');
  const all = await history(story, fresh.token, conversation, 0);
  assert.deepEqual(textsOf(all), host.messagesOf(member.user.id).map((message) => message.text), '新电脑读到的和会话里的一模一样，一条不少');
  assert.equal(all.body.messages.length, 9, '四句话、各自的回答和一条进度：' + all.text);
});

// ------------------------------------------------------------------------------------------------------------------ S18-2

// S18-2 A new computer signs in for the first time.
// Target: connecting to the Hub shows the bot and every earlier session, with nothing to copy across.
// Today (partial): consenting to the bot at sign-in shows the bot and the whole record of the current session. Older sessions have no entry.
// The older sessions: those he had on another computer (in local Circle and in the bot) are synced on the Hub. After the new computer signs in, the list has them, with nothing to copy.
// Sessions on the Hub are encrypted, and only his computers have the key. The page does not say how a new computer gets the key, so that is not checked: the new computer in the test uses the same key, and the check is only that what the Hub gives it
// is the synced original, and that every sentence is there after it is opened.
//
// S18-8 The last compile was local Circle on a MacBook, not the bot.
// Target: it syncs to the Hub the same way. On Windows the whole session can be seen, and whether the work can continue is decided by Circle's own model on Windows.
// Today (does not hold): a local session exists only on his own computer and does not sync.
// What the Hub side can write: a session local Circle made on the MacBook syncs to the Hub after encryption, recorded under his name. He signs in on Windows and reads the whole session. The Hub does not decide for the model on Windows
// (sync and reading do not go through the bot host, and the Hub does not call a model). As with a bot session, by default only he can see it, and an administrator sees only the administrator's own. What the Hub side cannot write:
// whether Circle's own model on Windows can continue after it has read this session.
test('S18-2、S18-8 他在别的电脑上同步过的会话（本地 Circle 的和机器人的），新电脑第一次登录就全部看得到，记录完整；没有启用机器人也能同步；同步和读取都不经过机器人宿主', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const key = memberKey(member.user.id);
  const macbook = await signedInComputer(story, member, 'synthetic-old-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const desktop = await issuedComputer(story, member, 'synthetic-old-desktop');
  await needDoor(story, macbook.token, 'sessions');
  const made = (from: Computer, input: Omit<SessionInput, 'device'> & { device?: string }) => ({ from, made: makeSession(key, member, { device: from.name, ...input }) });
  const earlier = [
    made(macbook, { origin: 'local', mindmaps: ['登录模块'], at: '2026-11-10T08:00:00Z' }),
    made(macbook, { origin: 'local', mindmaps: ['支付模块'], at: '2026-11-12T09:30:00Z' }),
    made(desktop, { origin: 'local', mindmaps: ['登录模块'], at: '2026-11-15T10:00:00Z' }),
    made(desktop, { origin: 'bot', device: 'Hub 上的机器人', mindmaps: ['支付模块'], at: '2026-11-20T11:00:00Z' }),
    made(macbook, { origin: 'local', mindmaps: ['支付模块'], at: '2026-11-21T09:00:00Z', extraMessages: 3 }),
    made(macbook, { origin: 'local', mindmaps: ['登录模块', '支付模块'], at: '2026-11-22T09:00:00Z', extraMessages: 40, paddingBytes: 900_000 }),
  ];
  const firstPart = made(macbook, { id: 'session-continued', origin: 'local', mindmaps: ['登录模块'], at: '2026-11-23T09:00:00Z', seq: 1 });
  const continued = made(macbook, { id: 'session-continued', origin: 'local', mindmaps: ['登录模块'], at: '2026-11-23T11:00:00Z', seq: 2, extraMessages: 6 });

  // Nobody has switched the bot on for him yet: his local sessions sync all the same.
  for (const one of [...earlier, firstPart]) {
    const synced = await syncSession(story, one.from.token, one.made);
    assert.equal(synced.status, 200, '旧电脑把会话同步到 Hub：' + synced.text);
  }
  const listedBefore = await listSessions(story, desktop.token);
  assert.equal(listedBefore.status, 200, listedBefore.text);
  assert.equal(idsOf(listedBefore).length, earlier.length + 1, '没有启用机器人，他的会话也列得出来');

  // The new computer only signs in: nothing is carried over from the old ones, and he agrees to nothing more than the sign-in.
  await enableBot(story, { members: [member] });
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  const opened = await discover(story, fresh.token);
  assert.equal(opened.status, 200, '新电脑连上 Hub 就看到机器人：' + opened.text);
  const framesBefore = host.calls().length;
  const again = await syncSession(story, continued.from.token, continued.made);
  assert.equal(again.status, 200, '接着做了以后又同步：' + again.text);
  const all = [...earlier, continued].map((one) => one.made);
  const listed = await listSessions(story, fresh.token);
  assert.equal(listed.status, 200, listed.text);
  assert.deepEqual([...idsOf(listed)].sort(), all.map((one) => one.entry.sessionId).sort(), '新电脑列出他以前所有的会话：别的电脑上做的，一条不少；接着做的那个只有一份，不是两份');
  for (const one of all) {
    const read = await readSession(story, fresh.token, one.entry.sessionId);
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(read.body.session, one.entry, '新电脑读到的，和同步上来的最新一份一模一样：' + one.entry.sessionId);
    assert.deepEqual(unseal(key, read.body.session.ciphertextEnvelope), one.plain, '解密以后，这个会话的每一句话都在：' + one.entry.sessionId);
  }
  assert.equal(host.calls().length, framesBefore, '同步和读取，都没有转给机器人宿主（宿主是调用大模型的地方）');
});

// The other half of S18-2, more sessions than one answer can hold: the list returns at most 200 at a time, newest first, and can be narrowed by time. On the new computer's first sign-in,
// every session the list can reach must be reachable: none missing, and each session's record complete. How the new computer reaches the rest (here, when one answer is full, it asks again from the earliest time it already has)
// is the client's. The page only says he sees every earlier session.
//
// S18-5 There are many sessions.
// Target: they can be found by time and by mind map.
// Today (does not hold): there is no session list and no search. The window shows only the current session.
// Sessions on the Hub are encrypted. The Hub cannot see the words inside, or the mind map's name. When a computer syncs a session it writes the time beside it, and a mark for the mind map (a string computed from the mind map's name with his key;
// the same mind map is always the same string). To find one, the computer computes the mark the same way and asks the Hub. In the test below there are more than a hundred sessions, one a day, and several used the same mind map.

/** One session a day from 2026-01-01 at noon (UTC), a few more than one answer of the list holds. */
const MANY = 205;
const dayOf = (index: number): Date => new Date(Date.UTC(2026, 0, 1 + index, 12));
/** The days whose session was made on one mind map, and on another. */
const ON = { login: [3, 57, 101], pay: [8, 57] };
/** The first moment of a day, and the last moment of a day, as the time filters of the list take them. */
const startOf = (date: Date): string => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())).toISOString();
const endOf = (date: Date): string => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999)).toISOString();

test('S18-2、S18-5 会话比列表一次回答的（最多 200 个）还多：新电脑仍然够得到每一个，记录完整；按时间、按脑图都只找得到要的那几个，别人同一时间、同一张脑图的会话不在其中', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const key = memberKey(member.user.id);
  const tag = (name: string): string => blindTagOf(key, name);
  const macbook = await issuedComputer(story, member, 'synthetic-old-macbook');
  const desktop = await issuedComputer(story, member, 'synthetic-old-desktop');
  await needDoor(story, macbook.token, 'sessions');

  // The other member and the administrator each have a session of the very same time and with the very same tag as one of his; the Hub must not mix them up.
  const others = [
    { who: '乙', owner: other, token: (await signedInComputer(story, other, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' })).token },
    { who: '管理员', owner: story.admin, token: story.admin.token },
  ].map((person) => ({
    ...person,
    made: makeSession(memberKey(person.owner.user.id), person.owner, { origin: 'local', device: 'synthetic-macbook', tags: [tag('登录模块')], at: dayOf(57).toISOString() }),
  }));
  for (const person of others) assert.equal((await syncSession(story, person.token, person.made)).status, 200);
  const his: Array<ReturnType<typeof makeSession>> = [];
  for (let index = 0; index < MANY; index++) {
    const from = index % 2 === 0 ? macbook : desktop;
    const mindmaps = [...(ON.login.includes(index) ? ['登录模块'] : []), ...(ON.pay.includes(index) ? ['支付模块'] : [])];
    const made = makeSession(key, member, { origin: index % 4 === 0 ? 'bot' : 'local', device: from.name, mindmaps, at: dayOf(index).toISOString() });
    const synced = await syncSession(story, from.token, made);
    assert.equal(synced.status, 200, '旧电脑把第 ' + (index + 1) + ' 个会话同步到 Hub：' + synced.text);
    his.push(made);
  }

  // The new computer only signs in: nothing is carried over from the old ones.
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  assert.equal((await discover(story, fresh.token)).status, 200, '新电脑连上 Hub 就看到机器人');
  const reached = await listEverySession(story, fresh.token);
  const ids = reached.entries.map((entry) => entry.sessionId).sort();
  const got = '列表第一次回答 ' + idsOf(reached.first).length + ' 个，一共问了 ' + reached.answers + ' 次，拿到 ' + ids.length + ' 个';
  t.diagnostic('同步了 ' + MANY + ' 个会话；' + got);
  assert.equal(idsOf(reached.first).length, 200, '起点：一次回答装不下他的会话：' + got);
  assert.deepEqual(ids.filter((id) => !his.some((made) => made.entry.sessionId === id)), [], '列出了不是他的会话');
  assert.deepEqual(his.map((made) => made.entry.sessionId).filter((id) => !ids.includes(id)).sort(), [], '他同步了 ' + MANY + ' 个会话，' + got + '：这些会话新电脑够不到');
  for (const made of his) {
    const entry = reached.entries.find((candidate) => candidate.sessionId === made.entry.sessionId);
    assert.deepEqual(entry, made.entry, '新电脑拿到的，和同步上来的一模一样：' + made.entry.sessionId);
    assert.deepEqual(unseal(key, entry!.ciphertextEnvelope), made.plain, '解密以后，这个会话的每一句话都在：' + made.entry.sessionId);
  }

  // By time and by mind map: exactly the sessions asked for, whoever else has one there.
  const idsAt = (...indexes: number[]): string[] => indexes.map((index) => his[index]!.entry.sessionId).sort();
  for (const [what, filters, expected] of [
    ['按时间找：这五天里的五个会话在，这五天之外的都不在', { from: startOf(dayOf(10)), to: endOf(dayOf(14)) }, idsAt(10, 11, 12, 13, 14)],
    ['只写从哪天起：这一天以后的十个会话，更早的都不在', { from: startOf(dayOf(MANY - 10)) }, idsAt(...Array.from({ length: 10 }, (_, index) => MANY - 10 + index))],
    ['只写到哪天止：这一天以前的三个会话，更晚的都不在', { to: endOf(dayOf(2)) }, idsAt(0, 1, 2)],
    ['这段时间里没有会话，就什么也不列', { from: '2025-01-01T00:00:00.000Z', to: '2025-01-31T23:59:59.999Z' }, []],
    ['做过“登录模块”的三个会话在，别的都不在', { mindmap_tag: tag('登录模块') }, idsAt(...ON.login)],
    ['做过“支付模块”的两个会话在，别的都不在', { mindmap_tag: tag('支付模块') }, idsAt(...ON.pay)],
    ['这张脑图，又在这段时间里：只剩一个', { mindmap_tag: tag('登录模块'), from: startOf(dayOf(50)), to: endOf(dayOf(60)) }, idsAt(57)],
    ['没做过的脑图，就什么也不列', { mindmap_tag: tag('从没做过的脑图') }, []],
  ] as Array<[string, Record<string, string>, string[]]>) {
    const found = await listSessions(story, fresh.token, filters);
    assert.equal(found.status, 200, what + '：' + found.text);
    assert.deepEqual([...idsOf(found)].sort(), expected, what);
  }
  for (const person of others) {
    const found = await listSessions(story, person.token, { mindmap_tag: tag('登录模块'), from: startOf(dayOf(57)), to: endOf(dayOf(57)) });
    assert.equal(found.status, 200, found.text);
    assert.deepEqual(idsOf(found), [person.made.entry.sessionId], person.who + ' 找到的只有他自己的那一个');
  }
});

// The other half of S18-2, the bot's own sessions are more than the current one: on the old computer he opened several bot sessions (one each time he chose a new session, and the old ones stayed). When the new computer connects to the Hub, the bot's session list has all of them. Opening them one by one
// shows a complete record, and only his own. The bot's sessions are kept by the host (Circle). The Hub hands him the list and the records. The host here is a stand-in that keeps every session of his (support/bot-sessions.ts) and does not call a model.
test('S18-2 新电脑第一次登录，连上 Hub 就看到机器人以前所有的会话（不只当前这一个）：每个会话都列得出来，一个一个打得开，记录完整，别的成员的会话不在里面', SLOW, async (t) => {
  const { story } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const old = await issuedComputer(story, member, 'synthetic-old-macbook');
  await needCapability(story, old.token, 'sessions');
  const talked: Array<{ conversation: string; said: string }> = [];
  for (const said of ['第一个会话里的话：登录模块', '第二个会话里的话：支付模块', '第三个会话里的话：升级模块']) {
    const conversation = talked.length === 0 ? await conversationOn(story, old.token) : await newConversation(story, old.token);
    assert.equal((await send(story, old.token, conversation, said)).status, 200);
    talked.push({ conversation, said });
  }
  const theirComputer = await issuedComputer(story, other, 'synthetic-macbook');
  const theirs = await conversationOn(story, theirComputer.token);
  assert.equal((await send(story, theirComputer.token, theirs, '乙在他自己的会话里说的话')).status, 200);
  // The new computer only signs in: nothing is carried over from the old one.
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  assert.equal((await discover(story, fresh.token)).status, 200, '新电脑连上 Hub 就看到机器人');
  const listed = await botConversations(story, fresh.token);
  assert.equal(listed.status, 200, listed.text);
  assert.deepEqual([...conversationIdsOf(listed)].sort(), talked.map((one) => one.conversation).sort(), '机器人以前所有的会话，一个不少，没有别人的');
  for (const { conversation, said } of talked) {
    const read = await history(story, fresh.token, conversation, 0);
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(read.body.messages.map((message: { text: string }) => message.text), [said, '合成回答：' + said], '这个会话的记录完整：他说的和机器人的回答（' + conversation + '）');
  }
  assert.deepEqual(conversationIdsOf(await botConversations(story, theirComputer.token)), [theirs], '乙列出来的只有他自己的会话');
});

// ------------------------------------------------------------------------------------------------------------------ S18-3

// S18-3 On Windows 10.
// Target: the same as on a MacBook. Compiling through the bot does not need a compile pack on his computer.
// Today (partial): a desktop build can be installed on Windows 10 and can chat with the bot. No measured record of that was seen. The bot cannot compile today.
// The Hub cannot tell what operating system a computer has, and it should not: sign-in and the bot entry are the same for Windows and a MacBook (S16-2 and S18-1 already use two computers). Installing and the window on Windows are Circle's. This test cannot write that.
// What the Hub side can write: a computer that has only a sign-in token and no pack asks the bot to compile. The Hub hands the work to the host on the Hub machine. The host receives his own identity, his own
// workspace and a credential for calling the Hub as him (the compile workflow is on the Hub, not on his computer). Progress, the result and delivered files can be read and downloaded from this computer. The same words
// said from a MacBook and from this computer become the same work for the host. What the Hub side cannot write: a real Windows 10 computer (there is no operating-system difference here; both computers are only a token),
// and the host actually compiling once (the host is a Circle process; the host here is a stand-in and does not call a model).
// A file he sent the bot with a request on the MacBook (a mind map, for example) can also be read from Windows: it is in his own space on the Hub, not on one computer, and nobody else can download it.
test('S18-3 Windows 10 上通过机器人编译，不需要他电脑上有编译包：活转给 Hub 这台机器上的宿主，带着他的身份、工作区和凭据；进度、结果和文件这台电脑都读得到，别的用户和管理员下载不到', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres, packs: ['source-read'] });
  const member = await story.member(A, ['source-read']);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows-10', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, windows.token);
  const asked = await send(story, windows.token, conversation, '帮我用 192.0.2.40 那套环境编译这张脑图');
  assert.equal(asked.status, 200, asked.text);
  const handed = host.handed('send').at(-1)!;
  assert.equal(handed.owner, member.user.id, '转给宿主的是他本人');
  assert.ok(handed.workspace, '这个版本的 Hub 没有把他的工作区转给宿主：宿主拿到的活里只有 ' + Object.keys(handed).join('、'));
  assert.ok(handed.workspace.startsWith(story.hub.records.dataDir), '他的工作区在 Hub 这台机器上：' + handed.workspace);
  const credential = handed.mcpDelegation?.token;
  assert.ok(credential, '这个版本的 Hub 没有给宿主一个替他调用 Hub 的凭据：宿主拿到的活里只有 ' + Object.keys(handed).join('、'));
  const hisOwn = await workflowsOf(story, member.token);
  assert.ok(hisOwn.includes('source-read'), '分配给他的工作流，他自己看得到');
  assert.deepEqual(await workflowsOf(story, credential), hisOwn, '宿主用这个凭据看到的工作流，和他本人看到的一样：编译用的包在 Hub 上，不用在他的电脑上');

  host.say(member.user.id, '进度：脑图读完了，开始编译', 'notice');
  host.say(member.user.id, '结果：12 条用例已编译', 'assistant');
  const cases = Buffer.from('synthetic compiled cases, twelve of them');
  const delivered = await host.deliverFile(member.user.id, cases, 'cases.xlsx');
  const read = await history(story, windows.token, conversation, 0);
  assert.equal(read.status, 200, read.text);
  const said = read.body.messages.map((message: { role: string; text: string }) => message.role + '：' + message.text);
  assert.ok(said.includes('notice：进度：脑图读完了，开始编译'), '读得到进度：' + said.join(' | '));
  assert.ok(said.includes('assistant：结果：12 条用例已编译'), '读得到结果：' + said.join(' | '));
  const result = await getFile(story, windows.token, delivered.sha256);
  assert.equal(result.status, 200, '下载得到机器人交付的文件：' + result.said);
  assert.deepEqual(result.bytes, cases, '文件内容一字不差');

  const bytes = Buffer.from('synthetic mind map the member handed to the bot on the MacBook');
  const put = await putFile(story, macbook.token, bytes);
  assert.equal(put.status, 200, put.answer.text);
  const withFile = await sendWithFiles(story, macbook.token, conversation, '帮我编译这张脑图', [{ sha256: put.sha256, size: bytes.length, name: 'login.xmind' }]);
  assert.equal(withFile.status, 200, withFile.text);
  const got = await getFile(story, windows.token, put.sha256);
  assert.equal(got.status, 200, 'Windows 上下载 MacBook 上随请求发给机器人的文件：' + got.said);
  assert.deepEqual(got.bytes, bytes, '内容一字不差');
  for (const [who, token] of [['别的成员', other.token], ['管理员', story.admin.token]] as const) {
    assert.equal((await getFile(story, token, put.sha256)).status, 404, who + '下载不到');
  }
});

// ------------------------------------------------------------------------------------------------------------------ S18-4

// S18-4 A computer is no longer used, or it is lost.
// Target: he disconnects that computer on the Hub's web page. Sessions are unaffected and stay on the Hub.
// Today (partial): a member cannot disconnect it himself. The page says an administrator disconnects it. Sessions live on the Hub and are unaffected.

test('S18-4 他的一台电脑不用了或丢了，管理员或他自己断开它：那台立刻用不了，别的电脑、机器人手里的凭据、会话、文件和上传过的东西都不受影响；别的用户断开不了他的电脑', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const { macbook, windows } = await twoComputers(story, member);
  const old = await signedInComputer(story, member, 'synthetic-old-laptop', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, macbook.token);
  assert.equal((await send(story, macbook.token, conversation, '断开之前说的话')).status, 200);
  const file = await putFile(story, macbook.token, Buffer.from('synthetic file kept in his space'));
  assert.equal(file.status, 200, file.answer.text);
  assert.ok(host.messagesOf(member.user.id).length >= 2);
  const web = await story.console(member);
  const rowsOf = (html: string, computer: Computer): number => tableRows(html).filter((row) => row.includes(computer.name)).length;
  const listed = (await myClients(web)).html;
  for (const computer of [macbook, windows, old]) assert.equal(rowsOf(listed, computer), 1, '“我的客户端”里每台电脑一行，写着它登录时报的名字：' + computer.name);

  /** What a computer leaves behind before it goes: something it uploaded, and the credential the bot was given with a call of its own. */
  const leaves = async (computer: Computer) => {
    const reference = await (await story.mcp({ token: computer.token })).upload(new TextEncoder().encode('{"synthetic":"uploaded from ' + computer.name + '"}'), 'before.json');
    assert.equal((await discover(story, computer.token)).status, 200, computer.name + ' 断开之前用得了机器人');
    assert.equal(await mcpAccepts(story, computer.token), true, computer.name + ' 断开之前用得了工具');
    const credential = host.handed('discover').at(-1)?.mcpDelegation?.token;
    assert.ok(credential, '起点：这台电脑的调用给了宿主一个替他调用 Hub 的凭据');
    return { reference, credential };
  };
  /** What must hold after it is disconnected: it is out, the rest of what is his is not. */
  const expectDisconnected = async (gone: Computer, left: Awaited<ReturnType<typeof leaves>>) => {
    assert.equal((await discover(story, gone.token)).status, 401, '断开的那台电脑用机器人，得到 401');
    assert.equal(await mcpAccepts(story, gone.token), false, '断开的那台电脑调用 Hub 的工具，也不再被接受');
    assert.equal(await mcpAccepts(story, left.credential), true, '机器人用的凭据照常能用，不依赖他那台电脑的登录');
    assert.equal((await discover(story, macbook.token)).status, 200, '别的电脑不受影响');
    assert.equal(await mcpAccepts(story, macbook.token), true);
    const kept = await history(story, macbook.token, conversation, 0);
    assert.equal(kept.status, 200, kept.text);
    assert.ok(textsOf(kept).includes('断开之前说的话'), '会话还在 Hub 上：' + kept.text);
    assert.equal(host.messagesOf(member.user.id).length, kept.body.messages.length);
    assert.equal((await getFile(story, macbook.token, file.sha256)).status, 200, '他空间里的文件还在');
    const uploaded = await (await story.mcp({ token: macbook.token })).call('get_nodes', { reference: left.reference });
    assert.equal(uploaded.isError, false, JSON.stringify(uploaded.out.errors));
    assert.equal(uploaded.out.content?.readable, true, '那台电脑上传过的东西，他在别的电脑上还读得到');
    const page = (await myClients(web)).html;
    assert.equal(rowsOf(page, gone), 0, '断开的那台不再列在“我的客户端”里');
    assert.equal(rowsOf(page, macbook), 1, '别的电脑还在“我的客户端”里');
  };

  // Another member sends what the button on his page sends.
  const mine = await myClients(web);
  const control = disconnectControl(mine.html, windows.name, await tokenIdOf(story, member, windows));
  assert.ok(control, '成员自己的“我的客户端”里，每台电脑要有“断开”按钮。页面上写的是：' + mine.text.slice(mine.text.indexOf('我的客户端'), mine.text.indexOf('我的客户端') + 400));
  const otherWeb = await story.console(other);
  const csrf = formsOf((await myClients(otherWeb)).html).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  await submit(otherWeb, control, { csrf });
  assert.equal((await discover(story, windows.token)).status, 200, '乙提交了甲的断开按钮以后，甲的电脑没有被断开');
  assert.equal(await mcpAccepts(story, windows.token), true);

  const leftByOld = await leaves(old);
  const revoked = await story.circleHub(['token', 'revoke', await tokenIdOf(story, member, old)]);
  assert.equal(revoked.code, 0, revoked.text);
  await expectDisconnected(old, leftByOld);
  assert.equal((await discover(story, windows.token)).status, 200, '管理员断开的只是那一台');

  const leftByWindows = await leaves(windows);
  const done = await submit(web, control, {});
  assert.ok([200, 303].includes(done.status), '断开的请求要成功，实际 ' + done.status);
  await expectDisconnected(windows, leftByWindows);
  assert.equal((await send(story, macbook.token, conversation, '我回来了')).status, 200, '他在另一台电脑上照常和机器人说话');
});

// ------------------------------------------------------------------------------------------------------------------ S18-6

// S18-6 He wants a colleague to see the session of one compile.
// Target: by default only he can see it, and an administrator cannot either. He can share it with a colleague.
// Today (does not hold): today only the person himself can see a bot session. An administrator has no way to open it, and it cannot be shared.

test('S18-6 用户的机器人会话，别的用户和管理员都进不去：用各自的令牌按他的会话编号读、发、停，都得到不存在；会话和文件都没有被动过（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const conversation = await conversationOn(story, member.token);
  assert.equal((await send(story, member.token, conversation, '只有他自己知道的话')).status, 200);
  const file = await putFile(story, member.token, Buffer.from('synthetic file only he may read'));
  const before = JSON.stringify(host.messagesOf(member.user.id));
  for (const [who, person] of [['管理员', story.admin], ['别的成员', other]] as const) {
    for (const attempt of [
      await history(story, person.token, conversation, 0),
      await send(story, person.token, conversation, who + '想说的话'),
      await stop(story, person.token, conversation),
    ]) {
      assert.equal(attempt.status, 404, who + '：' + attempt.text);
      assert.equal(attempt.body?.code, 'BOT_NOT_FOUND', who);
    }
    assert.equal((await getFile(story, person.token, file.sha256)).status, 404, who + '也下载不到他的文件');
    assert.ok(!JSON.stringify(host.messagesOf(person.user.id)).includes('只有他自己知道的话'), '他的话没有进' + who + '的会话');
    const aimed = host.calls().filter((frame) => frame.op.conversation === conversation && frame.owner === person.user.id);
    assert.equal(aimed.length, 3, who + '冲着成员的会话编号来了三次（读、发、停），Hub 转给宿主的是' + who + '自己的身份');
  }
  assert.equal(JSON.stringify(host.messagesOf(member.user.id)), before, '会话没有被动过');
  const borrowed = host.calls().filter((frame) => frame.op.conversation === conversation && ![member, other, story.admin].some((person) => person.user.id === frame.owner));
  assert.deepEqual(borrowed, [], '没有别的身份冲着他的会话来过');
  assert.equal(host.calls().filter((frame) => frame.op.conversation === conversation && frame.owner === member.user.id).length, 1, '用成员的身份冲着这个会话来的，只有他自己说的那一句：谁也借不到他的会话');
});

test('S18-6 用户对机器人说过的话、机器人的回答和他发的文件的名字，别人看不到：管理员的页面、命令输出、Hub 的日志和记录、别的用户的页面里都没有', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const conversation = await conversationOn(story, member.token);
  const phrase = 'synthetic-private-words-' + member.user.id.slice(-8);
  const fileName = 'synthetic-private-' + randomUUID().slice(0, 8) + '.xlsx';
  const bytes = Buffer.from('synthetic file of the member: ' + phrase);
  const saved = await putFile(story, member.token, bytes);
  assert.equal(saved.status, 200, saved.answer.text);
  assert.equal((await sendWithFiles(story, member.token, conversation, phrase, [{ sha256: saved.sha256, size: bytes.length, name: fileName }])).status, 200);
  const admin = await story.console();
  // The controls: what the member reads of his own conversation has the words, the host heard the words and the file name, and the scan must find them there.
  const own = '【对照】成员自己读到的会话';
  const heard = '【对照】Hub 转给机器人宿主的调用';
  const named = {
    '管理员看成员的页面': (await admin.get('/console/team/' + member.user.id)).body,
    '管理员看任务列表': (await admin.get('/console/runs')).body,
    [own]: (await history(story, member.token, conversation, 0)).text,
    [heard]: JSON.stringify(host.frames),
  };
  const places = await everyPlace(story, { members: [other], named });
  assert.deepEqual(placesWith(places, phrase), [own, heard], '成员说的话（和机器人回答里的同一句）只在他自己读到的会话和转给宿主的调用里，不能出现在别人能看到的任何地方');
  assert.deepEqual(placesWith(places, fileName), [heard], '他发的文件的名字只在转给宿主的调用里');
});

// Sharing in S18-6: he can share the session of one compile with a colleague. What is shared is a record he chose (his computer arranges the words the colleague should see, hands them to the Hub, and names the colleague).
// It does not open the encrypted original session for someone else. The colleague reads that record. The colleague cannot read the original session, and neither can an administrator.

/** Member A has two sessions on the Hub, a compile session and another one; nothing is shared yet. */
async function compileSessions(story: StoryHub, member: TestUser) {
  const key = memberKey(member.user.id);
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  await needDoor(story, macbook.token, 'sessions');
  const compile = makeSession(key, member, { id: 'session-compile-login', origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-20T09:00:00Z', words: 'synthetic-compile-words' });
  const other = makeSession(key, member, { id: 'session-other-pay', origin: 'local', device: macbook.name, mindmaps: ['支付模块'], at: '2026-11-21T09:00:00Z', words: 'synthetic-other-words' });
  for (const made of [compile, other]) assert.equal((await syncSession(story, macbook.token, made)).status, 200);
  return { key, macbook, compile, other };
}

/** What he picks out of the compile session to show a colleague. */
const WHAT_HE_SHARES = [
  { role: 'user', text: '帮我编译登录模块这张脑图' },
  { role: 'assistant', text: '编译完成：12 条用例，其中 2 条要人工看' },
] as const;

test('S18-6 他把某一次编译的会话分享给同事：同事只读得到分享的这些话，改不了也收不回；没分享的同事和管理员哪个入口都看不到；不能冒名分享，也不能分享给不存在的人；他收回以后同事也看不到', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const colleague = await story.member(B);
  const stranger = await story.member(C);
  const mine = await compileSessions(story, member);
  await needDoor(story, mine.macbook.token, 'shares');

  // Two shares that must not come to be.
  const asSomeoneElse = await shareSession(story, mine.macbook.token, {
    shareId: 'share-in-his-name', owner: colleague.user.id, sourceSessionId: mine.compile.entry.sessionId, audience: 'user', recipient: member.user.id,
    title: '写上别人的名字', messages: [...WHAT_HE_SHARES],
  });
  assert.ok(asSomeoneElse.status >= 400 && asSomeoneElse.status < 500, '请求里写别人是分享的人，被拒绝：' + asSomeoneElse.status + ' ' + asSomeoneElse.text);
  const toNobody = await shareSession(story, mine.macbook.token, {
    shareId: 'share-to-nobody', sourceSessionId: mine.compile.entry.sessionId, audience: 'user', recipient: 'usr_00000000000000000000000000',
    title: '给不存在的人', messages: [...WHAT_HE_SHARES],
  });
  assert.ok(toNobody.status >= 400 && toNobody.status < 500, '分享给不存在的成员，被拒绝：' + toNobody.status + ' ' + toNobody.text);
  for (const [who, token] of [['同事', colleague.token], ['他自己', mine.macbook.token]] as const) {
    assert.deepEqual(shareIdsOf(await listShares(story, token)), [], who + '名下和手里都没有多出分享');
  }

  // The colleague he names reads what he picked, and nothing else of his.
  const shared = await shareSession(story, mine.macbook.token, {
    shareId: 'share-compile-login', sourceSessionId: mine.compile.entry.sessionId, audience: 'user', recipient: colleague.user.id,
    title: '登录模块的编译会话', mindmapId: '登录模块', messages: [...WHAT_HE_SHARES],
  });
  assert.equal(shared.status, 200, shared.text);
  assert.deepEqual(shareIdsOf(await listShares(story, colleague.token)), ['share-compile-login'], '同事的分享列表里有这一个');
  const read = await readShare(story, colleague.token, 'share-compile-login');
  assert.equal(read.status, 200, read.text);
  assert.deepEqual(read.body.share.messages, WHAT_HE_SHARES, '同事读到的，就是他分享的这些话');
  assert.equal(read.body.share.title, '登录模块的编译会话');

  // The colleague he did not name, and the administrator, have it at no door; the originals are open to none of the three.
  for (const [who, token] of [['没分享的同事', stranger.token], ['管理员', story.admin.token]] as const) {
    assert.deepEqual(shareIdsOf(await listShares(story, token)), [], who + '的分享列表里没有这一个');
    const refused = await readShare(story, token, 'share-compile-login');
    assert.equal(refused.status, 404, who + '按编号读分享：' + refused.text);
  }
  for (const [who, token] of [['同事', colleague.token], ['没分享的同事', stranger.token], ['管理员', story.admin.token]] as const) {
    assert.deepEqual(idsOf(await listSessions(story, token)), [], who + '的会话列表里没有他的会话');
    for (const made of [mine.compile, mine.other]) {
      assert.equal((await readSession(story, token, made.entry.sessionId)).status, 404, who + '读不到他的会话原件：' + made.entry.sessionId);
    }
  }
  // The pages, the output of the commands, the log and the records the administrator reads (and the third member's pages) do not hold what he shared either.
  const control = '【对照】同事读到的分享';
  assert.deepEqual(await whereItAppears(story, WHAT_HE_SHARES[1].text, { members: [stranger], named: { [control]: read.text } }), [control], '分享的话，只在点名的同事读到的分享里');

  // The colleague can neither take it back nor write over it.
  const takenByColleague = await takeBackShare(story, colleague.token, 'share-compile-login');
  assert.ok(takenByColleague.status >= 400 && takenByColleague.status < 500, '同事收回别人的分享，被拒绝：' + takenByColleague.status + ' ' + takenByColleague.text);
  const replaced = await shareSession(story, colleague.token, {
    shareId: 'share-compile-login', sourceSessionId: 'session-forged', audience: 'user', recipient: member.user.id,
    title: '同事想改成的样子', messages: [{ role: 'assistant', text: '同事改过的话' }],
  });
  assert.ok(replaced.status >= 400 && replaced.status < 500, '同事用同一个编号覆盖，被拒绝：' + replaced.status + ' ' + replaced.text);
  for (const [who, token] of [['他自己', mine.macbook.token], ['同事', colleague.token]] as const) {
    const still = await readShare(story, token, 'share-compile-login');
    assert.equal(still.status, 200, who + '还读得到：' + still.text);
    assert.deepEqual(still.body.share.messages, WHAT_HE_SHARES, who + '读到的还是他分享的那些话');
  }

  const taken = await takeBackShare(story, mine.macbook.token, 'share-compile-login');
  assert.equal(taken.status, 200, '他收回分享：' + taken.text);
  assert.equal((await readShare(story, colleague.token, 'share-compile-login')).status, 404, '收回以后，同事按编号读不到了');
  assert.deepEqual(shareIdsOf(await listShares(story, colleague.token)), [], '收回以后，同事的分享列表里没有了');
  const kept = await readSession(story, mine.macbook.token, mine.compile.entry.sessionId);
  assert.equal(kept.status, 200, '他自己的会话还在：' + kept.text);
  assert.deepEqual(kept.body.session, mine.compile.entry);
});

test('S18-6、S18-8 会话默认只有本人能看，本地 Circle 的也一样：别的用户和管理员从每个入口都读不到他还没分享的会话，写、删同一个编号也动不了它', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const mine = await compileSessions(story, member);
  await needCapability(story, mine.macbook.token, 'sessions');
  await needCapability(story, mine.macbook.token, 'queue_status');
  const hisConversation = await conversationOn(story, mine.macbook.token);
  const tag = mine.compile.entry.blindMindmapTags[0]!;
  const original = await readSession(story, mine.macbook.token, mine.compile.entry.sessionId);
  assert.equal(original.status, 200, original.text);
  // The other member and the administrator have a local session of their own.
  const others = [
    { who: '别的成员', owner: other, token: (await signedInComputer(story, other, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' })).token },
    { who: '管理员', owner: story.admin, token: story.admin.token },
  ].map((person) => ({
    ...person,
    own: makeSession(memberKey(person.owner.user.id), person.owner, { origin: 'local', device: 'synthetic-macbook', mindmaps: ['登录模块'], at: '2026-11-20T09:00:00Z', words: 'private-words-of-' + person.owner.user.id }),
  }));
  for (const person of others) assert.equal((await syncSession(story, person.token, person.own)).status, 200, person.who + '同步本地会话');

  for (const { who, token, owner, own } of others) {
    assert.deepEqual(idsOf(await listSessions(story, token)), [own.entry.sessionId], who + '的会话列表里只有自己的会话');
    assert.deepEqual(idsOf(await listSessions(story, token, { mindmap_tag: tag })), [], who + '按他的脑图标记找，也找不到');
    for (const made of [mine.compile, mine.other]) {
      assert.equal((await readSession(story, token, made.entry.sessionId)).status, 404, who + '按编号读他的会话 ' + made.entry.sessionId);
      assert.equal((await deleteSession(story, token, made.entry.sessionId)).status, 404, who + '想删他的会话 ' + made.entry.sessionId);
    }
    for (const someone of others) {
      if (someone.who !== who) assert.equal((await readSession(story, token, someone.own.entry.sessionId)).status, 404, who + '读不到' + someone.who + '的会话');
    }
    // The same number written by someone else is a session of that someone: it lands on his own list and never on his.
    const written = makeSession(memberKey(owner.user.id), owner, { id: mine.compile.entry.sessionId, origin: 'local', device: 'synthetic-other-laptop', at: '2026-11-25T09:00:00Z', words: 'someone-elses-words' });
    const theirs = await syncSession(story, token, written);
    assert.ok(theirs.status === 200 || (theirs.status >= 400 && theirs.status < 500), who + '用同一个编号同步：' + theirs.text);
    const conversations = await botConversations(story, token);
    assert.ok(!conversations.text.includes(hisConversation), who + '列出自己的机器人会话，没有他的会话：' + conversations.text);
    const asked = await botState(story, token, hisConversation);
    assert.equal(asked.status, 404, who + '问他的会话的状态：' + asked.text);
  }
  const aimed = host.calls().filter((frame) => frame.op.action === 'list_conversations' || frame.op.conversation === hisConversation);
  assert.equal(aimed.length, 4, '别的成员和管理员各列了一次机器人会话，各问了一次他的会话的状态');
  assert.ok(aimed.every((frame) => frame.owner !== member.user.id), 'Hub 转给宿主的是列会话、问状态的人自己的身份，不是他的');
  const still = await readSession(story, mine.macbook.token, mine.compile.entry.sessionId);
  assert.deepEqual(still.body, original.body, '他的会话一点没变：内容、时间、脑图标记都和同步上来的一样');
  assert.deepEqual(idsOf(await listSessions(story, mine.macbook.token)).sort(), [mine.compile.entry.sessionId, mine.other.entry.sessionId].sort(), '他的会话一个也没少，也没有多出别人的');
  for (const person of others) assert.equal((await readSession(story, mine.macbook.token, person.own.entry.sessionId)).status, 404, '他也读不到' + person.who + '的会话');

  // Every place the administrator can read: his pages, the output of his commands, the Hub's log and records. What is there to find is the number
  // of the session and the tag of the mind map; the control is what he himself reads.
  const control = '【对照】成员自己读到的会话列表';
  const named = { [control]: JSON.stringify((await listSessions(story, mine.macbook.token)).body) };
  const places = await everyPlace(story, { named });
  assert.deepEqual(placesWith(places, mine.compile.entry.sessionId), [control], '会话的编号只在他自己读到的列表里');
  assert.deepEqual(placesWith(places, tag), [control], '脑图的标记只在他自己读到的列表里');
});

// ------------------------------------------------------------------------------------------------------------------ S18-7

// S18-7 192.0.2.90 stops or is upgraded.
// Target: the bot cannot be used during that time. After it returns, the sessions are all there, and a compile that had not finished continues. (the physical environment)
// Today (partial): on a restart, a queued message is not carried out, and one notice is left.
// The bot host is a Circle process. What the Hub side can write is what the member gets while the host is away, and what is still there when the host comes back. The physical environment of the machine (a stop, an upgrade) cannot be written here.
test('S18-7 宿主停了（192.0.2.90 停机或升级）：机器人暂时不可用，写明要管理员检查，Hub 的工具和网页照常；宿主恢复以后会话都在，用原来的登录接着用，停机期间的话没有悄悄补发（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, computer.token);
  assert.equal((await send(story, computer.token, conversation, '停机之前说的话')).status, 200);
  await host.stop();
  for (const [what, answer] of [['发话', await send(story, computer.token, conversation, '停机期间说的话')], ['打开', await discover(story, computer.token)]] as const) {
    assert.equal(answer.status, 503, what + '：' + answer.text);
    assert.deepEqual(lacks(answer.said, { '说明现在用不了': /暂时不可用|不可用/, '要管理员检查': /管理员/ }), [], what + '：回答没有说明这些事实。成员看到的回答：\n' + answer.said);
  }
  const circle = await story.mcp(computer);
  assert.equal((await circle.call('list_task_packs', {})).isError, false, '宿主停着的时候，Hub 的工具照常');
  assert.equal((await (await story.console(member)).get('/console/settings')).status, 200, '网页照常');

  await host.start();
  const back = await history(story, computer.token, conversation, 0);
  assert.equal(back.status, 200, back.text);
  assert.ok(textsOf(back).includes('停机之前说的话'), '会话都在：' + back.text);
  assert.ok(!textsOf(back).includes('停机期间说的话'), '停机期间那句没有送到，也不会被悄悄补上，要他自己重发');
  assert.equal((await send(story, computer.token, conversation, '恢复以后说的话')).status, 200, '用原来的登录接着用');
});

// The other half of S18-7: the whole machine (Hub and host) stops, then starts. What the Hub side can write: the bot cannot be used while it is stopped; after it starts, every session he synced on the Hub is still there, and he continues with the same
// sign-in. Something the bot was waiting for him to answer when it stopped is still remembered by the Hub. After the host comes back he answers from any computer, and the bot receives it. The host actually finishing a compile that was halfway done at the stop
// is the host's (Circle's). The host here is a stand-in: it remembers the words from before the stop and the matter it was waiting on, and it does not call a model.

test('S18-7 192.0.2.90 停机或升级以后，会话都在：停机期间机器人用不了，恢复以后他同步的会话一条不少，机器人里的话还在，他用原来的登录接着用', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const key = memberKey(member.user.id);
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' });
  await needDoor(story, macbook.token, 'sessions');
  const synced = [
    makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-20T09:00:00Z' }),
    makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['支付模块'], at: '2026-11-21T09:00:00Z', extraMessages: 5 }),
    makeSession(key, member, { origin: 'bot', device: 'Hub 上的机器人', mindmaps: ['登录模块'], at: '2026-11-22T09:00:00Z' }),
  ];
  for (const made of synced) assert.equal((await syncSession(story, macbook.token, made)).status, 200);
  const conversation = await conversationOn(story, macbook.token);
  assert.equal((await send(story, macbook.token, conversation, '停机之前说的话')).status, 200);
  const before = await listSessions(story, windows.token);
  assert.equal(before.status, 200, before.text);
  assert.equal(before.body.sessions.length, 3);

  // The machine goes down: the Hub and the bot host with it.
  await host.stop();
  await stopHub(story);
  assert.equal(await hubAnswers(story), false, '停机的这段时间，Hub 不回答，机器人用不了');

  // It comes back.
  const back = await startHub(t, story);
  await host.start();
  assert.equal(await hubAnswers(back), true, '启动以后，Hub 又回答了');
  const after = await listSessions(back, windows.token);
  assert.equal(after.status, 200, '用原来的登录，不用重新登录：' + after.text);
  assert.deepEqual(after.body.sessions, before.body.sessions, '恢复以后，他同步的会话一条不少，内容一字不差');
  for (const made of synced) {
    const read = await readSession(back, macbook.token, made.entry.sessionId);
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(unseal(key, read.body.session.ciphertextEnvelope), made.plain, '每个会话解密以后，每一句话都在');
  }
  const kept = await history(back, macbook.token, conversation, 0);
  assert.equal(kept.status, 200, kept.text);
  assert.ok(kept.body.messages.some((message: { text: string }) => message.text === '停机之前说的话'), '机器人里停机之前的话还在：' + kept.text);
  assert.equal((await send(back, windows.token, conversation, '恢复以后说的话')).status, 200, '机器人又能用了');
  assert.equal(await mcpAccepts(back, macbook.token), true, '工具调用也用原来的登录');
});

const COMMAND = 'compile.sh --env 192.0.2.40';
const QUESTION = 'approve-compile-1';

// The other half of S18-7: what the bot was waiting for him to answer at the stop is not necessarily his current session. He may have opened a new session since. After recovery, "a compile that had not finished continues" means the matter in the session that was waiting for his answer.
test('S18-7 192.0.2.90 停机或升级以后，没编完的编译接着编：停机时机器人在以前的一个会话里等他回答，Hub 重新启动以后仍然记着；宿主回来以后他在另一台电脑上回答，机器人接着做，当前的会话不受影响', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' });
  for (const capability of ['mode_switch', 'queue_status', 'decide'] as const) await needCapability(story, macbook.token, capability);
  const earlier = await conversationOn(story, macbook.token);
  assert.equal((await setApprovalMode(story, macbook.token, earlier, 'manual')).status, 200);
  host.mustAsk(member.user.id, { interactionId: QUESTION, command: COMMAND });
  assert.equal((await send(story, macbook.token, earlier, '帮我编译这张脑图')).status, 200);
  assert.equal(host.pending(member.user.id)?.interactionId, QUESTION, '起点：机器人在这个会话里停下来问他');
  const current = await newConversation(story, macbook.token);
  assert.notEqual(current, earlier, '起点：他后来开了新会话，当前的是新的');
  assert.equal((await send(story, macbook.token, current, '另外问一句别的')).status, 200);
  await host.stop();
  await stopHub(story);
  const back = await startHub(t, story);
  const asked = await botState(back, windows.token, earlier);
  assert.equal(asked.status, 200, '宿主还没回来，他在另一台电脑上问以前那个会话的状态：' + asked.text);
  assert.ok(asked.text.includes(QUESTION), 'Hub 仍然记着以前那个会话里，机器人在等他回答哪一件事：' + asked.text);
  await host.start();
  assert.deepEqual(host.ran(member.user.id), [], '起点：回答之前，机器人没有做');
  const decided = await answerBot(back, windows.token, earlier, QUESTION, 'allow_once');
  assert.equal(decided.status, 200, '他在另一台电脑上回答：' + decided.text);
  const handed = host.handed('decide').at(-1);
  assert.equal(handed?.owner, member.user.id, '转给宿主的回答是他本人的');
  assert.equal(handed?.op.interactionId, QUESTION, '回答的是停机时等着的那件事');
  assert.deepEqual(host.ran(member.user.id), [COMMAND], '机器人收到他的回答，接着做了停机时等着的那一件');
  const kept = await history(back, windows.token, current, 0);
  assert.ok(!kept.body.messages.some((message: { text: string }) => message.text.includes(COMMAND)), '当前这个会话里没有这件事');
  // He goes on in that earlier conversation, on the other computer: what he says there is said there.
  const goesOn = await send(back, windows.token, earlier, '接着编下一条');
  assert.equal(goesOn.status, 200, '他在另一台电脑上接着在以前那个会话里说话：' + goesOn.text);
  const said = async (conversation: string): Promise<string[]> => ((await history(back, windows.token, conversation, 0)).body?.messages ?? []).map((message: { text: string }) => message.text);
  assert.ok((await said(earlier)).includes('接着编下一条'), '话进了以前那个会话');
  assert.ok(!(await said(current)).includes('接着编下一条'), '当前这个会话里没有这句话');
});
