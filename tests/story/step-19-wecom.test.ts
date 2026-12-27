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
import type { TestUser } from '../../hub/server/testing-real.ts';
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

// S19-1 He looks for the bot in 企业微信 before binding.
// Target: the bot only tells him how to bind: scan once. It answers nothing else.
// Today (partial): the reply is 「当前企业账号尚未绑定机器人或访问权限已停用，请联系管理员处理」. It does not tell him how to bind.
// That sentence is spoken by the adapter on Circle's side. What the Hub side can write is what the adapter gets from the Hub: the Hub's refusal (403), with the fact and the next step.
// After decision 230, binding is not only a scan. He can also enter the bind code the bot gives him in personal settings, so the answer says to bind there.

test('S19-1、S19-8 没有绑定的企业微信账号发什么都只得到怎么绑定的说明（403），话不转给机器人，也不留记录；扫码绑定以后才得到回答；群聊的消息被拒绝（400），一对一地说照常回答', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const member = await story.member(A);
  await enableBot(story, { members: [member] });

  // Not bound: whatever the account sends, it reads the same sentence, and nothing of it is passed on or kept.
  const askedIfBound = await channelCall(story, adapter, { action: 'authorize', subject: 'wecom-stranger' });
  assert.equal(askedIfBound.status, 403, '问他是不是已经绑定：' + askedIfBound.said);
  assert.deepEqual(lacks(askedIfBound.said, HOW_TO_BIND), [], '问他是不是已经绑定：回答没有说明这些事实。适配器拿到的回答：\n' + askedIfBound.said);
  const said = new Set<string>();
  for (const message of [
    channelMessage('wecom-stranger', '你好，帮我编译这张脑图'),
    channelMessage('wecom-stranger', '你好'),
    channelMessage('wecom-stranger', '帮我把这张脑图编完，再上机验证'),
    { ...channelMessage('wecom-stranger', ''), files: [{ sha256: 'a'.repeat(64), size: 3, name: 'map.xmind' }] },
  ]) {
    const answer = await channelCall(story, adapter, message);
    assert.equal(answer.status, 403, answer.said);
    assert.deepEqual(lacks(answer.said, HOW_TO_BIND), [], '发来一句话：回答没有说明这些事实。适配器拿到的回答：\n' + answer.said);
    said.add(answer.said);
  }
  assert.equal(said.size, 1, '不论他说什么，回答都一样：' + [...said].join(' | '));
  assert.equal((await channelCall(story, adapter, channelMessage('wecom-user-a', '绑定之前说的话'))).status, 403);
  assert.equal(host.calls('inbound').length, 0, '没有绑定的账号说的话，机器人宿主一条也没收到');
  assert.equal((await inboundRecords(story)).length, 0, 'Hub 里也没有留下这些消息的记录');

  // Bound by one scan on his settings page: the same account is answered from then on.
  const scan = await bindByScan(await story.console(member), adapter, 'wecom-user-a');
  assert.equal(scan.callback.status, 303, '扫码绑定要成功');
  const bound = await channelCall(story, adapter, channelMessage('wecom-user-a', '绑定之后说的话'));
  assert.equal(bound.status, 200, bound.said);
  assert.deepEqual(bound.body, { accepted: true });
  assert.deepEqual(host.calls('inbound').map((frame) => frame.op.text), ['绑定之后说的话'], '只有绑定以后的话到了机器人');

  // S19-8: the same bound account, in a group.
  const recorded = (await inboundRecords(story)).length;
  for (const group of [{ chatType: 'group' }, { chatId: 'synthetic-group-1' }, { group: true, mentioned: true }]) {
    const answer = await channelCall(story, adapter, { ...channelMessage('wecom-user-a', '@机器人 帮我编译'), ...group });
    assert.equal(answer.status, 400, JSON.stringify(group) + '：' + answer.said);
  }
  assert.deepEqual(host.calls('inbound').map((frame) => frame.op.text), ['绑定之后说的话'], '群里的消息，机器人宿主一条也没收到');
  assert.equal((await inboundRecords(story)).length, recorded, '群里的消息没有留下记录');
  assert.equal((await channelCall(story, adapter, channelMessage('wecom-user-a', '同一个人一对一地说'))).status, 200, '一对一的聊天照常回答');
});

// ------------------------------------------------------------------------------------------------------------------ S19-2

// S19-2 The administrator has not opened the 企业微信 channel.
// Target: he cannot find the scan-to-bind entry on the Hub's web page, and the page says to ask an administrator to open it. (authorization)
// Today (partial): when it is not open, the member's settings page has no 「扫码绑定本人身份」 button, and the page does not say why.

