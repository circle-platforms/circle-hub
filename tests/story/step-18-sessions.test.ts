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
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  conversationOn, disconnectControl, discover, enableBot, formsOf, getFile, history, issuedComputer, mcpAccepts, myClients, openBotHub, putFile, send, signedInComputer, stop,
  submit, tokenIdOf, whereItAppears,
  type BotHost, type Computer,
} from './support/bot.ts';
import {
  answerBot, blindTag as blindTagOf, botConversations, botState, conversationIdsOf, deleteSession, hubAnswers, idsOf, listEverySession, listSessions, listShares, makeSession, memberKey, needCapability,
  needDoor, newConversation, openSessionHub, readSession, readShare, setApprovalMode, shareIdsOf, shareSession, startHub, stopHub, syncSession, takeBackShare, unseal, workflowsOf,
  type Handed,
} from './support/bot-sessions.ts';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { sendWithFiles } from './support/bot-work.ts';
import { lacks, type StoryHub } from './support/story-hub.ts';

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

test('S18-1 两台电脑同时开着：打开机器人看到的是同一个会话（会话编号相同），Hub 转给宿主的都是同一位成员（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const { macbook, windows } = await twoComputers(story, member);
  const first = await discover(story, macbook.token);
  const second = await discover(story, windows.token);
  assert.equal(first.status, 200, first.text);
  assert.equal(second.status, 200, second.text);
  assert.equal(first.body.conversation, second.body.conversation);
  assert.deepEqual(new Set(host.calls('discover').map((frame) => frame.owner)), new Set([member.user.id]));
});

test('S18-1 一边说的话，另一边马上出现：电脑甲说一句，电脑乙按上次读到的位置接着读，立刻就有；乙说的，甲也一样（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const { macbook, windows } = await twoComputers(story, member);
  const conversation = await conversationOn(story, macbook.token);
  const readOnWindows = (await history(story, windows.token, conversation, 0)).body.last as number;
  const readOnMac = (await history(story, macbook.token, conversation, 0)).body.last as number;
  assert.equal((await send(story, macbook.token, conversation, '这句话是在 MacBook 上说的')).status, 200);
  const onWindows = await history(story, windows.token, conversation, readOnWindows);
  assert.ok(onWindows.body.messages.some((message: { text: string }) => message.text === '这句话是在 MacBook 上说的'), 'Windows 上马上读得到 MacBook 上说的话：' + onWindows.text);
  assert.equal((await send(story, windows.token, conversation, '这句话是在 Windows 上说的')).status, 200);
  const onMac = await history(story, macbook.token, conversation, readOnMac);
  const texts = onMac.body.messages.map((message: { text: string }) => message.text);
  assert.ok(texts.includes('这句话是在 Windows 上说的'), 'MacBook 上马上读得到 Windows 上说的话：' + onMac.text);
  assert.ok(texts.includes('这句话是在 MacBook 上说的'), 'MacBook 上读到的是整个会话，不是另一个：' + onMac.text);
});

// ------------------------------------------------------------------------------------------------------------------ S18-2

// S18-2 A new computer signs in for the first time.
// Target: connecting to the Hub shows the bot and every earlier session, with nothing to copy across.
// Today (partial): consenting to the bot at sign-in shows the bot and the whole record of the current session. Older sessions have no entry.

test('S18-2 新电脑第一次登录：连上 Hub 就看到机器人和当前这个会话的全部记录，包括别的电脑上说过的话和机器人中途的提示，不用搬数据（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const old = await issuedComputer(story, member, 'synthetic-old-laptop');
  const conversation = await conversationOn(story, old.token);
  assert.equal((await send(story, old.token, conversation, '第一句，在旧电脑上说的')).status, 200);
  host.say(member.user.id, '进度：编到一半了', 'notice');
  assert.equal((await send(story, old.token, conversation, '第二句，也在旧电脑上说的')).status, 200);
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'tick-if-asked' });
  const opened = await discover(story, fresh.token);
  assert.equal(opened.status, 200, opened.text);
  assert.equal(opened.body.conversation, conversation, '新电脑看到的就是原来的会话');
  const all = await history(story, fresh.token, conversation, 0);
  assert.deepEqual(
    all.body.messages.map((message: { text: string }) => message.text),
    host.messagesOf(member.user.id).map((message) => message.text),
    '新电脑读到的和会话里的一模一样，一条不少',
  );
  assert.ok(all.body.messages.length >= 5, '两句话、各自的回答和一条进度：' + all.text);
});

// The other half of S18-2: older sessions. Sessions he had on another computer (in local Circle and in the bot) are synced on the Hub. After the new computer signs in, the list has them, with nothing to copy.
// Sessions on the Hub are encrypted, and only his computers have the key. The page does not say how a new computer gets the key, so that is not checked: the new computer in the test uses the same key, and the check is only that what the Hub gives it
// is the synced original, and that every sentence is there after it is opened.
test('S18-2 新电脑第一次登录，连上 Hub 就看到机器人和以前所有的会话，不用搬数据：以前在别的电脑上同步的会话一条不少（不只当前这一个），每个会话的记录完整', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const key = memberKey(member.user.id);
  const macbook = await issuedComputer(story, member, 'synthetic-old-macbook');
  const desktop = await issuedComputer(story, member, 'synthetic-old-desktop');
  await needDoor(story, macbook.token, 'sessions');
  const earlier = [
    { made: makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-10T08:00:00Z' }), from: macbook },
    { made: makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['支付模块'], at: '2026-11-12T09:30:00Z' }), from: macbook },
    { made: makeSession(key, member, { origin: 'local', device: desktop.name, mindmaps: ['登录模块'], at: '2026-11-15T10:00:00Z' }), from: desktop },
    { made: makeSession(key, member, { origin: 'bot', device: 'Hub 上的机器人', mindmaps: ['支付模块'], at: '2026-11-20T11:00:00Z' }), from: desktop },
  ];
  for (const { made, from } of earlier) {
    const synced = await syncSession(story, from.token, made);
    assert.equal(synced.status, 200, '旧电脑把会话同步到 Hub：' + synced.text);
  }
  // The new computer only signs in: nothing is carried over from the old ones, and he agrees to nothing more than the sign-in.
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  const opened = await discover(story, fresh.token);
  assert.equal(opened.status, 200, '新电脑连上 Hub 就看到机器人：' + opened.text);
  const listed = await listSessions(story, fresh.token);
  assert.equal(listed.status, 200, listed.text);
  assert.deepEqual([...idsOf(listed)].sort(), earlier.map(({ made }) => made.entry.sessionId).sort(), '新电脑列出他以前所有的会话：别的电脑上做的，一条不少');
  for (const { made } of earlier) {
    const read = await readSession(story, fresh.token, made.entry.sessionId);
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(read.body.session, made.entry, '新电脑读到的，和同步上来的一模一样');
    assert.deepEqual(unseal(key, read.body.session.ciphertextEnvelope), made.plain, '解密以后，这个会话的每一句话都在');
  }
});

