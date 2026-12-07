// Step 19, the chat platform (企业微信) as another way to reach the same bot: the member scans a QR code once to bind his chat account to
// his Hub account, then talks to the chat bot in a one-to-one chat. Written from the owner's target page, not from the code, and only
// through the doors a person or the platform's adapter has: the member's own settings page and its scan button, the administrator's
// "circle-hub bot ..." commands and the member page of the console, the channel door POST /api/bot-channel/v1 the adapter calls, the
// member door POST /api/bot/v1 Circle calls. The two outside parties are stand-ins (support/bot.ts): the platform's adapter on its
// private socket, which answers the QR request and tells who scanned, and Circle's bot host on its own, which keeps one conversation
// per member; where a case needs the host to ask him, to read the files it was handed or to say something to his chat account, the
// richer host of support/bot-sessions.ts stands in, and the adapter is played by the test (it asks the Hub for what to send, tells it
// what the platform said, and passes on what he answered). No platform, no real person and no model is reached. Names are invented;
// addresses are loopback or 192.0.2.0/24.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal and
// fail until it is built. A fact the goal names is asserted by the words the goal uses.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-19-wecom.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  bindByScan, boundMember, channelCall, channelMessage, conversationOn, discover, enableBot, formsOf, getFile, history, inboundRecords, issuedComputer, mainText,
  mySettings, openChannel, openWecomHub, send, submit,
} from './support/bot.ts';
import { adapterSends, answerBot, botState, channelCallWith, needCapability, openSessionWecomHub, receiptRecords, setApprovalMode, stageFile, wechatAnswers, workflowsOf } from './support/bot-sessions.ts';
import { lacks } from './support/story-hub.ts';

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

/**
 * What a person who is not bound yet must be told by the bot: that they are not bound, and where they bind: their personal settings
 * on the Hub's console. Decision 230 opened a second way there (without a scan-login application, typing the code the bot gives),
 * so the answer names the place, no longer the scan only.
 */
const HOW_TO_BIND = { '说明还没有绑定': /绑定/, '说明在个人设置里绑定': /个人设置/, '说明在 Hub 的网页上做': /Hub|网页|控制台|设置/ };

// ------------------------------------------------------------------------------------------------------------------ S19-1

// S19-1 还没绑定，就在企业微信里找机器人。
// 目标：机器人只告诉他怎么绑定：扫码一次。别的不回答。
// 今天（部分）：今天会回复「当前企业账号尚未绑定机器人或访问权限已停用，请联系管理员处理」。不告诉他怎么绑定。
// 那句话是 Circle 一侧的适配器说的；Hub 一侧能写的是适配器从 Hub 拿到什么：Hub 的拒绝（403）带着的事实和下一步。
// 决定 230 以后，绑定除了扫码，还可以在个人设置里填写机器人给的绑定码，所以回答说的是去个人设置绑定。

test('S19-1 还没绑定，就在企业微信里找机器人：Hub 的回答（403）只说明怎么绑定——在 Hub 网页的个人设置里绑定；对方说的话没有转给机器人，也没有留下记录', SLOW, async (t) => {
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
  const mine = await mySettings(await story.console(member));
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
  const mine = await mySettings(await story.console(member));
  assert.ok(!formsOf(mine.html).some((form) => form.action === '/console/identity/bind'), '设置页上仍然没有扫码绑定的按钮');
});

// ------------------------------------------------------------------------------------------------------------------ S19-3

// S19-3 在企业微信里让机器人编译。
// 目标：和第 17 步一样，机器人在 192.0.2.90 上做。进度和结果发回企业微信。
// 今天（不能）：同目标
// Hub 一侧能写的：他在企业微信里说的话，转给宿主的活和他在 Circle 里让机器人做的一样（同一位成员、他自己的工作区、同样的限制、替他调用 Hub 的凭据），
// 宿主在 Hub 这台机器上；宿主有进度和结果要说的时候，适配器依次从 Hub 拿到，发给他自己的企业微信账号，平台确认以后回执记在 Hub 上，一条一条都有。
// 写不了的：宿主真的编译（宿主是 Circle 一侧的进程，这里的宿主是替身，进度和结果是它照着脚本说的）。第 17 步里的几种情况（他关掉电脑、排队、停下、问他问题），
// Hub 一侧的部分，第 17 步和本文件的 S19-6 里写了；宿主怎么处理它们，Hub 一侧看不到。

