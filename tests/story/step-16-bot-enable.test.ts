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
  disableMember, enableMember, enableOnly, inboxOf, isFolder, lieWithin, memberRow, openWorkHub, rowButton, rowSays, saveModel, scopeChoice, sendWithFiles,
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

/** What a member must be told when the bot is not switched on for him: that it is not, and that the administrator does it. */
const NOT_ENABLED = { '说明还没有启用': /尚未.{0,6}启用|还没.{0,6}启用|没有.{0,6}启用|未启用/, '说明要管理员处理': /管理员/ };

// ------------------------------------------------------------------------------------------------------------------ S16-1

// S16-1 The administrator has not enabled the bot for him.
// Target: Circle says there is no bot yet, and that the administrator enables it for him on the Hub's 「Bot 管理」 page. (authorization)
// Today (holds): the 「我的机器人」 page shows it stopped, and says to ask a Hub administrator to enable it.

test('S16-1 管理员还没有给他启用机器人：他给机器人发话，回答（503）说明还没有启用、要管理员启用，他的话没有转给机器人（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const answer = await send(story, member.token, randomUUID(), '你好');
  assert.equal(answer.status, 503, answer.text);
  assert.equal(answer.body?.code, 'BOT_DISABLED');
  assert.deepEqual(lacks(answer.said, NOT_ENABLED), [], `回答没有说明这些事实。成员看到的回答：\n${answer.said}`);
  assert.equal(host.calls('send').length, 0, '没有启用的时候，他的话不转给机器人');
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

// The other half of S16-1: enable it for only some members. The administrator chooses them on the 「Bot 管理」 page (the form, or `circle-hub bot scope selected` plus
// `circle-hub bot member-enable`). Only those members have a bot. The cases below do it once by command and once by the form.

test('S16-1 管理员只给成员甲启用：甲给机器人发话，得到回答，话送到了他自己的机器人', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  await story.member(B);
  await enableOnly(story, [a]);
  const conversation = await conversationOn(story, a.token);
  const said = await send(story, a.token, conversation, '你好');
  assert.equal(said.status, 200, said.text);
  assert.deepEqual(host.calls('send').map((frame) => frame.owner), [a.user.id], '话送到了甲自己的机器人');
});

test('S16-1 管理员只给成员甲启用：成员乙打开机器人、给机器人发话，得到的回答说明还没有给他启用、要管理员在「Bot 管理」页启用，乙的话没有送到机器人', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a]);
  const opened = await discover(story, b.token);
  assert.equal(opened.status, 503, opened.text);
  assert.deepEqual(lacks(opened.said, { ...NOT_ENABLED, '点名「Bot 管理」页': /Bot 管理/ }), [], '乙打开机器人，回答没有说明这些事实。乙看到的回答：\n' + opened.said);
  const said = await send(story, b.token, randomUUID(), '你好');
  assert.equal(said.status, 503, said.text);
  assert.deepEqual(lacks(said.said, { ...NOT_ENABLED, '点名「Bot 管理」页': /Bot 管理/ }), [], '乙发话，回答没有说明这些事实。乙看到的回答：\n' + said.said);
  assert.equal(host.calls('send').length, 0, '乙的话没有送到机器人');
  assert.equal((await discover(story, a.token)).status, 200, '甲不受影响');
});

test('S16-1 管理员再给成员乙启用以后：乙马上能用，甲不受影响', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a]);
  assert.equal((await discover(story, b.token)).status, 503, '启用之前乙用不了');
  await enableMember(story, b);
  const conversation = await conversationOn(story, b.token);
  const said = await send(story, b.token, conversation, '我也能用了');
  assert.equal(said.status, 200, '启用以后乙马上能用：' + said.text);
  assert.ok(host.calls('send').some((frame) => frame.owner === b.user.id), '乙的话送到了乙自己的机器人');
  assert.equal((await send(story, a.token, await conversationOn(story, a.token), '我一直能用')).status, 200, '甲不受影响');
});

test('S16-1 管理员取消成员甲的启用以后：甲的下一句话被拒绝，回答说明没有给他启用、要管理员处理；乙不受影响', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a, b]);
  const mine = await conversationOn(story, a.token);
  assert.equal((await send(story, a.token, mine, '取消之前')).status, 200);
  await disableMember(story, a);
  const refused = await send(story, a.token, mine, '取消之后');
  assert.equal(refused.status, 503, refused.text);
  assert.deepEqual(lacks(refused.said, NOT_ENABLED), [], '取消以后，回答没有说明这些事实。甲看到的回答：\n' + refused.said);
  assert.equal(host.calls('send').filter((frame) => frame.op.text === '取消之后').length, 0, '取消以后甲的话没有送到机器人');
  assert.equal((await send(story, b.token, await conversationOn(story, b.token), '我不受影响')).status, 200, '乙不受影响');
});

