// The secrets a member saved in his own Circle reach his bot (decision 23 of this package's README): the Hub keeps sealed copies of them
// (bot-sync.ts) and hands the host that runs his bot the copies in each frame for him, and the key his own Circle sealed them with when his
// call brings it, in a header. The key is passed on and kept nowhere. These tests drive the real doors (the member door, the chat platform's
// channel door) against a stand-in host on the private socket. Synthetic names; loopback addresses only.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import pg from 'pg';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { botMemberSecretsPath, MAX_MEMBER_SECRETS, MAX_MEMBER_SECRETS_BYTES } from './bot-sync.ts';
import { channelProfileName, chatPath, identityIssuer, identityProfileName, memberSecretKeyHeader, newChannel, setBotProfile } from './personal-bot.ts';
import { createTestServer, type TestServer, type TestUser } from './testing.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

interface Frame {
  owner: string;
  op: { action?: string };
  memberSecrets?: { name: string; updatedAt: string; envelope: { kid: string; ciphertext: string } }[];
  memberSecretKey?: string;
}

interface HostAnswer {
  status: number;
  body: unknown;
}

/** A stand-in bot host on the Hub's private socket: keeps every frame it is handed, and answers with what the test says (success by default). */
async function startHost(t: TestContext, hub: TestServer, answer: (frame: Frame) => HostAnswer = () => ({ status: 200, body: { ok: true, accepted: true } })): Promise<Frame[]> {
  const frames: Frame[] = [];
  const host: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const frame = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Frame;
    frames.push(frame);
    const given = answer(frame);
    response.statusCode = given.status;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(given.body));
  });
  await new Promise<void>((resolve) => host.listen(join(hub.deps.config.dataDir, 'bot-runtime', 'host.sock'), resolve));
  t.after(() => new Promise<void>((resolve) => host.close(() => resolve())));
  return frames;
}

async function openHub(t: TestContext, answer?: (frame: Frame) => HostAnswer): Promise<{ hub: TestServer; frames: Frame[]; alice: TestUser; bob: TestUser }> {
  const hub = await createTestServer({ postgres });
  t.after(() => hub.close());
  const frames = await startHost(t, hub, answer);
  await setBotProfile(hub.records.vault, { name: '合成机器人', protocol: 'openai', endpoint: 'https://model.example.invalid/v1', model: 'demo', key: 'synthetic-model-key' });
  return { hub, frames, alice: await hub.createUser('合成成员甲'), bob: await hub.createUser('合成成员乙') };
}

/** A sealed copy as the Hub keeps it: the Hub never reads the ciphertext, so any well-formed one will do. */
const copy = (name: string, kid: string, text: string) => ({
  schema: 'bot-member-secret@1' as const,
  name,
  updatedAt: '2026-11-28T05:15:00.000Z',
  envelope: { schema: 'encrypted-blob@1' as const, alg: 'A256GCM' as const, kid, iv: 'dGVzdC1pdi0xMjM0', tag: 'dGVzdC10YWctMTIzNDU2Nw', aad: kid + ':member-secret:' + name + ':1', ciphertext: Buffer.from(text, 'utf8').toString('base64url') },
});

const keep = (hub: TestServer, member: TestUser, sealed: ReturnType<typeof copy>) =>
  fetch(hub.url + botMemberSecretsPath + '/' + sealed.name, { method: 'PUT', headers: { authorization: 'Bearer ' + member.token, 'content-type': 'application/json' }, body: JSON.stringify(sealed) });

const newKey = (): string => randomBytes(32).toString('base64url');

const memberCall = (hub: TestServer, member: TestUser, body: unknown, key?: string | readonly string[]) =>
  fetch(hub.url + chatPath, {
    method: 'POST',
    headers: [
      ['authorization', 'Bearer ' + member.token],
      ['content-type', 'application/json'],
      ['bot-client-version', '1.18.1'],
      ...(key === undefined ? [] : (typeof key === 'string' ? [key] : key).map((one): [string, string] => [memberSecretKeyHeader, one])),
    ],
    body: JSON.stringify(body),
  });

const lastFor = (frames: readonly Frame[], member: TestUser): Frame => {
  const found = frames.filter((frame) => frame.owner === member.user.id).at(-1);
  assert.ok(found, 'the host was handed a frame for the member');
  return found;
};

