// Step 16, the bot is switched on for a member: who may use the bot of a Hub, whose model it speaks with, and where each member's
// own space is. Written from the owner's target page, not from the code, and only through the doors a person or a client has:
// the member door POST /api/bot/v1 (and its files) that Circle's page "我的机器人" calls, the standard authorization a computer signs in
// with, the console's pages and forms, and the "circle-hub" commands the administrator runs. The bot host that lives on the Hub's
// machine (Circle's side) is a stand-in on the private socket (support/bot.ts); no model is ever called. Names and addresses are
// invented (loopback and 192.0.2.0/24).
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal and
// fail until it is built. The goal differs from today in three places, and the tests follow the goal: the administrator, not the
// member on each computer, decides who uses the bot (the "Bot 管理" page); the bot's rights are exactly the member's own; a
// conversation is the member's own, the administrator included in "nobody else".
//
// Not written here, because they live outside the Hub: S16-5's terminal version has no entry for the bot in Circle's own window
// (Circle's side); the Hub's side of it, that a terminal's sign-in is as good as a desktop's, is written.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-16-bot-enable.test.ts
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  BOT_MODEL, botManagementPage, conversationOn, discover, enableBot, formsOf, getFile, history, linkNamed, newModelKey, openBotHub, pageText,
  putFile, saveModelOnConsole, send, signedInComputer, signedInTerminal, stop, submit, whereItAppears,
} from './support/bot.ts';
import {
  disableMember, enableMember, enableOnly, inboxOf, isFolder, lieWithin, memberRow, openWorkHub, rowButton, rowSays, scopeChoice, sendWithFiles,
  tryEnablingAsMember,
} from './support/bot-work.ts';
import { lacks } from './support/story-hub.ts';

const SLOW = { timeout: 120_000 } as const;
const A = 'synthetic-member-a';
const B = 'synthetic-member-b';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/** What a member must be told when the bot is not switched on for him: that it is not, and that the administrator does it on the "Bot 管理" page. */
const NOT_ENABLED = { '说明还没有启用': /尚未.{0,6}启用|还没.{0,6}启用|没有.{0,6}启用|未启用/, '说明要管理员处理': /管理员/, '点名“Bot 管理”页': /Bot 管理/ };

// ------------------------------------------------------------------------------------------------------------------ S16-1

// S16-1 The administrator has not enabled the bot for him.
// Target: Circle says there is no bot yet, and that the administrator enables it for him on the Hub's 「Bot 管理」 page. (authorization)
// Today (holds): the 「我的机器人」 page shows it stopped, and says to ask a Hub administrator to enable it.