test('S16-1 「Bot 管理」页上每个成员一行，写明有没有给他启用：只给甲启用时，甲一行是启用了的，乙一行是没有启用的', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  await story.member(B);
  await enableOnly(story, [a]);
  const { named, page, path } = await botManagementPage(await story.console());
  assert.ok(named, '管理员控制台的导航里要有「Bot 管理」');
  assert.equal(page.status, 200, path);
  const rowA = memberRow(page.body, A);
  const rowB = memberRow(page.body, B);
  assert.ok(rowA !== null && rowB !== null, '页上每个成员一行：' + pageText(page.body).slice(0, 600));
  assert.equal(rowSays(rowA), 'enabled', '甲这一行要写明启用了：' + rowA.text);
  assert.equal(rowSays(rowB), 'not-enabled', '乙这一行要写明没有启用：' + rowB.text);
});

test('S16-1 管理员在「Bot 管理」页上用页上的表单选择给哪些成员启用：选只有启用的成员才有机器人，再给甲启用，甲能用、乙不能；再给乙启用，乙马上能用', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await saveModel(story);
  const web = await story.console();
  const first = await botManagementPage(web);
  assert.ok(first.named, '管理员控制台的导航里要有「Bot 管理」');
  const choice = scopeChoice(first.page.body);
  assert.ok(choice !== null, '页上要有选择谁有机器人的表单，选项里有「只有启用的成员」：' + first.path);
  const chosen = await submit(web, choice.form, { [choice.field]: choice.selected });
  assert.ok(chosen.status < 400, '提交选择：' + chosen.status);
  assert.equal((await discover(story, a.token)).status, 503, '还没有给甲启用，他用不了');
  const second = await botManagementPage(web);
  const enableA = rowButton(memberRow(second.page.body, A) ?? { text: '', forms: [] }, a, 'enable');
  assert.ok(enableA !== null, '甲这一行要有「启用」的按钮：' + (memberRow(second.page.body, A)?.text ?? '没有这一行'));
  const pressed = await submit(web, enableA, {});
  assert.ok(pressed.status < 400, '按「启用」：' + pressed.status);
  assert.equal((await discover(story, a.token)).status, 200, '按了以后甲马上能用');
  assert.equal((await discover(story, b.token)).status, 503, '乙还没有启用，仍然用不了');
  const third = await botManagementPage(web);
  const enableB = rowButton(memberRow(third.page.body, B) ?? { text: '', forms: [] }, b, 'enable');
  assert.ok(enableB !== null, '乙这一行要有「启用」的按钮');
  assert.ok((await submit(web, enableB, {})).status < 400);
  assert.equal((await discover(story, b.token)).status, 200, '给乙启用以后乙马上能用');
  assert.equal((await discover(story, a.token)).status, 200, '甲不受影响');
});

test('S16-1 成员自己启用不了：乙用自己的令牌运行 circle-hub bot member-enable、在控制台提交启用的表单，都被拒绝，机器人仍然没有给他启用（授权）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a]);
  const { command, form, scope } = await tryEnablingAsMember(story, b);
  assert.notEqual(command.code, 0, '成员运行启用的命令要被拒绝：' + command.text);
  assert.match(command.text, /管理员/, '拒绝的话要说明这是管理员的事');
  assert.ok([403, 404].includes(form.status), '成员提交启用的表单要被拒绝，实际 ' + form.status);
  assert.ok([403, 404].includes(scope.status), '成员提交改范围的表单也要被拒绝，实际 ' + scope.status);
  const refused = await send(story, b.token, randomUUID(), '你好');
  assert.equal(refused.status, 503, '被拒绝以后乙仍然没有机器人：' + refused.text);
  assert.equal(host.calls('send').length, 0);
});

test('S16-1 没有给乙启用：他在登录一台电脑时申请机器人的范围、勾选「允许这个客户端使用我的机器人」（页上有这个勾选框的话），也没有用，机器人仍然没有给他启用（授权）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a]);
  const computer = await signedInComputer(story, b, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' });
  const opened = await discover(story, computer.token);
  assert.equal(opened.status, 503, opened.text);
  assert.deepEqual(lacks(opened.said, NOT_ENABLED), [], '登录时勾选了同意也没有用，回答要说明这些事实。乙看到的回答：\n' + opened.said);
  const said = await send(story, computer.token, randomUUID(), '你好');
  assert.equal(said.status, 503, said.text);
  assert.equal(host.calls('send').length, 0, '乙的话没有送到机器人');
});

// ------------------------------------------------------------------------------------------------------------------ S16-2

