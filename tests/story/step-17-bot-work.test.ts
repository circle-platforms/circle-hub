// Step 17, the bot works for him: what the bot does for a member while he is away, what it asks him, whose rights it works with, where
// what it delivers is kept, and what he is told when the model it speaks with fails. Written from the owner's target page, not from
// the code, and only through the doors a person or a client has: the member door POST /api/bot/v1 and its files (Circle's page
// "我的机器人"), the MCP tools a signed-in computer calls, the console's pages and the "circle-hub" commands. The bot host on the
// Hub's machine (Circle's side) is a stand-in on the private socket (support/bot.ts, and support/bot-work.ts for the second set of
// operations: approval mode and decisions, the queue, the credential and the workspace the Hub hands the host) that keeps one
// conversation per member and calls no model. What the bot does with the credential (compile, occupy an environment, verify on a
// device) is Circle's side; here the cases ask what the Hub does with it: whose rights it carries, what it may reach and who can read
// what the bot made. The one case that needs a test environment to occupy is a todo that says so. Names and addresses are invented.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal and
// fail until it is built.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-17-bot-work.test.ts
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  BOT_MODEL, botCall, botManagementPage, boundMember, channelCall, channelMessage, conversationOn, discover, enableBot, everyPlace, formsOf, getFile, history, issuedComputer, mcpAccepts, newModelKey, openBotHub,
  openChannel, openWecomHub, placesWith, send, signedInComputer, stop, submit,
  type BotAnswer,
} from './support/bot.ts';
import {
  asHost, botCredential, decide, disableAccount, disableMember, enableMember, enableOnly, factsOf, giveResourceToAll, giveResourceToOnly, knowledgeQuestions, listConversations, memberRow, observedCalls, openWorkHub,
  openWorkStory, pendingId, queueStatus, readReference, rowButton, rowSays, saveModel, scopeChoice, setLimit, setLimitOnPage, setMode, skillTextOf, startReadOfDefect, startReadOfMindMap, stateIn,
  packsOf, toolNames, tryLimitAsMember,
  type WorkHost, type WorkHostOptions,
} from './support/bot-work.ts';
import { BUG, MIND_MAP, NAME, connectAgile, connectPlm, lacks, pageText, readAgile, readPlm, type StoryHub } from './support/story-hub.ts';
import { holdingsOf, linesOf, openBotBeds, openBotLab, type BotLab } from './support/bot-environments.ts';
import { memberKey, needCapability } from './support/bot-sessions.ts';
import {
  actingWith, afterRounds, callWithKey, framesFor, givenWithCall, heldFor, hostRenews, keyHeaderOf, listSecrets, needRenewal, needSecretDoor, nextRenewal, openedIn, openRenewingApp, placesOfTheAdministrator,
  removeSecret, renewalsFor, saveSecret, saveSecretWith, savedSecret, secretNamesIn, takenAt, until, type SecretFrame,
} from './support/bot-credentials.ts';
import { asksTheAdministrator, lacking, namesOwnCompile } from './support/environments.ts';

const SLOW = { timeout: 120_000 } as const;
/** What an answer tells, without the run and the record it names: each read has a run of its own. */
const answerOf = ({ isError, codes, said }: { isError: boolean; codes: string[]; said: string }) => [isError, codes, said.replace(/\brun_[0-9a-z]{26}\b/g, 'run').replace(/\brec:[0-9a-f]{64}\b/g, 'rec')];
/** What a member must be told when the bot is not switched on for him: that it is not, and that the administrator does it. */
const NOT_ENABLED = { '说明还没有启用': /尚未.{0,6}启用|还没.{0,6}启用|没有.{0,6}启用|未启用/, '说明要管理员处理': /管理员/ };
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

// S17-1 What the bot can do.
// Target: the same as Circle on his computer: questions, mind maps, holding an environment, compiling, and running on the test bed. Every case in steps 08 through 15 applies to the bot as well.
// Today (does not hold): the same target.
// On the Hub side the bot acts for him with a credential the Hub hands the bot host on each call. The host takes that credential to the Hub's MCP entry, the same path Circle on his computer uses.
// What to check: the credential is his own; calling a tool, starting a workflow, reading a business system or asking the Hub's knowledge with it returns what his Circle would get;
// what the bot does is recorded under his name, and nobody else can read it. The cases of steps 08 through 15 are not rewritten here: three calls are compared one by one. Holding a test environment, compiling and running on the bed
// need the automation platform and the environment inventory. Only the scenes of steps 09 through 12 have those, and they have no bot host, so they are not written here.
// Together with S17-2, a run the bot starts while none of his computers is online: it stays on the Hub and is not tied to one computer's connection.

test('S17-1、S17-2 机器人用 Hub 转给它的、只属于他的凭据做事，工具、资料和业务系统的回答都和他电脑上的 Circle 一样；他不在的时候开始的运行记在他名下，他换一台电脑回来读得到，乙和管理员读不到', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres, packs: ['plm', 'agile-platform', 'source-read', 'hub-observability'] });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  systems.refused.add(BUG.refused);
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B, ['source-read']);
  const c = await story.member(C);
  await enableBot(story, { members: [a, b, c] });

  // The credential is his own, with his workflows and the tools of his own Circle.
  const credential = await botCredential(story, host, a);
  const credentialOfC = await botCredential(story, host, c);
  assert.notEqual(credential, credentialOfC, '甲和丙的凭据不是同一份');
  assert.ok((await packsOf(story, credential)).includes('source-read'), '甲被分配了这个工作流，他的机器人看得到');
  assert.ok(!(await packsOf(story, credentialOfC)).includes('source-read'), '丙没有被分配，他的机器人看不到');
  const tools = await toolNames(story, a.token);
  assert.ok(tools.length > 0, '他自己的 Circle 看得到工具');
  assert.deepEqual(await toolNames(story, credential), tools, '机器人看得到的工具和他电脑上的 Circle 一样');

  // A run the bot starts for him, before he himself has read anything: what it read is his to read because the run is his.
  const bot = await asHost(story, credential);
  const started = await startReadOfDefect(bot);
  assert.equal(started.isError, false, started.text);
  const run = started.out.run?.run;
  const reference = started.out.run?.sources[0]?.reference;
  assert.ok(run !== undefined && reference !== undefined, '机器人开始的运行有编号，读到了一份资料');
  const morning = await signedInComputer(story, a, 'synthetic-next-morning', { consent: 'never' });
  const read = await readReference(await story.mcp({ token: morning.token }), reference);
  assert.equal(read.isError, false, '他回来用另一台电脑，读得到机器人读到的内容：' + read.text);
  assert.ok(read.text.includes(BUG.readable), '读到的是机器人读的那份资料：' + read.text.slice(0, 300));
  const circle = await story.mcp(a);
  assert.equal((await readReference(circle, reference)).isError, false, '机器人读到的内容，他自己读得到');
  assert.ok((await observedCalls(story, a, { run })).some((call) => call.tool === 'start_run' && call.user === a.user.id), '他自己的 Circle 在调用记录里读得到这次运行，记着是他');
  assert.deepEqual(await observedCalls(story, b, { run }), [], '乙读不到这次运行的调用记录');
  for (const [who, user] of [['乙', b], ['管理员', story.admin]] as const) {
    assert.equal((await readReference(await story.mcp(user), reference)).isError, true, who + '读不到机器人替他读到的内容');
  }
  const task = await (await story.console(a)).task(run);
  assert.equal(task.status, 200, '他的任务页上有这次运行');
  assert.ok(pageText(task.body).includes('source-read'), '任务页上写着这次运行的工作流');
  assert.equal((await (await story.console(b)).task(run)).status, 404, '乙的任务页上没有它');

  // The same questions from his own Circle and from the bot: the knowledge of the Hub, then the business systems (what he can read, and what the PLM refuses to show).
  for (const [tool, args] of knowledgeQuestions('hub-observability')) {
    const mine = await circle.call(tool, args);
    assert.equal(mine.isError, false, tool + ' ' + JSON.stringify(args) + '：他自己的 Circle 问得到：' + mine.text);
    assert.deepEqual(factsOf(await bot.call(tool, args)), factsOf(mine), tool + ' ' + JSON.stringify(args) + '：机器人得到的和他电脑上的 Circle 得到的一样');
  }
  assert.match(await skillTextOf(circle, 'hub-observability'), /^---\nname: hub-observability/, '读到的是技能的说明，不是空话');
  const botSide = { ...a, token: credential };
  for (const [what, ask, readable] of [
    ['他读得到的缺陷', (user: TestUser) => readPlm(story, user, BUG.readable), true],
    ['PLM 不给 Hub 的账号看的缺陷', (user: TestUser) => readPlm(story, user, BUG.refused), false],
    ['脑图', (user: TestUser) => readAgile(story, user), true],
  ] as const) {
    const own = await ask(a);
    assert.equal(own.isError, !readable, what + '，他自己的 Circle 得到的：' + own.said);
    assert.deepEqual(answerOf(await ask(botSide)), answerOf(own), what + '：机器人得到的和他电脑上的 Circle 得到的一样');
  }
});

// ------------------------------------------------------------------------------------------------------------------ S17-1, settled: passwords he stored in Circle on his own computer

// Settled: the bot may also use the passwords he stored in Circle on his own computer (jump host, device). Task 17-4: after encryption they sync into his workspace; the model still sees only the name, and the administrator does not see them.
// The page gives this no case number. It belongs with "the bot can do what Circle on his computer can do" (S17-1): a password his Circle can use, the bot can use.
// On the Hub side his Circle stores the encrypted password on the Hub (the Hub cannot read the ciphertext, and it accepts neither the key nor the password value). Each time his Circle calls the bot, the request header carries the key. The Hub hands the host his ciphertext
// together with the key from that call. The host opens it and gets the password he stored. The Hub keeps the key nowhere. Logging in to a device with those passwords is the host's (Circle's). The host here is a stand-in.
// It does one thing: open the ciphertext it was given, with the key it was given. What to check: the host receives his own, and opening it yields what he stored; another member's is not handed to his host; nowhere an administrator can read is there a key
// or a password value; when he deletes one, the host no longer has it.

/** The passwords the story's members saved in their own Circle: the value of each is only in the host's hands once it opens it. */
const PASSWORDS = {
  jump: 'synthetic-jump-host-password-7hq2',
  device: 'synthetic-device-password-4zk9',
  other: 'synthetic-device-password-of-member-b-3rt8',
} as const;

/** Two members with the bot, each with a computer; he saved two passwords in his Circle, the other member one (of a name he also has). */
async function savedPasswords(t: { after(fn: () => Promise<void>): void }) {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const keyOf = { a: memberKey('his-circle-' + a.user.id), b: memberKey('his-circle-' + b.user.id) };
  const computers = { a: await issuedComputer(story, a, 'synthetic-macbook'), b: await issuedComputer(story, b, 'synthetic-macbook') };
  await needSecretDoor(story, computers.a.token);
  for (const [name, value] of [['JUMP_HOST_PASSWORD', PASSWORDS.jump], ['DEVICE_PASSWORD', PASSWORDS.device]] as const) {
    const saved = await saveSecret(story, computers.a.token, savedSecret(keyOf.a, a, name, value));
    assert.equal(saved.status, 200, '他的 Circle 把加密的 ' + name + ' 放到 Hub：' + saved.text);
  }
  const savedByB = await saveSecret(story, computers.b.token, savedSecret(keyOf.b, b, 'DEVICE_PASSWORD', PASSWORDS.other));
  assert.equal(savedByB.status, 200, '乙的 Circle 把加密的 DEVICE_PASSWORD 放到 Hub：' + savedByB.text);
  return { story, host, a, b, keyOf, computers };
}

