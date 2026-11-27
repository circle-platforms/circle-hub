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
  putFile, saveModelOnConsole, send, signedInComputer, signedInTerminal, stop, whereItAppears,
} from './support/bot.ts';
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

/** What a member must be told when the bot is not switched on for him: that it is not, and that the administrator does it. */
const NOT_ENABLED = { '说明还没有启用': /尚未.{0,6}启用|还没.{0,6}启用|没有.{0,6}启用|未启用/, '说明要管理员处理': /管理员/ };

// ------------------------------------------------------------------------------------------------------------------ S16-1

// S16-1 管理员还没有给他启用机器人。
// 目标：Circle 里说明还没有机器人，要管理员在 Hub 的「Bot 管理」页给他启用。（授权）
// 今天（能）：「我的机器人」页显示已停用，并提示联系 Hub 管理员启用。

test('S16-1 管理员还没有给他启用机器人：他给机器人发话，回答（503）说明还没有启用、要管理员启用，他的话没有交给机器人（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const answer = await send(story, member.token, randomUUID(), '你好');
  assert.equal(answer.status, 503, answer.text);
  assert.equal(answer.body?.code, 'BOT_DISABLED');
  assert.deepEqual(lacks(answer.said, NOT_ENABLED), [], `回答没有说明这些事实。成员看到的回答：\n${answer.said}`);
  assert.equal(host.calls('send').length, 0, '没有启用的时候，他的话不交给机器人');
});

test('S16-1 管理员还没有给他启用机器人：他打开机器人（Circle 的「我的机器人」页），得到同样的说明（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const answer = await discover(story, member.token);
  assert.equal(answer.status, 503, answer.text);
  assert.equal(answer.body?.code, 'BOT_DISABLED');
  assert.deepEqual(lacks(answer.said, NOT_ENABLED), [], `回答没有说明这些事实。成员看到的回答：\n${answer.said}`);
});

test('S16-1 管理员还没有给他启用机器人：登录过的电脑打开机器人，得到的也是还没有启用，而不是要他重新登录（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'never' });
  const answer = await discover(story, computer.token);
  assert.equal(answer.status, 503, answer.text);
  assert.deepEqual(lacks(answer.said, NOT_ENABLED), [], `回答没有说明这些事实。成员看到的回答：\n${answer.said}`);
  assert.doesNotMatch(answer.said, /重新登录/, '还没启用的时候，重新登录没有用，不能让他去重新登录');
});

test('S16-1 成员自己启用不了：普通成员提交保存模型连接的表单、用自己的令牌运行 circle-hub bot set 都被拒绝，机器人仍然没有启用（授权）（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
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

test('S16-1 管理员的控制台里有「Bot 管理」页，管理员在那里给成员启用机器人；成员的控制台里没有这个入口', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { named, page, path } = await botManagementPage(await story.console());
  assert.ok(named, '管理员控制台的导航里要有「Bot 管理」：今天机器人只在「设置」的「机器人」标签里，没有这个页面');
  assert.equal(page.status, 200, path);
  assert.match(pageText(page.body), new RegExp(A), '「给谁用」由管理员在这一页启用：页上要列出成员 ' + A);
  const overview = await (await story.console(member)).get('/console/overview');
  assert.equal(linkNamed(overview.body, 'Bot 管理'), null, '成员看不到这个入口');
});

test('S16-1 还没有启用时，回答里点名「Bot 管理」页：要管理员在那里给他启用，不是只让他「联系管理员」', SLOW, async (t) => {
  // The target says what Circle shows him: the administrator enables it on the "Bot 管理" page. What Circle shows comes from the Hub's
  // answer (its message and next step); if Circle writes that sentence itself, this one case is Circle's and goes.
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const answer = await discover(story, member.token);
  assert.equal(answer.status, 503, answer.text);
  assert.match(answer.said, /Bot 管理/, '回答里要点名「Bot 管理」页。成员看到的回答：\n' + answer.said);
});