// The other half of S18-2, more sessions than one answer can hold: the list returns at most 200 at a time, newest first, and can be narrowed by time. He synced 230 sessions from the old computer. On the new computer's first sign-in,
// every session the list can reach must be reachable: none missing, and each session's record complete. How the new computer reaches the rest (here, when one answer is full, it asks again from the earliest time it already has)
// is the client's. The page only says he sees every earlier session.
test('S18-2 新电脑第一次登录，连上 Hub 就看到机器人和以前所有的会话：以前的会话比一次回答装得下的还多（列表一次最多 200 个），新电脑仍然够得到每一个，一个不少，每个会话的记录完整', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const key = memberKey(member.user.id);
  const macbook = await issuedComputer(story, member, 'synthetic-old-macbook');
  const desktop = await issuedComputer(story, member, 'synthetic-old-desktop');
  await needDoor(story, macbook.token, 'sessions');
  const MANY = 230;
  const earlier: Array<ReturnType<typeof makeSession>> = [];
  for (let index = 0; index < MANY; index++) {
    // One a minute from 2026-03-01 08:00 (UTC): no two of them share a time.
    const at = new Date(Date.UTC(2026, 2, 1, 8, index)).toISOString();
    const from = index % 2 === 0 ? macbook : desktop;
    const made = makeSession(key, member, { origin: index % 5 === 0 ? 'bot' : 'local', device: from.name, mindmaps: [index % 2 === 0 ? '登录模块' : '支付模块'], at });
    const synced = await syncSession(story, from.token, made);
    assert.equal(synced.status, 200, '旧电脑把第 ' + (index + 1) + ' 个会话同步到 Hub：' + synced.text);
    earlier.push(made);
  }
  // The new computer only signs in: nothing is carried over from the old ones.
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  assert.equal((await discover(story, fresh.token)).status, 200, '新电脑连上 Hub 就看到机器人');
  const reached = await listEverySession(story, fresh.token);
  const ids = reached.entries.map((entry) => entry.sessionId).sort();
  t.diagnostic('同步了 ' + MANY + ' 个会话；列表第一次回答 ' + idsOf(reached.first).length + ' 个，一共问了 ' + reached.answers + ' 次，拿到 ' + ids.length + ' 个');
  assert.deepEqual(
    ids.filter((id) => !earlier.some((made) => made.entry.sessionId === id)),
    [],
    '列出了不是他的会话',
  );
  assert.deepEqual(
    earlier.map((made) => made.entry.sessionId).filter((id) => !ids.includes(id)).sort(),
    [],
    '他同步了 ' + MANY + ' 个会话，新电脑一次回答拿到 ' + idsOf(reached.first).length + ' 个，再要了 ' + (reached.answers - 1) + ' 次，共拿到 ' + ids.length + ' 个：这些会话新电脑够不到',
  );
  for (const made of earlier) {
    const got = reached.entries.find((entry) => entry.sessionId === made.entry.sessionId);
    assert.deepEqual(got, made.entry, '新电脑拿到的，和同步上来的一模一样：' + made.entry.sessionId);
    assert.deepEqual(unseal(key, got!.ciphertextEnvelope), made.plain, '解密以后，这个会话的每一句话都在：' + made.entry.sessionId);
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
test('S18-3 Windows 10 上通过机器人编译，不需要他电脑上有编译包：这台电脑只有登录得到的令牌，Hub 把活转给 Hub 这台机器上的宿主，宿主拿到他本人的身份、他自己的工作区，和一个替他调用 Hub 的凭据', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres, packs: ['source-read'] });
  const member = await story.member(A, ['source-read']);
  await enableBot(story, { members: [member] });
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
});

test('S18-3 Windows 10 上通过机器人编译，不需要他电脑上有编译包：机器人的进度、结果和交付的文件，这台电脑读得到、下载得到', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const windows = await signedInComputer(story, member, 'synthetic-windows-10', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, windows.token);
  assert.equal((await send(story, windows.token, conversation, '帮我编译这张脑图')).status, 200);
  host.say(member.user.id, '进度：脑图读完了，开始编译', 'notice');
  host.say(member.user.id, '结果：12 条用例已编译', 'assistant');
  const cases = Buffer.from('synthetic compiled cases, twelve of them');
  const delivered = await host.deliverFile(member.user.id, cases, 'cases.xlsx');
  const read = await history(story, windows.token, conversation, 0);
  assert.equal(read.status, 200, read.text);
  const lines = read.body.messages.map((message: { role: string; text: string }) => message.role + '：' + message.text);
  assert.ok(lines.includes('notice：进度：脑图读完了，开始编译'), '读得到进度：' + lines.join(' | '));
  assert.ok(lines.includes('assistant：结果：12 条用例已编译'), '读得到结果：' + lines.join(' | '));
  const got = await getFile(story, windows.token, delivered.sha256);
  assert.equal(got.status, 200, '下载得到机器人交付的文件：' + got.said);
  assert.deepEqual(got.bytes, cases, '文件内容一字不差');
});

