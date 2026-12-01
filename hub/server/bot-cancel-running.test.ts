// The command and the console cannot take a member's bot away while it runs a task (the owner's decision of 2026-11-29): `circle-hub bot member-disable`,
// `bot scope selected` and `bot disable` ask the bot host who has a request queued or running before they write anything, and the console's forms run these
// commands (decision 122). The owner's ruling of 2026-11-30 adds `bot set`, `user disable`, `user delete` (the reset is tested with its own platform in
// reset/host.test.ts), and says that a socket nobody answers on is a host that is stopped. Here the command runs through the same bridge the console uses,
// against a temporary PostgreSQL, with a host on a real socket that answers the Hub's question as the test says. The words of the refusals are pinned in
// bot-running.test.ts; here what matters is what the command does: its exit code, what it wrote, what it told the host, and that a refusal comes before
// anything else. Synthetic names only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { memoryOperatorTokens } from './assemble/operator-token.ts';
import { createCommandBridge } from './command-bridge.ts';
import { adminCommands } from './cli-admin.ts';
import { BOT_CALL_TIMEOUT_MS, callBot, disableBot, readBotConfigState, setBotProfile } from './personal-bot.ts';
import { createTestServer } from './testing.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres({ socket: true, passwordless: true });
});
after(async () => {
  await postgres?.stop();
});

const PROFILE = { name: '合成助手', protocol: 'openai', model: 'demo-model', endpoint: 'https://model.example.invalid/v1', key: 'synthetic-model-key-of-the-cancel-test' };

interface HostFrame {
  owner?: string;
  op?: { action?: string };
  configVersion?: number;
}

type Closing = { after(fn: () => Promise<void>): void };

