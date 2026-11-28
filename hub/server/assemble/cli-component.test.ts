// circle-hub component list, in-process on a temporary socket-only PostgreSQL as the runtime role, against a Hub that serve really runs:
// the components the installed assembly brings up with their addresses, whether the running Hub serves them (what its discovery document
// says), and what they say of themselves, as text and as JSON; for administrators only and read-only. Synthetic names and rows.
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import pg from 'pg';
import type { HostedComponent } from '../../ports.ts';
import { osIsolationAvailable } from '../../rules/api.ts';
import type { AssemblyModule, ListenInfo } from '../api.ts';
import { adminCommands } from '../cli-admin.ts';
import { listingLines, type ComponentListing } from '../cli-component.ts';
import { createAssembly, type AssemblyOptions } from './hub.ts';
import { memoryOperatorTokens } from './operator-token.ts';
import { openCliHarness, type CliHarness, type Deployment, type RunResult } from './test-cli.ts';

let harness: CliHarness;
let requireOsIsolation: boolean;
before(async () => {
  harness = await openCliHarness();
  requireOsIsolation = await osIsolationAvailable();
});
after(() => harness?.close());

interface Admin {
  deployment: Deployment;
  run(argv: string[], env?: Record<string, string>): Promise<RunResult>;
  sql<R extends pg.QueryResultRow>(text: string, values?: unknown[]): Promise<R[]>;
  token: string;
  /** Runs serve with this assembly while the test does its work, and stops it afterwards. */
  serving(assembly: AssemblyOptions, whileServing: (info: ListenInfo) => Promise<void>): Promise<void>;
}