test('the host is handed his own sealed copies with each call of his, and the key only when the call brings it', async (t) => {
  const { hub, frames, alice, bob } = await openHub(t);
  assert.equal((await keep(hub, alice, copy('DEVICE_PASS', 'kid-alice', 'alice-device'))).status, 200);
  assert.equal((await keep(hub, alice, copy('JUMP_PASS', 'kid-alice', 'alice-jump'))).status, 200);
  assert.equal((await keep(hub, bob, copy('DEVICE_PASS', 'kid-bob', 'bob-device'))).status, 200);
  const aliceKey = newKey();

  assert.equal((await memberCall(hub, alice, { action: 'discover' }, aliceKey)).status, 200);
  const withKey = lastFor(frames, alice);
  assert.deepEqual(withKey.memberSecrets?.map((one) => one.name), ['DEVICE_PASS', 'JUMP_PASS']);
  assert.ok(withKey.memberSecrets?.every((one) => one.envelope.kid === 'kid-alice'), 'his copies and no other member\'s');
  assert.equal(withKey.memberSecretKey, aliceKey, 'the key that came with the call');

  assert.equal((await memberCall(hub, alice, { action: 'discover' })).status, 200);
  const without = lastFor(frames, alice);
  assert.equal(without.memberSecrets?.length, 2, 'the copies are handed over with every call of his');
  assert.equal('memberSecretKey' in without, false, 'a call that brings no key hands the host none');

  assert.equal((await memberCall(hub, bob, { action: 'discover' }, newKey())).status, 200);
  const forBob = lastFor(frames, bob);
  assert.deepEqual(forBob.memberSecrets?.map((one) => one.envelope.kid), ['kid-bob']);
  assert.notEqual(forBob.memberSecretKey, aliceKey, 'his key is not given to another member\'s frame');
  assert.doesNotMatch(JSON.stringify(frames.filter((frame) => frame.owner === bob.user.id)), new RegExp(aliceKey));
});

test('a member with no saved secrets is handed an empty list, which tells the host he has none', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  assert.equal((await memberCall(hub, alice, { action: 'discover' })).status, 200);
  assert.deepEqual(lastFor(frames, alice).memberSecrets, []);
});

test('a copy he removed is no longer handed over, and no member can remove another\'s', async (t) => {
  const { hub, frames, alice, bob } = await openHub(t);
  await keep(hub, alice, copy('DEVICE_PASS', 'kid-alice', 'alice-device'));
  await keep(hub, bob, copy('DEVICE_PASS', 'kid-bob', 'bob-device'));
  const removeAs = (member: TestUser, name: string) => fetch(hub.url + botMemberSecretsPath + '/' + name, { method: 'DELETE', headers: { authorization: 'Bearer ' + member.token } });
  assert.equal((await removeAs(bob, 'JUMP_PASS')).status, 404, 'he has no copy of that name');
  assert.equal((await removeAs(alice, 'DEVICE_PASS')).status, 200);
  assert.equal((await removeAs(alice, 'DEVICE_PASS')).status, 404, 'already removed');
  assert.equal((await memberCall(hub, alice, { action: 'discover' })).status, 200);
  assert.deepEqual(lastFor(frames, alice).memberSecrets, []);
  assert.equal((await memberCall(hub, bob, { action: 'discover' })).status, 200);
  assert.deepEqual(lastFor(frames, bob).memberSecrets?.map((one) => one.name), ['DEVICE_PASS'], 'his copy of the same name is his own');
});

