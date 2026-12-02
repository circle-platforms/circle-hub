// R01 R[16]: the token a start_run answer hands the model is the member's own, for the tools of a run and the files they name. It is
// accepted where the model acts as the member or fetches what its tools need (/mcp, /components/<id>/mcp, /local-tools, /run-export)
// and refused at every other route, before any body is read and before any effect, the way a console session's token is. The routes are
// listed here from the code's own tables; a file that puts an access token to a new route has to be listed before this test passes.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { PERSONAL_SYNC_CAPABILITY_ROUTES, PERSONAL_SYNC_HTTP_ROUTES } from '../../contracts/src/sync.ts';
import { requestHttp } from '../../tests/acceptance/support/console.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { botFilesPath } from './bot-files.ts';
import { botMemberSecretsPath, botSessionSharesPath, botSessionsPath } from './bot-sync.ts';
import { chatPath } from './personal-bot.ts';
import { createTestHub, type TestHub, type TestUser } from './testing-real.ts';

const options = { repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false };
const SHA = 'a'.repeat(64);
const RUN = 'run_' + '0'.repeat(26);
/** What the refusal says: the token is for the tools of a run and their local tools, and this is not one of them. */
const SAYS = /发给模型的短期令牌只用于一次运行的工具和本地工具，不能用于此入口/;

interface Route {
  name: string;
  method: string;
  path: string;
  body?: unknown;
}
/** The interfaces of the member himself: bot conversation, files, sessions and saved secrets. */
const BOT_ROUTES: Route[] = [
  { name: 'GET sessions', method: 'GET', path: botSessionsPath },
  { name: 'PUT sessions', method: 'PUT', path: botSessionsPath, body: {} },
  { name: 'GET one session', method: 'GET', path: botSessionsPath + '/synthetic-session' },
  { name: 'DELETE one session', method: 'DELETE', path: botSessionsPath + '/synthetic-session' },
  { name: 'GET shares', method: 'GET', path: botSessionSharesPath },
  { name: 'POST shares', method: 'POST', path: botSessionSharesPath, body: {} },
  { name: 'GET one share', method: 'GET', path: botSessionSharesPath + '/synthetic-share' },
  { name: 'DELETE one share', method: 'DELETE', path: botSessionSharesPath + '/synthetic-share' },
  { name: 'GET member secrets', method: 'GET', path: botMemberSecretsPath },
  { name: 'PUT one member secret', method: 'PUT', path: botMemberSecretsPath + '/SYNTHETIC_SECRET', body: {} },
  { name: 'DELETE one member secret', method: 'DELETE', path: botMemberSecretsPath + '/SYNTHETIC_SECRET' },
  { name: 'POST the conversation (send)', method: 'POST', path: chatPath, body: { action: 'send', text: '合成消息' } },
  { name: 'POST the conversation (decide)', method: 'POST', path: chatPath, body: { action: 'decide' } },
  { name: 'GET a file', method: 'GET', path: botFilesPath + SHA },
  { name: 'PUT a file', method: 'PUT', path: botFilesPath + SHA, body: {} },
];
/** The personal sync API, from the contract's own route tables. */
const SYNC_ROUTES: Route[] = Object.entries({ ...PERSONAL_SYNC_HTTP_ROUTES, ...PERSONAL_SYNC_CAPABILITY_ROUTES }).map(([name, route]) => ({
  name: 'sync ' + name,
  method: route.method,
  path: route.path.replace('{id}', 'synthetic-id'),
  ...(route.method === 'GET' ? {} : { body: {} }),
}));

let postgres: TemporaryPostgres;
let hub: TestHub;
let member: TestUser;
let modelToken: string;
before(async () => {
  postgres = await startPostgres();
  hub = await createTestHub({ postgres, ...options });
  member = await hub.createUser('合成模型令牌成员');
  modelToken = (await hub.records.principals.issueModelToken!(member.principal, null)).token;
});
after(async () => {
  await hub?.close();
  await postgres?.stop();
});

async function send(token: string | null, route: Route, rawBody?: string): Promise<{ status: number; headers: Record<string, unknown>; body: string; json: Record<string, unknown> | null }> {
  const body = rawBody ?? (route.body === undefined ? undefined : JSON.stringify(route.body));
  const reply = await requestHttp(hub.port, route.path, {
    method: route.method,
    headers: { ...(token === null ? {} : { authorization: 'Bearer ' + token }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body }),
  });
  let json: Record<string, unknown> | null = null;
  try {
    json = reply.body === '' ? null : (JSON.parse(reply.body) as Record<string, unknown>);
  } catch {
    // an answer that is not JSON has no members to read
  }
  return { ...reply, json };
}

const syncAudits = async (): Promise<number> => (await hub.records.store.findMany({ kind: 'action', key: 'personal.sync.http.by', values: [member.user.id] })).length;