/** A Hub with a model connection and two members, the command run the way the console runs it, and a host on its private socket that answers the question who works. */
async function world(t: Closing) {
  const hub = await createTestServer({ postgres });
  t.after(() => hub.close());
  const dataDir = hub.deps.config.dataDir;
  const env = {
    CIRCLE_HUB_DATA_DIR: dataDir,
    CIRCLE_HUB_LOG_DIR: join(dataDir, 'logs'),
    CIRCLE_HUB_HOST: '127.0.0.1',
    CIRCLE_HUB_PORT: String(hub.port),
    CIRCLE_HUB_DATABASE_SOCKET_DIR: postgres.socketDir,
    CIRCLE_HUB_DATABASE_PORT: String(hub.records.database.port),
    CIRCLE_HUB_DATABASE_NAME: hub.records.database.database,
    CIRCLE_HUB_DATABASE_USER: hub.records.database.user,
  };
  const overrides = { keyProvider: () => hub.records.keyProvider, operatorTokens: () => memoryOperatorTokens(null, '测试空令牌存储') };
  const bridge = createCommandBridge({ cwd: dataDir, env, overrides });
  // The same commands with a short limit for the host's answer, to see what the Hub does with a host that takes the call and says nothing.
  const impatient = createCommandBridge({ cwd: dataDir, env, overrides, adminCommands: (options) => adminCommands({ ...options, botHostTimeoutMs: 250 }) });
  await setBotProfile(hub.records.vault, PROFILE);
  const alice = await hub.createUser('合成成员甲');
  const bob = await hub.createUser('合成成员乙');
  const folder = join(dataDir, 'bot-runtime');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  const socket = join(folder, 'host.sock');
  const frames: HostFrame[] = [];
  const behaviour = {
    /** What the host answers to the question who has a request queued or running (a promise that never settles is a host that says nothing). */
    working: (): { status: number; body: unknown } | Promise<{ status: number; body: unknown }> => ({ status: 200, body: { members: [] } }),
  };
  const server: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const frame = JSON.parse(Buffer.concat(chunks).toString('utf8')) as HostFrame;
    frames.push(frame);
    const answer = frame.op?.action === 'working' ? await behaviour.working() : { status: 200, body: { ok: true } };
    response.statusCode = answer.status;
    response.end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  let listening = true;
  const stopHost = async (): Promise<void> => {
    if (!listening) return;
    listening = false;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  t.after(stopHost);
  const run = async (argv: string[], token: string = hub.admin.token) => {
    const done = await bridge.run(argv, { token });
    return { ...done, text: [...done.stdout, ...done.stderr].join('\n') };
  };
  const questions = (): number => frames.filter((frame) => frame.owner === '_hub' && frame.op?.action === 'working').length;
  /** The Hub has recorded this member's conversation as running, as it does with what the host reports in the answer to his message. */
  const recordRunning = (member: { user: { id: string } }): Promise<unknown> => hub.records.bot!.recordHostState(member.user.id, { conversation_id: randomUUID(), status: 'running' });
  const runImpatiently = async (argv: string[], secrets?: Record<string, string>) => {
    const done = await impatient.run(argv, { token: hub.admin.token, ...(secrets === undefined ? {} : { secrets }) });
    return { ...done, text: [...done.stdout, ...done.stderr].join('\n') };
  };
  return { hub, bridge, alice, bob, folder, socket, frames, behaviour, stopHost, run, runImpatiently, questions, recordRunning, dataDir };
}

const enabled = (w: Awaited<ReturnType<typeof world>>, member: { user: { id: string } }): Promise<boolean> => w.hub.records.bot!.isMemberEnabled(member.user.id);

/** The instant a task began, as the host says it in the answer to the question. */
const STARTED = '2026-11-29T08:30:15.000Z';

/** An instant as the administrator reads it: the local time, to the minute (written here on its own, not with the code under test). */
const minuteOf = (iso: string): string => {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

/** What the Hub says when the host did not answer and it went on: that it did not, in which way, that it was taken as stopped, and what to do if it should run. */
const stoppedWords = (why: string): string => `机器人宿主没有回答 Hub 的提问（${why}），Hub 把它当作已经停止，照常做了这次操作。宿主应该在运行时，请检查并重启宿主进程。`;

/** A host that was killed leaves its socket file behind: the file is there and connecting to it is refused. */
async function leaveDeadSocket(socket: string): Promise<void> {
  const child = spawn(process.execPath, ['-e', "require('node:net').createServer().listen(process.argv[1], () => process.stdout.write('up\\n'))", socket], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', () => resolve());
  });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGKILL');
  await exited;
}


test('bot member-disable: the host says his bot works, so the command is refused before it writes anything, and says whose bot, since when and what to do', async (t) => {
  const w = await world(t);
  await w.recordRunning(w.alice);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id] } });
  const refused = await w.run(['bot', 'member-disable', w.alice.user.name]);
  assert.equal(refused.code, 1, refused.text);
  assert.equal(refused.stdout.length, 0, 'it did not report a cancellation');
  assert.equal(refused.stderr.length, 2, '错误 and 处理：' + refused.text);
  assert.match(refused.stderr[0]!, /^错误：已被占用：成员 合成成员甲 的机器人正在运行任务，Hub 最近一次记下它在运行是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}，这次操作会取消它。$/);
  assert.equal(refused.stderr[1], '处理：请等任务结束后再试；成员自己可以停止他的任务，停止后就可以取消。');
  assert.equal(await enabled(w, w.alice), true, 'nothing was written: his bot is not cancelled');
  assert.deepEqual(w.frames, [{ owner: '_hub', op: { action: 'working' } }], 'the host was asked who works, and was told nothing else');
});

test('bot member-disable: once the task has ended the same command cancels the bot; a member whose bot does not work was never held back', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id] } });
  assert.equal((await w.run(['bot', 'member-disable', w.alice.user.name])).code, 1, 'while it works');
  const bob = await w.run(['bot', 'member-disable', w.bob.user.name]);
  assert.equal(bob.code, 0, bob.text);
  assert.match(bob.stdout.join('\n'), /已停用成员 合成成员乙/);
  assert.equal(await enabled(w, w.bob), false, 'his bot does not work: cancelled as before');
  assert.equal(await enabled(w, w.alice), true);
  w.behaviour.working = () => ({ status: 200, body: { members: [] } });
  const done = await w.run(['bot', 'member-disable', w.alice.user.name]);
  assert.equal(done.code, 0, done.text);
  assert.match(done.stdout.join('\n'), /已停用成员 合成成员甲/);
  assert.equal(await enabled(w, w.alice), false, 'the task ended: cancelled');
});

