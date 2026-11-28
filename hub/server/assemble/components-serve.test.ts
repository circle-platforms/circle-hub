// `circle-hub serve` with the production assembly brings the component up by itself (D06 R[8]): nothing is started by the test and
// nothing is configured for it. A member with his own token reaches its tools at /components/automation-platform/mcp while /mcp
// keeps its six, an environment he registered is still there when serve is started again on the same database, and his calls are in
// the call log. The OS isolation probe is left out (the test is about what serve brings up and runs where the sandbox is missing too);
// every other step of the production assembly is the one serve runs.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { KnowledgeSyncDiscovery } from '../../../contracts/src/sync.ts';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS } from '../../../packs/system/automation-platform/api.ts';
import { openRecords } from '../../records/index.ts';
import type { AssemblyModule } from '../api.ts';
import { loadServerConfig } from '../main.ts';
import { createAssembly } from './hub.ts';
import { openCliHarness, type CliHarness, type Deployment } from './test-cli.ts';

let harness: CliHarness;
before(async () => {
  harness = await openCliHarness();
});
after(async () => {
  await harness?.close();
});

const assembly = async (): Promise<AssemblyModule> => ({ ...((await import('../assemble.ts')) as AssemblyModule), assemble: createAssembly({ requireOsIsolation: false }) });

/** Runs `serve` of the deployment while the test does its work, and stops it afterwards: it must stop with exit code 0. */
async function serving(deployment: Deployment, whileServing: (url: string) => Promise<void>): Promise<void> {
  let stop: () => void = () => {};
  const stopped = new Promise<void>((resolve) => (stop = resolve));
  let url = '';
  const run = deployment.run(['serve'], { assembly, stopSignal: () => stopped, onListening: (info) => (url = info.url) });
  for (let i = 0; i < 400 && url === ''; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  try {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/, 'serve is listening');
    await whileServing(url);
  } finally {
    stop();
    const result = await run;
    assert.equal(result.code, 0, result.text);
  }
}

const inventory = (bedId: string) => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bedId,
  jump_host: '192.0.2.50',
  gateway_endpoint: 'http://192.0.2.50:8443/mcp',
  devices: [
    { name: 'dut0', role: 'dut', model: 'M-1', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], installed_build: 'Rel_SYN_1', dispatch_target: true, health: 'healthy' },
    { name: 'client0', role: 'client', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], dispatch_target: false, health: 'healthy' },
  ],
  capabilities: { labels: {}, licenses: ['LIC_SYN'] },
  reserved_ips: [],
});

async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: 'serve-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
  return client;
}

test('serve hosts the component with nothing to start or configure: discovery lists it on the origin of the request, a member reaches its tools with his token, and what he registers is there after serve is started again', async () => {
  const deployment = await harness.deployment();
  const config = loadServerConfig(deployment.env);
  const kit = await openRecords(config, { migrate: false });
  let adminId = '';
  let memberId = '';
  let token = '';
  try {
    const boot = await kit.principals.bootstrapAdmin('管理员');
    adminId = boot.user.id;
    const by = { id: boot.user.id, name: boot.user.name, role: boot.user.role };
    const member = await kit.principals.createUser(by, '成员甲', 'user');
    memberId = member.id;
    token = (await kit.principals.issueToken(by, member.id, 'serve test')).token;
  } finally {
    await kit.close();
  }
  const toolNames = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.map((tool) => tool.name).sort();

  await serving(deployment, async (url) => {
    const document = KnowledgeSyncDiscovery.parse(await (await fetch(url + '/.well-known/knowledge-sync')).json());
    assert.deepEqual(document.components, [{ id: 'automation-platform', title: '自动化环境管理', endpoint: url + '/components/automation-platform/mcp' }]);
    const unauthenticated = await fetch(document.components![0]!.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    assert.equal(unauthenticated.status, 401);
    assert.match(unauthenticated.headers.get('www-authenticate') ?? '', /^Bearer realm="circle-hub"/);
    const component = await connect(document.components![0]!.endpoint, token);
    const hub = await connect(url + '/mcp', token);
    try {
      assert.deepEqual((await component.listTools()).tools.map((tool) => tool.name).sort(), toolNames);
      assert.deepEqual((await hub.listTools()).tools.map((tool) => tool.name).sort(), ['get_nodes', 'list_task_packs', 'resolve_reference', 'start_run', 'submit_result', 'upload_file']);
      const registered = await component.callTool({ name: 'bed/register', arguments: { inventory: inventory('bed-serve-1') } });
      assert.equal(registered.isError, false, JSON.stringify(registered));
      const booked = (await component.callTool({ name: 'bed/acquire', arguments: { bed_id: 'bed-serve-1' } })) as { isError?: boolean; structuredContent?: { booking_id?: string } };
      assert.equal(booked.isError, false, JSON.stringify(booked));
      assert.match(String(booked.structuredContent?.booking_id), /^run_[0-9a-z]{26}$/);
    } finally {
      await component.close();
      await hub.close();
    }
  });

  // serve is started again on the same database and data root: the environment, its owner and who holds it are still there.
  await serving(deployment, async (url) => {
    const component = await connect(url + '/components/automation-platform/mcp', token);
    try {
      const listed = (await component.callTool({ name: 'bed/list', arguments: {} })) as { structuredContent?: { beds?: Array<{ bed_id: string; owner: string; occupancy: { holder: string } | null }> } };
      assert.deepEqual(listed.structuredContent?.beds?.map((bed) => [bed.bed_id, bed.owner, bed.occupancy?.holder]), [['bed-serve-1', '成员甲', '成员甲']]);
    } finally {
      await component.close();
    }
  });

  const after = await openRecords(config, { migrate: false });
  try {
    const admin = { id: adminId, name: '管理员', role: 'admin' as const };
    const lines = (await after.callLog.query(admin, { userId: memberId, limit: 100, newestFirst: false })).items;
    assert.deepEqual(lines.filter((line) => line.tool.startsWith('bed/')).map((line) => [line.tool, line.call_result]), [['bed/register', 'ok'], ['bed/acquire', 'ok'], ['bed/list', 'ok']]);
    assert.ok(lines.every((line) => line.user === memberId));
  } finally {
    await after.close();
  }
});