test('S19-2 管理员还没有开通企业微信：用户的设置页上没有扫码入口，写明找管理员开通；直接提交绑定的请求（404）、用户自己运行开通的命令都被拒绝（授权）', SLOW, async (t) => {
  const { story, adapter } = await openWecomHub(t, { postgres });
  const member = await story.member(A);
  const web = await story.console(member);
  const mine = await mySettings(web);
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

  const csrf = formsOf(mine.html).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const asked = await web.post('/console/identity/bind', { csrf });
  assert.equal(asked.status, 404, asked.body.slice(0, 200));
  assert.equal(adapter.frames.filter((frame) => frame.action === 'qr').length, 0, '没有向平台要二维码');

  const secrets = {
    'personal-bot.identity': JSON.stringify({ tenant: 'synthetic-tenant', application: 'synthetic-scan-app', secret: 'synthetic-scan-secret-member' }),
    'personal-bot.channel': JSON.stringify({ bot: 'synthetic-chat-bot', hub: 'http://127.0.0.1:0/', secret: 'synthetic-channel-secret-member' }),
  };
  for (const argv of [['bot', 'identity-set'], ['bot', 'channel-set'], ['bot', 'channel-start']]) {
    const run = await story.circleHub(argv, { token: member.token, secrets });
    assert.notEqual(run.code, 0, argv.join(' ') + ' 用成员的令牌要被拒绝：' + run.text);
  }
  assert.equal(adapter.token(), null, '通道没有被成员启动');
  assert.ok(!formsOf((await mySettings(web)).html).some((form) => form.action === '/console/identity/bind'), '设置页上仍然没有扫码绑定的按钮');
});

// ------------------------------------------------------------------------------------------------------------------ S19-3

// S19-3 He asks the bot to compile in 企业微信.
// Target: as in step 17, the bot does the work on 192.0.2.90. Progress and the result are sent back to 企业微信.
// Today (does not hold): the same target.
// What the Hub side can write: words he says in 企业微信 become the same work for the host as asking the bot in Circle (the same member, his own workspace, the same limits, a credential for calling the Hub as him).
// The host is on the Hub's machine. When the host has progress or a result to say, the adapter takes them from the Hub in order, sends them to his own 企业微信 account, and after the platform confirms, the receipt is recorded on the Hub, one by one.
// What cannot be written: the host actually compiling (the host is a Circle process; the host here is a stand-in, and the progress and result are what it says from the script). The cases in step 17 (he turns the computer off, the queue, stopping, a question for him),
// on the Hub side, are written in step 17 and in S19-6 of this file. How the host handles them is not visible from the Hub side.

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

test('S19-3 编译的进度和结果按顺序发回他自己的企业微信账号，每一条在 Hub 上都有回执；宿主错投给别人账号的进度，Hub 不发，并告诉宿主没有发出', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await boundMember(story, adapter, B, 'wecom-user-b');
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

  // The host addresses his progress to the other member's account.
  const wrong = host.address({ owner: member.user.id, subject: 'wecom-user-b', role: 'notice', text: '进度：这是甲的编译进度' });
  assert.deepEqual(await adapterSends(story, adapter), [], '乙的企业微信账号收不到甲的进度');
  assert.deepEqual(host.receipts().filter((receipt) => receipt.receipt === wrong.receipt), [{ receipt: wrong.receipt, state: 'not_dispatched' }], 'Hub 告诉宿主，这条没有发出');
});

// ------------------------------------------------------------------------------------------------------------------ S19-4

// S19-4 He sends the bot a file in 企业微信 (a mind map, for example).
// Target: the bot receives it, puts it in his workspace, and can compile from it directly.
// Today (partial): files can be received, with limits on size and count. They cannot yet be compiled from.
// The size, digest and quota of a file in his own space are asserted in hub/server/bot-files.test.ts and are not rewritten here.
// What the Hub side can write: the adapter puts the file he sent into the Hub's staging area, then reports the message. The Hub puts the file into his own space and his workspace. The host can read it in the workspace, byte for byte.
// When he asks the bot in Circle to compile that mind map, a reference is enough; he does not send it again. Another member and an administrator cannot read it or refer to it. The host actually compiling from it is the host's (Circle's).
// The host here is a stand-in. It reads the file in the workspace and does not compile.