test('every interface of the member himself refuses the token handed to the model, before a body is read and before any effect, and still takes his own token', async () => {
  const audits = await syncAudits();
  for (const route of [...BOT_ROUTES, ...SYNC_ROUTES]) {
    const sync = route.path.startsWith('/api/sync/');
    for (const body of [undefined, '{"not json']) {
      const refused = await send(modelToken, route, route.body === undefined ? undefined : body);
      assert.equal(refused.status, sync ? 401 : 403, route.name + ': ' + refused.body);
      assert.equal(refused.json?.code, sync ? 'SOURCE_UNAVAILABLE' : 'BOT_CLIENT_FORBIDDEN', route.name);
      assert.match(String(sync ? refused.json?.detail : refused.json?.message), SAYS, route.name);
      assert.match(String(sync ? refused.json?.detail : refused.json?.message), /^无权限：.+。.+。$/, route.name);
      assert.equal(refused.headers['www-authenticate'], sync ? 'Bearer' : undefined, route.name);
      assert.equal(refused.body.includes(modelToken), false, route.name + ': the answer repeats no token');
    }
  }
  assert.equal(await syncAudits(), audits, 'a refused request leaves no audit record of the sync API');
  for (const route of [...BOT_ROUTES, ...SYNC_ROUTES]) {
    const taken = await send(member.token, route);
    const refusal = taken.status === 401 || (taken.status === 403 && taken.json?.code === 'BOT_CLIENT_FORBIDDEN');
    assert.equal(refusal, false, route.name + ' refused his own token: ' + taken.status + ' ' + taken.body);
  }
  assert.ok((await syncAudits()) > audits, 'his own token reached the sync API');
  assert.equal((await send(member.token, BOT_ROUTES[0]!)).status, 200);
  assert.equal((await send(member.token, SYNC_ROUTES[0]!)).status, 200);
});

test('the token handed to the model reaches the four routes the model acts through, exactly as his own token does', async () => {
  const list = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const rpcHeaders = (token: string) => ({ authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' });
  for (const token of [member.token, modelToken]) {
    const mcp = await requestHttp(hub.port, '/mcp', { method: 'POST', headers: rpcHeaders(token), body: list });
    assert.equal(mcp.status, 200, mcp.body);
    assert.equal((JSON.parse(mcp.body) as { result: { tools: unknown[] } }).result.tools.length, 6);
    const component = hub.deps.components?.[0];
    assert.ok(component, 'the assembly hosts a component');
    const hosted = await requestHttp(hub.port, '/components/' + component.id + '/mcp', { method: 'POST', headers: rpcHeaders(token), body: list });
    assert.equal(hosted.status, 200, hosted.body);
    assert.ok((JSON.parse(hosted.body) as { result: { tools: unknown[] } }).result.tools.length > 0);
  }
  for (const path of ['/local-tools/synthetic-absent@1.0.0', '/run-export/' + RUN]) {
    const own = await requestHttp(hub.port, path, { headers: { authorization: 'Bearer ' + member.token } });
    const handed = await requestHttp(hub.port, path, { headers: { authorization: 'Bearer ' + modelToken } });
    assert.equal(own.status, 404, path);
    assert.equal(handed.status, own.status, path);
    assert.equal(handed.body, own.body, path);
    assert.equal((await requestHttp(hub.port, path)).status, 401, path + ': without a token it is not a 404');
  }
});

test('every file of hub/server that puts an access token to a route is listed with what it does with the token handed to the model', async () => {
  const ACCEPTS = ['local-tools.ts', 'mcp.ts', 'run-export.ts'];
  const THROUGH_MCP = ['components.ts'];
  const REFUSES = ['bot-files.ts', 'bot-sync.ts', 'personal-bot.ts', 'personal-sync.ts'];
  const directory = new URL('./', import.meta.url);
  const sources = new Map<string, string>();
  for (const name of await readdir(directory)) {
    if (name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'access-auth.ts') sources.set(name, await readFile(new URL(name, directory), 'utf8'));
  }
  const using = (pattern: RegExp): string[] => [...sources].filter(([, text]) => pattern.test(text)).map(([name]) => name).sort();
  assert.deepEqual(
    using(/\b(?:authenticateAccessOnly|authenticateAccessToken|requireDirectAccessBearer|requireMemberAccessBearer|authenticateCaller)\b/),
    [...ACCEPTS, ...THROUGH_MCP, ...REFUSES].sort(),
    'a route that authenticates an access token is new: decide here whether the model\'s token may call it (access-auth.ts), then list it',
  );
  assert.deepEqual(using(/\bACCEPT_MODEL_TOKEN\b/), ACCEPTS, 'only these routes name the token handed to the model as one they take');
  assert.deepEqual(using(/\bauthenticateAccessToken\b/), [], 'the access-token lookup of the records is called from access-auth.ts alone');
});