test('S16-1 管理员还没有给他启用机器人：他从哪里打开、发话都得到还没有启用（503），写明要管理员在“Bot 管理”页启用，他的话不转给机器人；他自己启用不了（授权）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'never' });
  for (const [what, answer] of [
    ['发话', await send(story, member.token, randomUUID(), '你好')],
    ['打开机器人', await discover(story, member.token)],
    ['从登录过的电脑打开机器人', await discover(story, computer.token)],
  ] as const) {
    assert.equal(answer.status, 503, what + '：' + answer.text);
    assert.equal(answer.body?.code, 'BOT_DISABLED', what);
    assert.deepEqual(lacks(answer.said, NOT_ENABLED), [], what + '：回答没有说明这些事实。成员看到的回答：\n' + answer.said);
    assert.doesNotMatch(answer.said, /重新登录/, what + '：还没启用的时候，重新登录没有用，不能让他去重新登录');
  }
  assert.equal(host.calls('send').length, 0, '没有启用的时候，他的话不转给机器人');

  const web = await story.console(member);
  const csrf = formsOf((await web.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const form = await web.post('/console/admin/do/bot-set', { csrf, ...BOT_MODEL, value: 'synthetic-member-attempt-key' });
  assert.ok([403, 404].includes(form.status), `成员提交保存模型连接的表单要被拒绝，实际 ${form.status}`);
  const command = await story.circleHub(['bot', 'set'], { token: member.token, secrets: { 'bot-model': JSON.stringify({ ...BOT_MODEL, key: 'synthetic-member-attempt-key' }) } });
  assert.notEqual(command.code, 0, command.text);
  assert.match(command.text, /管理员/, '拒绝的话要说明这是管理员的事');
  const answer = await send(story, member.token, randomUUID(), '你好');
  assert.equal(answer.body?.code, 'BOT_DISABLED', '被拒绝以后机器人仍然没有启用：' + answer.text);
});

// The other half of S16-1: enable it for only some members. The administrator chooses them on the “Bot 管理” page (the form, or `circle-hub bot scope selected` plus
// `circle-hub bot member-enable`). Only those members have a bot. The first case does it by command, the second by the forms of the page.

test('S16-1 管理员用命令只给用户甲启用：甲能用，乙不能，写明还没有给他启用，乙自己也启用不了（授权）；再给乙启用，乙马上能用；取消甲以后，甲的下一句话被拒绝，乙不受影响', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a]);
  const mine = await conversationOn(story, a.token);
  const said = await send(story, a.token, mine, '你好');
  assert.equal(said.status, 200, said.text);
  assert.deepEqual(host.calls('send').map((frame) => frame.owner), [a.user.id], '话送到了甲自己的机器人');

  // B has none: not with his token, not with a sign-in that asked for the bot and agreed to it, and he cannot switch it on himself.
  const computer = await signedInComputer(story, b, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  for (const [what, answer] of [
    ['乙打开机器人', await discover(story, b.token)],
    ['乙发话', await send(story, b.token, randomUUID(), '你好')],
    ['乙从登录时勾选了同意的电脑打开机器人', await discover(story, computer.token)],
    ['乙从登录时勾选了同意的电脑发话', await send(story, computer.token, randomUUID(), '你好')],
  ] as const) {
    assert.equal(answer.status, 503, what + '：' + answer.text);
    assert.deepEqual(lacks(answer.said, NOT_ENABLED), [], what + '，回答没有说明这些事实。乙看到的回答：\n' + answer.said);
  }
  const { command, form, scope } = await tryEnablingAsMember(story, b);
  assert.notEqual(command.code, 0, '成员运行启用的命令要被拒绝：' + command.text);
  assert.match(command.text, /管理员/, '拒绝的话要说明这是管理员的事');
  assert.ok([403, 404].includes(form.status), '成员提交启用的表单要被拒绝，实际 ' + form.status);
  assert.ok([403, 404].includes(scope.status), '成员提交改范围的表单也要被拒绝，实际 ' + scope.status);
  const refused = await send(story, b.token, randomUUID(), '你好');
  assert.equal(refused.status, 503, '被拒绝以后乙仍然没有机器人：' + refused.text);
  assert.deepEqual(host.calls('send').map((frame) => frame.owner), [a.user.id], '乙的话一句也没有送到机器人');
  assert.equal((await discover(story, a.token)).status, 200, '甲不受影响');

  await enableMember(story, b);
  const theirs = await conversationOn(story, b.token);
  const now = await send(story, b.token, theirs, '我也能用了');
  assert.equal(now.status, 200, '启用以后乙马上能用：' + now.text);
  assert.ok(host.calls('send').some((frame) => frame.owner === b.user.id), '乙的话送到了乙自己的机器人');
  assert.equal((await send(story, a.token, mine, '取消之前')).status, 200, '甲不受影响');

  await disableMember(story, a);
  const cancelled = await send(story, a.token, mine, '取消之后');
  assert.equal(cancelled.status, 503, cancelled.text);
  assert.deepEqual(lacks(cancelled.said, NOT_ENABLED), [], '取消以后，回答没有说明这些事实。甲看到的回答：\n' + cancelled.said);
  assert.equal(host.calls('send').filter((frame) => frame.op.text === '取消之后').length, 0, '取消以后甲的话没有送到机器人');
  assert.equal((await send(story, b.token, theirs, '我不受影响')).status, 200, '乙不受影响');
});