test('S17-已定 他存在自己电脑 Circle 里的密码，机器人也可以用：Hub 把他自己存的（加密的）密码和这次调用带来的密钥转给他的机器人宿主，宿主打开得到的就是他存的密码；别的成员存的不会转给他的宿主', SLOW, async (t) => {
  const { story, host, a, b, keyOf, computers } = await savedPasswords(t);
  assert.equal((await callWithKey(story, computers.a.token, { action: 'discover' }, keyHeaderOf(keyOf.a))).status, 200);
  const forHim = openedIn(framesFor(host, a.user.id, 'discover').at(-1)!);
  assert.deepEqual(forHim.names, ['DEVICE_PASSWORD', 'JUMP_HOST_PASSWORD'], '宿主拿到的是他存的两份，名字在');
  assert.deepEqual(forHim.values, { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device }, '宿主用这次调用带来的密钥打开，得到的就是他存的密码');
  // Another member's calls bring his own copies and his own key: what the host opens for him is his own.
  assert.equal((await callWithKey(story, computers.b.token, { action: 'discover' }, keyHeaderOf(keyOf.b))).status, 200);
  const forOther = framesFor(host, b.user.id, 'discover').at(-1)!;
  assert.deepEqual(openedIn(forOther).values, { DEVICE_PASSWORD: PASSWORDS.other }, '乙的机器人宿主拿到的是乙自己存的');
  const handedToHim = JSON.stringify(framesFor(host, a.user.id));
  const handedToOther = JSON.stringify(framesFor(host, b.user.id));
  for (const [what, text] of [['乙存的密码的密文', forOther.memberSecrets![0]!.envelope.ciphertext], ['乙的密钥', keyHeaderOf(keyOf.b)], ['乙存的密码', PASSWORDS.other]] as const) {
    assert.ok(!handedToHim.includes(text), '转给他的宿主的调用里没有' + what);
  }
  for (const [what, text] of [['他存的密码的密文', framesFor(host, a.user.id, 'discover').at(-1)!.memberSecrets![0]!.envelope.ciphertext], ['他的密钥', keyHeaderOf(keyOf.a)], ['他存的密码', PASSWORDS.jump]] as const) {
    assert.ok(!handedToOther.includes(text), '转给乙的宿主的调用里没有' + what);
  }
  // The key goes with the call that brought it and with no other: the next call of his that brings none hands the host none, and his copies stay shut.
  assert.equal((await callWithKey(story, computers.a.token, { action: 'discover' })).status, 200);
  const without = openedIn(framesFor(host, a.user.id, 'discover').at(-1)!);
  assert.deepEqual([without.keyGiven, without.values], [false, {}], '这次调用没有带密钥，宿主没有密钥，打不开');
});

test('S17-已定 他存的密码，经企业微信来的话没有密钥可给：Hub 不留他前一次调用带来的密钥，所以他在企业微信里说的话转给宿主的时候，带着他加密的密码，没有密钥，宿主打不开', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  const { member } = await boundMember(story, adapter, A, 'wecom-user-a');
  await enableBot(story, { members: [member] });
  const key = memberKey('his-circle-' + member.user.id);
  const circle = await issuedComputer(story, member, 'synthetic-macbook');
  await needSecretDoor(story, circle.token);
  assert.equal((await saveSecret(story, circle.token, savedSecret(key, member, 'JUMP_HOST_PASSWORD', PASSWORDS.jump))).status, 200);
  // The control: a call of his own Circle brings the key a moment before, and the host opens his password with it.
  assert.equal((await callWithKey(story, circle.token, { action: 'discover' }, keyHeaderOf(key))).status, 200);
  assert.deepEqual(openedIn(framesFor(host, member.user.id, 'discover').at(-1)!).values, { JUMP_HOST_PASSWORD: PASSWORDS.jump }, '对照：他的 Circle 带着密钥来，宿主打得开');
  const said = await channelCall(story, adapter, channelMessage('wecom-user-a', '帮我登录跳板机'));
  assert.equal(said.status, 200, said.said);
  const viaChat = framesFor(host, member.user.id, 'inbound').at(-1)!;
  assert.deepEqual(openedIn(viaChat).names, ['JUMP_HOST_PASSWORD'], '宿主拿到他加密的密码，名字在');
  assert.equal(viaChat.memberSecretKey, undefined, '企业微信里的话没有他的 Circle 的调用，Hub 手里没有他的密钥，没有可给的');
  assert.deepEqual(openedIn(viaChat).values, {}, '宿主没有密钥，打不开');
});

test('S17-已定 他存的密码只有他自己列得出、改得到、删得掉，别的用户和管理员都不行，也不能写在他的名下；他删掉一份以后，他的机器人宿主就拿不到这一份，别的还在', SLOW, async (t) => {
  const { story, host, a, b, keyOf, computers } = await savedPasswords(t);
  const open = async (): Promise<Record<string, unknown>> => {
    assert.equal((await callWithKey(story, computers.a.token, { action: 'discover' }, keyHeaderOf(keyOf.a))).status, 200);
    return openedIn(framesFor(host, a.user.id, 'discover').at(-1)!).values;
  };
  const both = { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device };
  assert.deepEqual(await open(), both, '起点：宿主打得开他存的两份');
  const mine = await listSecrets(story, computers.a.token);
  assert.deepEqual(secretNamesIn(mine), ['DEVICE_PASSWORD', 'JUMP_HOST_PASSWORD'], '起点：他自己列得出来');
  const theirs = await listSecrets(story, computers.b.token);
  assert.deepEqual(secretNamesIn(theirs), ['DEVICE_PASSWORD'], '乙列出来的只有乙自己的');
  assert.ok(!theirs.text.includes(mine.body.secrets[0].envelope.ciphertext), '乙列出来的里面没有他的密文');
  assert.deepEqual(secretNamesIn(await listSecrets(story, story.admin.token)), [], '管理员列出来的里面没有他的');

  // Nobody removes one of his; the other member removes his own copy of the same name.
  for (const [who, token] of [['乙', computers.b.token], ['管理员', story.admin.token]] as const) {
    assert.equal((await removeSecret(story, token, 'JUMP_HOST_PASSWORD')).status, 404, who + '删不了他存的 JUMP_HOST_PASSWORD（' + who + '那里没有这一份）');
  }
  assert.equal((await removeSecret(story, computers.b.token, 'DEVICE_PASSWORD')).status, 200, '乙删的是他自己存的那份 DEVICE_PASSWORD');
  assert.deepEqual(await open(), both, '别人删不动他的两份，乙删自己的同名那份也不影响他的');

  // Nobody writes one in his name: a request that names him as the owner is refused, and nothing is written for the one who asked.
  const naming = await saveSecretWith(story, computers.b.token, savedSecret(keyOf.b, b, 'JUMP_HOST_PASSWORD', 'synthetic-member-b-in-his-name-2cd7'), { owner: a.user.id });
  assert.ok(naming.status >= 400 && naming.status < 500, '乙在请求里写上他的名字，被拒绝：' + naming.status + ' ' + naming.text);
  assert.deepEqual(secretNamesIn(await listSecrets(story, computers.b.token)), [], '乙名下没有多出这一份');
  // The same name, written by someone else, is that someone's own copy.
  assert.equal((await saveSecret(story, computers.b.token, savedSecret(keyOf.b, b, 'JUMP_HOST_PASSWORD', 'synthetic-member-b-wrote-this-9xw4'))).status, 200);
  assert.equal((await saveSecret(story, story.admin.token, savedSecret(keyOf.b, story.admin, 'DEVICE_PASSWORD', 'synthetic-admin-wrote-this-5vn6'))).status, 200);
  assert.deepEqual(await open(), both, '他的密码一个字没变，宿主打开还是他存的');

  const removed = await removeSecret(story, computers.a.token, 'DEVICE_PASSWORD');
  assert.equal(removed.status, 200, '他删掉自己的 DEVICE_PASSWORD：' + removed.text);
  assert.deepEqual(await open(), { JUMP_HOST_PASSWORD: PASSWORDS.jump }, '他删掉以后，宿主拿到的里面没有这一份，另一份还在');
  assert.deepEqual(secretNamesIn(await listSecrets(story, computers.a.token)), ['JUMP_HOST_PASSWORD'], '他自己列出来的也一样');
});

// ------------------------------------------------------------------------------------------------------------------ S17-2

// S17-2 He turns the computer off, or the network drops.
// Target: the bot keeps compiling on 192.0.2.90. When he comes back he sees the progress and the result.
// Today (does not hold): the same target (today the bot does not compile; answers are produced on the Hub side, so a dropped computer does not affect that half, and that half already holds).

test('S17-2 他关掉电脑（话刚发出去，连接就断了）：Hub 不撤回转给机器人的活，机器人做完，他换一台电脑回来，读得到当时的话、中途的进度和最后的回答（今天已有）', SLOW, async (t) => {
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
  assert.equal(host.cancelled, 0, 'Hub 没有因为这台电脑断了，就撤回转给机器人的活');
});

// A run the bot starts while none of his computers is online: S17-1 above. The credential the bot uses after one of his computers was disconnected: S18-4 in step-18-sessions.test.ts.

// The bot keeps working while he is away, for longer than the first credential lasts. On the Hub side the credential the bot host uses to call the Hub for him is short-lived, and the Hub hands the host one only when he himself calls.
// While every computer of his is off there is no call from him. While work he assigned is still queued or running, the Hub itself hands the host a new credential, until the work is finished. What to check: after the first one expires, the credential the host holds still enters the Hub's MCP as him,
// the run it starts is recorded under his name, it is not under anyone else's, and it cannot read anyone else's; when the work is finished the Hub stops handing them out, and the last one the host holds stops working when it expires (the bot's rights are not wider than his).
// The Hub's clock, the credential lifetime and how often the Hub asks the host who still has work are set by this scene (support/bot-credentials.ts): it does not wait out the minutes, it moves the clock forward. The host here is a stand-in. It says who has work in progress,
// accepts a new credential, and uses it at the Hub's MCP entry.

