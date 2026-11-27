// Step 19, the chat platform (企业微信) as another way to reach the same bot: the member scans a QR code once to bind his chat account to
// his Hub account, then talks to the chat bot in a one-to-one chat. Written from the owner's target page, not from the code, and only
// through the doors a person or the platform's adapter has: the member's own settings page and its scan button, the administrator's
// "circle-hub bot ..." commands and the member page of the console, the channel door POST /api/bot-channel/v1 the adapter calls, the
// member door POST /api/bot/v1 Circle calls. The two outside parties are stand-ins (support/bot.ts): the platform's adapter on its
// private socket, which answers the QR request and tells who scanned, and Circle's bot host on its own, which keeps one conversation
// per member. No platform, no real person and no model is reached. Names are invented; addresses are loopback or 192.0.2.0/24.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal and
// fail until it is built. A fact the goal names is asserted by the words the goal uses.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-19-wecom.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  bindByScan, boundMember, channelCall, channelMessage, conversationOn, discover, enableBot, formsOf, history, inboundRecords, issuedComputer, mainText, myClients,
  openChannel, openWecomHub, submit,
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

/** What a person who is not bound yet must be told by the bot: how to bind, which is to scan once, and where. */
const HOW_TO_BIND = { '说明还没有绑定': /绑定/, '说明办法是扫码': /扫码/, '说明在 Hub 的网页上做': /Hub|网页|控制台|设置/ };

// ------------------------------------------------------------------------------------------------------------------ S19-1

// S19-1 还没绑定，就在企业微信里找机器人。
// 目标：机器人只告诉他怎么绑定：扫码一次。别的不回答。
// 今天（部分）：今天会回复「当前企业账号尚未绑定机器人或访问权限已停用，请联系管理员处理」。不告诉他怎么绑定。
// 那句话是 Circle 一侧的适配器说的；Hub 一侧能写的是适配器从 Hub 拿到什么：Hub 的拒绝（403）带着的事实和下一步。

test('S19-1 还没绑定，就在企业微信里找机器人：Hub 的回答（403）只说明怎么绑定——在 Hub 的网页上扫码绑定一次；他说的话没有交给机器人，也没有留下记录', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  await story.member(A);
  await enableBot(story);
  for (const [what, op] of [['问他是不是已经绑定', { action: 'authorize', subject: 'wecom-stranger' }], ['发来一句话', channelMessage('wecom-stranger', '你好，帮我编译这张脑图')]] as const) {
    const answer = await channelCall(story, adapter, op);
    assert.equal(answer.status, 403, what + '：' + answer.said);
    assert.deepEqual(lacks(answer.said, HOW_TO_BIND), [], what + '：回答没有说明这些事实。适配器拿到的回答：\n' + answer.said);
  }
  assert.equal(host.calls('inbound').length, 0, '没有绑定的账号说的话，机器人宿主一条也没收到');
  assert.equal((await inboundRecords(story)).length, 0, 'Hub 里也没有留下他这条消息的记录');
});

test('S19-1 别的不回答：没绑定的账号发什么（文字、只有文件、不同的话），得到的都是同一个说明，不论他说什么都不看内容（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  await story.member(A);
  await enableBot(story);
  const asked = [
    channelMessage('wecom-stranger', '你好'),
    channelMessage('wecom-stranger', '帮我把这张脑图编完，再上机验证'),
    { ...channelMessage('wecom-stranger', ''), files: [{ sha256: 'a'.repeat(64), size: 3, name: 'map.xmind' }] },
  ];
  const said = new Set<string>();
  for (const op of asked) {
    const answer = await channelCall(story, adapter, op);
    assert.equal(answer.status, 403, answer.said);
    said.add(answer.said);
  }
  assert.equal(said.size, 1, '不论他说什么，回答都一样：' + [...said].join(' | '));
  assert.equal(host.calls('inbound').length, 0);
});

