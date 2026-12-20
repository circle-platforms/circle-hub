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
  BOT_MODEL, botCall, botManagementPage, boundMember, channelCall, channelMessage, conversationOn, discover, enableBot, formsOf, getFile, history, issuedComputer, mcpAccepts, newModelKey, openBotHub, openChannel,
  openWecomHub, send, signedInComputer, stop, submit, whereItAppears,
  type BotAnswer,
} from './support/bot.ts';
import {
  asHost, botCredential, decide, disableAccount, disableMember, enableOnly, factsOf, giveResourceToAll, giveResourceToOnly, knowledgeQuestions, listConversations, memberRow, observedCalls, openWorkHub,
  openWorkStory, pendingId, queueStatus, readReference, revokeComputer, rowButton, rowSays, saveModel, scopeChoice, setLimit, setLimitOnPage, setMode, skillTextOf, startReadOfDefect, startReadOfMindMap, stateIn,
  packsOf, toolNames, tryLimitAsMember,
} from './support/bot-work.ts';
import { BUG, MIND_MAP, NAME, connectAgile, connectPlm, lacks, openStory, pageText, readAgile, readPlm, type StoryHub } from './support/story-hub.ts';
import { holdingsOf, linesOf, openBotBeds, openBotLab, type BotLab } from './support/bot-environments.ts';
import { memberKey, needCapability } from './support/bot-sessions.ts';
import {
  actingWith, afterRounds, callWithKey, framesFor, givenWithCall, heldFor, hostRenews, keyHeaderOf, listSecrets, needRenewal, needSecretDoor, nextRenewal, openedIn, openRenewingApp, placesOfTheAdministrator,
  removeSecret, renewalsFor, saveSecret, saveSecretWith, savedSecret, secretNamesIn, takenAt, until, type SecretFrame,
} from './support/bot-credentials.ts';
import { asksTheAdministrator, lacking, namesOwnCompile } from './support/environments.ts';

const SLOW = { timeout: 120_000 } as const;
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

test('S17-1 机器人能做和他电脑上的 Circle 一样的事：Hub 把代他做事的凭据转给机器人宿主，每个人的调用带的是他自己的，宿主拿着它走 Hub 的 MCP 入口，看到的是这个人自己被分配的工作流', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres, packs: ['source-read'] });
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const credentialOfA = await botCredential(story, host, a);
  const credentialOfB = await botCredential(story, host, b);
  assert.notEqual(credentialOfA, credentialOfB, '甲和乙的凭据不是同一份');
  assert.ok((await packsOf(story, credentialOfA)).includes('source-read'), '甲被分配了这个工作流，他的机器人看得到');
  assert.ok(!(await packsOf(story, credentialOfB)).includes('source-read'), '乙没有被分配，他的机器人看不到');
});

test('S17-1 机器人能做和他电脑上的 Circle 一样的事：走 Hub 的同一个 MCP 入口，能用的工具和他电脑上的 Circle 一样', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const credential = await botCredential(story, host, a);
  const own = await toolNames(story, a.token);
  assert.ok(own.length > 0, '他自己的 Circle 看得到工具');
  assert.deepEqual(await toolNames(story, credential), own, '机器人看得到的工具和他电脑上的 Circle 一样');
});

test('S17-1 机器人能做和他电脑上的 Circle 一样的事（问答）：问 Hub 里的知识——读技能的说明、按词找资料——得到的回答和他电脑上的 Circle 一样', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres, packs: ['hub-observability'] });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const circle = await story.mcp(a);
  const bot = await asHost(story, await botCredential(story, host, a));
  for (const [tool, args] of knowledgeQuestions('hub-observability')) {
    const mine = await circle.call(tool, args);
    assert.equal(mine.isError, false, tool + ' ' + JSON.stringify(args) + '：他自己的 Circle 问得到：' + mine.text);
    assert.deepEqual(factsOf(await bot.call(tool, args)), factsOf(mine), tool + ' ' + JSON.stringify(args) + '：机器人得到的和他电脑上的 Circle 得到的一样');
  }
  assert.match(await skillTextOf(circle, 'hub-observability'), /^---\nname: hub-observability/, '读到的是技能的说明，不是空话');
});

test('S17-1 机器人能做和他电脑上的 Circle 一样的事（开始工作流、读业务系统、查脑图）：读得到的读得到，对他不可用的同样不可用，回答和他电脑上的 Circle 一样', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  systems.refused.add(BUG.refused);
  const a = await story.member(A, ['source-read']);
  await enableBot(story, { members: [a] });
  const bot = { ...a, token: await botCredential(story, host, a) };
  const readable = await readPlm(story, a, BUG.readable);
  assert.equal(readable.isError, false, '他自己的 Circle 读得到：' + readable.said);
  assert.equal((await readPlm(story, a, BUG.refused)).isError, true, 'PLM 不给 Hub 的账号看的缺陷，他自己的 Circle 也读不到');
  for (const bug of [BUG.readable, BUG.refused]) {
    const own = await readPlm(story, a, bug);
    const theirs = await readPlm(story, bot, bug);
    assert.deepEqual([theirs.isError, theirs.codes, theirs.said], [own.isError, own.codes, own.said], '缺陷 ' + bug + '：机器人得到的和他电脑上的 Circle 得到的一样');
  }
  const ownMap = await readAgile(story, a);
  assert.equal(ownMap.isError, false, '他自己的 Circle 读得到脑图：' + ownMap.said);
  const botMap = await readAgile(story, bot);
  assert.deepEqual([botMap.isError, botMap.codes, botMap.said], [ownMap.isError, ownMap.codes, ownMap.said], '脑图：机器人得到的和他电脑上的 Circle 得到的一样');
});

test('S17-1 机器人做的事和他本人做的一样记在他名下，第 08 步的规矩对机器人同样适用：他自己的 Circle 在调用记录里读得到机器人开始的那次运行；机器人读到的内容只有他自己读得到，乙和管理员读不到', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B, ['source-read']);
  await enableBot(story, { members: [a, b] });
  const bot = await asHost(story, await botCredential(story, host, a));
  const started = await startReadOfDefect(bot);
  assert.equal(started.isError, false, started.text);
  const run = started.out.run?.run;
  const reference = started.out.run?.sources[0]?.reference;
  assert.ok(run !== undefined && reference !== undefined, '机器人开始的运行有编号，读到了一份资料');
  assert.ok((await observedCalls(story, a, { run })).some((call) => call.tool === 'start_run' && call.user === a.user.id), '他自己的 Circle 在调用记录里读得到这次运行，记着是他');
  assert.deepEqual(await observedCalls(story, b, { run }), [], '乙读不到这次运行的调用记录');
  assert.equal((await readReference(await story.mcp(a), reference)).isError, false, '机器人读到的内容，他自己读得到');
  for (const [who, user] of [['乙', b], ['管理员', story.admin]] as const) {
    assert.equal((await readReference(await story.mcp(user), reference)).isError, true, who + '读不到机器人替他读到的内容');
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
  const { story, host } = await openBotHub(t, { postgres });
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

test('S17-已定 他存的密码，管理员看不到：密钥和密码的值，管理员的页面、命令输出、导出的调用日志、Hub 的日志和记录里都没有，就算宿主出错的时候把收到的密钥写进了它的错误里', SLOW, async (t) => {
  const { story, host, a, keyOf, computers } = await savedPasswords(t);
  const key = keyHeaderOf(keyOf.a);
  const conversation = await conversationOn(story, computers.a.token);
  // The host fails and says back what it was given: the failure is written to the call log, which is where a key could reach the administrator.
  host.answerWith('send', (frame) => ({ status: 500, body: { code: 'host_internal_error', message: '宿主出错了，收到的密钥是 ' + String((frame as SecretFrame).memberSecretKey) } }));
  const failed = await callWithKey(story, computers.a.token, { action: 'send', conversation, request: randomUUID(), text: '帮我登录跳板机' }, key);
  assert.ok(failed.status >= 400, '宿主出错，他得到的是失败：' + failed.status + ' ' + failed.text);
  const handed = framesFor(host, a.user.id, 'send').at(-1)!;
  assert.equal(handed.memberSecretKey, key, '起点：宿主收到了这次调用带来的密钥');
  const opened = openedIn(handed);
  assert.deepEqual(opened.values, { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device }, '起点：宿主打得开他的密码');
  const places = await placesOfTheAdministrator(story, a);
  const log = places['管理员导出的调用日志（circle-hub logs export）']!;
  assert.ok(log.includes('personal_bot'), '起点：这次失败写进了调用日志，导出的日志里有它：' + log.slice(0, 300));
  const named = {
    ...places,
    '【对照】转给宿主的调用（密钥在里面，密码的值不在）': JSON.stringify(host.frames),
    '【对照】宿主打开他的密码得到的': JSON.stringify(opened.values),
  };
  assert.deepEqual(await whereItAppears(story, key, { members: [a], named }), ['【对照】转给宿主的调用（密钥在里面，密码的值不在）'], '密钥只在转给宿主的调用里');
  for (const [what, value] of [['跳板机密码', PASSWORDS.jump], ['设备密码', PASSWORDS.device]] as const) {
    assert.deepEqual(await whereItAppears(story, value, { members: [a], named }), ['【对照】宿主打开他的密码得到的'], what + '的值只在宿主打开以后得到的里面，Hub 经手的哪里都没有');
  }
});

test('S17-已定 他删掉一份存的密码，机器人就用不到这一份了：宿主之后拿到的里面没有它，他别的密码还在；别的成员和管理员删不了他的，乙删自己同名的那份，他的不受影响', SLOW, async (t) => {
  const { story, host, a, keyOf, computers } = await savedPasswords(t);
  const open = async (): Promise<Record<string, unknown>> => {
    assert.equal((await callWithKey(story, computers.a.token, { action: 'discover' }, keyHeaderOf(keyOf.a))).status, 200);
    return openedIn(framesFor(host, a.user.id, 'discover').at(-1)!).values;
  };
  assert.deepEqual(await open(), { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device }, '起点：宿主打得开他存的两份');
  for (const [who, token] of [['乙', computers.b.token], ['管理员', story.admin.token]] as const) {
    assert.equal((await removeSecret(story, token, 'JUMP_HOST_PASSWORD')).status, 404, who + '删不了他存的 JUMP_HOST_PASSWORD（' + who + '那里没有这一份）');
  }
  assert.equal((await removeSecret(story, computers.b.token, 'DEVICE_PASSWORD')).status, 200, '乙删的是他自己存的那份 DEVICE_PASSWORD');
  assert.deepEqual(await open(), { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device }, '别人删不动他的两份，乙删自己的同名那份也不影响他的');
  const removed = await removeSecret(story, computers.a.token, 'DEVICE_PASSWORD');
  assert.equal(removed.status, 200, '他删掉自己的 DEVICE_PASSWORD：' + removed.text);
  assert.deepEqual(await open(), { JUMP_HOST_PASSWORD: PASSWORDS.jump }, '他删掉以后，宿主拿到的里面没有这一份，另一份还在');
  assert.deepEqual(secretNamesIn(await listSecrets(story, computers.a.token)), ['JUMP_HOST_PASSWORD'], '他自己列出来的也一样');
});

test('S17-已定 他存的密码只有他自己读得到、改得到：别的成员和管理员列出来的里面没有他的，别人用同一个名字存一份，是他自己的一份，盖不掉他的', SLOW, async (t) => {
  const { story, host, a, b, keyOf, computers } = await savedPasswords(t);
  const mine = await listSecrets(story, computers.a.token);
  assert.deepEqual(secretNamesIn(mine), ['DEVICE_PASSWORD', 'JUMP_HOST_PASSWORD'], '起点：他自己列得出来');
  const theirs = await listSecrets(story, computers.b.token);
  assert.deepEqual(secretNamesIn(theirs), ['DEVICE_PASSWORD'], '乙列出来的只有乙自己的');
  assert.ok(!theirs.text.includes(mine.body.secrets[0].envelope.ciphertext), '乙列出来的里面没有他的密文');
  assert.deepEqual(secretNamesIn(await listSecrets(story, story.admin.token)), [], '管理员列出来的里面没有他的');
  // He cannot write one in another member's name: a request that names someone else as the owner is refused, and nothing is written for him.
  const naming = await saveSecretWith(story, computers.b.token, savedSecret(keyOf.b, b, 'JUMP_HOST_PASSWORD', 'synthetic-member-b-in-his-name-2cd7'), { owner: a.user.id });
  assert.ok(naming.status >= 400 && naming.status < 500, '乙在请求里写上他的名字，被拒绝：' + naming.status + ' ' + naming.text);
  assert.deepEqual(secretNamesIn(await listSecrets(story, computers.b.token)), ['DEVICE_PASSWORD'], '乙名下没有多出这一份');
  // The same name, written by someone else, is that someone's own copy.
  assert.equal((await saveSecret(story, computers.b.token, savedSecret(keyOf.b, b, 'JUMP_HOST_PASSWORD', 'synthetic-member-b-wrote-this-9xw4'))).status, 200);
  assert.equal((await saveSecret(story, story.admin.token, savedSecret(keyOf.b, story.admin, 'DEVICE_PASSWORD', 'synthetic-admin-wrote-this-5vn6'))).status, 200);
  assert.equal((await callWithKey(story, computers.a.token, { action: 'discover' }, keyHeaderOf(keyOf.a))).status, 200);
  assert.deepEqual(openedIn(framesFor(host, a.user.id, 'discover').at(-1)!).values, { JUMP_HOST_PASSWORD: PASSWORDS.jump, DEVICE_PASSWORD: PASSWORDS.device }, '他的密码一个字没变，宿主打开还是他存的');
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

// The other half of S17-2: the bot keeps compiling on 192.0.2.90. On the Hub side a run the bot started in his name stays on the Hub and is not tied to one computer's connection.
// What to check: a run the bot starts while none of his computers is online is readable, with what it read, when he comes back on another computer; disconnecting one computer does not affect the credential the bot uses.

test('S17-2 他关掉电脑、断了网，机器人继续做：机器人在他不在的时候开始的运行留在 Hub 上，他回来在另一台电脑上登录，自己的任务页和自己的 Circle 读得到这次运行和它读到的内容，乙看不到', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B, ['source-read']);
  await enableBot(story, { members: [a, b] });
  const bot = await asHost(story, await botCredential(story, host, a));
  // From here on none of his computers is connected: only the bot works.
  const started = await startReadOfDefect(bot);
  assert.equal(started.isError, false, started.text);
  const run = started.out.run?.run;
  const reference = started.out.run?.sources[0]?.reference;
  assert.ok(run !== undefined && reference !== undefined);
  const morning = await signedInComputer(story, a, 'synthetic-next-morning', { consent: 'never' });
  const read = await readReference(await story.mcp({ token: morning.token }), reference);
  assert.equal(read.isError, false, '他回来用另一台电脑，读得到机器人读到的内容：' + read.text);
  assert.ok(read.text.includes(BUG.readable), '读到的是机器人读的那份资料：' + read.text.slice(0, 300));
  const task = await (await story.console(a)).task(run);
  assert.equal(task.status, 200, '他的任务页上有这次运行');
  assert.ok(pageText(task.body).includes('source-read'), '任务页上写着这次运行的工作流');
  assert.equal((await (await story.console(b)).task(run)).status, 404, '乙的任务页上没有它');
});

test('S17-2 他丢了电脑，在 Hub 上断开它（令牌作废）：机器人用的凭据照常能用，他的另一台电脑也照常能用', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres, packs: ['source-read'] });
  const a = await story.member(A, ['source-read']);
  await enableBot(story, { members: [a] });
  const laptop = await issuedComputer(story, a, 'synthetic-lost-laptop');
  const desktop = await issuedComputer(story, a, 'synthetic-desktop');
  const credential = await botCredential(story, host, { token: laptop.token, user: a.user });
  assert.equal(await mcpAccepts(story, laptop.token), true, '断开之前，这台电脑用得了');
  await revokeComputer(story, a, laptop);
  assert.equal(await mcpAccepts(story, laptop.token), false, '断开的这台电脑用不了了');
  assert.equal(await mcpAccepts(story, credential), true, '机器人用的凭据照常能用，不依赖他那台电脑的登录');
  assert.equal(await mcpAccepts(story, desktop.token), true, '他的另一台电脑照常能用');
  assert.equal((await send(story, desktop.token, await conversationOn(story, desktop.token), '我回来了')).status, 200, '他在另一台电脑上照常和机器人说话');
});


