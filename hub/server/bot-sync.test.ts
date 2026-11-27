import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { sha256Hex } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { wordingProblems } from './console/testing-wording.ts';
import { botMemberSecretsPath, botSessionsPath, botSessionSharesPath } from './bot-sync.ts';
import { chatPath, identityIssuer, identityProfileName, newChannel, channelProfileName, setBotProfile } from './personal-bot.ts';
import { createTestServer, testConsoleCredentials, type TestServer } from './testing.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

const blob = (text: string, kid = 'key-1') => ({
  schema: 'encrypted-blob@1' as const,
  alg: 'A256GCM' as const,
  kid,
  iv: 'dGVzdC1pdi0xMjM0NTY',
  tag: 'dGVzdC10YWctMTIzNDU2',
  aad: 'bot-sync-v1',
  ciphertext: Buffer.from(text, 'utf8').toString('base64url'),
});

async function signInConsole(hub: TestServer, token: string): Promise<{ cookie: string; csrf: string }> {
  const page = await fetch(hub.url + '/console/login');
  const loginBody = await page.text();
  const nonce = /name="csrf" value="([^"]+)"/.exec(loginBody)![1]!;
  const loginCookie = (page.headers.getSetCookie?.() ?? [page.headers.get('set-cookie') ?? '']).join('; ').split(';')[0]!;
  const login = await fetch(hub.url + '/console/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: hub.url, cookie: loginCookie },
    body: new URLSearchParams({ ...testConsoleCredentials(token), csrf: nonce }),
  });
  assert.equal(login.status, 303);
  const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie') ?? '']).join('; ').split(';')[0]!;
  const settingsRes = await fetch(hub.url + '/console/settings', { headers: { cookie } });
  assert.equal(settingsRes.status, 200);
  const html = await settingsRes.text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(html)![1]!;
  return { cookie, csrf };
}

