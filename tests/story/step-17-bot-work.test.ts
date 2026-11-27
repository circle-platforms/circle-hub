// Step 17, the bot works for him: what the bot does for a member while he is away, what it asks him, whose rights it works with, where
// what it delivers is kept, and what he is told when the model it speaks with fails. Written from the owner's target page, not from
// the code, and only through the doors a person or a client has: the member door POST /api/bot/v1 and its files (Circle's page
// "我的机器人"), the MCP tools a signed-in computer calls, the console's pages and the "circle-hub" commands. The bot host on the
// Hub's machine (Circle's side) is a stand-in on the private socket (support/bot.ts) that keeps one conversation per member and calls
// no model; where a case needs the bot to compile, occupy an environment or verify on a device, the Hub has no entry for it yet and
// the case is a todo that says what it will check. Names and addresses are invented.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal and
// fail until it is built.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-17-bot-work.test.ts
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  botCall, conversationOn, enableBot, getFile, history, issuedComputer, newModelKey, openBotHub, send, signedInComputer, stop,
} from './support/bot.ts';
import { NAME, connectPlm, lacks, openStory, readPlm } from './support/story-hub.ts';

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

// ------------------------------------------------------------------------------------------------------------------ S17-1

// S17-1 机器人能做的事。
// 目标：和他电脑上的 Circle 一样：问答、查脑图、占用环境、编译、上机验证。第 08 到 15 步里的每一种情况，对机器人同样适用。
// 今天（不能）：同目标
// 今天机器人只聊天、读他发的附件，Hub 一侧没有机器人做这些事的入口。要检查的是：第 08 到 15 步的每一个情况（读业务系统、权限、占用和释放测试环境、
// 编译、交接……），换成机器人去做，得到同样的结果、同样的说明；机器人做的事在 Hub 上的记录里，和他本人做的一样，能查到是谁、用什么身份。
test.todo('S17-1 等机器人和会话同步的设计定下来：机器人能做和他电脑上的 Circle 一样的事（问答、查脑图、占用环境、编译、上机验证），第 08 到 15 步的每种情况对机器人同样适用');

// ------------------------------------------------------------------------------------------------------------------ S17-2

// S17-2 他关掉电脑，或者断了网。
// 目标：机器人在 192.0.2.90 上继续编。他回来以后看到进度和结果。
// 今天（不能）：同目标（今天机器人不编译；回答在 Hub 一侧生成，电脑断了不影响，这一半今天就成立）

test('S17-2 他关掉电脑（话刚发出去，连接就断了）：Hub 不撤回交给机器人的活，机器人做完，他换一台电脑回来，读得到当时的话、中途的进度和最后的回答（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const evening = await issuedComputer(story, member, 'synthetic-evening-laptop');
  const morning = await issuedComputer(story, member, 'synthetic-morning-desktop');
  const conversation = await conversationOn(story, evening.token);
  const hold = host.holdNextSend();
  t.after(async () => hold.release());
  const closed = new AbortController();
  const sending = botCall(story, evening.token, { action: 'send', conversation, request: randomUUID(), text: '把这张脑图编完' }, { signal: closed.signal }).catch(() => 'closed');
  await hold.arrived;
  closed.abort();
  assert.equal(await sending, 'closed', '电脑关了，这一边的连接断了');
  host.say(member.user.id, '进度：脑图读完了，开始编译', 'notice');
  hold.release();
  await hold.finished;
  const read = await history(story, morning.token, conversation, 0);
  assert.equal(read.status, 200, read.text);
  const lines = read.body.messages.map((message: { role: string; text: string }) => message.role + '：' + message.text);
  assert.deepEqual(lines, ['user：把这张脑图编完', 'notice：进度：脑图读完了，开始编译', 'assistant：合成回答：把这张脑图编完'], '他回来读到的：');
  assert.equal(host.cancelled, 0, 'Hub 没有因为这台电脑断了，就撤回交给机器人的活');
});

// S17-2 的另一半：机器人在 192.0.2.90 上继续编译。今天机器人不编译，等机器人和会话同步的设计定下来，要检查：
//   - 他让机器人编译以后关掉电脑、断网，编译在 Hub 的机器上继续；Hub 上看得到这次编译在进行（任务页上有它，写明是机器人替他做的）；
//   - 他回来（任何一台电脑）打开机器人，看到编译的进度和结果，和编译在他电脑上做完一样。
test.todo('S17-2 等机器人和会话同步的设计定下来：他关掉电脑或断网，机器人在 192.0.2.90 上继续编译；他回来以后看到进度和结果');