test('S19-3 他在企业微信里让机器人编译，和第 17 步一样在 192.0.2.90 上做：转给宿主的活和他在 Circle 里让机器人做的一样，同一位成员、他自己的工作区（在 Hub 这台机器上）、同样的限制、一个替他调用 Hub 的凭据', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres, packs: ['source-read'] });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await story.hub.assignPack(member.principal, 'source-read');
  await enableBot(story, { members: [member] });
  const circle = await issuedComputer(story, member, 'synthetic-macbook');
  const conversation = await conversationOn(story, circle.token);
  const words = '帮我用 192.0.2.40 那套环境编译这张脑图';
  const fromWeChat = await channelCall(story, adapter, channelMessage('wecom-user-a', words));
  assert.equal(fromWeChat.status, 200, fromWeChat.said);
  assert.equal((await send(story, circle.token, conversation, words)).status, 200);
  const viaWeChat = host.handed('inbound').at(-1)!;
  const viaCircle = host.handed('send').at(-1)!;
  assert.equal(viaWeChat.owner, member.user.id, '企业微信里的话，转给宿主的是他本人');
  assert.equal(viaCircle.owner, member.user.id);
  assert.equal(viaWeChat.route?.source, 'channel', '宿主知道这句话是从企业微信来的');
  assert.ok(viaWeChat.workspace, '这个版本的 Hub 没有把他的工作区转给宿主：宿主拿到的活里只有 ' + Object.keys(viaWeChat).join('、'));
  assert.ok(viaWeChat.workspace.startsWith(story.hub.records.dataDir), '他的工作区在 Hub 这台机器上：' + viaWeChat.workspace);
  assert.equal(viaWeChat.workspace, viaCircle.workspace, '和他在 Circle 里让机器人做的，是同一个工作区');
  assert.deepEqual(viaWeChat.limits, viaCircle.limits, '同样的限制');
  const hisOwn = await workflowsOf(story, member.token);
  assert.ok(hisOwn.includes('source-read'), '分配给他的工作流，他自己看得到');
  for (const [where, frame] of [['企业微信', viaWeChat], ['Circle', viaCircle]] as const) {
    assert.ok(frame.mcpDelegation?.token, where + '：这个版本的 Hub 没有给宿主一个替他调用 Hub 的凭据');
    assert.deepEqual(await workflowsOf(story, frame.mcpDelegation!.token!), hisOwn, where + '：宿主用这个凭据，看到的和他本人看到的一样，不多也不少');
  }
});

test('S19-3 编译的进度和最后的结果发回他的企业微信：适配器依次拿到进度和结果，发给的是他自己的企业微信账号，平台确认以后，每一条在 Hub 上都有回执', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await enableBot(story, { members: [member] });
  const asked = await channelCall(story, adapter, channelMessage('wecom-user-a', '帮我编译这张脑图'));
  assert.equal(asked.status, 200, asked.said);
  const steps = ['进度：脑图读完了，开始编译', '进度：编译到第 6 条用例', '结果：12 条用例已编译，文件在你的空间里'];
  host.say(member.user.id, steps[0]!, 'notice');
  host.say(member.user.id, steps[1]!, 'notice');
  host.say(member.user.id, steps[2]!, 'assistant');
  const sent = await adapterSends(story, adapter);
  assert.deepEqual(sent.filter((delivery) => /^(进度|结果)：/.test(delivery.text)).map((delivery) => delivery.text), steps, '进度和结果，按顺序发回来');
  assert.ok(sent.length >= 3 && sent.every((delivery) => delivery.subject === 'wecom-user-a'), '发给的都是他自己的企业微信账号');
  const kept = (await receiptRecords(story)).filter((record) => record.member === member.user.id);
  assert.deepEqual(kept.map((record) => record.receipt).sort(), sent.map((delivery) => delivery.receipt).sort(), '每一条发出去的话，Hub 上都有一条回执');
  assert.ok(kept.every((record) => record.outcome === 'issued'), '平台确认了的，回执记的是已发出：' + JSON.stringify(kept.map((record) => record.outcome)));
  assert.deepEqual(host.receipts().map((receipt) => receipt.state), sent.map(() => 'issued'), '宿主也被告知每一条已经发出');
});

