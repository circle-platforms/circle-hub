// createTestServer(): the server assembled in-process on a temporary PostgreSQL (hub/testing) with the fakes of hub/server/fakes.ts,
// listening on a loopback port; helpers create users, tokens and assignments; client() wraps the official SDK client over
// streamable HTTP with the Bearer token and the Circle-Session-Id header. Nothing here touches the real runs, knowledge or
// connectors packages, the network beyond loopback, or any file outside temporary directories.
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../testing/shared-validator.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { HubConfig, Limits } from '../config/index.ts';
import type { PermissionRole } from '../../contracts/generated/vocabulary.ts';
import { memberCapabilities, type Principal, type RecordsKit, type User } from '../records/api.ts';
import {createTestParserRegistry as createDefaultRegistry} from '../testing/parsers.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords, type TestRecordsKit } from '../testing/records.ts';
import type { AppOptions, HubApp, ServerDeps } from './api.ts';
import { createApp } from './app.ts';
import { FakeKnowledge, FakePackCatalog, FakeProducts, FakeResources, FakeRuns, FakeWorkflows, defaultPacks, type FakePack } from './fakes.ts';

export interface TestServerOptions {
  /** Cluster to create the database in (one per test file); without one the server starts and stops its own. */
  postgres?: TemporaryPostgres;
  now?: () => Date;
  limits?: Partial<Limits>;
  /** Code root whose release.json /healthz names; default a directory without one. */
  codeRoot?: string;
  packs?: FakePack[];
  /** Leave out the product port of the console (ServerDeps.products). */
  withoutProducts?: boolean;
  /** Leave out the engine's extras (ServerDeps.runsDetail): start_run through RunsService.startRun, no record references. */
  withoutRunsDetail?: boolean;
  /** Intervals and limits of the console's live updates. */
  live?: AppOptions['live'];
  observation?: (records: TestRecordsKit) => NonNullable<AppOptions['observation']>;
  /** A command bridge over this test's scratch records, created before its HTTP listener starts. */
  bridge?: (records: TestRecordsKit) => NonNullable<AppOptions['bridge']>;
  /** Keepalive timing for long tool calls (see AppOptions). */
  keepalive?: { headersAfterMs: number; keepaliveMs: number };
}

export interface TestUser {
  user: User;
  principal: Principal;
  token: string;
}

export const SYNTHETIC_CONSOLE_PASSWORD = 'synthetic-console-only-2026';
const consoleAccounts = new Map<string, string>();
/** Remembers which synthetic member a test token belongs to, so console helpers sign members in with a password. */
export function registerTestConsoleAccount(token: string, name: string): void { consoleAccounts.set(token, name); }
/** Existing token-based test helpers use the corresponding synthetic account's password at the browser boundary. */
export function testConsoleCredentials(token: string): Record<string,string> {
  const name=consoleAccounts.get(token.replace(/^Bearer\s+/i,''));
  return name === undefined ? {token} : {username:name,password:SYNTHETIC_CONSOLE_PASSWORD};
}

export interface TestFakes {
  runs: FakeRuns;
  workflows: FakeWorkflows;
  knowledge: FakeKnowledge;
  packs: FakePackCatalog;
  resources: FakeResources;
  products: FakeProducts;
}

export interface ClientOptions {
  sessionId?: string;
  traceparent?: string;
  headers?: Record<string, string>;
}

export interface TestMcpClient {
  client: Client;
  /** Lists the tools (which also makes the SDK client validate every structuredContent against its outputSchema). */
  listTools(): ReturnType<Client['listTools']>;
  call(name: string, args?: Record<string, unknown>): Promise<ToolCallResult>;
  close(): Promise<void>;
}

export interface ToolCallResult {
  isError: boolean;
  content: { type: string; text?: string }[];
  structuredContent: Record<string, unknown>;
}

/**
 * The answer as the two text blocks give it: the JSON of the second one, with each long text put back that it leaves to the first. A text
 * that the first block does not have word for word, or that `texts_above` does not name, stays missing.
 */