test('S17-2、S17-6 他和乙都关了电脑，机器人做的时间比第一份凭据的有效期还长：Hub 给宿主各自的新凭据，做的事各记在自己名下，互相读不到；活做完或机器人被取消以后不再给，最后一份到期就不能用（授权）', SLOW, async (t) => {
  needRenewal();
  const { story, systems, host } = await openWorkStory(t, { postgres, packs: ['plm', 'source-read'] });
  await connectPlm(story, systems);
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B, ['source-read']);
  await enableOnly(story, [a, b]);
  // The Hub's credential is short-lived, its clock is the test's, and his calls to the bot go to that second address.
  const { renewing, advance, lifeMs } = await openRenewingApp(t, story);
  hostRenews(host);
  host.workInBackground();
  for (const who of [a, b]) {
    // The only call of his the Hub sees; from then on none of his computers calls the Hub.
    const sent = await send(renewing, who.token, await conversationOn(renewing, who.token), '把这张脑图编完');
    assert.equal(sent.status, 200, sent.text);
  }
  assert.deepEqual([...host.jobs().running].sort(), [a.user.id, b.user.id].sort(), '起点：两个人的活都在做');
  const first = givenWithCall(host, a.user.id, 'send');
  assert.equal(await takenAt(first), true, '起点：他的话带来的这份凭据，宿主用得了');

  // The Hub's clock goes past the life of the first credentials.
  advance(lifeMs + 1);
  const heldA = await nextRenewal(host, a.user.id);
  const heldB = await nextRenewal(host, b.user.id);
  assert.equal(await takenAt(first), false, '起点：过了一份凭据的有效期，第一份不能用了：Hub 不另给的话，机器人就替他做不了事');
  assert.notEqual(heldA.token, first.token, '宿主手里的是 Hub 后来给的新凭据');
  assert.equal(await takenAt(heldA), true, 'Hub 后来给的新凭据，宿主用得了');
  assert.notEqual(heldA.token, heldB.token, '两个人的凭据不是同一份');

  // What the host does with a renewed credential is done as that member, and stays his.
  const bots = { a: await actingWith(heldA), b: await actingWith(heldB) };
  const started = await startReadOfDefect(bots.a);
  assert.equal(started.isError, false, '机器人用新凭据替他开始运行：' + started.text);
  const run = started.out.run?.run;
  const reference = started.out.run?.sources[0]?.reference;
  assert.ok(run !== undefined && reference !== undefined, '运行有编号，读到了一份资料');
  assert.ok((await observedCalls(story, a, { run })).some((call) => call.tool === 'start_run' && call.user === a.user.id), '调用记录里这次运行记在他名下');
  assert.deepEqual(await observedCalls(story, b, { run }), [], '乙读不到这次运行的调用记录');
  assert.equal((await (await story.console(a)).task(run)).status, 200, '他的任务页上有这次运行');
  assert.equal((await (await story.console(b)).task(run)).status, 404, '乙的任务页上没有它');
  assert.equal((await readReference(await story.mcp(a), reference)).isError, false, '机器人读到的内容，他自己读得到');
  for (const [who, user] of [['乙', b], ['管理员', story.admin]] as const) {
    assert.equal((await readReference(await story.mcp(user), reference)).isError, true, who + '读不到机器人替他读到的内容');
  }
  const uploaded = {
    a: await bots.a.upload(Buffer.from('# 甲的备忘\n\n合成的甲的话。\n'), 'a.md', 'text/markdown'),
    b: await bots.b.upload(Buffer.from('# 乙的备忘\n\n合成的乙的话。\n'), 'b.md', 'text/markdown'),
  };
  assert.equal((await readReference(bots.a, uploaded.a)).isError, false, '起点：甲的凭据读得到甲自己上传的');
  assert.equal((await readReference(bots.b, uploaded.b)).isError, false, '起点：乙的凭据读得到乙自己上传的');
  assert.equal((await readReference(bots.a, uploaded.b)).isError, true, '甲的凭据读不到乙上传的');
  assert.equal((await readReference(bots.b, uploaded.a)).isError, true, '乙的凭据读不到甲上传的');
  assert.equal((await readReference(await story.mcp(a), uploaded.a)).isError, false, '甲的凭据上传的，是甲自己的：甲自己的 Circle 读得到');
  assert.equal((await readReference(await story.mcp(b), uploaded.a)).isError, true, '乙自己的 Circle 读不到甲的凭据上传的');
  // Nor can either look into the other's calls: the Hub's call record shows each of them his own.
  const callsOf = async (client: typeof bots.a, user: string) => {
    const seen = (await client.call('get_nodes', { observability: { calls: { user } } })).out.observability;
    return seen !== undefined && 'calls' in seen ? seen.calls : [];
  };
  await until(async () => (await callsOf(bots.a, a.user.id)).length > 0, '甲的凭据读得到甲自己的调用记录');
  assert.deepEqual(await callsOf(bots.a, b.user.id), [], '甲的凭据看不到乙的调用记录');
  assert.deepEqual(await callsOf(bots.b, a.user.id), [], '乙的凭据看不到甲的调用记录');

  // The administrator tries to cancel his bot while it works, and again when the work is done.
  const refused = await story.circleHub(['bot', 'member-disable', A]);
  assert.equal(refused.code, 1, '甲的活还在做，取消被拒绝：' + refused.text);
  const kept = renewalsFor(host, a.user.id);
  await nextRenewal(host, a.user.id);
  assert.ok(renewalsFor(host, a.user.id) > kept, '被拒绝的取消没有动甲的机器人：Hub 照常给宿主他的凭据，他的活不会因为凭据到期断掉');
  host.finishJob(a.user.id);
  await disableMember(story, a);
  await afterRounds(host, 2);
  const given = { a: renewalsFor(host, a.user.id), b: renewalsFor(host, b.user.id) };
  await afterRounds(host, 3);
  assert.equal(renewalsFor(host, a.user.id), given.a, '取消以后，Hub 没有再给宿主甲的凭据');
  assert.ok(renewalsFor(host, b.user.id) > given.b, '对照：乙的机器人照常得到');
  advance(lifeMs + 1);
  const laterB = await nextRenewal(host, b.user.id);
  assert.equal(await takenAt(heldFor(host, a.user.id)!), false, '甲手里最后一份到了期，不能用了');
  assert.equal(await takenAt(laterB), true, '对照：乙的新凭据用得了');
  assert.equal(await mcpAccepts(story, a.token), true, '甲自己的登录照常能用：取消的是机器人，不是他的账号');

  // The other member's work ends, and nobody cancels his bot.
  host.finishJob(b.user.id);
  await afterRounds(host, 2);
  const givenB = renewalsFor(host, b.user.id);
  await afterRounds(host, 3);
  assert.equal(renewalsFor(host, b.user.id), givenB, '活做完以后，Hub 没有再给宿主他的凭据');
  const last = heldFor(host, b.user.id)!;
  assert.equal(await takenAt(last), true, '起点：最后一份还在有效期里，宿主用得了');
  advance(lifeMs + 1);
  assert.equal(await takenAt(last), false, '过了有效期，最后一份不能用了');
});

// ------------------------------------------------------------------------------------------------------------------ S17-3

// S17-3 The bot needs his consent before it runs a command or signs in to a device.
// Target: the bot page is the Circle conversation page brought across. Approval settings match Circle and default to automatic: automatic mode does not ask; manual mode leaves what needs consent in the session, and he consents from any computer.
// Today (does not hold): the same target.
// On the Hub side the approval setting, what is waiting for consent, and his decision are state the Hub keeps for this session. Reading, changing and consenting from any computer all go through the bot entry (POST /api/bot/v1).
// What to check: the setting and the decision reach his own bot; his other computer can read them; nobody else can read or consent; the bot host's own credential cannot consent for him.
// When the bot asks him, and how it continues after he answers, is the host's (Circle's). The host here is the stand-in in support/bot-work.ts, and it asks him only under the setting the Hub handed it.

/** What the bot needs his approval for: the question the host keeps in the conversation, and the thing it would then do. */
const ASK = { prompt: '要登录设备 192.0.2.77，他同意吗', command: '登录设备 192.0.2.77' };
const NEXT_ASK = { prompt: '要登录设备 192.0.2.78，他同意吗', command: '登录设备 192.0.2.78' };
const LAST_ASK = { prompt: '要登录设备 192.0.2.79，他同意吗', command: '登录设备 192.0.2.79' };

/** A member with two computers and a conversation, the host standing by; another member and the administrator are there to try. */
async function approvalScene(t: { after(fn: () => Promise<void>): void }, options: WorkHostOptions = {}) {
  const { story, host } = await openWorkHub(t, { postgres, host: options });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const first = await issuedComputer(story, a, 'synthetic-first-computer');
  const second = await issuedComputer(story, a, 'synthetic-second-computer');
  for (const capability of ['mode_switch', 'decide', 'queue_status'] as const) await needCapability(story, first.token, capability);
  const conversation = await conversationOn(story, first.token);
  /** The bot meets something it must ask him about, in manual mode; gives the number of the question it leaves in the conversation. */
  const leftForApproval = async (ask: typeof ASK, computer = first): Promise<string> => {
    host.willAsk(a.user.id, ask);
    const sent = await send(story, computer.token, conversation, '去登录设备');
    assert.equal(sent.status, 200, sent.text);
    const interaction = pendingId(stateIn(sent.body, conversation));
    assert.ok(interaction !== null, '手动模式下，要同意的事留在会话里，机器人先问他，Hub 的回答里有它：' + sent.text);
    return interaction;
  };
  return { story, host, a, b, first, second, conversation, leftForApproval };
}

const textsOf = (read: BotAnswer): string[] => (read.body?.messages ?? []).map((message: { text: string }) => message.text);
/** What the bot says it has done for this member, in order. */
const doneBy = (host: WorkHost, owner: string): string[] => host.messagesOf(owner).map((message) => message.text).filter((line) => /已执行/.test(line));

test('S17-3 默认自动，机器人不问，直接做；他改成手动以后，要同意的事留在会话里，他在任何一台电脑上点同意才做，点不同意就不做，会话里写明没做', SLOW, async (t) => {
  const { story, host, a, first, second, conversation, leftForApproval } = await approvalScene(t);
  // Automatic: he never changed the setting.
  host.willAsk(a.user.id, ASK);
  const sent = await send(story, first.token, conversation, '去登录设备');
  assert.equal(sent.status, 200, sent.text);
  assert.equal(pendingId(stateIn(sent.body, conversation)), null, '没有问他');
  const read = await history(story, second.token, conversation, 0);
  assert.equal(read.status, 200, read.text);
  assert.ok(textsOf(read).some((line) => line.includes(ASK.command) && /已执行/.test(line)), '做过什么记在会话里：' + textsOf(read).join('｜'));
  assert.equal(pendingId(stateIn(read.body, conversation)), null, '会话里没有待同意的事');
  assert.equal(host.calls('decide').length + host.calls('set_mode').length, 0, '没有人点过同意，也没有人改过设置');
  // The host keeps its default to itself; what the Hub keeps for the conversation is what he reads while the host is away.
  await host.stop();
  const away = await queueStatus(story, second.token, conversation);
  assert.equal(away.status, 200, away.text);
  assert.equal(stateIn(away.body, conversation)?.mode, 'auto', '没改过设置，他在另一台电脑上读到的是自动：' + away.text);
  await host.start();

  // Manual.
  const set = await setMode(story, first.token, conversation, 'manual');
  assert.equal(set.status, 200, '他把审批改成手动：' + set.text);
  const settings = host.calls('set_mode');
  assert.equal(settings.length, 1, '设置送到了机器人宿主');
  assert.equal(settings[0]?.owner, a.user.id, '送到的是他自己的机器人');
  assert.equal(settings[0]?.op.conversation, conversation);
  assert.equal(settings[0]?.op.mode, 'manual');
  const setting = await queueStatus(story, second.token, conversation);
  assert.equal(setting.status, 200, setting.text);
  assert.equal(stateIn(setting.body, conversation)?.mode, 'manual', '他在另一台电脑上读到的是手动：' + setting.text);

  // It asks, and he allows it on the other computer.
  const allowed = await leftForApproval(NEXT_ASK);
  const waiting = await history(story, second.token, conversation, 0);
  assert.equal(waiting.status, 200, waiting.text);
  assert.ok(textsOf(waiting).some((line) => line.includes(NEXT_ASK.prompt)), '要同意的事留在会话里，他在另一台电脑上读得到：' + textsOf(waiting).join('｜'));
  assert.equal(pendingId(stateIn(waiting.body, conversation)), allowed, '他在另一台电脑上读到的是同一件待同意的事');
  assert.equal(doneBy(host, a.user.id).length, 1, '没有他的同意，机器人没有做（做过的只有自动时的那一件）');
  const decided = await decide(story, second.token, conversation, allowed, 'allow_once');
  assert.equal(decided.status, 200, '他点同意：' + decided.status + ' ' + decided.text + '\nHub 的日志：' + story.hub.logs.slice(-2).join('｜'));
  const decisions = host.calls('decide');
  assert.equal(decisions.length, 1, '他的决定送到了机器人宿主');
  assert.equal(decisions[0]?.owner, a.user.id, '送到的是他自己的机器人');
  assert.equal(decisions[0]?.op.interactionId, allowed, '决定写明是对哪件事的');
  assert.equal(decisions[0]?.op.decision, 'allow_once');
  const after = await history(story, first.token, conversation, 0);
  assert.ok(textsOf(after).some((line) => line.includes(NEXT_ASK.command) && /已执行/.test(line)), '机器人接着做了，他在第一台电脑上读得到：' + textsOf(after).join('｜'));
  assert.equal(pendingId(stateIn(after.body, conversation)), null, '会话里不再有待同意的事');

  // It asks again, and he refuses.
  const denied = await leftForApproval(LAST_ASK);
  const refusal = await decide(story, second.token, conversation, denied, 'deny');
  assert.equal(refusal.status, 200, '他点不同意：' + refusal.status + ' ' + refusal.text + '\nHub 的日志：' + story.hub.logs.slice(-2).join('｜'));
  assert.equal(host.calls('decide').at(-1)?.op.interactionId, denied);
  assert.equal(host.calls('decide').at(-1)?.op.decision, 'deny', '送到机器人的是不同意，不是别的');
  const lines = textsOf(await history(story, first.token, conversation, 0));
  assert.ok(!doneBy(host, a.user.id).some((line) => line.includes(LAST_ASK.command)), '机器人没有做');
  assert.ok(lines.some((line) => line.includes(LAST_ASK.command) && /没有执行/.test(line)), '会话里写明没做：' + lines.join('｜'));
});

