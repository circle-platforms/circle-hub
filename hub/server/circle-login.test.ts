import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { formatCallError } from '../../contracts/generated/protocol.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { createTestServer, type TestServer } from './testing.ts';
import { CIRCLE_LOGIN_PATH } from './circle-login.ts';

let postgres: TemporaryPostgres;
let server: TestServer;
let clock = Date.parse('2026-11-27T08:00:00.000Z');

before(async () => {
  postgres = await startPostgres();
  server = await createTestServer({ postgres, now: () => new Date(clock) });
});

after(async () => {
  try {
    await server?.close();
  } finally {
    await postgres?.stop();
  }
});

interface HttpReply {
  status: number;
  text: string;
  json: Record<string, unknown> | null;
  headers: Record<string, string | string[] | undefined>;
}

function sendRaw(
  path: string,
  options: { method?: string; body?: string; contentType?: string; headers?: Record<string, string> } = {},
): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, server.url),
      {
        method: options.method ?? 'POST',
        headers: {
          ...(options.contentType === undefined ? {} : { 'content-type': options.contentType }),
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> | null = null;
          try {
            json = JSON.parse(text) as Record<string, unknown>;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode ?? 0, text, json, headers: res.headers });
        });
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

function postLogin(payload: unknown, headers: Record<string, string> = {}): Promise<HttpReply> {
  return sendRaw(CIRCLE_LOGIN_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    headers,
  });
}

async function consolePostLogin(username: string, password: string): Promise<number> {
  const page = await sendRaw('/console/login', { method: 'GET' });
  const setCookies = (page.headers['set-cookie'] as string[] | undefined) ?? [];
  const loginCookie = setCookies.find((c) => c.startsWith('circle_hub_login='))?.split(';')[0] ?? '';
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.text)?.[1] ?? '';
  const reply = await sendRaw('/console/login', {
    method: 'POST',
    contentType: 'application/x-www-form-urlencoded',
    headers: { cookie: loginCookie, origin: server.url },
    body: new URLSearchParams({ username, password, csrf }).toString(),
  });
  return reply.status;
}

function advancePastRateWindow(): void {
  clock += 16 * 60 * 1000;
}