// ------------------------------------------------------------------------------------------------------------------ S17-3

// S17-3 机器人要执行命令、登录设备，需要他同意。
// 目标：机器人页就是移植过来的 Circle 对话页，审批设置和 Circle 一样，默认自动：自动模式不问；手动模式把要同意的事留在会话里，他在任何一台电脑上点同意。
// 今天（不能）：同目标
// 等机器人和会话同步的设计定下来，要检查：
//   - 默认是自动：机器人要执行命令、登录设备时不问他，直接做，做过什么记在会话里；
//   - 他在机器人页把审批改成手动：机器人要做同样的事时，把「要不要同意」留在会话里，没有他的同意不做；
//   - 他在另一台电脑上点同意，机器人接着做；点不同意，机器人不做，会话里写明没做；
//   - 别的成员看不到这条待同意的事，也点不了。
test.todo('S17-3 等机器人和会话同步的设计定下来：默认自动，机器人不问；手动模式把要同意的事留在会话里，他在任何一台电脑上点同意，机器人才做');

// ------------------------------------------------------------------------------------------------------------------ S17-4

// S17-4 机器人编到一半有问题要问他。
// 目标：问题留在会话里。他在任何一台电脑上回答，机器人接着做。
// 今天（部分）：今天机器人可以在对话里向他提问。

test('S17-4 机器人编到一半有问题要问他：问题留在会话里，他在另一台电脑上读得到，在那台电脑上回答，回答写明是回答哪个问题，机器人接着做（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const first = await issuedComputer(story, member, 'synthetic-first-computer');
  const second = await issuedComputer(story, member, 'synthetic-second-computer');
  const conversation = await conversationOn(story, first.token);
  const question = host.say(member.user.id, '这一条用例要不要按最新的命令树改？', 'assistant');
  const seen = await history(story, second.token, conversation, 0);
  assert.ok(seen.body.messages.some((message: { id: string }) => message.id === question.id), '问题留在会话里，另一台电脑读得到：' + seen.text);
  const answered = await send(story, second.token, conversation, '要改', { replyTo: question.id });
  assert.equal(answered.status, 200, answered.text);
  const handed = host.calls('send').at(-1);
  assert.equal(handed?.owner, member.user.id, '回答属于他本人的会话');
  assert.equal(handed?.op.replyTo, question.id, '回答写明是回答哪个问题');
  assert.equal(handed?.op.text, '要改', '回答的内容原样交给机器人');
});

// ------------------------------------------------------------------------------------------------------------------ S17-5

// S17-5 他想让机器人停下。
// 目标：在任何一台电脑上说停就停，和第 12 步一样说明停在哪里。
// 今天（部分）：今天能让机器人停下正在进行的回答。

test('S17-5 他在另一台电脑上说停：Hub 把停止交给他这个会话的机器人（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const first = await issuedComputer(story, member, 'synthetic-first-computer');
  const second = await issuedComputer(story, member, 'synthetic-second-computer');
  const conversation = await conversationOn(story, first.token);
  const stopped = await stop(story, second.token, conversation);
  assert.equal(stopped.status, 200, stopped.text);
  const asked = host.calls('stop');
  assert.equal(asked.length, 1, '停止的请求交给了机器人宿主');
  assert.equal(asked[0]?.owner, member.user.id, '停的是他自己的机器人');
  assert.equal(asked[0]?.op.conversation, conversation, '停的是他这个会话');
});

// S17-5 的另一半：说停以后，机器人像第 12 步那样说明停在哪里（做到了哪一步、哪些已经做完不会撤销、哪些没做）。今天机器人不编译，等设计定下来再写。
test.todo('S17-5 等机器人和会话同步的设计定下来：他在任何一台电脑上说停，机器人的编译就停，和第 12 步一样说明停在哪里');

// ------------------------------------------------------------------------------------------------------------------ S17-6

// S17-6 机器人用谁的权限。
// 目标：和他这个 Hub 成员的权限保持一致。他能读 PLM，机器人才能读；他能用的环境和工作流，机器人才能用。不多也不少。
// 今天（不能）：今天机器人只能聊天、读他发的附件，用不了他的环境和工作流。