test('S16-1、S16-3 管理员在“Bot 管理”页上配好模型（页上不显示密钥），只给选中的用户启用机器人：每个用户一行，写明有没有启用，按了“启用”马上能用；用户没有这个入口', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  const web = await story.console();
  const { named, page, path } = await botManagementPage(web);
  assert.ok(named, '管理员控制台的导航里要有“Bot 管理”');
  assert.equal(page.status, 200, path);
  assert.match(pageText(page.body), new RegExp(A), '“给谁用”由管理员在这一页启用：页上要列出成员 ' + A);
  const overview = await (await story.console(a)).get('/console/overview');
  assert.equal(linkNamed(overview.body, 'Bot 管理'), null, '成员看不到这个入口');

  // The model connection. Decision 231: the form asks for the service and the key first (the address only for 自定义), then for one of the models listed.
  assert.ok(formsOf(page.body).some((form) => 'provider' in form.fields && 'value' in form.fields), path + ' 上要有选模型服务、填密钥的表单');
  const key = newModelKey();
  const saved = await saveModelOnConsole(web, { ...BOT_MODEL, key });
  assert.match(saved.text, /已保存/, saved.text.slice(0, 600));
  assert.equal((await discover(story, a.token)).status, 200, '保存以后成员马上能用');
  const configured = (await botManagementPage(web)).page;
  const text = pageText(configured.body);
  // Decision 231: the bot's name is its model's, so the page shows the address and the model.
  for (const shown of [BOT_MODEL.endpoint, BOT_MODEL.model]) assert.ok(text.includes(shown) || configured.body.includes(shown), `管理页上要看得到 ${shown}`);
  assert.ok(!configured.body.includes(key), '管理页上不回显密钥');

  // Who has it: only the members enabled one by one.
  const choice = scopeChoice(configured.body);
  assert.ok(choice !== null, '页上要有选择谁有机器人的表单，选项里有“只有启用的成员”：' + path);
  const chosen = await submit(web, choice.form, { [choice.field]: choice.selected });
  assert.ok(chosen.status < 400, '提交选择：' + chosen.status);
  assert.equal((await discover(story, a.token)).status, 503, '还没有给甲启用，他用不了');
  const second = await botManagementPage(web);
  const enableA = rowButton(memberRow(second.page.body, A) ?? { text: '', forms: [] }, a, 'enable');
  assert.ok(enableA !== null, '甲这一行要有“启用”的按钮：' + (memberRow(second.page.body, A)?.text ?? '没有这一行'));
  const pressed = await submit(web, enableA, {});
  assert.ok(pressed.status < 400, '按“启用”：' + pressed.status);
  assert.equal((await discover(story, a.token)).status, 200, '按了以后甲马上能用');
  assert.equal((await discover(story, b.token)).status, 503, '乙还没有启用，仍然用不了');

  const third = await botManagementPage(web);
  const rowA = memberRow(third.page.body, A);
  const rowB = memberRow(third.page.body, B);
  assert.ok(rowA !== null && rowB !== null, '页上每个成员一行：' + pageText(third.page.body).slice(0, 600));
  assert.equal(rowSays(rowA), 'enabled', '甲这一行要写明启用了：' + rowA.text);
  assert.equal(rowSays(rowB), 'not-enabled', '乙这一行要写明没有启用：' + rowB.text);
  const enableB = rowButton(rowB, b, 'enable');
  assert.ok(enableB !== null, '乙这一行要有“启用”的按钮');
  assert.ok((await submit(web, enableB, {})).status < 400);
  assert.equal((await discover(story, b.token)).status, 200, '给乙启用以后乙马上能用');
  assert.equal((await discover(story, a.token)).status, 200, '甲不受影响');
});

// ------------------------------------------------------------------------------------------------------------------ S16-2

// S16-2 Whether this computer can use his bot.
// Target: he does not consent separately. The Hub decides: once the 「Bot 管理」 page has enabled it, signing in through the plugin is enough.
// Today (partial): sign-in still asks him to consent for this computer; without that consent, opening the bot asks him to sign in again.
//
// S16-5 He uses the terminal build of Circle.
// Target: the terminal build sees the bot the same way the desktop build does.
// Today (does not hold): only the desktop sidebar has 「我的机器人」; the terminal build has no entry.
// Whether the terminal window has that entry is Circle's. What has to hold on the Hub side: a token from a device-code sign-in on the terminal build can use the bot the same way a desktop token can.

test('S16-2、S16-5 给他启用了，他登录过的每台电脑就能用机器人，不用再单独同意；终端版用设备码登录也一样；看到的是同一个会话，终端里说的话桌面版读得到', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'never' });
  assert.equal(/name="scope_bot"|允许这个客户端使用我的机器人/.test(macbook.page ?? ''), false, '登录的确认页上不能再有单独同意这台电脑用机器人的问题');
  const conversation = await conversationOn(story, macbook.token);
  const others = [
    ['第二台电脑', await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'never' })],
    ['没有申请机器人范围登录的电脑', await signedInComputer(story, member, 'synthetic-old-client', { consent: 'never' })],
    ['终端版', await signedInTerminal(story, member, 'synthetic-terminal', { scope: 'bot', consent: 'never' })],
  ] as const;
  for (const [what, computer] of others) {
    const opened = await discover(story, computer.token);
    assert.equal(opened.status, 200, `${what}打开机器人，实际：${opened.status} ${opened.said}`);
    assert.equal(opened.body.conversation, conversation, what + '看到的是同一个会话');
  }
  const terminal = others[2][1];
  const said = await send(story, terminal.token, conversation, '这句话是在终端里说的');
  assert.equal(said.status, 200, `终端版发话，实际：${said.status} ${said.said}`);
  const read = await history(story, macbook.token, conversation, 0);
  assert.ok(read.body.messages.some((message: { text: string }) => message.text === '这句话是在终端里说的'), read.text);
});