// The other half of S17-2: the bot keeps working while he is away, for longer than the first credential lasts. On the Hub side the credential the bot host uses to call the Hub for him is short-lived, and the Hub hands the host one only when he himself calls.
// While every computer of his is off there is no call from him. While work he assigned is still queued or running, the Hub itself hands the host a new credential, until the work is finished. What to check: after the first one expires, the credential the host holds still enters the Hub's MCP as him,
// the run it starts is recorded under his name, it is not under anyone else's, and it cannot read anyone else's; when the work is finished the Hub stops handing them out, and the last one the host holds stops working when it expires (the bot's rights are not wider than his).
// The Hub's clock, the credential lifetime and how often the Hub asks the host who still has work are set by this scene (support/bot-credentials.ts): it does not wait out the minutes, it moves the clock forward. The host here is a stand-in. It says who has work in progress,
// accepts a new credential, and uses it at the Hub's MCP entry.

/** Two members who may both read the synthetic PLM, the bot enabled for both. The Hub's credential is short-lived, its clock is the test's, and his calls to the bot go to that second address. */
async function awayFromComputers(t: { after(fn: () => Promise<void>): void }) {
  needRenewal();
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B, ['source-read']);
  await enableOnly(story, [a, b]);
  const hub = await openRenewingApp(t, story);
  hostRenews(host);
  host.workInBackground();
  return { story, systems, host, a, b, ...hub };
}

/** He gives the bot a long job with his own call (the only call of his the Hub sees); from then on none of his computers calls the Hub. */
async function givesALongJob(s: Awaited<ReturnType<typeof awayFromComputers>>, who: TestUser): Promise<void> {
  const conversation = await conversationOn(s.renewing, who.token);
  const sent = await send(s.renewing, who.token, conversation, '把这张脑图编完');
  assert.equal(sent.status, 200, sent.text);
}

test('S17-2 他关掉电脑、断了网，机器人接着做，做的时间比第一份凭据的有效期还长：宿主手里新的凭据照样以他本人的身份用 Hub，开始的运行记在他名下，乙看不到也读不到', SLOW, async (t) => {
  const s = await awayFromComputers(t);
  await givesALongJob(s, s.a);
  assert.deepEqual(s.host.jobs().running, [s.a.user.id], '起点：机器人在做他交代的活');
  const first = givenWithCall(s.host, s.a.user.id, 'send');
  assert.equal(await takenAt(first), true, '起点：他的话带来的这份凭据，宿主用得了');
  // From here on none of his computers calls the Hub; the Hub's clock goes past the life of the first credential.
  s.advance(s.lifeMs + 1);
  const held = await nextRenewal(s.host, s.a.user.id);
  assert.equal(await takenAt(first), false, '起点：过了一份凭据的有效期，第一份不能用了：Hub 不另给的话，机器人就替他做不了事');
  assert.notEqual(held.token, first.token, '宿主手里的是 Hub 后来给的新凭据');
  assert.equal(await takenAt(held), true, 'Hub 后来给的新凭据，宿主用得了');
  const bot = await actingWith(held);
  const started = await startReadOfDefect(bot);
  assert.equal(started.isError, false, '机器人用新凭据替他开始运行：' + started.text);
  const run = started.out.run?.run;
  const reference = started.out.run?.sources[0]?.reference;
  assert.ok(run !== undefined && reference !== undefined, '运行有编号，读到了一份资料');
  assert.ok((await observedCalls(s.story, s.a, { run })).some((call) => call.tool === 'start_run' && call.user === s.a.user.id), '调用记录里这次运行记在他名下');
  assert.deepEqual(await observedCalls(s.story, s.b, { run }), [], '乙读不到这次运行的调用记录');
  assert.equal((await (await s.story.console(s.a)).task(run)).status, 200, '他的任务页上有这次运行');
  assert.equal((await (await s.story.console(s.b)).task(run)).status, 404, '乙的任务页上没有它');
  assert.equal((await readReference(await s.story.mcp(s.a), reference)).isError, false, '机器人读到的内容，他自己读得到');
  for (const [who, user] of [['乙', s.b], ['管理员', s.story.admin]] as const) {
    assert.equal((await readReference(await s.story.mcp(user), reference)).isError, true, who + '读不到机器人替他读到的内容');
  }
});

test('S17-2 两个人的机器人都在做：过了第一份凭据的有效期，宿主手里每个人的新凭据还是只属于他自己，甲的读不到乙上传的东西，乙的也读不到甲的', SLOW, async (t) => {
  const s = await awayFromComputers(t);
  await givesALongJob(s, s.a);
  await givesALongJob(s, s.b);
  assert.deepEqual([...s.host.jobs().running].sort(), [s.a.user.id, s.b.user.id].sort(), '起点：两个人的活都在做');
  s.advance(s.lifeMs + 1);
  const heldA = await nextRenewal(s.host, s.a.user.id);
  const heldB = await nextRenewal(s.host, s.b.user.id);
  assert.notEqual(heldA.token, heldB.token, '两个人的凭据不是同一份');
  const bots = { a: await actingWith(heldA), b: await actingWith(heldB) };
  const uploaded = {
    a: await bots.a.upload(Buffer.from('# 甲的备忘\n\n合成的甲的话。\n'), 'a.md', 'text/markdown'),
    b: await bots.b.upload(Buffer.from('# 乙的备忘\n\n合成的乙的话。\n'), 'b.md', 'text/markdown'),
  };
  assert.equal((await readReference(bots.a, uploaded.a)).isError, false, '起点：甲的凭据读得到甲自己上传的');
  assert.equal((await readReference(bots.b, uploaded.b)).isError, false, '起点：乙的凭据读得到乙自己上传的');
  assert.equal((await readReference(bots.a, uploaded.b)).isError, true, '甲的凭据读不到乙上传的');
  assert.equal((await readReference(bots.b, uploaded.a)).isError, true, '乙的凭据读不到甲上传的');
  assert.equal((await readReference(await s.story.mcp(s.a), uploaded.a)).isError, false, '甲的凭据上传的，是甲自己的：甲自己的 Circle 读得到');
  assert.equal((await readReference(await s.story.mcp(s.b), uploaded.a)).isError, true, '乙自己的 Circle 读不到甲的凭据上传的');
  // Nor can either look into the other's calls: the Hub's call record shows each of them his own.
  const callsOf = async (client: typeof bots.a, user: string) => {
    const seen = (await client.call('get_nodes', { observability: { calls: { user } } })).out.observability;
    return seen !== undefined && 'calls' in seen ? seen.calls : [];
  };
  await until(async () => (await callsOf(bots.a, s.a.user.id)).length > 0, '甲的凭据读得到甲自己的调用记录');
  assert.deepEqual(await callsOf(bots.a, s.b.user.id), [], '甲的凭据看不到乙的调用记录');
  assert.deepEqual(await callsOf(bots.b, s.a.user.id), [], '乙的凭据看不到甲的调用记录');
});