test('bot member-disable: a member who may not use the command is refused as before, and the host is not asked', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id] } });
  const refused = await w.run(['bot', 'member-disable', w.alice.user.name], w.bob.token);
  assert.equal(refused.code, 1, refused.text);
  assert.match(refused.text, /管理员/);
  assert.equal(w.questions(), 0);
  assert.equal(await enabled(w, w.alice), true);
});

test('bot scope selected: refused while a member who would lose his bot works, with that member named; nothing changes; allowed when the host names nobody who would lose it', async (t) => {
  const w = await world(t);
  assert.equal((await w.run(['bot', 'member-enable', w.alice.user.name])).code, 0, 'alice is enabled one by one: the narrower scope keeps her');
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id, w.bob.user.id] } });
  const refused = await w.run(['bot', 'scope', 'selected']);
  assert.equal(refused.code, 1, refused.text);
  assert.match(refused.text, /已被占用：成员 合成成员乙 的机器人正在运行任务/);
  assert.doesNotMatch(refused.text, /合成成员甲/);
  assert.equal((await w.hub.records.bot!.getSettings()).enabled_scope, 'all', 'the scope was not changed');
  assert.equal(await enabled(w, w.bob), true);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id] } });
  const narrowed = await w.run(['bot', 'scope', 'selected']);
  assert.equal(narrowed.code, 0, narrowed.text);
  assert.equal((await w.hub.records.bot!.getSettings()).enabled_scope, 'selected');
  assert.equal(await enabled(w, w.alice), true, 'she still has it, and her task goes on');
  assert.equal(await enabled(w, w.bob), false);
  const before = w.questions();
  assert.equal((await w.run(['bot', 'scope', 'selected'])).code, 0, 'already that narrow: nothing to take away');
  assert.equal(w.questions(), before, 'so the host is not asked');
  assert.equal((await w.run(['bot', 'scope', 'all'])).code, 0, 'widening takes nothing from anyone');
  assert.equal(w.questions(), before);
});

test('bot disable: refused while any member who has the bot works, before it touches the model connection or the host; allowed when nobody works, and then the host is told after it was asked', async (t) => {
  const w = await world(t);
  const version = (await readBotConfigState(w.hub.records.vault)).configVersion;
  w.behaviour.working = () => ({ status: 200, body: { members: [w.bob.user.id] } });
  const refused = await w.run(['bot', 'disable']);
  assert.equal(refused.code, 1, refused.text);
  assert.match(refused.text, /已被占用：成员 合成成员乙 的机器人正在运行任务/);
  assert.deepEqual(w.frames, [{ owner: '_hub', op: { action: 'working' } }], 'the host was asked and told nothing: no disable frame');
  const kept = await readBotConfigState(w.hub.records.vault);
  assert.equal(kept.configVersion, version, 'the model connection and its version are as they were');
  assert.ok(kept.config !== null);
  w.behaviour.working = () => ({ status: 200, body: { members: [] } });
  const done = await w.run(['bot', 'disable']);
  assert.equal(done.code, 0, done.text);
  assert.match(done.stdout.join('\n'), /机器人模型已停用，已通知宿主/);
  assert.deepEqual(w.frames.map((frame) => frame.op?.action), ['working', 'working', 'disable'], 'asked, then told');
  assert.equal((await readBotConfigState(w.hub.records.vault)).config, null);
});

test('a host that is there and does not answer the question: no cancellation, the answer says what is missing and what to do, and nothing is written', async (t) => {
  const w = await world(t);
  for (const [what, answer] of [
    ['an error', { status: 500, body: { message: 'host exploded with ' + PROFILE.key } }],
    ['no list of members', { status: 200, body: { ok: true } }],
  ] as const) {
    w.behaviour.working = () => answer;
    for (const argv of [['bot', 'member-disable', w.alice.user.name], ['bot', 'scope', 'selected'], ['bot', 'disable']]) {
      const refused = await w.run(argv);
      assert.equal(refused.code, 1, what + ' ' + argv.join(' ') + '：' + refused.text);
      assert.match(refused.stderr.join('\n'), /^错误：暂时不可用：机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（/, what);
      assert.match(refused.text, /请管理员检查机器人宿主/);
      assert.ok(!refused.text.includes(PROFILE.key) && !refused.text.includes('host exploded'), 'what the host said is not repeated');
    }
  }
  assert.equal(await enabled(w, w.alice), true);
  assert.equal((await w.hub.records.bot!.getSettings()).enabled_scope, 'all');
  assert.ok((await readBotConfigState(w.hub.records.vault)).config !== null);
  assert.equal(w.frames.filter((frame) => frame.op?.action !== 'working').length, 0, 'the host was only ever asked the question');
});