test('S17-3 只有他本人能看、能点、能改审批：乙、管理员、机器人宿主自己的凭据和消息里夹带的字段都不行，宿主不在的时候也不行（授权）', SLOW, async (t) => {
  // The host says its approval mode in every answer and takes the one a message carries: a setting the Hub let somebody else change would reach it.
  const { story, host, a, b, first, second, conversation, leftForApproval } = await approvalScene(t, { reportsMode: true });
  assert.equal((await setMode(story, first.token, conversation, 'manual')).status, 200, '他把审批改成手动');
  const interaction = await leftForApproval(ASK);
  const stillWaits = async (when: string): Promise<void> => {
    assert.equal(host.calls('decide').filter((frame) => frame.owner === a.user.id).length, 0, when + '：没有一个决定送到甲的机器人');
    assert.deepEqual(doneBy(host, a.user.id), [], when + '：机器人什么也没做');
    const still = await queueStatus(story, second.token, conversation);
    assert.equal(pendingId(stateIn(still.body, conversation)), interaction, when + '：待同意的事还在等他');
    assert.equal(stateIn(still.body, conversation)?.mode, 'manual', when + '：审批设置还是手动');
  };

  for (const [who, token] of [['乙', b.token], ['管理员', story.admin.token]] as const) {
    const read = await history(story, token, conversation, 0);
    assert.equal(read.status, 404, who + '读不到甲的会话：' + read.text);
    const state = await queueStatus(story, token, conversation);
    assert.ok(!state.text.includes(ASK.prompt) && !state.text.includes(interaction), who + '在状态里也看不到这件待同意的事：' + state.text);
    const listed = await listConversations(story, token);
    assert.ok(!listed.text.includes(conversation), who + '的会话列表里没有甲的会话：' + listed.text);
    const decided = await decide(story, token, conversation, interaction, 'allow_once');
    assert.ok(decided.status >= 400, who + '点同意要被拒绝，实际 ' + decided.status);
  }
  await stillWaits('乙和管理员试过以后');

  const credential = await botCredential(story, host, a);
  for (const refused of [await decide(story, credential, conversation, interaction, 'allow_session'), await setMode(story, credential, conversation, 'auto')]) {
    assert.equal(refused.status, 401, '宿主拿自己的凭据在机器人的入口上点同意、改审批设置，要被拒绝：' + refused.text);
  }
  for (const smuggled of [{ decision: 'allow_once', interactionId: interaction }, { approve: true }, { mode: 'auto', interactionId: interaction }]) {
    const refused = await send(story, first.token, conversation, '我同意', smuggled);
    assert.ok(
      refused.status === 400 || (refused.status === 200 && host.calls('decide').every((frame) => frame.owner !== a.user.id)),
      '夹带 ' + Object.keys(smuggled).join('、') + ' 的消息不能当作他的决定：' + refused.text,
    );
  }
  await stillWaits('宿主自己的凭据和夹带的字段试过以后');

  // While the host is away, the Hub alone answers for the setting.
  await host.stop();
  const tried = await setMode(story, (await issuedComputer(story, b, 'synthetic-computer-of-b')).token, conversation, 'auto');
  await stillWaits('宿主不在的时候，乙拿他的会话编号改审批（乙得到 ' + tried.status + ' ' + tried.text + '）以后');
  await host.start();
  await leftForApproval(NEXT_ASK);
  assert.deepEqual(doneBy(host, a.user.id), [], '乙改的设置没有对甲生效，机器人照他定的手动，没有他的同意不做');
});

// The setting is state the Hub keeps for this session. The page says manual mode leaves what needs consent in the session: if he set manual while the host was away, manual still counts when the host comes back.
// The host here is the kind that reports its own approval setting (reportsMode in support/bot-work.ts). It has just started, does not know what he set while it was away, and reports the default, automatic.
// He consents, but the answer does not reach the bot (the host is away again). The page says what needs consent stays in the session, and the bot acts only after he consents from any computer. If the answer never reaches the bot,
// the bot still has no consent to act on, and the matter is still waiting for him. What he gets must be that it was not done, not that it was. The page does not say whether he can change an answer, or what a second delivery of the same answer does, so those two are not tested here.

test('S17-3 机器人宿主不在的时候，他改的手动、等他同意的事都还在，宿主回来以后机器人先问他；他点的同意没有送到，得到的不是成功，宿主回来以后再点才做，只做一次', SLOW, async (t) => {
  const { story, host, a, first, second, conversation, leftForApproval } = await approvalScene(t, { reportsMode: true });
  await host.stop();
  const set = await setMode(story, first.token, conversation, 'manual');
  assert.equal(set.status, 200, '宿主不在，Hub 受理了他的设置：' + set.text);
  await host.start();
  const setting = await queueStatus(story, second.token, conversation);
  assert.equal(setting.status, 200, setting.text);
  assert.equal(stateIn(setting.body, conversation)?.mode, 'manual', '他设了手动，Hub 回答已经设了；宿主回来以后，他在另一台电脑上读到的不是手动：\n' + setting.text);
  const interaction = await leftForApproval(ASK, second);
  assert.deepEqual(doneBy(host, a.user.id), [], '没有他的同意，机器人没有做');
  const before = await queueStatus(story, second.token, conversation);
  assert.equal(pendingId(stateIn(before.body, conversation)), interaction, '起点：答案送出以前，他在另一台电脑上读得到这件事：' + before.text);

  await host.stop();
  const read = await queueStatus(story, second.token, conversation);
  assert.equal(read.status, 200, '宿主不在时，Hub 仍然答得出他的会话的状态：' + read.text);
  assert.equal(stateIn(read.body, conversation)?.mode, 'manual', '审批设置还是手动：' + read.text);
  assert.equal(pendingId(stateIn(read.body, conversation)), interaction, '待同意的事还在：' + read.text);
  assert.ok(read.text.includes(ASK.command), '他读得到要同意的是什么事：' + read.text);
  const listed = await listConversations(story, second.token);
  assert.ok(listed.text.includes(conversation), '他的会话列表里有这个会话：' + listed.text);
  const lost = await decide(story, first.token, conversation, interaction, 'allow_once');
  assert.ok(lost.status >= 400, '宿主不在，他的答案没有送到机器人，他得到的不能是成功：' + lost.status + ' ' + lost.text);
  assert.deepEqual(doneBy(host, a.user.id), [], '答案没有送到，机器人没有做');
  const away = await queueStatus(story, second.token, conversation);
  assert.equal(away.status, 200, away.text);
  assert.equal(pendingId(stateIn(away.body, conversation)), interaction, '机器人没有收到他的答案，这件事还在等他；他在另一台电脑上读到的状态里没有它：' + away.text);

  await host.start();
  const back = await queueStatus(story, second.token, conversation);
  assert.equal(back.status, 200, back.text);
  assert.equal(pendingId(stateIn(back.body, conversation)), interaction, '宿主回来以后，他在另一台电脑上读到的，还是这件在等他的事：' + back.text);
  const again = await decide(story, second.token, conversation, interaction, 'allow_once');
  assert.equal(again.status, 200, '他在另一台电脑上再点同意：' + again.text);
  assert.equal(host.calls('decide').length, 1, '宿主只收到一次他的答案');
  assert.equal(doneBy(host, a.user.id).length, 1, '机器人只做了一次');
});

// An administrator cancels a member's bot (`circle-hub bot member-disable`, or the form on the 「Bot 管理」 page) while the bot is doing work he assigned. The owner decided on 2026-11-29: a member's bot may not be cancelled while it is running.
// On the Hub side both the command and the form are refused, with the same answer: whose bot it is, when the Hub last recorded it running, and what the administrator can do (wait until the task ends; the member can stop his own task).
// A refused cancellation leaves his bot alone: he can still talk, and he can still say stop. After the work finishes or he stops it, the same cancellation succeeds. A member with nothing in progress is cancelled as usual. When the host does not answer, the Hub does not know whether work is in progress,
// so it does not cancel either, and the answer says what is missing and what to do next. If the host is not on this machine at all (no process is listening), nothing is in progress, and cancellation proceeds. What is cancelled is the bot, not his account.
// The owner decided again on 2026-11-30: changing the model connection (`bot set`), disabling an account (`user disable`), deleting an account (`user delete`) and reset (`reset`) are refused the same way while the bot is working (reset is covered in the hub/server/reset tests).
// A host that is present but nobody is listening (the socket is still there), or that does not answer in time, counts as already stopped. The action proceeds, and the answer says the host did not answer and was treated as stopped.
/** The first members named have a long job on the host, which works in the background; everybody named here has the bot. */
async function atWork(host: WorkHost, story: StoryHub, working: readonly TestUser[], idle: readonly TestUser[] = []): Promise<Map<TestUser, string>> {
  host.workInBackground();
  const conversations = new Map<TestUser, string>();
  for (const member of [...working, ...idle]) conversations.set(member, await conversationOn(story, member.token));
  for (const member of working) assert.equal((await send(story, member.token, conversations.get(member)!, '把这张脑图编完')).status, 200);
  assert.deepEqual([...host.jobs().running].sort(), working.map((member) => member.user.id).sort(), 'setup: 他们的活都在做');
  return conversations;
}

/** What the administrator must read when the Hub will not cancel a bot that is at work: whose it is, that it is running, what to do. */
const REFUSED_WHILE_RUNNING = {
  '类别词（已被占用）': /已被占用/,
  '说明机器人正在运行任务': /正在运行任务/,
  '说明这次操作会取消它': /会取消它/,
  '说明管理员可以等任务结束': /等任务结束/,
  '说明用户自己可以停止他的任务': /用户自己可以停止他的任务/,
};

