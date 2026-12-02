// The generic host of the components a Hub hosts in its own process (D06 R[8]), over real HTTP on a temporary PostgreSQL. The
// components here are synthetic MCP servers; the host names none of them. What is checked is what the Hub does for every request
// before and after a component answers: who is calling, the one 401 challenge of /mcp, the call log, the bounds of the body, the
// Host and Origin checks, what a component's failure shows the caller, the draining at stop, and the discovery document.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { KnowledgeSyncDiscovery } from '../../contracts/src/sync.ts';
import type { HostedComponent } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { requestHttp } from '../../tests/acceptance/support/console.ts';
import { CONSOLE_SESSION_REFUSED } from './access-auth.ts';
import { createApp } from './app.ts';
import { clientTokenFor } from './model-token.ts';
import { hostedComponents } from './components.ts';
import { SYNTHETIC_CONSOLE_PASSWORD, createTestServer, type TestServer } from './testing.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const SIX = ['get_nodes', 'list_task_packs', 'resolve_reference', 'start_run', 'submit_result', 'upload_file'];

/** A synthetic component: four tools, and a record of the callers it was asked to build a server for. */
function fakeComponent(id = 'fake-one', control: { gate?: Promise<void>; entered?: () => void; refuseToBuild?: boolean } = {}): HostedComponent & { built: Principal[] } {
  const built: Principal[] = [];
  return {
    id,
    title: '合成组件 ' + id,
    built,
    async serverFor(caller) {
      if (control.refuseToBuild) throw new Error('synthetic failure while building: secret-detail-of-the-build');
      built.push(caller);
      const server = new Server({ name: id, version: '1.0.0' }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: ['whoami', 'refuse', 'explode', 'slow'].map((name) => ({ name, description: 'synthetic ' + name, inputSchema: { type: 'object' as const, additionalProperties: true } })),
      }));
      server.setRequestHandler(CallToolRequestSchema, async (request) => {
        const args = (request.params.arguments ?? {}) as Record<string, unknown>;
        if (request.params.name === 'whoami') {
          return { content: [{ type: 'text', text: 'caller ' + caller.id }], structuredContent: { caller: caller.id, name: caller.name, role: caller.role, claimed: args.caller ?? null } };
        }
        if (request.params.name === 'refuse') {
          return { isError: true, content: [{ type: 'text', text: '无权限：合成的拒绝，请联系管理员。' }], structuredContent: { ok: false, code: 'permission_denied' } };
        }
        if (request.params.name === 'explode') throw new Error('synthetic failure in a tool: secret-detail-of-the-tool');
        if (request.params.name === 'slow') {
          control.entered?.();
          await control.gate;
          return { content: [{ type: 'text', text: 'finished' }] };
        }
        throw new Error('no such tool');
      });
      return server;
    },
  };
}

async function open(components: readonly HostedComponent[], options: { limits?: { maxRequestBytes: number } } = {}): Promise<TestServer> {
  const server = await createTestServer({ postgres, ...options });
  // The app reads the components when a request comes, so a server created over the fakes can be given them now.
  server.deps.components = components;
  return server;
}

const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '0' } } };
const headersOf = (token: string | undefined, extra: Record<string, string> = {}): Record<string, string> => ({
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  ...(token === undefined ? {} : { authorization: 'Bearer ' + token }),
  ...extra,
});
const post = (server: TestServer, path: string, token: string | undefined, body: unknown, extra: Record<string, string> = {}) =>
  requestHttp(server.port, path, { method: 'POST', headers: headersOf(token, extra), body: typeof body === 'string' ? body : JSON.stringify(body) });
const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const endpoint = (id = 'fake-one') => '/components/' + id + '/mcp';

