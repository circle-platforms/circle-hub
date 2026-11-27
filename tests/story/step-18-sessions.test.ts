// Step 18, the member's conversations live on the Hub: two computers at once, a new computer, a computer that is no longer used, who can
// read a conversation, and the Hub's machine being down. Written from the owner's target page, not from the code, and only through the
// doors a person or a client has: the member door POST /api/bot/v1 and its files, the standard authorization a computer signs in
// with, the member's own page of clients in the console, and the "circle-hub" commands. The bot host on the Hub's machine (Circle's
// side) is a stand-in on the private socket (support/bot.ts) that keeps one conversation per member. Names and addresses are invented.
//
// The design of the conversation sync as a whole (a list of earlier conversations, search by time and mind map, sharing, syncing the
// conversations of the local Circle) is not settled: what today's doors can express is written, the rest is a todo that says what
// it will check.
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
import type { TestUser } from '../../hub/server/testing-real.ts';
import { lacks, type StoryHub } from './support/story-hub.ts';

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

/** Two computers of one member, both able to use the bot today (a computer that signs in agrees to it when the page asks). */
async function twoComputers(story: StoryHub, member: TestUser): Promise<{ macbook: Computer; windows: Computer }> {
  return {
    macbook: await signedInComputer(story, member, 'synthetic-macbook', { scope: 'bot', consent: 'tick-if-asked' }),
    windows: await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' }),
  };
}

// ------------------------------------------------------------------------------------------------------------------ S18-1

// S18-1 两台电脑同时开着。
// 目标：看到的是同一个会话。一边说的话，另一边马上出现。
// 今天（能）：两台电脑进的是同一个机器人会话。一边说的话，另一边大约 1 秒内出现。