test('S17-2 他交代的活做完了：Hub 不再给机器人新的凭据，宿主手里最后一份到期以后不能用了，机器人替他做不了别的事', SLOW, async (t) => {
  const s = await awayFromComputers(t);
  await givesALongJob(s, s.a);
  await nextRenewal(s.host, s.a.user.id);
  s.host.finishJob(s.a.user.id);
  await afterRounds(s.host, 2);
  const given = renewalsFor(s.host, s.a.user.id);
  await afterRounds(s.host, 3);
  assert.equal(renewalsFor(s.host, s.a.user.id), given, '活做完以后，Hub 没有再给宿主他的凭据');
  const last = heldFor(s.host, s.a.user.id)!;
  assert.equal(await takenAt(last), true, '起点：最后一份还在有效期里，宿主用得了');
  s.advance(s.lifeMs + 1);
  assert.equal(await takenAt(last), false, '过了有效期，最后一份不能用了');
});

test('S17-6 管理员想取消成员甲的机器人，而他的活还在做：被拒绝，Hub 照常给宿主甲的凭据；活做完以后取消得了，之后 Hub 不再给他的机器人宿主新的凭据，宿主手里已有的那份到期以后不能用；乙的机器人照常得到，甲自己的登录照常能用（授权）', SLOW, async (t) => {
  const s = await awayFromComputers(t);
  await givesALongJob(s, s.a);
  await givesALongJob(s, s.b);
  await nextRenewal(s.host, s.a.user.id);
  await nextRenewal(s.host, s.b.user.id);
  const refused = await s.story.circleHub(['bot', 'member-disable', A]);
  assert.equal(refused.code, 1, '甲的活还在做，取消被拒绝：' + refused.text);
  const kept = renewalsFor(s.host, s.a.user.id);
  await nextRenewal(s.host, s.a.user.id);
  assert.ok(renewalsFor(s.host, s.a.user.id) > kept, '被拒绝的取消没有动甲的机器人：Hub 照常给宿主他的凭据，他的活不会因为凭据到期断掉');
  s.host.finishJob(s.a.user.id);
  await disableMember(s.story, s.a);
  await afterRounds(s.host, 2);
  const givenA = renewalsFor(s.host, s.a.user.id);
  const givenB = renewalsFor(s.host, s.b.user.id);
  await afterRounds(s.host, 3);
  assert.equal(renewalsFor(s.host, s.a.user.id), givenA, '取消以后，Hub 没有再给宿主甲的凭据');
  assert.ok(renewalsFor(s.host, s.b.user.id) > givenB, '对照：乙的机器人照常得到');
  s.advance(s.lifeMs + 1);
  const heldB = await nextRenewal(s.host, s.b.user.id);
  assert.equal(await takenAt(heldFor(s.host, s.a.user.id)!), false, '甲手里最后一份到了期，不能用了');
  assert.equal(await takenAt(heldB), true, '对照：乙的新凭据用得了');
  assert.equal(await mcpAccepts(s.story, s.a.token), true, '甲自己的登录照常能用：取消的是机器人，不是他的账号');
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

/** A member with two computers and a conversation, the host standing by; another member and the administrator are there to try. */
async function approvalScene(t: { after(fn: () => Promise<void>): void }) {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const first = await issuedComputer(story, a, 'synthetic-first-computer');
  const second = await issuedComputer(story, a, 'synthetic-second-computer');
  const conversation = await conversationOn(story, first.token);
  return { story, host, a, b, first, second, conversation };
}

/** He sets the approval to manual on his first computer; the bot then meets something it must ask him about. Gives the Hub's answer to his message. */
async function leftForApproval(scene: Awaited<ReturnType<typeof approvalScene>>): Promise<{ sent: BotAnswer; interaction: string }> {
  const { story, host, a, first, conversation } = scene;
  const set = await setMode(story, first.token, conversation, 'manual');
  assert.equal(set.status, 200, '他把审批改成手动：' + set.text);
  host.willAsk(a.user.id, ASK);
  const sent = await send(story, first.token, conversation, '去登录设备');
  assert.equal(sent.status, 200, sent.text);
  const interaction = pendingId(stateIn(sent.body, conversation));
  assert.ok(interaction !== null, '手动模式下，要同意的事留在会话里，Hub 的回答里有它：' + sent.text);
  return { sent, interaction };
}

const textsOf = (read: BotAnswer): string[] => (read.body?.messages ?? []).map((message: { text: string }) => message.text);

test('S17-3 默认自动，机器人不问：他没有改过审批设置，机器人要做需要他同意的事，直接做，做过什么记在会话里；Hub 为这个会话记的设置是自动，他在另一台电脑上读到的也是自动', SLOW, async (t) => {
  const { story, host, a, first, second, conversation } = await approvalScene(t);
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
});

test('S17-3 他在机器人页把审批改成手动：这个设置送到他自己的机器人，他在另一台电脑上读到的也是手动', SLOW, async (t) => {
  const { story, host, a, first, second, conversation } = await approvalScene(t);
  const set = await setMode(story, first.token, conversation, 'manual');
  assert.equal(set.status, 200, set.text);
  const asked = host.calls('set_mode');
  assert.equal(asked.length, 1, '设置送到了机器人宿主');
  assert.equal(asked[0]?.owner, a.user.id, '送到的是他自己的机器人');
  assert.equal(asked[0]?.op.conversation, conversation);
  assert.equal(asked[0]?.op.mode, 'manual');
  const read = await queueStatus(story, second.token, conversation);
  assert.equal(read.status, 200, read.text);
  assert.equal(stateIn(read.body, conversation)?.mode, 'manual', '他在另一台电脑上读到的是手动：' + read.text);
});

test('S17-3 手动模式把要同意的事留在会话里：机器人要做需要他同意的事，没有他的同意不做，他在另一台电脑上读得到这件事', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { host, a, second, story, conversation } = scene;
  const { interaction } = await leftForApproval(scene);
  const read = await history(story, second.token, conversation, 0);
  assert.equal(read.status, 200, read.text);
  assert.ok(textsOf(read).some((line) => line.includes(ASK.prompt)), '要同意的事留在会话里，他在另一台电脑上读得到：' + textsOf(read).join('｜'));
  assert.equal(pendingId(stateIn(read.body, conversation)), interaction, '他在另一台电脑上读到的是同一件待同意的事');
  assert.ok(!host.messagesOf(a.user.id).some((message) => /已执行/.test(message.text)), '没有他的同意，机器人没有做');
});

test('S17-3 他在任何一台电脑上点同意，机器人才做：他在另一台电脑上点同意，Hub 把决定送到他自己的机器人，机器人接着做，会话里不再有待同意的事', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, a, first, second, conversation } = scene;
  const { interaction } = await leftForApproval(scene);
  const decided = await decide(story, second.token, conversation, interaction, 'allow_once');
  assert.equal(decided.status, 200, '他点同意：' + decided.status + ' ' + decided.text + '\nHub 的日志：' + story.hub.logs.slice(-2).join('｜'));
  const asked = host.calls('decide');
  assert.equal(asked.length, 1, '他的决定送到了机器人宿主');
  assert.equal(asked[0]?.owner, a.user.id, '送到的是他自己的机器人');
  assert.equal(asked[0]?.op.interactionId, interaction, '决定写明是对哪件事的');
  assert.equal(asked[0]?.op.decision, 'allow_once');
  const read = await history(story, first.token, conversation, 0);
  assert.ok(textsOf(read).some((line) => line.includes(ASK.command) && /已执行/.test(line)), '机器人接着做了，他在第一台电脑上读得到：' + textsOf(read).join('｜'));
  assert.equal(pendingId(stateIn(read.body, conversation)), null, '会话里不再有待同意的事');
});

test('S17-3 他点不同意，机器人不做，会话里写明没做', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, a, first, second, conversation } = scene;
  const { interaction } = await leftForApproval(scene);
  const decided = await decide(story, second.token, conversation, interaction, 'deny');
  assert.equal(decided.status, 200, '他点不同意：' + decided.status + ' ' + decided.text + '\nHub 的日志：' + story.hub.logs.slice(-2).join('｜'));
  assert.equal(host.calls('decide')[0]?.op.decision, 'deny', '送到机器人的是不同意，不是别的');
  const lines = textsOf(await history(story, first.token, conversation, 0));
  assert.ok(!host.messagesOf(a.user.id).some((message) => /已执行/.test(message.text)), '机器人没有做');
  assert.ok(lines.some((line) => line.includes(ASK.command) && /没有执行/.test(line)), '会话里写明没做：' + lines.join('｜'));
});

test('S17-3 别的成员看不到这条待同意的事，也点不了：乙和管理员读不到甲的待同意，决定不了它，甲的待同意还在，机器人什么也没做（授权）', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, a, b, second, conversation } = scene;
  const { interaction } = await leftForApproval(scene);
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
  assert.equal(host.calls('decide').filter((frame) => frame.owner === a.user.id).length, 0, '没有一个决定送到甲的机器人');
  assert.ok(!host.messagesOf(a.user.id).some((message) => /已执行/.test(message.text)), '机器人什么也没做');
  const still = await queueStatus(story, second.token, conversation);
  assert.equal(pendingId(stateIn(still.body, conversation)), interaction, '甲的待同意还在');
});

test('S17-3 同意只能由他本人点：机器人宿主自己的凭据，在机器人的入口上点不了同意，也改不了审批设置；请求里夹带别的字段也替他决定不了（授权）', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, a, first, second, conversation } = scene;
  const { interaction } = await leftForApproval(scene);
  const credential = await botCredential(story, host, a);
  const refusals = [await decide(story, credential, conversation, interaction, 'allow_session'), await setMode(story, credential, conversation, 'auto')];
  for (const refused of refusals) assert.equal(refused.status, 401, '宿主拿自己的凭据在机器人的入口上点同意、改审批设置，要被拒绝：' + refused.text);
  for (const smuggled of [{ decision: 'allow_once', interactionId: interaction }, { approve: true }, { mode: 'auto', interactionId: interaction }]) {
    const refused = await send(story, first.token, conversation, '我同意', smuggled);
    assert.ok(refused.status === 400 || (refused.status === 200 && host.calls('decide').length === 0), '夹带 ' + Object.keys(smuggled).join('、') + ' 的消息不能当作他的决定：' + refused.text);
  }
  assert.equal(host.calls('decide').length, 0, '没有任何决定送到机器人');
  assert.ok(!host.messagesOf(a.user.id).some((message) => /已执行/.test(message.text)), '机器人什么也没做');
  const still = await queueStatus(story, second.token, conversation);
  assert.equal(pendingId(stateIn(still.body, conversation)), interaction, '待同意的事还在等他');
  assert.equal(stateIn(still.body, conversation)?.mode, 'manual', '审批设置还是手动');
});