// S16-1 的另一半：只给一部分成员启用。「Bot 管理」页按成员启用的入口还没定，等它定下来再写：
//   - 管理员只给成员甲启用：甲给机器人发话，回答；乙给机器人发话，得到「还没有给你启用」，要管理员在「Bot 管理」页启用；
//   - 管理员再给乙启用以后，乙马上能用，甲不受影响；管理员取消甲以后，甲的下一句话得到「已停用」，会话和文件仍然保存着。
test.todo('S16-1 等「Bot 管理」页按成员启用的入口定下来：管理员只给成员甲启用，成员乙打开机器人得到「还没有给你启用」，要管理员在「Bot 管理」页启用；甲不受影响');

// ------------------------------------------------------------------------------------------------------------------ S16-2

// S16-2 这台电脑能不能用他的机器人。
// 目标：不用他单独同意，由 Hub 控制：「Bot 管理」页给他启用了，他在插件里登录以后就能用。
// 今天（部分）：登录时要单独同意这台电脑使用机器人；没同意的，打开机器人时会提示重新登录。

test('S16-2 管理员给他启用了：他在一台电脑上登录（标准授权，不勾任何同意），这台电脑就能用机器人', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'never' });
  const opened = await discover(story, computer.token);
  assert.equal(opened.status, 200, `登录过的电脑打开机器人，实际：${opened.status} ${opened.said}`);
});

test('S16-2 管理员给他启用了：电脑登录时没有申请机器人的范围，也一样能用（要不要用由 Hub 管理员定，不由哪台电脑申请）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { consent: 'never' });
  const opened = await discover(story, computer.token);
  assert.equal(opened.status, 200, `没有申请机器人范围登录的电脑打开机器人，实际：${opened.status} ${opened.said}`);
});

test('S16-2 登录的确认页上不再问「允许这个客户端使用我的机器人」：他不用在每台电脑上单独同意', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const computer = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'never' });
  assert.equal(/name="scope_bot"|允许这个客户端使用我的机器人/.test(computer.page ?? ''), false, '登录的确认页上不能再有单独同意这台电脑用机器人的问题（今天确认页上有「允许这个客户端使用我的机器人」的勾选框）');
});

test('S16-2 他有两台电脑：每台登录都不用单独同意，打开机器人看到的是同一个会话', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const macbook = await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'never' });
  const windows = await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'never' });
  const first = await discover(story, macbook.token);
  const second = await discover(story, windows.token);
  assert.equal(first.status, 200, `第一台：${first.status} ${first.said}`);
  assert.equal(second.status, 200, `第二台：${second.status} ${second.said}`);
  assert.equal(first.body.conversation, second.body.conversation);
});

// ------------------------------------------------------------------------------------------------------------------ S16-3

// S16-3 机器人用哪个大模型。
// 目标：由管理员在 Hub 的「Bot 管理」页配置 API，和他电脑上 Circle 连的那个无关。密钥只在 192.0.2.90 上。
// 今天（能）：同目标

test('S16-3 管理员在「Bot 管理」页上配置机器人用的大模型（服务地址、模型、密钥）：那一页上有填这些的表单', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const { named, page, path } = await botManagementPage(await story.console());
  assert.ok(named, '管理员控制台的导航里要有「Bot 管理」：今天模型连接在「设置」的「机器人」标签里');
  assert.ok(formsOf(page.body).some((form) => 'endpoint' in form.fields && 'value' in form.fields), path + ' 上要有填模型服务地址和密钥的表单');
});

test('S16-3 管理员在控制台的机器人页上保存模型连接：页面说明已保存，成员马上能用，页面上有名称、服务地址和模型，没有密钥（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const web = await story.console();
  const key = newModelKey();
  const saved = await saveModelOnConsole(web, { ...BOT_MODEL, key });
  assert.match(saved.text, /已保存/, saved.text.slice(0, 600));
  assert.equal((await discover(story, member.token)).status, 200, '保存以后成员马上能用');
  const { page } = await botManagementPage(web);
  const text = pageText(page.body);
  for (const shown of [BOT_MODEL.name, BOT_MODEL.endpoint, BOT_MODEL.model]) assert.ok(text.includes(shown) || page.body.includes(shown), `管理页上要看得到 ${shown}`);
  assert.ok(!page.body.includes(key), '管理页上不回显密钥');
});

