// The credential the Hub hands the bot host to act as a member travels with the address it is used at (decision of 2026-11-28): the host
// runs on the Hub's machine and starts knowing nothing of the Hub, so it never guesses an address for a member's credential. These tests
// drive the real doors (the member door, the chat platform's channel door) against a stand-in host on the private socket and use the
// credential the way the host does: at the url it was given. Synthetic names; loopback and 192.0.2.0/24 addresses only.
import assert from 'node:assert/strict';
import { X509Certificate, randomUUID } from 'node:crypto';
import { createServer, request as plainRequest, type Server } from 'node:http';
import { request as secureRequest } from 'node:https';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../testing/shared-validator.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server as McpComponentServer } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { KnowledgeSyncDiscovery } from '../../contracts/src/sync.ts';
import { createAuthority, issueServerCertificate } from '../platform/tls.ts';
import type { HostedComponent } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { MODEL_TOKEN_LABEL } from '../records/principals.ts';
import { CONSOLE_TOKEN_REFUSED } from './access-auth.ts';
import type { ServerDeps } from './api.ts';
import { createApp } from './app.ts';
import { certificateSha256Of, createBotDelegationManager, redactDelegationTokens, type BotHostCredential } from './bot-delegation.ts';
import { channelProfileName, chatPath, identityIssuer, identityProfileName, maskVaultSecrets, newChannel, setBotProfile } from './personal-bot.ts';
import { SYNTHETIC_CONSOLE_PASSWORD, createTestServer, type TestServer, type TestUser } from './testing.ts';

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
  mcpDelegation?: BotHostCredential;
}

/** A stand-in bot host on the Hub's private socket that keeps every frame it is handed and answers each with an empty success. */
async function startHost(t: TestContext, hub: TestServer, answer: (frame: Frame) => unknown = () => ({ ok: true, accepted: true })): Promise<Frame[]> {
  const frames: Frame[] = [];
  const host: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const frame = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Frame;
    frames.push(frame);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(answer(frame)));
  });
  await new Promise<void>((resolve) => host.listen(join(hub.deps.config.dataDir, 'bot-runtime', 'host.sock'), resolve));
  t.after(() => new Promise<void>((resolve) => host.close(() => resolve())));
  return frames;
}

async function openHub(t: TestContext, answer?: (frame: Frame) => unknown): Promise<{ hub: TestServer; frames: Frame[]; alice: TestUser; bob: TestUser }> {
  const hub = await createTestServer({ postgres });
  t.after(() => hub.close());
  const frames = await startHost(t, hub, answer);
  await setBotProfile(hub.records.vault, { name: '合成机器人', protocol: 'openai', endpoint: 'https://model.example.invalid/v1', model: 'demo', key: 'synthetic-model-key' });
  return { hub, frames, alice: await hub.createUser('合成成员甲'), bob: await hub.createUser('合成成员乙') };
}

/** The frame the host was last handed for this member. */
const lastFor = (frames: readonly Frame[], member: TestUser): Frame => {
  const found = frames.filter((frame) => frame.owner === member.user.id).at(-1);
  assert.ok(found, 'the host was handed a frame for the member');
  return found;
};

