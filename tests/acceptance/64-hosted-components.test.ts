// Scenario 64 (D06 R[8], goal page steps 06, 09, 11, 14): an installed Hub brings up the automation environment component in its own
// process, so that a member's client reaches it with no step of an administrator. The Hub is the real one, assembled as `serve`
// assembles it and listening (createTestHub); nothing here starts a component, adds a resource or hands the component an address.
// What is checked, through public entries only (HTTP, the MCP client, the records and the call log):
//   - the discovery document lists the component on the origin of the request;
//   - a member's Bearer client gets its tools there, while /mcp keeps exactly its six;
//   - one member registers an environment and shares it, another sees only what is shared with him and books it;
//   - after the Hub is closed and opened again on the same database the environments, the shares, who holds what, the onboarding
//     progress and what was done are still there;
//   - no token is a 401 with the challenge, a console session's token is refused, and so is a caller named in an argument who is
//     not the token's member;
//   - a client that was given only the component's address signs in there by the MCP standard authorization (decision 221): the
//     challenge names the metadata of that endpoint, the official SDK client asks to be authorized for it, the member approves in
//     the console, and the token it gets calls the component (and /mcp, since it is the member's Hub token);
//   - an administrator finds the member's calls in the call log;
//   - the credential the Hub hands the member's bot host works at the component as that member, who sees only what is shared with him,
//     books as himself and leaves his own line in the trail, and a changed credential is a 401;
//   - a booking made through the test-bed workflow on the same devices is held in the component's listing without a restart;
//   - a booking of an environment is what holds its devices: an address of its segments that a run still holds, the member's own or somebody
//     else's, is not a booking, does not make the environment held and gives no booking its number or its time (the record of 2026-12-20: a
//     compile was started on the number of the run that held an old address, and not on the booking that held the devices); such an
//     address still stops the environment from being unregistered, and the refusal says that an address is held, not a booking.
//   - a member who holds only addresses of an environment, while nobody holds a booking of it, lets them go with bed/release: by the booking
//     workflow's release run, his own rows only, with a run number only that run's, never while a job runs on them; what ended is named
//     even when the call stops after some of the addresses, and what an overlapping call of his let go is not claimed by this one.
// Synthetic names and addresses only (192.0.2.0/24); no device is read or written.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../../hub/testing/shared-validator.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { KnowledgeSyncDiscovery } from '../../contracts/src/sync.ts';
import { addSyntheticExecutor } from '../../hub/dispatch/testing/credentials.ts';
import { definition as bookingExecutorDefinition } from '../../hub/dispatch/testing/definition.ts';
import { createApp } from '../../hub/server/app.ts';
import { assembleHub, type AssembledHub } from '../../hub/server/assemble/hub.ts';
import { chatPath, setBotProfile } from '../../hub/server/personal-bot.ts';
import { SYNTHETIC_CONSOLE_PASSWORD } from '../../hub/server/testing.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS } from '../../packs/system/automation-platform/api.ts';
import type { HubApp } from '../../hub/server/api.ts';
import { openConsole, requestHttp } from './support/console.ts';

const SIX = ['get_nodes', 'list_task_packs', 'resolve_reference', 'start_run', 'submit_result', 'upload_file'];
const COMPONENT = '/components/automation-platform/mcp';
const TOOLS = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.map((tool) => tool.name).sort();
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

/** The test-bed workflow's own document of the same environment: the devices the component registers below are these devices. */
const MANIFEST = {
  schema: 'test-bed-manifest@1',
  beds: [
    {
      name: 'bed-env',
      devices: [
        { name: 'afamx0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: [] },
        { name: 'client0', type: 'client', ipv4: ['192.0.2.80/26'], ipv6: [] },
      ],
      services: [],
      reserved: [],
    },
  ],
};

/** What a member's Circle writes down when it onboards an environment: the registration of the component. */
const inventory = (bedId: string) => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bedId,
  jump_host: '192.0.2.250',
  gateway_endpoint: 'http://192.0.2.250:8443/mcp',
  devices: [
    { name: 'afamx0', role: 'load-balancer', model: 'lb-model-1', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], installed_build: 'Rel_SYN_1', dispatch_target: true, health: 'healthy' },
    { name: 'client0', role: 'client', management_ip: '192.0.2.80', interfaces: ['192.0.2.80/26'], dispatch_target: false, health: 'healthy' },
  ],
  capabilities: { labels: {}, licenses: ['LIC_SYN'] },
  reserved_ips: [],
});

interface Answer { isError: boolean; text: string; data: Record<string, any> }

/** One MCP endpoint of the Hub as a member's Circle uses it: the official SDK client with his own token as the Bearer. */
class Door {
  readonly client: Client;
  private constructor(client: Client) { this.client = client; }
  static async open(url: string, token: string): Promise<Door> {
    const client = new Client({ name: 'synthetic-circle', version: '0.0.0' }, sharedValidator);
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
    return new Door(client);
  }
  async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
    const raw = (await this.client.callTool({ name, arguments: args })) as { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: Record<string, any> };
    return { isError: raw.isError === true, text: (raw.content ?? []).map((block) => block.text ?? '').join('\n'), data: raw.structuredContent ?? {} };
  }
  async tools(): Promise<string[]> { return (await this.client.listTools()).tools.map((tool) => tool.name).sort(); }
  close(): Promise<void> { return this.client.close(); }
}