// S16-2 Whether this computer can use his bot.
// Target: he does not consent separately. The Hub decides: once the 「Bot 管理」 page has enabled it, signing in through the plugin is enough.
// Today (partial): sign-in still asks him to consent for this computer; without that consent, opening the bot asks him to sign in again.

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

// S16-3 Which model the bot uses.
// Target: the administrator configures the API on the Hub's 「Bot 管理」 page. It is not the model Circle on his computer is connected to. The key stays only on 192.0.2.90.
// Today (holds): the same.

test('S16-3 管理员在「Bot 管理」页上配置机器人用的大模型（服务地址、模型、密钥）：那一页上有填这些的表单', SLOW, async (t) => {
  const { story } = await openBotHub(t, { postgres });
  const { named, page, path } = await botManagementPage(await story.console());
  assert.ok(named, '管理员控制台的导航里要有「Bot 管理」：今天模型连接在「设置」的「机器人」标签里');
  // Decision 231: the form asks for the service and the key first (the address only for 自定义), then for one of the models listed.
  assert.ok(formsOf(page.body).some((form) => 'provider' in form.fields && 'value' in form.fields), path + ' 上要有选模型服务、填密钥的表单');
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
  // Decision 231: the bot's name is its model's, so the page shows the address and the model.
  for (const shown of [BOT_MODEL.endpoint, BOT_MODEL.model]) assert.ok(text.includes(shown) || page.body.includes(shown), `管理页上要看得到 ${shown}`);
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
  const control = '【对照】Hub 转给机器人宿主的调用';
  const found = await whereItAppears(story, key, { members: [member], named: { '保存以后的页面': saved.page.body, '成员发话的回答': sent.text, '成员读历史的回答': read.text, [control]: JSON.stringify(host.frames) } });
  assert.deepEqual(found, [control], '密钥的值只在转给机器人宿主的调用里，不能出现在别的地方');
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

// S16-4 Circle on his computer is not connected to a model.
// Target: the bot still works.
// Today (holds): the same.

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

// S16-5 He uses the terminal build of Circle.
// Target: the terminal build sees the bot the same way the desktop build does.
// Today (does not hold): only the desktop sidebar has 「我的机器人」; the terminal build has no entry.
// Whether the terminal window has that entry is Circle's. What has to hold on the Hub side: a token from a device-code sign-in on the terminal build can use the bot the same way a desktop token can.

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

// S16-6 Each person's workspace on 192.0.2.90.
// Target: each person has a workspace of their own. The bot works in it, and that person's files, sessions and compile results stay there, unseen by anyone else.
// Today (partial): each member already has a directory and a file area on the server, but the bot cannot yet work inside it.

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

// The other half of S16-6: the bot works in his own workspace. What the Hub can see: every call it hands the bot host carries that caller's own workspace
// (his folder on the Hub machine). Files he sends the bot go into that folder. Someone else naming his file or his workspace in a parameter is refused. How the bot
// compiles there, and where the result stays, is the host's (Circle's). This test has no way to look at that.

/** The sentence a case fails with when the Hub hands the host no workspace at all. */
const NO_WORKSPACE = '这个提交没有给每个成员一块工作区：Hub 转给机器人宿主的调用里没有工作区';

test('S16-6 每个人在 Hub 的机器上有自己的一块工作区：Hub 给机器人的每次调用，都带着调用这个人自己的那一块；甲和乙的不是同一块，也互不包含', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const theirs = await conversationOn(story, b.token);
  assert.equal((await send(story, a.token, mine, '甲的话')).status, 200);
  assert.equal((await send(story, b.token, theirs, '乙的话')).status, 200);
  const spaces = (member: { user: { id: string } }): Array<string | undefined> => [...new Set(host.calls().filter((frame) => frame.owner === member.user.id).map((frame) => frame.workspace))];
  const ofA = spaces(a);
  const ofB = spaces(b);
  assert.ok(ofA.every((space) => typeof space === 'string') && ofB.every((space) => typeof space === 'string'), NO_WORKSPACE);
  assert.equal(ofA.length, 1, '甲的每次调用带的是同一块：' + ofA.join('，'));
  assert.equal(ofB.length, 1, '乙的每次调用带的是同一块：' + ofB.join('，'));
  const [spaceA, spaceB] = [ofA[0]!, ofB[0]!];
  assert.notEqual(spaceA, spaceB, '甲和乙不是同一块');
  assert.ok(!lieWithin(spaceA, spaceB) && !lieWithin(spaceB, spaceA), '甲的这一块不在乙的里面，乙的也不在甲的里面：' + spaceA + ' 和 ' + spaceB);
  assert.ok((await isFolder(spaceA)) && (await isFolder(spaceB)), '两块都是 Hub 那台机器上真有的文件夹');
});

test('S16-6 他发给机器人的文件放进他自己的工作区，内容一字不差；乙的工作区里没有这个文件', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const theirs = await conversationOn(story, b.token);
  const bytes = Buffer.from('synthetic file of member a: the original cases');
  const saved = await putFile(story, a.token, bytes);
  assert.equal(saved.status, 200, saved.answer.text);
  const sent = await sendWithFiles(story, a.token, mine, '请读这个文件', [{ sha256: saved.sha256, size: bytes.length, name: 'cases-of-a.xlsx' }]);
  assert.equal(sent.status, 200, sent.text);
  assert.equal((await send(story, b.token, theirs, '乙也说一句')).status, 200);
  const frameOfA = host.calls('send').find((frame) => frame.owner === a.user.id);
  const frameOfB = host.calls('send').find((frame) => frame.owner === b.user.id);
  assert.ok(typeof frameOfA?.workspace === 'string' && typeof frameOfB?.workspace === 'string', NO_WORKSPACE);
  const inboxOfA = await inboxOf(frameOfA.workspace);
  const arrived = inboxOfA.find((file) => file.name.includes('cases-of-a.xlsx'));
  assert.ok(arrived !== undefined, '甲发的文件要放进他自己的工作区。他的工作区里有：' + (inboxOfA.map((file) => file.name).join('，') || '什么都没有'));
  assert.deepEqual(arrived.bytes, bytes, '放进去的内容和他发的一字不差');
  assert.deepEqual((await inboxOf(frameOfB.workspace)).map((file) => file.name), [], '乙的工作区里没有甲的文件');
});