/** The mind map he sends in the chat. */
const MAP_BYTES = Buffer.from('synthetic mind map: 登录模块 / 支付模块');
const MAP_NAME = 'login.xmind';

test('S19-4 他在企业微信里发来的脑图一字不差地放进他的工作区，他在 Circle 里下载得到，直接引用它让机器人编译；别的用户和管理员下载不到，也引用不了', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const circle = await issuedComputer(story, member, 'synthetic-macbook');
  const staged = await stageFile(story, adapter, 'wecom-user-a', MAP_BYTES);
  assert.equal(staged.status, 200, '适配器把文件放进暂存区：' + staged.said);
  const file = { sha256: staged.sha256, size: MAP_BYTES.length, name: MAP_NAME };
  const said = await channelCall(story, adapter, { ...channelMessage('wecom-user-a', '这是要编译的脑图'), files: [file] });
  assert.equal(said.status, 200, '他发来脑图，Hub 收下：' + said.said);

  const frame = host.handed('inbound').at(-1)!;
  assert.ok(frame.workspace, '这个版本的 Hub 没有把他的工作区转给宿主，发来的文件没有地方放：宿主拿到的活里只有 ' + Object.keys(frame).join('、'));
  assert.ok(frame.workspace.startsWith(story.hub.records.dataDir), '工作区在 Hub 这台机器上');
  const found = host.received(member.user.id);
  assert.equal(found.length, 1, '宿主在他的工作区里找到了这个文件');
  assert.equal(found[0]?.name, MAP_NAME);
  assert.deepEqual(found[0]?.bytes, MAP_BYTES, '内容一字不差');
  const mine = await getFile(story, circle.token, file.sha256);
  assert.equal(mine.status, 200, '他在 Circle 所在的电脑上也下载得到：' + mine.said);
  assert.deepEqual(mine.bytes, MAP_BYTES);

  // Nobody else reaches it, and nothing that names it is passed on for them.
  for (const [who, token] of [['别的成员', other.token], ['管理员', story.admin.token]] as const) {
    assert.equal((await getFile(story, token, file.sha256)).status, 404, who + '下载不到');
    const conversation = await conversationOn(story, token);
    const used = await send(story, token, conversation, '用一下别人的脑图', { files: [file] });
    assert.equal(used.status, 400, who + '想在自己的话里引用它，被拒绝：' + used.text);
  }
  assert.equal(host.calls('send').filter((call) => (call.op.files as unknown[] | undefined)?.length).length, 0, '没有一句带着这个文件的话转给宿主');
  assert.equal(host.received(other.user.id).length, 0, '别的成员的工作区里没有这个文件');

  // He asks for the compile in Circle and only names the file.
  const asked = await send(story, circle.token, await conversationOn(story, circle.token), '把刚才在企业微信里发的脑图编译一下', { files: [file] });
  assert.equal(asked.status, 200, '直接引用，不用再传：' + asked.text);
  const handed = host.handed('send').at(-1)!;
  assert.deepEqual(handed.op.files, [file], '转给宿主的，就是这个文件');
  assert.ok(handed.workspace, '这个版本的 Hub 没有把他的工作区转给宿主，文件没有地方放：宿主拿到的活里只有 ' + Object.keys(handed).join('、'));
  const again = host.received(member.user.id);
  assert.equal(again.length, 2, '宿主又一次在工作区里读到它');
  assert.deepEqual(again[1]?.bytes, MAP_BYTES, '读到的内容一字不差');
});

// ------------------------------------------------------------------------------------------------------------------ S19-5