async function setup(assembly: AssemblyOptions = {}): Promise<Admin> {
  const deployment = await harness.deployment();
  const tokens = memoryOperatorTokens(null, '测试令牌存储');
  const module = async (): Promise<AssemblyModule> => ({
    assemble: createAssembly({ requireOsIsolation }),
    registerCommands: (register) => { for (const command of adminCommands({ tokens: () => tokens, assembly: { requireOsIsolation, ...assembly } })) register(command); },
  });
  const run = (argv: string[], env: Record<string, string> = {}) => deployment.run(argv, { assembly: module, operatorTokens: () => tokens }, env);
  const created = await run(['init-admin', 'synthetic-admin']);
  assert.equal(created.code, 0, created.text);
  const sql = async <R extends pg.QueryResultRow>(text: string, values: unknown[] = []): Promise<R[]> => {
    const client = new pg.Client({ host: harness.postgres.socketDir, port: harness.postgres.config.port, user: harness.postgres.config.user, database: deployment.env.CIRCLE_HUB_DATABASE_NAME });
    await client.connect();
    try {
      return (await client.query<R>(text, values)).rows;
    } finally {
      await client.end();
    }
  };
  const serving = async (served: AssemblyOptions, whileServing: (info: ListenInfo) => Promise<void>): Promise<void> => {
    let listening: ListenInfo | undefined;
    let stop = (): void => {};
    const stopped = new Promise<void>((resolve) => { stop = resolve; });
    const running = deployment.run(['serve'], { assembly: async () => ({ assemble: createAssembly({ requireOsIsolation, ...served }) }), keyProvider: () => deployment.key, stopSignal: () => stopped, onListening: (info) => { listening = info; } });
    for (let i = 0; i < 400 && !listening; i++) await new Promise((resolve) => setTimeout(resolve, 25));
    try {
      assert.ok(listening, 'serve is listening');
      await whileServing(listening);
    } finally {
      stop();
      const result = await running;
      assert.equal(result.code, 0, result.text);
    }
  };
  return { deployment, run, sql, token: tokens.value!, serving };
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

const listed = async (admin: Admin, env: Record<string, string> = {}): Promise<{ text: string[]; json: ComponentListing; stderr: string[] }> => {
  const text = await admin.run(['component', 'list'], env);
  assert.equal(text.code, 0, text.text);
  const json = await admin.run(['component', 'list', '--json'], env);
  assert.equal(json.code, 0, json.text);
  return { text: text.out, json: JSON.parse(json.out.join('\n')) as ComponentListing, stderr: [...text.err, ...json.err] };
};

describe('circle-hub component list', () => {
  test('against a Hub that is running: the component, the address on the Hub\'s own listener, that it is served, and what it says of itself, in text and in JSON alike', async () => {
    const admin = await setup();
    await admin.serving({}, async (info) => {
      // The administrator registers one environment through the component and books it: what the component then says of itself.
      const client = new Client({ name: 'synthetic', version: '0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${info.url}/components/automation-platform/mcp`), { requestInit: { headers: { authorization: 'Bearer ' + admin.token } } }));
      try {
        assert.equal((await client.callTool({ name: 'bed/register', arguments: { inventory: inventory('bed-a') } })).isError, false);
        assert.equal((await client.callTool({ name: 'bed/acquire', arguments: { bed_id: 'bed-a' } })).isError, false);
      } finally {
        await client.close();
      }
      const before = (await admin.sql<{ n: number }>('SELECT count(*)::int AS n FROM records'))[0]!.n;
      const { text, json, stderr } = await listed(admin, { CIRCLE_HUB_PORT: String(info.port) });
      const address = `http://127.0.0.1:${info.port}/components/automation-platform/mcp`;
      assert.deepEqual(json, {
        origin: `http://127.0.0.1:${info.port}`,
        asked: { answered: true, why: null },
        components: [{
          place: 1,
          id: 'automation-platform',
          title: '自动化环境管理',
          endpoint: address,
          served: true,
          reason: null,
          facts: [{ label: '已登记的环境', value: 1 }, { label: '现在被占用的环境', value: 1 }],
        }],
      });
      assert.deepEqual(text, [
        '自动化环境管理（automation-platform）',
        `  入口地址：${address}`,
        '  在服务：是',
        '  组件自己报告：',
        '    已登记的环境：1',
        '    现在被占用的环境：1',
        '',
        '入口地址按这台机器上 Hub 的监听地址写；成员的客户端连接这个 Hub 时自己加上这些入口，不用手填。',
      ]);
      assert.deepEqual(stderr, []);
      assert.equal((await admin.sql<{ n: number }>('SELECT count(*)::int AS n FROM records'))[0]!.n, before, 'read-only: nothing was written to the records');
    });
  });

  test('a Hub that answers and does not list the component: not served, with where the reason is; the numbers are still read', async () => {
    const admin = await setup();
    await admin.serving({ components: false }, async (info) => {
      const { text, json } = await listed(admin, { CIRCLE_HUB_PORT: String(info.port) });
      assert.equal(json.asked.answered, true);
      const [row] = json.components;
      assert.equal(row?.served, false);
      assert.match(row?.reason ?? '', /运行中的 Hub 没有列出它/);
      assert.match(row?.reason ?? '', /第 1 个托管组件没有启动/);
      assert.match(row?.reason ?? '', /版本不带它/);
      assert.deepEqual(row?.facts, [{ label: '已登记的环境', value: 0 }, { label: '现在被占用的环境', value: 0 }], 'zero is known here: the records were read and hold none');
      assert.ok(text.includes('  在服务：否。' + row!.reason), text.join('\n'));
    });
  });

  test('no Hub answers: whether it is served is unknown and says why, and the numbers are read from the Hub\'s records all the same', async () => {
    const admin = await setup();
    // A port nobody listens on: one that was just given up.
    const free = await new Promise<number>((resolve) => { const probe = createServer(); probe.listen(0, '127.0.0.1', () => { const port = (probe.address() as { port: number }).port; probe.close(() => resolve(port)); }); });
    const { text, json } = await listed(admin, { CIRCLE_HUB_PORT: String(free) });
    assert.equal(json.asked.answered, false);
    assert.match(json.asked.why ?? '', /连不上（ECONNREFUSED）/);
    const [row] = json.components;
    assert.equal(row?.served, null);
    assert.match(row?.reason ?? '', /没有问到运行中的 Hub/);
    assert.equal(row?.endpoint, `http://127.0.0.1:${free}/components/automation-platform/mcp`);
    assert.deepEqual(row?.facts, [{ label: '已登记的环境', value: 0 }, { label: '现在被占用的环境', value: 0 }]);
    assert.ok(text.some((line) => line.startsWith('  在服务：未知。没有问到运行中的 Hub')), text.join('\n'));
    // The configuration gives no fixed port: nothing to ask, and no address either.
    const none = await listed(admin);
    assert.equal(none.json.origin, null);
    assert.equal(none.json.components[0]?.endpoint, null);
    assert.equal(none.json.components[0]?.served, null);
    assert.ok(none.text.includes('  入口地址：未知'), none.text.join('\n'));
  });

  test('only an administrator: a member\'s token is refused, an unknown subcommand is a usage error, and nothing was started on the Hub', async () => {
    const admin = await setup();
    assert.equal((await admin.run(['user', 'create', 'synthetic-member'])).code, 0);
    const made = await admin.run(['token', 'issue', 'synthetic-member', '--raw']);
    assert.equal(made.code, 0, made.text);
    const memberToken = made.out[0]!.trim();
    const refused = await admin.run(['component', 'list'], { CIRCLE_HUB_TOKEN: memberToken });
    assert.equal(refused.code, 1, refused.text);
    assert.match(refused.text, /只有管理员能看组件/);
    assert.equal(refused.text.includes(memberToken), false);
    const unknown = await admin.run(['component', 'start']);
    assert.equal(unknown.code, 2, unknown.text);
    assert.match(unknown.text, /component 的子命令是 list/);
    assert.equal((await admin.run(['component'])).code, 2);
  });
});

/** A component of the test with what the command asks of it. */
const fake = (id: string, title: string, facts?: HostedComponent['facts']): { id: string; title: string; start: () => HostedComponent } => ({
  id,
  title,
  start: () => ({ id, title, serverFor: async () => new Server({ name: id, version: '1.0.0' }, { capabilities: { tools: {} } }), ...(facts === undefined ? {} : { facts }) }),
});

describe('circle-hub component list over the components the assembly is given', () => {
  test('one that cannot start here is listed with unknown facts and the line on stderr, one without a part for facts has none, and one that says nothing readable is unknown', async () => {
    const admin = await setup({ components: [{ id: 'demo-broken', title: '合成损坏的组件', start: () => { throw new TypeError('synthetic secret-detail'); } }, fake('demo-plain', '合成无报告的组件'), fake('demo-bad', '合成读不出的组件', async () => { throw new RangeError('synthetic secret-detail'); }), fake('demo-says', '合成有报告的组件', async () => [{ label: '数量', value: 3 }, { label: '空', value: null }])] });
    const { text, json, stderr } = await listed(admin);
    assert.deepEqual(json.components.map((row) => [row.place, row.id, row.facts]), [
      [1, 'demo-broken', null],
      [2, 'demo-plain', undefined],
      [3, 'demo-bad', null],
      [4, 'demo-says', [{ label: '数量', value: 3 }, { label: '空', value: null }]],
    ]);
    assert.ok(text.includes('  组件自己报告：未知（这个命令没有读到）'));
    assert.ok(text.includes('    空：未知'), 'a value it could not read is unknown, not 0');
    assert.ok(text.includes('    数量：3'));
    assert.equal(text.filter((line) => line.includes('组件自己报告')).length, 3, 'the one with no such part says nothing of it');
    assert.ok(stderr.some((line) => /这个命令读组件自己报告的数字时：第 1 个托管组件没有启动.*TypeError/.test(line)), stderr.join('\n'));
    assert.ok(stderr.some((line) => /组件「demo-bad」没有给出自己的几项数字：RangeError/.test(line)));
    assert.equal(JSON.stringify([text, json, stderr]).includes('secret-detail'), false);
  });

  test('where the command has no dispatch service nothing can be started to be asked: the components are listed as declared, their facts unknown', async () => {
    const admin = await setup({ leases: null });
    const { text, json } = await listed(admin);
    assert.deepEqual(json.components.map((row) => [row.place, row.id, row.title, row.facts]), [[1, 'automation-platform', '自动化环境管理', null]]);
    assert.ok(text.includes('自动化环境管理（automation-platform）'));
    assert.ok(text.includes('  组件自己报告：未知（这个命令没有读到）'));
  });

  test('no components: the command says so, in text and in JSON', async () => {
    const admin = await setup({ components: false });
    const { text, json } = await listed(admin);
    assert.deepEqual(text, ['这个 Hub 没有托管组件']);
    assert.deepEqual(json.components, []);
    assert.deepEqual(listingLines({ origin: null, asked: { answered: false, why: null }, components: [] }), ['这个 Hub 没有托管组件']);
  });
});