test('S19-1 他在 Hub 网页上扫码绑定以后，同一个企业微信账号再发话，机器人才回答（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  assert.equal((await channelCall(story, adapter, channelMessage('wecom-user-a', '绑定之前说的话'))).status, 403);
  const web = await story.console(member);
  const scan = await bindByScan(web, adapter, 'wecom-user-a');
  assert.equal(scan.callback.status, 303, '扫码绑定要成功');
  const after = await channelCall(story, adapter, channelMessage('wecom-user-a', '绑定之后说的话'));
  assert.equal(after.status, 200, after.said);
  assert.deepEqual(after.body, { accepted: true });
  assert.deepEqual(host.calls('inbound').map((frame) => frame.op.text), ['绑定之后说的话'], '只有绑定以后的话到了机器人');
});

// ------------------------------------------------------------------------------------------------------------------ S19-2

// S19-2 管理员还没有开通企业微信这个通道。
// 目标：他在 Hub 网页上找不到扫码绑定的入口，页面说明要找管理员开通。（授权）
// 今天（部分）：今天没开通时，成员的设置页上就没有「扫码绑定本人身份」这个按钮，页面也不说明原因。

test('S19-2 管理员还没有开通企业微信这个通道：成员的设置页上没有「扫码绑定本人身份」，页面说明要找管理员开通', SLOW, async (t) => {
  const { story } = await openWecomHub(t, { postgres });
  const member = await story.member(A);
  const mine = await myClients(await story.console(member));
  assert.ok(!formsOf(mine.html).some((form) => form.action === '/console/identity/bind') && !/扫码绑定本人身份/.test(mine.text), '没开通的时候，设置页上不能有扫码绑定的按钮');
  const page = mainText(mine.html);
  assert.deepEqual(
    lacks(page, {
      '说明扫码绑定要管理员处理': /(扫码|绑定|企业微信)[\s\S]{0,60}管理员|管理员[\s\S]{0,60}(扫码|绑定|企业微信)/,
      '说明管理员要做的是开通': /(开通|启用)[\s\S]{0,40}管理员|管理员[\s\S]{0,40}(开通|启用)/,
    }),
    [],
    '设置页上没有说明为什么没有扫码绑定的入口、要找谁。设置页上写的是：\n' + page.slice(0, 700),
  );
});