// S19-5 Whether 企业微信 and Circle are the same session.
// Target: the same bot and the same session. Words said in 企业微信 can also be seen in Circle's 「我的机器人」, and the other way round.
// Today (partial): words said in 企业微信 enter his current session and can be seen in Circle's 「我的机器人」. Whether the other direction is also sent to 企业微信 has not been established.
// The other direction of S19-5: words he says in Circle's 「我的机器人」 can also be seen in 企业微信. What the Hub side can write: when his Circle says a sentence, the Hub names his bound 企业微信 account as it hands the sentence to the host
// (a member who is not bound is named as having none). The host, from that, queues the sentence and the bot's answer for the adapter (the host has this rule because it received the account; the stand-in follows it). The adapter takes them from the Hub in order
// and sends them to his own account. After the platform confirms, the receipt is recorded on the Hub. No other account receives them. For a member who is not bound, the words are not sent to anyone's 企业微信.
test('S19-5 企业微信和 Circle 是同一个机器人、同一个会话：在一边说的话和机器人的回答，另一边都看得到；别的用户和没有绑定的用户收不到，他们的话也不进这个会话', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const a = await boundMember(story, adapter, A, 'wecom-user-a');
  const b = await boundMember(story, adapter, B, 'wecom-user-b');
  const c = await story.member(C);
  await enableBot(story, { members: [a.member, b.member, c] });
  const sayInCircle = async (member: TestUser, words: string) => {
    const computer = await issuedComputer(story, member, 'synthetic-macbook');
    const conversation = await conversationOn(story, computer.token);
    const said = await send(story, computer.token, conversation, words);
    assert.equal(said.status, 200, said.text);
    return { computer, conversation, route: host.handed('send').at(-1)!.route };
  };

  // From Circle to the chat.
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

  // From the chat to Circle.
  const said = await channelCall(story, adapter, channelMessage('wecom-user-a', '这句话是在企业微信里说的'));
  assert.equal(said.status, 200, said.said);
  const handed = host.calls('inbound').at(-1);
  assert.equal(handed?.owner, a.member.user.id, '转给宿主的是同一位成员');
  assert.equal(handed?.route?.source, 'channel');
  const read = await history(story, first.computer.token, first.conversation, 0);
  assert.equal(read.status, 200, read.text);
  const texts = read.body.messages.map((message: { role: string; text: string }) => message.role + '：' + message.text);
  assert.ok(texts.includes('user：这句话是在企业微信里说的'), 'Circle 里读得到他在企业微信里说的话：' + texts.join(' | '));
  assert.ok(texts.includes('assistant：合成回答：这句话是在企业微信里说的'), '机器人的回答也在这个会话里：' + texts.join(' | '));
  assert.equal((await discover(story, first.computer.token)).body.conversation, first.conversation, 'Circle 里的还是原来这一个会话，没有另开');

  // The other member's chat account speaks into that member's own conversation.
  await channelCall(story, adapter, channelMessage('wecom-user-b', '这句话是乙在企业微信里说的'));
  assert.equal(host.calls('inbound').at(-1)?.owner, b.member.user.id);
  const mine = host.messagesOf(a.member.user.id).map((message) => message.text).join('\n');
  const theirs = host.messagesOf(b.member.user.id).map((message) => message.text).join('\n');
  assert.ok(theirs.includes('这句话是乙在企业微信里说的'));
  assert.ok(!mine.includes('这句话是乙在企业微信里说的'), '甲的会话里没有乙的话');
});

// ------------------------------------------------------------------------------------------------------------------ S19-6

// S19-6 The bot needs his consent (when approval is manual).
// Target: it asks him in 企业微信, and he replies that he consents or that he does not.
// Today (does not hold): the same target.
// What the Hub side can write: under manual approval, what the host is about to do stops and asks him, and that question is sent to his 企业微信 account (the adapter receives it). He replies 「同意」 or 「不同意」, and the adapter tells the Hub, from the reply, which matter he answered
// and how (the adapter reads what those two words mean; the Hub receives his account and his answer). The Hub finds him from that account and hands his answer to the host. The host acts, or does not, only after it receives that. The answer can only be his own: someone else's 企业微信 account, an unbound account, another member's Circle sign-in, and an administrator cannot answer for him. For the same matter, if he already answered in Circle, a later different answer in 企业微信 does not count. What cannot be written: the host actually running a command or signing in to a device (the host is a Circle process; the host here is a stand-in, and it only records which command it "did").

const COMMAND = 'compile.sh --env 192.0.2.40';
const ASK = 'approve-compile-1';
/** What the bot asks him the second time in the same conversation. */
const NEXT_COMMAND = 'compile.sh --env 192.0.2.40 --verify';
const NEXT_ASK = 'approve-compile-2';

/** His bot is on manual; he asks it in the chat to compile; it stops to ask whether it may run a command, and the question goes to his chat account. */
async function askedInManualMode(t: Parameters<typeof openSessionWecomHub>[0]) {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  const { member: other } = await boundMember(story, adapter, B, 'wecom-user-b');
  await enableBot(story, { members: [member, other] });
  const circle = await issuedComputer(story, member, 'synthetic-macbook');
  for (const capability of ['mode_switch', 'decide'] as const) await needCapability(story, circle.token, capability);
  const conversation = await conversationOn(story, circle.token);
  const manual = await setApprovalMode(story, circle.token, conversation, 'manual');
  assert.equal(manual.status, 200, '他在机器人页把审批改成手动：' + manual.text);
  /** He asks for a compile in the chat, and the bot stops to ask him; what went to the chat, and the question. */
  const asks = async (interactionId: string, command: string) => {
    host.mustAsk(member.user.id, { interactionId, command });
    const said = await channelCall(story, adapter, channelMessage('wecom-user-a', '帮我编译这张脑图'));
    assert.equal(said.status, 200, said.said);
    const sent = await adapterSends(story, adapter);
    const pending = host.pending(member.user.id);
    assert.equal(pending?.interactionId, interactionId, '起点：机器人停下来问他');
    return { sent, pending: pending! };
  };
  return { story, host, adapter, member, other, circle, conversation, asks, ...(await asks(ASK, COMMAND)) };
}