export function answerOfBlocks(result: ToolCallResult): Record<string, unknown> {
  const above = result.content[0].text ?? '', text = result.content[1].text ?? '';
  const body = text.slice(text.indexOf('\n') + 1).replace(/^供模型引用\n/, '');
  const { texts_above: places = [], ...rest } = JSON.parse(body) as { texts_above?: string[] } & Record<string, unknown>;
  const whole = (part: unknown, full: unknown, at: string): unknown => {
    if (Array.isArray(part)) return part.map((row, i) => whole(row, (full as unknown[] | undefined)?.[i], `${at}/*`));
    if (typeof part !== 'object' || part === null) return part;
    const own = Object.entries(part), all = Object.entries((full ?? {}) as Record<string, unknown>);
    const left = all.filter(([key, field]) => !Object.hasOwn(part, key) && typeof field === 'string' && above.includes(field) && places.includes(`${at}/${key}`));
    return Object.fromEntries([...own.map(([key, field]) => [key, whole(field, (full as Record<string, unknown> | undefined)?.[key], `${at}/${key}`)]), ...left]);
  };
  return whole(rest, result.structuredContent, '') as Record<string, unknown>;
}

export interface TestServer {
  url: string;
  mcpUrl: string;
  port: number;
  app: HubApp;
  deps: ServerDeps;
  records: TestRecordsKit;
  fakes: TestFakes;
  admin: TestUser;
  /** Operational log lines the app wrote (call-log write failures, page errors). */
  logs: string[];
  createUser(name: string, role?: PermissionRole): Promise<TestUser>;
  issueToken(user: Principal): Promise<string>;
  assign(user: Principal, packId: string): Promise<void>;
  client(token: string, options?: ClientOptions): Promise<TestMcpClient>;
  close(): Promise<void>;
}

const principalOf = (user: User): Principal => ({ id: user.id, name: user.name, role: user.role });

/**
 * ServerDeps over an opened records kit with the fakes of the five ports, the product port and the engine's extras
 * (runsDetail, which the fake run service implements): an assembly for tests.
 */
export function fakeDeps(
  config: HubConfig,
  records: RecordsKit,
  options: { now?: () => Date; packs?: FakePack[]; withoutProducts?: boolean; withoutRunsDetail?: boolean } = {},
): { deps: ServerDeps; fakes: TestFakes } {
  const now = options.now ?? (() => new Date());
  const workflows = new FakeWorkflows(records, options.packs ?? defaultPacks());
  const products = new FakeProducts(records, workflows);
  const fakes: TestFakes = {
    workflows,
    products,
    runs: new FakeRuns(records, workflows, now),
    knowledge: new FakeKnowledge(products),
    packs: new FakePackCatalog(records, workflows),
    resources: new FakeResources(records),
  };
  const canUsePack = async (target: Principal, pack: string): Promise<boolean> => {
    const stored = await records.principals.get(target.id);
    if (!stored || stored.disabled || stored.deleted_at) return false;
    if (stored.role === 'admin' && workflows.packs.some(p => p.id === pack && p.kind === 'workflow')) return true;
    return records.authorizations.canUse(target.id, pack);
  };
  const deps: ServerDeps = {
    config,
    records,
    memberCapabilities: (by, userId, packSummaries) => memberCapabilities(records, {
      usablePacks: async (target, ids) => new Set((await Promise.all(ids.map(async id => await canUsePack(target, id) ? [id] : []))).flat()),
      unassignedWorkflows: async target => (await Promise.all(workflows.packs.filter(pack => pack.kind === 'workflow' && pack.summary !== null).map(async pack => await canUsePack(target, pack.id) ? [] : [pack.id]))).flat(),
      packs: target => packSummaries !== undefined ? Promise.resolve(packSummaries) : workflows.summaries(target),
      connections: async target => (await fakes.resources.list(target)).map(item => ({
        id: item.id, name: item.name, systemPack: item.system_pack, environment: item.environment, enabled: item.enabled,
      })),
      personalPackUse: async () => false,
      environments: async () => ({ ready: false, items: [], missing: '合成环境权限端口未配置', nextAction: '配置合成环境权限端口后查询' }),
    }, by, userId),
    runs: fakes.runs,
    knowledge: fakes.knowledge,
    workflows,
    packs: fakes.packs,
    resources: fakes.resources,
    parsers: createDefaultRegistry(),
    now,
    ...(options.withoutProducts ? {} : { products }),
    ...(options.withoutRunsDetail ? {} : { runsDetail: fakes.runs }),
  };
  return { deps, fakes };
}