/** An instant as the Hub writes it for the administrator: its local time, to the minute. */
const minuteOf = (iso: string): string => {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

/** The latest time the Hub recorded one of this member's conversations as running, read from what the Hub keeps: the time the answer names. */
async function lastRecordedRunning(story: StoryHub, member: Pick<TestUser, 'user'>): Promise<string> {
  const rows = await story.hub.records.bot!.listConversationStates(member.user.id);
  const times = rows.filter((row) => row.status === 'running').map((row) => row.updated_at).sort();
  assert.ok(times.length > 0, 'setup: Hub 记下了他的会话在运行');
  return minuteOf(times.at(-1)!);
}

test('S17-5 机器人正在做活的时候，管理员取消不了它，也停用不了他的账号：命令和“Bot 管理”页给出同一个拒绝，写明是谁的、什么时候记下在运行、可以怎么办；他说停或活做完以后做得了，只影响他一个人', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  const c = await story.member(C);
  await enableOnly(story, [a, b, c]);
  const conversations = await atWork(host, story, [a, b, c]);
  const says = (member: TestUser, text: string): Promise<BotAnswer> => send(story, member.token, conversations.get(member)!, text);
  const everybodyWorks = [a.user.id, b.user.id, c.user.id].sort();

  // By command: the answer names his bot only, and nothing was done to it.
  const refused = await story.circleHub(['bot', 'member-disable', A]);
  assert.equal(refused.code, 1, '取消被拒绝，退出码 1：' + refused.text);
  const wanted = { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A), 'Hub 最近一次记下它在运行的时间': new RegExp(await lastRecordedRunning(story, a)) };
  assert.deepEqual(lacks(refused.text, wanted), [], '回答没有说明这些事实：\n' + refused.text);
  assert.doesNotMatch(refused.text, new RegExp(B + '|' + C), '回答只说甲，不提别人');
  assert.equal(refused.stdout.length, 0, '没有取消，命令没有报告已停用：' + refused.stdout.join('\n'));
  const talked = await says(a, '取消被拒绝以后我接着说');
  assert.equal(talked.status, 200, '甲的机器人没有被取消，他照常说话：' + talked.text);
  assert.deepEqual([...host.jobs().running].sort(), everybodyWorks, '大家的活都还在做：被拒绝的取消没有动宿主');
  assert.equal((await says(b, '乙也照常说话')).status, 200, '乙的机器人不受影响');

  // By the button of his row: the same answer.
  const web = await story.console();
  const row = memberRow((await botManagementPage(web)).page.body, A);
  const button = row === null ? null : rowButton(row, a, 'disable');
  assert.ok(button !== null, '页上甲这一行要有“停用”的按钮：' + (row?.text ?? '页上没有甲这一行'));
  const pressed = await submit(web, button, {});
  assert.ok(pressed.status >= 400, '按“停用”被拒绝，不是成功：' + pressed.status);
  const said = pageText(pressed.body);
  const command = await story.circleHub(['bot', 'member-disable', A]);
  assert.equal(command.code, 1, command.text);
  // The page folds white space, so the two lines of the answer (错误 and 处理) read as one run of text.
  const answer = command.stderr.join('\n').replace(/^错误：/, '').replace(/\s+/g, ' ');
  assert.ok(said.includes(answer), '页面和命令是同一个回答。页面写的：\n' + said + '\n命令写的：\n' + answer);
  assert.deepEqual(lacks(said, { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A) }), [], '页面的回答没有说明这些事实：\n' + said);
  const after = memberRow((await botManagementPage(web)).page.body, A);
  assert.ok(after !== null && rowSays(after) === 'enabled', '页上甲这一行仍然是启用的：' + (after?.text ?? '没有这一行'));
  assert.equal((await says(a, '页上的取消被拒绝以后我接着说')).status, 200, '甲照常说话');

  // His account, which his bot acts as him with.
  const account = await story.circleHub(['user', 'disable', C]);
  assert.equal(account.code, 1, '停用账号被拒绝，退出码 1：' + account.text);
  const accountFacts = {
    '类别词（已被占用）': /已被占用/,
    '点名丙': new RegExp(C),
    '说明机器人正在运行任务': /正在运行任务/,
    'Hub 最近一次记下它在运行的时间': new RegExp(await lastRecordedRunning(story, c)),
    '说明这次操作会停用他的账号': /会停用他的账号/,
    '说明管理员可以等任务结束': /等任务结束/,
    '说明用户自己可以停止他的任务': /用户自己可以停止他的任务/,
  };
  assert.deepEqual(lacks(account.text, accountFacts), [], '回答没有说明这些事实：\n' + account.text);
  assert.doesNotMatch(account.text, new RegExp(A + '|' + B), '回答只说丙，不提别人');
  assert.equal(await mcpAccepts(story, c.token), true, '丙的登录照常能用：账号没有被停用');
  assert.equal((await says(c, '停用被拒绝以后我接着说')).status, 200, '丙的机器人照常');

  // He says stop: that goes through as always, and then the same command does it.
  const stopped = await stop(story, a.token, conversations.get(a)!);
  assert.equal(stopped.status, 200, '他说停，Hub 照常转给宿主：' + stopped.text);
  assert.equal(host.calls('stop').filter((frame) => frame.owner === a.user.id).length, 1, '停止转给了他自己的机器人');
  assert.deepEqual([...host.jobs().running].sort(), [b.user.id, c.user.id].sort(), '甲的活停了，乙和丙的还在做');
  await disableMember(story, a);
  const cancelled = await says(a, '取消以后');
  assert.equal(cancelled.status, 503, cancelled.text);
  assert.deepEqual(lacks(cancelled.said, NOT_ENABLED), [], '取消以后甲再说话，回答没有说明这些事实。甲看到的回答：\n' + cancelled.said);
  const stoppedAgain = await stop(story, a.token, conversations.get(a)!);
  if (stoppedAgain.status !== 200) {
    assert.equal(stoppedAgain.status, 503, stoppedAgain.text);
    assert.deepEqual(lacks(stoppedAgain.said, NOT_ENABLED), [], '取消以后甲再说停，回答没有说明这些事实。甲看到的回答：\n' + stoppedAgain.said);
  }
  assert.equal(await mcpAccepts(story, a.token), true, '他自己的登录照常能用：取消的是机器人，不是他的账号');
  assert.equal((await says(b, '乙不受影响')).status, 200, '乙的机器人不受影响');

  // The second one's work is done, the third one's is not: the button of the second one's row works.
  host.finishJob(b.user.id);
  const rowB = memberRow((await botManagementPage(web)).page.body, B);
  const buttonB = rowB === null ? null : rowButton(rowB, b, 'disable');
  assert.ok(buttonB !== null, '页上乙这一行要有“停用”的按钮：' + (rowB?.text ?? '页上没有乙这一行'));
  const done = await submit(web, buttonB, {});
  assert.equal(done.status, 303, '乙没有在做活，取消成功，回到这一页：' + pageText(done.body).slice(0, 400));
  const page = (await botManagementPage(web)).page.body;
  assert.equal(rowSays(memberRow(page, B)!), 'not-enabled', '页上乙这一行写明没有启用');
  assert.equal(rowSays(memberRow(page, C)!), 'enabled', '页上丙这一行仍然是启用的');
  const saidByB = await says(b, '取消以后');
  assert.equal(saidByB.status, 503, saidByB.text);
  assert.deepEqual(lacks(saidByB.said, NOT_ENABLED), [], '乙看到的回答没有说明这些事实：\n' + saidByB.said);
  assert.equal((await says(c, '丙不受影响')).status, 200, '丙的机器人不受影响');

  // The third one still works, and only he is named; when his work is done, the same commands go through.
  const stillWorks = await story.circleHub(['bot', 'member-disable', C]);
  assert.equal(stillWorks.code, 1, '丙的活还在做：' + stillWorks.text);
  assert.deepEqual(lacks(stillWorks.text, { ...REFUSED_WHILE_RUNNING, '点名丙': new RegExp(C) }), [], '回答没有说明这些事实：\n' + stillWorks.text);
  assert.doesNotMatch(stillWorks.text, new RegExp(A + '|' + B), '回答只说丙，不提甲和乙');
  host.finishJob(c.user.id);
  await disableMember(story, c);
  assert.equal((await discover(story, c.token)).status, 503, '丙的活做完以后，丙的机器人也取消了');
  await enableMember(story, c);
  await disableAccount(story, c);
  assert.equal(await mcpAccepts(story, c.token), false, '活做完以后停用得了账号：他的令牌立即失效');
  assert.equal(await mcpAccepts(story, b.token), true, '乙的账号不受影响');
});

// The two that ask the host in other ways: a host that is there and gives no usable answer, and no host at all.
test('S17-5 宿主不回答 Hub 的提问（谁有任务在排队或运行）：Hub 不取消，写明缺的是什么、下一步做什么，宿主回答以后照常处理；宿主不在这台机器上：没有活在做，取消照旧做得了', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a, b]);
  const conversations = await atWork(host, story, [a, b]);

  const wanted = {
    '类别词（暂时不可用）': /暂时不可用/,
    '说明宿主没有回答': /宿主没有回答/,
    '写明 Hub 问的是谁有任务在排队或运行': /谁有任务在排队或运行/,
    '点名甲': new RegExp(A),
    '说明 Hub 不知道他的机器人是不是正在运行任务': /不知道.*是不是正在运行任务/,
    '下一步：检查机器人宿主': /检查机器人宿主/,
  };
  host.answerWith('working', { status: 500, body: { code: 'host_failed', message: 'synthetic-host-failure' } });
  const failed = await story.circleHub(['bot', 'member-disable', A]);
  assert.equal(failed.code, 1, '宿主回答了错误：' + failed.text);
  assert.deepEqual(lacks(failed.text, wanted), [], '回答没有说明这些事实：\n' + failed.text);
  assert.doesNotMatch(failed.text, /synthetic-host-failure/, '不转述宿主自己的话');
  host.answerWith('working', { body: { ok: true } });
  const blank = await story.circleHub(['bot', 'member-disable', A]);
  assert.equal(blank.code, 1, '宿主的回答里没有成员清单：' + blank.text);
  assert.deepEqual(lacks(blank.text, { ...wanted, '写明回答里没有用户清单': /没有用户清单/ }), [], '回答没有说明这些事实：\n' + blank.text);
  assert.equal((await send(story, a.token, conversations.get(a)!, '没有取消')).status, 200, '两次都没有取消：甲照常说话');
  host.answerWith('working', null);
  const running = await story.circleHub(['bot', 'member-disable', A]);
  assert.equal(running.code, 1, running.text);
  assert.match(running.text, /正在运行任务/, '宿主回答以后，Hub 知道他的活在做：' + running.text);
  host.finishJob(a.user.id);
  await disableMember(story, a);

  // The second one is still at work when the host goes away.
  assert.deepEqual(host.jobs().running, [b.user.id], '起点：乙的活在做');
  await host.stop();
  await disableMember(story, b);
  const opened = await discover(story, b.token);
  assert.equal(opened.status, 503, opened.text);
  assert.deepEqual(lacks(opened.said, NOT_ENABLED), [], '取消了：乙看到的回答没有说明这些事实：\n' + opened.said);
});

// On 2026-11-30 the owner took changing the model connection out of "not a cancellation" (the “机器人” section of issue 381): a new key is refused while a bot works.
test('S17-5 会动到每个人的操作（只给启用的用户用、停用机器人模型、换模型连接），有机器人正在做活的时候都被拒绝，点名在做活的用户，谁的机器人都没有变；活做完以后才做得了', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  const c = await story.member(C);
  // The administrator has not narrowed who has the bot: all three have it.
  await saveModel(story);
  const conversations = await atWork(host, story, [a, b], [c]);
  const working = [a.user.id, b.user.id].sort();
  const named = { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A), '点名乙': new RegExp(B) };
  const nothingChanged = async (what: string): Promise<void> => {
    for (const member of [a, b, c]) assert.equal((await discover(story, member.token)).status, 200, member.user.name + ' 的机器人没有变：' + what);
  };
  for (const argv of [['bot', 'scope', 'selected'], ['bot', 'disable']]) {
    const refused = await story.circleHub(argv);
    assert.equal(refused.code, 1, argv.join(' ') + ' 被拒绝：' + refused.text);
    assert.deepEqual(lacks(refused.text, named), [], argv.join(' ') + ' 的回答没有说明这些事实：\n' + refused.text);
    assert.doesNotMatch(refused.text, new RegExp(C), '丙没有活在做，回答不提丙');
  }
  await nothingChanged('两条命令都没有做');
  // The two forms of the Bot 管理 page run the same commands: refused the same way.
  const web = await story.console();
  const page = (await botManagementPage(web)).page.body;
  const choice = scopeChoice(page);
  assert.ok(choice !== null, '页上要有选择谁有机器人的表单');
  const model = formsOf(page).find((form) => form.action.endsWith('/bot-disable'));
  assert.ok(model !== undefined, '页上要有停用机器人模型的按钮');
  for (const [what, pressed] of [['选“只有启用的成员”', await submit(web, choice.form, { [choice.field]: choice.selected })], ['停用机器人模型', await submit(web, model, {})]] as const) {
    assert.ok(pressed.status >= 400, what + '被拒绝：' + pressed.status);
    assert.deepEqual(lacks(pageText(pressed.body), named), [], what + '：页面的回答没有说明这些事实：\n' + pageText(pressed.body));
  }
  await nothingChanged('两个表单都没有做');

  // A new model connection is under every bot.
  const key = newModelKey();
  const configured = (): number => host.frames.filter((frame) => frame.op.action === 'configure').length;
  const toldBefore = configured();
  const refused = await story.circleHub(['bot', 'set'], { secrets: { 'bot-model': JSON.stringify({ ...BOT_MODEL, key }) } });
  assert.equal(refused.code, 1, '换模型连接被拒绝，退出码 1：' + refused.text);
  const wanted = {
    '类别词（已被占用）': /已被占用/,
    '点名甲': new RegExp(A),
    '说明机器人正在运行任务': /正在运行任务/,
    '点名乙': new RegExp(B),
    'Hub 最近一次记下甲的机器人在运行的时间': new RegExp(await lastRecordedRunning(story, a)),
    '说明这次操作会换掉他们的机器人正在用的模型连接': /会换掉它们正在用的模型连接/,
    '说明管理员可以等任务结束': /等任务结束/,
    '说明用户自己可以停止他的任务': /用户自己可以停止他的任务/,
  };
  assert.deepEqual(lacks(refused.text, wanted), [], '回答没有说明这些事实：\n' + refused.text);
  assert.ok(!refused.text.includes(key), '新密钥不在回答里');
  assert.equal(refused.stdout.length, 0, '没有保存，命令没有报告已保存：' + refused.stdout.join('\n'));
  assert.equal(configured(), toldBefore, '宿主没有收到新的配置');
  assert.equal((await send(story, a.token, conversations.get(a)!, '换密钥被拒绝以后我接着说')).status, 200, '甲的机器人照常');
  assert.deepEqual([...host.jobs().running].sort(), working, '两个人的活都还在做');

  for (const member of [a, b]) host.finishJob(member.user.id);
  await saveModel(story, key);
  assert.equal((await send(story, a.token, conversations.get(a)!, '换了密钥以后我接着说')).status, 200, '活做完以后保存得了，甲的机器人照常');
  host.finishJob(a.user.id);
  const narrowed = await story.circleHub(['bot', 'scope', 'selected']);
  assert.equal(narrowed.code, 0, '活都做完了：' + narrowed.text);
  for (const member of [a, b, c]) assert.equal((await discover(story, member.token)).status, 503, member.user.name + ' 没有启用');
});