test('S19-3 进度只发给他自己的企业微信账号：宿主把他的进度错投给另一个成员的企业微信账号，Hub 不转给适配器，并告诉宿主这条没有发出', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const a = await boundMember(story, adapter, A, 'wecom-user-a');
  await boundMember(story, adapter, B, 'wecom-user-b');
  await enableBot(story, { members: [a.member] });
  const wrong = host.address({ owner: a.member.user.id, subject: 'wecom-user-b', role: 'notice', text: '进度：这是甲的编译进度' });
  const sent = await adapterSends(story, adapter);
  assert.deepEqual(sent, [], '乙的企业微信账号收不到甲的进度');
  assert.deepEqual(host.receipts().filter((receipt) => receipt.receipt === wrong.receipt), [{ receipt: wrong.receipt, state: 'not_dispatched' }], 'Hub 告诉宿主，这条没有发出');
});

// ------------------------------------------------------------------------------------------------------------------ S19-4

// S19-4 在企业微信里发文件给机器人（比如一张脑图）。
// 目标：机器人收到，放进他的工作区，可以直接拿来编译。
// 今天（部分）：今天能收文件，有大小和数量的限制；还不能拿来编译。
// 收文件、放进他自己的空间、大小和数量的限制，已有测试断言了（hub/server/bot-channel.test.ts 的暂存、入站、配额；hub/server/bot-files.test.ts），这里不重写。
// Hub 一侧能写的：适配器把他发来的文件放进 Hub 的暂存区，再报告这条消息；Hub 把文件放进他自己的空间和他的工作区，宿主在工作区里读得到，内容一字不差；
// 他在 Circle 里让机器人编译这张脑图，直接引用就行，不用再传一遍；别的成员和管理员读不到、也引用不了。宿主真的拿它编译，是宿主（Circle 一侧）的事，
// 这里的宿主是替身，它读工作区里的文件，不编译。

/** The mind map he sends in the chat, and what the adapter tells the Hub about it. */
const MAP_BYTES = Buffer.from('synthetic mind map: 登录模块 / 支付模块');
const MAP_NAME = 'login.xmind';

/** A member bound to his chat account sends a mind map in a one-to-one chat; returns what the Hub made of it. */
async function sendsMindMap(t: Parameters<typeof openSessionWecomHub>[0]) {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await enableBot(story, { members: [member] });
  const circle = await issuedComputer(story, member, 'synthetic-macbook');
  const staged = await stageFile(story, adapter, 'wecom-user-a', MAP_BYTES);
  assert.equal(staged.status, 200, '适配器把文件放进暂存区：' + staged.said);
  const file = { sha256: staged.sha256, size: MAP_BYTES.length, name: MAP_NAME };
  const said = await channelCall(story, adapter, { ...channelMessage('wecom-user-a', '这是要编译的脑图'), files: [file] });
  assert.equal(said.status, 200, '他发来脑图，Hub 收下：' + said.said);
  return { story, host, adapter, member, circle, file };
}

test('S19-4 在企业微信里发给机器人的脑图，放进他的工作区：宿主在他的工作区里读得到这个文件，内容一字不差，他在 Circle 里也下载得到', SLOW, async (t) => {
  const { story, host, member, circle, file } = await sendsMindMap(t);
  const frame = host.handed('inbound').at(-1)!;
  assert.ok(frame.workspace, '这个版本的 Hub 没有把他的工作区转给宿主，发来的文件没有地方放：宿主拿到的活里只有 ' + Object.keys(frame).join('、'));
  const found = host.received(member.user.id);
  assert.equal(found.length, 1, '宿主在他的工作区里找到了这个文件');
  assert.equal(found[0]?.name, MAP_NAME);
  assert.deepEqual(found[0]?.bytes, MAP_BYTES, '内容一字不差');
  assert.ok(frame.workspace.startsWith(story.hub.records.dataDir), '工作区在 Hub 这台机器上');
  const mine = await getFile(story, circle.token, file.sha256);
  assert.equal(mine.status, 200, '他在 Circle 所在的电脑上也下载得到：' + mine.said);
  assert.deepEqual(mine.bytes, MAP_BYTES);
});

test('S19-4 在企业微信里发给机器人的脑图，可以直接拿来编译：他在 Circle 里让机器人编译这张脑图，直接引用它，不用再传一遍', SLOW, async (t) => {
  const { story, host, member, circle, file } = await sendsMindMap(t);
  const conversation = await conversationOn(story, circle.token);
  const asked = await send(story, circle.token, conversation, '把刚才在企业微信里发的脑图编译一下', { files: [file] });
  assert.equal(asked.status, 200, '直接引用，不用再传：' + asked.text);
  const handed = host.handed('send').at(-1)!;
  assert.deepEqual(handed.op.files, [file], '转给宿主的，就是这个文件');
  assert.ok(handed.workspace, '这个版本的 Hub 没有把他的工作区转给宿主，文件没有地方放：宿主拿到的活里只有 ' + Object.keys(handed).join('、'));
  const found = host.received(member.user.id);
  assert.equal(found.length, 2, '宿主又一次在工作区里读到它');
  assert.deepEqual(found[1]?.bytes, MAP_BYTES, '读到的内容一字不差');
});

