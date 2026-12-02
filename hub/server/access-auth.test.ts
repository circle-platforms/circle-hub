import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import * as accessAuth from './access-auth.ts';
import type { Principal, Principals } from '../records/api.ts';

const { authenticateAccessOnly, BOT_INSUFFICIENT_SCOPE_HEADER, canAccessBot, CONSOLE_SESSION_REFUSED } = accessAuth;
const admin: Principal = { id: 'usr_' + '0'.repeat(26), name: '合成', role: 'admin' };

function fakePair(authorization?: string) {
  const req = Object.assign(new EventEmitter(), {
    headers: authorization ? { authorization } : {},
    resume() {},
  }) as unknown as IncomingMessage;
  let status = 0;
  let body = '';
  const headers: Record<string, string> = {};
  const recordHeader = (name: string, value: unknown) => {
    headers[name.toLowerCase()] = Array.isArray(value) ? value.map(String).join(', ') : String(value);
  };
  const res = {
    setHeader(name: string, value: unknown) {
      recordHeader(name, value);
    },
    writeHead(code: number, maybeHeaders?: Record<string, unknown> | string, thirdHeaders?: Record<string, unknown>) {
      status = code;
      const map = typeof maybeHeaders === 'object' && maybeHeaders !== null ? maybeHeaders : thirdHeaders;
      if (map) for (const [name, value] of Object.entries(map)) recordHeader(name, value);
    },
    end(chunk?: string | Buffer) {
      body = chunk ? String(chunk) : '';
    },
  } as unknown as ServerResponse;
  return {
    req,
    res,
    result: () => ({ status, headers, json: body ? JSON.parse(body) : null }),
  };
}

test('authenticateAccessOnly refuses console sessions with the 无权限 sentence constant', async () => {
  assert.match(CONSOLE_SESSION_REFUSED, /^无权限：/);
  const principals = {
    authenticateAccessToken: async () => null,
    identify: async (authorization: string | null | undefined) =>
      authorization === 'Bearer console' ? { principal: admin, token_id: 'tok_c', client_id: null, scope: [] } : null,
    authenticate: async () => null,
  } as unknown as Principals;
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer console'), { ok: false, reason: 'console_session' });
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer missing'), { ok: false, reason: 'unauthenticated' });
  assert.deepEqual(await authenticateAccessOnly(principals, null), { ok: false, reason: 'unauthenticated' });
});

test('authenticateAccessOnly accepts an access token identity', async () => {
  const principals = {
    authenticateAccessToken: async (authorization: string | null | undefined) =>
      authorization === 'Bearer access' ? { principal: admin, token_id: 'tok_a', client_id: null, scope: [] } : null,
  } as unknown as Principals;
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer access'), {
    ok: true,
    principal: admin,
    token_id: 'tok_a',
    client_id: null,
    scope: [],
  });
});