test('S19-2 管理员还没有开通：直接提交扫码绑定的请求也不行，Hub 拒绝（404），没有绑定任何人（今天已有）', SLOW, async (t) => {
  const { story, adapter } = await openWecomHub(t, { postgres });
  const member = await story.member(A);
  const web = await story.console(member);
  const csrf = formsOf((await web.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const asked = await web.post('/console/identity/bind', { csrf });
  assert.equal(asked.status, 404, asked.body.slice(0, 200));
  assert.equal(adapter.frames.filter((frame) => frame.action === 'qr').length, 0, '没有向平台要二维码');
});

test('S19-2 成员自己开通不了：普通成员用自己的令牌运行 circle-hub bot identity-set、channel-set、channel-start 都被拒绝，设置页上仍然没有扫码入口（授权）（今天已有）', SLOW, async (t) => {
  const { story, adapter } = await openWecomHub(t, { postgres });
  const member = await story.member(A);
  const secrets = {
    'personal-bot.identity': JSON.stringify({ tenant: 'synthetic-tenant', application: 'synthetic-scan-app', secret: 'synthetic-scan-secret-member' }),
    'personal-bot.channel': JSON.stringify({ bot: 'synthetic-chat-bot', hub: 'http://127.0.0.1:0/', secret: 'synthetic-channel-secret-member' }),
  };
  for (const argv of [['bot', 'identity-set'], ['bot', 'channel-set'], ['bot', 'channel-start']]) {
    const run = await story.circleHub(argv, { token: member.token, secrets });
    assert.notEqual(run.code, 0, argv.join(' ') + ' 用成员的令牌要被拒绝：' + run.text);
  }
  assert.equal(adapter.token(), null, '通道没有被成员启动');
  const mine = await myClients(await story.console(member));
  assert.ok(!formsOf(mine.html).some((form) => form.action === '/console/identity/bind'), '设置页上仍然没有扫码绑定的按钮');
});

// ------------------------------------------------------------------------------------------------------------------ S19-3

// S19-3 在企业微信里让机器人编译。
// 目标：和第 17 步一样，机器人在 192.0.2.90 上做。进度和结果发回企业微信。
// 今天（不能）：同目标
// 「发回企业微信」这一半，通道今天已经能做：机器人有话要对他说时，适配器取走这条投递，投出去以后回执记在 Hub 上（已发出、被拒收、没有确认各是各的记录），
// 已有测试断言了（hub/server/bot-channel.test.ts 的 next / receipt 部分），这里不重写。机器人编译这一半，等机器人和会话同步的设计定下来，要检查：
//   - 他在企业微信里让机器人编译，编译在 192.0.2.90 上做，第 17 步的每一种情况（他关掉电脑、排队、停下、问他问题）对这条路同样适用；
//   - 编译的进度和最后的结果，作为机器人的话发回他的企业微信，每一条在 Hub 上都有回执。
test.todo('S19-3 等机器人和会话同步的设计定下来：在企业微信里让机器人编译，和第 17 步一样在 192.0.2.90 上做，进度和结果发回企业微信');

// ------------------------------------------------------------------------------------------------------------------ S19-4

// S19-4 在企业微信里发文件给机器人（比如一张脑图）。
// 目标：机器人收到，放进他的工作区，可以直接拿来编译。
// 今天（部分）：今天能收文件，有大小和数量的限制；还不能拿来编译。
// 收文件、放进他自己的空间、大小和数量的限制，已有测试断言了（hub/server/bot-channel.test.ts 的暂存、入站、配额；hub/server/bot-files.test.ts），这里不重写。
// 等机器人和会话同步的设计定下来，要检查：他在企业微信里发来的脑图，机器人收到以后放在他的工作区里，他让机器人编译时直接用它，不用再传一遍。
test.todo('S19-4 等机器人和会话同步的设计定下来：在企业微信里发给机器人的脑图，放进他的工作区，可以直接拿来编译');

// ------------------------------------------------------------------------------------------------------------------ S19-5

// S19-5 企业微信和 Circle 是不是同一个会话。
// 目标：是同一个机器人、同一个会话。在企业微信里说的话，在 Circle 的「我的机器人」里也能看到，反过来也一样。
// 今天（部分）：今天在企业微信里说的话，进的是他当前的这个会话，在 Circle 的「我的机器人」里能看到。反过来是不是也会发到企业微信，还没查清。

test('S19-5 企业微信和 Circle 是同一个机器人、同一个会话：他在企业微信里说的话，在 Circle 的「我的机器人」里读得到，机器人的回答也在同一个会话里（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await enableBot(story, { members: [member] });
  const computer = await issuedComputer(story, member, 'synthetic-macbook');
  const conversation = await conversationOn(story, computer.token);
  const said = await channelCall(story, adapter, channelMessage('wecom-user-a', '这句话是在企业微信里说的'));
  assert.equal(said.status, 200, said.said);
  const read = await history(story, computer.token, conversation, 0);
  assert.equal(read.status, 200, read.text);
  const texts = read.body.messages.map((message: { role: string; text: string }) => message.role + '：' + message.text);
  assert.ok(texts.includes('user：这句话是在企业微信里说的'), 'Circle 里读得到他在企业微信里说的话：' + texts.join(' | '));
  assert.ok(texts.includes('assistant：合成回答：这句话是在企业微信里说的'), '机器人的回答也在这个会话里：' + texts.join(' | '));
  assert.equal((await discover(story, computer.token)).body.conversation, conversation, 'Circle 里的还是原来这一个会话，没有另开');
  const handed = host.calls('inbound').at(-1);
  assert.equal(handed?.owner, member.user.id, '交给宿主的是同一位成员');
  assert.equal(handed?.route?.source, 'channel');
});

test('S19-5 另一个成员的企业微信账号说的话，进的是他自己的会话，不在这个会话里（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const a = await boundMember(story, adapter, A, 'wecom-user-a');
  const b = await boundMember(story, adapter, B, 'wecom-user-b');
  await enableBot(story, { members: [a.member, b.member] });
  await channelCall(story, adapter, channelMessage('wecom-user-b', '这句话是乙在企业微信里说的'));
  const mine = host.messagesOf(a.member.user.id).map((message) => message.text).join('\n');
  const theirs = host.messagesOf(b.member.user.id).map((message) => message.text).join('\n');
  assert.ok(theirs.includes('这句话是乙在企业微信里说的'));
  assert.ok(!mine.includes('这句话是乙在企业微信里说的'), '甲的会话里没有乙的话');
  assert.equal(host.calls('inbound').at(-1)?.owner, b.member.user.id);
});