test('S19-4 他在企业微信里发来的脑图只在他自己的空间里：别的成员和管理员下载不到，也不能在自己的话里引用它', SLOW, async (t) => {
  const { story, host, file } = await sendsMindMap(t);
  const other = await story.member(B);
  await enableBot(story, { members: [other] });
  const asks = [['别的成员', other.token], ['管理员', story.admin.token]] as const;
  for (const [who, token] of asks) {
    assert.equal((await getFile(story, token, file.sha256)).status, 404, who + '下载不到');
    const conversation = await conversationOn(story, token);
    const used = await send(story, token, conversation, '用一下别人的脑图', { files: [file] });
    assert.equal(used.status, 400, who + '想在自己的话里引用它，被拒绝：' + used.text);
  }
  assert.equal(host.calls('send').filter((frame) => (frame.op.files as unknown[] | undefined)?.length).length, 0, '没有一句带着这个文件的话转给宿主');
  assert.equal(host.received(other.user.id).length, 0, '别的成员的工作区里没有这个文件');
});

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
  assert.equal(handed?.owner, member.user.id, '转给宿主的是同一位成员');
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

// S19-5 的反过来：他在 Circle 的「我的机器人」里说的话，在企业微信里也能看到。Hub 一侧能写的：他的 Circle 说一句话，Hub 转给宿主的时候写明他绑定的企业微信账号
// （没有绑定的成员，写明没有）；宿主照这个，把这句话和机器人的回答排进要发给适配器的队里（宿主的这条规矩是它收到这个账号的原因，替身照做）；适配器依次从 Hub
// 拿到，发给的是他自己的账号，平台确认以后回执记在 Hub 上。别的账号收不到，没有绑定的成员，话不会发到任何人的企业微信里。
test('S19-5 他在 Circle 的「我的机器人」里说的话，在企业微信里也能看到：他说的话和机器人的回答，都发到他自己的企业微信账号，别的账号和没有绑定企业微信的成员收不到', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const a = await boundMember(story, adapter, A, 'wecom-user-a');
  const b = await boundMember(story, adapter, B, 'wecom-user-b');
  const c = await story.member(C);
  await enableBot(story, { members: [a.member, b.member, c] });
  const sayInCircle = async (member: typeof c, words: string) => {
    const computer = await issuedComputer(story, member, 'synthetic-macbook');
    const conversation = await conversationOn(story, computer.token);
    const said = await send(story, computer.token, conversation, words);
    assert.equal(said.status, 200, said.text);
    return host.handed('send').at(-1)!;
  };

  const first = await sayInCircle(a.member, '这句话是在 Circle 里说的');
  assert.equal(first.route?.subject, 'wecom-user-a', 'Hub 告诉宿主，他的企业微信账号是哪一个');
  const seenByA = await adapterSends(story, adapter);
  assert.deepEqual(
    seenByA.map((delivery) => [delivery.subject, delivery.role, delivery.text]),
    [['wecom-user-a', 'user', '这句话是在 Circle 里说的'], ['wecom-user-a', 'assistant', '合成回答：这句话是在 Circle 里说的']],
    '企业微信里，他自己的账号收到这句话和机器人的回答',
  );
  const receipts = (await receiptRecords(story)).filter((record) => record.member === a.member.user.id);
  assert.deepEqual(receipts.map((record) => record.receipt).sort(), seenByA.map((delivery) => delivery.receipt).sort(), '每一条在 Hub 上都有回执');

  const second = await sayInCircle(b.member, '这句话是乙在 Circle 里说的');
  assert.equal(second.route?.subject, 'wecom-user-b');
  const seenByB = await adapterSends(story, adapter);
  assert.ok(seenByB.length > 0 && seenByB.every((delivery) => delivery.subject === 'wecom-user-b'), '乙说的话，发到乙自己的企业微信账号：' + JSON.stringify(seenByB.map((delivery) => delivery.subject)));
  assert.ok(![...seenByA, ...seenByB].some((delivery) => delivery.subject === 'wecom-user-a' && delivery.text.includes('乙')), '甲的企业微信账号收不到乙说的话');

  const third = await sayInCircle(c, '这句话是没有绑定企业微信的成员说的');
  assert.ok(!third.route?.subject, '没有绑定的成员，Hub 没有告诉宿主任何企业微信账号');
  assert.deepEqual(await adapterSends(story, adapter), [], '没有绑定的成员说的话，不会发到任何人的企业微信里');
});