test('S17-3 机器人宿主这时不在：他在另一台电脑上仍然读得到审批设置和待同意的事', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, second, conversation } = scene;
  const { interaction } = await leftForApproval(scene);
  await host.stop();
  const read = await queueStatus(story, second.token, conversation);
  assert.equal(read.status, 200, '宿主不在时，Hub 仍然答得出他的会话的状态：' + read.text);
  const state = stateIn(read.body, conversation);
  assert.equal(state?.mode, 'manual', '审批设置还是手动：' + read.text);
  assert.equal(pendingId(state), interaction, '待同意的事还在：' + read.text);
  assert.ok(read.text.includes(ASK.command), '他读得到要同意的是什么事：' + read.text);
  const listed = await listConversations(story, second.token);
  assert.ok(listed.text.includes(conversation), '他的会话列表里有这个会话：' + listed.text);
});


// The other half of S17-3: he consents, but the answer does not reach the bot (the host is away). The page says what needs consent stays in the session, and the bot acts only after he consents from any computer. If the answer never reaches the bot,
// the bot still has no consent to act on, and the matter is still waiting for him. What he gets must be that it was not done, not that it was. The page does not say whether he can change an answer, or what a second delivery of the same answer does, so those two are not tested here.

test('S17-3 他点了同意，但这个答案没有送到机器人（宿主这时不在）：他得到的不是成功，机器人没有做；宿主回来以后，他在另一台电脑上读得到这件要同意的事，再点同意，机器人才做，只做一次', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, a, first, second, conversation } = scene;
  for (const capability of ['mode_switch', 'decide', 'queue_status'] as const) await needCapability(story, first.token, capability);
  const { interaction } = await leftForApproval(scene);
  await host.stop();
  const lost = await decide(story, first.token, conversation, interaction, 'allow_once');
  assert.ok(lost.status >= 400, '宿主不在，他的答案没有送到机器人，他得到的不能是成功：' + lost.status + ' ' + lost.text);
  assert.ok(!host.messagesOf(a.user.id).some((message) => /已执行/.test(message.text)), '答案没有送到，机器人没有做');
  await host.start();
  const read = await queueStatus(story, second.token, conversation);
  assert.equal(read.status, 200, read.text);
  assert.equal(pendingId(stateIn(read.body, conversation)), interaction, '宿主回来以后，他在另一台电脑上读到的，还是这件在等他的事：' + read.text);
  const again = await decide(story, second.token, conversation, interaction, 'allow_once');
  assert.equal(again.status, 200, '他在另一台电脑上再点同意：' + again.text);
  assert.equal(host.calls('decide').length, 1, '宿主只收到一次他的答案');
  assert.equal(host.messagesOf(a.user.id).filter((message) => /已执行/.test(message.text)).length, 1, '机器人只做了一次');
});

test('S17-3 他点了同意，但这个答案没有送到机器人（宿主这时不在）：这件要同意的事还在等他，他在另一台电脑上仍然读得到，因为机器人还没有收到他的答案', SLOW, async (t) => {
  const scene = await approvalScene(t);
  const { story, host, first, second, conversation } = scene;
  for (const capability of ['mode_switch', 'decide', 'queue_status'] as const) await needCapability(story, first.token, capability);
  const { interaction } = await leftForApproval(scene);
  const before = await queueStatus(story, second.token, conversation);
  assert.equal(pendingId(stateIn(before.body, conversation)), interaction, '起点：答案送出以前，他在另一台电脑上读得到这件事：' + before.text);
  await host.stop();
  const lost = await decide(story, first.token, conversation, interaction, 'allow_once');
  assert.ok(lost.status >= 400, '起点：宿主不在，他的答案没有送到：' + lost.status + ' ' + lost.text);
  const away = await queueStatus(story, second.token, conversation);
  assert.equal(away.status, 200, away.text);
  assert.equal(pendingId(stateIn(away.body, conversation)), interaction, '机器人没有收到他的答案，这件事还在等他；他在另一台电脑上读到的状态里没有它：' + away.text);
});

// S17-3, the approval setting is made while the host is away. The setting is state the Hub keeps for this session. The page says manual mode leaves what needs consent in the session: if he set manual, manual still counts when the host comes back.
// The host here is the kind that reports its own approval setting (reportsMode in support/bot-work.ts). It has just started, does not know what he set while it was away, and reports the default, automatic.
/** A member with two computers and a conversation; the host says its approval mode in every answer. */
async function awayScene(t: { after(fn: () => Promise<void>): void }) {
  const { story, host } = await openWorkHub(t, { postgres, host: { reportsMode: true } });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const first = await issuedComputer(story, a, 'synthetic-first-computer');
  const second = await issuedComputer(story, a, 'synthetic-second-computer');
  await needCapability(story, first.token, 'mode_switch');
  const conversation = await conversationOn(story, first.token);
  return { story, host, a, first, second, conversation };
}

test('S17-3 他在机器人宿主不在的时候把审批改成手动：宿主回来以后，机器人要做需要他同意的事，先问他，没有他的同意不做', SLOW, async (t) => {
  const { story, host, a, first, second, conversation } = await awayScene(t);
  await host.stop();
  const set = await setMode(story, first.token, conversation, 'manual');
  if (set.status !== 200) {
    // The Hub did not take the setting while the host was away: then he is told so, and nothing is left half set.
    assert.ok(set.status >= 400 && set.said !== '', '宿主不在时，Hub 没有受理这个设置，要对他说清楚：' + set.text);
    return;
  }
  await host.start();
  host.willAsk(a.user.id, ASK);
  const sent = await send(story, second.token, conversation, '去登录设备');
  assert.equal(sent.status, 200, sent.text);
  assert.ok(
    pendingId(stateIn(sent.body, conversation)) !== null,
    '他在宿主不在的时候设了手动，Hub 回答已经设了（' + set.status + '）；宿主回来以后，机器人要做需要他同意的事，没有问他：\n' + sent.text,
  );
  assert.ok(!host.messagesOf(a.user.id).some((message) => /已执行/.test(message.text)), '没有他的同意，机器人没有做');
});

test('S17-3 他在机器人宿主不在的时候把审批改成手动：宿主回来以后，他在另一台电脑上读到的审批设置还是手动，不是宿主的默认', SLOW, async (t) => {
  const { story, host, first, second, conversation } = await awayScene(t);
  await host.stop();
  const set = await setMode(story, first.token, conversation, 'manual');
  if (set.status !== 200) {
    assert.ok(set.status >= 400 && set.said !== '', '宿主不在时，Hub 没有受理这个设置，要对他说清楚：' + set.text);
    return;
  }
  await host.start();
  const read = await queueStatus(story, second.token, conversation);
  assert.equal(read.status, 200, read.text);
  assert.equal(stateIn(read.body, conversation)?.mode, 'manual', '他设了手动，Hub 回答已经设了；宿主回来以后，他在另一台电脑上读到的不是手动：\n' + read.text);
});

test('S17-3 宿主不在的时候，别的成员拿他的会话编号改审批：他的审批设置没有变，宿主回来以后机器人照他自己的设置做（授权）', SLOW, async (t) => {
  const { story, host, a, first, conversation } = await awayScene(t);
  const b = await story.member(B);
  await host.stop();
  const tried = await setMode(story, (await issuedComputer(story, b, 'synthetic-computer-of-b')).token, conversation, 'manual');
  const mine = await queueStatus(story, first.token, conversation);
  assert.notEqual(stateIn(mine.body, conversation)?.mode, 'manual', '甲的审批设置被乙改了。乙得到的回答：' + tried.status + ' ' + tried.text + '\n甲读到的：' + mine.text);
  await host.start();
  host.willAsk(a.user.id, ASK);
  const sent = await send(story, first.token, conversation, '去登录设备');
  assert.equal(pendingId(stateIn(sent.body, conversation)), null, '乙改的设置没有对甲生效，机器人照默认的自动做：' + sent.text);
});

// An administrator cancels a member's bot (`circle-hub bot member-disable`, or the form on the 「Bot 管理」 page) while the bot is doing work he assigned. The owner decided on 2026-11-29: a member's bot may not be cancelled while it is running.
// On the Hub side both the command and the form are refused, with the same answer: whose bot it is, when the Hub last recorded it running, and what the administrator can do (wait until the task ends; the member can stop his own task).
// A refused cancellation leaves his bot alone: he can still talk, and he can still say stop. After the work finishes or he stops it, the same cancellation succeeds. A member with nothing in progress is cancelled as usual. When the host does not answer, the Hub does not know whether work is in progress,
// so it does not cancel either, and the answer says what is missing and what to do next. If the host is not on this machine at all (no process is listening), nothing is in progress, and cancellation proceeds. What is cancelled is the bot, not his account.
// The owner decided again on 2026-11-30: changing the model connection (`bot set`), disabling an account (`user disable`), deleting an account (`user delete`) and reset (`reset`) are refused the same way while the bot is working (reset is covered in the hub/server/reset tests).
// A host that is present but nobody is listening (the socket is still there), or that does not answer in time, counts as already stopped. The action proceeds, and the answer says the host did not answer and was treated as stopped.
/** Two members with the bot, each with a long job running on the host; the administrator is about to cancel the first one's bot. */
async function runningScene(t: { after(fn: () => Promise<void>): void }) {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableOnly(story, [a, b]);
  host.workInBackground();
  const credentialOfA = await botCredential(story, host, a);
  const credentialOfB = await botCredential(story, host, b);
  const conversations = { a: await conversationOn(story, a.token), b: await conversationOn(story, b.token) };
  assert.equal((await send(story, a.token, conversations.a, '把这张脑图编完')).status, 200);
  assert.equal((await send(story, b.token, conversations.b, '把那张脑图也编完')).status, 200);
  assert.deepEqual([...host.jobs().running].sort(), [a.user.id, b.user.id].sort(), 'setup: 两个人的活都在做');
  return { story, host, a, b, credentialOfA, credentialOfB, conversations };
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

test('S17-5 管理员在成员甲的机器人正在做活的时候取消它：命令被拒绝，回答说明是谁的机器人、Hub 最近一次记下它在运行是什么时候、管理员可以怎么办；甲的机器人没有被取消，他照常和机器人说话', SLOW, async (t) => {
  const s = await runningScene(t);
  const refused = await s.story.circleHub(['bot', 'member-disable', A]);
  assert.equal(refused.code, 1, '取消被拒绝，退出码 1：' + refused.text);
  const wanted = { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A), 'Hub 最近一次记下它在运行的时间': new RegExp(await lastRecordedRunning(s.story, s.a)) };
  assert.deepEqual(lacks(refused.text, wanted), [], '回答没有说明这些事实：\n' + refused.text);
  assert.doesNotMatch(refused.text, new RegExp(B), '回答只说甲，不提乙');
  assert.equal(refused.stdout.length, 0, '没有取消，命令没有报告已停用：' + refused.stdout.join('\n'));
  const talked = await send(s.story, s.a.token, s.conversations.a, '取消被拒绝以后我接着说');
  assert.equal(talked.status, 200, '甲的机器人没有被取消，他照常说话：' + talked.text);
  assert.deepEqual([...s.host.jobs().running].sort(), [s.a.user.id, s.b.user.id].sort(), '两个人的活都还在做：被拒绝的取消没有动宿主');
  assert.equal((await send(s.story, s.b.token, s.conversations.b, '乙也照常说话')).status, 200, '乙的机器人不受影响');
});