test('a runtime folder the Hub does not trust is a host it cannot ask: refused, with the missing fact named; the same once the folder is right again', async (t) => {
  const w = await world(t);
  await chmod(w.folder, 0o755);
  const refused = await w.run(['bot', 'member-disable', w.alice.user.name]);
  assert.equal(refused.code, 1, refused.text);
  assert.match(refused.stderr.join('\n'), /^错误：暂时不可用：机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（没有连上它，或它的回答不能用）/);
  assert.equal(await enabled(w, w.alice), true);
  await chmod(w.folder, 0o700);
  assert.equal((await w.run(['bot', 'member-disable', w.alice.user.name])).code, 0);
});

test('no host on this machine, or a host that died and left its socket behind: nothing runs, the bot is cancelled, and a host that did not answer is said to have been taken as stopped (the ruling of 2026-11-30)', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id, w.bob.user.id] } });
  await w.stopHost();
  await rm(w.socket, { force: true });
  const absent = await w.run(['bot', 'member-disable', w.alice.user.name]);
  assert.equal(absent.code, 0, '没有宿主进程：' + absent.text);
  assert.equal(await enabled(w, w.alice), false);
  assert.deepEqual(absent.stdout, [`已停用成员 合成成员甲（${w.alice.user.id}）的 Bot 使用权限`], 'with no host at all the answer says nothing of it, as before');
  await leaveDeadSocket(w.socket);
  const dead = await w.run(['bot', 'member-disable', w.bob.user.name]);
  assert.equal(dead.code, 0, '宿主进程死了，留下套接字：' + dead.text);
  assert.equal(await enabled(w, w.bob), false);
  assert.deepEqual(dead.stdout, [`已停用成员 合成成员乙（${w.bob.user.id}）的 Bot 使用权限`, stoppedWords('套接字还在，但没有进程在听')], 'the answer says that the host did not answer and was taken as stopped');
  assert.equal(dead.stderr.length, 0);
});

// The owner's ruling of 2026-11-30 (issue 381, "机器人" in the open items) took `bot set` out of the ones that go on while a task runs: the test that stood here said
// that replacing the model connection is not a cancellation and goes on. The subject is the same, the answer is the opposite, and the new tests are below.
const ROTATED = { ...PROFILE, key: 'synthetic-rotated-key-of-the-cancel-test' };
const botWords = (w: Awaited<ReturnType<typeof world>>) => ({ members: [w.alice.user.id], since: { [w.alice.user.id]: STARTED } });