test('requireAccessBearer is removed and requireDirectAccessBearer accepts direct and OAuth access tokens while returning BOT_UNAUTHENTICATED on 401 and BOT_CLIENT_FORBIDDEN on 403 for console sessions', async () => {
  assert.equal('requireAccessBearer' in accessAuth, false);
  const { requireDirectAccessBearer, botError } = accessAuth;
  assert.equal(typeof requireDirectAccessBearer, 'function');
  assert.equal(typeof botError, 'function');

  assert.equal(canAccessBot({ client_id: null, scope: [] }), true);
  assert.equal(canAccessBot({ client_id: 'cli_oauth_1', scope: ['bot'] }), true);
  assert.equal(canAccessBot({ client_id: 'cli_oauth_1', scope: [] }), true);

  const principals = {
    authenticateAccessToken: async (authorization: string | null | undefined) => {
      if (authorization === 'Bearer direct') return { principal: admin, token_id: 'tok_d', client_id: null, scope: [] };
      if (authorization === 'Bearer oauth') return { principal: admin, token_id: 'tok_o', client_id: 'cli_oauth_1', scope: [] };
      if (authorization === 'Bearer oauth-bot') return { principal: admin, token_id: 'tok_ob', client_id: 'cli_oauth_1', scope: ['bot'] };
      return null;
    },
    identify: async (authorization: string | null | undefined) =>
      authorization === 'Bearer console' ? { principal: admin, token_id: 'tok_c', client_id: null, scope: [] } : null,
  } as unknown as Principals;

  let gateEnabled = true;
  const botGate: accessAuth.BotGate = {
    enabled: async () => gateEnabled,
    disabledBody: () => botError('BOT_DISABLED', '机器人尚未启用', '请管理员在控制台「Bot 管理」页配置模型并启用当前成员后重试'),
  };

  const direct = fakePair('Bearer direct');
  assert.deepEqual(await requireDirectAccessBearer(direct.req, direct.res, principals, botGate), admin);

  const oauthBot = fakePair('Bearer oauth-bot');
  assert.deepEqual(await requireDirectAccessBearer(oauthBot.req, oauthBot.res, principals, botGate), admin);

  const oauth = fakePair('Bearer oauth');
  assert.deepEqual(await requireDirectAccessBearer(oauth.req, oauth.res, principals, botGate), admin);
  assert.equal(BOT_INSUFFICIENT_SCOPE_HEADER, 'Bearer error="insufficient_scope", scope="bot"');

  const consoleTok = fakePair('Bearer console');
  assert.equal(await requireDirectAccessBearer(consoleTok.req, consoleTok.res, principals, botGate), null);
  assert.equal(consoleTok.result().status, 403);
  assert.equal(consoleTok.result().headers['www-authenticate'], undefined);
  assert.equal(consoleTok.result().json.code, 'BOT_CLIENT_FORBIDDEN');
  assert.equal(consoleTok.result().json.message, CONSOLE_SESSION_REFUSED);

  const missing = fakePair();
  assert.equal(await requireDirectAccessBearer(missing.req, missing.res, principals, botGate), null);
  assert.equal(missing.result().status, 401);
  assert.equal(missing.result().json.code, 'BOT_UNAUTHENTICATED');
  assert.match(missing.result().json.message, /^无权限：/);
  assert.ok(!String(missing.result().json.message).includes('个人助手'));

  gateEnabled = false;

  const disabledDirect = fakePair('Bearer direct');
  assert.deepEqual(await requireDirectAccessBearer(disabledDirect.req, disabledDirect.res, principals, botGate), admin);

  const disabledOAuthBot = fakePair('Bearer oauth-bot');
  assert.deepEqual(await requireDirectAccessBearer(disabledOAuthBot.req, disabledOAuthBot.res, principals, botGate), admin);

  const disabledConsole = fakePair('Bearer console');
  assert.equal(await requireDirectAccessBearer(disabledConsole.req, disabledConsole.res, principals, botGate), null);
  assert.equal(disabledConsole.result().status, 403);
  assert.equal(disabledConsole.result().headers['www-authenticate'], undefined);
  assert.equal(disabledConsole.result().json.code, 'BOT_CLIENT_FORBIDDEN');
  assert.equal(disabledConsole.result().json.message, CONSOLE_SESSION_REFUSED);

  const disabledMissing = fakePair();
  assert.equal(await requireDirectAccessBearer(disabledMissing.req, disabledMissing.res, principals, botGate), null);
  assert.equal(disabledMissing.result().status, 401);
  assert.equal(disabledMissing.result().headers['www-authenticate'], 'Bearer');
  assert.equal(disabledMissing.result().json.code, 'BOT_UNAUTHENTICATED');

  const disabledOAuth = fakePair('Bearer oauth');
  assert.deepEqual(await requireDirectAccessBearer(disabledOAuth.req, disabledOAuth.res, principals, botGate), admin);

  // F2: botError default fallback and situational override behavior
  const defaultErr = botError('BOT_DISABLED');
  assert.equal(defaultErr.code, 'BOT_DISABLED');
  assert.match(defaultErr.message, /^暂时不可用：/);
  assert.match(defaultErr.message, /Bot 管理/);

  const factOnlyErr = botError('BOT_DISABLED', '自定义事实');
  assert.match(factOnlyErr.message, /^暂时不可用：自定义事实。/);

  const customNextErr = botError('BOT_CLIENT_FORBIDDEN', '缺少有效来源', '请核对请求来源后重试');
  assert.equal(customNextErr.message, '无权限：缺少有效来源。请核对请求来源后重试。');
});