test('S17-5 管理员在「Bot 管理」页上按甲那一行的「停用」，而甲的机器人正在做活：页面给出和命令同一个回答，甲的机器人没有被取消', SLOW, async (t) => {
  const s = await runningScene(t);
  const web = await s.story.console();
  const row = memberRow((await botManagementPage(web)).page.body, A);
  const button = row === null ? null : rowButton(row, s.a, 'disable');
  assert.ok(button !== null, '页上甲这一行要有「停用」的按钮：' + (row?.text ?? '页上没有甲这一行'));
  const pressed = await submit(web, button, {});
  assert.ok(pressed.status >= 400, '按「停用」被拒绝，不是成功：' + pressed.status);
  const said = pageText(pressed.body);
  const command = await s.story.circleHub(['bot', 'member-disable', A]);
  assert.equal(command.code, 1, command.text);
  // The page folds white space, so the two lines of the answer (错误 and 处理) read as one run of text.
  const answer = command.stderr.join('\n').replace(/^错误：/, '').replace(/\s+/g, ' ');
  assert.ok(said.includes(answer), '页面和命令是同一个回答。页面写的：\n' + said + '\n命令写的：\n' + answer);
  assert.deepEqual(lacks(said, { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A) }), [], '页面的回答没有说明这些事实：\n' + said);
  const after = memberRow((await botManagementPage(web)).page.body, A);
  assert.ok(after !== null && rowSays(after) === 'enabled', '页上甲这一行仍然是启用的：' + (after?.text ?? '没有这一行'));
  assert.equal((await send(s.story, s.a.token, s.conversations.a, '页上的取消被拒绝以后我接着说')).status, 200, '甲照常说话');
});

test('S17-5 他自己说停不受影响：甲在机器人做活的时候说停，停止转给了宿主；停下以后管理员取消得了，取消以后他再说话得到没有启用的说明，他自己的登录照常能用', SLOW, async (t) => {
  const s = await runningScene(t);
  assert.equal((await s.story.circleHub(['bot', 'member-disable', A])).code, 1, '起点：甲的活在做，取消不了');
  const stopped = await stop(s.story, s.a.token, s.conversations.a);
  assert.equal(stopped.status, 200, '他说停，Hub 照常转给宿主：' + stopped.text);
  assert.equal(s.host.calls('stop').filter((frame) => frame.owner === s.a.user.id).length, 1, '停止转给了他自己的机器人');
  assert.deepEqual(s.host.jobs().running, [s.b.user.id], '甲的活停了，乙的还在做');
  await disableMember(s.story, s.a);
  const said = await send(s.story, s.a.token, s.conversations.a, '取消以后');
  assert.equal(said.status, 503, said.text);
  assert.deepEqual(lacks(said.said, NOT_ENABLED), [], '取消以后甲再说话，回答没有说明这些事实。甲看到的回答：\n' + said.said);
  const stoppedAgain = await stop(s.story, s.a.token, s.conversations.a);
  if (stoppedAgain.status !== 200) {
    assert.equal(stoppedAgain.status, 503, stoppedAgain.text);
    assert.deepEqual(lacks(stoppedAgain.said, NOT_ENABLED), [], '取消以后甲再说停，回答没有说明这些事实。甲看到的回答：\n' + stoppedAgain.said);
  }
  assert.equal(await mcpAccepts(s.story, s.a.token), true, '他自己的登录照常能用：取消的是机器人，不是他的账号');
  assert.equal((await send(s.story, s.b.token, s.conversations.b, '乙不受影响')).status, 200, '乙的机器人不受影响');
});

test('S17-5 活做完以后可以取消：甲的活做完，同一条命令取消得了；乙的活还在做，乙的机器人仍然取消不了，回答只点乙的名', SLOW, async (t) => {
  const s = await runningScene(t);
  assert.equal((await s.story.circleHub(['bot', 'member-disable', A])).code, 1, '起点：甲的活在做，取消不了');
  s.host.finishJob(s.a.user.id);
  await disableMember(s.story, s.a);
  assert.equal((await discover(s.story, s.a.token)).status, 503, '甲的机器人取消了');
  const refused = await s.story.circleHub(['bot', 'member-disable', B]);
  assert.equal(refused.code, 1, '乙的活还在做：' + refused.text);
  assert.deepEqual(lacks(refused.text, { ...REFUSED_WHILE_RUNNING, '点名乙': new RegExp(B) }), [], '回答没有说明这些事实：\n' + refused.text);
  assert.doesNotMatch(refused.text, new RegExp(A), '回答只说乙，不提甲');
  s.host.finishJob(s.b.user.id);
  await disableMember(s.story, s.b);
  assert.equal((await discover(s.story, s.b.token)).status, 503, '乙的活做完以后，乙的机器人也取消了');
});

test('S17-5 没有在做活的成员照常被取消：甲的活在做，乙的活做完了：在「Bot 管理」页上按乙那一行的「停用」取消成功，乙再说话得到没有启用的说明；甲的机器人不受影响', SLOW, async (t) => {
  const s = await runningScene(t);
  s.host.finishJob(s.b.user.id);
  const web = await s.story.console();
  const row = memberRow((await botManagementPage(web)).page.body, B);
  const button = row === null ? null : rowButton(row, s.b, 'disable');
  assert.ok(button !== null, '页上乙这一行要有「停用」的按钮：' + (row?.text ?? '页上没有乙这一行'));
  const pressed = await submit(web, button, {});
  assert.equal(pressed.status, 303, '乙没有在做活，取消成功，回到这一页：' + pageText(pressed.body).slice(0, 400));
  const page = (await botManagementPage(web)).page.body;
  assert.equal(rowSays(memberRow(page, B)!), 'not-enabled', '页上乙这一行写明没有启用');
  assert.equal(rowSays(memberRow(page, A)!), 'enabled', '页上甲这一行仍然是启用的');
  const said = await send(s.story, s.b.token, s.conversations.b, '取消以后');
  assert.equal(said.status, 503, said.text);
  assert.deepEqual(lacks(said.said, NOT_ENABLED), [], '乙看到的回答没有说明这些事实：\n' + said.said);
  assert.equal((await send(s.story, s.a.token, s.conversations.a, '甲不受影响')).status, 200, '甲的机器人不受影响');
});

test('S17-5 宿主不回答 Hub 的提问（谁有任务在排队或运行）：Hub 不知道甲的机器人是不是正在运行任务，不取消，回答写明缺的是什么、下一步做什么；宿主回答以后照常处理', SLOW, async (t) => {
  const s = await runningScene(t);
  const wanted = {
    '类别词（暂时不可用）': /暂时不可用/,
    '说明宿主没有回答': /宿主没有回答/,
    '写明 Hub 问的是谁有任务在排队或运行': /谁有任务在排队或运行/,
    '点名甲': new RegExp(A),
    '说明 Hub 不知道他的机器人是不是正在运行任务': /不知道.*是不是正在运行任务/,
    '下一步：检查机器人宿主': /检查机器人宿主/,
  };
  s.host.answerWith('working', { status: 500, body: { code: 'host_failed', message: 'synthetic-host-failure' } });
  const failed = await s.story.circleHub(['bot', 'member-disable', A]);
  assert.equal(failed.code, 1, '宿主回答了错误：' + failed.text);
  assert.deepEqual(lacks(failed.text, wanted), [], '回答没有说明这些事实：\n' + failed.text);
  assert.doesNotMatch(failed.text, /synthetic-host-failure/, '不转述宿主自己的话');
  s.host.answerWith('working', { body: { ok: true } });
  const blank = await s.story.circleHub(['bot', 'member-disable', A]);
  assert.equal(blank.code, 1, '宿主的回答里没有成员清单：' + blank.text);
  assert.deepEqual(lacks(blank.text, { ...wanted, '写明回答里没有用户清单': /没有用户清单/ }), [], '回答没有说明这些事实：\n' + blank.text);
  assert.equal((await send(s.story, s.a.token, s.conversations.a, '没有取消')).status, 200, '两次都没有取消：甲照常说话');
  s.host.answerWith('working', null);
  const running = await s.story.circleHub(['bot', 'member-disable', A]);
  assert.equal(running.code, 1, running.text);
  assert.match(running.text, /正在运行任务/, '宿主回答以后，Hub 知道他的活在做：' + running.text);
  s.host.finishJob(s.a.user.id);
  await disableMember(s.story, s.a);
});

test('S17-5 机器人宿主不在这台机器上（没有进程在听）：没有活在做，取消照旧做得了，不要求先把宿主开起来', SLOW, async (t) => {
  const s = await runningScene(t);
  await s.host.stop();
  await disableMember(s.story, s.a);
  const opened = await discover(s.story, s.a.token);
  assert.equal(opened.status, 503, opened.text);
  assert.deepEqual(lacks(opened.said, NOT_ENABLED), [], '取消了：甲看到的回答没有说明这些事实：\n' + opened.said);
});

/** Three members with the bot (the administrator has not narrowed it): the first two have a long job on the host, the third none. */
async function wholeHubScene(t: { after(fn: () => Promise<void>): void }) {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  const c = await story.member(C);
  await saveModel(story);
  host.workInBackground();
  const conversations = { a: await conversationOn(story, a.token), b: await conversationOn(story, b.token), c: await conversationOn(story, c.token) };
  assert.equal((await send(story, a.token, conversations.a, '把这张脑图编完')).status, 200);
  assert.equal((await send(story, b.token, conversations.b, '把那张脑图也编完')).status, 200);
  assert.deepEqual([...host.jobs().running].sort(), [a.user.id, b.user.id].sort(), 'setup: 甲和乙的活在做，丙没有活');
  return { story, host, a, b, c, conversations };
}

test('S17-5 「只有启用的成员才有机器人」和「停用机器人模型」也会取消机器人：有成员的机器人正在做活的时候都被拒绝，回答点名在做活的成员，没有活的丙不在其中；他们的活做完以后才做得了', SLOW, async (t) => {
  const s = await wholeHubScene(t);
  for (const argv of [['bot', 'scope', 'selected'], ['bot', 'disable']]) {
    const refused = await s.story.circleHub(argv);
    assert.equal(refused.code, 1, argv.join(' ') + ' 被拒绝：' + refused.text);
    assert.deepEqual(lacks(refused.text, { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A), '点名乙': new RegExp(B) }), [], argv.join(' ') + ' 的回答没有说明这些事实：\n' + refused.text);
    assert.doesNotMatch(refused.text, new RegExp(C), '丙没有活在做，回答不提丙');
  }
  for (const member of [s.a, s.b, s.c]) assert.equal((await discover(s.story, member.token)).status, 200, member.user.name + ' 的机器人没有变：两条命令都没有做');
  // The two forms of the Bot 管理 page run the same commands: refused the same way.
  const web = await s.story.console();
  const page = (await botManagementPage(web)).page.body;
  const choice = scopeChoice(page);
  assert.ok(choice !== null, '页上要有选择谁有机器人的表单');
  const model = formsOf(page).find((form) => form.action.endsWith('/bot-disable'));
  assert.ok(model !== undefined, '页上要有停用机器人模型的按钮');
  for (const [what, pressed] of [['选「只有启用的成员」', await submit(web, choice.form, { [choice.field]: choice.selected })], ['停用机器人模型', await submit(web, model, {})]] as const) {
    assert.ok(pressed.status >= 400, what + '被拒绝：' + pressed.status);
    assert.deepEqual(lacks(pageText(pressed.body), { ...REFUSED_WHILE_RUNNING, '点名甲': new RegExp(A), '点名乙': new RegExp(B) }), [], what + '：页面的回答没有说明这些事实：\n' + pageText(pressed.body));
  }
  for (const member of [s.a, s.b, s.c]) assert.equal((await discover(s.story, member.token)).status, 200, member.user.name + ' 的机器人没有变：两个表单都没有做');
  s.host.finishJob(s.a.user.id);
  s.host.finishJob(s.b.user.id);
  const narrowed = await s.story.circleHub(['bot', 'scope', 'selected']);
  assert.equal(narrowed.code, 0, '活都做完了：' + narrowed.text);
  for (const member of [s.a, s.b, s.c]) assert.equal((await discover(s.story, member.token)).status, 503, member.user.name + ' 没有启用');
});