export async function createTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  const records = await openTestRecords({ postgres: options.postgres, now: options.now, limits: options.limits });
  const logs: string[] = [];
  try {
    const config: HubConfig = {
      dataDir: records.dataDir,
      logDir: join(records.dataDir, 'logs'),
      host: '127.0.0.1',
      port: 0,
      database: records.database,
      limits: { ...records.config.limits },
    };
    const { deps, fakes } = fakeDeps(config, records, options);
    const app = createApp(deps, { codeRoot: options.codeRoot ?? records.dataDir, log: (line) => logs.push(line), closeTimeoutMs: 5000, ...(options.live === undefined ? {} : { live: options.live }), ...(options.bridge ? { bridge: options.bridge(records) } : {}), ...(options.observation ? { observation: options.observation(records) } : {}), ...(options.keepalive ? { keepalive: options.keepalive } : {}) });
    const info = await app.listen();
    // Administrators sign in to the console with a password too (owner, 2026-11-02); the synthetic one never needs changing.
    const boot = await records.principals.bootstrapAdmin('管理员', { password: SYNTHETIC_CONSOLE_PASSWORD, mustChange: false });
    consoleAccounts.set(boot.token.token, boot.user.name);
    const admin: TestUser = { user: boot.user, principal: principalOf(boot.user), token: boot.token.token };
    const clients = new Set<TestMcpClient>();

    const server: TestServer = {
      url: info.url,
      mcpUrl: `${info.url}/mcp`,
      port: info.port,
      app,
      deps,
      records,
      fakes,
      admin,
      logs,
      async createUser(name, role = 'user') {
        const user = await records.principals.createUser(admin.principal, name, role, {password:SYNTHETIC_CONSOLE_PASSWORD,mustChange:false});
        const token = await records.principals.issueToken(admin.principal, user.id, 'test');
        consoleAccounts.set(token.token,name);
        return { user, principal: principalOf(user), token: token.token };
      },
      async issueToken(user) {
        const token=(await records.principals.issueToken(admin.principal, user.id, 'test')).token;
        consoleAccounts.set(token,user.name);
        return token;
      },
      async assign(user, packId) {
        await records.authorizations.assign(admin.principal, user.id, packId);
      },
      async client(token, clientOptions = {}) {
        const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...clientOptions.headers };
        if (clientOptions.sessionId !== undefined) headers['circle-session-id'] = clientOptions.sessionId;
        if (clientOptions.traceparent !== undefined) headers.traceparent = clientOptions.traceparent;
        const transport = new StreamableHTTPClientTransport(new URL(`${info.url}/mcp`), { requestInit: { headers } });
        const client = new Client({ name: 'hub-server-test', version: '0.0.0' }, sharedValidator);
        await client.connect(transport);
        await client.listTools();
        const wrapper: TestMcpClient = {
          client,
          listTools: () => client.listTools(),
          call: async (name, args = {}) => (await client.callTool({ name, arguments: args })) as unknown as ToolCallResult,
          close: async () => {
            clients.delete(wrapper);
            await client.close();
          },
        };
        clients.add(wrapper);
        return wrapper;
      },
      async close() {
        for (const client of [...clients]) await client.close().catch(() => {});
        await app.close();
        await records.close();
      },
    };
    return server;
  } catch (error) {
    await records.close();
    throw error;
  }
}