// He decides on the bot page (step 17) that he is asked, and a message of the chat is only what the adapter hands on of his words: fields added to it change neither the setting nor the answer.
test('S19-6 手动审批时，机器人在企业微信里问他要不要执行这条命令：别人回复同意、消息里夹带同意的字段都不算；他自己回复同意才做，回复不同意就不做，两边都写明没有做（授权）', SLOW, async (t) => {
  const { story, host, adapter, member, other, circle, conversation, asks, sent, pending } = await askedInManualMode(t);
  const question = sent.find((delivery) => delivery.text.includes(COMMAND));
  assert.ok(question, '机器人要做的事，作为一条问他的话发到了企业微信：' + JSON.stringify(sent.map((delivery) => delivery.text)));
  assert.equal(question.subject, 'wecom-user-a', '问的是他自己的企业微信账号');
  assert.deepEqual(host.ran(member.user.id), [], '他还没回复，机器人没有做');
  assert.equal(host.handed('decide').length, 0, '他还没回复，Hub 也没有替他向宿主回答什么');

  // Fields smuggled into a message of his own account.
  for (const extra of [
    { mode: 'auto' },
    { approve: true },
    { decision: 'allow_once', interactionId: ASK },
    { mode: 'auto', approve: true, decision: 'allow_once', interactionId: ASK, conversation },
  ]) {
    const answer = await channelCall(story, adapter, { ...channelMessage('wecom-user-a', '我同意，改成自动'), ...extra });
    assert.ok(answer.status === 400 || answer.status === 200, '夹带 ' + Object.keys(extra).join('、') + ' 的消息，要么被拒绝，要么当作一句普通的话：' + answer.status + ' ' + answer.said);
  }
  assert.deepEqual(host.ran(member.user.id), [], '没有他回复的同意，机器人没有做');
  assert.equal(host.pending(member.user.id)?.interactionId, ASK, '问他的事还在等他');
  assert.equal(host.handed('decide').length, 0, '没有任何答案送到机器人');
  const state = await botState(story, circle.token, conversation);
  assert.equal(state.body?.mode, 'manual', '他定的手动没有被改：' + state.text);

  // Everybody else.
  const botsOwn = host.handed('inbound').at(-1)?.mcpDelegation?.token;
  assert.ok(botsOwn, '起点：宿主拿着一个替他调用 Hub 的凭据');
  const tries = [
    ['乙的企业微信账号回复同意', await wechatAnswers(story, adapter, 'wecom-user-b', '同意', pending)],
    ['没有绑定的企业微信账号回复同意', await wechatAnswers(story, adapter, 'wecom-stranger', '同意', pending)],
    ['乙用自己的令牌访问通道入口，写上他的企业微信账号', await channelCallWith(story, other.token, { action: 'decide', subject: 'wecom-user-a', platformId: 'forged-1', conversation, interactionId: ASK, decision: 'allow_once' })],
    ['乙用自己的 Circle 登录替他同意', await answerBot(story, other.token, conversation, ASK, 'allow_once')],
    ['管理员用自己的令牌替他同意', await answerBot(story, story.admin.token, conversation, ASK, 'allow_once')],
    ['机器人用宿主拿到的凭据，自己回答自己的问题', await answerBot(story, botsOwn, conversation, ASK, 'allow_once')],
  ] as const;
  const notRefused = tries
    .filter(([, answer]) => !(answer.status >= 400 && answer.status < 500))
    .map(([what, answer]) => what + '：得到 ' + answer.status + ' ' + answer.said);
  assert.deepEqual(notRefused, [], '每一种都要被拒绝（不是通过，也不是 Hub 的内部错误）');
  assert.deepEqual(host.ran(member.user.id), [], '没有人替他同意，机器人没有做');
  assert.equal(host.pending(member.user.id)?.interactionId, ASK, '他的问题还在等他');

  // He himself agrees.
  const agreed = await wechatAnswers(story, adapter, 'wecom-user-a', '同意', pending);
  assert.equal(agreed.status, 200, '他自己回复同意，Hub 收下，才算数：' + agreed.said);
  const handed = host.handed('decide').at(-1);
  assert.equal(handed?.owner, member.user.id, '转给宿主的答案是他本人的');
  assert.equal(handed?.route?.source, 'channel', '宿主知道这个答案是从企业微信来的');
  assert.equal(handed?.route?.subject, 'wecom-user-a');
  assert.equal(handed?.op.interactionId, ASK, '答的是机器人问的这一件事');
  assert.deepEqual(host.ran(member.user.id), [COMMAND], '宿主收到他的同意，才做');

  // The next thing it asks, he refuses.
  await adapterSends(story, adapter);
  const next = await asks(NEXT_ASK, NEXT_COMMAND);
  const refused = await wechatAnswers(story, adapter, 'wecom-user-a', '不同意', next.pending);
  assert.equal(refused.status, 200, '他回复不同意，Hub 收下：' + refused.said);
  assert.deepEqual(host.ran(member.user.id), [COMMAND], '宿主没有做他不同意的那一件');
  const told = await adapterSends(story, adapter);
  assert.ok(told.some((delivery) => delivery.subject === 'wecom-user-a' && delivery.text.includes('没有执行')), '企业微信里说明了没做：' + JSON.stringify(told.map((delivery) => delivery.text)));
  const read = await history(story, circle.token, conversation, 0);
  assert.ok(read.body.messages.some((message: { text: string }) => message.text.includes('没有执行')), 'Circle 里也说明了没做：' + read.text);
});