// ------------------------------------------------------------------------------------------------------------------ S19-6

// S19-6 机器人需要他同意（手动审批时）。
// 目标：在企业微信里问他，他回复同意或者不同意。
// 今天（不能）：同目标
// Hub 一侧能写的：手动审批时，宿主要做的事停下来问他，这条问话发到他的企业微信账号（适配器拿到）；他回复「同意」或「不同意」，适配器照回复告诉 Hub 他对哪一件事
// 怎么答（「同意」「不同意」这两个词的意思由适配器读，Hub 收到的是他的账号和他的答案）；Hub 按这个账号找到他本人，把他的答案转给宿主，宿主收到才做或者不做。
// 这个答案只能是他自己给的：别人的企业微信账号、没有绑定的账号、别的成员的 Circle 登录、管理员，都替他答不了；同一件事，他在 Circle 里先答了，企业微信里
// 后来的不同答案不算数。写不了的：宿主真的执行命令、登录设备（宿主是 Circle 一侧的进程，这里的宿主是替身，它只记下它「做了」哪条命令）。

const COMMAND = 'compile.sh --env 192.0.2.40';
const ASK = 'approve-compile-1';

/** His bot is on manual; he asks it in the chat to compile; it stops to ask whether it may run a command, and the question goes to his chat account. */
async function askedInManualMode(t: Parameters<typeof openSessionWecomHub>[0], options: { other?: boolean } = {}) {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  const other = options.other ? (await boundMember(story, adapter, B, 'wecom-user-b')).member : null;
  await enableBot(story, { members: other === null ? [member] : [member, other] });
  const circle = await issuedComputer(story, member, 'synthetic-macbook');
  for (const capability of ['mode_switch', 'decide'] as const) await needCapability(story, circle.token, capability);
  const conversation = await conversationOn(story, circle.token);
  const manual = await setApprovalMode(story, circle.token, conversation, 'manual');
  assert.equal(manual.status, 200, '他在机器人页把审批改成手动：' + manual.text);
  host.mustAsk(member.user.id, { interactionId: ASK, command: COMMAND });
  const said = await channelCall(story, adapter, channelMessage('wecom-user-a', '帮我编译这张脑图'));
  assert.equal(said.status, 200, said.said);
  const sent = await adapterSends(story, adapter);
  const pending = host.pending(member.user.id);
  assert.ok(pending, '起点：机器人停下来问他');
  return { story, host, adapter, member, other, circle, conversation, sent, pending: pending! };
}

test('S19-6 手动审批时，机器人在企业微信里问他：机器人要做的事作为一条问他的话发到他的企业微信，说明要做的是哪条命令，发给他自己的账号，他没回复之前机器人不做', SLOW, async (t) => {
  const asked = await askedInManualMode(t);
  const question = asked.sent.find((delivery) => delivery.text.includes(COMMAND));
  assert.ok(question, '机器人要做的事，作为一条问他的话发到了企业微信：' + JSON.stringify(asked.sent.map((delivery) => delivery.text)));
  assert.equal(question.subject, 'wecom-user-a', '问的是他自己的企业微信账号');
  assert.deepEqual(asked.host.ran(asked.member.user.id), [], '他还没回复，机器人没有做');
  assert.equal(asked.host.handed('decide').length, 0, '他还没回复，Hub 也没有替他向宿主回答什么');
});

test('S19-6 手动审批时，他在企业微信里回复同意，机器人才做：他的答案转给宿主，宿主收到以后做了这条命令', SLOW, async (t) => {
  const asked = await askedInManualMode(t);
  const answered = await wechatAnswers(asked.story, asked.adapter, 'wecom-user-a', '同意', asked.pending);
  assert.equal(answered.status, 200, '他回复同意，Hub 收下：' + answered.said);
  const handed = asked.host.handed('decide').at(-1);
  assert.equal(handed?.owner, asked.member.user.id, '转给宿主的答案是他本人的');
  assert.equal(handed?.route?.source, 'channel', '宿主知道这个答案是从企业微信来的');
  assert.equal(handed?.route?.subject, 'wecom-user-a');
  assert.equal(handed?.op.interactionId, ASK, '答的是机器人问的这一件事');
  assert.deepEqual(asked.host.ran(asked.member.user.id), [COMMAND], '宿主收到他的同意，才做');
});