// R01 R[16]: the token a start_run answer hands the model is accepted where the model acts as the member and refused elsewhere.
const handedToModel = async (authorization: string | null | undefined) =>
  authorization === 'Bearer model'
    ? { principal: admin, token_id: 'tok_m', client_id: 'cli_' + '1'.repeat(26), scope: [], model: true }
    : authorization === 'Bearer access'
      ? { principal: admin, token_id: 'tok_a', client_id: null, scope: [], model: false }
      : null;

test('authenticateAccessOnly refuses a token handed to the model unless the route says it takes one', async () => {
  const principals = { authenticateAccessToken: handedToModel, identify: async () => null } as unknown as Principals;
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer model'), { ok: false, reason: 'model_token' });
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer model', {}), { ok: false, reason: 'model_token' });
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer model', accessAuth.ACCEPT_MODEL_TOKEN), {
    ok: true,
    principal: admin,
    token_id: 'tok_m',
    client_id: 'cli_' + '1'.repeat(26),
    scope: [],
    model: true,
  });
  // An ordinary access token is the same either way, and a token nobody knows stays unauthenticated.
  const ordinary = { ok: true, principal: admin, token_id: 'tok_a', client_id: null, scope: [] };
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer access'), ordinary);
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer access', accessAuth.ACCEPT_MODEL_TOKEN), ordinary);
  assert.deepEqual(await authenticateAccessOnly(principals, 'Bearer unknown', accessAuth.ACCEPT_MODEL_TOKEN), { ok: false, reason: 'unauthenticated' });
});

test('the bot interfaces refuse a token handed to the model with the 403 a console session gets and say what the token is for', async () => {
  const { requireDirectAccessBearer, requireMemberAccessBearer, botError } = accessAuth;
  const principals = { authenticateAccessToken: handedToModel, identify: async () => null } as unknown as Principals;
  const botGate: accessAuth.BotGate = { enabled: async () => true, disabledBody: () => botError('BOT_DISABLED') };
  assert.match(accessAuth.MODEL_TOKEN_REFUSED, /^无权限：发给模型的短期令牌只用于一次运行的工具和本地工具，不能用于此入口。.+。$/);
  assert.equal(accessAuth.MODEL_TOKEN_REFUSED.includes('Bearer'), false);
  for (const require of [
    (pair: ReturnType<typeof fakePair>) => requireDirectAccessBearer(pair.req, pair.res, principals, botGate),
    (pair: ReturnType<typeof fakePair>) => requireMemberAccessBearer(pair.req, pair.res, principals),
  ]) {
    const model = fakePair('Bearer model');
    assert.equal(await require(model), null);
    assert.equal(model.result().status, 403);
    assert.equal(model.result().headers['www-authenticate'], undefined);
    assert.equal(model.result().json.code, 'BOT_CLIENT_FORBIDDEN');
    assert.equal(model.result().json.message, accessAuth.MODEL_TOKEN_REFUSED);
    assert.equal(/tok_m|Bearer model/.test(JSON.stringify(model.result().json)), false, 'neither the token nor its id is repeated');
    const ordinary = fakePair('Bearer access');
    assert.deepEqual(await require(ordinary), admin);
    assert.equal(ordinary.result().status, 0, 'nothing was sent to an ordinary access token');
  }
});