test('S16-6 乙在请求里点名甲的文件、甲的编号或甲的工作区，都被拒绝：乙的话没有送到机器人，甲的文件也没有进乙的工作区（授权）', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const theirs = await conversationOn(story, b.token);
  const bytes = Buffer.from('synthetic file of member a, which b names');
  const saved = await putFile(story, a.token, bytes);
  assert.equal(saved.status, 200, saved.answer.text);
  assert.equal((await send(story, a.token, mine, '甲先说一句')).status, 200);
  const spaceOfA = host.calls('send').find((frame) => frame.owner === a.user.id)?.workspace;
  assert.ok(typeof spaceOfA === 'string', NO_WORKSPACE);
  const attempts: Array<Record<string, unknown>> = [
    { files: [{ sha256: saved.sha256, size: bytes.length, name: 'cases-of-a.xlsx' }] },
    { owner: a.user.id },
    { user: a.user.id },
    { workspace: spaceOfA },
  ];
  for (const attempt of attempts) {
    const refused = await send(story, b.token, theirs, '乙想用甲的东西', attempt);
    assert.equal(refused.status, 400, JSON.stringify(Object.keys(attempt)) + ' 要被拒绝：' + refused.text);
  }
  assert.equal(host.calls('send').filter((frame) => frame.owner === b.user.id).length, 0, '这些话都没有送到机器人');
  const opened = host.calls().filter((frame) => frame.owner === b.user.id).at(-1);
  assert.ok(typeof opened?.workspace === 'string' && opened.workspace !== spaceOfA, '乙的调用带的是他自己的工作区');
  assert.deepEqual((await inboxOf(opened.workspace)).map((file) => file.name), [], '甲的文件没有进乙的工作区');
});

test('S16-6 别人看不到他的工作区里的东西：他发给机器人的话和文件名，管理员的页面、命令输出、Hub 的日志和记录里都没有，乙的页面里也没有', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const fileName = 'synthetic-private-' + randomUUID().slice(0, 8) + '.xlsx';
  const words = 'synthetic-private-words-' + randomUUID().slice(0, 8);
  const bytes = Buffer.from('synthetic file of member a: ' + words);
  const saved = await putFile(story, a.token, bytes);
  assert.equal(saved.status, 200, saved.answer.text);
  const sent = await sendWithFiles(story, a.token, mine, words, [{ sha256: saved.sha256, size: bytes.length, name: fileName }]);
  assert.equal(sent.status, 200, sent.text);
  // The control: the host is the one place that hears them, and the scan must find them there.
  const control = '【对照】Hub 转给机器人宿主的调用';
  for (const needle of [fileName, words]) {
    const found = await whereItAppears(story, needle, { members: [a, b], named: { [control]: JSON.stringify(host.frames) } });
    assert.ok(found.includes(control), '对照里要找得到 ' + needle + '：' + found.join('，'));
    assert.deepEqual(found.filter((place) => place !== control && !place.startsWith('成员 ' + A + ' 的页面')), [], needle + ' 只在转给机器人宿主的调用里（和他自己的页面里），不能出现在别人看得到的地方');
  }
});