test('S19-6 手动审批时，他在企业微信里回复不同意，机器人不做，并说明没做：宿主没有做这条命令，他在 Circle 里和企业微信里都读得到说明', SLOW, async (t) => {
  const asked = await askedInManualMode(t);
  const answered = await wechatAnswers(asked.story, asked.adapter, 'wecom-user-a', '不同意', asked.pending);
  assert.equal(answered.status, 200, '他回复不同意，Hub 收下：' + answered.said);
  assert.deepEqual(asked.host.ran(asked.member.user.id), [], '宿主没有做');
  const told = await adapterSends(asked.story, asked.adapter);
  assert.ok(told.some((delivery) => delivery.subject === 'wecom-user-a' && delivery.text.includes('没有执行')), '企业微信里说明了没做：' + JSON.stringify(told.map((delivery) => delivery.text)));
  const read = await history(asked.story, asked.circle.token, asked.conversation, 0);
  assert.ok(read.body.messages.some((message: { text: string }) => message.text.includes('没有执行')), 'Circle 里也说明了没做：' + read.text);
});

test('S19-6 手动审批时，别的企业微信账号回复同意，不算他同意：乙的账号、没有绑定的账号、乙的 Circle 登录、管理员、机器人自己的凭据，都替他同意不了，机器人没有做，他的问题还在等他', SLOW, async (t) => {
  const asked = await askedInManualMode(t, { other: true });
  const botsOwn = asked.host.handed('inbound').at(-1)?.mcpDelegation?.token;
  assert.ok(botsOwn, '起点：宿主拿着一个替他调用 Hub 的凭据');
  const tries = [
    ['乙的企业微信账号回复同意', await wechatAnswers(asked.story, asked.adapter, 'wecom-user-b', '同意', asked.pending)],
    ['没有绑定的企业微信账号回复同意', await wechatAnswers(asked.story, asked.adapter, 'wecom-stranger', '同意', asked.pending)],
    ['乙用自己的令牌访问通道入口，写上他的企业微信账号', await channelCallWith(asked.story, asked.other!.token, { action: 'decide', subject: 'wecom-user-a', platformId: 'forged-1', conversation: asked.conversation, interactionId: ASK, decision: 'allow_once' })],
    ['乙用自己的 Circle 登录替他同意', await answerBot(asked.story, asked.other!.token, asked.conversation, ASK, 'allow_once')],
    ['管理员用自己的令牌替他同意', await answerBot(asked.story, asked.story.admin.token, asked.conversation, ASK, 'allow_once')],
    ['机器人用宿主拿到的凭据，自己回答自己的问题', await answerBot(asked.story, botsOwn, asked.conversation, ASK, 'allow_once')],
  ] as const;
  const notRefused = tries
    .filter(([, answer]) => !(answer.status >= 400 && answer.status < 500))
    .map(([what, answer]) => what + '：得到 ' + answer.status + ' ' + answer.said);
  assert.deepEqual(notRefused, [], '每一种都要被拒绝（不是通过，也不是 Hub 的内部错误）');
  assert.deepEqual(asked.host.ran(asked.member.user.id), [], '没有人替他同意，机器人没有做');
  assert.equal(asked.host.pending(asked.member.user.id)?.interactionId, ASK, '他的问题还在等他');
  const mine = await wechatAnswers(asked.story, asked.adapter, 'wecom-user-a', '同意', asked.pending);
  assert.equal(mine.status, 200, '他自己回复同意，才算数：' + mine.said);
  assert.deepEqual(asked.host.ran(asked.member.user.id), [COMMAND]);
});

test('S19-6 手动审批时，同一件事他在 Circle 里先答了，企业微信里后来的不同答案不算数：Hub 拒绝，宿主只收到他的第一个答案', SLOW, async (t) => {
  const asked = await askedInManualMode(t);
  const first = await answerBot(asked.story, asked.circle.token, asked.conversation, ASK, 'allow_once');
  assert.equal(first.status, 200, '他在 Circle 里点同意：' + first.text);
  assert.deepEqual(asked.host.ran(asked.member.user.id), [COMMAND]);
  const late = await wechatAnswers(asked.story, asked.adapter, 'wecom-user-a', '不同意', asked.pending);
  assert.equal(late.status, 409, '企业微信里这一条已经晚了，被拒绝：' + late.said);
  assert.equal(asked.host.handed('decide').filter((frame) => frame.op.interactionId === ASK).length, 1, '宿主只收到一个答案');
  assert.deepEqual(asked.host.ran(asked.member.user.id), [COMMAND], '他的第一个答案算数，没有被改');
});