test('S16-3 密钥只在 Hub 上：保存以后，管理员的页面、各条命令的输出、Hub 的日志和记录、成员收到的回答里都没有密钥的值，只有机器人宿主拿得到（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const key = newModelKey();
  const saved = await saveModelOnConsole(await story.console(), { ...BOT_MODEL, key });
  const conversation = await conversationOn(story, member.token);
  const sent = await send(story, member.token, conversation, '你好');
  const read = await history(story, member.token, conversation, 0);
  // The control: what the Hub handed the host is the one place the key belongs, and the scan must find it there.
  const control = '【对照】Hub 交给机器人宿主的调用';
  const found = await whereItAppears(story, key, { members: [member], named: { '保存以后的页面': saved.page.body, '成员发话的回答': sent.text, '成员读历史的回答': read.text, [control]: JSON.stringify(host.frames) } });
  assert.deepEqual(found, [control], '密钥的值只在交给机器人宿主的调用里，不能出现在别的地方');
  assert.ok(host.frames.some((frame) => frame.owner === '_hub' && frame.config?.key === key), '只有机器人宿主拿到密钥');
});

test('S16-3 普通成员看不到这份配置：他的设置页和机器人页上没有模型连接的表单，也看不到服务地址和模型（授权）（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const web = await story.console(member);
  for (const path of ['/console/settings', '/console/settings?tab=bot']) {
    const page = await web.get(path);
    assert.ok(![BOT_MODEL.endpoint, BOT_MODEL.model, BOT_MODEL.name].some((shown) => page.body.includes(shown)), path + ' 上不能有管理员配的模型连接');
    assert.doesNotMatch(pageText(page.body), /模型密钥|模型服务地址/, path + ' 上不能有保存模型连接的表单');
  }
});

test('S16-3 普通成员改不了这份配置：提交保存的表单被拒绝，用他的令牌运行 circle-hub bot set 被拒绝，机器人用的仍是管理员配的那一份（授权）（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { key } = await enableBot(story, { members: [member] });
  const web = await story.console(member);
  const csrf = formsOf((await web.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const mine = { ...BOT_MODEL, endpoint: 'https://192.0.2.99/v1', value: 'synthetic-member-attempt-key' };
  const form = await web.post('/console/admin/do/bot-set', { csrf, ...mine });
  assert.ok([403, 404].includes(form.status), `成员提交保存模型连接的表单要被拒绝，实际 ${form.status}`);
  const command = await story.circleHub(['bot', 'set'], { token: member.token, secrets: { 'bot-model': JSON.stringify({ ...BOT_MODEL, endpoint: mine.endpoint, key: mine.value }) } });
  assert.notEqual(command.code, 0, command.text);
  const conversation = await conversationOn(story, member.token);
  assert.equal((await send(story, member.token, conversation, '你好')).status, 200);
  const used = host.calls('send').at(-1)?.config;
  assert.equal(used?.endpoint, BOT_MODEL.endpoint, '机器人用的仍是管理员配的服务地址');
  assert.equal(used?.key, key, '机器人用的仍是管理员配的密钥');
});

// ------------------------------------------------------------------------------------------------------------------ S16-4

// S16-4 他电脑上的 Circle 没有连大模型。
// 目标：照样能用机器人。
// 今天（能）：同目标

test('S16-4 电脑上的 Circle 连的是别的大模型：机器人用哪个由 Hub 定，请求里带上自己的模型地址或密钥被拒绝，机器人用的仍是管理员配的（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { key } = await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  for (const own of [{ endpoint: 'https://192.0.2.99/v1' }, { model: 'client-own-model' }, { key: 'synthetic-client-own-key' }, { config: { endpoint: 'https://192.0.2.99/v1', key: 'synthetic-client-own-key' } }]) {
    const answer = await send(story, member.token, conversation, '用我自己的模型', own);
    assert.equal(answer.status, 400, JSON.stringify(own) + ' 要被拒绝：' + answer.text);
  }
  assert.equal((await send(story, member.token, conversation, '用管理员配的模型')).status, 200);
  assert.deepEqual(host.calls('send').map((frame) => frame.config?.key), [key], '只有这一次到了宿主，用的是管理员配的密钥');
});

// ------------------------------------------------------------------------------------------------------------------ S16-5

// S16-5 他用的是终端版 Circle。
// 目标：终端版和桌面版一样，能看到机器人。
// 今天（不能）：今天只有桌面版的侧边栏有「我的机器人」，终端版没有入口。
// 终端版的窗口里有没有入口是 Circle 一侧的事，这里写不了；Hub 一侧要成立的是：终端版用设备码登录得到的令牌，和桌面版一样能用机器人。