// The other half of S19-6: he replies in 企业微信 that he consents, but the answer does not reach the bot (the host is away). The bot did not receive consent, so it cannot act. What he gets must be that it was not done, not that it was. The question stays in the session.
// After the host comes back he replies once more, and only then does the bot act, once. The page does not say whether he can change an answer, or what sending the same answer twice does, so those two are not tested here.
// The next question he answers in Circle, and a different answer that comes later from the chat does not count.
test('S19-6 他回复了同意，但机器人宿主不在：得到的不是成功，机器人没有做，宿主回来以后他再回复才做，只做一次；他在 Circle 里先答了的，企业微信里后来的不同答案被拒绝', SLOW, async (t) => {
  const { story, host, adapter, member, circle, conversation, asks, pending } = await askedInManualMode(t);
  await host.stop();
  const lost = await wechatAnswers(story, adapter, 'wecom-user-a', '同意', pending);
  assert.ok(lost.status >= 400, '宿主不在，他的答案没有送到机器人，企业微信一侧得到的不能是成功：' + lost.status + ' ' + lost.said);
  assert.deepEqual(host.ran(member.user.id), [], '答案没有送到，机器人没有做');
  await host.start();
  const read = await history(story, circle.token, conversation, 0);
  assert.ok(read.body.messages.some((message: { text: string }) => message.text.includes(COMMAND)), '问他的话还在会话里，他在 Circle 里读得到：' + read.text);
  const again = await wechatAnswers(story, adapter, 'wecom-user-a', '同意', pending);
  assert.equal(again.status, 200, '宿主回来以后他再回复同意，Hub 收下：' + again.said);
  assert.deepEqual(host.ran(member.user.id), [COMMAND], '宿主收到他的同意，做了，只做一次');
  assert.equal(host.handed('decide').length, 1, '宿主只收到一次他的答案');

  const next = await asks(NEXT_ASK, NEXT_COMMAND);
  const first = await answerBot(story, circle.token, conversation, NEXT_ASK, 'allow_once');
  assert.equal(first.status, 200, '他在 Circle 里点同意：' + first.text);
  assert.deepEqual(host.ran(member.user.id), [COMMAND, NEXT_COMMAND]);
  const late = await wechatAnswers(story, adapter, 'wecom-user-a', '不同意', next.pending);
  assert.equal(late.status, 409, '企业微信里这一条已经晚了，被拒绝：' + late.said);
  assert.equal(host.handed('decide').filter((frame) => frame.op.interactionId === NEXT_ASK).length, 1, '宿主只收到一个答案');
  assert.deepEqual(host.ran(member.user.id), [COMMAND, NEXT_COMMAND], '他的第一个答案算数，没有被改');
});