test('bot set: refused while a member\'s bot works, before it saves anything or tells the host; the connection in the vault, its version and the audit are as they were', async (t) => {
  const w = await world(t);
  const before = await readBotConfigState(w.hub.records.vault);
  const audits = async (): Promise<number> => (await w.hub.records.store.list({ kind: 'action', limit: 100 })).items.filter((item) => item.schema === 'bot-secret-change@1').length;
  w.behaviour.working = () => ({ status: 200, body: botWords(w) });
  const refused = await bridgeSet(w, ROTATED);
  assert.equal(refused.code, 1, refused.text);
  assert.equal(refused.stdout.length, 0, 'it did not report a saved connection');
  assert.equal(refused.stderr.length, 2, '错误 and 处理：' + refused.text);
  assert.equal(refused.stderr[0], `错误：已被占用：成员 合成成员甲 的机器人正在运行任务，它从 ${minuteOf(STARTED)} 开始运行，这次操作会换掉它正在用的模型连接。`);
  assert.equal(refused.stderr[1], '处理：请等任务结束后再试；成员自己可以停止他的任务，停止后就可以换模型连接。');
  assert.ok(!refused.text.includes(ROTATED.key), 'the new key is nowhere in the answer');
  const kept = await readBotConfigState(w.hub.records.vault);
  assert.deepEqual([kept.config?.key, kept.configVersion], [before.config?.key, before.configVersion], 'nothing was saved');
  assert.equal(await audits(), 0, 'no change was recorded');
  assert.deepEqual(w.frames, [{ owner: '_hub', op: { action: 'working' } }], 'the host was asked who works and told nothing: no configure frame');
  assert.equal(await enabled(w, w.alice), true);
  // The task has ended: the same command saves the connection, and the host is told after it was asked.
  w.behaviour.working = () => ({ status: 200, body: { members: [] } });
  const saved = await bridgeSet(w, ROTATED);
  assert.equal(saved.code, 0, saved.text);
  assert.deepEqual(saved.stdout, ['机器人模型配置已保存，已通知宿主']);
  assert.equal((await readBotConfigState(w.hub.records.vault)).config?.key, ROTATED.key);
  assert.equal(await audits(), 1);
  assert.deepEqual(w.frames.map((frame) => frame.op?.action), ['working', 'working', 'configure'], 'asked, then told');
});

test('bot set: the first model connection has no bot under it, so the host is not asked who works', async (t) => {
  const w = await world(t);
  await disableBot(w.hub.records.vault);
  w.behaviour.working = () => ({ status: 200, body: botWords(w) });
  const saved = await bridgeSet(w, PROFILE);
  assert.equal(saved.code, 0, saved.text);
  assert.deepEqual(w.frames.map((frame) => frame.op?.action), ['configure'], 'nothing was asked, only the new configuration was told');
});

test('bot set: a host that is there and gives no usable answer holds it back; a host that did not answer, a socket nobody listens on, is a host that is stopped and the connection is saved', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => ({ status: 500, body: { message: 'host exploded with ' + PROFILE.key } });
  const unknown = await bridgeSet(w, ROTATED);
  assert.equal(unknown.code, 1, unknown.text);
  assert.match(unknown.stderr.join('\n'), /^错误：暂时不可用：机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（它回答了错误，状态 500），Hub 不知道有没有成员的机器人正在运行任务，所以没有换模型连接。/);
  assert.ok(!unknown.text.includes('host exploded'), 'what the host said is not repeated');
  assert.equal((await readBotConfigState(w.hub.records.vault)).config?.key, PROFILE.key, 'nothing was saved');
  await w.stopHost();
  await rm(w.socket, { force: true });
  await leaveDeadSocket(w.socket);
  const stopped = await bridgeSet(w, ROTATED);
  assert.equal(stopped.code, 0, stopped.text);
  assert.equal((await readBotConfigState(w.hub.records.vault)).config?.key, ROTATED.key, 'saved');
  assert.equal(stopped.stdout.at(-1), stoppedWords('套接字还在，但没有进程在听'), 'the last line of the answer says the host did not answer and was taken as stopped');
});

test('a host that takes the call and says nothing within the limit is a host that is stopped: each of the four bot commands goes on and says so', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => new Promise(() => {});
  const said = stoppedWords('没有按时回答');
  const member = await w.runImpatiently(['bot', 'member-disable', w.alice.user.name]);
  assert.equal(member.code, 0, member.text);
  assert.deepEqual(member.stdout, [`已停用成员 合成成员甲（${w.alice.user.id}）的 Bot 使用权限`, said]);
  assert.equal(await enabled(w, w.alice), false);
  const scope = await w.runImpatiently(['bot', 'scope', 'selected']);
  assert.equal(scope.code, 0, scope.text);
  assert.deepEqual(scope.stdout, ['已将 Bot 使用范围设为：仅已启用成员可用', said]);
  assert.equal((await w.hub.records.bot!.getSettings()).enabled_scope, 'selected');
  const set = await w.runImpatiently(['bot', 'set'], { 'bot-model': JSON.stringify(ROTATED) });
  assert.equal(set.code, 0, set.text);
  assert.equal(set.stdout.at(-1), said);
  assert.equal(set.stdout.length, 2, '机器人模型配置已保存…, then the words: ' + set.text);
  assert.equal((await readBotConfigState(w.hub.records.vault)).config?.key, ROTATED.key);
  const model = await w.runImpatiently(['bot', 'disable']);
  assert.equal(model.code, 0, model.text);
  assert.equal(model.stdout.at(-1), said);
  assert.equal((await readBotConfigState(w.hub.records.vault)).config, null, 'the model connection is gone');
  assert.ok(w.questions() >= 3, 'the host was asked each time');
});