test('a member keeps a bounded number and size of sealed copies, and a copy of a name he already has can still be replaced at the bound', async (t) => {
  const { hub, alice, bob } = await openHub(t);
  // Too large together: the copies travel in every frame for him, which the host refuses beyond its own limit
  const large = 'x'.repeat(Math.ceil(MAX_MEMBER_SECRETS_BYTES / 2));
  assert.equal((await keep(hub, alice, copy('LARGE_ONE', 'kid-alice', large))).status, 200);
  const over = await keep(hub, alice, copy('LARGE_TWO', 'kid-alice', large));
  assert.equal(over.status, 413);
  assert.match(await over.text(), /超过上限/);
  assert.deepEqual((await hub.records.bot!.listSecrets(alice.user.id)).map((one) => one.name), ['LARGE_ONE'], 'the copy that went over the bound was not kept');
  // The same name is replaced, not added: a smaller copy of it fits, and then the other fits too
  assert.equal((await keep(hub, alice, copy('LARGE_ONE', 'kid-alice', 'small'))).status, 200);
  assert.equal((await keep(hub, alice, copy('LARGE_TWO', 'kid-alice', 'small'))).status, 200);
  // Too many: one more name than the bound is refused, and replacing one he has is not
  for (let index = 0; index < MAX_MEMBER_SECRETS; index++) assert.equal((await keep(hub, bob, copy('S' + index, 'kid-bob', 'v'))).status, 200, 'copy ' + index);
  assert.equal((await keep(hub, bob, copy('ONE_MORE', 'kid-bob', 'v'))).status, 413);
  assert.equal((await keep(hub, bob, copy('S0', 'kid-bob', 'again'))).status, 200);
  assert.equal((await hub.records.bot!.listSecrets(bob.user.id)).length, MAX_MEMBER_SECRETS);
  // One member's copies do not count against another's
  assert.equal((await keep(hub, alice, copy('THIRD', 'kid-alice', 'v'))).status, 200);
});

test('a member for whom the bot is not enabled keeps no copy here, and can still list and remove what he kept', async (t) => {
  const { hub, alice } = await openHub(t);
  assert.equal((await keep(hub, alice, copy('DEVICE_PASS', 'kid-alice', 'alice-device'))).status, 200);
  await hub.records.bot!.setScope(hub.admin.principal, 'selected');
  const refused = await keep(hub, alice, copy('JUMP_PASS', 'kid-alice', 'alice-jump'));
  assert.equal(refused.status, 503);
  assert.equal(((await refused.json()) as { code?: string }).code, 'BOT_DISABLED');
  const headers = { authorization: 'Bearer ' + alice.token };
  const listed = (await (await fetch(hub.url + botMemberSecretsPath, { headers })).json()) as { secrets: { name: string }[] };
  assert.deepEqual(listed.secrets.map((one) => one.name), ['DEVICE_PASS']);
  assert.equal((await fetch(hub.url + botMemberSecretsPath + '/DEVICE_PASS', { method: 'DELETE', headers })).status, 200);
  assert.deepEqual(await hub.records.bot!.listSecrets(alice.user.id), []);
});

test('a key that is not one is refused before anything is passed on, and the answer does not show it', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  const shown = ['short', 'x'.repeat(44), '!'.repeat(43), newKey() + '=', 'a b '.repeat(10), ''];
  for (const key of shown) {
    const answer = await memberCall(hub, alice, { action: 'discover' }, key);
    const text = await answer.text();
    assert.equal(answer.status, 400, key);
    assert.equal((JSON.parse(text) as { code?: string }).code, 'BOT_INVALID_REQUEST');
    assert.ok(key === '' || !text.includes(key), 'the answer does not repeat what was sent');
  }
  // Two keys in one call are one header that is not a key
  assert.equal((await memberCall(hub, alice, { action: 'discover' }, [newKey(), newKey()])).status, 400);
  assert.equal(frames.length, 0, 'the host was handed nothing');
  assert.equal((await memberCall(hub, alice, { action: 'discover' }, newKey())).status, 200);
});