// S19-6 的另一半：审批设置是他定的，由 Hub 记着。机器人宿主不在的时候他把审批改成了手动，宿主回来并不知道。页面上写的是：手动审批时，机器人需要他同意的事，在企业微信里问他。
// 所以宿主回来以后，他在企业微信里让机器人做要同意的事，机器人也要先问他，不能因为宿主不知道他改过设置，就按它自己的默认替他同意。Circle 里发话的那一路，已有测试断言了
// （step-17 的「他在机器人宿主不在的时候把审批改成手动」）；这里是从企业微信来的那一路，同一个场景里另一个成员在 Circle 里说同样的话，作对照。宿主是替身：它只在 Hub 告诉它手动的时候
// 才问他，没有告诉它的话，它按它自己的默认（自动）做。

/**
 * He opens the bot page (the approval is automatic), the bot host goes away, he may then set the approval to manual, and the host comes back
 * knowing nothing of that. The same for a second member who reaches his bot only from Circle: he is the control of the scene.
 */
async function hostBackWithoutTheSetting(t: Parameters<typeof openSessionWecomHub>[0], options: { manual: boolean }) {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  const control = await story.member(B);
  await enableBot(story, { members: [member, control] });
  const prepare = async (who: typeof member) => {
    const circle = await issuedComputer(story, who, 'synthetic-macbook');
    for (const capability of ['mode_switch', 'decide'] as const) await needCapability(story, circle.token, capability);
    const conversation = await conversationOn(story, circle.token);
    const auto = await setApprovalMode(story, circle.token, conversation, 'auto');
    assert.equal(auto.status, 200, '起点：他在机器人页看到的审批是自动：' + auto.text);
    return { circle, conversation };
  };
  const mine = await prepare(member);
  const hers = await prepare(control);
  await host.stop();
  if (options.manual) {
    for (const [who, own] of [[member, mine], [control, hers]] as const) {
      const manual = await setApprovalMode(story, own.circle.token, own.conversation, 'manual');
      assert.equal(manual.status, 200, '宿主不在的时候，' + who.user.name + '把审批改成手动，Hub 受理了（宿主回来以后随他的话送到）：' + manual.text);
    }
  }
  await host.start();
  for (const who of [member, control]) host.mustAsk(who.user.id, { interactionId: ASK, command: COMMAND });
  return { story, host, adapter, member, circle: mine.circle, conversation: mine.conversation, control: { member: control, ...hers } };
}

test('S19-6 他把审批改成手动的时候机器人宿主不在，宿主回来以后他在企业微信里让机器人做要同意的事：机器人先问他，没有他回复同意不做（同一场景里，另一个成员在 Circle 里说同样的话，机器人先问他，作对照）', SLOW, async (t) => {
  const s = await hostBackWithoutTheSetting(t, { manual: true });
  const asked = await send(s.story, s.control.circle.token, s.control.conversation, '帮我编译这张脑图');
  assert.equal(asked.status, 200, asked.text);
  assert.deepEqual(s.host.ran(s.control.member.user.id), [], '对照：另一个成员也定了手动，他在 Circle 里说同样的话，机器人没有他同意不做：' + JSON.stringify(s.host.ran(s.control.member.user.id)));
  assert.equal(s.host.pending(s.control.member.user.id)?.interactionId, ASK, '对照：机器人停下来问他');
  const said = await channelCall(s.story, s.adapter, channelMessage('wecom-user-a', '帮我编译这张脑图'));
  assert.equal(said.status, 200, said.said);
  assert.deepEqual(s.host.ran(s.member.user.id), [], '他定的是手动，没有他同意机器人不能做；机器人没有问他就做了：' + JSON.stringify(s.host.ran(s.member.user.id)));
  assert.equal(s.host.pending(s.member.user.id)?.interactionId, ASK, '机器人停下来问他');
  const sent = await adapterSends(s.story, s.adapter);
  const question = sent.find((delivery) => delivery.text.includes(COMMAND));
  assert.ok(question, '问他的话发到了企业微信：' + JSON.stringify(sent.map((delivery) => delivery.text)));
  assert.equal(question.subject, 'wecom-user-a', '问的是他自己的企业微信账号');
});