const memberCall = (url: string, token: string, body: unknown) =>
  fetch(url + chatPath, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' }, body: JSON.stringify(body) });

/** The host uses the credential as it was given: a client of the MCP endpoint at its url, with the token and nothing else. */
async function listPacksWith(credential: BotHostCredential): Promise<void> {
  const client = new Client({ name: 'synthetic-bot-host', version: '0.0.0' }, sharedValidator);
  await client.connect(new StreamableHTTPClientTransport(new URL(credential.url), { requestInit: { headers: { authorization: 'Bearer ' + credential.token } } }));
  try {
    const answer = await client.callTool({ name: 'list_task_packs', arguments: {} });
    assert.notEqual(answer.isError, true, 'the credential is accepted at its url');
  } finally {
    await client.close();
  }
}

/** How many calls the Hub's call log holds for this member, for a tool. */
async function callsOf(hub: TestServer, member: TestUser, tool: string): Promise<number> {
  return (await hub.records.callLog.query(hub.admin.principal, { userId: member.user.id, tool, limit: 50 })).items.length;
}

test('the member door hands the host the Hub address with the credential, and the credential works there for the member it was minted for', async (t) => {
  const { hub, frames, alice, bob } = await openHub(t);
  assert.equal((await memberCall(hub.url, alice.token, { action: 'discover' })).status, 200);
  assert.equal((await memberCall(hub.url, bob.token, { action: 'discover' })).status, 200);
  const forAlice = lastFor(frames, alice).mcpDelegation;
  const forBob = lastFor(frames, bob).mcpDelegation;
  assert.ok(forAlice && forBob, 'both frames carry a credential');
  assert.deepEqual(Object.keys(forAlice).sort(), ['token', 'url'], 'a plain HTTP request meets no certificate of the Hub to hold the host to');
  assert.equal(forAlice.url, hub.mcpUrl, 'the Hub address as the request reached it, then /mcp');
  assert.equal(forBob.url, hub.mcpUrl);
  assert.ok(forAlice.token.startsWith('cbd_') && forAlice.token !== forBob.token);

  await listPacksWith(forAlice);
  assert.equal(await callsOf(hub, alice, 'list_task_packs'), 1, 'the call was made as the member the credential was minted for');
  assert.equal(await callsOf(hub, bob, 'list_task_packs'), 0, 'and not as the other member');
  await listPacksWith(forBob);
  assert.equal(await callsOf(hub, bob, 'list_task_packs'), 1);
  assert.equal(await callsOf(hub, alice, 'list_task_packs'), 1);
});

test('a call made with the credential the host acts as a member with has no token of its own to hand: its start_run answer carries no client_token, the member\'s own call does (R01 R[16])', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  await hub.assign(alice.principal, 'review');
  assert.equal((await memberCall(hub.url, alice.token, { action: 'discover' })).status, 200);
  const credential = lastFor(frames, alice).mcpDelegation;
  assert.ok(credential);
  const mindmap = JSON.stringify({ root: { data: { id: 'n1', text: '合成用例集' }, children: [] }, template: 'default', theme: 'fresh-blue', version: '1.4.43' });
  const started = async (client: Client): Promise<Record<string, unknown>> => {
    const uploaded = await client.callTool({ name: 'upload_file', arguments: { file_path: Buffer.from(mindmap).toString('base64') } });
    assert.notEqual(uploaded.isError, true);
    const reference = String((uploaded.structuredContent as Record<string, unknown>).reference);
    const answer = await client.callTool({ name: 'start_run', arguments: { pack: 'review', inputs: { subject: { reference } } } });
    assert.notEqual(answer.isError, true);
    return answer.structuredContent as Record<string, unknown>;
  };
  const host = new Client({ name: 'synthetic-bot-host', version: '0.0.0' }, sharedValidator);
  await host.connect(new StreamableHTTPClientTransport(new URL(credential.url), { requestInit: { headers: { authorization: 'Bearer ' + credential.token } } }));
  try {
    const delegated = await started(host);
    assert.ok(delegated.run, 'the run was started as the member');
    assert.equal(delegated.client_token, undefined, 'a call made with the host\'s credential has no token of the Hub\'s to be handed one for');
  } finally {
    await host.close();
  }
  assert.equal((await hub.records.principals.tokens(alice.user.id)).some((info) => info.label === MODEL_TOKEN_LABEL), false, 'and none was issued');
  const own = await hub.client(alice.token);
  t.after(() => own.close());
  const mine = await started(own.client);
  assert.match(String((mine.client_token as { token: string }).token), /^[A-Za-z0-9_-]{43}$/, 'the same hub hands his own call one');
});

test('the url is not a secret and the token is: what masks the Hub\'s logs and records still removes the token and leaves the address', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  assert.equal((await memberCall(hub.url, alice.token, { action: 'discover' })).status, 200);
  const credential = lastFor(frames, alice).mcpDelegation!;
  const text = 'the host failed with ' + JSON.stringify(credential);
  for (const masked of [redactDelegationTokens(text), await maskVaultSecrets(hub.records.vault, text)]) {
    assert.ok(!masked.includes(credential.token), 'the token is gone');
    assert.ok(masked.includes(credential.url), 'the address is kept');
  }
});