test('a message from the chat platform brings the member\'s sealed copies to the host and never a key', async (t) => {
  const { hub, frames, alice, bob } = await openHub(t);
  await hub.records.vault.put(identityProfileName, JSON.stringify({ tenant: 't1', application: 'app1', secret: 'id-sec' }));
  const channel = newChannel({ bot: 'bot-1', hub: hub.url + '/', secret: 'chan-sec' });
  await hub.records.vault.put(channelProfileName, JSON.stringify({ ...channel, enabled: true }));
  await hub.records.principals.bindExternalIdentity(alice.principal, identityIssuer('t1'), 'wx-alice');
  await keep(hub, alice, copy('DEVICE_PASS', 'kid-alice', 'alice-device'));
  await keep(hub, bob, copy('DEVICE_PASS', 'kid-bob', 'bob-device'));
  const adapter = (body: unknown) => fetch(hub.url + '/api/bot-channel/v1', { method: 'POST', headers: { authorization: 'Bearer ' + channel.token, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // His own Circle's call comes first, with the key: the chat platform's message that follows is a different call
  assert.equal((await memberCall(hub, alice, { action: 'discover' }, newKey())).status, 200);
  assert.equal((await adapter({ action: 'inbound', subject: 'wx-alice', platformId: 'wx-msg-1', text: '帮我登录设备' })).status, 200);
  assert.equal((await adapter({ action: 'decide', subject: 'wx-alice', platformId: 'wx-msg-2', conversation: randomUUID(), interactionId: 'ask-1', decision: 'allow_once' })).status, 200);
  const handed = frames.filter((frame) => frame.owner === alice.user.id && frame.op.action !== 'discover');
  assert.deepEqual(handed.map((frame) => frame.op.action), ['inbound', 'decide']);
  for (const frame of handed) {
    assert.deepEqual(frame.memberSecrets?.map((one) => one.envelope.kid), ['kid-alice'], frame.op.action);
    assert.equal('memberSecretKey' in frame, false, 'the Hub has no key of his: ' + frame.op.action);
  }
});

/** Every file under a folder that is a regular file: the Hub's own files, whatever they are named. */
async function filesUnder(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

/** Every row of every table of the Hub's database, as text. */
async function everyRow(hub: TestServer): Promise<string> {
  const client = new pg.Client({ ...hub.records.database, ssl: false });
  await client.connect();
  try {
    const tables = (await client.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")).rows;
    const text: string[] = [];
    for (const { table_name } of tables) text.push(...(await client.query<{ row: string }>(`SELECT t::text AS row FROM "${table_name}" t`)).rows.map((row) => row.row));
    return text.join('\n');
  } finally {
    await client.end();
  }
}

test('the key is kept nowhere: not in a record, a log, the call log, a file, or what the Hub answered, even when the host fails or says it back', async (t) => {
  const key = newKey();
  let mode: 'ok' | 'fails' | 'echoes' = 'ok';
  const { hub, frames, alice } = await openHub(t, (frame) =>
    mode === 'fails'
      ? { status: 500, body: { code: 'host_internal_error', message: 'the host failed on the key ' + frame.memberSecretKey } }
      : mode === 'echoes'
        ? { status: 200, body: { ok: true, said: 'your key is ' + frame.memberSecretKey } }
        : { status: 200, body: { ok: true, accepted: true } },
  );
  await keep(hub, alice, copy('DEVICE_PASS', 'kid-alice', 'alice-device'));
  const answers: string[] = [];
  const send = async (body: unknown): Promise<number> => {
    const answer = await memberCall(hub, alice, body, key);
    answers.push(await answer.text());
    return answer.status;
  };
  const conversation = randomUUID();
  assert.equal(await send({ action: 'discover' }), 200);
  assert.equal(await send({ action: 'send', conversation, request: randomUUID(), text: '登录设备' }), 200);
  mode = 'fails';
  assert.equal(await send({ action: 'send', conversation, request: randomUUID(), text: '再来一次' }), 502, 'a failing host is a failure of the bot');
  mode = 'echoes';
  assert.equal(await send({ action: 'send', conversation, request: randomUUID(), text: '第三次' }), 502, 'an answer that carries the key is not passed on');
  assert.ok(frames.every((frame) => frame.memberSecretKey === key), 'the host was handed the key with each call');

  assert.ok(!answers.join('\n').includes(key), 'what the Hub answered');
  assert.ok(!hub.logs.join('\n').includes(key), 'the Hub\'s log');
  const calls = await hub.records.callLog.query(hub.admin.principal, { limit: 200 });
  assert.ok(calls.items.length > 0, 'the failures were written to the call log, which is where the key must not be');
  assert.ok(!JSON.stringify(calls.items).includes(key), 'the call log');
  assert.ok(!(await everyRow(hub)).includes(key), 'a table of the database');
  const holding: string[] = [];
  for (const path of await filesUnder(hub.deps.config.dataDir)) if ((await readFile(path)).includes(key)) holding.push(path);
  assert.deepEqual(holding, [], 'a file of the Hub');
});