// On 2026-11-30 the owner took changing the model connection out of "not a cancellation" (the 「机器人」 section of issue 381). The case below used to say a model-connection change (a new key) could be saved while the bot was working. It now says that change is refused.
test('S17-5 换模型连接也不允许：甲和乙的机器人在做活的时候，管理员保存新的模型连接（换密钥）被拒绝，回答点他们两位的名、说明这次操作会换掉什么、什么时候再试，新密钥不在回答里；他们的机器人和活照常；活做完以后保存得了', SLOW, async (t) => {
  const s = await runningScene(t);
  const key = newModelKey();
  const configured = (): number => s.host.frames.filter((frame) => frame.op.action === 'configure').length;
  const toldBefore = configured();
  const refused = await s.story.circleHub(['bot', 'set'], { secrets: { 'bot-model': JSON.stringify({ ...BOT_MODEL, key }) } });
  assert.equal(refused.code, 1, '换模型连接被拒绝，退出码 1：' + refused.text);
  const wanted = {
    '类别词（已被占用）': /已被占用/,
    '点名甲': new RegExp(A),
    '说明机器人正在运行任务': /正在运行任务/,
    '点名乙': new RegExp(B),
    'Hub 最近一次记下甲的机器人在运行的时间': new RegExp(await lastRecordedRunning(s.story, s.a)),
    '说明这次操作会换掉他们的机器人正在用的模型连接': /会换掉它们正在用的模型连接/,
    '说明管理员可以等任务结束': /等任务结束/,
    '说明用户自己可以停止他的任务': /用户自己可以停止他的任务/,
  };
  // The model connection is under every bot: both members' jobs run, so both are named in one answer.
  assert.deepEqual(lacks(refused.text, wanted), [], '回答没有说明这些事实：\n' + refused.text);
  assert.ok(!refused.text.includes(key), '新密钥不在回答里');
  assert.equal(refused.stdout.length, 0, '没有保存，命令没有报告已保存：' + refused.stdout.join('\n'));
  assert.equal(configured(), toldBefore, '宿主没有收到新的配置');
  assert.equal((await send(s.story, s.a.token, s.conversations.a, '换密钥被拒绝以后我接着说')).status, 200, '甲的机器人照常');
  assert.deepEqual([...s.host.jobs().running].sort(), [s.a.user.id, s.b.user.id].sort(), '两个人的活都还在做');
  s.host.finishJob(s.a.user.id);
  s.host.finishJob(s.b.user.id);
  await saveModel(s.story, key);
  assert.equal((await send(s.story, s.a.token, s.conversations.a, '换了密钥以后我接着说')).status, 200, '活做完以后保存得了，甲的机器人照常');
});

test('S17-5 停用账号也不允许：管理员停用甲的账号，而甲的机器人正在做活：命令被拒绝，回答说明是谁的机器人、这次操作会停用他的账号、什么时候再试；甲的登录照常能用；活做完以后停用得了，他的令牌立即失效', SLOW, async (t) => {
  const s = await runningScene(t);
  const refused = await s.story.circleHub(['user', 'disable', A]);
  assert.equal(refused.code, 1, '停用被拒绝，退出码 1：' + refused.text);
  const wanted = {
    '类别词（已被占用）': /已被占用/,
    '点名甲': new RegExp(A),
    '说明机器人正在运行任务': /正在运行任务/,
    'Hub 最近一次记下它在运行的时间': new RegExp(await lastRecordedRunning(s.story, s.a)),
    '说明这次操作会停用他的账号': /会停用他的账号/,
    '说明管理员可以等任务结束': /等任务结束/,
    '说明用户自己可以停止他的任务': /用户自己可以停止他的任务/,
  };
  assert.deepEqual(lacks(refused.text, wanted), [], '回答没有说明这些事实：\n' + refused.text);
  assert.doesNotMatch(refused.text, new RegExp(B), '回答只说甲，不提乙');
  assert.equal(await mcpAccepts(s.story, s.a.token), true, '甲的登录照常能用：账号没有被停用');
  assert.equal((await send(s.story, s.a.token, s.conversations.a, '停用被拒绝以后我接着说')).status, 200, '甲的机器人照常');
  s.host.finishJob(s.a.user.id);
  await disableAccount(s.story, s.a);
  assert.equal(await mcpAccepts(s.story, s.a.token), false, '活做完以后停用得了：他的令牌立即失效');
  assert.equal(await mcpAccepts(s.story, s.b.token), true, '乙的账号不受影响');
});

// ------------------------------------------------------------------------------------------------------------------ S17-4

// S17-4 The bot is halfway through a compile and has a question for him.
// Target: the question stays in the session. He answers from any computer, and the bot continues.
// Today (partial): today the bot can ask him a question in the conversation.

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
  assert.equal(handed?.op.text, '要改', '回答的内容原样转给机器人');
});

// ------------------------------------------------------------------------------------------------------------------ S17-5

// S17-5 He wants the bot to stop.
// Target: saying stop from any computer stops it, and, as in step 12, says where it stopped.
// Today (partial): today he can stop an answer the bot is in the middle of.

test('S17-5 他在另一台电脑上说停：Hub 把停止转给他这个会话的机器人（今天已有）', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const first = await issuedComputer(story, member, 'synthetic-first-computer');
  const second = await issuedComputer(story, member, 'synthetic-second-computer');
  const conversation = await conversationOn(story, first.token);
  const stopped = await stop(story, second.token, conversation);
  assert.equal(stopped.status, 200, stopped.text);
  const asked = host.calls('stop');
  assert.equal(asked.length, 1, '停止的请求转给了机器人宿主');
  assert.equal(asked[0]?.owner, member.user.id, '停的是他自己的机器人');
  assert.equal(asked[0]?.op.conversation, conversation, '停的是他这个会话');
});

// The other half of S17-5: after he says stop, the bot says where it stopped, as in step 12 (which step it reached, which finished steps will not be undone, which were not done). On the Hub side, saying stop from any computer
// delivers the stop to his own bot, and nobody else can stop it. The stop point the host states reads the same on both of his computers. How the bot stops, and at which step, is the host's. The host here is a stand-in.

test('S17-5 他在任何一台电脑上说停就停，和第 12 步一样说明停在哪里：他在另一台电脑上说停，机器人的活停下来，两台电脑上读到的说明都写明停在哪一步、哪些已经做完不会撤销、哪些没做', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const first = await issuedComputer(story, a, 'synthetic-first-computer');
  const second = await issuedComputer(story, a, 'synthetic-second-computer');
  const conversation = await conversationOn(story, first.token);
  host.workInBackground();
  assert.equal((await send(story, first.token, conversation, '把这张脑图编完')).status, 200);
  assert.deepEqual(host.jobs().running, [a.user.id], '机器人在做他交代的活');
  host.stopReport(a.user.id, { activeStep: '上机验证', completedSteps: ['读脑图', '写用例'], notDone: ['交付报告'] });
  const stopped = await stop(story, second.token, conversation);
  assert.equal(stopped.status, 200, stopped.text);
  const facts = ['上机验证', '读脑图', '写用例', '交付报告'];
  assert.deepEqual(facts.filter((fact) => !stopped.text.includes(fact)), [], '说停的这台电脑读到的说明里，要写明停在哪一步、哪些已经做完、哪些没做：' + stopped.text);
  const lines = textsOf(await history(story, first.token, conversation, 0)).join('\n');
  assert.deepEqual(facts.filter((fact) => !lines.includes(fact)), [], '另一台电脑上读到的会话里也写着：' + lines);
  assert.deepEqual(host.jobs().running, [], '机器人的活停下来了');
  assert.equal(host.calls('stop').length, 1);
  assert.equal(host.calls('stop')[0]?.owner, a.user.id, '停的是他自己的机器人');
});

test('S17-5 别人停不了他的机器人：乙和管理员说停，落空，甲的活照常在做（授权）', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  const b = await story.member(B);
  await enableBot(story, { members: [a, b] });
  const conversation = await conversationOn(story, a.token);
  host.workInBackground();
  assert.equal((await send(story, a.token, conversation, '把这张脑图编完')).status, 200);
  for (const [who, token] of [['乙', b.token], ['管理员', story.admin.token]] as const) {
    const refused = await stop(story, token, conversation);
    assert.equal(refused.status, 404, who + '停不了甲的机器人：' + refused.text);
  }
  assert.deepEqual(host.jobs().running, [a.user.id], '甲的活照常在做');
  assert.equal(host.calls('stop').filter((frame) => frame.owner === a.user.id).length, 0, '没有一个停止送到甲的机器人');
  assert.equal(host.cancelled, 0);
});


// ------------------------------------------------------------------------------------------------------------------ S17-6

// S17-6 Whose rights the bot uses.
// Target: the same rights as this Hub member. The bot can read PLM only if he can. The bot can use an environment or a workflow only if he can. No more and no less.
// Today (does not hold): today the bot can only chat and read attachments he sent. It cannot use his environments or workflows.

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

// The other half of S17-6: the bot's own call path. When the bot calls the Hub for him it uses the credential the Hub handed the host. Three things hold together: what was not assigned to him, the bot cannot use; once it is assigned,
// the bot can use it at once, without a new credential; the bot cannot do more than he can. The cases below split those. The credential is what the Hub hands the bot host on each call (botCredential in support/bot-work.ts).

test('S17-6 机器人代他调用 Hub 时，权限和他本人一致：他没被分配的工作流和业务系统，机器人也用不了，和他电脑上的 Circle 得到一样的回答', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const credential = await botCredential(story, host, a);
  const bot = { ...a, token: credential };
  assert.ok(!(await packsOf(story, a.token)).includes('source-read') && !(await packsOf(story, credential)).includes('source-read'), '没分配给他的工作流，两边都看不到');
  const own = await readPlm(story, a);
  const theirs = await readPlm(story, bot);
  assert.equal(own.isError, true, '没分配给他的工作流，他自己用不了：\n' + own.said);
  assert.equal(theirs.isError, true, '没分配给他的工作流，机器人也用不了：\n' + theirs.said);
  assert.deepEqual([theirs.codes, theirs.said], [own.codes, own.said], '机器人得到的回答和他电脑上的 Circle 得到的一样');
  await story.hub.assignPack(a.principal, 'source-read');
  const ownHalf = await readPlm(story, a);
  const theirsHalf = await readPlm(story, bot);
  assert.equal(ownHalf.isError, true, '业务系统还没分配给他，他自己读不了：\n' + ownHalf.said);
  assert.equal(theirsHalf.isError, true, '业务系统还没分配给他，机器人也读不了：\n' + theirsHalf.said);
  assert.deepEqual([theirsHalf.codes, theirsHalf.said], [ownHalf.codes, ownHalf.said], '机器人得到的回答和他电脑上的 Circle 得到的一样');
});