// ------------------------------------------------------------------------------------------------------------------ S17-4

// S17-4 The bot is halfway through a compile and has a question for him.
// Target: the question stays in the session. He answers from any computer, and the bot continues.
// Today (partial): today the bot can ask him a question in the conversation.
//
// S17-5 He wants the bot to stop.
// Target: saying stop from any computer stops it, and, as in step 12, says where it stopped.
// Today (partial): today he can stop an answer the bot is in the middle of.
// The other half of S17-5: after he says stop, the bot says where it stopped, as in step 12 (which step it reached, which finished steps will not be undone, which were not done). On the Hub side, saying stop from any computer
// delivers the stop to his own bot, and nobody else can stop it. The stop point the host states reads the same on both of his computers. How the bot stops, and at which step, is the host's. The host here is a stand-in.

test('S17-4、S17-5 机器人问他的问题留在会话里，他在另一台电脑上回答，写明是哪个问题；他在任何一台电脑上说停就停，两台电脑都读得到停在哪里；别人停不了他的机器人（授权）', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const first = await issuedComputer(story, a, 'synthetic-first-computer');
  const second = await issuedComputer(story, a, 'synthetic-second-computer');
  const conversation = await conversationOn(story, first.token);
  const question = host.say(a.user.id, '这一条用例要不要按最新的命令树改？', 'assistant');
  const seen = await history(story, second.token, conversation, 0);
  assert.ok(seen.body.messages.some((message: { id: string }) => message.id === question.id), '问题留在会话里，另一台电脑读得到：' + seen.text);
  const answered = await send(story, second.token, conversation, '要改', { replyTo: question.id });
  assert.equal(answered.status, 200, answered.text);
  const handed = host.calls('send').at(-1);
  assert.equal(handed?.owner, a.user.id, '回答属于他本人的会话');
  assert.equal(handed?.op.replyTo, question.id, '回答写明是回答哪个问题');
  assert.equal(handed?.op.text, '要改', '回答的内容原样转给机器人');

  host.workInBackground();
  assert.equal((await send(story, first.token, conversation, '把这张脑图编完')).status, 200);
  assert.deepEqual(host.jobs().running, [a.user.id], '机器人在做他交代的活');
  const stopsOfHis = () => host.calls('stop').filter((frame) => frame.owner === a.user.id);
  for (const [who, token] of [['乙', b.token], ['管理员', story.admin.token]] as const) {
    const refused = await stop(story, token, conversation);
    assert.equal(refused.status, 404, who + '停不了甲的机器人：' + refused.text);
  }
  assert.deepEqual(host.jobs().running, [a.user.id], '甲的活照常在做');
  assert.equal(stopsOfHis().length, 0, '没有一个停止送到甲的机器人');
  assert.equal(host.cancelled, 0);

  host.stopReport(a.user.id, { activeStep: '上机验证', completedSteps: ['读脑图', '写用例'], notDone: ['交付报告'] });
  const stopped = await stop(story, second.token, conversation);
  assert.equal(stopped.status, 200, stopped.text);
  const facts = ['上机验证', '读脑图', '写用例', '交付报告'];
  assert.deepEqual(facts.filter((fact) => !stopped.text.includes(fact)), [], '说停的这台电脑读到的说明里，要写明停在哪一步、哪些已经做完、哪些没做：' + stopped.text);
  const lines = textsOf(await history(story, first.token, conversation, 0)).join('\n');
  assert.deepEqual(facts.filter((fact) => !lines.includes(fact)), [], '另一台电脑上读到的会话里也写着：' + lines);
  assert.deepEqual(host.jobs().running, [], '机器人的活停下来了');
  assert.deepEqual(stopsOfHis().map((frame) => frame.op.conversation), [conversation], '停的是他自己的机器人、他这个会话，只停了一次');
});

// ------------------------------------------------------------------------------------------------------------------ S17-6

// S17-6 Whose rights the bot uses.
// Target: the same rights as this Hub member. The bot can read PLM only if he can. The bot can use an environment or a workflow only if he can. No more and no less.
// Today (does not hold): today the bot can only chat and read attachments he sent. It cannot use his environments or workflows.
// When the bot calls the Hub for him it uses the credential the Hub handed the host. Three things hold together: what was not assigned to him, the bot cannot use; once it is assigned,
// the bot can use it at once, without a new credential; the bot cannot do more than he can. The credential is what the Hub hands the bot host on each call (botCredential in support/bot-work.ts).

test('S17-6 机器人代他调用 Hub 时，权限和他本人一致，不多也不少：没分配给他的用不了，分配以后用先前那份凭据马上能用，只分配给别人的仍然用不了；改动过的凭据不认，他被停用以后凭据马上不能用（授权）', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres, packs: ['plm', 'source-read'] });
  await connectPlm(story, systems, { assign: 'nobody' });
  const a = await story.member(A);
  const b = await story.member(B, ['source-read']);
  await enableBot(story, { members: [a, b] });
  const credential = await botCredential(story, host, a);
  const botOfB = { ...b, token: await botCredential(story, host, b) };
  const sides = [
    ['他自己的令牌', a.token],
    ['他登录的一台电脑', (await signedInComputer(story, a, 'synthetic-desktop', { scope: 'bot', consent: 'tick-if-asked' })).token],
    ['他登录的另一台电脑', (await signedInComputer(story, a, 'synthetic-laptop', { scope: 'bot', consent: 'tick-if-asked' })).token],
    ['机器人', credential],
  ] as const;
  /** What each of his sides sees and is told at this moment: the same for all of them. What a refusal says is step 08's business; here it only has to be the same. */
  const everySide = async (when: string) => {
    const rows = [];
    for (const [who, token] of sides) {
      const packs = await packsOf(story, token);
      const told = await readPlm(story, { ...a, token });
      rows.push({ who, packs, isError: told.isError, codes: told.codes, said: told.isError ? told.said : answerOf(told)[2] });
    }
    const [{ who: _who, ...own }] = rows as [(typeof rows)[number]];
    for (const { who, ...theirs } of rows) assert.deepEqual(theirs, own, when + '：' + who + '得到的和他自己得到的一样');
    return own;
  };

  const nothing = await everySide('什么都没分配给他');
  assert.ok(!nothing.packs.includes('source-read'), '没分配给他的工作流，哪一边都看不到');
  assert.equal(nothing.isError, true, '没分配给他的工作流，哪一边都用不了：\n' + nothing.said);

  await story.hub.assignPack(a.principal, 'source-read');
  const flowOnly = await everySide('只分配了工作流');
  assert.ok(flowOnly.packs.includes('source-read'), '分配工作流以后，每一边马上都看得到');
  assert.equal(flowOnly.isError, true, '业务系统还没分配给他，哪一边都读不了：\n' + flowOnly.said);

  await giveResourceToOnly(story, NAME.plm, [b]);
  const readByB = await readPlm(story, botOfB);
  assert.equal(readByB.isError, false, '乙能读 PLM，乙的机器人才能读（不少）：\n' + readByB.said);
  const notHis = await everySide('业务系统只分配给了乙');
  assert.equal(notHis.isError, true, '甲读不了 PLM，甲的机器人也读不了（不多）：\n' + notHis.said);
  assert.deepEqual(await observedCalls(story, { ...a, token: credential }, { user: b.user.id }), [], '乙的调用记录，甲自己看不到，甲的机器人也看不到');

  await giveResourceToAll(story, NAME.plm);
  const everything = await everySide('业务系统也分配给他了');
  assert.equal(everything.isError, false, '分配业务系统以后，每一边马上都读得到，机器人用的还是先前那份凭据：\n' + everything.said);

  // The credential itself: only as it was given, and only while his account is in use.
  assert.equal(await mcpAccepts(story, credential), true, '原样的凭据能用');
  const middle = Math.floor(credential.length / 2);
  const altered = credential.slice(0, middle) + (credential[middle] === 'A' ? 'B' : 'A') + credential.slice(middle + 1);
  assert.equal(await mcpAccepts(story, altered), false, '改了一个字符的凭据，Hub 不认');
  assert.equal(await mcpAccepts(story, credential.slice(0, -1)), false, '少了一个字符的凭据，Hub 不认');
  await disableAccount(story, a);
  assert.equal(await mcpAccepts(story, a.token), false, '停用以后他自己的令牌立即失效');
  assert.equal(await mcpAccepts(story, credential), false, '停用以后机器人用的凭据也立即不能用');
});

test('S17-6、S17-已定 机器人用的凭据、他的密钥和他存的密码，管理员的页面、命令输出、导出的调用日志、Hub 的日志和记录里都没有，他自己的页面里也没有，就算宿主把收到的密钥写进了它的错误里', SLOW, async (t) => {
  const { story, host, a, keyOf, computers } = await savedPasswords(t);
  const key = keyHeaderOf(keyOf.a);
  const credential = await botCredential(story, host, a);
  const conversation = await conversationOn(story, computers.a.token);
  // The host fails and says back what it was given: the failure is written to the call log, which is where a key could reach the administrator.
  host.answerWith('send', (frame) => ({ status: 500, body: { code: 'host_internal_error', message: '宿主出错了，收到的密钥是 ' + String((frame as SecretFrame).memberSecretKey) } }));
  const failed = await callWithKey(story, computers.a.token, { action: 'send', conversation, request: randomUUID(), text: '帮我登录跳板机' }, key);
  assert.ok(failed.status >= 400, '宿主出错，他得到的是失败：' + failed.status + ' ' + failed.text);
  const handed = framesFor(host, a.user.id, 'send').at(-1)!;
  assert.equal(handed.memberSecretKey, key, '起点：宿主收到了这次调用带来的密钥');
  const opened = openedIn(handed);
  assert.deepEqual(opened.values, { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device }, '起点：宿主打得开他的密码');
  const ofTheAdministrator = await placesOfTheAdministrator(story, a);
  const log = ofTheAdministrator['管理员导出的调用日志（circle-hub logs export）']!;
  assert.ok(log.includes('personal_bot'), '起点：这次失败写进了调用日志，导出的日志里有它：' + log.slice(0, 300));
  // The controls: the host is the one place these belong, and the scan must find each of them there.
  const handedOver = '【对照】转给宿主的调用（凭据和密钥在里面，密码的值不在）';
  const openedByHost = '【对照】宿主打开他的密码得到的';
  const places = await everyPlace(story, { members: [a], named: { ...ofTheAdministrator, [handedOver]: JSON.stringify(host.frames), [openedByHost]: JSON.stringify(opened.values) } });
  for (const [what, value, only] of [
    ['机器人用的凭据', credential, handedOver],
    ['他的密钥', key, handedOver],
    ['跳板机密码', PASSWORDS.jump, openedByHost],
    ['设备密码', PASSWORDS.device, openedByHost],
  ] as const) {
    assert.deepEqual(placesWith(places, value), [only], what + '的值只在对照里，Hub 经手的哪里都没有');
  }
});