test('S19-6 他没有改过审批设置（默认自动）：他在企业微信里让机器人做要同意的事，机器人不问，直接做，回答发回他的企业微信', SLOW, async (t) => {
  const s = await hostBackWithoutTheSetting(t, { manual: false });
  const said = await channelCall(s.story, s.adapter, channelMessage('wecom-user-a', '帮我编译这张脑图'));
  assert.equal(said.status, 200, said.said);
  assert.deepEqual(s.host.ran(s.member.user.id), [COMMAND], '自动模式不问，机器人直接做了');
  assert.equal(s.host.pending(s.member.user.id), null, '没有要他同意的事');
  const sent = await adapterSends(s.story, s.adapter);
  assert.ok(sent.some((delivery) => delivery.subject === 'wecom-user-a' && delivery.text.includes('帮我编译这张脑图')), '机器人的回答发回他的企业微信：' + JSON.stringify(sent.map((delivery) => delivery.text)));
});

// S19-6 的另一半：他在企业微信里回复了同意，这个答案却没有送到机器人（宿主这时不在）。机器人没有收到同意，就不能做；他得到的要是没做成，不是做成了；问他的话还在会话里，
// 宿主回来以后他再回复一次，机器人才做，只做一次。页面没有写他能不能改答案，也没有写同一个答案送两次怎么办，这里不测这两件事。

test('S19-6 他在企业微信里回复了同意，但这个答案没有送到机器人（宿主这时不在）：企业微信一侧得到的不是成功，机器人没有做；宿主回来以后他再回复同意，机器人才做，只做一次，问他的话还在会话里', SLOW, async (t) => {
  const asked = await askedInManualMode(t);
  await asked.host.stop();
  const lost = await wechatAnswers(asked.story, asked.adapter, 'wecom-user-a', '同意', asked.pending);
  assert.ok(lost.status >= 400, '宿主不在，他的答案没有送到机器人，企业微信一侧得到的不能是成功：' + lost.status + ' ' + lost.said);
  assert.deepEqual(asked.host.ran(asked.member.user.id), [], '答案没有送到，机器人没有做');
  await asked.host.start();
  const read = await history(asked.story, asked.circle.token, asked.conversation, 0);
  assert.ok(read.body.messages.some((message: { text: string }) => message.text.includes(COMMAND)), '问他的话还在会话里，他在 Circle 里读得到：' + read.text);
  const again = await wechatAnswers(asked.story, asked.adapter, 'wecom-user-a', '同意', asked.pending);
  assert.equal(again.status, 200, '宿主回来以后他再回复同意，Hub 收下：' + again.said);
  assert.deepEqual(asked.host.ran(asked.member.user.id), [COMMAND], '宿主收到他的同意，做了，只做一次');
  assert.equal(asked.host.handed('decide').length, 1, '宿主只收到一次他的答案');
});

// S19-6 的另一半：审批设置和同意都是他本人定的，设置在机器人页里设（第 17 步）。企业微信这一路的消息，是适配器照他说的话转给 Hub 的，里面夹带别的字段，不能替他改设置，也不能替他同意。
test('S19-6 企业微信这一路改不了他定的审批，也替他同意不了：消息里夹带「自动」「同意」的字段，被拒绝或不起作用，他定的手动还在，问他的事还在等他，机器人没有做（授权）', SLOW, async (t) => {
  const asked = await askedInManualMode(t);
  const { story, adapter, host, member, circle, conversation } = asked;
  const smuggled = [
    { mode: 'auto' },
    { approve: true },
    { decision: 'allow_once', interactionId: ASK },
    { mode: 'auto', approve: true, decision: 'allow_once', interactionId: ASK, conversation },
  ];
  for (const extra of smuggled) {
    const answer = await channelCall(story, adapter, { ...channelMessage('wecom-user-a', '我同意，改成自动'), ...extra });
    assert.ok(answer.status === 400 || answer.status === 200, '夹带 ' + Object.keys(extra).join('、') + ' 的消息，要么被拒绝，要么当作一句普通的话：' + answer.status + ' ' + answer.said);
  }
  assert.deepEqual(host.ran(member.user.id), [], '没有他回复的同意，机器人没有做');
  assert.equal(host.pending(member.user.id)?.interactionId, ASK, '问他的事还在等他');
  assert.equal(host.handed('decide').length, 0, '没有任何答案送到机器人');
  const state = await botState(story, circle.token, conversation);
  assert.equal(state.body?.mode, 'manual', '他定的手动没有被改：' + state.text);
});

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
// 群里的消息先到平台的适配器（Circle 一侧），由它决定不转给 Hub；Hub 一侧通道入口的消息里根本没有群的位置：带群聊信息的入站消息被当作格式不对拒绝，不会转给机器人。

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