test('S18-3 Windows 10 上通过机器人编译，和 MacBook 上一样，不需要他电脑上有编译包：同样的话从两台电脑说，Hub 转给宿主的活一样，两台电脑读回的会话一样', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres, packs: ['source-read'] });
  const member = await story.member(A, ['source-read']);
  await enableBot(story, { members: [member] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows-10', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, macbook.token);
  const words = '帮我用 192.0.2.40 那套环境编译这张脑图';
  assert.equal((await send(story, macbook.token, conversation, words)).status, 200);
  assert.equal((await send(story, windows.token, conversation, words)).status, 200);
  // What differs between two calls is only what is new each time: the number of the request and the credential itself.
  const alike = (frame: Handed) => ({ ...frame, op: { ...frame.op, request: null }, mcpDelegation: { given: typeof frame.mcpDelegation?.token === 'string' } });
  const [fromMacbook, fromWindows] = host.handed('send').slice(-2).map(alike);
  assert.deepEqual(fromWindows, fromMacbook, 'Hub 转给宿主的活，从哪台电脑说都一样');
  assert.equal(fromWindows?.mcpDelegation.given, true, '这个版本的 Hub 没有给宿主一个替他调用 Hub 的凭据');
  const readOnMacbook = await history(story, macbook.token, conversation, 0);
  const readOnWindows = await history(story, windows.token, conversation, 0);
  assert.equal(readOnWindows.status, 200, readOnWindows.text);
  assert.deepEqual(readOnWindows.body.messages, readOnMacbook.body.messages, '两台电脑读回的是同一个会话');
});

// The other half of S18-3: a file he sent the bot with a request on the MacBook (a mind map, for example) can also be read from Windows. The file is in his own space on the Hub, not on one computer: it can be downloaded from any computer, byte for byte,
// and nobody else can download it. Files the bot delivers are already asserted (S17-7 and the case above).
test('S18-3 在 MacBook 上随请求发给机器人的文件，换到 Windows 上也下载得到，内容一字不差；别的成员和管理员下载不到', SLOW, async (t) => {
  const { story } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows-10', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, macbook.token);
  const bytes = Buffer.from('synthetic mind map the member handed to the bot on the MacBook');
  const put = await putFile(story, macbook.token, bytes);
  assert.equal(put.status, 200, put.answer.text);
  const asked = await sendWithFiles(story, macbook.token, conversation, '帮我编译这张脑图', [{ sha256: put.sha256, size: bytes.length, name: 'login.xmind' }]);
  assert.equal(asked.status, 200, asked.text);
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

/** One member with two computers, a conversation with words in it and a file in his space; every later step starts from this. */
async function twoComputersWithWork(story: StoryHub, host: BotHost) {
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const { macbook, windows: lost } = await twoComputers(story, member);
  const conversation = await conversationOn(story, macbook.token);
  assert.equal((await send(story, macbook.token, conversation, '断开之前说的话')).status, 200);
  const file = await putFile(story, macbook.token, Buffer.from('synthetic file kept in his space'));
  assert.equal(file.status, 200, file.answer.text);
  assert.ok(host.messagesOf(member.user.id).length >= 2);
  return { member, macbook, lost, conversation, sha256: file.sha256 };
}

/** What must hold after one of his computers is disconnected: it is out, the other is not, and the conversation and the file are still there. */
async function expectDisconnected(story: StoryHub, host: BotHost, work: Awaited<ReturnType<typeof twoComputersWithWork>>): Promise<void> {
  const { macbook, lost, conversation, sha256 } = work;
  assert.equal((await discover(story, lost.token)).status, 401, '断开的那台电脑用机器人，得到 401');
  assert.equal(await mcpAccepts(story, lost.token), false, '断开的那台电脑调用 Hub 的工具，也不再被接受');
  assert.equal((await discover(story, macbook.token)).status, 200, '别的电脑不受影响');
  assert.equal(await mcpAccepts(story, macbook.token), true);
  const kept = await history(story, macbook.token, conversation, 0);
  assert.equal(kept.status, 200, kept.text);
  assert.ok(kept.body.messages.some((message: { text: string }) => message.text === '断开之前说的话'), '会话还在 Hub 上：' + kept.text);
  assert.equal(host.messagesOf(work.member.user.id).length, kept.body.messages.length);
  const file = await getFile(story, macbook.token, sha256);
  assert.equal(file.status, 200, '他空间里的文件还在');
}

test('S18-4 一台电脑不用了：它的登录被断开（管理员用 circle-hub token revoke）以后，那台电脑的令牌立刻失效，别的电脑不受影响，会话和文件都还在（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const work = await twoComputersWithWork(story, host);
  const revoked = await story.circleHub(['token', 'revoke', await tokenIdOf(story, work.member, work.lost)]);
  assert.equal(revoked.code, 0, revoked.text);
  await expectDisconnected(story, host, work);
});

test('S18-4 一台电脑丢了：他自己在 Hub 网页的设置页「我的客户端」上断开它，那台电脑立刻用不了，别的电脑不受影响，会话和文件都还在', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const work = await twoComputersWithWork(story, host);
  const web = await story.console(work.member);
  const mine = await myClients(web);
  const control = disconnectControl(mine.html, work.lost.name, await tokenIdOf(story, work.member, work.lost));
  assert.ok(control, '成员自己的「我的客户端」里，每台电脑要有「断开」按钮：今天每一行写的是「由管理员断开」。页面上写的是：' + mine.text.slice(mine.text.indexOf('我的客户端'), mine.text.indexOf('我的客户端') + 400));
  const done = await submit(web, control, {});
  assert.ok([200, 303].includes(done.status), '断开的请求要成功，实际 ' + done.status);
  await expectDisconnected(story, host, work);
});