test('S18-1 两台电脑同时开着：打开机器人看到的是同一个会话（会话编号相同），Hub 交给宿主的都是同一位成员（今天已有）', SLOW, async (t) => {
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

// S18-2 新电脑第一次登录。
// 目标：连上 Hub 就看到机器人和以前所有的会话，不用搬数据。
// 今天（部分）：登录时同意使用机器人，就能看到机器人和当前这个会话的全部记录。更早的旧会话没有入口。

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

// S18-2 的另一半：更早的旧会话。今天只有当前这一个会话，没有入口列出旧的；等机器人和会话同步的设计定下来，要检查：
//   - 新电脑连上 Hub，不做任何搬运，看到他以前所有的会话（不只当前这一个），每个会话的记录完整；
//   - 以前在别的电脑上做的会话，和机器人里的会话一样在列表里。
test.todo('S18-2 等机器人和会话同步的设计定下来：新电脑第一次登录，连上 Hub 就看到机器人和以前所有的会话，不用搬数据');

// ------------------------------------------------------------------------------------------------------------------ S18-3

// S18-3 在 Windows 10 上。
// 目标：和 MacBook 上一样。通过机器人编译，不需要他电脑上有编译包。
// 今天（部分）：Windows 10 上可以装桌面版和机器人聊天，没有见到实测记录。机器人今天不能编译。
// Hub 分不出电脑是什么系统，也不该分：登录和用机器人的门对 Windows 和 MacBook 一样（S16-2、S18-1 已经用两台电脑写了）。Windows 上的安装和界面是 Circle 一侧的事，这里写不了。
// 等机器人和会话同步的设计定下来，要检查：在 Windows 上让机器人编译，编译在 192.0.2.90 上做，他电脑上没有编译包，结果和在 MacBook 上让机器人编译一样。
test.todo('S18-3 等机器人和会话同步的设计定下来：Windows 10 上通过机器人编译，和 MacBook 上一样，不需要他电脑上有编译包');

// ------------------------------------------------------------------------------------------------------------------ S18-4

// S18-4 一台电脑不用了，或者丢了。
// 目标：他在 Hub 网页上断开这台电脑。会话不受影响，还在 Hub 上。
// 今天（部分）：成员自己断不了，页面上写的是由管理员断开。会话存在 Hub 上，不受影响。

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

// S18-5 会话很多。
// 目标：能按时间和脑图找到。
// 今天（不能）：今天没有会话列表，也不能搜索，界面只显示当前这一个会话。
// 等机器人和会话同步的设计定下来，要检查：
//   - 会话多了以后，他能列出自己的会话，按时间排；
//   - 能按脑图（编译用的脑图的名字或编号）找到做过这张脑图的会话；
//   - 找到的只会是他自己的会话。
test.todo('S18-5 等机器人和会话同步的设计定下来：会话很多时，他能按时间和脑图找到要的那一个');

// ------------------------------------------------------------------------------------------------------------------ S18-6

// S18-6 他想让同事看某一次编译的会话。
// 目标：默认只有他自己能看，管理员也看不到。他可以分享给同事。
// 今天（不能）：今天机器人的会话只有本人能看，管理员也没有查看的入口，不能分享。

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
  assert.ok(aimed.every((frame) => frame.owner === story.admin.user.id), 'Hub 交给宿主的是管理员自己的身份，不是成员的：管理员借不到成员的会话');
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

// S18-6 的分享：他可以把某一次编译的会话分享给同事。分享的入口还没定，等机器人和会话同步的设计定下来，要检查：
//   - 默认只有他自己能看；他分享给同事甲以后，甲读得到这个会话（只读），没分享的同事乙仍然读不到，管理员仍然读不到；
//   - 他收回分享以后，甲读不到了；分享只给了这一个会话，他的别的会话甲读不到。
test.todo('S18-6 等机器人和会话同步的设计定下来：他把某一次编译的会话分享给同事，同事看得到，没分享的人和管理员仍然看不到，收回以后同事也看不到');

// ------------------------------------------------------------------------------------------------------------------ S18-7

// S18-7 192.0.2.90 停机或者升级。
// 目标：这段时间机器人不能用。恢复以后会话都在，没编完的接着编。（物理环境）
// 今天（部分）：今天重启时，排队中的消息不会执行，会留下一条提示。
// 机器人宿主是 Circle 一侧的进程，Hub 一侧能写的是：宿主不在的时候成员得到什么，宿主回来以后什么还在。机器所在的物理环境（停机、升级）本身写不了。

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

// S18-7 的另一半：没编完的接着编。今天机器人不编译，等机器人和会话同步的设计定下来，要检查：
//   - 宿主停机或升级时正在做的编译，恢复以后接着做（或者说明停在哪里、要他重新开始），不是悄悄丢掉；
//   - 停机期间排队中的消息，恢复以后不会在他不知道的情况下被执行（今天重启时排队中的消息不执行，会留下一条提示）。
test.todo('S18-7 等机器人和会话同步的设计定下来：192.0.2.90 停机或升级以后，会话都在，没编完的编译接着编');

// ------------------------------------------------------------------------------------------------------------------ S18-8

// S18-8 上次是在 MacBook 上用本地的 Circle 编的，不是让机器人编的。
// 目标：一样同步到 Hub。在 Windows 上能看到完整的会话，由 Windows 上 Circle 自己的大模型决定能不能接着做。
// 今天（不能）：今天本地的会话只存在他自己的电脑上，不同步。
// Hub 一侧今天没有收本地 Circle 会话的入口（个人同步的入口只同步知识，不同步会话）。等机器人和会话同步的设计定下来，要检查：
//   - MacBook 上用本地 Circle 做的会话同步到 Hub，记在他自己的名下，和机器人的会话一样默认只有他本人能看，管理员也看不到；
//   - 他在 Windows 上登录，看到这个会话的完整记录；能不能接着做，由 Windows 上 Circle 自己连的大模型决定，Hub 不替它做。
test.todo('S18-8 等机器人和会话同步的设计定下来：在 MacBook 上用本地 Circle 编的会话也同步到 Hub，在 Windows 上看得到完整的会话');