// ------------------------------------------------------------------------------------------------------------------ S16-3

// S16-3 Which model the bot uses.
// Target: the administrator configures the API on the Hub's 「Bot 管理」 page. It is not the model Circle on his computer is connected to. The key stays only on 192.0.2.90.
// Today (holds): the same.

test('S16-3 密钥只在 Hub 上：保存以后，管理员的页面、各条命令的输出、Hub 的日志和记录、成员收到的回答里都没有密钥的值，只有机器人宿主拿得到（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const key = newModelKey();
  const saved = await saveModelOnConsole(await story.console(), { ...BOT_MODEL, key });
  const conversation = await conversationOn(story, member.token);
  const sent = await send(story, member.token, conversation, '你好');
  const read = await history(story, member.token, conversation, 0);
  // The control: what the Hub handed the host is the one place the key belongs, and the scan must find it there.
  const control = '【对照】Hub 转给机器人宿主的调用';
  const found = await whereItAppears(story, key, { members: [member], named: { '保存以后的页面': saved.page.body, '成员发话的回答': sent.text, '成员读历史的回答': read.text, [control]: JSON.stringify(host.frames) } });
  assert.deepEqual(found, [control], '密钥的值只在转给机器人宿主的调用里，不能出现在别的地方');
  assert.ok(host.frames.some((frame) => frame.owner === '_hub' && frame.config?.key === key), '只有机器人宿主拿到密钥');
});

// S16-4 Circle on his computer is not connected to a model, or to another one.
// Target: the bot still works.
// Today (holds): the same.