test('S18-4 他只能断开自己的电脑：别的成员拿甲页面上的断开按钮的内容提交，被拒绝，甲的电脑不受影响', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const work = await twoComputersWithWork(story, host);
  const other = await story.member(B);
  const control = disconnectControl((await myClients(await story.console(work.member))).html, work.lost.name, await tokenIdOf(story, work.member, work.lost));
  assert.ok(control, '先要有这个按钮：成员自己的「我的客户端」里，每台电脑要有「断开」按钮');
  const otherWeb = await story.console(other);
  const csrf = formsOf((await myClients(otherWeb)).html).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  await submit(otherWeb, control, { csrf });
  assert.equal((await discover(story, work.lost.token)).status, 200, '乙提交了甲的断开按钮以后，甲的电脑没有被断开');
  assert.equal(await mcpAccepts(story, work.lost.token), true);
});

// ------------------------------------------------------------------------------------------------------------------ S18-5

// S18-5 There are many sessions.
// Target: they can be found by time and by mind map.
// Today (does not hold): there is no session list and no search. The window shows only the current session.
// Sessions on the Hub are encrypted. The Hub cannot see the words inside, or the mind map's name. When a computer syncs a session it writes the time beside it, and a mark for the mind map (a string computed from the mind map's name with his key;
// the same mind map is always the same string). To find one, the computer computes the mark the same way and asks the Hub. In the test below there are more than a hundred sessions, one a day, and several used the same mind map.

/** A member with a computer and 120 sessions, one a day from 2026-06-01 at noon (UTC); the 4th, 58th and 102nd were made on one mind map, the 9th and 58th on another. */
async function manySessions(story: StoryHub, member: TestUser) {
  const key = memberKey(member.user.id);
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  await needDoor(story, computer.token, 'sessions');
  const login = [3, 57, 101];
  const pay = [8, 57];
  const day = (index: number): Date => new Date(Date.UTC(2026, 5, 1 + index, 12));
  const made: Array<ReturnType<typeof makeSession>> = [];
  for (let index = 0; index < 120; index++) {
    const mindmaps = [...(login.includes(index) ? ['登录模块'] : []), ...(pay.includes(index) ? ['支付模块'] : [])];
    made.push(makeSession(key, member, { origin: index % 4 === 0 ? 'bot' : 'local', device: computer.name, mindmaps, at: day(index).toISOString() }));
  }
  for (const one of made) {
    const synced = await syncSession(story, computer.token, one);
    assert.equal(synced.status, 200, synced.text);
  }
  const idsAt = (...indexes: number[]): string[] => indexes.map((index) => made[index]!.entry.sessionId).sort();
  return { key, computer, made, day, idsAt };
}

/** The first moment of a day, and the last moment of a day, as the time filters of the list take them. */
const startOf = (date: Date): string => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())).toISOString();
const endOf = (date: Date): string => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999)).toISOString();

test('S18-5 会话很多时，他能按时间找到要的那一个：只列出这段时间里的会话，这段时间之外的不在其中', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const many = await manySessions(story, member);
  const window = await listSessions(story, many.computer.token, { from: startOf(many.day(10)), to: endOf(many.day(14)) });
  assert.equal(window.status, 200, window.text);
  assert.deepEqual([...idsOf(window)].sort(), many.idsAt(10, 11, 12, 13, 14), '这五天里的五个会话在，这五天之外的一百一十五个都不在');
  const from = await listSessions(story, many.computer.token, { from: startOf(many.day(110)) });
  assert.deepEqual([...idsOf(from)].sort(), many.idsAt(...Array.from({ length: 10 }, (_, index) => 110 + index)), '只写从哪天起：这一天以后的十个会话，更早的都不在');
  const until = await listSessions(story, many.computer.token, { to: endOf(many.day(2)) });
  assert.deepEqual([...idsOf(until)].sort(), many.idsAt(0, 1, 2), '只写到哪天止：这一天以前的三个会话，更晚的都不在');
  const nothing = await listSessions(story, many.computer.token, { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T23:59:59.999Z' });
  assert.equal(nothing.status, 200, nothing.text);
  assert.deepEqual(idsOf(nothing), [], '这段时间里没有会话，就什么也不列');
});

test('S18-5 会话很多时，他能按时间和脑图找到要的那一个：按脑图找，只列出做过这张脑图的会话；时间和脑图一起用，只剩两个条件都满足的', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const many = await manySessions(story, member);
  const tag = (name: string): string => blindTagOf(many.key, name);
  const login = await listSessions(story, many.computer.token, { mindmap_tag: tag('登录模块') });
  assert.equal(login.status, 200, login.text);
  assert.deepEqual([...idsOf(login)].sort(), many.idsAt(3, 57, 101), '做过「登录模块」的三个会话在，别的都不在');
  const pay = await listSessions(story, many.computer.token, { mindmap_tag: tag('支付模块') });
  assert.deepEqual([...idsOf(pay)].sort(), many.idsAt(8, 57), '做过「支付模块」的两个会话在，别的都不在');
  const both = await listSessions(story, many.computer.token, { mindmap_tag: tag('登录模块'), from: startOf(many.day(50)), to: endOf(many.day(60)) });
  assert.deepEqual(idsOf(both), many.idsAt(57), '这张脑图，又在这段时间里：只剩一个');
  const never = await listSessions(story, many.computer.token, { mindmap_tag: tag('从没做过的脑图') });
  assert.equal(never.status, 200, never.text);
  assert.deepEqual(idsOf(never), [], '没做过的脑图，就什么也不列');
});