// S19-5 的反过来：他在 Circle 的「我的机器人」里说的话，在企业微信里也能看到。今天是不是会发过去还没查清，发过去的路径（宿主有话要对他说、适配器取走、回执）
// 在通道里是有的；等机器人和会话同步的设计定下来，要检查：他在 Circle 里说一句话，企业微信里他的机器人对话里也出现这句话和机器人的回答，每条在 Hub 上有回执。
test.todo('S19-5 等机器人和会话同步的设计定下来：他在 Circle 的「我的机器人」里说的话，在企业微信里也能看到');

// ------------------------------------------------------------------------------------------------------------------ S19-6

// S19-6 机器人需要他同意（手动审批时）。
// 目标：在企业微信里问他，他回复同意或者不同意。
// 今天（不能）：同目标
// 等机器人和会话同步的设计定下来，要检查：手动审批时，机器人要做的事（执行命令、登录设备）作为一条问他的话发到他的企业微信；他回复「同意」，机器人才做；
// 回复「不同意」，机器人不做，并说明没做；别的企业微信账号回复同意，不算他同意；同一件事他在 Circle 里先点了同意，企业微信里的这条随之作废。
test.todo('S19-6 等机器人和会话同步的设计定下来：手动审批时，机器人在企业微信里问他，他回复同意或不同意');

// ------------------------------------------------------------------------------------------------------------------ S19-7

// S19-7 他离职，或者换了企业微信账号。
// 目标：管理员解除绑定。解除以后，这个企业微信账号再找机器人，就不回答了。（授权）
// 今天（能）：同目标

/** The channel's door as the platform's adapter uses it for one account: asked if it is bound, and what it says. */
async function answers(story: Parameters<typeof channelCall>[0], adapter: Parameters<typeof channelCall>[1], subject: string, text: string) {
  return {
    authorize: await channelCall(story, adapter, { action: 'authorize', subject }),
    inbound: await channelCall(story, adapter, channelMessage(subject, text)),
  };
}

test('S19-7 他离职，管理员在成员页上解除他的企业微信绑定：这个企业微信账号再找机器人，不回答（403），机器人宿主一条也没收到（授权）（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await enableBot(story, { members: [member] });
  const before = await answers(story, adapter, 'wecom-user-a', '解除之前说的话');
  assert.equal(before.authorize.status, 200);
  assert.equal(before.inbound.status, 200, '起点：绑定着的时候机器人回答：' + before.inbound.said);
  const admin = await story.console();
  const page = await admin.get('/console/team/' + member.user.id);
  const form = formsOf(page.body).find((candidate) => candidate.action.endsWith('bot-identity-unbind'));
  assert.ok(form && /解除/.test(form.text), '管理员在成员页上能解除他的外部身份绑定');
  const done = await submit(admin, form, {});
  assert.equal(done.status, 200, done.body.slice(0, 300));
  const after = await answers(story, adapter, 'wecom-user-a', '解除以后说的话');
  assert.equal(after.authorize.status, 403, after.authorize.said);
  assert.equal(after.inbound.status, 403, after.inbound.said);
  assert.deepEqual(host.calls('inbound').map((frame) => frame.op.text), ['解除之前说的话'], '解除以后他的话没有到机器人');
});