test('S16-3、S16-4 普通用户看不到也改不了机器人用的模型，在请求里带上自己的模型地址或密钥也被拒绝：机器人用的仍是管理员配的（授权）（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { key } = await enableBot(story, { members: [member] });
  const web = await story.console(member);
  for (const path of ['/console/settings', '/console/settings?tab=bot']) {
    const page = await web.get(path);
    assert.ok(![BOT_MODEL.endpoint, BOT_MODEL.model, BOT_MODEL.name].some((shown) => page.body.includes(shown)), path + ' 上不能有管理员配的模型连接');
    assert.doesNotMatch(pageText(page.body), /模型密钥|模型服务地址/, path + ' 上不能有保存模型连接的表单');
  }

  const csrf = formsOf((await web.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const mine = { ...BOT_MODEL, endpoint: 'https://192.0.2.99/v1', value: 'synthetic-member-attempt-key' };
  const form = await web.post('/console/admin/do/bot-set', { csrf, ...mine });
  assert.ok([403, 404].includes(form.status), `成员提交保存模型连接的表单要被拒绝，实际 ${form.status}`);
  const command = await story.circleHub(['bot', 'set'], { token: member.token, secrets: { 'bot-model': JSON.stringify({ ...BOT_MODEL, endpoint: mine.endpoint, key: mine.value }) } });
  assert.notEqual(command.code, 0, command.text);

  const conversation = await conversationOn(story, member.token);
  for (const own of [{ endpoint: 'https://192.0.2.99/v1' }, { model: 'client-own-model' }, { key: 'synthetic-client-own-key' }, { config: { endpoint: 'https://192.0.2.99/v1', key: 'synthetic-client-own-key' } }]) {
    const answer = await send(story, member.token, conversation, '用我自己的模型', own);
    assert.equal(answer.status, 400, JSON.stringify(own) + ' 要被拒绝：' + answer.text);
  }
  assert.equal((await send(story, member.token, conversation, '用管理员配的模型')).status, 200);
  assert.deepEqual(host.calls('send').map((frame) => [frame.config?.endpoint, frame.config?.key]), [[BOT_MODEL.endpoint, key]], '只有这一次到了宿主，用的是管理员配的服务地址和密钥');
});

// ------------------------------------------------------------------------------------------------------------------ S16-6

// S16-6 Each person's workspace on 192.0.2.90.
// Target: each person has a workspace of their own. The bot works in it, and that person's files, sessions and compile results stay there, unseen by anyone else.
// Today (partial): each member already has a directory and a file area on the server, but the bot cannot yet work inside it.
// The other half of S16-6: the bot works in his own workspace. What the Hub can see: every call it hands the bot host carries that caller's own workspace
// (his folder on the Hub machine). Files he sends the bot go into that folder. Someone else naming his file or his workspace in a parameter is refused. How the bot
// compiles there, and where the result stays, is the host's (Circle's). This test has no way to look at that.

/** The sentence a case fails with when the Hub hands the host no workspace at all. */
const NO_WORKSPACE = '这个提交没有给每个成员一块工作区：Hub 转给机器人宿主的调用里没有工作区';

test('S16-6 每个人在 Hub 的机器上有自己的一块工作区，他发的文件一字不差地放在里面；别人读不到他的文件，点名他的文件、编号、工作区或会话都被拒绝（授权）', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const theirs = await conversationOn(story, b.token);
  assert.notEqual(mine, theirs, '每个人有自己的会话');
  const bytes = Buffer.from('synthetic file of member a: the original cases');
  const saved = await putFile(story, a.token, bytes);
  assert.equal(saved.status, 200, saved.answer.text);
  assert.equal((await getFile(story, a.token, saved.sha256)).status, 200);
  assert.equal((await getFile(story, b.token, saved.sha256)).status, 404, '乙读不到甲的文件');
  assert.equal((await getFile(story, story.admin.token, saved.sha256)).status, 404, '管理员也读不到');

  const file = { sha256: saved.sha256, size: bytes.length, name: 'cases-of-a.xlsx' };
  const sent = await sendWithFiles(story, a.token, mine, '请读这个文件，只有甲知道的话', [file]);
  assert.equal(sent.status, 200, sent.text);
  const spaceOfA = host.calls('send').find((frame) => frame.owner === a.user.id)?.workspace;
  assert.ok(typeof spaceOfA === 'string', NO_WORKSPACE);
  const inboxOfA = await inboxOf(spaceOfA);
  const arrived = inboxOfA.find((found) => found.name.includes(file.name));
  assert.ok(arrived !== undefined, '甲发的文件要放进他自己的工作区。他的工作区里有：' + (inboxOfA.map((found) => found.name).join('，') || '什么都没有'));
  assert.deepEqual(arrived.bytes, bytes, '放进去的内容和他发的一字不差');

  // B names what is A's in a message of his own.
  for (const attempt of [{ files: [file] }, { owner: a.user.id }, { user: a.user.id }, { workspace: spaceOfA }]) {
    const refused = await send(story, b.token, theirs, '乙想用甲的东西', attempt);
    assert.equal(refused.status, 400, JSON.stringify(Object.keys(attempt)) + ' 要被拒绝：' + refused.text);
  }
  assert.equal(host.calls('send').filter((frame) => frame.owner === b.user.id).length, 0, '这些话都没有送到机器人');

  // B names A's conversation.
  for (const attempt of [await history(story, b.token, mine, 0), await send(story, b.token, mine, '乙想说的话'), await stop(story, b.token, mine)]) {
    assert.equal(attempt.status, 404, attempt.text);
    assert.equal(attempt.body?.code, 'BOT_NOT_FOUND');
  }
  assert.equal((await send(story, b.token, theirs, '乙也说一句')).status, 200);
  assert.ok(!JSON.stringify(host.messagesOf(a.user.id)).includes('乙想说的话'), '乙的话没有进甲的会话');
  assert.ok(!JSON.stringify(host.messagesOf(b.user.id)).includes('只有甲知道的话'), '甲的话没有进乙的会话');

  // The workspace of every call the Hub made for each of them.
  const spaces = (member: { user: { id: string } }): Array<string | undefined> => [...new Set(host.calls().filter((frame) => frame.owner === member.user.id).map((frame) => frame.workspace))];
  const ofA = spaces(a);
  const ofB = spaces(b);
  assert.ok(ofA.every((space) => typeof space === 'string') && ofB.every((space) => typeof space === 'string'), NO_WORKSPACE);
  assert.equal(ofA.length, 1, '甲的每次调用带的是同一块：' + ofA.join('，'));
  assert.equal(ofB.length, 1, '乙的每次调用带的是同一块：' + ofB.join('，'));
  const spaceOfB = ofB[0]!;
  assert.notEqual(spaceOfA, spaceOfB, '甲和乙不是同一块');
  assert.ok(!lieWithin(spaceOfA, spaceOfB) && !lieWithin(spaceOfB, spaceOfA), '甲的这一块不在乙的里面，乙的也不在甲的里面：' + spaceOfA + ' 和 ' + spaceOfB);
  assert.ok((await isFolder(spaceOfA)) && (await isFolder(spaceOfB)), '两块都是 Hub 那台机器上真有的文件夹');
  assert.deepEqual((await inboxOf(spaceOfB)).map((found) => found.name), [], '甲的文件没有进乙的工作区');
});

// That nobody else reads what he told the bot, or a file name of his, on any page, in any output, in the log or in a record: S18-6 in step-18-sessions.test.ts.
