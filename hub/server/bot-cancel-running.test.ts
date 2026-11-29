// The command and the console cannot take a member's bot away while it runs a task (the owner's decision of 2026-11-29): `circle-hub bot member-disable`,
// `bot scope selected` and `bot disable` ask the bot host who has a request queued or running before they write anything, and the console's forms run these
// commands (decision 122). Here the command runs through the same bridge the console uses, against a temporary PostgreSQL, with a host on a real socket that
// answers the Hub's question as the test says. The words of the refusals are pinned in bot-running.test.ts; here what matters is what the command does:
// its exit code, what it wrote, what it told the host, and that a refusal comes before anything else. Synthetic names only.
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
import { readBotConfigState, setBotProfile } from './personal-bot.ts';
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
  const bridge = createCommandBridge({ cwd: dataDir, env, overrides: { keyProvider: () => hub.records.keyProvider, operatorTokens: () => memoryOperatorTokens(null, '测试空令牌存储') } });
  await setBotProfile(hub.records.vault, PROFILE);
  const alice = await hub.createUser('合成成员甲');
  const bob = await hub.createUser('合成成员乙');
  const folder = join(dataDir, 'bot-runtime');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  const socket = join(folder, 'host.sock');
  const frames: HostFrame[] = [];
  const behaviour = {
    /** What the host answers to the question who has a request queued or running. */
    working: (): { status: number; body: unknown } => ({ status: 200, body: { members: [] } }),
  };
  const server: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const frame = JSON.parse(Buffer.concat(chunks).toString('utf8')) as HostFrame;
    frames.push(frame);
    const answer = frame.op?.action === 'working' ? behaviour.working() : { status: 200, body: { ok: true } };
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
  return { hub, bridge, alice, bob, folder, socket, frames, behaviour, stopHost, run, questions, recordRunning, dataDir };
}

const enabled = (w: Awaited<ReturnType<typeof world>>, member: { user: { id: string } }): Promise<boolean> => w.hub.records.bot!.isMemberEnabled(member.user.id);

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
  assert.match(refused.stderr.join('\n'), /^错误：暂时不可用：机器人宿主没有回答 Hub 的提问：现在谁有任务在排队或运行（没有连上它，或它没有按时回答）/);
  assert.equal(await enabled(w, w.alice), true);
  await chmod(w.folder, 0o700);
  assert.equal((await w.run(['bot', 'member-disable', w.alice.user.name])).code, 0);
});

test('no host on this machine, or a host that died and left its socket behind: nothing runs, and the bot is cancelled as it was before this rule', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id, w.bob.user.id] } });
  await w.stopHost();
  await rm(w.socket, { force: true });
  const absent = await w.run(['bot', 'member-disable', w.alice.user.name]);
  assert.equal(absent.code, 0, '没有宿主进程：' + absent.text);
  assert.equal(await enabled(w, w.alice), false);
  // A host that was killed leaves its socket file behind: connecting to it is refused.
  const child = spawn(process.execPath, ['-e', "require('node:net').createServer().listen(process.argv[1], () => process.stdout.write('up\\n'))", w.socket], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', () => resolve());
  });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGKILL');
  await exited;
  const dead = await w.run(['bot', 'member-disable', w.bob.user.name]);
  assert.equal(dead.code, 0, '宿主进程死了，留下套接字：' + dead.text);
  assert.equal(await enabled(w, w.bob), false);
});

test('replacing the model connection is not a cancellation: bot set goes on while a task runs, and the host is not asked who works', async (t) => {
  const w = await world(t);
  w.behaviour.working = () => ({ status: 200, body: { members: [w.alice.user.id] } });
  const saved = await bridgeSet(w, { ...PROFILE, key: 'synthetic-rotated-key-of-the-cancel-test' });
  assert.equal(saved.code, 0, saved.text);
  assert.match(saved.stdout.join('\n'), /机器人模型配置已保存，已通知宿主/);
  assert.deepEqual(w.frames.map((frame) => frame.op?.action), ['configure'], 'only the new configuration was told, nothing was asked');
  assert.equal(await enabled(w, w.alice), true);
});

const bridgeSet = (w: Awaited<ReturnType<typeof world>>, profile: typeof PROFILE) =>
  w.bridge.run(['bot', 'set'], { token: w.hub.admin.token, secrets: { 'bot-model': JSON.stringify(profile) } }).then((done) => ({ ...done, text: [...done.stdout, ...done.stderr].join('\n') }));