test('S19-7 他换了企业微信账号：解除以后，新账号扫码绑定，旧账号仍然不回答，新账号照常回答，进的还是他这一个会话（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member, web } = await boundMember(story, adapter, A, 'wecom-old-account');
  await enableBot(story, { members: [member] });
  assert.equal((await story.circleHub(['bot', 'identity-unbind', A])).code, 0);
  const scan = await bindByScan(web, adapter, 'wecom-new-account');
  assert.equal(scan.callback.status, 303, '换成新账号以后扫码绑定要成功');
  const old = await answers(story, adapter, 'wecom-old-account', '旧账号说的话');
  assert.equal(old.inbound.status, 403, '旧账号不回答：' + old.inbound.said);
  const fresh = await answers(story, adapter, 'wecom-new-account', '新账号说的话');
  assert.equal(fresh.inbound.status, 200, '新账号照常回答：' + fresh.inbound.said);
  assert.deepEqual(host.calls('inbound').map((frame) => [frame.owner, frame.op.text]), [[member.user.id, '新账号说的话']]);
});

test('S19-7 只有管理员能解除：普通成员提交解除别人绑定的表单，被拒绝（404），绑定还在，那个企业微信账号照常回答（授权）（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const a = await boundMember(story, adapter, A, 'wecom-user-a');
  const b = await story.member(B);
  await enableBot(story, { members: [a.member, b] });
  const web = await story.console(b);
  const csrf = formsOf((await web.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const asked = await web.post('/console/admin/do/bot-identity-unbind', { csrf, user: a.member.user.id });
  assert.equal(asked.status, 404, asked.body.slice(0, 200));
  const still = await channelCall(story, adapter, channelMessage('wecom-user-a', '还在绑定着'));
  assert.equal(still.status, 200, still.said);
  assert.equal(host.calls('inbound').length, 1);
});

// ------------------------------------------------------------------------------------------------------------------ S19-8

// S19-8 有人在群里 @ 机器人。
// 目标：不回答。机器人只在一对一的聊天里工作。
// 今天（能）：同目标
// 群里的消息先到平台的适配器（Circle 一侧），由它决定不转给 Hub；Hub 一侧通道入口的消息里根本没有群的位置：带群聊信息的入站消息被当作格式不对拒绝，不会交给机器人。

test('S19-8 有人在群里 @ 机器人：通道入口只认一对一的聊天，带群聊信息的入站消息被拒绝（400），机器人宿主一条也没收到（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await enableBot(story, { members: [member] });
  for (const group of [{ chatType: 'group' }, { chatId: 'synthetic-group-1' }, { group: true, mentioned: true }]) {
    const answer = await channelCall(story, adapter, { ...channelMessage('wecom-user-a', '@机器人 帮我编译'), ...group });
    assert.equal(answer.status, 400, JSON.stringify(group) + '：' + answer.said);
  }
  assert.equal(host.calls('inbound').length, 0, '群里的消息，机器人宿主一条也没收到');
  assert.equal((await inboundRecords(story)).length, 0);
  assert.equal((await channelCall(story, adapter, channelMessage('wecom-user-a', '同一个人一对一地说'))).status, 200, '一对一的聊天照常回答');
});

// ------------------------------------------------------------------------------------------------------------------ S19-9

// S19-9 企业微信里还没有建好应用和机器人。
// 目标：这一步要企业微信的管理员先做：建一个扫码用的应用和一个机器人，把参数给 Hub 的管理员。（外部系统）
// 今天（能）：同目标
// 建应用和机器人是企业微信管理员在企业微信里做的事，这里写不了。Hub 一侧：参数给了 Hub 的管理员以后，填在哪里，
// 已有测试断言了（hub/server/cli-admin.test.ts 对控制台机器人页上租户标识、登录应用标识、登录应用密钥、机器人标识、通道机器人密钥的检查）；
// 没填的时候成员的设置页上没有扫码入口，见 S19-2。