test('S16-5 终端版 Circle 用设备码登录（不勾任何同意）：同样能用机器人，看到的会话和桌面版的是同一个', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const desktop = await signedInComputer(story, member, 'synthetic-desktop', { scope: 'bot', consent: 'tick-if-asked' });
  const terminal = await signedInTerminal(story, member, 'synthetic-terminal', { scope: 'bot', consent: 'never' });
  const fromDesktop = await discover(story, desktop.token);
  const fromTerminal = await discover(story, terminal.token);
  assert.equal(fromDesktop.status, 200, fromDesktop.text);
  assert.equal(fromTerminal.status, 200, `终端版打开机器人，实际：${fromTerminal.status} ${fromTerminal.said}`);
  assert.equal(fromTerminal.body.conversation, fromDesktop.body.conversation);
});

test('S16-5 终端版 Circle 用设备码登录：在终端里说的话，桌面版里读得到（同一个会话）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const desktop = await signedInComputer(story, member, 'synthetic-desktop', { scope: 'bot', consent: 'tick-if-asked' });
  const terminal = await signedInTerminal(story, member, 'synthetic-terminal', { scope: 'bot', consent: 'never' });
  const conversation = await conversationOn(story, desktop.token);
  const said = await send(story, terminal.token, conversation, '这句话是在终端里说的');
  assert.equal(said.status, 200, `终端版发话，实际：${said.status} ${said.said}`);
  const read = await history(story, desktop.token, conversation, 0);
  assert.ok(read.body.messages.some((message: { text: string }) => message.text === '这句话是在终端里说的'), read.text);
});

// ------------------------------------------------------------------------------------------------------------------ S16-6

// S16-6 每个人在 192.0.2.90 上的工作区。
// 目标：每个人有自己的一块工作区（workspace）。机器人在里面干活，他的文件、会话和编译结果都在里面，别人看不到。
// 今天（部分）：今天每个成员在服务器上有自己的目录和文件区，但机器人还不能在里面干活。

test('S16-6 每个成员在 Hub 上有自己的文件空间：甲放进去的文件，乙和管理员都读不到（404），甲自己读得到（今天已有）', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const bytes = Buffer.from('synthetic file of member a');
  const saved = await putFile(story, a.token, bytes);
  assert.equal(saved.status, 200, saved.answer.text);
  assert.equal((await getFile(story, a.token, saved.sha256)).status, 200);
  assert.equal((await getFile(story, b.token, saved.sha256)).status, 404, '乙读不到甲的文件');
  assert.equal((await getFile(story, story.admin.token, saved.sha256)).status, 404, '管理员也读不到');
});

test('S16-6 工作区按成员分开，会话也一样：甲的会话编号，乙读不到、停不了、也发不进去（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const theirs = await conversationOn(story, b.token);
  assert.notEqual(mine, theirs, '每个人有自己的会话');
  assert.equal((await send(story, a.token, mine, '只有甲知道的话')).status, 200);
  for (const attempt of [await history(story, b.token, mine, 0), await send(story, b.token, mine, '乙想说的话'), await stop(story, b.token, mine)]) {
    assert.equal(attempt.status, 404, attempt.text);
    assert.equal(attempt.body?.code, 'BOT_NOT_FOUND');
  }
  assert.ok(!JSON.stringify(host.messagesOf(a.user.id)).includes('乙想说的话'), '乙的话没有进甲的会话');
  assert.ok(!JSON.stringify(host.messagesOf(b.user.id)).includes('只有甲知道的话'), '甲的话没有进乙的会话');
});

// S16-6 的另一半：机器人在工作区里干活。今天机器人只聊天、读他发的附件，用不了他的环境和工作流，也没有编译结果；等机器人和会话同步的设计定下来，要检查：
//   - 他让机器人编译，编译用的文件、中间文件和编译结果都在他自己的工作区里，别的成员和管理员读不到；
//   - 一个人的工作区用满（文件数或容量）不影响别人。
test.todo('S16-6 等机器人和会话同步的设计定下来：机器人在他自己的工作区里干活，他的文件、会话和编译结果都在里面，别人看不到');