test('POST /api/circle-login/v1 validates method, same-origin, media type, JSON shape, and labels', async () => {
  advancePastRateWindow();
  assert.equal((await sendRaw(CIRCLE_LOGIN_PATH, { method: 'GET' })).status, 405);
  assert.equal((await postLogin({ username: 'a', password: 'b' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await postLogin({ username: 'a', password: 'b' }, { origin: 'http://127.0.0.1:65432' })).status, 403);
  assert.equal((await postLogin({ username: 'a', password: 'b' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal(
    (await sendRaw(CIRCLE_LOGIN_PATH, { method: 'POST', contentType: 'text/plain', body: '{}' })).status,
    415,
  );
  assert.equal((await postLogin('{not-json')).status, 400);
  assert.equal((await postLogin(['not', 'an', 'object'])).status, 400);
  assert.equal((await postLogin({ username: 'only-user' })).status, 400);
  assert.equal((await postLogin({ username: 'a', password: 'b', label: 123 })).status, 400);
  assert.equal((await postLogin({ username: 'a', password: 'b', label: 'bad\nlabel' })).status, 400);
  assert.equal((await postLogin({ username: 'a', password: 'b', label: 'x'.repeat(101) })).status, 400);
});

test('POST /api/circle-login/v1 issues a plugin_login member token on changed password, works on MCP, never stores passwords, and rejects initial passwords with 403', async () => {
  advancePastRateWindow();
  const initialPassword = 'Synthetic-initial-pw-71!';
  const userPassword = 'Synthetic-member-password-71!';
  const user = await server.records.principals.createUser(server.admin.principal, '合成插件成员', 'user', {
    password: initialPassword,
    mustChange: true,
  });

  const beforeChange = await postLogin({ username: user.name, password: initialPassword, label: 'Circle Laptop' });
  assert.equal(beforeChange.status, 403);
  assert.deepEqual(beforeChange.json?.error, 'must_change_password');
  assert.equal(beforeChange.json?.must_change_password, true);
  assert.equal((await server.records.principals.tokens(user.id)).length, 0, 'no token is issued on must_change_password');

  assert.equal(await server.records.principals.changePassword({ id: user.id, name: user.name, role: user.role }, initialPassword, userPassword), true);
  const logsBefore = server.logs.length;
  const ok = await postLogin({ username: user.name, password: userPassword, label: '  Circle MacBook  ' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(typeof ok.json?.token, 'string');
  assert.match(String(ok.json?.token), /^[A-Za-z0-9_-]{43}$/);
  assert.match(String(ok.json?.token_id), /^tok_[0-9a-z]{26}$/);
  assert.equal(ok.json?.username, user.name);
  assert.equal(ok.json?.user_id, user.id);
  assert.equal(ok.json?.expires_at, null);

  const tokens = await server.records.principals.tokens(user.id);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].id, ok.json?.token_id);
  assert.equal(tokens[0].label, 'Circle MacBook');
  assert.equal(tokens[0].client, null);
  assert.deepEqual(tokens[0].scope, []);

  const auth = await server.records.principals.authenticateAccessToken?.(`Bearer ${String(ok.json?.token)}`);
  assert.equal(auth?.principal.id, user.id);
  assert.equal(auth?.client_id, null);
  assert.deepEqual(auth?.scope, []);
  const mcpClient = await server.client(String(ok.json?.token));
  try {
    const tools = await mcpClient.listTools();
    assert.ok(tools.tools.some((t) => t.name === 'list_task_packs'));
  } finally {
    await mcpClient.close();
  }

  const issuance = await server.records.store.getByKey('token_issuance', `${String(ok.json?.token_id)}:issue`);
  assert.ok(issuance);
  const bodyText = JSON.stringify(issuance.body);
  assert.equal(bodyText.includes(userPassword), false);
  assert.equal(bodyText.includes(String(ok.json?.token)), false);
  assert.equal(bodyText.includes(createHash('sha256').update(userPassword).digest('hex')), false);
  assert.equal(server.logs.slice(logsBefore).some((line) => line.includes(userPassword)), false);

  const noLabel = await postLogin({ username: user.name, password: userPassword });
  assert.equal(noLabel.status, 200);
  assert.equal((await server.records.principals.tokens(user.id)).length, 2);
});

test('POST /api/circle-login/v1 distinguishes disabled exact password match with 403, keeps 401 otherwise, and preserves rate limits on disabled accounts', async () => {
  advancePastRateWindow();
  const password = 'Synthetic-disabled-pw-82!';
  const disabledUser = await server.records.principals.createUser(server.admin.principal, '合成停用插件成员', 'user', {
    password,
    mustChange: false,
  });
  await server.records.principals.setDisabled(server.admin.principal, disabledUser.id, true);

  const wrongPassDisabled = await postLogin({ username: disabledUser.name, password: 'wrong-password-123' });
  assert.equal(wrongPassDisabled.status, 401);
  assert.equal(wrongPassDisabled.json?.error, 'invalid_credentials');

  const exactDisabled = await postLogin({ username: disabledUser.name, password });
  assert.equal(exactDisabled.status, 403);
  assert.equal(exactDisabled.json?.error, 'account_disabled');
  assert.equal(exactDisabled.json?.message, formatCallError('permission_denied', '这个账号已停用', '请联系管理员'));
  assert.equal((await server.records.principals.tokens(disabledUser.id)).length, 0);

  // Disabled account does NOT clear attempts even when the password matches.
  for (let i = 0; i < 3; i++) {
    assert.equal((await postLogin({ username: disabledUser.name, password })).status, 403);
  }
  const throttled = await postLogin({ username: disabledUser.name, password });
  assert.equal(throttled.status, 429);
  assert.equal(throttled.json?.error, 'rate_limited');

  assert.equal((await postLogin({ username: '不存在的成员', password })).status, 401);
  const noPwUser = await server.records.principals.createUser(server.admin.principal, '合成无密码成员', 'user');
  assert.equal((await postLogin({ username: noPwUser.name, password })).status, 401);

  const deletedUser = await server.records.principals.createUser(server.admin.principal, '合成已删除成员', 'user', {
    password,
    mustChange: false,
  });
  const preview = await server.records.memberDeletions!.preview(server.admin.principal, deletedUser.id);
  await server.records.memberDeletions!.prepare(server.admin.principal, { ...preview, operation_id: randomUUID() });
  const deletedReply = await postLogin({ username: deletedUser.name, password });
  assert.equal(deletedReply.status, 401);
  assert.equal(deletedReply.json?.error, 'invalid_credentials');
});

test('POST /api/circle-login/v1 shares per-account and per-peer rate limiters with /console/login', async () => {
  advancePastRateWindow();
  const password = 'Synthetic-ratelimit-pw-93!';
  const user = await server.records.principals.createUser(server.admin.principal, '合成共享限流成员', 'user', {
    password,
    mustChange: false,
  });

  // 3 failures via /api/circle-login/v1 + 2 via /console/login exhaust the shared 5-attempt window.
  for (let i = 0; i < 3; i++) {
    assert.equal((await postLogin({ username: user.name, password: 'bad-password-1' })).status, 401);
  }
  for (let i = 0; i < 2; i++) {
    assert.equal(await consolePostLogin(user.name, 'bad-password-2'), 401);
  }
  const apiBlocked = await postLogin({ username: user.name, password });
  assert.equal(apiBlocked.status, 429);
  assert.equal(apiBlocked.json?.error, 'rate_limited');
  assert.equal(await consolePostLogin(user.name, password), 429);

  // Reset window, do 4 failures, then succeed via /api/circle-login/v1 to clear the shared counter.
  advancePastRateWindow();
  for (let i = 0; i < 4; i++) {
    assert.equal((await postLogin({ username: user.name, password: 'bad-password-3' })).status, 401);
  }
  assert.equal((await postLogin({ username: user.name, password })).status, 200);
  // 5 fresh failures start from 0 again.
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin({ username: user.name, password: 'bad-password-4' })).status, 401);
  }
  assert.equal((await postLogin({ username: user.name, password })).status, 429);

  // A sign-in on the web page clears the counter as well: four failures, a success, and five more tries before the limit.
  advancePastRateWindow();
  for (let i = 0; i < 4; i++) assert.equal(await consolePostLogin(user.name, 'bad-password-6'), 401);
  assert.equal(await consolePostLogin(user.name, password), 303);
  for (let i = 0; i < 5; i++) assert.equal(await consolePostLogin(user.name, 'bad-password-7'), 401);
  assert.equal(await consolePostLogin(user.name, password), 429);

  // Exhaust shared peer limiter (50 attempts/window) across different usernames and confirm /console/login hits 429 too.
  advancePastRateWindow();
  for (let batch = 0; batch < 5; batch++) {
    const failed = await Promise.all(Array.from({ length: 10 }, (_, i) => postLogin({ username: `合成同伴测试-${batch * 10 + i}`, password: 'bad-password-5' })));
    assert.deepEqual(failed.map((reply) => reply.status), Array(10).fill(401));
  }
  const peerLimitedApi = await postLogin({ username: user.name, password });
  assert.equal(peerLimitedApi.status, 429);
  assert.equal(peerLimitedApi.json?.error, 'rate_limited');
  assert.equal(await consolePostLogin(user.name, password), 429);
});

test('password change and admin reset revoke plugin_login and console_session tokens while keeping non-plugin tokens alive', async () => {
  advancePastRateWindow();
  const firstPassword = 'Synthetic-rotate-pw-11!';
  const secondPassword = 'Synthetic-rotate-pw-22!';
  const user = await server.records.principals.createUser(server.admin.principal, '合成改密吊销成员', 'user', {
    password: firstPassword,
    mustChange: false,
  });
  const client = await server.records.principals.registerClient('合成客户端', ['http://127.0.0.1:43123/callback']);
  const adminIssued = await server.records.principals.issueToken(server.admin.principal, user.id, '管理员签发');
  const oauthIssued = await server.records.principals.issueToken(
    { id: user.id, name: user.name, role: user.role },
    user.id,
    client.name,
    client.id,
  );
  const verified = await server.records.principals.verifyPassword(user.name, firstPassword);
  assert.ok(verified);
  const consoleSess = await server.records.principals.openConsoleSession(user.id, verified.revision);
  assert.ok(consoleSess);
  const plugin1 = await postLogin({ username: user.name, password: firstPassword, label: 'Circle A' });
  assert.equal(plugin1.status, 200);
  const plugin1Token = String(plugin1.json?.token);
  const plugin1Id = String(plugin1.json?.token_id);

  assert.equal(
    await server.records.principals.changePassword({ id: user.id, name: user.name, role: user.role }, firstPassword, secondPassword),
    true,
  );
  assert.equal(await server.records.principals.authenticate(`Bearer ${plugin1Token}`), null);
  assert.equal(await server.records.principals.authenticate(`Bearer ${consoleSess.token}`), null);
  assert.equal((await server.records.principals.authenticate(`Bearer ${adminIssued.token}`))?.id, user.id);
  assert.equal((await server.records.principals.authenticate(`Bearer ${oauthIssued.token}`))?.id, user.id);
  const plugin1Revoke = await server.records.store.getByKey('token_issuance', `${plugin1Id}:revoke`);
  assert.ok(plugin1Revoke);

  const plugin2 = await postLogin({ username: user.name, password: secondPassword, label: 'Circle B' });
  assert.equal(plugin2.status, 200);
  const plugin2Token = String(plugin2.json?.token);
  const plugin2Id = String(plugin2.json?.token_id);

  const resetPw = await server.records.principals.resetPassword(server.admin.principal, user.id);
  assert.equal(await server.records.principals.authenticate(`Bearer ${plugin2Token}`), null);
  assert.equal((await server.records.principals.authenticate(`Bearer ${adminIssued.token}`))?.id, user.id);
  assert.equal((await server.records.principals.authenticate(`Bearer ${oauthIssued.token}`))?.id, user.id);
  const plugin2Revoke = await server.records.store.getByKey('token_issuance', `${plugin2Id}:revoke`);
  assert.ok(plugin2Revoke);

  // After admin reset, initial password is back in must_change_password state until changed on the console.
  const resetLogin = await postLogin({ username: user.name, password: resetPw });
  assert.equal(resetLogin.status, 403);
  assert.equal(resetLogin.json?.error, 'must_change_password');
  assert.equal(resetLogin.json?.must_change_password, true);
});