test('S17-6 机器人代他调用 Hub 时，权限和他本人一致：分配以后机器人马上能用，用的还是先前那份凭据，不用重新登录', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const credential = await botCredential(story, host, a);
  const bot = { ...a, token: credential };
  assert.equal((await readPlm(story, bot)).isError, true, '分配之前机器人读不了');
  await story.hub.assignPack(a.principal, 'source-read');
  await giveResourceToAll(story, NAME.plm);
  const theirs = await readPlm(story, bot);
  assert.equal(theirs.isError, false, '分配以后，同一份凭据马上读得到：\n' + theirs.said);
  const own = await readPlm(story, a);
  assert.deepEqual([theirs.isError, theirs.codes, theirs.said], [own.isError, own.codes, own.said], '和他电脑上的 Circle 得到的一样');
  assert.ok((await packsOf(story, credential)).includes('source-read'), '分配的工作流机器人也看得到了');
});

test('S17-6 机器人代他调用 Hub 时，权限和他本人一致，不多也不少：乙被分配的，乙的机器人用得了，甲的机器人用不了；甲的机器人也看不到别人的调用记录', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  const a = await story.member(A, ['source-read']);
  const b = await story.member(B, ['source-read']);
  await enableBot(story, { members: [a, b] });
  await giveResourceToOnly(story, NAME.plm, [b]);
  const botOfA = { ...a, token: await botCredential(story, host, a) };
  const botOfB = { ...b, token: await botCredential(story, host, b) };
  const readByB = await readPlm(story, botOfB);
  assert.equal(readByB.isError, false, '乙能读 PLM，乙的机器人才能读（不少）：\n' + readByB.said);
  const readByA = await readPlm(story, botOfA);
  assert.equal(readByA.isError, true, '甲读不了 PLM，甲的机器人也读不了（不多）：\n' + readByA.said);
  const ownOfA = await readPlm(story, a);
  assert.deepEqual([readByA.codes, readByA.said], [ownOfA.codes, ownOfA.said], '甲的机器人得到的回答和甲电脑上的 Circle 得到的一样');
  assert.deepEqual(await observedCalls(story, botOfA, { user: b.user.id }), [], '乙的调用记录，甲自己看不到，甲的机器人也看不到');
});

test('S17-6 机器人的权限不比他多：他被停用以后，机器人用的凭据马上不能用', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres, packs: ['source-read'] });
  const a = await story.member(A, ['source-read']);
  await enableBot(story, { members: [a] });
  const credential = await botCredential(story, host, a);
  assert.equal(await mcpAccepts(story, credential), true, '停用之前凭据能用');
  await disableAccount(story, a);
  assert.equal(await mcpAccepts(story, a.token), false, '停用以后他自己的令牌立即失效');
  assert.equal(await mcpAccepts(story, credential), false, '停用以后机器人用的凭据也立即不能用');
});

test('S17-6 机器人拿到的凭据只属于他一个人：改动过的凭据，Hub 不认', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const credential = await botCredential(story, host, a);
  assert.equal(await mcpAccepts(story, credential), true, '原样的凭据能用');
  const middle = Math.floor(credential.length / 2);
  const altered = credential.slice(0, middle) + (credential[middle] === 'A' ? 'B' : 'A') + credential.slice(middle + 1);
  assert.equal(await mcpAccepts(story, altered), false, '改了一个字符的凭据，Hub 不认');
  assert.equal(await mcpAccepts(story, credential.slice(0, -1)), false, '少了一个字符的凭据，Hub 不认');
});


// ------------------------------------------------------------------------------------------------------------------ S17-7

// S17-7 Where a delivered file is.
// Target: in his own space on 192.0.2.90, downloadable from any computer.
// Today (partial): a session can already send and receive files: kept for 30 days, at most 256 files or 512 MiB per person.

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

// The S17-7 limits, kept for 30 days and at most 256 files or 512 MiB per person, are already asserted (hub/server/bot-files.test.ts: 'bot-files exports quota/retention constants, prunes/rejects expired files, ...') and are not rewritten here.

test.todo('S17-7 他在另一台电脑上看得到某一次请求做出来的文件有哪些，再下载（缺入口：Hub 的合约里没有按会话或按请求列出文件的操作，只有按摘要下载的 GET /api/bot/v1/files/<摘要>；摘要要靠会话里的话告诉他，而宿主写进会话的话里怎么写文件，Hub 的合约没有定）');

// ------------------------------------------------------------------------------------------------------------------ S17-8

// S17-8 The model quota the bot uses is exhausted, or the key no longer works.
// Target: the session says so, and that an administrator has to deal with it on the Hub. After that, the work continues. (an external system)
// Today (partial): the session has one line. A dead key says the model refused the credential. An exhausted quota has no line of its own. The administrator is not named, and after the repair he has to send the message again himself.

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

test('S17-6 机器人用的凭据只有宿主拿得到：管理员的页面、命令输出、Hub 的日志和记录里都没有它，他自己的页面里也没有', SLOW, async (t) => {
  const { story, host } = await openWorkHub(t, { postgres });
  const a = await story.member(A);
  await enableBot(story, { members: [a] });
  const credential = await botCredential(story, host, a);
  // The control: the host is the one place the credential belongs, and the scan must find it there.
  const control = '【对照】Hub 转给机器人宿主的调用';
  const found = await whereItAppears(story, credential, { members: [a], named: { [control]: JSON.stringify(host.frames) } });
  assert.deepEqual(found, [control], '凭据只在转给机器人宿主的调用里，不能出现在别的地方');
});

// S17-8, quota exhausted: the error code the host uses for 「额度用完」 is what the Hub accepts as model_quota_exhausted (mapHostError in hub/server/personal-bot.ts). What to check:
//   - the member's answer says the model quota is exhausted and that an administrator has to deal with it (it does not leak the key or the host's own words);
//   - after that, his next sentence in the same session continues, without opening another session, and the Hub does not keep remembering 「额度用完」;
//   - when the administrator replaces the key on the Hub, the Hub tells the host at once, without waiting for him to send another sentence.

test('S17-8 机器人用的大模型额度用完：成员收到的回答说明是机器人的模型额度用完、要管理员处理，不泄露密钥和宿主的原话', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  const { key } = await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  host.answerWith('send', { status: 429, body: { code: 'model_quota_exhausted', message: 'raw upstream words with ' + key } });
  const told = await send(story, member.token, conversation, '继续编译');
  assert.ok(told.status >= 400, '回答是一个拒绝：' + told.status + ' ' + told.text);
  assert.deepEqual(
    lacks(told.said, { '说的是模型的额度': /额度|配额/, '要管理员处理': /管理员/ }),
    [],
    '回答没有说明这些事实。成员看到的回答：\n' + told.said,
  );
  assert.ok(!told.text.includes(key) && !told.text.includes('raw upstream words'), '不泄露密钥，也不转述宿主的原话');
});

test('S17-8 额度补上以后：他的下一句话在同一个会话里接着做，不用重新开会话，也不用在自己的电脑上做任何事', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  host.answerWith('send', { status: 429, body: { code: 'model_quota_exhausted', message: 'quota used up' } });
  assert.ok((await send(story, member.token, conversation, '继续编译')).status >= 400, '额度用完的时候被拒绝');
  host.answerWith('send', null);
  const again = await send(story, member.token, conversation, '继续编译');
  assert.equal(again.status, 200, '额度补上以后：' + again.text);
  const handed = host.calls('send').at(-1);
  assert.equal(handed?.owner, member.user.id);
  assert.equal(handed?.op.conversation, conversation, '还是同一个会话');
});

test('S17-8 管理员在 Hub 上换了密钥：Hub 马上把新的模型连接通知机器人宿主，不用等他再发一句话', SLOW, async (t) => {
  const { story, host } = await openBotHub(t, { postgres });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const conversation = await conversationOn(story, member.token);
  host.answerWith('send', { status: 502, body: { code: 'model_auth_failed', message: 'rejected' } });
  assert.equal((await send(story, member.token, conversation, '继续编译')).status, 502);
  host.answerWith('send', null);
  const told = host.frames.length;
  const fixed = newModelKey();
  await enableBot(story, { key: fixed, members: [member] });
  const notified = host.frames.slice(told).filter((frame) => frame.owner === '_hub' && frame.op.action === 'configure');
  assert.equal(notified.at(-1)?.config?.key, fixed, '换了密钥，宿主马上收到新的模型连接，他还没有再说话');
  assert.equal((await send(story, member.token, conversation, '继续编译')).status, 200, '他的下一句话接着做');
});


// ------------------------------------------------------------------------------------------------------------------ S17-9

// S17-9 Several people have their own bots compile at the same time.
// Target: each compiles its own, and none can see another's. When 192.0.2.90 cannot keep up, the work queues and he is told his place in the queue.
// Today (does not hold): today the bot cannot compile, and there is no queue. Conversations already cannot see each other.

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