test('S18-5 他找到的只会是他自己的会话：别的成员和管理员有同一时间、同一张脑图的会话，也不会出现在他的结果里', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  const keyOf = (user: TestUser) => memberKey(user.user.id);
  const sameTag = blindTagOf(keyOf(a), '登录模块');
  const onTheSameDay = '2026-10-15T09:00:00Z';
  const people = [
    { who: '甲', token: (await signedInComputer(story, a, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' })).token, owner: a },
    { who: '乙', token: (await signedInComputer(story, b, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' })).token, owner: b },
    { who: '管理员', token: story.admin.token, owner: story.admin },
  ];
  await needDoor(story, people[0]!.token, 'sessions');
  const mine = new Map<string, string>();
  for (const person of people) {
    // Every one of them has a session of the very same time and with the very same tag; the Hub must not mix them up.
    const made = makeSession(keyOf(person.owner), person.owner, { origin: 'local', device: 'synthetic-macbook', tags: [sameTag], at: onTheSameDay });
    assert.equal((await syncSession(story, person.token, made)).status, 200);
    mine.set(person.who, made.entry.sessionId);
  }
  for (const person of people) {
    const found = await listSessions(story, person.token, { mindmap_tag: sameTag, from: '2026-10-15T00:00:00.000Z', to: '2026-10-15T23:59:59.999Z' });
    assert.equal(found.status, 200, found.text);
    assert.deepEqual(idsOf(found), [mine.get(person.who)], person.who + ' 找到的只有他自己的那一个');
  }
});

// ------------------------------------------------------------------------------------------------------------------ S18-6

// S18-6 He wants a colleague to see the session of one compile.
// Target: by default only he can see it, and an administrator cannot either. He can share it with a colleague.
// Today (does not hold): today only the person himself can see a bot session. An administrator has no way to open it, and it cannot be shared.

test('S18-6 成员的机器人会话，管理员读不到：管理员用自己的令牌按成员的会话编号读、发、停，都得到不存在；会话和文件都没有被动过（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  assert.equal((await send(story, member.token, conversation, '只有他自己知道的话')).status, 200);
  const file = await putFile(story, member.token, Buffer.from('synthetic file only he may read'));
  const before = JSON.stringify(host.messagesOf(member.user.id));
  for (const attempt of [
    await history(story, story.admin.token, conversation, 0),
    await send(story, story.admin.token, conversation, '管理员想说的话'),
    await stop(story, story.admin.token, conversation),
  ]) {
    assert.equal(attempt.status, 404, attempt.text);
    assert.equal(attempt.body?.code, 'BOT_NOT_FOUND');
  }
  assert.equal((await getFile(story, story.admin.token, file.sha256)).status, 404, '管理员也下载不到他的文件');
  assert.equal(JSON.stringify(host.messagesOf(member.user.id)), before, '会话没有被动过');
  const aimed = host.calls().filter((frame) => frame.op.conversation === conversation && frame.owner !== member.user.id);
  assert.equal(aimed.length, 3, '管理员冲着成员的会话编号来了三次（读、发、停）');
  assert.ok(aimed.every((frame) => frame.owner === story.admin.user.id), 'Hub 转给宿主的是管理员自己的身份，不是成员的：管理员借不到成员的会话');
});

test('S18-6 管理员的各个页面、各条命令的输出、Hub 的日志和记录里，都没有成员对机器人说过的话和机器人给他的回答（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  const phrase = 'synthetic-private-words-' + member.user.id.slice(-8);
  assert.equal((await send(story, member.token, conversation, phrase)).status, 200);
  const admin = await story.console();
  // The control: what the member reads of his own conversation has the words, and the scan must find them there.
  const control = '【对照】成员自己读到的会话';
  const named = {
    '管理员看成员的页面': (await admin.get('/console/team/' + member.user.id)).body,
    '管理员看任务列表': (await admin.get('/console/runs')).body,
    [control]: (await history(story, member.token, conversation, 0)).text,
  };
  assert.deepEqual(await whereItAppears(story, phrase, { named }), [control], '成员说的话（和机器人回答里的同一句）只在他自己读到的会话里，不能出现在管理员能看到的任何地方');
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

test('S18-6 他把某一次编译的会话分享给同事，同事看得到：同事读得到分享给他的这一个会话，他的别的会话同事读不到', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const colleague = await story.member(B);
  const mine = await compileSessions(story, member);
  await needDoor(story, mine.macbook.token, 'shares');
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
  assert.deepEqual(idsOf(await listSessions(story, colleague.token)), [], '分享只给了这一个会话：同事自己的会话列表里没有他的会话');
  for (const made of [mine.compile, mine.other]) {
    assert.equal((await readSession(story, colleague.token, made.entry.sessionId)).status, 404, '同事读不到他的会话原件：' + made.entry.sessionId);
  }
});

test('S18-6 没分享的同事和管理员仍然看不到分享的会话：从分享列表、按编号读、会话原件，哪个入口都没有', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const colleague = await story.member(B);
  const stranger = await story.member(C);
  const mine = await compileSessions(story, member);
  await needDoor(story, mine.macbook.token, 'shares');
  const shared = await shareSession(story, mine.macbook.token, {
    shareId: 'share-compile-login', sourceSessionId: mine.compile.entry.sessionId, audience: 'user', recipient: colleague.user.id,
    title: '登录模块的编译会话', messages: [...WHAT_HE_SHARES],
  });
  assert.equal(shared.status, 200, shared.text);
  assert.equal((await readShare(story, colleague.token, 'share-compile-login')).status, 200, '起点：点名的同事读得到');
  for (const [who, token] of [['没分享的同事', stranger.token], ['管理员', story.admin.token]] as const) {
    assert.deepEqual(shareIdsOf(await listShares(story, token)), [], who + '的分享列表里没有这一个');
    const read = await readShare(story, token, 'share-compile-login');
    assert.equal(read.status, 404, who + '按编号读分享：' + read.text);
    assert.deepEqual(idsOf(await listSessions(story, token)), [], who + '的会话列表里没有他的会话');
    for (const made of [mine.compile, mine.other]) {
      assert.equal((await readSession(story, token, made.entry.sessionId)).status, 404, who + '读不到会话原件 ' + made.entry.sessionId);
    }
  }
  // The pages, the output of the commands, the log and the records the administrator reads (and the third member's pages) do not hold what he shared either.
  const control = '【对照】同事读到的分享';
  const named = { [control]: (await readShare(story, colleague.token, 'share-compile-login')).text };
  assert.deepEqual(await whereItAppears(story, WHAT_HE_SHARES[1].text, { members: [stranger], named }), [control], '分享的话，只在点名的同事读到的分享里');
});

test('S18-6 他收回分享以后，同事也看不到：分享的会话读不到了，他自己的会话还在', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const colleague = await story.member(B);
  const mine = await compileSessions(story, member);
  await needDoor(story, mine.macbook.token, 'shares');
  const shared = await shareSession(story, mine.macbook.token, {
    shareId: 'share-compile-login', sourceSessionId: mine.compile.entry.sessionId, audience: 'user', recipient: colleague.user.id,
    title: '登录模块的编译会话', messages: [...WHAT_HE_SHARES],
  });
  assert.equal(shared.status, 200, shared.text);
  assert.equal((await readShare(story, colleague.token, 'share-compile-login')).status, 200, '起点：分享着的时候同事读得到');
  const taken = await takeBackShare(story, mine.macbook.token, 'share-compile-login');
  assert.equal(taken.status, 200, '他收回分享：' + taken.text);
  assert.equal((await readShare(story, colleague.token, 'share-compile-login')).status, 404, '收回以后，同事按编号读不到了');
  assert.deepEqual(shareIdsOf(await listShares(story, colleague.token)), [], '收回以后，同事的分享列表里没有了');
  const own = await readSession(story, mine.macbook.token, mine.compile.entry.sessionId);
  assert.equal(own.status, 200, '他自己的会话还在：' + own.text);
  assert.deepEqual(own.body.session, mine.compile.entry);
});

test('S18-6 分享给同事看，同事改不了：同事想收回这个分享，或者用同一个编号覆盖它，都被拒绝，分享没有变', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const colleague = await story.member(B);
  const mine = await compileSessions(story, member);
  await needDoor(story, mine.macbook.token, 'shares');
  const shared = await shareSession(story, mine.macbook.token, {
    shareId: 'share-compile-login', sourceSessionId: mine.compile.entry.sessionId, audience: 'user', recipient: colleague.user.id,
    title: '登录模块的编译会话', messages: [...WHAT_HE_SHARES],
  });
  assert.equal(shared.status, 200, shared.text);
  const taken = await takeBackShare(story, colleague.token, 'share-compile-login');
  assert.ok(taken.status >= 400 && taken.status < 500, '同事收回别人的分享，被拒绝：' + taken.status + ' ' + taken.text);
  const replaced = await shareSession(story, colleague.token, {
    shareId: 'share-compile-login', sourceSessionId: 'session-forged', audience: 'user', recipient: member.user.id,
    title: '同事想改成的样子', messages: [{ role: 'assistant', text: '同事改过的话' }],
  });
  assert.ok(replaced.status >= 400 && replaced.status < 500, '同事用同一个编号覆盖，被拒绝：' + replaced.status + ' ' + replaced.text);
  for (const [who, token] of [['他自己', mine.macbook.token], ['同事', colleague.token]] as const) {
    const read = await readShare(story, token, 'share-compile-login');
    assert.equal(read.status, 200, who + '还读得到：' + read.text);
    assert.deepEqual(read.body.share.messages, WHAT_HE_SHARES, who + '读到的还是他分享的那些话');
  }
});

test('S18-6 他不能冒别人的名义分享，也不能分享给不存在的人：被拒绝，别人名下没有多出分享', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const colleague = await story.member(B);
  const mine = await compileSessions(story, member);
  await needDoor(story, mine.macbook.token, 'shares');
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
});