test('the channel door gives the host the same: an inbound message and a decision both carry the address with the credential', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  await hub.records.vault.put(identityProfileName, JSON.stringify({ tenant: 't1', application: 'app1', secret: 'id-sec' }));
  const channel = newChannel({ bot: 'bot-1', hub: hub.url + '/', secret: 'chan-sec' });
  await hub.records.vault.put(channelProfileName, JSON.stringify({ ...channel, enabled: true }));
  await hub.records.principals.bindExternalIdentity(alice.principal, identityIssuer('t1'), 'wx-alice');
  const adapter = (body: unknown) => fetch(hub.url + '/api/bot-channel/v1', { method: 'POST', headers: { authorization: 'Bearer ' + channel.token, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  assert.equal((await adapter({ action: 'inbound', subject: 'wx-alice', platformId: 'wx-msg-1', text: '帮我编译这张脑图' })).status, 200);
  assert.equal((await adapter({ action: 'decide', subject: 'wx-alice', platformId: 'wx-msg-2', conversation: randomUUID(), interactionId: 'ask-1', decision: 'allow_once' })).status, 200);
  const handed = frames.filter((frame) => frame.owner === alice.user.id);
  // The first frame is the Hub's own question to the host, which conversation is his current one: it is asked before a message that names
  // no conversation, and brings no credential, because nothing is done for him with it.
  assert.deepEqual(handed.map((frame) => frame.op.action), ['discover', 'inbound', 'decide']);
  assert.equal(handed[0]!.mcpDelegation, undefined, 'the question the Hub asks brings no credential of his');
  for (const frame of handed.slice(1)) {
    assert.deepEqual(Object.keys(frame.mcpDelegation ?? {}).sort(), ['token', 'url'], frame.op.action);
    assert.equal(frame.mcpDelegation?.url, hub.mcpUrl, frame.op.action);
    await listPacksWith(frame.mcpDelegation!);
  }
  assert.equal(await callsOf(hub, alice, 'list_task_packs'), 2);
});

function secureCall(port: number, ca: string, path: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; text: string; served: string }> {
  return new Promise((resolve, reject) => {
    const sent = Buffer.from(JSON.stringify(body));
    const call = secureRequest({ host: '127.0.0.1', port, path, method: 'POST', ca, agent: false, headers: { host: '127.0.0.1:' + port, 'content-type': 'application/json', 'content-length': sent.length, ...headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8'), served: (response.socket as import('node:tls').TLSSocket).getPeerCertificate().fingerprint256 }));
    });
    call.on('error', reject);
    call.end(sent);
  });
}

function plainCall(port: number, host: string, path: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const sent = Buffer.from(JSON.stringify(body));
    const call = plainRequest({ host: '127.0.0.1', port, path, method: 'POST', agent: false, headers: { host, 'content-type': 'application/json', 'content-length': sent.length, ...headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    call.on('error', reject);
    call.end(sent);
  });
}

test('the certificate fingerprint goes with the credential only when the request reached the Hub on its own HTTPS listener, and it is the certificate that listener serves', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  const authority = createAuthority();
  const tls = issueServerCertificate(authority, ['hub.example']);
  const deps: ServerDeps = { ...hub.deps, config: { ...hub.deps.config, allowedHosts: ['hub.example'], https: { host: '127.0.0.1', port: 0 } } };
  const app = createApp(deps, { tls, log: () => {}, codeRoot: hub.deps.config.dataDir });
  const info = await app.listen();
  t.after(() => app.close());
  assert.ok(info.https !== undefined);
  const headers = { authorization: 'Bearer ' + alice.token, 'bot-client-version': '1.18.1' };

  const viaTls = await secureCall(info.https.port, authority.cert, chatPath, headers, { action: 'discover' });
  assert.equal(viaTls.status, 200, viaTls.text);
  const secured = lastFor(frames, alice).mcpDelegation!;
  assert.equal(secured.url, 'https://127.0.0.1:' + info.https.port + '/mcp');
  assert.match(secured.certificateSha256 ?? '', /^[0-9a-f]{64}$/, '64 lowercase hex digits, no colons');
  assert.equal(secured.certificateSha256, new X509Certificate(tls.cert).fingerprint256.replaceAll(':', '').toLowerCase(), 'the fingerprint of the certificate the Hub serves');
  assert.equal(secured.certificateSha256, viaTls.served.replaceAll(':', '').toLowerCase(), 'which is the certificate the listener showed the caller');
  assert.equal(secured.certificateSha256, certificateSha256Of(tls.cert));
  // The credential works at that url, over that certificate.
  const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'synthetic-bot-host', version: '0.0.0' } } };
  const used = await secureCall(info.https.port, authority.cert, '/mcp', { authorization: 'Bearer ' + secured.token, accept: 'application/json, text/event-stream' }, initialize);
  assert.equal(used.status, 200, used.text);

  // The same app over its plain HTTP listener: an address, and no certificate to hold the host to.
  const viaHttp = await plainCall(info.port, '127.0.0.1:' + info.port, chatPath, headers, { action: 'discover' });
  assert.equal(viaHttp.status, 200, viaHttp.text);
  const plain = lastFor(frames, alice).mcpDelegation!;
  assert.deepEqual(Object.keys(plain).sort(), ['token', 'url']);
  assert.equal(plain.url, 'http://127.0.0.1:' + info.port + '/mcp');
});