test('S17-9 一个人的机器人正忙：别的成员的话照样当场转给他们自己的机器人，不排在这个人后面（今天已有）', SLOW, async (t) => {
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

// The queue in S17-9: when 192.0.2.90 cannot keep up, compiles queue and he is told his place. On the Hub side the administrator sets how many bots may work at once (`circle-hub bot limit`, or the form on the 「Bot 管理」 page).
// The Hub hands that limit to the host on each call. The host queues, tells each person their place, and the Hub delivers that to him. What to check: the limit reaches the host; a place moves forward as the work ahead finishes;
// a place is told only to that person, without saying who is ahead; if he says stop while queued, he no longer holds a place. Queuing itself is the host's. The host here is the stand-in in support/bot-work.ts, and it queues by the limit the Hub handed it.

/** Three members, the limit at one, the host working in the background: the first one's job runs, the other two wait. */
async function queueScene(t: { after(fn: () => Promise<void>): void }) {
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
  return { story, host, a, b, c, conversations, told };
}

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

test('S17-9 192.0.2.90 忙不过来时，机器人编译排队，并告诉他排在第几：后来的人各得到自己的名次，随着前面的做完，名次往前走', SLOW, async (t) => {
  const { story, host, a, b, c, conversations, told } = await queueScene(t);
  for (const answer of Object.values(told)) assert.equal(answer.status, 200, answer.text);
  assert.equal(stateIn(told.a.body, conversations.a)?.position, null, '甲的活在做，不用排');
  assert.equal(stateIn(told.b.body, conversations.b)?.position, 1, '乙排在第 1：' + told.b.text);
  assert.equal(stateIn(told.c.body, conversations.c)?.position, 2, '丙排在第 2：' + told.c.text);
  const second = await issuedComputer(story, b, 'synthetic-second-computer');
  const onSecond = await queueStatus(story, second.token, conversations.b);
  assert.equal(stateIn(onSecond.body, conversations.b)?.position, 1, '乙在另一台电脑上读到的也是第 1：' + onSecond.text);
  host.finishJob(a.user.id);
  const nowB = await queueStatus(story, b.token, conversations.b);
  const nowC = await queueStatus(story, c.token, conversations.c);
  assert.equal(stateIn(nowB.body, conversations.b)?.position, null, '甲做完以后，乙开始做，不用再排：' + nowB.text);
  assert.equal(stateIn(nowB.body, conversations.b)?.status, 'running', '乙的活在做：' + nowB.text);
  assert.equal(stateIn(nowC.body, conversations.c)?.position, 1, '丙往前走了一位：' + nowC.text);
});

test('S17-9 名次只告诉本人，不说是谁在前面：乙读到的回答里没有甲和丙的名字、编号和他们交代的话，乙也读不到别人的会话状态（授权）', SLOW, async (t) => {
  const { story, host, a, b, c, conversations, told } = await queueScene(t);
  const second = await issuedComputer(story, b, 'synthetic-second-computer');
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
  await host.stop();
  const away = await listConversations(story, b.token);
  assert.ok(!away.text.includes(conversations.a) && !away.text.includes(conversations.c), '宿主不在时，Hub 答的会话状态里也只有乙自己的：' + away.text);
  const awayStatus = await queueStatus(story, b.token, conversations.a);
  assert.ok(!awayStatus.text.includes(a.user.id) && stateIn(awayStatus.body, conversations.a) === null, '宿主不在时，乙也读不到甲的会话的状态：' + awayStatus.text);
});

test('S17-9 排队时他说停：说停以后不再占名次，后面的人往前走一位，他自己的话还在会话里', SLOW, async (t) => {
  const { story, host, b, c, conversations } = await queueScene(t);
  const second = await issuedComputer(story, b, 'synthetic-second-computer');
  const stopped = await stop(story, second.token, conversations.b);
  assert.equal(stopped.status, 200, stopped.text);
  const nowB = await queueStatus(story, b.token, conversations.b);
  assert.equal(stateIn(nowB.body, conversations.b)?.position, null, '乙不再占名次：' + nowB.text);
  const nowC = await queueStatus(story, c.token, conversations.c);
  assert.equal(stateIn(nowC.body, conversations.c)?.position, 1, '丙往前走了一位：' + nowC.text);
  assert.deepEqual(host.jobs().waiting, [c.user.id], '排着队的只剩丙');
  assert.ok(textsOf(await history(story, b.token, conversations.b, 0)).includes('乙的长任务'), '乙说过的话还在会话里');
});

test('S17-9 好几个人同时让各自的机器人开始运行：各是各的，每个人只读得到自己的运行和这次运行的记录，互相看不到', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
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
});


// ------------------------------------------------------------------------------------------------------------------ S17-10

// S17-10 He has the bot compile while he uses Circle on his own computer for something else.
// Target: neither affects the other.
// Today (partial): the bot's answer is produced on the Hub and does not affect Circle's other sessions on his computer. The bot still cannot compile today.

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

// The other half of S17-10: the bot is compiling. On the Hub side a run the bot starts with his credential, and a run Circle on his computer starts, are two runs under the same person, each its own.
// What to check: what the two runs read does not cross; one failing, or him stopping the bot, leaves the other alone.

test('S17-10 他一边让机器人编，一边在自己电脑上用 Circle 做别的，互不影响：机器人和他的 Circle 同时各开始一个运行，两份运行是各自的，读到的内容不串', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  const a = await story.member(A, ['source-read']);
  await enableBot(story, { members: [a] });
  const circle = await story.mcp(a);
  const bot = await asHost(story, await botCredential(story, host, a));
  const [own, theirs] = await Promise.all([startReadOfDefect(circle), startReadOfMindMap(bot)]);
  assert.equal(own.isError, false, own.text);
  assert.equal(theirs.isError, false, theirs.text);
  assert.notEqual(own.out.run?.run, theirs.out.run?.run, '两份运行是各自的');
  assert.deepEqual(own.out.run?.sources.map((source) => source.external), ['plm:bug:' + BUG.readable], '他的 Circle 的运行读到的是缺陷');
  assert.deepEqual(theirs.out.run?.sources.map((source) => source.external?.split('@')[0]), ['agile:mindmap:' + MIND_MAP], '机器人的运行读到的是脑图');
});

test('S17-10 他一边让机器人编，一边在自己电脑上用 Circle 做别的，互不影响：机器人那边失败，他的 Circle 不受影响；他停掉机器人，他的 Circle 的运行照常', SLOW, async (t) => {
  const { story, systems, host } = await openWorkStory(t, { postgres });
  await connectPlm(story, systems);
  systems.refused.add(BUG.refused);
  const a = await story.member(A, ['source-read']);
  await enableBot(story, { members: [a] });
  const computer = await issuedComputer(story, a, 'synthetic-laptop');
  const conversation = await conversationOn(story, computer.token);
  const circle = await story.mcp(a);
  const bot = await asHost(story, await botCredential(story, host, a));
  const started = await startReadOfDefect(circle);
  assert.equal(started.isError, false, started.text);
  const reference = started.out.run?.sources[0]?.reference;
  assert.ok(reference !== undefined);
  const failed = await startReadOfDefect(bot, BUG.refused);
  assert.equal(failed.isError, true, '机器人这一边读不到，失败了');
  assert.equal((await readReference(circle, reference)).isError, false, '机器人那边失败，他的 Circle 的运行照常');
  assert.equal((await stop(story, computer.token, conversation)).status, 200, '他停掉机器人');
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

/** He holds one environment with his own Circle and another with his bot. */
async function holdingTwo(tag: string) {
  const b = await openBotBeds(await labOfBot(), tag);
  const mine = await b.scene.book(b.member, b.beds.circle);
  assert.equal(mine.isError, false, 'setup: 他的 Circle 占 ' + b.beds.circle + '：\n' + mine.said);
  const theirs = await b.scene.book(b.bot, b.beds.bot);
  assert.equal(theirs.isError, false, 'setup: 机器人用他的凭据占 ' + b.beds.bot + '：\n' + theirs.said);
  return { b, mine, theirs, minesLines: await linesOf(b, b.beds.circle), theirsLines: await linesOf(b, b.beds.bot) };
}

test('S17-10 他和机器人各占一个测试环境，两边的占用互不串：他的 Circle 占一套，机器人占另一套，两边都占得到，租约表里是两条各自的占用（运行不同，设备不同，持有人都是他）', LAB, async () => {
  const { b, mine, theirs } = await holdingTwo('s17-10-both');
  assert.notEqual(mine.booking, theirs.booking, '两次占用是各自的运行');
  const held = (await holdingsOf(b)).filter((row) => row.holder !== null);
  assert.deepEqual(
    held.map((row) => [row.bed, row.holder, row.run]).sort(),
    [[b.beds.circle, b.member.user.name, mine.booking], [b.beds.bot, b.member.user.name, theirs.booking]].sort(),
    '租约表里持有的：\n' + (await b.scene.holds()).map((row) => row.raw).join('\n'),
  );
});

test('S17-10 他和机器人各占一个测试环境，一边释放，另一边的占用不受影响：他的 Circle 释放自己占的那一套，机器人占的那一套原样不动', LAB, async () => {
  const { b, mine, theirs, theirsLines } = await holdingTwo('s17-10-circle-releases');
  const released = await b.scene.release(b.member, mine.booking!);
  assert.equal(released.isError, false, released.said);
  assert.deepEqual((await holdingsOf(b)).filter((row) => row.holder !== null).map((row) => row.bed), [b.beds.bot], '他的 Circle 的那一套空出来了，机器人占的还在');
  assert.deepEqual(await linesOf(b, b.beds.bot), theirsLines, '机器人占的那一套，租约一行都没有变（运行 ' + theirs.booking + '）');
});

test('S17-10 他和机器人各占一个测试环境，一边释放，另一边的占用不受影响：机器人释放自己占的那一套，他的 Circle 占的那一套原样不动', LAB, async () => {
  const { b, mine, theirs, minesLines } = await holdingTwo('s17-10-bot-releases');
  const released = await b.scene.release(b.bot, theirs.booking!);
  assert.equal(released.isError, false, released.said);
  assert.deepEqual((await holdingsOf(b)).filter((row) => row.holder !== null).map((row) => row.bed), [b.beds.circle], '机器人的那一套空出来了，他的 Circle 占的还在');
  assert.deepEqual(await linesOf(b, b.beds.circle), minesLines, '他的 Circle 占的那一套，租约一行都没有变（运行 ' + mine.booking + '）');
});

test('S17-10 他和机器人各占一个测试环境，一边被停掉，另一边的占用不受影响：他在自己的电脑上停掉机器人，他的 Circle 占的那一套原样不动', LAB, async () => {
  const { b, mine, minesLines } = await holdingTwo('s17-10-bot-stopped');
  const stopped = await stop(b.story, b.computer.token, b.conversation);
  assert.equal(stopped.status, 200, stopped.text);
  assert.deepEqual(await linesOf(b, b.beds.circle), minesLines, '他的 Circle 占的那一套，租约一行都没有变（运行 ' + mine.booking + '）');
  const again = await b.scene.useBooking(b.member, mine.booking!, 'client0');
  assert.equal(again.isError, false, '他的 Circle 还用得了自己占的环境：\n' + again.said);
});

test('S17-6 机器人用他的权限，不多也不少：没分配给他的测试环境，机器人占不了，回答和他自己的 Circle 得到的一样；分配给他的，机器人占得到', LAB, async () => {
  const b = await openBotBeds(await labOfBot(), 's17-6-beds');
  const own = await b.scene.book(b.member, b.beds.spare);
  const bots = await b.scene.book(b.bot, b.beds.spare);
  assert.deepEqual(lacking(asksTheAdministrator(own)), [], 'setup: 他自己的 Circle 占没分配给他的环境，回答说明要找管理员分配：\n' + own.said);
  assert.deepEqual(lacking(asksTheAdministrator(bots)), [], '机器人占没分配给他的环境，回答没有说明这些事实：\n' + bots.said);
  assert.deepEqual([bots.codes, bots.text], [own.codes, own.text], '机器人得到的回答和他自己的 Circle 得到的一样');
  assert.deepEqual(await b.scene.holds(), [], '没有占下任何东西');
  const allowed = await b.scene.book(b.bot, b.beds.bot);
  assert.equal(allowed.isError, false, '分配给他的环境，机器人占得到：\n' + allowed.said);
});

test('S17-10 机器人占的环境是他的：没分配给别的成员的环境，别的成员拿机器人占用的运行编号去释放，释放不了，占用原样不动（授权）', LAB, async () => {
  const { b, theirs, theirsLines } = await holdingTwo('s17-10-other-releases');
  const other = await b.scene.person('x');
  const refused = await b.scene.release(other, theirs.booking!);
  assert.equal(refused.isError, true, '没分配这套环境的成员释放了机器人占的环境：\n' + refused.said);
  assert.deepEqual(await linesOf(b, b.beds.bot), theirsLines, '机器人占的那一套，租约一行都没有变');
});

test('S17-10 他和机器人各占一个测试环境，两边的占用互不串：机器人去占他的 Circle 正占着的那一套，被拒绝，写明是他自己占着的，他的 Circle 的占用原样不动', LAB, async () => {
  const { b, mine, minesLines } = await holdingTwo('s17-10-bot-takes-his');
  const refused = await b.scene.book(b.bot, b.beds.circle);
  assert.equal(refused.isError, true, '机器人占到了他的 Circle 正占着的环境：\n' + refused.said);
  assert.deepEqual(lacking(namesOwnCompile(refused, mine)), [], '回答没有说明这些事实。机器人看到的回答：\n' + refused.said);
  assert.deepEqual(await linesOf(b, b.beds.circle), minesLines, '他的 Circle 占的那一套，租约一行都没有变');
});