test('S17-6 机器人以成员的身份调用 Hub：成员没被分配的工作流和业务系统，机器人也看不到、用不了；分配以后，机器人马上能用，和他本人电脑上的 Circle 得到一模一样的回答（今天已有；机器人一侧用他的第二个登录代替）', SLOW, async (t) => {
  // The bot's calls into the Hub have no door of their own yet. Whatever it is, it can only call as the member, with the member's own
  // sign-in; so the bot's side is a second signed-in client of the same member, next to the Circle on his computer, and the Hub must
  // give both exactly the same, before and after the administrator assigns. What the refusal says is step 08's business, not asserted.
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  const member = await story.member(A);
  const desktop = await signedInComputer(story, member, 'synthetic-desktop', { scope: 'bot', consent: 'tick-if-asked' });
  const bot = await signedInComputer(story, member, 'synthetic-bot-host', { scope: 'bot', consent: 'tick-if-asked' });
  const both = async () => {
    const rows = [];
    for (const side of [desktop, bot]) {
      const packs = (await (await story.mcp({ token: side.token })).call('list_task_packs', {})).out.packs.map((pack) => pack.id);
      const told = await readPlm(story, { ...member, token: side.token });
      rows.push({ packs, isError: told.isError, codes: told.codes, said: told.said });
    }
    return rows as [(typeof rows)[number], (typeof rows)[number]];
  };
  const same = (rows: Awaited<ReturnType<typeof both>>, when: string) => {
    assert.deepEqual([rows[1].packs, rows[1].isError, rows[1].codes], [rows[0].packs, rows[0].isError, rows[0].codes], when + '：机器人得到的和他电脑上的 Circle 得到的一样');
  };

  const nothing = await both();
  same(nothing, '什么都没分配');
  assert.ok(!nothing[0].packs.includes('source-read'), '没分配给他的工作流，两边都看不到');
  assert.equal(nothing[0].isError, true, '没分配给他的工作流，两边都用不了：\n' + nothing[0].said);

  await story.hub.assignPack(member.principal, 'source-read');
  const flowOnly = await both();
  same(flowOnly, '只分配了工作流');
  assert.ok(flowOnly[0].packs.includes('source-read'), '分配工作流以后，两边马上都看得到');
  assert.equal(flowOnly[0].isError, true, '业务系统还没分配给他，两边都读不了：\n' + flowOnly[0].said);

  const assigned = await story.circleHub(['resource', 'assign', await story.resourceId(NAME.plm), '--all']);
  assert.equal(assigned.code, 0, assigned.text);
  const everything = await both();
  same(everything, '业务系统也分配了');
  assert.equal(everything[0].isError, false, '分配业务系统以后，两边马上都读得到：\n' + everything[0].said);
});

// S17-6 的另一半：机器人自己的调用路径。今天机器人用不了他的环境和工作流，Hub 也没有机器人代他调用 Hub 的入口。等机器人和会话同步的设计定下来，要检查：
//   - 机器人代他调 Hub 时，Hub 看到的就是他这个成员（任务页、调用记录里写的是他，并标明经机器人），不是管理员，也不是共用账号；
//   - 他被停用、被撤销某个业务系统以后，机器人下一次调用就按新的权限来，不用重新登录；
//   - 他没有的权限，机器人拿不到：机器人想读他没被分配的业务系统，得到的回答和他本人读时一样（无权限，要找管理员分配）。
test.todo('S17-6 等机器人和会话同步的设计定下来：机器人代他调用 Hub 时，权限和他本人一致：他没被分配的工作流和业务系统机器人也用不了，分配以后马上能用，不多也不少');

// ------------------------------------------------------------------------------------------------------------------ S17-7

// S17-7 交付的文件在哪里。
// 目标：在 192.0.2.90 上他自己的空间里，从任何一台电脑都能下载。
// 今天（部分）：今天会话里可以收发文件：保留 30 天，每人最多 256 份或 512 MiB。