test('R4/R5: /api/bot/v1/sessions, shares, member-secrets, and member self-disconnect + WeCom notice', async (t) => {
  const hub = await createTestServer({ postgres });
  t.after(() => hub.close());

  const alice = await hub.createUser('同步成员甲');
  const bob = await hub.createUser('同步成员乙');

  // Unauthenticated and console sessions are rejected.
  assert.equal((await fetch(hub.url + botSessionsPath)).status, 401);
  const aliceConsole = await signInConsole(hub, alice.token);
  const bobConsole = await signInConsole(hub, bob.token);
  const sessTok = await hub.records.principals.openConsoleSession(
    alice.user.id,
    (await hub.records.principals.passwordState(alice.user.id)).revision,
  );
  assert.ok(sessTok);
  assert.equal((await fetch(hub.url + botSessionsPath, { headers: { authorization: 'Bearer ' + sessTok.token } })).status, 403);

  // S19-2: When WeCom login app is NOT configured, member settings shows clear admin-not-configured notice with no /console/identity/bind form.
  const memberSettingsRes = await fetch(hub.url + '/console/settings', { headers: { cookie: aliceConsole.cookie } });
  const memberSettingsHtml = await memberSettingsRes.text();
  assert.equal(memberSettingsRes.status, 200);
  assert.doesNotMatch(memberSettingsHtml, /action="\/console\/identity\/bind"/);
  assert.match(memberSettingsHtml, /管理员.*(?:开通|启用).*(?:企业微信|扫码)/);
  assert.deepEqual(wordingProblems(memberSettingsHtml), []);

  // Encrypted local session upload & search/filter without Hub plaintext access.
  const putRes = await fetch(hub.url + botSessionsPath, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      schema: 'bot-session-sync@1',
      sessionId: 'local-session-win10',
      seq: 1,
      origin: 'local',
      originDeviceLabel: 'Win10-Client',
      blindMindmapTags: ['mm_tag_1'],
      startedAt: '2026-11-28T05:00:00.000Z',
      updatedAt: '2026-11-28T05:05:00.000Z',
      ciphertextEnvelope: blob('encrypted-payload-v1'),
    }),
  });
  assert.equal(putRes.status, 200);

  const conflictPut = await fetch(hub.url + botSessionsPath, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      schema: 'bot-session-sync@1',
      sessionId: 'local-session-win10',
      seq: 1,
      origin: 'local',
      originDeviceLabel: 'Win10-Client',
      blindMindmapTags: ['mm_tag_1'],
      startedAt: '2026-11-28T05:00:00.000Z',
      updatedAt: '2026-11-28T05:05:00.000Z',
      ciphertextEnvelope: blob('tampered-payload'),
    }),
  });
  assert.equal(conflictPut.status, 409);
  assert.equal(((await conflictPut.json()) as { code?: string }).code, 'BOT_CONFLICT');

  const aliceList = (await (await fetch(hub.url + botSessionsPath + '?origin=local&mindmap_tag=mm_tag_1&q=Win10', {
    headers: { authorization: 'Bearer ' + alice.token },
  })).json()) as { sessions: Array<{ sessionId: string }> };
  assert.equal(aliceList.sessions.length, 1);
  assert.equal(aliceList.sessions[0]!.sessionId, 'local-session-win10');

  const bobList = (await (await fetch(hub.url + botSessionsPath, {
    headers: { authorization: 'Bearer ' + bob.token },
  })).json()) as { sessions: unknown[] };
  assert.equal(bobList.sessions.length, 0);

  // Sanitized sharing refuses vault secret leak and delivers only to intended audience until revoked.
  await setBotProfile(hub.records.vault, {
    name: '共享测试 Bot',
    protocol: 'openai',
    endpoint: 'https://model.example.invalid/v1',
    model: 'demo',
    key: 'SECRET_BOT_KEY_NO_LEAK',
  });
  const leakedShare = await fetch(hub.url + botSessionSharesPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      sourceSessionId: 'local-session-win10',
      audience: 'user',
      recipient: bob.user.id,
      title: '含密片段',
      messages: [{ role: 'assistant', text: '泄露密钥 SECRET_BOT_KEY_NO_LEAK' }],
    }),
  });
  assert.equal(leakedShare.status, 400);

  const shareRes = await fetch(hub.url + botSessionSharesPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      shareId: 'share-clean-1',
      sourceSessionId: 'local-session-win10',
      audience: 'user',
      recipient: bob.user.id,
      title: '脱敏核对摘要',
      messages: [{ role: 'assistant', text: '已核对引用段落' }],
    }),
  });
  assert.equal(shareRes.status, 200);
  const bobReadShare = await fetch(hub.url + botSessionSharesPath + '/share-clean-1', {
    headers: { authorization: 'Bearer ' + bob.token },
  });
  assert.equal(bobReadShare.status, 200);
  const carol = await hub.createUser('无关成员丙');
  assert.equal((await fetch(hub.url + botSessionSharesPath + '/share-clean-1', { headers: { authorization: 'Bearer ' + carol.token } })).status, 404);
  assert.equal((await fetch(hub.url + botSessionSharesPath + '/share-clean-1', { method: 'DELETE', headers: { authorization: 'Bearer ' + alice.token } })).status, 200);
  assert.equal((await fetch(hub.url + botSessionSharesPath + '/share-clean-1', { headers: { authorization: 'Bearer ' + bob.token } })).status, 404);

  // Encrypted local member secrets sync (isolated per member).
  assert.equal((await fetch(hub.url + botMemberSecretsPath, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      schema: 'bot-member-secret@1',
      name: 'MY_LOCAL_PAT',
      updatedAt: '2026-11-28T05:15:00.000Z',
      envelope: blob('pat-ciphertext'),
    }),
  })).status, 200);
  const aliceSecrets = (await (await fetch(hub.url + botMemberSecretsPath, { headers: { authorization: 'Bearer ' + alice.token } })).json()) as { secrets: Array<{ name: string }> };
  assert.deepEqual(aliceSecrets.secrets.map((s) => s.name), ['MY_LOCAL_PAT']);
  const bobSecrets = (await (await fetch(hub.url + botMemberSecretsPath, { headers: { authorization: 'Bearer ' + bob.token } })).json()) as { secrets: unknown[] };
  assert.equal(bobSecrets.secrets.length, 0);

  // S18-4 self-disconnect: member renders 断开 form, cannot revoke peer's token, revokes own token while preserving synced sessions.
  const aliceExtraTok = await hub.records.principals.issueToken(alice.principal, alice.user.id, '第二设备');
  const bobTokId = (await hub.records.principals.tokens(bob.user.id)).find((row) => row.revoked_at === null)!.id;

  const settingsAfter = await fetch(hub.url + '/console/settings', { headers: { cookie: aliceConsole.cookie } });
  const settingsHtml = await settingsAfter.text();
  assert.match(settingsHtml, /action="\/console\/settings\/disconnect"/);
  assert.ok(!settingsHtml.includes(aliceExtraTok.id), 'settings HTML must not expose raw token identifiers');
  const opaqueRef = sha256Hex(`disconnect:${aliceExtraTok.id}`).slice(0, 24);
  assert.match(settingsHtml, new RegExp(`value="${opaqueRef}"`));
  assert.match(settingsHtml, /断开 <span data-evidence>第二设备<\/span>/);

  // Bob cannot revoke Alice's token.
  const peerDisconnect = await fetch(hub.url + '/console/settings/disconnect', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: bobConsole.cookie, origin: hub.url },
    body: new URLSearchParams({ csrf: bobConsole.csrf, token: aliceExtraTok.id }),
  });
  assert.equal(peerDisconnect.status, 403);
  assert.equal((await fetch(hub.url + botSessionsPath, { headers: { authorization: 'Bearer ' + aliceExtraTok.token } })).status, 200);

  // Alice revokes her extra device token; extra token stops working while primary token & synced session survive.
  const ownDisconnect = await fetch(hub.url + '/console/settings/disconnect', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: aliceConsole.cookie, origin: hub.url },
    body: new URLSearchParams({ csrf: aliceConsole.csrf, token: aliceExtraTok.id }),
  });
  assert.equal(ownDisconnect.status, 303);
  assert.equal((await fetch(hub.url + botSessionsPath, { headers: { authorization: 'Bearer ' + aliceExtraTok.token } })).status, 401);
  const survived = (await (await fetch(hub.url + botSessionsPath, { headers: { authorization: 'Bearer ' + alice.token } })).json()) as { sessions: Array<{ sessionId: string }> };
  assert.equal(survived.sessions.length, 1);
  assert.ok(bobTokId);
});