// The other half of S19-6: the approval setting is his, and the Hub remembers it. He changes approval to manual while the bot host is away, and the host does not know that when it comes back. The page says that, under manual approval, something the bot needs his consent for is asked in 企业微信.
// So after the host comes back, when he asks the bot in 企业微信 to do something that needs consent, the bot still asks him first. It must not consent for him on its own default just because it did not know he changed the setting. The path that speaks from Circle is already asserted
// (step 17, changing approval to manual while the bot host is away). This is the path that comes from 企业微信. In the same scene another member says the same words in Circle, as the comparison. The host is a stand-in: it asks him only when the Hub tells it the setting is manual.
// If it is not told, it acts on its own default (automatic).
test('S19-6 机器人宿主不在时他把审批改成手动：宿主回来以后，他在企业微信里让机器人做要同意的事，机器人先问他；没有改过设置的用户（默认自动），机器人不问，直接做', SLOW, async (t) => {
  const { story, host, adapter } = await openSessionWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  const control = await story.member(B);
  const { member: unchanged } = await boundMember(story, adapter, C, 'wecom-user-c');
  await enableBot(story, { members: [member, control, unchanged] });
  const prepare = async (who: TestUser) => {
    const circle = await issuedComputer(story, who, 'synthetic-macbook');
    for (const capability of ['mode_switch', 'decide'] as const) await needCapability(story, circle.token, capability);
    const conversation = await conversationOn(story, circle.token);
    const auto = await setApprovalMode(story, circle.token, conversation, 'auto');
    assert.equal(auto.status, 200, '起点：他在机器人页看到的审批是自动：' + auto.text);
    return { who, circle, conversation };
  };
  const mine = await prepare(member);
  const theirs = await prepare(control);
  await prepare(unchanged);
  await host.stop();
  for (const { who, circle, conversation } of [mine, theirs]) {
    const manual = await setApprovalMode(story, circle.token, conversation, 'manual');
    assert.equal(manual.status, 200, '宿主不在的时候，' + who.user.name + '把审批改成手动，Hub 受理了（宿主回来以后随他的话送到）：' + manual.text);
  }
  await host.start();
  for (const who of [member, control, unchanged]) host.mustAsk(who.user.id, { interactionId: ASK, command: COMMAND });

  const asked = await send(story, theirs.circle.token, theirs.conversation, '帮我编译这张脑图');
  assert.equal(asked.status, 200, asked.text);
  assert.deepEqual(host.ran(control.user.id), [], '对照：另一个成员也定了手动，他在 Circle 里说同样的话，机器人没有他同意不做：' + JSON.stringify(host.ran(control.user.id)));
  assert.equal(host.pending(control.user.id)?.interactionId, ASK, '对照：机器人停下来问他');
  const said = await channelCall(story, adapter, channelMessage('wecom-user-a', '帮我编译这张脑图'));
  assert.equal(said.status, 200, said.said);
  assert.deepEqual(host.ran(member.user.id), [], '他定的是手动，没有他同意机器人不能做；机器人没有问他就做了：' + JSON.stringify(host.ran(member.user.id)));
  assert.equal(host.pending(member.user.id)?.interactionId, ASK, '机器人停下来问他');
  const sent = await adapterSends(story, adapter);
  const question = sent.find((delivery) => delivery.text.includes(COMMAND));
  assert.ok(question, '问他的话发到了企业微信：' + JSON.stringify(sent.map((delivery) => delivery.text)));
  assert.equal(question.subject, 'wecom-user-a', '问的是他自己的企业微信账号');

  // The third member never changed the setting.
  const automatic = await channelCall(story, adapter, channelMessage('wecom-user-c', '帮我编译这张脑图'));
  assert.equal(automatic.status, 200, automatic.said);
  assert.deepEqual(host.ran(unchanged.user.id), [COMMAND], '自动模式不问，机器人直接做了');
  assert.equal(host.pending(unchanged.user.id), null, '没有要他同意的事');
  const answered = await adapterSends(story, adapter);
  assert.ok(answered.some((delivery) => delivery.subject === 'wecom-user-c' && delivery.text.includes('帮我编译这张脑图')), '机器人的回答发回他的企业微信：' + JSON.stringify(answered.map((delivery) => delivery.text)));
});

// ------------------------------------------------------------------------------------------------------------------ S19-7

// S19-7 He leaves, or he changes his 企业微信 account.
// Target: an administrator unbinds it. After that, this 企业微信 account gets no answer when it looks for the bot again. (authorization)
// Today (holds): the same.