test('S17-7 机器人交付的文件在 Hub 上他自己的空间里：他从任何一台电脑都能下载，内容一字不差；别的成员和管理员下载不到（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const macbook = await issuedComputer(story, member, 'synthetic-macbook');
  const windows = await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' });
  const content = Buffer.from('synthetic delivery: the compiled cases, 12 of them');
  const delivered = await host.deliverFile(member.user.id, content, 'cases.xlsx');
  for (const computer of [macbook, windows]) {
    const got = await getFile(story, computer.token, delivered.sha256);
    assert.equal(got.status, 200, computer.name + '：' + got.said);
    assert.deepEqual(got.bytes, content, computer.name + ' 下载到的内容和交付的一字不差');
  }
  assert.equal((await getFile(story, other.token, delivered.sha256)).status, 404, '别的成员下载不到');
  assert.equal((await getFile(story, story.admin.token, delivered.sha256)).status, 404, '管理员也下载不到');
});

test('S17-7 他在一台新登录的电脑上（没有勾选任何同意）也能下载机器人交付的文件', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const content = Buffer.from('synthetic delivery for a computer that signed in just now');
  const delivered = await host.deliverFile(member.user.id, content, 'cases.xlsx');
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  const got = await getFile(story, fresh.token, delivered.sha256);
  assert.equal(got.status, 200, '新登录的电脑下载交付的文件，实际：' + got.status + ' ' + got.said);
  assert.deepEqual(got.bytes, content);
});

// S17-7 的限额：保留 30 天，每人最多 256 份或 512 MiB，已有测试断言了（hub/server/bot-files.test.ts：'bot-files exports quota/retention constants, prunes/rejects expired files, ...'），这里不重写。

// ------------------------------------------------------------------------------------------------------------------ S17-8

// S17-8 机器人用的大模型额度用完，或者密钥失效。
// 目标：在会话里说明，要管理员在 Hub 上处理。处理好以后接着做。（外部系统）
// 今天（部分）：会话里有一行提示：密钥失效时说模型拒绝了凭据；额度用完没有专门的提示。不提管理员，修好以后要他自己重发。

test('S17-8 模型的密钥失效或模型不可用：成员收到的回答说明是机器人的模型出了问题、要管理员在 Hub 上处理，不泄露密钥和宿主的原话（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { key } = await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  for (const code of ['model_auth_failed', 'model_not_found']) {
    host.answerWith('send', { status: 502, body: { code, message: 'raw upstream words with ' + key } });
    const told = await send(story, member.token, conversation, '继续编译');
    assert.equal(told.status, 502, code + '：' + told.text);
    assert.deepEqual(
      lacks(told.said, { '说的是模型的事': /模型/, '要管理员处理': /管理员/ }),
      [],
      code + '：回答没有说明这些事实。成员看到的回答：\n' + told.said,
    );
    assert.ok(!told.text.includes(key) && !told.text.includes('raw upstream words'), code + '：不泄露密钥，也不转述宿主的原话');
  }
});

test('S17-8 管理员在 Hub 上换了密钥以后：成员的下一句话机器人就接着做，他不用在自己的电脑上做任何事（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  host.answerWith('send', { status: 502, body: { code: 'model_auth_failed', message: 'rejected' } });
  assert.equal((await send(story, member.token, conversation, '继续编译')).status, 502);
  host.answerWith('send', null);
  const fixed = newModelKey();
  await enableBot(story, { key: fixed, members: [member] });
  const again = await send(story, member.token, conversation, '继续编译');
  assert.equal(again.status, 200, again.text);
  assert.equal(host.calls('send').at(-1)?.config?.key, fixed, '机器人用的是管理员新换的密钥');
});

// S17-8 的额度用完：今天没有专门的提示，宿主报「额度用完」用的错误码也还没定。等它定下来，要检查：
//   - 成员收到的回答说明模型额度用完了，要管理员在 Hub 上处理（不是让他自己重试，也不是让他去检查自己的电脑）；
//   - 管理员处理好（换了密钥或加了额度）以后，同一个会话里他的下一句话接着做，不用重新开会话。
test.todo('S17-8 等宿主报「额度用完」的错误码定下来：额度用完时成员收到的回答说明模型额度用完、要管理员在 Hub 上处理，处理好以后接着做');

// ------------------------------------------------------------------------------------------------------------------ S17-9

// S17-9 好几个人同时让各自的机器人编译。
// 目标：各编各的，互相看不到。192.0.2.90 忙不过来时排队，并告诉他排在第几。
// 今天（不能）：今天机器人不能编译，也没有排队。各人的对话互相看不到。