test('callBot says why nothing answered: nobody listens on the socket, the limit ran out, or there is no socket; an answer is none of them; the limit is the one it always was', async (t) => {
  const w = await world(t);
  const frame = { owner: '_hub', op: { action: 'working' } };
  const answered = await callBot(w.dataDir, frame);
  assert.equal(answered.status, 200);
  assert.deepEqual([answered.timedOut, answered.connectionRefused, answered.socketAbsent], [undefined, undefined, false]);
  w.behaviour.working = () => new Promise(() => {});
  const silent = await callBot(w.dataDir, frame, 'host', { timeoutMs: 150 });
  assert.equal(silent.status, 503);
  assert.deepEqual([silent.timedOut, silent.connectionRefused, silent.socketAbsent], [true, undefined, false], 'a host that takes the call and never answers');
  await w.stopHost();
  await leaveDeadSocket(w.socket);
  const refused = await callBot(w.dataDir, frame);
  assert.deepEqual([refused.timedOut, refused.connectionRefused, refused.socketAbsent], [undefined, true, false], 'a socket nobody listens on');
  await rm(w.socket, { force: true });
  const absent = await callBot(w.dataDir, frame);
  assert.deepEqual([absent.timedOut, absent.connectionRefused, absent.socketAbsent], [undefined, undefined, true], 'no socket at all');
  assert.equal(BOT_CALL_TIMEOUT_MS, 20_000, 'the limit of a call to the host is the one it had');
});

test('user disable: refused while the member\'s bot works, and nothing is stopped; the one whose bot does not work is stopped as before, and so is he once the task has ended', async (t) => {
  const w = await world(t);
  const account = (member: { user: { id: string } }) => w.hub.records.principals.get(member.user.id);
  w.behaviour.working = () => ({ status: 200, body: botWords(w) });
  const refused = await w.run(['user', 'disable', w.alice.user.name]);
  assert.equal(refused.code, 1, refused.text);
  assert.equal(refused.stdout.length, 0, 'it did not report a stopped account');
  assert.equal(refused.stderr[0], `错误：已被占用：成员 合成成员甲 的机器人正在运行任务，它从 ${minuteOf(STARTED)} 开始运行，这次操作会停用他的账号，机器人用的凭据随之失效。`);
  assert.equal(refused.stderr[1], '处理：请等任务结束后再试；成员自己可以停止他的任务，停止后就可以停用账号。');
  assert.equal((await account(w.alice))?.disabled, false, 'his account is not stopped');
  assert.ok(await w.hub.records.principals.authenticate(`Bearer ${w.alice.token}`), 'his token still works');
  assert.deepEqual(w.frames, [{ owner: '_hub', op: { action: 'working' } }], 'the host was asked who works, and told nothing');
  const bob = await w.run(['user', 'disable', w.bob.user.name]);
  assert.equal(bob.code, 0, bob.text);
  assert.equal((await account(w.bob))?.disabled, true, 'his bot does not work: stopped as before');
  assert.deepEqual(bob.stderr, [], 'nothing to add');
  w.behaviour.working = () => ({ status: 200, body: { members: [] } });
  const done = await w.run(['user', 'disable', w.alice.user.name]);
  assert.equal(done.code, 0, done.text);
  assert.equal((await account(w.alice))?.disabled, true, 'the task ended: stopped');
  assert.equal(await w.hub.records.principals.authenticate(`Bearer ${w.alice.token}`), null, 'his token stopped at once');
});