test('R2/R3/R6: Bot 管理 page, MCP delegation scope, V2 ops/decide, quota/auth suspend, workspace delivery, and WeCom CHANNEL_IDENTITY_UNBOUND', async (t) => {
  const hub = await createTestServer({ postgres });
  const seenFrames: Array<Record<string, unknown>> = [];
  let nextHostReply: { status: number; body: unknown } | null = null;
  const host = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const frame = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    seenFrames.push(frame);
    if (nextHostReply) {
      res.statusCode = nextHostReply.status;
      res.end(JSON.stringify(nextHostReply.body));
      nextHostReply = null;
      return;
    }
    const op = frame.op as { action?: string; conversation?: string };
    res.end(JSON.stringify({ ok: true, action: op.action, conversation: op.conversation, mode: 'manual', status: 'idle' }));
  });
  t.after(async () => {
    await new Promise<void>((resolve) => host.close(() => resolve()));
    await hub.close();
  });

  const runtimeDir = join(hub.deps.config.dataDir, 'bot-runtime');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  await new Promise<void>((resolve) => host.listen(join(runtimeDir, 'host.sock'), resolve));

  await setBotProfile(hub.records.vault, {
    name: '测试 Bot',
    protocol: 'openai',
    endpoint: 'https://model.example.invalid/v1',
    model: 'demo',
    key: 'secret-model-key',
  });
  const alice = await hub.createUser('Bot成员甲');
  const adminConsole = await signInConsole(hub, hub.admin.token);
  const aliceConsole = await signInConsole(hub, alice.token);

  // Bot 管理 page visible to admin & passes wording check; hidden from member.
  const adminBotRes = await fetch(hub.url + '/console/bot', { headers: { cookie: adminConsole.cookie } });
  const adminBotHtml = await adminBotRes.text();
  assert.equal(adminBotRes.status, 200);
  assert.match(adminBotHtml, /href="\/console\/bot"/);
  assert.match(adminBotHtml, /成员启用与并发/);
  assert.deepEqual(wordingProblems(adminBotHtml), []);

  const memberBotRes = await fetch(hub.url + '/console/bot', { headers: { cookie: aliceConsole.cookie } });
  assert.equal(memberBotRes.status, 404);
  const memberSettings = await (await fetch(hub.url + '/console/settings', { headers: { cookie: aliceConsole.cookie } })).text();
  assert.doesNotMatch(memberSettings, /href="\/console\/bot"/);

  // V2 set_mode, decide (idempotent + conflict), list_conversations, queue_status, and MCP delegation check (17-2).
  const convId = randomUUID();
  const modeRes = await fetch(hub.url + chatPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' },
    body: JSON.stringify({ action: 'set_mode', conversation: convId, mode: 'manual' }),
  });
  assert.equal(modeRes.status, 200);

  // Verify host received isolated workspace + member-scoped MCP delegation token that authenticates /mcp as alice WITHOUT adding a DB token row.
  const frame = seenFrames.at(-1)!;
  assert.ok(typeof frame.workspace === 'string' && frame.workspace.includes('workspaces'));
  const delegationToken = (frame.mcpDelegation as { token?: string } | undefined)?.token;
  assert.ok(delegationToken && delegationToken.startsWith('cbd_'));
  const tokensBefore = await hub.records.principals.tokens(alice.user.id);
  const mcpRes = await fetch(hub.mcpUrl, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + delegationToken, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bot', version: '1.0.0' } } }),
  });
  assert.equal(mcpRes.status, 200);
  assert.equal((await hub.records.principals.tokens(alice.user.id)).length, tokensBefore.length);

  // Idempotent decide & conflict check.
  const d1 = await fetch(hub.url + chatPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' },
    body: JSON.stringify({ action: 'decide', conversation: convId, interactionId: 'int-42', decision: 'allow_once' }),
  });
  assert.equal(d1.status, 200);
  const dDup = await fetch(hub.url + chatPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' },
    body: JSON.stringify({ action: 'decide', conversation: convId, interactionId: 'int-42', decision: 'allow_once' }),
  });
  assert.equal(dDup.status, 200);
  const dConflict = await fetch(hub.url + chatPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' },
    body: JSON.stringify({ action: 'decide', conversation: convId, interactionId: 'int-42', decision: 'deny' }),
  });
  assert.equal(dConflict.status, 409);
  assert.equal(((await dConflict.json()) as { code?: string }).code, 'BOT_CONFLICT');

  // Quota exhaustion & model auth failure status codes (17-5).
  nextHostReply = { status: 429, body: { code: 'model_quota_exhausted', message: 'quota 0' } };
  const quotaRes = await fetch(hub.url + chatPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' },
    body: JSON.stringify({ action: 'send', conversation: convId, request: randomUUID(), text: 'hi' }),
  });
  assert.equal(quotaRes.status, 503);
  assert.equal(((await quotaRes.json()) as { code?: string }).code, 'BOT_MODEL_QUOTA_EXHAUSTED');

  nextHostReply = { status: 401, body: { code: 'model_auth_failed', message: 'invalid api key' } };
  const authFailRes = await fetch(hub.url + chatPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' },
    body: JSON.stringify({ action: 'send', conversation: convId, request: randomUUID(), text: 'hi' }),
  });
  assert.equal(authFailRes.status, 502);
  assert.equal(((await authFailRes.json()) as { code?: string }).code, 'BOT_MODEL_AUTH_FAILED');

  // WeCom channel: unbound returns CHANNEL_IDENTITY_UNBOUND (403); bound + attachment delivers to isolated workspace inbox + decide works.
  await hub.records.vault.put(identityProfileName, JSON.stringify({ tenant: 't1', application: 'app1', secret: 'id-sec' }));
  const chan = newChannel({ bot: 'bot-1', hub: hub.url + '/', secret: 'chan-sec' });
  await hub.records.vault.put(channelProfileName, JSON.stringify({ ...chan, enabled: true }));
  const unbound = await fetch(hub.url + '/api/bot-channel/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + chan.token, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'authorize', subject: 'unknown-wx' }),
  });
  assert.equal(unbound.status, 403);
  assert.equal(((await unbound.json()) as { code?: string }).code, 'CHANNEL_IDENTITY_UNBOUND');

  await hub.records.principals.bindExternalIdentity(alice.principal, identityIssuer('t1'), 'wx-alice');
  const attBytes = Buffer.from('wecom-attachment-content', 'utf8');
  const attSha = createHash('sha256').update(attBytes).digest('hex');
  const stageRes = await fetch(hub.url + `/api/bot-channel/v1/files/${attSha}`, {
    method: 'PUT',
    headers: {
      authorization: 'Bearer ' + chan.token,
      'bot-member-subject': Buffer.from('wx-alice', 'utf8').toString('base64url'),
      'content-length': String(attBytes.length),
    },
    body: attBytes,
  });
  assert.equal(stageRes.status, 200);

  const inboundRes = await fetch(hub.url + '/api/bot-channel/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + chan.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      action: 'inbound',
      subject: 'wx-alice',
      platformId: 'wx-msg-1',
      text: '请读取附件',
      files: [{ sha256: attSha, size: attBytes.length, name: 'spec.txt' }],
    }),
  });
  assert.equal(inboundRes.status, 200);
  const inboxEntries = await readdir(join(String(frame.workspace), 'inbox'));
  assert.ok(inboxEntries.some((name) => name.includes('spec.txt')));

  const wxDecide = await fetch(hub.url + '/api/bot-channel/v1', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + chan.token, 'content-type': 'application/json' },
    body: JSON.stringify({
      action: 'decide',
      subject: 'wx-alice',
      platformId: 'wx-msg-decide-1',
      conversation: convId,
      interactionId: 'int-wx-1',
      decision: 'allow_session',
    }),
  });
  assert.equal(wxDecide.status, 200);
});