test('S17-9 好几个人同时用各自的机器人：各人的会话互相看不到，每个人只读得到自己说的话和机器人给他的回答（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const people = [await story.member(A), await story.member(B), await story.member(C)];
  await enableBot(story, { members: people });
  const conversations = await Promise.all(people.map((person) => conversationOn(story, person.token)));
  assert.equal(new Set(conversations).size, 3, '每个人有自己的会话');
  await Promise.all(people.map((person, index) => send(story, person.token, conversations[index]!, '这是 ' + person.user.name + ' 说的话')));
  for (const [index, person] of people.entries()) {
    const read = await history(story, person.token, conversations[index]!, 0);
    const texts = read.body.messages.map((message: { text: string }) => message.text).join('\n');
    assert.match(texts, new RegExp(person.user.name), person.user.name + ' 读得到自己的话');
    for (const other of people.filter((candidate) => candidate !== person)) assert.ok(!texts.includes(other.user.name), person.user.name + ' 读不到 ' + other.user.name + ' 的话');
  }
  assert.deepEqual(new Set(host.calls('send').map((frame) => frame.owner)), new Set(people.map((person) => person.user.id)));
});

test('S17-9 一个人的机器人正忙：别的成员的话照样当场交给他们自己的机器人，不排在这个人后面（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const mine = await conversationOn(story, a.token);
  const theirs = await conversationOn(story, b.token);
  const hold = host.holdNextSend();
  t.after(async () => hold.release());
  let busyAnswered = false;
  const busy = send(story, a.token, mine, '一段要做很久的活').then((answer) => {
    busyAnswered = true;
    return answer;
  });
  busy.catch(() => undefined);
  await hold.arrived;
  const other = await send(story, b.token, theirs, '我只问一句');
  assert.equal(other.status, 200, other.text);
  assert.equal(busyAnswered, false, '乙的话回答的时候，甲的活还没做完');
  hold.release();
  assert.equal((await busy).status, 200);
});

// S17-9 的排队：192.0.2.90 忙不过来时，编译排队，并告诉他排在第几。今天机器人不编译，也没有这样的队伍，等机器人和会话同步的设计定下来，要检查：
//   - 同时让机器人编译的人多到 192.0.2.90 忙不过来时，后来的人得到「排在第几」，随着前面的做完，名次往前走；
//   - 名次只告诉本人，不说是谁在前面；排队时他可以说停，说停以后不再占名次。
test.todo('S17-9 等机器人和会话同步的设计定下来：192.0.2.90 忙不过来时，机器人编译排队，并告诉他排在第几');

// ------------------------------------------------------------------------------------------------------------------ S17-10

// S17-10 他一边让机器人编，一边在自己电脑上用 Circle 做别的。
// 目标：互不影响。
// 今天（部分）：机器人的回答在 Hub 那边生成，不影响他电脑上 Circle 的其他会话。但机器人今天不能编译。

test('S17-10 机器人正在干他交代的活，他在自己电脑上用 Circle 照常调用 Hub 的工具：工具调用不用等机器人，机器人的活也不受工具调用影响（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const computer = await issuedComputer(story, member, 'synthetic-laptop');
  const conversation = await conversationOn(story, computer.token);
  const hold = host.holdNextSend();
  t.after(async () => hold.release());
  let botAnswered = false;
  const botWork = send(story, computer.token, conversation, '把这张脑图编完').then((answer) => {
    botAnswered = true;
    return answer;
  });
  botWork.catch(() => undefined);
  await hold.arrived;
  const circle = await story.mcp(member);
  const listed = await circle.call('list_task_packs', {});
  assert.equal(listed.isError, false, JSON.stringify(listed.out.errors));
  assert.equal(botAnswered, false, '他的 Circle 调用工具的时候，机器人的活还在做');
  hold.release();
  const finished = await botWork;
  assert.equal(finished.status, 200, finished.text);
  assert.equal(host.cancelled, 0, '工具调用没有打断机器人的活');
});

// S17-10 的另一半：机器人在编译。今天机器人不编译，等机器人和会话同步的设计定下来，要检查：
//   - 机器人在 192.0.2.90 上编译他交代的脑图，他同时在自己电脑上用本地的 Circle 编译另一张脑图或问别的，两边的进度、结果、占用的测试环境互不串；
//   - 其中一边失败或被他停掉，另一边不受影响。
test.todo('S17-10 等机器人和会话同步的设计定下来：他一边让机器人编译，一边在自己电脑上用 Circle 做别的，互不影响');