/** What a standard MCP client keeps of its sign-in (the SDK's provider): nothing is given to it but what the Hub answers. */
class StandardSignIn implements OAuthClientProvider {
  readonly redirectUrl = 'http://127.0.0.1:43123/callback';
  readonly clientMetadata: OAuthClientMetadata = { client_name: 'synthetic standard client', redirect_uris: [this.redirectUrl], grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  information: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = '';
  authorization: URL | null = null;
  clientInformation(): OAuthClientInformationMixed | undefined { return this.information; }
  saveClientInformation(information: OAuthClientInformationMixed): void { this.information = information; }
  tokens(): OAuthTokens | undefined { return this.saved; }
  saveTokens(tokens: OAuthTokens): void { this.saved = tokens; }
  redirectToAuthorization(url: URL): void { this.authorization = url; }
  saveCodeVerifier(verifier: string): void { this.verifier = verifier; }
  codeVerifier(): string { return this.verifier; }
}

describe('scenario 64: the Hub brings up the automation environment component by itself', () => {
  let postgres: TemporaryPostgres;
  let first: TestHub;
  let owner: TestUser, colleague: TestUser, outsider: TestUser;
  let current: { port: number; url: string; app: HubApp; assembled: AssembledHub };
  let secondApp: HubApp | undefined;
  const doors: Door[] = [];
  const door = async (path: string, who: TestUser): Promise<Door> => {
    const opened = await Door.open(current.url + path, who.token);
    doors.push(opened);
    return opened;
  };
  const bedsOf = async (who: TestUser): Promise<Array<{ bed_id: string; owner: string; occupancy: { holder: string } | null }>> => (await (await door(COMPONENT, who)).call('bed/list')).data.beds;
  /** What was done to one environment, as the Hub's records keep it, oldest first. */
  const trail = async (bed: string) =>
    (await first.records.store.find<{ detail: { audit: { action: string; actor_id: string; bed_id: string } } }>({ kind: 'action', key: 'automation.audit', value: bed, limit: 200 })).items.map((record) => record.body.detail.audit);
  let booking = '';
  /** The lease rows under bed/ as the Hub that is running now reads them. */
  const leaseRows = async () => (await current.assembled.leases.view('bed/', true)).entries;

  before(async () => {
    postgres = await startPostgres();
    // The Hub as serve assembles it, listening: no component, resource or address is given to it by this test.
    first = await createTestHub({ postgres, repositoryPacks: ['test-bed'], stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
    owner = await first.createUser('甲');
    colleague = await first.createUser('乙');
    outsider = await first.createUser('丙');
    current = { port: first.port, url: first.url, app: first.app, assembled: first.hub };
  });

  after(async () => {
    for (const opened of doors) await opened.close().catch(() => undefined);
    await secondApp?.close().catch(() => undefined);
    await current?.assembled.deps.close?.().catch(() => undefined);
    await first?.close().catch(() => undefined);
    await postgres?.stop().catch(() => undefined);
  });

  test('the discovery document lists the component on the origin of the request, and nobody added it', async () => {
    assert.deepEqual(await first.deps.resources.list(first.admin.principal), [], 'no resource, no address, no account: the administrator did nothing');
    const read = async (host?: string) => {
      const reply = await requestHttp(current.port, '/.well-known/knowledge-sync', host === undefined ? {} : { headers: { host } });
      assert.equal(reply.status, 200, reply.body);
      return KnowledgeSyncDiscovery.parse(JSON.parse(reply.body));
    };
    const document = await read();
    assert.deepEqual(document.components, [{ id: 'automation-platform', title: '自动化环境管理', endpoint: current.url + COMPONENT }]);
    assert.equal(new URL(document.components![0]!.endpoint).origin, new URL(document.issuer).origin, 'the origin of the request');
    const named = await read('localhost:' + current.port);
    assert.equal(named.components?.[0]?.endpoint, 'http://localhost:' + current.port + COMPONENT, 'and of whatever name the request came on');
  });

  test('a member\'s Bearer client gets the component\'s tools at its endpoint; /mcp lists exactly its six and none of them', async () => {
    const component = await door(COMPONENT, owner);
    assert.deepEqual(await component.tools(), TOOLS);
    assert.equal(TOOLS.length, 15);
    const hub = await door('/mcp', owner);
    assert.deepEqual(await hub.tools(), SIX);
    await assert.rejects(hub.call('bed/list'), /There is no tool “bed\/list”/);
  });

  test('one member registers an environment and shares it; another sees only what is shared with him and books it', async () => {
    const mine = await door(COMPONENT, owner);
    for (const bed of ['bed-env', 'bed-private']) {
      const registered = await mine.call('bed/register', { inventory: inventory(bed) });
      assert.equal(registered.isError, false, registered.text);
    }
    // Nothing is shared yet: the colleague and the outsider see nothing; he cannot book it either.
    assert.deepEqual(await bedsOf(colleague), []);
    const refused = await (await door(COMPONENT, colleague)).call('bed/acquire', { bed_id: 'bed-env' });
    assert.equal(refused.data.code, 'permission_denied');
    // The owner shares one of the two with the colleague, and only him.
    const shared = await mine.call('bed/share', { bed_id: 'bed-env', target_kind: 'user', target_id: colleague.user.id, op: 'grant' });
    assert.equal(shared.isError, false, shared.text);
    assert.deepEqual((await bedsOf(colleague)).map((bed) => bed.bed_id), ['bed-env']);
    assert.deepEqual(await bedsOf(outsider), []);
    assert.equal((await (await door(COMPONENT, outsider)).call('bed/acquire', { bed_id: 'bed-env' })).data.code, 'permission_denied');
    assert.doesNotMatch(JSON.stringify((await (await door(COMPONENT, colleague)).call('bed/list')).data), /192\.0\.2\.250|8443/, 'the jump host and the gateway are not for him');
    // He books it: no time limit, no queue; the booking number is the run its lease rows are held under.
    const booked = await (await door(COMPONENT, colleague)).call('bed/acquire', { bed_id: 'bed-env' });
    assert.equal(booked.isError, false, booked.text);
    booking = String(booked.data.booking_id);
    assert.match(booking, /^run_[0-9a-z]{26}$/);
    assert.deepEqual((await leaseRows()).map((row) => [row.key, row.user, row.run]), [['bed/bed-env/afamx0', colleague.user.id, booking], ['bed/bed-env/client0', colleague.user.id, booking]]);
    const seen = (await bedsOf(owner)).find((bed) => bed.bed_id === 'bed-env');
    assert.equal(seen?.occupancy?.holder, colleague.user.name, 'the owner is told who holds it');
    // The owner keeps his own record of how far he got in onboarding a third environment.
    const progress = await mine.call('bed/onboarding_progress', { bed_id: 'bed-new', action: 'set', completed_step: 'inventory', current_step: 'register', step_data: { jump_host: '192.0.2.250' } });
    assert.equal(progress.isError, false, progress.text);
  });

  test('after the Hub is closed and opened again on the same database the environments, the shares, who holds what and the onboarding progress are still there, and so is what was done', async () => {
    for (const opened of doors.splice(0)) await opened.close().catch(() => undefined);
    await first.app.close();
    await first.hub.deps.close?.();
    const config = { dataDir: first.records.dataDir, logDir: first.records.dataDir + '/logs', host: '127.0.0.1', port: 0, database: first.records.database, limits: { ...first.records.config.limits } };
    const assembled = await assembleHub(config, first.records, { requireOsIsolation: false, requireVaultKey: false, resourceCacheMs: 0, extractDir: first.records.dataDir + '/extracted-second', log: () => undefined });
    secondApp = createApp(assembled.deps, { codeRoot: first.records.dataDir, closeTimeoutMs: 5000 });
    const info = await secondApp.listen();
    current = { port: info.port, url: info.url, app: secondApp, assembled };
    assert.deepEqual(assembled.deps.components?.map((component) => component.id), ['automation-platform'], 'the new assembly brought it up again by itself');
    // The environments and their owner; the shares (what the colleague sees); who holds what (the booking, by its number).
    assert.deepEqual((await bedsOf(owner)).map((bed) => [bed.bed_id, bed.owner]), [['bed-env', owner.user.name], ['bed-private', owner.user.name]]);
    assert.deepEqual((await bedsOf(colleague)).map((bed) => [bed.bed_id, bed.occupancy?.holder]), [['bed-env', colleague.user.name]]);
    assert.deepEqual(await bedsOf(outsider), []);
    const held = (await (await door(COMPONENT, colleague)).call('bed/list')).data.beds[0];
    assert.equal(held.occupancy.holder, colleague.user.name);
    const progress = await (await door(COMPONENT, owner)).call('bed/onboarding_progress', { bed_id: 'bed-new', action: 'get' });
    assert.deepEqual([progress.data.progress.completed_steps, progress.data.progress.current_step, progress.data.progress.step_data], [['inventory'], 'register', { jump_host: '192.0.2.250' }]);
    // The colleague lets his booking go by its number, after the restart.
    const released = await (await door(COMPONENT, colleague)).call('bed/release', { bed_id: 'bed-env', booking_id: booking });
    assert.equal(released.isError, false, released.text);
    assert.deepEqual((await bedsOf(owner)).map((bed) => bed.occupancy), [null, null]);
    // What was done is the Hub's: before and after the restart, in order, with who did it; the refusals are not in it.
    assert.deepEqual((await trail('bed-env')).map((entry) => [entry.action, entry.actor_id]), [
      ['register', owner.user.id],
      ['share', owner.user.id],
      ['acquire', colleague.user.id],
      ['release', colleague.user.id],
    ]);
    assert.deepEqual((await trail('bed-private')).map((entry) => entry.action), ['register']);
    assert.deepEqual((await trail('bed-new')).map((entry) => [entry.action, entry.actor_id]), [['onboarding_progress', owner.user.id]]);
  });

  test('no token is a 401 with the challenge, a console session\'s token is refused, and so is a caller named in an argument who is not the token\'s member', async () => {
    const headers = (token?: string) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token === undefined ? {} : { authorization: 'Bearer ' + token }) });
    const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '0' } } });
    const none = await requestHttp(current.port, COMPONENT, { method: 'POST', headers: headers(), body: initialize });
    assert.equal(none.status, 401);
    assert.match(String(none.headers['www-authenticate']), /^Bearer realm="circle-hub", resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource\/components\/automation-platform\/mcp"$/);
    const wrong = await requestHttp(current.port, COMPONENT, { method: 'POST', headers: headers('not-a-token-of-this-hub'), body: initialize });
    assert.equal(wrong.status, 401);
    assert.match(String(wrong.headers['www-authenticate']), /error="invalid_token"/);
    // The challenge /mcp gives, with the metadata of this endpoint where /mcp names its own (decision 221).
    assert.equal((await requestHttp(current.port, '/mcp', { method: 'POST', headers: headers(), body: initialize })).headers['www-authenticate'], String(none.headers['www-authenticate']).replace(COMPONENT + '"', '/mcp"'));
    // The token of a console session, for a member who signed in to the console with his password.
    const verified = await first.records.principals.verifyPassword(owner.user.name, SYNTHETIC_CONSOLE_PASSWORD);
    assert.ok(verified);
    const session = await first.records.principals.openConsoleSession(owner.user.id, verified.revision);
    assert.ok(session);
    const sessionTried = await requestHttp(current.port, COMPONENT, { method: 'POST', headers: headers(session.token), body: initialize });
    assert.equal(sessionTried.status, 403);
    assert.match(JSON.parse(sessionTried.body).error.message, /^Permission denied: The sign-in of the console is no access token/);
    assert.equal((await requestHttp(current.port, '/mcp', { method: 'POST', headers: headers(session.token), body: initialize })).status, 403, 'as on /mcp');
    // A caller named in an argument who is not the token's member: refused, for a member and for an administrator, and nothing is done as him.
    const mine = await door(COMPONENT, owner);
    assert.equal((await mine.call('bed/acquire', { bed_id: 'bed-env' })).isError, false, 'the owner holds his environment');
    const component = await door(COMPONENT, colleague);
    const claimed = { user_id: owner.user.id, display_name: owner.user.name, teams: [], is_admin: false };
    const spoofed = await component.call('bed/release', { bed_id: 'bed-env', caller: claimed });
    assert.equal(spoofed.data.code, 'permission_denied');
    assert.deepEqual((await leaseRows()).map((row) => row.user), [owner.user.id, owner.user.id], 'nothing was released as the owner');
    const admin = await door(COMPONENT, first.admin);
    const adminSpoof = await admin.call('bed/list', { caller: claimed });
    assert.equal(adminSpoof.data.code, 'permission_denied');
    assert.deepEqual(adminSpoof.data.beds, [], 'and nothing is listed in the refusal');
    assert.equal((await component.call('bed/list', { caller: { user_id: colleague.user.id, display_name: colleague.user.name, teams: [], is_admin: false } })).isError, false, 'naming himself is no offence');
    assert.equal((await mine.call('bed/release', { bed_id: 'bed-env' })).isError, false);
    // A member the administrator disabled is nobody on the next request.
    await first.records.principals.setDisabled(first.admin.principal, outsider.user.id, true);
    assert.equal((await requestHttp(current.port, COMPONENT, { method: 'POST', headers: headers(outsider.token), body: initialize })).status, 401);
    await first.records.principals.setDisabled(first.admin.principal, outsider.user.id, false);
  });

  test('an administrator finds the member\'s calls in the call log, as calls of that member', async () => {
    const lines = (await first.records.callLog.query(first.admin.principal, { userId: colleague.user.id, limit: 200, newestFirst: false })).items;
    const tools = lines.map((line) => line.tool);
    for (const tool of ['bed/list', 'bed/acquire', 'bed/release']) assert.ok(tools.includes(tool), tool + ' is in the call log of the colleague');
    assert.ok(lines.every((line) => line.user === colleague.user.id));
    const acquire = lines.find((line) => line.tool === 'bed/acquire' && line.call_result === 'ok');
    assert.ok(acquire, 'the booking he made');
    assert.match(acquire.args_digest, /^[0-9a-f]{64}$/, 'the arguments are a digest');
    const refused = lines.find((line) => line.call_result === 'error' && line.error_code === 'permission_denied');
    assert.ok(refused, 'what was refused is there too, with the code it was refused with');
    // The administrator finds them by tool as well; another member does not see them.
    const byTool = (await first.records.callLog.query(first.admin.principal, { tool: 'bed/acquire', limit: 50 })).items;
    assert.ok(byTool.some((line) => line.user === colleague.user.id));
    assert.deepEqual((await first.records.callLog.query(outsider.principal, { limit: 200 })).items.filter((line) => line.user === colleague.user.id), []);
  });

  test('the credential the Hub hands the member\'s bot host works at the component as that member: he sees only what is shared with him, books as himself, and his own line is in the trail', async () => {
    // A stand-in for the bot host on the private socket, which keeps what the Hub hands it for a member and answers each frame with a success
    const frames: Array<{ owner: string; mcpDelegation?: { token: string; url: string } }> = [];
    const host = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      frames.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ ok: true, accepted: true }));
    });
    await new Promise<void>((resolve) => host.listen(join(first.records.dataDir, 'bot-runtime', 'host.sock'), resolve));
    try {
      await setBotProfile(first.records.vault, { name: '合成机器人', protocol: 'openai', endpoint: 'https://model.example.invalid/v1', model: 'demo', key: 'synthetic-model-key' });
      const credentialOf = async (who: TestUser): Promise<{ token: string; url: string }> => {
        const reply = await fetch(current.url + chatPath, { method: 'POST', headers: { authorization: 'Bearer ' + who.token, 'content-type': 'application/json', 'bot-client-version': '1.18.1' }, body: JSON.stringify({ action: 'discover' }) });
        assert.equal(reply.status, 200);
        const given = frames.filter((frame) => frame.owner === who.user.id).at(-1)?.mcpDelegation;
        assert.ok(given, 'the Hub handed the host a credential for him');
        return given;
      };
      // The host uses it as the Circle of a member uses his token: at the endpoint the discovery document lists, as the Bearer
      const botOf = (who: TestUser, credential: { token: string }): Promise<Door> => door(COMPONENT, { ...who, token: credential.token });
      const colleagueBot = await credentialOf(colleague);
      const outsiderBot = await credentialOf(outsider);
      assert.notEqual(colleagueBot.token, colleague.token, 'it is not the member\'s own token');

      // What he sees is what is shared with him, and the outsider's bot sees nothing
      const colleagueDoor = await botOf(colleague, colleagueBot);
      assert.deepEqual((await colleagueDoor.call('bed/list')).data.beds.map((bed: { bed_id: string }) => bed.bed_id), ['bed-env']);
      assert.deepEqual((await (await botOf(outsider, outsiderBot)).call('bed/list')).data.beds, []);
      assert.equal((await (await botOf(outsider, outsiderBot)).call('bed/acquire', { bed_id: 'bed-env' })).data.code, 'permission_denied');
      // He books through the bot: the booking is his, the trail says he did it, and the owner is told who holds the environment
      const booked = await colleagueDoor.call('bed/acquire', { bed_id: 'bed-env' });
      assert.equal(booked.isError, false, booked.text);
      const number = String(booked.data.booking_id);
      assert.deepEqual((await leaseRows()).map((row) => [row.key, row.user, row.run]), [['bed/bed-env/afamx0', colleague.user.id, number], ['bed/bed-env/client0', colleague.user.id, number]]);
      assert.equal((await bedsOf(owner)).find((bed) => bed.bed_id === 'bed-env')?.occupancy?.holder, colleague.user.name);
      assert.equal((await colleagueDoor.call('bed/release', { bed_id: 'bed-env', booking_id: number })).isError, false);
      assert.deepEqual((await trail('bed-env')).slice(-2).map((entry) => [entry.action, entry.actor_id]), [['acquire', colleague.user.id], ['release', colleague.user.id]]);
      // A credential with one character changed is nobody: the component answers as it answers a made-up token
      const changed = colleagueBot.token.slice(0, -1) + (colleagueBot.token.endsWith('0') ? '1' : '0');
      const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + changed };
      const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '0' } } });
      assert.equal((await requestHttp(current.port, COMPONENT, { method: 'POST', headers, body: initialize })).status, 401);
      assert.equal((await requestHttp(current.port, '/mcp', { method: 'POST', headers, body: initialize })).status, 401, 'as /mcp answers it');
    } finally {
      await new Promise<void>((resolve) => host.close(() => resolve()));
    }
  });

  test('a booking made through the test-bed workflow on the same devices is held in the component\'s listing without a restart, and its end is seen too', async () => {
    // The administrator publishes the workflow's inventory and lets the colleague book it, as the workflow's own scenarios do.
    const running = current.assembled;
    await running.docs.put(first.admin.principal, 'bed-topology', bytes(MANIFEST), { fileName: 'bed-topology.json' });
    const digest = (await running.docs.show('bed-topology'))!.sha256;
    const source = { ...bookingExecutorDefinition('http://127.0.0.1:1/mcp'), target: 'bed-env', manifest_sha256: digest, resources: MANIFEST.beds[0]!.devices.map((device) => 'bed/bed-env/' + device.name) };
    const executor = await addSyntheticExecutor(first.records, running.dispatch!.registry, first.admin.principal, source, 'synthetic-booking-key');
    await first.records.authorizations.assignResource(first.admin.principal, executor.id, colleague.user.id);
    await running.registry.assign(first.admin.principal, colleague.user.id, 'test-bed');
    // Free before; the colleague's Circle books one device through the workflow (start_run of test-bed), on the Hub's own endpoint.
    assert.deepEqual((await bedsOf(owner)).find((bed) => bed.bed_id === 'bed-env')?.occupancy, null);
    const hub = await door('/mcp', colleague);
    const started = await hub.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, parameters: { action: 'acquire', bed: 'bed-env', need: { devices: [{ type: 'client', count: 1 }] } } });
    assert.equal(started.isError, false, JSON.stringify(started.data.errors));
    const run = started.data.run.run as string;
    assert.deepEqual((await leaseRows()).map((row) => [row.key, row.user, row.run]), [['bed/bed-env/client0', colleague.user.id, run]]);
    // The owner asks the component, which was not restarted: the environment is held, by whom, under which booking.
    const held = (await bedsOf(owner)).find((bed) => bed.bed_id === 'bed-env');
    assert.equal(held?.occupancy?.holder, colleague.user.name);
    const blocked = await (await door(COMPONENT, owner)).call('bed/acquire', { bed_id: 'bed-env' });
    assert.equal(blocked.data.code, 'occupied');
    assert.match(blocked.text, new RegExp(colleague.user.name));
    assert.equal((await (await door(COMPONENT, owner)).call('bed/match', {})).data.occupied_beds[0].holder, colleague.user.name);
    // The workflow lets it go, and the component sees the environment free at once.
    const released = await hub.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, predecessor: run, parameters: { action: 'release', booking: run } });
    assert.equal(released.isError, false, JSON.stringify(released.data.errors));
    assert.deepEqual(await leaseRows(), []);
    assert.equal((await bedsOf(owner)).find((bed) => bed.bed_id === 'bed-env')?.occupancy, null);
    assert.equal((await (await door(COMPONENT, owner)).call('bed/acquire', { bed_id: 'bed-env' })).isError, false);
  });

  // ---------------------------------------------------------------- what a booking of an environment is (the record of 2026-12-20)

  /** The lease rows under bed-env as the Hub that is running now reads them. */
  const heldRows = async () => (await leaseRows()).filter((row) => row.key.startsWith('bed/bed-env/'));
  /** An administrator lets go of whatever is held, so that a test starts from nothing held. */
  const letGoOfAll = async (): Promise<void> => {
    const keys = (await leaseRows()).map((row) => row.key);
    if (keys.length > 0) await current.assembled.leases.forceRelease({ keys, by: first.admin.principal.id, reason: '合成：下一个测试从没有占用开始' });
    assert.deepEqual(await leaseRows(), []);
  };
  let ownerMayStartRuns = false;
  /** The owner is given the booking workflow and the executor that covers the environment, as the colleague was, so that he can start a run of it himself. */
  const letTheOwnerStartRuns = async (): Promise<void> => {
    if (ownerMayStartRuns) return;
    const running = current.assembled;
    const executor = (await running.dispatch!.registry.sources(first.admin.principal)).find((entry) => entry.source.target === 'bed-env' && entry.source.resources.length > 0)!;
    await running.registry.assign(first.admin.principal, owner.user.id, 'test-bed');
    await first.records.authorizations.assignResource(first.admin.principal, executor.id, owner.user.id);
    ownerMayStartRuns = true;
  };
  /** A run of the booking workflow that takes what 'parameters' ask of bed-env, started as a member's Circle starts it, on the Hub's own endpoint. */
  const takenThrough = async (who: TestUser, parameters: Record<string, unknown>, predecessor?: string): Promise<string> => {
    const started = await (await door('/mcp', who)).call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, ...(predecessor === undefined ? {} : { predecessor }), parameters: { action: 'acquire', bed: 'bed-env', ...parameters } });
    assert.equal(started.isError, false, JSON.stringify(started.data.errors));
    return String(started.data.run.run);
  };
  const BOTH_DEVICES = { need: { devices: [{ type: 'load-balancer', count: 1 }, { type: 'client', count: 1 }] } };
  const ONE_ADDRESS = { addresses: { segment: '192.0.2.64/26', count: 1 } };
  const ADDRESS_KEY = /^bed\/bed-env\/ip\/192\.0\.2\.\d+$/;
  type Occupancy = { holder: string; since: string; held_by_caller?: boolean; booking_id?: string } | null;
  const occupancyOf = async (who: TestUser): Promise<Occupancy | undefined> => ((await bedsOf(who)) as Array<{ bed_id: string; occupancy: Occupancy }>).find((bed) => bed.bed_id === 'bed-env')?.occupancy;
  const matched = async (who: TestUser) => (await (await door(COMPONENT, who)).call('bed/match', {})).data;
  const ownBookingNumbers = async (who: TestUser): Promise<string[]> => (await matched(who)).own_bookings.map((own: { booking_id: string }) => own.booking_id);
  /**
   * What the owner's own session ended with on 2026-12-20: his booking of the environment was let go through the component, which ends the
   * rows of that run, and one address of the environment's segment that a later run of that booking's lineage had taken stays held. The run
   * that holds the address is returned.
   */
  const leaveOnlyAnAddress = async (): Promise<string> => {
    await letGoOfAll();
    await letTheOwnerStartRuns();
    const mine = await door(COMPONENT, owner);
    const booked = await mine.call('bed/acquire', { bed_id: 'bed-env' });
    assert.equal(booked.isError, false, booked.text);
    const stray = await takenThrough(owner, ONE_ADDRESS, String(booked.data.booking_id));
    assert.equal((await mine.call('bed/release', { bed_id: 'bed-env' })).isError, false);
    const rows = await heldRows();
    assert.deepEqual(rows.map((row) => [row.user, row.run]), [[owner.user.id, stray]], 'only the address is held now, by the later run');
    assert.match(rows[0]!.key, ADDRESS_KEY);
    return stray;
  };

  test('an address of the environment that an older run of the member still holds is not his booking of it: bed/match, bed/list and bed/release go by the run that holds the devices', async () => {
    const stray = await leaveOnlyAnAddress();
    const devices = await takenThrough(owner, BOTH_DEVICES);
    const rows = await heldRows();
    const address = rows.find((row) => row.run === stray)!;
    const taken = rows.filter((row) => row.run === devices);
    assert.deepEqual(taken.map((row) => row.key).sort(), ['bed/bed-env/afamx0', 'bed/bed-env/client0'], 'the new booking holds the devices');
    assert.ok(address.since < taken[0]!.since, 'the address is older than the booking of the devices: it is the earliest row the leases hold under the environment');
    // The booking he holds is the one that holds the devices, with its time; the older address gives it neither its number nor its time.
    assert.deepEqual((await matched(owner)).own_bookings, [{ bed_id: 'bed-env', booking_id: devices, since: taken[0]!.since, eligible: true }]);
    const mine = await occupancyOf(owner);
    assert.deepEqual([mine?.holder, mine?.held_by_caller, mine?.booking_id, mine?.since], [owner.user.name, true, devices, taken[0]!.since]);
    // A colleague is told who holds the environment, and since when its devices are held, not since when an address is.
    const seen = await occupancyOf(colleague);
    assert.deepEqual([seen?.holder, seen?.held_by_caller, seen?.booking_id, seen?.since], [owner.user.name, false, undefined, taken[0]!.since]);
    // Letting go of his booking lets go of the devices, and of nothing the booking does not hold.
    const released = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
    assert.equal(released.isError, false, released.text);
    assert.ok(released.text.includes(devices), released.text);
    assert.deepEqual((await heldRows()).map((row) => row.run), [stray], 'the devices are free and the address is as it was');
  });

  test('while only an address of the environment is held, nobody holds the environment: it is free, the member who holds the address has no booking, and taking it books the devices anew', async () => {
    const stray = await leaveOnlyAnAddress();
    for (const who of [owner, colleague]) assert.equal(await occupancyOf(who), null, who.user.name);
    const seen = await matched(owner);
    assert.deepEqual([seen.own_bookings, seen.occupied_beds], [[], []]);
    assert.equal(seen.available_count, (await bedsOf(owner)).length, 'the environment with an address held counts as free, as the one nobody holds anything of does');
    const again = await (await door(COMPONENT, owner)).call('bed/acquire', { bed_id: 'bed-env' });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.already_held, undefined, 'an address is not a booking that is handed back');
    const booking = String(again.data.booking_id);
    assert.notEqual(booking, stray);
    const rows = await heldRows();
    assert.deepEqual(rows.filter((row) => row.run === booking).map((row) => row.key).sort(), ['bed/bed-env/afamx0', 'bed/bed-env/client0'], 'the devices are held by the new booking');
    assert.equal(rows.filter((row) => row.run === stray).length, 1, 'and the address by the run that held it');
    assert.deepEqual(await ownBookingNumbers(owner), [booking]);
    assert.equal((await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' })).isError, false);
  });

  test('a member who holds devices of the environment under two bookings of his own is handed both', async () => {
    await letGoOfAll();
    const lowest = await takenThrough(colleague, { need: { devices: [{ type: 'load-balancer', count: 1 }] } });
    const next = await takenThrough(colleague, { need: { devices: [{ type: 'client', count: 1 }] } });
    const rows = await heldRows();
    const since = (run: string) => rows.find((row) => row.run === run)!.since;
    assert.deepEqual((await matched(colleague)).own_bookings, [
      { bed_id: 'bed-env', booking_id: lowest, since: since(lowest), eligible: true },
      { bed_id: 'bed-env', booking_id: next, since: since(next), eligible: true },
    ]);
    // The owner, who holds none of it, is handed none of it.
    assert.deepEqual((await matched(owner)).own_bookings, []);
    await letGoOfAll();
  });

  test('an address of the environment that somebody else holds neither hides the booking of the member who holds its devices nor stops him from letting it go', async () => {
    await letGoOfAll();
    const theirs = await takenThrough(colleague, ONE_ADDRESS);
    const mine = await door(COMPONENT, owner);
    // Nobody holds the environment: he is not told that somebody does, and he books it.
    assert.equal(await occupancyOf(owner), null);
    const booked = await mine.call('bed/acquire', { bed_id: 'bed-env' });
    assert.equal(booked.isError, false, booked.text);
    const booking = String(booked.data.booking_id);
    // The address is older than his booking, and the booking is his; the colleague, whose address it is, is told who holds the environment.
    assert.deepEqual(await ownBookingNumbers(owner), [booking]);
    const seen = await occupancyOf(colleague);
    assert.deepEqual([seen?.holder, seen?.held_by_caller, seen?.booking_id], [owner.user.name, false, undefined]);
    assert.deepEqual((await matched(colleague)).own_bookings, [], 'an address is nobody\'s booking, not even its holder\'s');
    // The address is the colleague's and stays his: letting go of the booking is the owner's, and it ends his rows only.
    const released = await mine.call('bed/release', { bed_id: 'bed-env' });
    assert.equal(released.isError, false, released.text);
    assert.deepEqual((await heldRows()).map((row) => [row.user, row.run]), [[colleague.user.id, theirs]]);
    await letGoOfAll();
  });

  test('an environment of which only an address is held cannot be unregistered, and the refusal says that an address of its segments is held, not a booking', async () => {
    const stray = await leaveOnlyAnAddress();
    const refused = await (await door(COMPONENT, owner)).call('bed/unregister', { bed_id: 'bed-env', reason: '合成：这个环境名不用了' });
    assert.equal(refused.isError, true, refused.text);
    assert.equal(refused.data.code, 'occupied');
    assert.doesNotMatch(refused.text, /booking/, 'an address is nobody\'s booking, so none is held and none is waited for');
    // Nothing was let go and nothing was withdrawn: the address is still the run's, and the name is still the owner's.
    assert.deepEqual((await heldRows()).map((row) => row.run), [stray]);
    assert.deepEqual((await current.assembled.leases.registrations('bed/bed-env/')).map((row) => row.owner), [owner.user.id]);
    await letGoOfAll();
  });

  // ---------------------------------------------------------------- letting go of an address that no booking holds (decision 269, the owner's answer of 2026-12-20)

  /** The address a held row stands for: what follows bed/bed-env/ip/ in its key. */
  const addressOf = (row: { key: string }): string => row.key.slice('bed/bed-env/ip/'.length);
  /** The runs the Hub's records say were started with this run as their predecessor: what let go of a run's rows is one of them. */
  const startedFrom = async (run: string) =>
    (await first.records.store.find<{ pack: string; parameters: Record<string, unknown> }>({ kind: 'run', key: 'runs.predecessor', value: run, limit: 20 })).items.map((record) => record.body);

  test('a member who holds only addresses of the environment lets them go with bed/release: by the booking workflow\'s release run, his own rows only, and with a run number only that run\'s', async () => {
    const stray = await leaveOnlyAnAddress();
    const second = await takenThrough(owner, ONE_ADDRESS);
    const theirs = await takenThrough(colleague, ONE_ADDRESS);
    const rows = await heldRows();
    assert.deepEqual(rows.map((row) => row.run).sort(), [stray, second, theirs].sort(), 'two addresses of the owner, one of the colleague');
    const addressOfRun = (run: string): string => addressOf(rows.find((row) => row.run === run)!);
    const mine = await door(COMPONENT, owner);
    assert.equal(await occupancyOf(owner), null, 'no booking is held: the environment is free');
    // The run he names: only the address that run holds.
    const one = await mine.call('bed/release', { bed_id: 'bed-env', booking_id: second });
    assert.equal(one.isError, false, one.text);
    assert.deepEqual(one.data.released_addresses, [addressOfRun(second)]);
    assert.deepEqual((await heldRows()).map((row) => row.run).sort(), [stray, theirs].sort());
    // No number: what is left of his own. The colleague's address is not his and stays.
    const rest = await mine.call('bed/release', { bed_id: 'bed-env' });
    assert.equal(rest.isError, false, rest.text);
    assert.deepEqual(rest.data.released_addresses, [addressOfRun(stray)]);
    assert.deepEqual((await heldRows()).map((row) => [row.user, row.run]), [[colleague.user.id, theirs]]);
    // Each was let go by a run of the booking workflow that names the run holding the address as its booking and its predecessor.
    for (const run of [stray, second]) {
      assert.deepEqual((await startedFrom(run)).map((body) => [body.pack.split('@')[0], body.parameters.action, body.parameters.booking]), [['test-bed', 'release', run]]);
    }
    assert.deepEqual(await startedFrom(theirs), [], 'nothing was started for the address that is not his');
    // What was done is in the trail, as his: one entry for each call that let something go.
    assert.deepEqual((await trail('bed-env')).slice(-2).map((entry) => [entry.action, entry.actor_id]), [['release_addresses', owner.user.id], ['release_addresses', owner.user.id]]);
    // Nothing of his is held now: the same call is the free answer it was, and lets go of nothing.
    const again = await mine.call('bed/release', { bed_id: 'bed-env' });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.released, false);
    assert.equal(again.data.released_addresses, undefined);
    assert.deepEqual((await heldRows()).map((row) => row.run), [theirs]);
    await letGoOfAll();
  });

  test('while a job still runs on an address, bed/release does not let it go', async () => {
    const stray = await leaveOnlyAnAddress();
    const dispatch = current.assembled.dispatch!;
    const real = dispatch.activeLeaseJobs;
    dispatch.activeLeaseJobs = async (keys) => keys.map((key) => ({ key, job: 'job_synthetic_unfinished' }));
    try {
      const refused = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
      assert.equal(refused.isError, true, refused.text);
      assert.equal(refused.data.code, 'occupied');
      assert.deepEqual((await heldRows()).map((row) => row.run), [stray], 'the address is still held');
      assert.deepEqual(await startedFrom(stray), [], 'and no run was started to let it go');
    } finally {
      dispatch.activeLeaseJobs = real;
    }
    const released = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
    assert.equal(released.isError, false, released.text);
    assert.deepEqual(await heldRows(), [], 'once no job runs on it, the same call lets it go');
  });

  test('when the release stops after one address of his has ended, the answer says which ended, the other stays held, and the same call lets it go later', async () => {
    const stray = await leaveOnlyAnAddress();
    const second = await takenThrough(owner, ONE_ADDRESS);
    const rows = await heldRows();
    const runs = current.assembled.runs;
    const real = runs.startRun;
    let releases = 0;
    // The second release run of the call is refused, as the engine refuses a run it cannot start.
    runs.startRun = async (user, input, context) =>
      input.parameters?.action === 'release' && ++releases === 2 ? { call_result: 'error', errors: [{ code: 'SOURCE_UNAVAILABLE', message: '合成：这一次放不掉' }] } : real(user, input, context);
    try {
      const stopped = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
      assert.equal(stopped.isError, true, stopped.text);
      assert.ok(stopped.text.startsWith('Temporarily unavailable: '), 'a refusal begins with its category, whatever else it says: ' + stopped.text);
      assert.deepEqual(stopped.data.released_addresses, [addressOf(rows.find((row) => row.run === stray)!)], 'the address that ended is named');
      assert.deepEqual((await heldRows()).map((row) => row.run), [second], 'the address of the run that was refused is still held');
    } finally {
      runs.startRun = real;
    }
    assert.deepEqual((await trail('bed-env')).slice(-1).map((entry) => [entry.action, entry.actor_id]), [['release_addresses', owner.user.id]], 'what ended is in what was done');
    const rest = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
    assert.equal(rest.isError, false, rest.text);
    assert.deepEqual(rest.data.released_addresses, [addressOf(rows.find((row) => row.run === second)!)]);
    assert.deepEqual(await heldRows(), []);
  });

  test('a call of his that finds its address already let go by an overlapping call of his is not told that it let it go, and adds nothing to what was done', async () => {
    const stray = await leaveOnlyAnAddress();
    const address = addressOf((await heldRows())[0]!);
    const runs = current.assembled.runs;
    const real = runs.startRun;
    const done = (await trail('bed-env')).length;
    let retried = false;
    let retry: Answer | undefined;
    // While the call is about to start its release run, another call of his (a client's retry) is carried through: the retry lets the
    // address go, and the call that was about to find it finds it gone.
    runs.startRun = async (user, input, context) => {
      if (!retried && input.parameters?.action === 'release') {
        retried = true;
        retry = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
      }
      return real(user, input, context);
    };
    let call: Answer;
    try {
      call = await (await door(COMPONENT, owner)).call('bed/release', { bed_id: 'bed-env' });
    } finally {
      runs.startRun = real;
    }
    assert.ok(retry, 'the retry was carried through');
    assert.equal(retry.isError, false, retry.text);
    assert.deepEqual(retry.data.released_addresses, [address], 'the retry let it go');
    assert.equal(call.isError, false, call.text);
    assert.equal(call.data.released, false);
    assert.equal(call.data.released_addresses, undefined, 'the call that found it gone claims nothing');
    assert.deepEqual(await heldRows(), []);
    assert.deepEqual((await startedFrom(stray)).map((body) => body.parameters.action), ['release'], 'one release run, the retry\'s');
    assert.deepEqual((await trail('bed-env')).slice(done).map((entry) => [entry.action, entry.actor_id]), [['release_addresses', owner.user.id]], 'the address was let go once and is in what was done once');
  });

  test('a run named by booking_id whose predecessor still holds an address of his is refused without naming a holder and lets go of nothing; the call without it lets go of both', async () => {
    await letGoOfAll();
    await letTheOwnerStartRuns();
    const earlier = await takenThrough(owner, ONE_ADDRESS);
    const later = await takenThrough(owner, ONE_ADDRESS, earlier);
    const mine = await door(COMPONENT, owner);
    const refused = await mine.call('bed/release', { bed_id: 'bed-env', booking_id: later });
    assert.equal(refused.isError, true, refused.text);
    assert.equal(refused.data.code, 'occupied');
    assert.doesNotMatch(refused.text, new RegExp(owner.user.name), 'nobody else holds anything: the answer does not say that somebody just took it');
    assert.equal(refused.data.released_addresses, undefined);
    assert.deepEqual((await heldRows()).map((row) => row.run).sort(), [earlier, later].sort(), 'nothing was let go');
    // Without a run number it goes earliest first, and the later run holds nothing but its own address by then.
    const rest = await mine.call('bed/release', { bed_id: 'bed-env' });
    assert.equal(rest.isError, false, rest.text);
    assert.equal(rest.data.released_addresses.length, 2);
    assert.deepEqual(await heldRows(), []);
  });

  test('a client that was given only the component\'s address signs in there by the standard authorization, and the token it gets calls the component', async () => {
    const endpoint = current.url + COMPONENT;
    // RFC 9728: the challenge names the metadata of this endpoint, which says the resource is this endpoint and the Hub its authorization server.
    const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '0' } } });
    const none = await requestHttp(current.port, COMPONENT, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: initialize });
    const named = /resource_metadata="([^"]+)"/.exec(String(none.headers['www-authenticate']))?.[1];
    assert.equal(named, current.url + '/.well-known/oauth-protected-resource' + COMPONENT);
    const metadata = await requestHttp(current.port, new URL(named).pathname);
    assert.equal(metadata.status, 200, metadata.body);
    assert.deepEqual(JSON.parse(metadata.body), { resource: endpoint, authorization_servers: [current.url], bearer_methods_supported: ['header'], resource_name: '自动化环境管理' });
    assert.equal((await requestHttp(current.port, '/.well-known/oauth-protected-resource/components/not-hosted/mcp')).status, 404, 'a component this Hub does not host has no metadata');

    // The official SDK client with no token and nothing but the address: it reads the metadata, registers and is sent to authorize for this endpoint.
    const signIn = new StandardSignIn();
    await assert.rejects(new Client({ name: 'synthetic-standard-client', version: '0.0.0' }, sharedValidator).connect(new StreamableHTTPClientTransport(new URL(endpoint), { authProvider: signIn })), UnauthorizedError);
    const authorization = signIn.authorization;
    assert.ok(authorization, 'the client was sent to the authorization endpoint');
    assert.equal(authorization.origin, current.url);
    assert.equal(authorization.searchParams.get('resource'), endpoint);

    // The member, signed in to the console, approves on the page the authorization endpoint leads to; the page names the address asked for.
    const browser = await openConsole({ port: current.port }, outsider.token);
    const opened = await browser.send(authorization.pathname + authorization.search);
    assert.equal(opened.status, 303, opened.body);
    const page = String(opened.headers.location);
    const bound = ([] as string[]).concat(opened.headers['set-cookie'] ?? []).find((value) => value.startsWith('circle_hub_authorize='))?.split(';')[0];
    assert.ok(bound, 'the request belongs to this browser');
    const cookie = `circle_hub_session=${browser.sessionCookie}; ${bound}`;
    const confirm = await requestHttp(current.port, page, { headers: { cookie } });
    assert.equal(confirm.status, 200, confirm.body);
    assert.ok(confirm.body.includes(endpoint), 'the confirm page shows the address the client asked for');
    const field = (name: string): string => new RegExp(`name="${name}" value="([^"]+)"`).exec(confirm.body)?.[1] ?? '';
    const approved = await requestHttp(current.port, page, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: current.url, cookie }, body: new URLSearchParams({ csrf: field('csrf'), step: 'decide', decision: 'approve', account: field('account') }).toString() });
    assert.equal(approved.status, 303, approved.body);
    const code = new URL(String(approved.headers.location)).searchParams.get('code');
    assert.ok(code, 'the approval leads back to the client with a code');

    // The client exchanges the code and calls the component: its tools, as the member who approved (the outsider sees no environment).
    await new StreamableHTTPClientTransport(new URL(endpoint), { authProvider: signIn }).finishAuth(code);
    const client = new Client({ name: 'synthetic-standard-client', version: '0.0.0' }, sharedValidator);
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { authProvider: signIn }));
    assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name).sort(), TOOLS);
    const listed = (await client.callTool({ name: 'bed/list', arguments: {} })) as { isError?: boolean; structuredContent?: { beds?: unknown[] } };
    assert.equal(listed.isError === true, false);
    assert.deepEqual(listed.structuredContent?.beds, [], 'what the member who approved may see, no more');
    await client.close();
    const lines = (await first.records.callLog.query(first.admin.principal, { userId: outsider.user.id, tool: 'bed/list', limit: 20 })).items;
    assert.ok(lines.some((line) => line.call_result === 'ok'), 'the call is in the call log as a call of that member');
    // The token is the member's Hub token: /mcp takes it as well (D06 R[8], the same check at every MCP endpoint of the Hub).
    const hub = await Door.open(current.url + '/mcp', signIn.saved!.access_token);
    doors.push(hub);
    assert.deepEqual(await hub.tools(), SIX);

    // An address that is no MCP endpoint of this Hub is refused with a page, before anybody is asked.
    const elsewhere = new URL(authorization.href);
    elsewhere.searchParams.set('resource', current.url + '/components/not-hosted/mcp');
    assert.equal((await browser.send(elsewhere.pathname + elsewhere.search)).status, 400);
  });
});