test('S18-6 默认只有他自己能看，管理员也看不到：别的成员和管理员用各自的令牌，从每个入口都读不到他还没分享的会话，写、删同一个编号也动不了它', SLOW, async (t) => {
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
  for (const [who, token, owner] of [['别的成员', other.token, other], ['管理员', story.admin.token, story.admin]] as const) {
    assert.deepEqual(idsOf(await listSessions(story, token)), [], who + '的会话列表里没有他的会话');
    assert.deepEqual(idsOf(await listSessions(story, token, { mindmap_tag: tag })), [], who + '按他的脑图标记找，也找不到');
    for (const made of [mine.compile, mine.other]) {
      assert.equal((await readSession(story, token, made.entry.sessionId)).status, 404, who + '按编号读他的会话 ' + made.entry.sessionId);
      assert.equal((await deleteSession(story, token, made.entry.sessionId)).status, 404, who + '想删他的会话 ' + made.entry.sessionId);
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
  assert.deepEqual(idsOf(await listSessions(story, mine.macbook.token)).sort(), [mine.compile.entry.sessionId, mine.other.entry.sessionId].sort(), '他的会话一个也没少');
  // Every place the administrator can read: his pages, the output of his commands, the Hub's log and records. What is there to find is the number
  // of the session and the tag of the mind map; the control is what he himself reads.
  const control = '【对照】成员自己读到的会话列表';
  const named = { [control]: JSON.stringify((await listSessions(story, mine.macbook.token)).body) };
  assert.deepEqual(await whereItAppears(story, mine.compile.entry.sessionId, { named }), [control], '会话的编号只在他自己读到的列表里');
  assert.deepEqual(await whereItAppears(story, tag, { named }), [control], '脑图的标记只在他自己读到的列表里');
});

// ------------------------------------------------------------------------------------------------------------------ S18-7

// S18-7 192.0.2.90 stops or is upgraded.
// Target: the bot cannot be used during that time. After it returns, the sessions are all there, and a compile that had not finished continues. (the physical environment)
// Today (partial): on a restart, a queued message is not carried out, and one notice is left.
// The bot host is a Circle process. What the Hub side can write is what the member gets while the host is away, and what is still there when the host comes back. The physical environment of the machine (a stop, an upgrade) cannot be written here.

test('S18-7 宿主停了（192.0.2.90 停机或升级）：成员用机器人得到「暂时不可用」，说明要管理员检查；Hub 本身照常，工具调用和网页不受影响（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  await host.stop();
  for (const [what, answer] of [['发话', await send(story, member.token, conversation, '宿主停着的时候说的话')], ['打开', await discover(story, member.token)]] as const) {
    assert.equal(answer.status, 503, what + '：' + answer.text);
    assert.deepEqual(lacks(answer.said, { '说明现在用不了': /暂时不可用|不可用/, '要管理员检查': /管理员/ }), [], what + '：回答没有说明这些事实。成员看到的回答：\n' + answer.said);
  }
  const circle = await story.mcp(member);
  assert.equal((await circle.call('list_task_packs', {})).isError, false, '宿主停着的时候，Hub 的工具照常');
  assert.equal((await (await story.console(member)).get('/console/settings')).status, 200, '网页照常');
});

test('S18-7 宿主恢复以后：会话都在，成员用原来的登录接着用，不用重新登录，停机期间没发出去的话没有悄悄补发（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const conversation = await conversationOn(story, computer.token);
  assert.equal((await send(story, computer.token, conversation, '停机之前说的话')).status, 200);
  await host.stop();
  assert.equal((await send(story, computer.token, conversation, '停机期间说的话')).status, 503);
  await host.start();
  const back = await history(story, computer.token, conversation, 0);
  assert.equal(back.status, 200, back.text);
  const texts = back.body.messages.map((message: { text: string }) => message.text);
  assert.ok(texts.includes('停机之前说的话'), '会话都在：' + back.text);
  assert.ok(!texts.includes('停机期间说的话'), '停机期间那句没有送到，也不会被悄悄补上，要他自己重发');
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

/** The bot, on manual, stopped to ask whether it may run a command, and the machine (the Hub and the bot host) went down while it waited. */
async function downWhileTheBotAsks(t: Parameters<typeof openSessionHub>[0]) {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' });
  for (const capability of ['mode_switch', 'queue_status', 'decide'] as const) await needCapability(story, macbook.token, capability);
  const conversation = await conversationOn(story, macbook.token);
  const manual = await setApprovalMode(story, macbook.token, conversation, 'manual');
  assert.equal(manual.status, 200, manual.text);
  host.mustAsk(member.user.id, { interactionId: QUESTION, command: COMMAND });
  const started = await send(story, macbook.token, conversation, '帮我编译这张脑图');
  assert.equal(started.status, 200, started.text);
  assert.equal(host.pending(member.user.id)?.interactionId, QUESTION, '起点：机器人停下来问他，在等他回答');
  await host.stop();
  await stopHub(story);
  return { story, host, member, macbook, windows, conversation, comeBack: () => startHub(t, story) };
}

test('S18-7 192.0.2.90 停机或升级以后，没编完的编译还在：停机前机器人在等他回答，Hub 重新启动以后，宿主还没回来，Hub 仍然记着这件事，没有悄悄丢掉', SLOW, async (t) => {
  const down = await downWhileTheBotAsks(t);
  const back = await down.comeBack();
  const asked = await botState(back, down.windows.token, down.conversation);
  assert.equal(asked.status, 200, '宿主还没回来，他在另一台电脑上问这个会话的状态：' + asked.text);
  assert.ok(asked.text.includes(QUESTION), 'Hub 仍然记着机器人在等他回答哪一件事：' + asked.text);
});

test('S18-7 192.0.2.90 停机或升级以后，没编完的编译接着编：宿主回来以后，他在另一台电脑上回答，机器人收到他的回答，接着做停机时等着的那件事', SLOW, async (t) => {
  const down = await downWhileTheBotAsks(t);
  const back = await down.comeBack();
  await down.host.start();
  assert.deepEqual(down.host.ran(down.member.user.id), [], '起点：回答之前，机器人没有做');
  const decided = await answerBot(back, down.windows.token, down.conversation, QUESTION, 'allow_once');
  assert.equal(decided.status, 200, '他在另一台电脑上回答：' + decided.text);
  const handed = down.host.handed('decide').at(-1);
  assert.equal(handed?.owner, down.member.user.id, '转给宿主的回答是他本人的');
  assert.equal(handed?.op.interactionId, QUESTION, '回答的是停机时等着的那件事');
  assert.deepEqual(down.host.ran(down.member.user.id), [COMMAND], '机器人收到他的回答，接着做了');
});

// The other half of S18-7: what the bot was waiting for him to answer at the stop is not necessarily his current session. He may have opened a new session since. After recovery, "a compile that had not finished continues" means the matter in the session that was waiting for his answer.
test('S18-7 停机时在等他回答的是以前的一个会话，不是当前这个：Hub 重新启动、宿主回来以后，他在另一台电脑上回答那个会话里的事，机器人接着做那一件，当前这个会话不受影响', SLOW, async (t) => {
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

// ------------------------------------------------------------------------------------------------------------------ S18-8

// S18-8 The last compile was local Circle on a MacBook, not the bot.
// Target: it syncs to the Hub the same way. On Windows the whole session can be seen, and whether the work can continue is decided by Circle's own model on Windows.
// Today (does not hold): a local session exists only on his own computer and does not sync.
// What the Hub side can write: a session local Circle made on the MacBook syncs to the Hub after encryption, recorded under his name. He signs in on Windows and reads the whole session. The Hub does not decide for the model on Windows
// (sync and reading do not go through the bot host, and the Hub does not call a model). As with a bot session, by default only he can see it, and an administrator sees only the administrator's own. What the Hub side cannot write:
// whether Circle's own model on Windows can continue after it has read this session.

test('S18-8 在 MacBook 上用本地 Circle 编的会话也同步到 Hub，在 Windows 上看得到完整的会话：全部本地会话都在，包括接着做了以后又同步的和很长的那一个，每个会话的记录完整', SLOW, async (t) => {
  const { story } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const key = memberKey(member.user.id);
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows-10', { scope: 'bot', consent: 'tick-if-asked' });
  await needDoor(story, macbook.token, 'sessions');
  const finished = makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-20T09:00:00Z' });
  const interrupted = makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['支付模块'], at: '2026-11-21T09:00:00Z', extraMessages: 3 });
  const long = makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['登录模块', '支付模块'], at: '2026-11-22T09:00:00Z', extraMessages: 40, paddingBytes: 900_000 });
  const first = makeSession(key, member, { id: 'session-continued', origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-23T09:00:00Z', seq: 1 });
  const continued = makeSession(key, member, { id: 'session-continued', origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-23T11:00:00Z', seq: 2, extraMessages: 6 });
  for (const made of [finished, interrupted, long, first, continued]) {
    const synced = await syncSession(story, macbook.token, made);
    assert.equal(synced.status, 200, 'MacBook 把本地会话同步到 Hub：' + synced.text);
  }
  const listed = await listSessions(story, windows.token);
  assert.equal(listed.status, 200, listed.text);
  assert.deepEqual([...idsOf(listed)].sort(), [finished, interrupted, long, continued].map((made) => made.entry.sessionId).sort(), 'Windows 上看到他全部的本地会话；接着做的那个只有一份，不是两份');
  for (const made of [finished, interrupted, long, continued]) {
    const read = await readSession(story, windows.token, made.entry.sessionId);
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(read.body.session, made.entry, 'Windows 上读到的，和 MacBook 同步上来的最新一份一模一样：' + made.entry.sessionId);
    assert.deepEqual(unseal(key, read.body.session.ciphertextEnvelope), made.plain, '解密以后，完整的会话都在：' + made.entry.sessionId);
  }
  assert.equal(unseal(key, (await readSession(story, windows.token, 'session-continued')).body.session.ciphertextEnvelope).messages.length, continued.plain.messages.length, '接着做了以后，Windows 上读到的是接着做完的整个会话');
});

test('S18-8 本地会话同步和读取的时候，Hub 不替 Windows 上的大模型做决定：没有经过机器人宿主，Hub 也没有调用模型', SLOW, async (t) => {
  const { story, host } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const key = memberKey(member.user.id);
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const windows = await signedInComputer(story, member, 'synthetic-windows-10', { scope: 'bot', consent: 'tick-if-asked' });
  await needDoor(story, macbook.token, 'sessions');
  const made = makeSession(key, member, { origin: 'local', device: macbook.name, mindmaps: ['登录模块'], at: '2026-11-20T09:00:00Z' });
  const framesBefore = host.calls().length;
  assert.equal((await syncSession(story, macbook.token, made)).status, 200);
  assert.equal((await listSessions(story, windows.token)).status, 200);
  assert.equal((await readSession(story, windows.token, made.entry.sessionId)).status, 200);
  assert.equal(host.calls().length, framesBefore, '同步和读取，都没有转给机器人宿主（宿主是调用大模型的地方）');
});

test('S18-8 同步上来的本地会话记在他自己名下，和机器人的会话一样默认只有他本人能看，管理员也看不到：管理员只看得到管理员自己的会话', SLOW, async (t) => {
  const { story } = await openSessionHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  const people = [
    { who: '甲', owner: member, token: (await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' })).token },
    { who: '乙', owner: other, token: (await signedInComputer(story, other, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' })).token },
    { who: '管理员', owner: story.admin, token: story.admin.token },
  ];
  await needDoor(story, people[0]!.token, 'sessions');
  const own = new Map<string, ReturnType<typeof makeSession>>();
  for (const person of people) {
    const made = makeSession(memberKey(person.owner.user.id), person.owner, { origin: 'local', device: 'synthetic-macbook', mindmaps: ['登录模块'], at: '2026-11-20T09:00:00Z', words: 'private-words-of-' + person.who });
    assert.equal((await syncSession(story, person.token, made)).status, 200, person.who + ' 同步本地会话');
    own.set(person.who, made);
  }
  for (const person of people) {
    const listed = await listSessions(story, person.token);
    assert.deepEqual(idsOf(listed), [own.get(person.who)!.entry.sessionId], person.who + ' 的列表里只有他自己的会话');
    for (const [who, made] of own) {
      if (who === person.who) continue;
      assert.equal((await readSession(story, person.token, made.entry.sessionId)).status, 404, person.who + ' 读不到 ' + who + ' 的会话');
    }
  }
  const control = '【对照】甲自己读到的会话列表';
  const named = { [control]: JSON.stringify((await listSessions(story, people[0]!.token)).body) };
  const id = own.get('甲')!.entry.sessionId;
  assert.deepEqual(await whereItAppears(story, id, { named }), [control], '甲的会话编号，管理员能看到的任何地方都没有');
});