// ------------------------------------------------------------------------------------------------------------------ S17-7

// S17-7 Where a delivered file is.
// Target: in his own space on 192.0.2.90, downloadable from any computer.
// Today (partial): a session can already send and receive files: kept for 30 days, at most 256 files or 512 MiB per person.

test('S17-7 机器人交付的文件在 Hub 上他自己的空间里：他从任何一台电脑都能下载，刚登录的也一样，内容一字不差；别的用户和管理员下载不到（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const other = await story.member(B);
  await enableBot(story, { members: [member, other] });
  const macbook = await issuedComputer(story, member, 'synthetic-macbook');
  const windows = await signedInComputer(story, member, 'synthetic-windows', { scope: 'bot', consent: 'tick-if-asked' });
  const content = Buffer.from('synthetic delivery: the compiled cases, 12 of them');
  const delivered = await host.deliverFile(member.user.id, content, 'cases.xlsx');
  const fresh = await signedInComputer(story, member, 'synthetic-new-laptop', { scope: 'bot', consent: 'never' });
  for (const computer of [macbook, windows, fresh]) {
    const got = await getFile(story, computer.token, delivered.sha256);
    assert.equal(got.status, 200, computer.name + '：' + got.said);
    assert.deepEqual(got.bytes, content, computer.name + ' 下载到的内容和交付的一字不差');
  }
  assert.equal((await getFile(story, other.token, delivered.sha256)).status, 404, '别的成员下载不到');
  assert.equal((await getFile(story, story.admin.token, delivered.sha256)).status, 404, '管理员也下载不到');
});

// The S17-7 limits, kept for 30 days and at most 256 files or 512 MiB per person, are already asserted (hub/server/bot-files.test.ts: 'bot-files exports quota/retention constants, prunes/rejects expired files, ...') and are not rewritten here.

test.todo('S17-7 他在另一台电脑上看得到某一次请求做出来的文件有哪些，再下载（缺入口：Hub 的合约里没有按会话或按请求列出文件的操作，只有按摘要下载的 GET /api/bot/v1/files/<摘要>；摘要要靠会话里的话告诉他，而宿主写进会话的话里怎么写文件，Hub 的合约没有定）');

// ------------------------------------------------------------------------------------------------------------------ S17-8

// S17-8 The model quota the bot uses is exhausted, or the key no longer works.
// Target: the session says so, and that an administrator has to deal with it on the Hub. After that, the work continues. (an external system)
// Today (partial): the session has one line. A dead key says the model refused the credential. An exhausted quota has no line of its own. The administrator is not named, and after the repair he has to send the message again himself.
// The code the host uses for “额度用完” is what the Hub accepts as model_quota_exhausted (mapHostError in hub/server/personal-bot.ts).

test('S17-8 机器人用的模型密钥失效、不可用或额度用完：回答说明是模型的事、要管理员处理，不泄露密钥和宿主的原话；额度补上或管理员换了密钥以后，他的下一句话在同一个会话里接着做', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { key } = await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  const model = { '说的是模型的事': /模型/, '要管理员处理': /管理员/ };
  for (const [code, status, facts] of [
    ['model_auth_failed', 502, model],
    ['model_not_found', 502, model],
    ['model_quota_exhausted', 429, { '说的是模型的额度': /额度|配额/, '要管理员处理': /管理员/ }],
  ] as const) {
    host.answerWith('send', { status, body: { code, message: 'raw upstream words with ' + key } });
    const told = await send(story, member.token, conversation, '继续编译');
    if (code === 'model_quota_exhausted') assert.ok(told.status >= 400, '回答是一个拒绝：' + told.status + ' ' + told.text);
    else assert.equal(told.status, 502, code + '：' + told.text);
    assert.deepEqual(lacks(told.said, facts), [], code + '：回答没有说明这些事实。成员看到的回答：\n' + told.said);
    assert.ok(!told.text.includes(key) && !told.text.includes('raw upstream words'), code + '：不泄露密钥，也不转述宿主的原话');
  }

  // The quota is there again: the Hub does not go on remembering that it was used up.
  host.answerWith('send', null);
  const again = await send(story, member.token, conversation, '继续编译');
  assert.equal(again.status, 200, '额度补上以后：' + again.text);
  const handed = host.calls('send').at(-1);
  assert.equal(handed?.owner, member.user.id);
  assert.equal(handed?.op.conversation, conversation, '还是同一个会话');

  // The key fails, and the administrator replaces it: the host is told at once, before he says another word.
  host.answerWith('send', { status: 502, body: { code: 'model_auth_failed', message: 'rejected' } });
  assert.equal((await send(story, member.token, conversation, '继续编译')).status, 502);
  host.answerWith('send', null);
  const told = host.frames.length;
  const fixed = newModelKey();
  await enableBot(story, { key: fixed, members: [member] });
  const notified = host.frames.slice(told).filter((frame) => frame.owner === '_hub' && frame.op.action === 'configure');
  assert.equal(notified.at(-1)?.config?.key, fixed, '换了密钥，宿主马上收到新的模型连接，他还没有再说话');
  const goesOn = await send(story, member.token, conversation, '继续编译');
  assert.equal(goesOn.status, 200, '他的下一句话接着做：' + goesOn.text);
  assert.equal(host.calls('send').at(-1)?.config?.key, fixed, '机器人用的是管理员新换的密钥');
});


// ------------------------------------------------------------------------------------------------------------------ S17-9

// S17-9 Several people have their own bots compile at the same time.
// Target: each compiles its own, and none can see another's. When 192.0.2.90 cannot keep up, the work queues and he is told his place in the queue.
// Today (does not hold): today the bot cannot compile, and there is no queue. Conversations already cannot see each other.
//
// S17-10 He has the bot compile while he uses Circle on his own computer for something else.
// Target: neither affects the other.
// Today (partial): the bot's answer is produced on the Hub and does not affect Circle's other sessions on his computer. The bot still cannot compile today.

test('S17-9、S17-10 好几个人同时用各自的机器人，会话互相看不到；一个人的机器人正忙的时候，别人的话和他自己 Circle 的工具调用都不用等，机器人的活也不受影响（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const people = [await story.member(A), await story.member(B), await story.member(C)] as const;
  await enableBot(story, { members: people });
  const conversations = await Promise.all(people.map((person) => conversationOn(story, person.token)));
  assert.equal(new Set(conversations).size, 3, '每个人有自己的会话');
  await Promise.all(people.map((person, index) => send(story, person.token, conversations[index]!, '这是 ' + person.user.name + ' 说的话')));
  for (const [index, person] of people.entries()) {
    const texts = textsOf(await history(story, person.token, conversations[index]!, 0)).join('\n');
    assert.match(texts, new RegExp(person.user.name), person.user.name + ' 读得到自己的话');
    for (const other of people.filter((candidate) => candidate !== person)) assert.ok(!texts.includes(other.user.name), person.user.name + ' 读不到 ' + other.user.name + ' 的话');
  }
  assert.deepEqual(new Set(host.calls('send').map((frame) => frame.owner)), new Set(people.map((person) => person.user.id)));

  // The bot of the first one holds its answer open.
  const [a, b] = people;
  const computer = await issuedComputer(story, a, 'synthetic-laptop');
  const hold = host.holdNextSend();
  t.after(async () => hold.release());
  let busyAnswered = false;
  const busy = send(story, computer.token, conversations[0]!, '把这张脑图编完').then((answer) => {
    busyAnswered = true;
    return answer;
  });
  busy.catch(() => undefined);
  await hold.arrived;
  const other = await send(story, b.token, conversations[1]!, '我只问一句');
  assert.equal(other.status, 200, other.text);
  assert.equal(busyAnswered, false, '乙的话回答的时候，甲的活还没做完');
  const listed = await (await story.mcp(a)).call('list_task_packs', {});
  assert.equal(listed.isError, false, JSON.stringify(listed.out.errors));
  assert.equal(busyAnswered, false, '他的 Circle 调用工具的时候，机器人的活还在做');
  hold.release();
  const finished = await busy;
  assert.equal(finished.status, 200, finished.text);
  assert.equal(host.cancelled, 0, '别人的话和他的工具调用都没有打断机器人的活');
});

// The queue in S17-9: when 192.0.2.90 cannot keep up, compiles queue and he is told his place. On the Hub side the administrator sets how many bots may work at once (`circle-hub bot limit`, or the form on the 「Bot 管理」 page).
// The Hub hands that limit to the host on each call. The host queues, tells each person their place, and the Hub delivers that to him. What to check: the limit reaches the host; a place moves forward as the work ahead finishes;
// a place is told only to that person, without saying who is ahead; if he says stop while queued, he no longer holds a place. Queuing itself is the host's. The host here is the stand-in in support/bot-work.ts, and it queues by the limit the Hub handed it.

test('S17-9 管理员定下机器人同时做的上限：用命令和用「Bot 管理」页上的表单都改得了，Hub 把上限转给机器人宿主；成员改不了（授权）', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  await setLimit(story, 2);
  assert.equal((await send(story, a.token, await conversationOn(story, a.token), '你好')).status, 200);
  assert.equal(host.calls('send').at(-1)?.limits?.concurrencyLimit, 2, '命令定下的上限到了宿主');
  const onPage = await setLimitOnPage(story, 1);
  assert.ok(onPage.named, '管理员控制台的导航里要有「Bot 管理」');
  assert.ok(onPage.status !== null, '「Bot 管理」页上要有定同时做的上限的表单');
  assert.ok(onPage.status < 400, '提交表单：' + onPage.status);
  assert.equal((await discover(story, a.token)).status, 200);
  assert.equal(host.calls('discover').at(-1)?.limits?.concurrencyLimit, 1, '页上的表单定下的上限也到了宿主');
  const command = await tryLimitAsMember(story, a, 9);
  assert.notEqual(command.code, 0, '成员运行 circle-hub bot limit 要被拒绝：' + command.text);
  assert.equal((await discover(story, a.token)).status, 200);
  assert.equal(host.calls('discover').at(-1)?.limits?.concurrencyLimit, 1, '成员改不了上限');
});