async function connect(server: TestServer, token: string, path = endpoint()): Promise<Client> {
  const client = new Client({ name: 'synthetic-circle', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url + path), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
  return client;
}

const linesOf = async (server: TestServer, userId: string) => (await server.records.callLog.query(server.admin.principal, { userId, limit: 100, newestFirst: false })).items;

describe('a hosted component answers at /components/<id>/mcp as the member who calls', () => {
  test('a member with his own token lists the component\'s tools and calls them; /mcp still lists exactly its six and none of the component\'s', async (t) => {
    const fake = fakeComponent();
    const server = await open([fake]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员甲');
    const component = await connect(server, member.token);
    t.after(() => component.close());
    assert.deepEqual((await component.listTools()).tools.map((tool) => tool.name).sort(), ['explode', 'refuse', 'slow', 'whoami']);
    const hub = await server.client(member.token);
    t.after(() => hub.close());
    assert.deepEqual((await hub.listTools()).tools.map((tool) => tool.name).sort(), SIX, 'the Hub\'s own endpoint keeps exactly its six tools');
    const said = await component.callTool({ name: 'whoami', arguments: {} });
    assert.equal(said.isError, undefined);
    assert.deepEqual(said.structuredContent, { caller: member.user.id, name: member.user.name, role: 'user', claimed: null });
    assert.equal(fake.built.every((caller) => caller.id === member.user.id), true, 'every server was built for the member the token stands for');
    // A component's tool is not one of the Hub's: /mcp does not know it.
    await assert.rejects(hub.call('whoami', {}), /没有这个工具/, 'a component\'s tool is not one of the Hub\'s');
  });

  test('who calls is the token\'s member, never an argument: a caller named in an argument changes nothing, for a member and for an administrator', async (t) => {
    const fake = fakeComponent();
    const server = await open([fake]);
    t.after(() => server.close());
    const [mine, other] = [await server.createUser('合成成员乙'), await server.createUser('合成成员丙')];
    const component = await connect(server, mine.token);
    t.after(() => component.close());
    const claimed = { user_id: other.user.id, display_name: other.user.name };
    const said = await component.callTool({ name: 'whoami', arguments: { caller: claimed } });
    assert.equal((said.structuredContent as { caller: string }).caller, mine.user.id);
    assert.deepEqual((said.structuredContent as { claimed: unknown }).claimed, claimed, 'the claim is the component\'s to refuse; the host builds the server for the token\'s member only');
    assert.ok(fake.built.length > 0);
    assert.equal(fake.built.every((caller) => caller.id === mine.user.id), true, 'no server was ever built for the member the argument named');
    const admin = await connect(server, server.admin.token);
    t.after(() => admin.close());
    const asAdmin = await admin.callTool({ name: 'whoami', arguments: { caller: { user_id: mine.user.id } } });
    assert.equal((asAdmin.structuredContent as { caller: string; role: string }).caller, server.admin.user.id);
    assert.equal((asAdmin.structuredContent as { role: string }).role, 'admin');
  });
});

describe('the authentication is the one of /mcp', () => {
  test('no token, a token that does not work, and a console session\'s token get what /mcp gives: the same 401 challenge and the same refusal', async (t) => {
    const server = await open([fakeComponent()]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员丁');
    const session = await server.records.principals.openConsoleSession(member.user.id, (await server.records.principals.verifyPassword(member.user.name, SYNTHETIC_CONSOLE_PASSWORD))!.revision);
    assert.ok(session);
    for (const [label, token] of [['no token', undefined], ['a made-up token', 'chub_not-a-token-of-this-hub'], ['a console session token', session.token]] as const) {
      const hub = await post(server, '/mcp', token, initialize);
      const component = await post(server, endpoint(), token, initialize);
      assert.equal(component.status, hub.status, label);
      assert.equal(component.headers['www-authenticate'], hub.headers['www-authenticate'], label);
      assert.deepEqual(JSON.parse(component.body), JSON.parse(hub.body), label);
    }
    const missing = await post(server, endpoint(), undefined, initialize);
    assert.equal(missing.status, 401);
    assert.match(String(missing.headers['www-authenticate']), /^Bearer realm="circle-hub", resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource\/mcp"$/, 'no credentials: no error code');
    const wrong = await post(server, endpoint(), 'chub_not-a-token-of-this-hub', initialize);
    assert.match(String(wrong.headers['www-authenticate']), /error="invalid_token"$/);
    const console_ = await post(server, endpoint(), session.token, initialize);
    assert.equal(console_.status, 403);
    assert.equal(JSON.parse(console_.body).error.message, CONSOLE_SESSION_REFUSED);
    assert.equal(console_.headers['www-authenticate'], undefined);
    // None of the three reached the component, and none left a line in the call log.
    assert.deepEqual(await linesOf(server, member.user.id), []);
  });

  test('a revoked token and a disabled account stop at once, on the next request', async (t) => {
    const fake = fakeComponent();
    const server = await open([fake]);
    t.after(() => server.close());
    const revoked = await server.createUser('合成被撤销');
    const disabled = await server.createUser('合成被停用');
    const mcp = await connect(server, revoked.token);
    const mcp2 = await connect(server, disabled.token);
    t.after(async () => { await mcp.close().catch(() => {}); await mcp2.close().catch(() => {}); });
    assert.equal((await mcp.callTool({ name: 'whoami', arguments: {} })).isError, undefined);
    assert.equal((await mcp2.callTool({ name: 'whoami', arguments: {} })).isError, undefined);
    const spare = await server.records.principals.issueToken(server.admin.principal, revoked.user.id, 'to be revoked');
    assert.equal((await post(server, endpoint(), spare.token, call(4, 'whoami'))).status, 200, 'it works before');
    assert.equal(await server.records.principals.revokeToken(server.admin.principal, spare.id), true);
    assert.equal((await post(server, endpoint(), spare.token, call(5, 'whoami'))).status, 401, 'and not after');
    const kept = await server.records.principals.issueToken(server.admin.principal, revoked.user.id, 'kept');
    assert.equal((await post(server, endpoint(), kept.token, call(6, 'whoami'))).status, 200, 'another token of the member is not touched');
    await server.records.principals.setDisabled(server.admin.principal, disabled.user.id, true);
    const built = fake.built.length;
    assert.equal((await post(server, endpoint(), disabled.token, call(7, 'whoami'))).status, 401);
    assert.equal(fake.built.length, built, 'the disabled account did not reach the component');
  });
});

describe('every request of an authenticated caller is a call in the call log of that member', () => {
  test('one line per request with the tool, the result and the error code; arguments only as a digest; the administrator finds them, another member does not', async (t) => {
    const server = await open([fakeComponent()]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员戊');
    const other = await server.createUser('合成成员己');
    const secret = 'synthetic-argument-value-never-stored';
    assert.equal((await post(server, endpoint(), member.token, initialize)).status, 200);
    const listed = await post(server, endpoint(), member.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(listed.status, 200);
    assert.equal(listed.headers['cache-control'], 'private, no-store', 'a list of tools is never cached');
    assert.equal((await post(server, endpoint(), member.token, call(3, 'whoami', { note: secret }))).status, 200);
    const refused = JSON.parse((await post(server, endpoint(), member.token, call(4, 'refuse'))).body);
    assert.equal(refused.result.isError, true);
    const exploded = await post(server, endpoint(), member.token, call(5, 'explode'));
    assert.equal(exploded.status, 200, 'a JSON-RPC error rides on a 200 as on /mcp');
    assert.ok(JSON.parse(exploded.body).error, 'a thrown error is a JSON-RPC error');
    // A notification has no id: it is not a call and has no line.
    assert.equal((await post(server, endpoint(), member.token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    const lines = await linesOf(server, member.user.id);
    assert.deepEqual(lines.map((line) => [line.tool, line.call_result, line.error_code]), [
      ['initialize', 'ok', null],
      ['tools/list', 'ok', null],
      ['whoami', 'ok', null],
      ['refuse', 'error', 'permission_denied'],
      ['explode', 'error', null],
    ]);
    assert.ok(lines.every((line) => line.user === member.user.id), 'every line is a call of the member the token stands for');
    assert.ok(lines.every((line) => /^[0-9a-f]{64}$/.test(line.args_digest)), 'only a digest of the arguments');
    assert.equal(JSON.stringify(lines).includes(secret), false, 'the argument itself is not in the log');
    assert.match((lines[3]!.admin_reasons ?? []).join('\n'), /合成的拒绝/, 'what the component said is the administrator\'s to read');
    assert.match((lines[4]!.admin_reasons ?? []).join('\n'), /secret-detail-of-the-tool/, 'the cause of an internal error is the administrator\'s');
    // The administrator finds them by tool and by member; another member's query shows none of them.
    assert.equal((await server.records.callLog.query(server.admin.principal, { tool: 'refuse' })).items[0]?.user, member.user.id);
    assert.deepEqual((await server.records.callLog.query(other.principal, { limit: 100 })).items.filter((line) => line.user === member.user.id), []);
    // The member who made them sees his own, without the administrator's notes.
    assert.ok((await server.records.callLog.query(member.principal, { limit: 100 })).items.every((line) => line.admin_reasons === undefined));
  });

  test('what a component\'s internal error says never reaches the caller: the caller gets the trace, the cause is in the admin note', async (t) => {
    const server = await open([fakeComponent()]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员庚');
    const reply = await post(server, endpoint(), member.token, call(7, 'explode'));
    assert.equal(reply.body.includes('secret-detail-of-the-tool'), false, reply.body);
    assert.match(JSON.parse(reply.body).error.message, /^Hub 内部错误，原因已记入管理员日志（追踪 [0-9a-f]{32}）$/);
    assert.equal(JSON.parse(reply.body).error.code, -32603);
    assert.equal(JSON.parse(reply.body).id, 7);
  });
});

describe('the request is refused before any component sees it', () => {
  test('only POST of JSON, one message, within the body limit, without the caller\'s own token in it; each refusal after authentication is a line of the member\'s', async (t) => {
    const fake = fakeComponent();
    const server = await open([fake], { limits: { maxRequestBytes: 64 * 1024 } });
    t.after(() => server.close());
    const member = await server.createUser('合成成员辛');
    const built = () => fake.built.length;
    const refusals: Array<[string, Awaited<ReturnType<typeof post>>, number, number?]> = [
      ['not JSON', await post(server, endpoint(), member.token, '{"jsonrpc"', {}), 400, -32700],
      ['a content type that is not JSON', await requestHttp(server.port, endpoint(), { method: 'POST', headers: { ...headersOf(member.token), 'content-type': 'text/plain' }, body: JSON.stringify(initialize) }), 415, -32000],
      ['a batch', await post(server, endpoint(), member.token, [call(1, 'whoami'), call(2, 'whoami')]), 400, -32600],
      ['the caller\'s own token in the body', await post(server, endpoint(), member.token, call(3, 'whoami', { leaked: member.token })), 400, -32602],
      ['a body over the limit', await post(server, endpoint(), member.token, call(4, 'whoami', { filler: 'x'.repeat(70 * 1024) })), 413, -32000],
      ['bytes that are not UTF-8', await requestHttp(server.port, endpoint(), { method: 'POST', headers: headersOf(member.token), body: '\u00ff' }), 400, undefined],
    ];
    for (const [label, reply, status, code] of refusals) {
      assert.equal(reply.status, status, label);
      if (code !== undefined) assert.equal(JSON.parse(reply.body).error.code, code, label);
    }
    assert.equal(built(), 0, 'no component was asked to build a server for any of them');
    const put = await requestHttp(server.port, endpoint(), { method: 'PUT', headers: headersOf(member.token), body: '{}' });
    assert.equal(put.status, 405);
    assert.equal(put.headers.allow, 'POST');
    // The probe for a stream that a stateless server does not have: expected, so it is not a line.
    const get = await requestHttp(server.port, endpoint(), { method: 'GET', headers: { authorization: 'Bearer ' + member.token, accept: 'text/event-stream' } });
    assert.equal(get.status, 405);
    assert.equal(get.headers.allow, 'POST');
    const lines = await linesOf(server, member.user.id);
    assert.equal(lines.length, 8, 'the six refused posts (the batch has a line for each of its two requests) and the PUT; the GET probe has none');
    assert.ok(lines.every((line) => line.call_result === 'transport_failure' && line.user === member.user.id));
    assert.equal(JSON.stringify(lines).includes(member.token), false, 'the token is in no line');
  });

  test('a token the Hub handed the caller for the model is as much his own as the token of the request: a body that quotes it is refused before any component sees it (R01 R[16])', async (t) => {
    const fake = fakeComponent();
    const server = await open([fake]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员癸');
    const calling = (await server.records.principals.identify!('Bearer ' + member.token))!.token_id;
    const handed = (await clientTokenFor(server.deps, { principal: member.principal, context: { token: { id: calling, client: null, model: false }, adminNote: () => undefined } }))!;
    assert.ok(handed);
    const refused = await post(server, endpoint(), member.token, call(3, 'whoami', { leaked: handed.token }));
    assert.equal(refused.status, 400);
    assert.equal(JSON.parse(refused.body).error.code, -32602);
    assert.equal(refused.body.includes(handed.token), false);
    assert.equal(fake.built.length, 0, 'no component was asked to build a server for it');
    const lines = await linesOf(server, member.user.id);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.call_result, 'transport_failure');
    assert.equal(JSON.stringify(lines).includes(handed.token), false, 'the token is in no line');
    // The token handed to the model reaches the component as the member, and nothing else of the body is refused.
    const fine = await post(server, endpoint(), handed.token, call(4, 'whoami', {}));
    assert.equal(fine.status, 200);
    assert.equal(fake.built.length, 1);
  });

  test('the Host and Origin checks are the Hub\'s own: a name or an origin this Hub does not answer to is refused with a JSON-RPC error', async (t) => {
    const fake = fakeComponent();
    const server = await open([fake]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员壬');
    const badHost = await requestHttp(server.port, endpoint(), { method: 'POST', headers: { ...headersOf(member.token), host: 'rebinding.example.test' }, body: JSON.stringify(initialize) });
    assert.equal(badHost.status, 403);
    assert.equal(JSON.parse(badHost.body).error.code, -32000);
    const badOrigin = await post(server, endpoint(), member.token, initialize, { origin: 'https://evil.example.test' });
    assert.equal(badOrigin.status, 403);
    assert.equal(JSON.parse(badOrigin.body).error.code, -32000);
    assert.equal((await post(server, endpoint(), member.token, initialize, { origin: 'http://127.0.0.1:' + server.port })).status, 200, 'the Hub\'s own origin passes');
    assert.equal(fake.built.length, 1, 'only the request that passed reached the component');
  });
});

describe('a component that fails leaves the Hub serving', () => {
  test('a component that cannot build its server answers a JSON-RPC internal error with a line in the call log, and the Hub and the other components go on', async (t) => {
    const broken = fakeComponent('broken-one', { refuseToBuild: true });
    const fine = fakeComponent('fine-one');
    const server = await open([broken, fine]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员癸');
    const reply = await post(server, endpoint('broken-one'), member.token, call(9, 'whoami'));
    assert.equal(reply.status, 500);
    assert.equal(reply.body.includes('secret-detail-of-the-build'), false, 'the cause is not the caller\'s to read');
    assert.equal(JSON.parse(reply.body).error.code, -32603);
    const line = (await linesOf(server, member.user.id)).find((row) => row.tool === 'whoami');
    assert.equal(line?.call_result, 'error');
    assert.match((line?.admin_reasons ?? []).join('\n'), /secret-detail-of-the-build/);
    assert.equal((await post(server, endpoint('fine-one'), member.token, call(10, 'whoami'))).status, 200);
    const hub = await server.client(member.token);
    t.after(() => hub.close());
    assert.deepEqual((await hub.listTools()).tools.map((tool) => tool.name).sort(), SIX);
  });

  test('an id the contract does not allow, or one two components share, is refused where the app is made; an unknown component is a 404 and nothing below the endpoint is served', async (t) => {
    const server = await open([fakeComponent()]);
    t.after(() => server.close());
    const one = fakeComponent('same-id');
    for (const bad of [[fakeComponent('Upper')], [fakeComponent('-lead')], [fakeComponent('x'.repeat(65))], [one, fakeComponent('same-id')], [{ ...fakeComponent('fine'), title: '' }], [{ ...fakeComponent('fine'), title: '一'.repeat(121) }]]) {
      assert.throws(() => hostedComponents({ components: bad }), /组件/);
      assert.throws(() => createApp({ ...server.deps, components: bad }, { log: () => {} }), /组件/);
    }
    const member = await server.createUser('合成成员子');
    const unknown = await post(server, endpoint('no-such-component'), undefined, initialize);
    assert.equal(unknown.status, 404);
    assert.match(JSON.parse(unknown.body).error.message, /^未找到：这个 Hub 没有托管组件「no-such-component」/);
    assert.equal((await post(server, endpoint('no-such-component'), member.token, initialize)).status, 404);
    for (const path of ['/components', '/components/', '/components/fake-one', '/components/fake-one/', '/components/fake-one/mcp/', '/components/fake-one/mcp/extra', '/components/fake-one/other']) {
      assert.equal((await post(server, path, member.token, initialize)).status, 404, path);
    }
  });
});

describe('the Hub stops without cutting a component\'s call in flight', () => {
  test('a call that began is answered while the app closes; a request that arrives after is told to retry', async (t) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let entered: () => void = () => {};
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    const server = await open([fakeComponent('fake-one', { gate, entered })]);
    t.after(() => server.close());
    const member = await server.createUser('合成成员丑');
    const slow = post(server, endpoint(), member.token, call(11, 'slow'));
    await inside;
    const closing = server.app.close();
    // The request that comes now is refused with the Hub's restart message, as /mcp refuses it.
    const late = await post(server, endpoint(), member.token, call(12, 'whoami')).catch((error: unknown) => error as Error);
    if (late instanceof Error) assert.match(late.message, /ECONNREFUSED|socket hang up|ECONNRESET/);
    else {
      assert.equal(late.status, 503);
      assert.equal(late.headers['retry-after'], '5');
      assert.match(JSON.parse(late.body).error.message, /Hub 正在重启/);
    }
    release();
    const finished = await slow;
    assert.equal(finished.status, 200);
    assert.equal(JSON.parse(finished.body).result.content[0].text, 'finished');
    await closing;
    assert.equal((await linesOf(server, member.user.id)).filter((line) => line.tool === 'slow').length, 1, 'the call in flight has its line');
  });
});

describe('the discovery document lists what the Hub hosts', () => {
  test('each component with its endpoint on the origin the request came on; a Hub that hosts none serves the document as before', async (t) => {
    const hosting = await open([fakeComponent('zeta-one'), fakeComponent('alpha-one')]);
    t.after(() => hosting.close());
    const bare = await open([]);
    t.after(() => bare.close());
    const document = async (server: TestServer, host?: string) => {
      const reply = await requestHttp(server.port, '/.well-known/knowledge-sync', { headers: host === undefined ? {} : { host } });
      assert.equal(reply.status, 200, reply.body);
      return { text: reply.body, parsed: KnowledgeSyncDiscovery.parse(JSON.parse(reply.body)) };
    };
    const first = await document(hosting);
    assert.deepEqual(first.parsed.components, [
      { id: 'alpha-one', title: '合成组件 alpha-one', endpoint: 'http://127.0.0.1:' + hosting.port + '/components/alpha-one/mcp' },
      { id: 'zeta-one', title: '合成组件 zeta-one', endpoint: 'http://127.0.0.1:' + hosting.port + '/components/zeta-one/mcp' },
    ]);
    const named = await document(hosting, 'localhost:' + hosting.port);
    assert.equal(named.parsed.issuer, 'http://localhost:' + hosting.port);
    assert.deepEqual(named.parsed.components?.map((entry) => entry.endpoint), ['alpha-one', 'zeta-one'].map((id) => `http://localhost:${hosting.port}/components/${id}/mcp`), 'the origin of the request, not a configured one');
    const plain = await document(bare);
    assert.equal('components' in JSON.parse(plain.text), false);
    assert.equal(plain.text, JSON.stringify(JSON.parse(plain.text)), 'and the text is what the function wrote');
    const { components: _listed, ...withoutComponents } = JSON.parse(first.text.replaceAll(':' + hosting.port, ':' + bare.port));
    assert.deepEqual(withoutComponents, JSON.parse(plain.text), 'the document differs from a plain one by the components member alone');
  });
});