test('behind the configured HTTPS proxy the address is the proxy\'s own origin and carries no certificate, because the host would not meet the Hub\'s there', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  const deps: ServerDeps = { ...hub.deps, config: { ...hub.deps.config, allowedHosts: ['hub.example'], proxyOrigin: 'https://hub.example', proxyPeer: '127.0.0.1' } };
  const app = createApp(deps, { log: () => {}, codeRoot: hub.deps.config.dataDir });
  const info = await app.listen();
  t.after(() => app.close());
  const viaProxy = await plainCall(info.port, 'hub.example', chatPath, { authorization: 'Bearer ' + alice.token, 'bot-client-version': '1.18.1' }, { action: 'discover' });
  assert.equal(viaProxy.status, 200, viaProxy.text);
  const credential = lastFor(frames, alice).mcpDelegation!;
  assert.deepEqual(Object.keys(credential).sort(), ['token', 'url']);
  assert.equal(credential.url, 'https://hub.example/mcp');
});

// ---- the same credential at the endpoints of the components the Hub hosts (D06 R[8]) --------------------------------------------------

/** A synthetic component with one tool that says whom the Hub built its server for, and what the call claimed to be. */
function whoamiComponent(): HostedComponent & { built: string[] } {
  const built: string[] = [];
  return {
    id: 'fake-one',
    title: '合成组件',
    built,
    async serverFor(caller: Principal) {
      built.push(caller.id);
      const server = new McpComponentServer({ name: 'fake-one', version: '1.0.0' }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'whoami', description: 'synthetic', inputSchema: { type: 'object' as const, additionalProperties: true } }] }));
      server.setRequestHandler(CallToolRequestSchema, async (request) => ({
        content: [{ type: 'text', text: 'caller ' + caller.id }],
        structuredContent: { caller: caller.id, role: caller.role, claimed: (request.params.arguments ?? {}).caller ?? null },
      }));
      return server;
    },
  };
}

/** What the host reads from the Hub's discovery document at the address its credential came with: the component's endpoint. */
async function componentUrlOf(credential: BotHostCredential, id: string): Promise<string> {
  const origin = new URL(credential.url).origin;
  const reply = await fetch(origin + '/.well-known/knowledge-sync');
  const listed = KnowledgeSyncDiscovery.parse(await reply.json()).components?.find((component) => component.id === id);
  assert.ok(listed, 'the discovery document lists the component');
  assert.equal(new URL(listed.endpoint).origin, origin, 'on the origin the credential came with');
  return listed.endpoint;
}

/** One call of the component's tool with a credential, over the MCP client the host uses. */
async function whoamiWith(endpoint: string, credential: BotHostCredential, claimed?: unknown): Promise<{ caller: string; role: string; claimed: unknown }> {
  const client = new Client({ name: 'synthetic-bot-host', version: '0.0.0' }, sharedValidator);
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { authorization: 'Bearer ' + credential.token } } }));
  try {
    const answer = await client.callTool({ name: 'whoami', arguments: claimed === undefined ? {} : { caller: claimed } });
    assert.notEqual(answer.isError, true);
    return answer.structuredContent as { caller: string; role: string; claimed: unknown };
  } finally {
    await client.close();
  }
}

const rpcInitialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic-bot-host', version: '0.0.0' } } };
const rpcPost = (url: string, authorization: string | undefined) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(authorization === undefined ? {} : { authorization }) }, body: JSON.stringify(rpcInitialize) });

test('the credential the Hub gave the host for a member is accepted at a hosted component as that member: his server is built for him, whatever an argument names, and for nobody else', async (t) => {
  const { hub, frames, alice, bob } = await openHub(t);
  const component = whoamiComponent();
  hub.deps.components = [component];
  assert.equal((await memberCall(hub.url, alice.token, { action: 'discover' })).status, 200);
  assert.equal((await memberCall(hub.url, bob.token, { action: 'discover' })).status, 200);
  const forAlice = lastFor(frames, alice).mcpDelegation!;
  const forBob = lastFor(frames, bob).mcpDelegation!;
  const endpoint = await componentUrlOf(forAlice, 'fake-one');

  assert.deepEqual(await whoamiWith(endpoint, forAlice), { caller: alice.user.id, role: 'user', claimed: null });
  assert.equal((await whoamiWith(endpoint, forBob)).caller, bob.user.id);
  // A caller named in an argument changes nothing: the component's server is built for the member the credential stands for
  const before = component.built.length;
  assert.equal((await whoamiWith(endpoint, forAlice, { user_id: bob.user.id })).caller, alice.user.id);
  assert.ok(component.built.length > before);
  assert.deepEqual([...new Set(component.built.slice(before))], [alice.user.id], 'no server was built for the member the argument named');
  // The calls are his: in the call log of the member the credential was minted for, and in nobody else's
  assert.equal(await callsOf(hub, alice, 'whoami'), 2);
  assert.equal(await callsOf(hub, bob, 'whoami'), 1);
});