test('user disable: a member whose bot is not enabled for him, or any member while the host is not there, is stopped without a question or a word about the host; a host that died is said to have been taken as stopped', async (t) => {
  const w = await world(t);
  assert.equal((await w.run(['bot', 'member-disable', w.bob.user.name])).code, 0);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.bob.user.id] } });
  const asked = w.questions();
  const bob = await w.run(['user', 'disable', w.bob.user.name]);
  assert.equal(bob.code, 0, bob.text);
  assert.equal(w.questions(), asked, 'no bot of his to disturb: the host is not asked');
  await w.stopHost();
  await leaveDeadSocket(w.socket);
  const alice = await w.run(['user', 'disable', w.alice.user.name]);
  assert.equal(alice.code, 0, alice.text);
  assert.equal(alice.stdout.at(-1), stoppedWords('套接字还在，但没有进程在听'));
  assert.equal((await w.hub.records.principals.get(w.alice.user.id))?.disabled, true);
});

test('user delete: the check is not held back and does not ask the host; the deletion is refused while the member\'s bot works and he stays; once the task has ended the same confirmed command deletes him', async (t) => {
  const w = await world(t);
  const deletedAt = async () => (await w.hub.records.principals.get(w.alice.user.id))?.deleted_at ?? null;
  w.behaviour.working = () => ({ status: 200, body: botWords(w) });
  const check = await w.run(['user', 'delete', w.alice.user.id, '--json']);
  assert.equal(check.code, 0, check.text);
  assert.equal(w.questions(), 0, 'the check changes nothing: the host is not asked');
  const plan = JSON.parse(check.stdout.join('\n')) as { operation_id: string; preview: { state: string; epoch: string } };
  const confirm = ['user', 'delete', w.alice.user.id, '--confirm', `--operation-id=${plan.operation_id}`, `--expected-state=${plan.preview.state}`, `--epoch=${plan.preview.epoch}`];
  const refused = await w.run(confirm);
  assert.equal(refused.code, 1, refused.text);
  assert.equal(refused.stdout.length, 0, 'it did not report a deletion');
  assert.equal(refused.stderr[0], `错误：已被占用：成员 合成成员甲 的机器人正在运行任务，它从 ${minuteOf(STARTED)} 开始运行，这次操作会永久删除他的账号，机器人用的凭据随之失效。`);
  assert.equal(refused.stderr[1], '处理：请等任务结束后再试；成员自己可以停止他的任务，停止后就可以删除账号。');
  assert.equal(await deletedAt(), null, 'he is not deleted');
  assert.equal((await w.hub.records.principals.get(w.alice.user.id))?.disabled, false);
  assert.deepEqual(w.frames.map((frame) => frame.op?.action), ['working'], 'the host was asked once, by the deletion, and told nothing');
  w.behaviour.working = () => ({ status: 200, body: { members: [] } });
  const done = await w.run(confirm);
  assert.equal(done.code, 0, done.text);
  assert.notEqual(await deletedAt(), null, 'the task ended: deleted');
});

test('user delete --json: the words about a host that did not answer go to the other stream, so that the answer stays one JSON document', async (t) => {
  const w = await world(t);
  await w.stopHost();
  await leaveDeadSocket(w.socket);
  const check = JSON.parse((await w.run(['user', 'delete', w.alice.user.id, '--json'])).stdout.join('\n')) as { operation_id: string; preview: { state: string; epoch: string } };
  const done = await w.run(['user', 'delete', w.alice.user.id, '--confirm', '--json', `--operation-id=${check.operation_id}`, `--expected-state=${check.preview.state}`, `--epoch=${check.preview.epoch}`]);
  assert.equal(done.code, 0, done.text);
  assert.equal(done.stdout.length, 1);
  assert.ok(JSON.parse(done.stdout[0]!) !== null, 'one JSON document');
  assert.deepEqual(done.stderr, [stoppedWords('套接字还在，但没有进程在听')]);
});

const bridgeSet = (w: Awaited<ReturnType<typeof world>>, profile: typeof PROFILE) =>
  w.bridge.run(['bot', 'set'], { token: w.hub.admin.token, secrets: { 'bot-model': JSON.stringify(profile) } }).then((done) => ({ ...done, text: [...done.stdout, ...done.stderr].join('\n') }));