test('S17-9 192.0.2.90 忙不过来时机器人编译排队，告诉他排在第几：前面的做完或说停，名次往前走，说停的人不再占名次；名次只告诉本人，不说是谁在前面（授权）', SLOW, async (t) => {
  // The limit at one, the host working in the background: the first one's job runs, the other two wait.
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  const c = await story.member(C);
  await enableBot(story, { members: [a, b, c] });
  await setLimit(story, 1);
  host.workInBackground();
  const conversations = { a: await conversationOn(story, a.token), b: await conversationOn(story, b.token), c: await conversationOn(story, c.token) };
  const told = {
    a: await send(story, a.token, conversations.a, '甲的长任务'),
    b: await send(story, b.token, conversations.b, '乙的长任务'),
    c: await send(story, c.token, conversations.c, '丙的长任务'),
  };
  for (const answer of Object.values(told)) assert.equal(answer.status, 200, answer.text);
  assert.equal(stateIn(told.a.body, conversations.a)?.position, null, '甲的活在做，不用排');
  assert.equal(stateIn(told.b.body, conversations.b)?.position, 1, '乙排在第 1：' + told.b.text);
  assert.equal(stateIn(told.c.body, conversations.c)?.position, 2, '丙排在第 2：' + told.c.text);
  const second = await issuedComputer(story, b, 'synthetic-second-computer');
  const onSecond = await queueStatus(story, second.token, conversations.b);
  assert.equal(stateIn(onSecond.body, conversations.b)?.position, 1, '乙在另一台电脑上读到的也是第 1：' + onSecond.text);

  // Nothing he reads says who is ahead of him or behind.
  const reads = [
    told.b,
    await queueStatus(story, b.token, conversations.b),
    await queueStatus(story, second.token),
    await listConversations(story, b.token),
    await history(story, b.token, conversations.b, 0),
  ];
  const everything = reads.map((read) => read.text).join('\n');
  for (const other of [a, c]) {
    assert.ok(!everything.includes(other.user.id) && !everything.includes(other.user.name), '乙读到的回答里没有 ' + other.user.name + ' 的名字和编号');
  }
  assert.ok(!everything.includes('甲的长任务') && !everything.includes('丙的长任务'), '乙读到的回答里没有别人交代的话');
  for (const other of [conversations.a, conversations.c]) {
    const state = await queueStatus(story, b.token, other);
    assert.ok(state.status === 404 || stateIn(state.body, other)?.position == null, '乙读不到别人的会话的名次：' + state.text);
  }

  // The one in the middle says stop while he waits.
  const stopped = await stop(story, second.token, conversations.b);
  assert.equal(stopped.status, 200, stopped.text);
  const afterStop = { b: await queueStatus(story, b.token, conversations.b), c: await queueStatus(story, c.token, conversations.c) };
  assert.equal(stateIn(afterStop.b.body, conversations.b)?.position, null, '乙不再占名次：' + afterStop.b.text);
  assert.equal(stateIn(afterStop.c.body, conversations.c)?.position, 1, '丙往前走了一位：' + afterStop.c.text);
  assert.deepEqual(host.jobs().waiting, [c.user.id], '排着队的只剩丙');
  assert.ok(textsOf(await history(story, b.token, conversations.b, 0)).includes('乙的长任务'), '乙说过的话还在会话里');

  // He asks again and waits behind the other; the first one's job ends, and both move up.
  const behind = await send(story, b.token, conversations.b, '乙的另一个长任务');
  assert.equal(stateIn(behind.body, conversations.b)?.position, 2, '乙重新排，在丙的后面：' + behind.text);
  host.finishJob(a.user.id);
  const now = { b: await queueStatus(story, b.token, conversations.b), c: await queueStatus(story, c.token, conversations.c) };
  assert.equal(stateIn(now.c.body, conversations.c)?.position, null, '甲做完以后，丙开始做，不用再排：' + now.c.text);
  assert.equal(stateIn(now.c.body, conversations.c)?.status, 'running', '丙的活在做：' + now.c.text);
  assert.equal(stateIn(now.b.body, conversations.b)?.position, 1, '乙往前走了一位：' + now.b.text);

  // While the host is away, what the Hub itself keeps is told to its own member only.
  await host.stop();
  const away = await listConversations(story, b.token);
  assert.ok(!away.text.includes(conversations.a) && !away.text.includes(conversations.c), '宿主不在时，Hub 答的会话状态里也只有乙自己的：' + away.text);
  const awayStatus = await queueStatus(story, b.token, conversations.a);
  assert.ok(!awayStatus.text.includes(a.user.id) && stateIn(awayStatus.body, conversations.a) === null, '宿主不在时，乙也读不到甲的会话的状态：' + awayStatus.text);
});

// ------------------------------------------------------------------------------------------------------------------ S17-10
// S17-10: the bot is compiling. On the Hub side a run the bot starts with his credential, and a run Circle on his computer starts, are two runs under the same person, each its own.
// What to check: what the two runs read does not cross; one failing, or him stopping the bot, leaves the other alone.

test('S17-9、S17-10 几个人的机器人、同一个人的机器人和 Circle 同时开始运行：各是各的，读到的内容不串，别人的读不到；机器人那边失败或被停掉，他的 Circle 的运行照常', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  systems.refused.add(BUG.refused);
  const people = [await story.member(A, ['source-read']), await story.member(B, ['source-read']), await story.member(C, ['source-read'])];
  await enableBot(story, { members: people });

  const credentials = await Promise.all(people.map((person) => botCredential(story, host, person)));
  const started = await Promise.all(credentials.map(async (credential) => startReadOfDefect(await asHost(story, credential))));
  const runs = started.map((answer) => {
    assert.equal(answer.isError, false, answer.text);
    // The record of the run is its own, even when two of them read the very same defect.
    return { run: answer.out.run!.run, reference: answer.out.record! };
  });
  assert.equal(new Set(runs.map((row) => row.run)).size, 3, '每个人的机器人开始的是自己的一次运行');
  for (const [index, person] of people.entries()) {
    const web = await story.console(person);
    const circle = await story.mcp(person);
    for (const [other, row] of runs.entries()) {
      const task = await web.task(row.run);
      const read = await readReference(circle, row.reference);
      if (other === index) {
        assert.equal(task.status, 200, person.user.name + ' 的任务页上有他自己的运行');
        assert.equal(read.isError, false, person.user.name + ' 读得到自己的机器人这次运行的记录');
      } else {
        assert.equal(task.status, 404, person.user.name + ' 的任务页上没有别人的运行');
        assert.equal(read.isError, true, person.user.name + ' 读不到别人的机器人这次运行的记录');
      }
    }
  }

  // One member, his own Circle and his bot.
  const a = people[0]!;
  const circle = await story.mcp(a);
  const bot = await asHost(story, credentials[0]!);
  const [own, theirs] = await Promise.all([startReadOfDefect(circle), startReadOfMindMap(bot)]);
  assert.equal(own.isError, false, own.text);
  assert.equal(theirs.isError, false, theirs.text);
  assert.notEqual(own.out.run?.run, theirs.out.run?.run, '两份运行是各自的');
  assert.deepEqual(own.out.run?.sources.map((source) => source.external), ['plm:bug:' + BUG.readable], '他的 Circle 的运行读到的是缺陷');
  assert.deepEqual(theirs.out.run?.sources.map((source) => source.external?.split('@')[0]), ['agile:mindmap:' + MIND_MAP], '机器人的运行读到的是脑图');

  const reference = own.out.run?.sources[0]?.reference;
  assert.ok(reference !== undefined);
  const failed = await startReadOfDefect(bot, BUG.refused);
  assert.equal(failed.isError, true, '机器人这一边读不到，失败了');
  assert.equal((await readReference(circle, reference)).isError, false, '机器人那边失败，他的 Circle 的运行照常');
  const computer = await issuedComputer(story, a, 'synthetic-laptop');
  assert.equal((await stop(story, computer.token, await conversationOn(story, computer.token))).status, 200, '他停掉机器人');
  assert.equal((await readReference(circle, reference)).isError, false, '他停掉机器人，他的 Circle 的运行照常');
  const again = await startReadOfDefect(circle);
  assert.equal(again.isError, false, '他的 Circle 还能开始新的运行：' + again.text);
});

// S17-10, holding a test environment: he and the bot each hold one. On the Hub side the environment his Circle holds, and the one the bot holds with his credential, are two holdings under the same person, each its own.
// Releasing or stopping one leaves the other's lease as it was. The scene is the laboratory Hub (support/environments.ts) plus the bot host (support/bot-work.ts), joined in support/bot-environments.ts:
// the bot's call is the host taking the credential the Hub handed it to the Hub's MCP entry, and the lease table is the one an administrator reads.
let botLab: Promise<BotLab> | null = null;
const labOfBot = (): Promise<BotLab> => (botLab ??= openBotLab());
after(async () => {
  await (await botLab?.catch(() => undefined))?.close();
});
const LAB = { timeout: 240_000 } as const;

test('S17-6、S17-10 他和机器人各占一个测试环境：没分配给他的机器人占不了，他自己正占着的也占不了，写明是他自己占着的；一边释放或停掉，另一边原样不动；别的用户释放不了（授权）', LAB, async () => {
  const b = await openBotBeds(await labOfBot(), 's17-10-beds');
  const heldNow = async () => (await holdingsOf(b)).filter((row) => row.holder !== null);

  // One that is not his to use.
  const own = await b.scene.book(b.member, b.beds.spare);
  const bots = await b.scene.book(b.bot, b.beds.spare);
  assert.deepEqual(lacking(asksTheAdministrator(own)), [], 'setup: 他自己的 Circle 占没分配给他的环境，回答说明要找管理员分配：\n' + own.said);
  assert.deepEqual(lacking(asksTheAdministrator(bots)), [], '机器人占没分配给他的环境，回答没有说明这些事实：\n' + bots.said);
  assert.deepEqual([bots.codes, bots.text], [own.codes, own.text], '机器人得到的回答和他自己的 Circle 得到的一样');
  assert.deepEqual(await b.scene.holds(), [], '没有占下任何东西');

  // One each.
  const mine = await b.scene.book(b.member, b.beds.circle);
  assert.equal(mine.isError, false, 'setup: 他的 Circle 占 ' + b.beds.circle + '：\n' + mine.said);
  const theirs = await b.scene.book(b.bot, b.beds.bot);
  assert.equal(theirs.isError, false, '分配给他的环境，机器人用他的凭据占得到 ' + b.beds.bot + '：\n' + theirs.said);
  assert.notEqual(mine.booking, theirs.booking, '两次占用是各自的运行');
  assert.deepEqual(
    (await heldNow()).map((row) => [row.bed, row.holder, row.run]).sort(),
    [[b.beds.circle, b.member.user.name, mine.booking], [b.beds.bot, b.member.user.name, theirs.booking]].sort(),
    '租约表里持有的：\n' + (await b.scene.holds()).map((row) => row.raw).join('\n'),
  );
  const minesLines = await linesOf(b, b.beds.circle);
  const theirsLines = await linesOf(b, b.beds.bot);

  // The bot tries the one his Circle holds.
  const taken = await b.scene.book(b.bot, b.beds.circle);
  assert.equal(taken.isError, true, '机器人占到了他的 Circle 正占着的环境：\n' + taken.said);
  assert.deepEqual(lacking(namesOwnCompile(taken, mine)), [], '回答没有说明这些事实。机器人看到的回答：\n' + taken.said);
  assert.deepEqual(await linesOf(b, b.beds.circle), minesLines, '他的 Circle 占的那一套，租约一行都没有变');

  // Another member, to whom the environment is not assigned, tries to release the bot's booking.
  const refused = await b.scene.release(await b.scene.person('x'), theirs.booking!);
  assert.equal(refused.isError, true, '没分配这套环境的成员释放了机器人占的环境：\n' + refused.said);
  assert.deepEqual(await linesOf(b, b.beds.bot), theirsLines, '机器人占的那一套，租约一行都没有变');

  // He stops the bot on his computer.
  const stopped = await stop(b.story, b.computer.token, b.conversation);
  assert.equal(stopped.status, 200, stopped.text);
  assert.deepEqual(await linesOf(b, b.beds.circle), minesLines, '他停掉机器人，他的 Circle 占的那一套，租约一行都没有变（运行 ' + mine.booking + '）');

  // The bot releases its own; it books again, and his Circle releases its own.
  const byBot = await b.scene.release(b.bot, theirs.booking!);
  assert.equal(byBot.isError, false, byBot.said);
  assert.deepEqual((await heldNow()).map((row) => row.bed), [b.beds.circle], '机器人的那一套空出来了，他的 Circle 占的还在');
  assert.deepEqual(await linesOf(b, b.beds.circle), minesLines, '他的 Circle 占的那一套，租约一行都没有变（运行 ' + mine.booking + '）');
  const again = await b.scene.useBooking(b.member, mine.booking!, 'client0');
  assert.equal(again.isError, false, '机器人停了、释放了，他的 Circle 还用得了自己占的环境：\n' + again.said);
  const theirsAgain = await b.scene.book(b.bot, b.beds.bot);
  assert.equal(theirsAgain.isError, false, '机器人再占一次 ' + b.beds.bot + '：\n' + theirsAgain.said);
  const linesAgain = await linesOf(b, b.beds.bot);
  const byCircle = await b.scene.release(b.member, mine.booking!);
  assert.equal(byCircle.isError, false, byCircle.said);
  assert.deepEqual((await heldNow()).map((row) => row.bed), [b.beds.bot], '他的 Circle 的那一套空出来了，机器人占的还在');
  assert.deepEqual(await linesOf(b, b.beds.bot), linesAgain, '机器人占的那一套，租约一行都没有变（运行 ' + theirsAgain.booking + '）');
});