test('the call-log line of such a call is the one /mcp writes for the same credential: the member\'s, with the same fields, and nothing of the token', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  hub.deps.components = [whoamiComponent()];
  assert.equal((await memberCall(hub.url, alice.token, { action: 'discover' })).status, 200);
  const credential = lastFor(frames, alice).mcpDelegation!;
  await listPacksWith(credential);
  await whoamiWith(await componentUrlOf(credential, 'fake-one'), credential);
  const lines = (await hub.records.callLog.query(hub.admin.principal, { userId: alice.user.id, limit: 50, newestFirst: false })).items;
  const initializations = lines.filter((line) => line.tool === 'initialize');
  assert.equal(initializations.length, 2, 'one at /mcp and one at the component');
  const [atMcp, atComponent] = initializations;
  assert.deepEqual(Object.keys(atComponent!).sort(), Object.keys(atMcp!).sort(), 'the same fields');
  for (const field of ['user', 'session', 'call_result', 'error_code', 'acceptance', 'run'] as const) assert.equal(atComponent![field], atMcp![field], field);
  assert.equal(atComponent!.user, alice.user.id);
  assert.equal(atComponent!.call_result, 'ok');
  assert.ok(lines.every((line) => line.user === alice.user.id));
  assert.equal(JSON.stringify(lines).includes(credential.token), false, 'the credential is in no line');
});

test('the credential has the rights of the member it stands for and no more: an administrator\'s is an administrator\'s, and it is a member\'s from his next request once he is demoted', async (t) => {
  const { hub, frames } = await openHub(t);
  hub.deps.components = [whoamiComponent()];
  const carol = await hub.createUser('合成管理员', 'admin');
  assert.equal((await memberCall(hub.url, carol.token, { action: 'discover' })).status, 200);
  const credential = lastFor(frames, carol).mcpDelegation!;
  const endpoint = await componentUrlOf(credential, 'fake-one');
  assert.equal((await whoamiWith(endpoint, credential)).role, 'admin');
  // The credential names a member, not a role: what he is now is what his next request is
  await hub.records.principals.setRole(hub.admin.principal, carol.user.id, 'user');
  assert.equal((await whoamiWith(endpoint, credential)).role, 'user');
});