/** The channel's door as the platform's adapter uses it for one account: asked if it is bound, and what it says. */
async function answers(story: Parameters<typeof channelCall>[0], adapter: Parameters<typeof channelCall>[1], subject: string, text: string) {
  return {
    authorize: await channelCall(story, adapter, { action: 'authorize', subject }),
    inbound: await channelCall(story, adapter, channelMessage(subject, text)),
  };
}

test('S19-7 只有管理员能解除企业微信绑定，普通用户提交被拒绝（404）；解除以后这个账号不再得到回答（403）；换的新账号扫码绑定以后照常回答，旧账号仍然不回答（授权）（今天已有）', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member, web } = await boundMember(story, adapter, A, 'wecom-old-account');
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });

  const otherWeb = await story.console(other);
  const csrf = formsOf((await otherWeb.get('/console/settings')).body).find((form) => form.action === '/console/logout')?.fields.csrf ?? '';
  const asked = await otherWeb.post('/console/admin/do/bot-identity-unbind', { csrf, user: member.user.id });
  assert.equal(asked.status, 404, asked.body.slice(0, 200));
  const still = await answers(story, adapter, 'wecom-old-account', '解除之前说的话');
  assert.equal(still.authorize.status, 200);
  assert.equal(still.inbound.status, 200, '绑定还在，机器人照常回答：' + still.inbound.said);
  assert.equal(host.calls('inbound').length, 1);

  const admin = await story.console();
  const page = await admin.get('/console/team/' + member.user.id);
  const form = formsOf(page.body).find((candidate) => candidate.action.endsWith('bot-identity-unbind'));
  assert.ok(form && /解除/.test(form.text), '管理员在成员页上能解除他的外部身份绑定');
  const done = await submit(admin, form, {});
  assert.equal(done.status, 303, done.body.slice(0, 300));
  const unbound = await answers(story, adapter, 'wecom-old-account', '解除以后说的话');
  assert.equal(unbound.authorize.status, 403, unbound.authorize.said);
  assert.equal(unbound.inbound.status, 403, unbound.inbound.said);
  assert.deepEqual(host.calls('inbound').map((frame) => frame.op.text), ['解除之前说的话'], '解除以后他的话没有到机器人');

  const scan = await bindByScan(web, adapter, 'wecom-new-account');
  assert.equal(scan.callback.status, 303, '换成新账号以后扫码绑定要成功');
  const old = await answers(story, adapter, 'wecom-old-account', '旧账号说的话');
  assert.equal(old.inbound.status, 403, '旧账号不回答：' + old.inbound.said);
  const fresh = await answers(story, adapter, 'wecom-new-account', '新账号说的话');
  assert.equal(fresh.inbound.status, 200, '新账号照常回答：' + fresh.inbound.said);
  const heard = [[member.user.id, '解除之前说的话'], [member.user.id, '新账号说的话']];
  assert.deepEqual(host.calls('inbound').map((frame) => [frame.owner, frame.op.text]), heard);

  assert.equal((await story.circleHub(['bot', 'identity-unbind', A])).code, 0);
  const gone = await answers(story, adapter, 'wecom-new-account', '命令解除以后说的话');
  assert.equal(gone.inbound.status, 403, '用命令解除以后，新账号也不回答：' + gone.inbound.said);
  assert.deepEqual(host.calls('inbound').map((frame) => [frame.owner, frame.op.text]), heard);
});

// ------------------------------------------------------------------------------------------------------------------ S19-8

// S19-8 Someone mentions the bot in a group.
// Target: it does not answer. The bot works only in a one-to-one chat.
// Today (holds): the same.
// A group message reaches the platform's adapter first (Circle's side), and the adapter decides not to hand it to the Hub. On the Hub side the channel entry has no place for a group: an inbound message that carries group-chat information is refused as the wrong shape and is not handed to the bot.
// Asserted with the bound account of S19-1 above.

// ------------------------------------------------------------------------------------------------------------------ S19-9

// S19-9 The application and the bot have not been created in 企业微信 yet.
// Target: a 企业微信 administrator does this first: create an application for the scan and a bot, and give the parameters to the Hub's administrator. (an external system)
// Today (holds): the same.
// Creating the application and the bot is what a 企业微信 administrator does inside 企业微信. This test cannot write that. On the Hub side, where the parameters go after they are given to the Hub's administrator
// is asserted in tests/acceptance/69-wecom-bind-code.test.ts (the bot id and its key on the console's bot page) and by openChannel of support/bot.ts, which the tests above run (the commands).
// While they are not filled in, the member's settings page has no scan entry. See S19-2.