test('a hosted component takes exactly what /mcp takes of the host\'s credentials, and refuses what it refuses: a changed one, one that ran out, one of another Hub, one of a disabled member, a console session\'s token, none', async (t) => {
  const { hub, frames, alice } = await openHub(t);
  const component = whoamiComponent();
  hub.deps.components = [component];
  // A second app over the same records with a clock of the test's own, so that the life of a credential is moved and not waited for
  let at = Date.parse('2026-11-28T08:00:00Z');
  const app = createApp({ ...hub.deps, now: () => new Date(at) }, { log: () => {}, codeRoot: hub.deps.config.dataDir, botCredentialTtlMs: 600_000, botRenewalIntervalMs: 3_600_000 });
  const info = await app.listen();
  t.after(() => app.close());
  const mint = async (): Promise<BotHostCredential> => {
    const reply = await fetch(info.url + chatPath, { method: 'POST', headers: { authorization: 'Bearer ' + alice.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' }, body: JSON.stringify({ action: 'discover' }) });
    assert.equal(reply.status, 200);
    return lastFor(frames, alice).mcpDelegation!;
  };
  const endpoint = info.url + '/components/fake-one/mcp';
  /** What /mcp and the component each answer to this Authorization header: the two must be the same, but for the metadata a challenge names, which is that of the endpoint that answered (decision 221). */
  const same = async (label: string, authorization: string | undefined): Promise<number> => {
    const [atMcp, atComponent] = [await rpcPost(info.url + '/mcp', authorization), await rpcPost(endpoint, authorization)];
    assert.equal(atComponent.status, atMcp.status, label);
    assert.equal(atComponent.headers.get('www-authenticate'), atMcp.headers.get('www-authenticate')?.replace('/oauth-protected-resource/mcp"', '/oauth-protected-resource/components/fake-one/mcp"') ?? null, label);
    // Two servers answer an accepted request each in its own words; a refusal is the Hub's, and the same
    if (atMcp.status !== 200) assert.deepEqual(await atComponent.json(), await atMcp.json(), label);
    return atMcp.status;
  };

  const good = await mint();
  assert.equal(await same('a credential of this Hub', 'Bearer ' + good.token), 200);
  assert.equal(await same('a credential with one character changed', 'Bearer ' + good.token.slice(0, -1) + (good.token.endsWith('0') ? '1' : '0')), 401);
  assert.equal(await same('no credential', undefined), 401);
  // Another Hub's credential: signed with another secret
  assert.equal((await memberCall(hub.url, alice.token, { action: 'discover' })).status, 200);
  const elsewhere = lastFor(frames, alice).mcpDelegation!;
  assert.equal(await same('a credential made by another Hub', 'Bearer ' + elsewhere.token), 401);
  // A console session's token is refused with the sentence of /mcp, and is not the host's
  const verified = await hub.records.principals.verifyPassword(alice.user.name, SYNTHETIC_CONSOLE_PASSWORD);
  assert.ok(verified);
  const session = await hub.records.principals.openConsoleSession(alice.user.id, verified.revision);
  assert.ok(session);
  assert.equal(await same('a console session\'s token', 'Bearer ' + session.token), 403);
  assert.equal(JSON.parse(await (await rpcPost(endpoint, 'Bearer ' + session.token)).text()).error.message, CONSOLE_TOKEN_REFUSED);
  // His account is disabled: his credential stops with the next request, at both
  await hub.records.principals.setDisabled(hub.admin.principal, alice.user.id, true);
  assert.equal(await same('a member who is disabled', 'Bearer ' + good.token), 401);
  await hub.records.principals.setDisabled(hub.admin.principal, alice.user.id, false);
  assert.equal(await same('the same member enabled again', 'Bearer ' + good.token), 200);
  // Its life runs out: the credential the Hub gave is short-lived, and the component does not keep one alive
  at += 600_000 + 1;
  assert.equal(await same('a credential past its life', 'Bearer ' + good.token), 401);
  assert.equal(await same('a credential given after that', 'Bearer ' + (await mint()).token), 200);
  // Nothing of any of these reached the component but the two requests that were accepted
  assert.ok(component.built.length >= 1);
});

test('a manager with no address of its own to give, or none for this request, gives no credential and mints no token', async () => {
  const account = { id: 'usr_' + '1'.repeat(26), name: '合成成员', role: 'user' as const, disabled: false, deleted_at: null };
  const principals = { get: async (id: string) => (id === account.id ? (account as never) : null) };
  const request = { headers: { host: '127.0.0.1:1' } } as never;
  assert.equal(createBotDelegationManager(principals).credentialFor(request, account.id), null, 'no endpoint configured');
  assert.equal(createBotDelegationManager(principals, { endpoint: () => null }).credentialFor(request, account.id), null, 'the request did not reach one of the Hub\'s own origins');
  const manager = createBotDelegationManager(principals, { endpoint: () => ({ url: 'http://127.0.0.1:1/mcp' }) });
  const given = manager.credentialFor(request, account.id);
  assert.ok(given);
  assert.deepEqual(Object.keys(given).sort(), ['token', 'url']);
  assert.equal((await manager.verify('Bearer ' + given.token))?.principal.id, account.id, 'the token is the member\'s');
  assert.equal(await manager.verify('Bearer ' + given.token.slice(0, -1) + (given.token.endsWith('0') ? '1' : '0')), null, 'a changed token is refused');
  assert.throws(() => manager.credentialFor(request, 'not-a-member'), TypeError);
});

// ---- the renewal of the credential while a request of the member is queued or running (hub/server/bot-renewal.ts) ----------------------

/** A ceiling for a failure, not a measure: the timer of these tests runs every few milliseconds. */
const CEILING_MS = 60_000;

async function eventually(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + CEILING_MS;
  while (!check()) {
    if (Date.now() > deadline) assert.fail('waited for ' + label);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** What the stand-in host says: which members have a request queued or running, and whether it took a renewal (it does for one who has). */
const hostThatWorks = (working: ReadonlySet<string>) => (frame: Frame): unknown =>
  frame.op.action === 'working'
    ? { members: [...working] }
    : frame.op.action === 'renew'
      ? { renewed: working.has(frame.owner) }
      : { ok: true, accepted: true };

/**
 * A second app on the same records, as one that has been up a while: its timer asks the host every few milliseconds, and its clock is
 * the test's own, so that the life of a credential and the cap since his own last call are moved, not waited for.
 */
async function renewingApp(t: TestContext, hub: TestServer, options: { ttlMs?: number; capMs?: number } = {}) {
  let at = Date.parse('2026-11-28T08:00:00Z');
  const logs: string[] = [];
  const app = createApp({ ...hub.deps, now: () => new Date(at) }, { log: (line) => logs.push(line), codeRoot: hub.deps.config.dataDir, botCredentialTtlMs: options.ttlMs ?? 600_000, botRenewalCapMs: options.capMs ?? 3_600_000, botRenewalIntervalMs: 10 });
  const info = await app.listen();
  t.after(() => app.close());
  return {
    info,
    /** What the app wrote to the operator's log. */
    logs,
    advance: (ms: number) => void (at += ms),
    memberCall: (token: string, body: unknown) => fetch(info.url + chatPath, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' }, body: JSON.stringify(body) }),
  };
}

const framesOf = (frames: readonly Frame[], action: string, owner?: string): Frame[] => frames.filter((frame) => frame.op.action === action && (owner === undefined || frame.owner === owner));

/** Waits for this many more questions of the Hub to the host: rounds do not overlap, so the rounds of before the change are over by then. */
async function afterRounds(frames: readonly Frame[], rounds: number): Promise<void> {
  const seen = framesOf(frames, 'working').length;
  await eventually(() => framesOf(frames, 'working').length >= seen + rounds, rounds + ' more rounds');
}

test('while a request of a member is queued or running the Hub gives the host a new token of his on a timer, with no call of his, and a renewal is no call of his', async (t) => {
  const working = new Set<string>();
  const { hub, frames, alice } = await openHub(t, hostThatWorks(working));
  const app = await renewingApp(t, hub);
  assert.equal((await app.memberCall(alice.token, { action: 'discover' })).status, 200);
  const given = lastFor(frames, alice).mcpDelegation!;
  // What he can see of himself on the Hub: the sign-ins of his computers, and the state the Hub keeps of his conversations
  const visible = async () => JSON.stringify([(await hub.records.principals.tokens(alice.user.id)).map((token) => token.id), await hub.records.bot!.listConversationStates(alice.user.id)]);
  const seenBefore = await visible();
  // Nobody has a request: the Hub asks, and has nothing to give
  await eventually(() => framesOf(frames, 'working').length >= 2, 'the Hub to ask the host who works');
  assert.deepEqual(framesOf(frames, 'working')[0], { owner: '_hub', op: { action: 'working' } });
  assert.equal(framesOf(frames, 'renew').length, 0);

  working.add(alice.user.id);
  await eventually(() => framesOf(frames, 'renew', alice.user.id).length >= 2, 'two renewals');
  const [first, second] = framesOf(frames, 'renew', alice.user.id);
  for (const frame of [first!, second!]) {
    assert.deepEqual(Object.keys(frame).sort(), ['mcpDelegation', 'op', 'owner']);
    assert.deepEqual(frame.op, { action: 'renew' });
    assert.deepEqual(Object.keys(frame.mcpDelegation ?? {}), ['token'], 'the token alone: the host keeps the address his last call brought');
    assert.ok(frame.mcpDelegation!.token.startsWith('cbd_'));
    assert.notEqual(frame.mcpDelegation!.token, given.token);
  }
  assert.notEqual(first!.mcpDelegation!.token, second!.mcpDelegation!.token, 'a new token each time');
  assert.equal(framesOf(frames, 'renew').every((frame) => frame.owner === alice.user.id), true, 'only for the member who has a request');

  // No renewal is a call of his: the Hub's call log holds nothing of his after them (the door that took his own call logs only a failure)
  const logged = async () => (await hub.records.callLog.query(hub.admin.principal, { userId: alice.user.id, limit: 50 })).items.map((row) => row.tool).sort();
  assert.deepEqual(await logged(), []);
  // The renewed token is his: the MCP endpoint takes it at the address he was given, as him, and that use is his call
  await listPacksWith({ token: first!.mcpDelegation!.token, url: given.url });
  assert.equal(await callsOf(hub, alice, 'list_task_packs'), 1);
  await afterRounds(frames, 3);
  assert.deepEqual(await logged(), ['initialize', 'list_task_packs'], 'the two requests of that use, and not a line for the renewals that went on meanwhile');
  // His request ends: the host no longer names him, and the Hub gives nothing more
  working.delete(alice.user.id);
  await afterRounds(frames, 2);
  const renewed = framesOf(frames, 'renew').length;
  await afterRounds(frames, 3);
  assert.equal(framesOf(frames, 'renew').length, renewed);
  // A renewal changes nothing he can see, and no secret is in a line the app wrote
  assert.equal(await visible(), seenBefore);
  const handed = framesOf(frames, 'renew').map((frame) => frame.mcpDelegation!.token);
  assert.ok(handed.length >= 2);
  assert.equal(app.logs.some((line) => handed.some((token) => line.includes(token)) || line.includes(given.token)), false);
});

test('the Hub stops renewing when he or his bot is disabled, or when the cap since his own last call has run out, and a call of his starts it again', async (t) => {
  const working = new Set<string>();
  const { hub, frames, alice } = await openHub(t, hostThatWorks(working));
  const app = await renewingApp(t, hub, { capMs: 3_600_000 });
  assert.equal((await app.memberCall(alice.token, { action: 'discover' })).status, 200);
  working.add(alice.user.id);
  const renewals = () => framesOf(frames, 'renew', alice.user.id).length;
  /** The Hub gives nothing more while this holds, for several rounds after the ones that were under way. */
  const stopped = async (why: string) => {
    await afterRounds(frames, 2);
    const before = renewals();
    await afterRounds(frames, 3);
    assert.equal(renewals(), before, why);
  };
  const goes = async (why: string) => {
    const before = renewals();
    await eventually(() => renewals() >= before + 2, why);
  };
  await goes('renewals while he may use his bot');

  await hub.records.bot!.setMemberEnabled(hub.admin.principal, alice.user.id, false);
  await stopped('the administrator disabled his bot');
  await hub.records.bot!.setMemberEnabled(hub.admin.principal, alice.user.id, true);
  await goes('renewals once his bot is enabled again');

  await hub.records.principals.setDisabled(hub.admin.principal, alice.user.id, true);
  await stopped('his account is disabled');
  await hub.records.principals.setDisabled(hub.admin.principal, alice.user.id, false);
  await goes('renewals once his account is enabled again');

  app.advance(3_600_000);
  await stopped('the cap since his own last call has run out');
  // He opens his window: his own call, and the cap runs from it
  assert.equal((await app.memberCall(alice.token, { action: 'discover' })).status, 200);
  await goes('renewals again after a call of his');
});

test('the Hub renews for a member whose last call came through the chat platform\'s door, and no member can send the host a renewal or ask it who works', async (t) => {
  const working = new Set<string>();
  const { hub, frames, alice } = await openHub(t, hostThatWorks(working));
  const app = await renewingApp(t, hub);
  await hub.records.vault.put(identityProfileName, JSON.stringify({ tenant: 't1', application: 'app1', secret: 'id-sec' }));
  const channel = newChannel({ bot: 'bot-1', hub: app.info.url + '/', secret: 'chan-sec' });
  await hub.records.vault.put(channelProfileName, JSON.stringify({ ...channel, enabled: true }));
  await hub.records.principals.bindExternalIdentity(alice.principal, identityIssuer('t1'), 'wx-alice');
  const adapter = (body: unknown) => fetch(app.info.url + '/api/bot-channel/v1', { method: 'POST', headers: { authorization: 'Bearer ' + channel.token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await adapter({ action: 'inbound', subject: 'wx-alice', platformId: 'wx-msg-1', text: '帮我编译这张脑图' })).status, 200);
  working.add(alice.user.id);
  await eventually(() => framesOf(frames, 'renew', alice.user.id).length >= 1, 'a renewal after a message of his from the chat platform');
  // The doors of members take the operations of the contract and no other: the member cannot ask who works, or give a token to the host
  const before = frames.length;
  for (const body of [{ action: 'working' }, { action: 'renew', mcpDelegation: { token: 'cbd_x' } }, { action: 'renew', owner: 'usr_' + 'b'.repeat(26), mcpDelegation: { token: 'cbd_x' } }]) {
    const refused = await memberCall(hub.url, alice.token, body);
    assert.equal(refused.status, 400, JSON.stringify(body));
  }
  // Nor can the adapter of the chat platform: its door takes its own operations and no other
  for (const body of [{ action: 'working' }, { action: 'renew', subject: 'wx-alice', mcpDelegation: { token: 'cbd_x' } }]) {
    assert.equal((await adapter(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(frames.slice(before).some((frame) => frame.owner !== '_hub' && frame.op.action === 'renew' && frame.mcpDelegation?.token === 'cbd_x'), false, 'nothing a member sends reaches the host as a renewal');
});

test('unless told otherwise the Hub asks the host a third of the credential\'s life apart', async (t) => {
  const { hub, frames } = await openHub(t, hostThatWorks(new Set()));
  // The timers of the app are the test's from here: nothing is waited for, and the delay each was made with is what ticks it
  t.mock.timers.enable({ apis: ['setInterval'] });
  const app = createApp({ ...hub.deps }, { log: () => {}, codeRoot: hub.deps.config.dataDir, botCredentialTtlMs: 3000 });
  await app.listen();
  t.after(() => app.close());
  const asked = () => framesOf(frames, 'working').length;
  t.mock.timers.tick(999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked(), 0, 'a third of three seconds is a second');
  t.mock.timers.tick(1);
  await eventually(() => asked() === 1, 'the first question after a second');
  t.mock.timers.tick(1000);
  await eventually(() => asked() === 2, 'the second question a second later');
});
