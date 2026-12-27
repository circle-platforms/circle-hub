// The story hub: what the story tests of steps 06 to 08 share.
//
// One Hub is assembled in this process on a temporary PostgreSQL (createTestHub of hub/server/testing-real.ts, the assembly
// the acceptance tests use) with only the packs a story needs, published through the real registry. The business systems it
// reads are loopback stubs with invented content that count every request they get; nothing outside the machine is reached.
//
// The administrator works through what the owner's story names: the commands of `circle-hub` (resource, secret, user, ...)
// and the console. The command runner below calls the very command handlers of the CLI (hub/server/command-registry.ts and
// hub/server/cli-admin.ts) with the administrator's token in CIRCLE_HUB_TOKEN, as `CIRCLE_HUB_TOKEN="$T" circle-hub ...`
// does, and prints errors the way the CLI's main does. The console is a second HTTP listener over the same assembly whose
// management actions run those commands the way the real command bridge does (the signed-in administrator's token, a secret
// value only through readSecret, never in argv). Members connect through MCP, as Circle does.
//
// Run one file: TZ=UTC node --test --test-concurrency=1 tests/story/step-06-connect.test.ts
import '../../../hub/testing/own-folder.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agileFixture, startAgileStub, startStub, type AgileStub, type StubServer } from '../../../hub/connectors/testing/api.ts';
import { osIsolationAvailable } from '../../../hub/rules/api.ts';
import type { CliContext } from '../../../hub/server/api.ts';
import { adminCommands } from '../../../hub/server/cli-admin.ts';
import type { CliOptions } from '../../../hub/server/cli.ts';
import { OPERATOR_TOKEN_VARIABLE, memoryOperatorTokens } from '../../../hub/server/assemble/operator-token.ts';
import { createApp } from '../../../hub/server/app.ts';
import { BRIDGED_COMMANDS, type CommandBridge } from '../../../hub/server/command-bridge.ts';
import { BUILTIN_COMMANDS } from '../../../hub/server/command-registry.ts';
import { UsageError } from '../../../hub/server/errors.ts';
import { createTestHub, type TestHub, type TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { EXPIRED_CODE } from '../../fixtures/agile/index.ts';
import { plmReply } from '../../fixtures/plm/index.ts';
import { openConsole, type ConsoleClient } from '../../acceptance/support/console.ts';
import { connect, type McpClient } from '../../acceptance/support/mcp.ts';

// ---------------------------------------------------------------- cleaning up after a test file

export interface Cleanup {
  after(fn: () => Promise<void>): void;
  closeAll(): Promise<void>;
}

/** Closes what a test file opened, last opened first, whatever failed on the way. */
export function cleanup(): Cleanup {
  const closers: Array<() => Promise<void>> = [];
  return {
    after: (fn) => void closers.push(fn),
    async closeAll() {
      for (const close of closers.splice(0).reverse()) await close().catch(() => undefined);
    },
  };
}

// ---------------------------------------------------------------- the systems a story connects

/** The account both synthetic systems know. The console form keeps the account name as a secret, and a secret has at least eight characters. */
export const ACCOUNT = 'story-reader';
export const PASSWORD = { agile: 'Synthetic#Agile42', plm: 'Synthetic#Plm4242' } as const;
/** What the administrator calls them when connecting them. */
export const NAME = { agile: '合成敏捷平台', plm: '合成 PLM' } as const;
/** A defect the synthetic PLM answers, and one it refuses to show to the Hub's account (HTTP 403). */
export const BUG = { readable: '31057', refused: '88001' } as const;
/** The mind map the synthetic agile platform holds. */
export const MIND_MAP = 'd7f3k9';
/** The owner the synthetic PLM's defect list can be asked for. It is not the account the Hub logs in with: the Hub refuses a request that carries a value it sent as a credential. */
export const LISTED_OWNER = 'synthetic.owner';
/** What the synthetic PLM's defect list answers when a condition is sent: the rows that match (two, invented). */
const MATCHING_DEFECTS = [
  { id: 31057, title: '示例网关的 HTTP 探活在后端返回 500 时仍判定为健康', status: 'resolved', assignedTo: LISTED_OWNER },
  { id: 31058, title: '示例网关的权重联动在 TTL 为 0 时不生效', status: 'resolved', assignedTo: LISTED_OWNER },
];
/** What it answers when no condition is sent: every defect it has, a long list (invented). The real list does not page, and the answer to a request with no condition was larger than the route allowed. */
const EVERY_DEFECT = Array.from({ length: 5000 }, (_, at) => ({ id: 400000 + at, title: `合成缺陷 ${at}`, status: 'active', severity: 3, assignedTo: `synthetic.user${at % 50}` }));

export interface Systems {
  /** The agile test platform, with its own login. */
  agile: AgileStub;
  /** The login service of the PLM query service: a system of its own, so its password changes without the agile platform's. */
  plmLogin: AgileStub;
  /** The PLM query service. */
  plm: StubServer;
  /** Defect numbers the PLM answers with HTTP 403 to the Hub's account (it holds them back from that account). */
  refused: Set<string>;
  /** Paths the PLM answers with HTTP 503 while they are in this set: the service does not answer them at this moment (and does again when they are taken out). */
  unavailable: Set<string>;
  close(): Promise<void>;
}

export async function startSystems(): Promise<Systems> {
  // The code the platform answers an ended token with, as the system pack knows it.
  const agile = await startAgileStub({ ...agileFixture(MIND_MAP, { username: ACCOUNT, password: PASSWORD.agile }), expiredCode: EXPIRED_CODE });
  const plmLogin = await startAgileStub(agileFixture(MIND_MAP, { username: ACCOUNT, password: PASSWORD.plm }));
  const refused = new Set<string>();
  const unavailable = new Set<string>();
  const plm = await startStub((request) => {
    if (unavailable.has(request.path)) return { status: 503, headers: { 'content-type': 'text/html' }, body: '<html><body>503 Service Unavailable</body></html>' };
    const accepted = plmLogin.tokens.has(request.headers.authorization ?? '');
    if (accepted && request.method === 'POST' && request.path === '/plmquery/bug/detail/') {
      const wanted = (request.json as { bug_ids?: unknown } | undefined)?.bug_ids;
      if (Array.isArray(wanted) && wanted.some((id) => refused.has(String(id)))) return { status: 403, headers: { 'content-type': 'text/html' }, body: '<html><body>403 Forbidden</body></html>' };
    }
    // The list of defects: all of them when no condition is sent, the matching rows when one is.
    if (accepted && request.method === 'GET' && request.path === '/plmquery/bug/') {
      const data = Object.keys(request.query).length === 0 ? EVERY_DEFECT : MATCHING_DEFECTS;
      return { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ code: 1000, msg: '', data }) };
    }
    return plmReply(request, (token) => plmLogin.tokens.has(token));
  });
  return { agile, plmLogin, plm, refused, unavailable, close: async () => void (await Promise.allSettled([agile.close(), plmLogin.close(), plm.close()])) };
}

/** A loopback address nothing listens on: a connection to it is refused at once. */
export async function closedOrigin(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

// ---------------------------------------------------------------- the Hub

/** What a `circle-hub` command printed and how it ended, as the terminal shows it. */
export interface CommandRun {
  /** 0 done, 1 refused or failed, 2 wrong usage. */
  code: number;
  stdout: string[];
  stderr: string[];
  /** stdout and stderr together. */
  text: string;
}

export interface StoryHub {
  hub: TestHub;
  admin: TestUser;
  /** One `circle-hub` command, as the administrator (or the holder of `token`). A refusal is code 1 with its text; it never throws. */
  circleHub(argv: readonly string[], options?: { token?: string; secrets?: Record<string, string> }): Promise<CommandRun>;
  /** The console of this Hub, management actions wired to the commands, signed in as this account (the administrator by default). */
  console(user?: TestUser): Promise<ConsoleClient>;
  /** A member with these workflow packs assigned. */
  member(name: string, packs?: string[]): Promise<TestUser>;
  /** The MCP connection Circle makes with this token (a member's, or one issued with `circle-hub token issue`). */
  mcp(user: Pick<TestUser, 'token'>): Promise<McpClient>;
  /** The number the Hub gives a business system (the `resource assign` command takes it), found by the name it was given. */
  resourceId(name: string): Promise<string>;
  /**
   * Lets what the Hub remembers of a pack for a few seconds (the answer of a pack reference) lapse, as the passing of those seconds does
   * before a member reads later. The commands of a story run in the Hub's own process, where a command and the read right after it share
   * that memory; a command line of a real Hub runs in a process of its own and a member's read comes later.
   */
  later(): void;
  close(): Promise<void>;
}

export interface StoryHubOptions {
  postgres: TemporaryPostgres;
  /** The packs of the repository to publish, by id. */
  packs: string[];
}

export async function openStoryHub(options: StoryHubOptions): Promise<StoryHub> {
  const hub = await createTestHub({ postgres: options.postgres, repositoryPacks: options.packs, stubs: false, activateProducts: false });
  const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-story-'));
  const isolation = await osIsolationAvailable();
  const clients: McpClient[] = [];
  let consoleApp: { close(): Promise<void>; port: number } | null = null;

  async function run(argv: readonly string[], token: string, secrets: Record<string, string> = {}): Promise<CommandRun> {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const ctx: CliContext = {
      io: { stdout: (line) => void stdout.push(line), stderr: (line) => void stderr.push(line), env: { [OPERATOR_TOKEN_VARIABLE]: token }, cwd: scratch },
      config: () => hub.hub.config,
      records: async () => hub.records,
      deps: async () => hub.deps,
      actingAdmin: async () => hub.admin.principal,
    };
    const cliOptions = { io: ctx.io, operatorTokens: () => memoryOperatorTokens(null, '故事测试的空令牌存储') } as CliOptions;
    const [name, ...rest] = argv;
    const builtIn = BUILTIN_COMMANDS.find((entry) => entry.name === name && entry.name !== 'serve' && entry.name !== 'reset');
    const administrative = adminCommands({
      readSecret: async (label) => {
        if (!Object.hasOwn(secrets, label)) throw new Error(`故事测试没有给 ${label} 准备值`);
        return secrets[label];
      },
      assembly: { requireOsIsolation: isolation, resourceCacheMs: 0 },
    }).find((entry) => entry.name === name);
    let code = 0;
    try {
      if (builtIn !== undefined) code = await builtIn.handler(rest, ctx, cliOptions);
      else if (administrative !== undefined) code = await administrative.run(rest, ctx);
      else throw new UsageError(`未知命令：${name}`);
    } catch (error) {
      // As the CLI's main reports it: the message, then the hint when the error carries one.
      stderr.push(`错误：${error instanceof Error ? error.message : String(error)}`);
      const hint = (error as { hint?: unknown } | null)?.hint;
      if (typeof hint === 'string' && hint.length > 0) stderr.push(`处理：${hint}`);
      code = error instanceof UsageError ? 2 : 1;
    }
    return { code, stdout, stderr, text: [...stdout, ...stderr].join('\n') };
  }

  const bridge: CommandBridge = {
    async run(argv, input) {
      if (argv.length === 0 || !BRIDGED_COMMANDS.has(argv[0])) return { code: 2, stdout: [], stderr: ['控制台不执行这个命令'] };
      const done = await run(argv, input.token, { ...input.secrets });
      return { code: done.code, stdout: done.stdout, stderr: done.stderr };
    },
  };

  return {
    hub,
    admin: hub.admin,
    circleHub: (argv, opts = {}) => run(argv, opts.token ?? hub.admin.token, opts.secrets),
    async console(user = hub.admin) {
      if (consoleApp === null) {
        const app = createApp(hub.deps, { codeRoot: hub.records.dataDir, log: () => {}, closeTimeoutMs: 5000, bridge });
        const info = await app.listen();
        consoleApp = { close: () => app.close(), port: info.port };
      }
      return openConsole({ port: consoleApp.port }, user.token);
    },
    async member(name, packs = []) {
      const user = await hub.createUser(name);
      for (const pack of packs) await hub.assignPack(user.principal, pack);
      return user;
    },
    async mcp(user) {
      const client = await connect(hub, user.token);
      clients.push(client);
      return client;
    },
    async resourceId(name) {
      const found = (await hub.deps.resources.list(hub.admin.principal)).find((row) => row.name === name);
      if (found === undefined) throw new Error(`Hub 里没有叫 ${name} 的业务系统`);
      return found.id;
    },
    later() {
      hub.hub.connectors.refresh();
    },
    async close() {
      for (const client of clients) await client.close().catch(() => undefined);
      await consoleApp?.close().catch(() => undefined);
      await hub.close();
      await rm(scratch, { recursive: true, force: true });
    },
  };
}

/** A Hub with its own business systems, closed with the test (so that a test never leaves a listener behind). */
export async function openStory(
  t: { after(fn: () => Promise<void>): void },
  options: { postgres: TemporaryPostgres; packs?: string[] },
): Promise<{ story: StoryHub; systems: Systems }> {
  const systems = await startSystems();
  t.after(() => systems.close());
  const story = await openStoryHub({ postgres: options.postgres, packs: options.packs ?? ['plm', 'agile-platform', 'source-read'] });
  t.after(() => story.close());
  return { story, systems };
}

// ---------------------------------------------------------------- connecting a business system, the way the administrator does

/** Keeps a business system's credentials in the Hub's vault: `circle-hub secret set`, the values from standard input. */
export async function setSecrets(story: StoryHub, prefix: string, password: string): Promise<void> {
  const user = await story.circleHub(['secret', 'set', '--name', `${prefix}_USER`, '--reason', '故事测试：账号'], { secrets: { [`${prefix}_USER`]: ACCOUNT } });
  const pass = await story.circleHub(['secret', 'set', '--name', `${prefix}_PASS`, '--digest', `${prefix}_PASS=sha512_base64`, '--reason', '故事测试：密码'], { secrets: { [`${prefix}_PASS`]: password } });
  if (user.code !== 0 || pass.code !== 0) throw new Error(`没能把凭据放进密钥库：${user.text}\n${pass.text}`);
}

/** Where a business system's roles are, by role. */
export type Origins = Record<string, string>;

/** The `circle-hub resource add` of a business system whose credentials the vault holds under `prefix`. */
export function resourceAdd(options: { system: string; name: string; prefix: string; origins: Origins; assign?: 'all' | 'nobody' }): string[] {
  return [
    'resource', 'add', options.system, '--name', options.name, '--environment', 'test',
    ...Object.entries(options.origins).flatMap(([role, origin]) => ['--origin', `${role}=${origin}`, '--allow-plaintext', role]),
    '--credential', `username=${options.prefix}_USER`, '--credential', `password=${options.prefix}_PASS`,
    ...(options.assign === 'nobody' ? [] : ['--all']),
  ];
}

export const plmOrigins = (systems: Systems): Origins => ({ 'plm-oauth': systems.plmLogin.origin, 'plm-api': systems.plm.origin });
export const agileOrigins = (systems: Systems): Origins => ({ 'agile-oauth': systems.agile.origin, 'agile-api': systems.agile.origin });

/** Connects the synthetic PLM (credentials first, then the system) and says so loudly when that does not work. */
export async function connectPlm(story: StoryHub, systems: Systems, options: { assign?: 'all' | 'nobody' } = {}): Promise<void> {
  await setSecrets(story, 'STORY_PLM', PASSWORD.plm);
  const added = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: plmOrigins(systems), ...options }));
  if (added.code !== 0) throw new Error(`没能接入合成 PLM：${added.text}`);
}

export async function connectAgile(story: StoryHub, systems: Systems): Promise<void> {
  await setSecrets(story, 'STORY_AGILE', PASSWORD.agile);
  const added = await story.circleHub(resourceAdd({ system: 'agile-platform', name: NAME.agile, prefix: 'STORY_AGILE', origins: agileOrigins(systems) }));
  if (added.code !== 0) throw new Error(`没能接入合成敏捷平台：${added.text}`);
}

// ---------------------------------------------------------------- what a member is told

export interface Told {
  isError: boolean;
  /** What Circle shows the member (the first block of the answer). */
  text: string;
  /** The text and every error's message and next step, together: everything the answer tells. */
  said: string;
  codes: string[];
}

/** One read of a business system by a member, through the workflow that reads originals (start_run of source-read). */
export async function readAs(story: StoryHub, user: TestUser, external: string): Promise<Told> {
  const slot = external.startsWith('plm:bug:') ? 'defect' : external.startsWith('plm:bug-list:') ? 'defect_list' : external.startsWith('agile:mindmap:') ? 'mindmap' : null;
  if (slot === null) throw new Error(`故事测试不会读 ${external}`);
  const client = await story.mcp(user);
  const answer = await client.call('start_run', { pack: 'source-read', inputs: { [slot]: { external } } });
  const errors = answer.out.errors;
  return {
    isError: answer.isError,
    text: answer.text,
    said: [answer.text, ...errors.flatMap((error) => [error.message, error.fix ?? ''])].join('\n'),
    codes: errors.map((error) => error.code),
  };
}

export const readPlm = (story: StoryHub, user: TestUser, bug: string = BUG.readable): Promise<Told> => readAs(story, user, `plm:bug:${bug}`);
/** The defect list of the synthetic PLM, with the conditions written as the workflow takes them (`name=value&name=value`). */
export const readPlmList = (story: StoryHub, user: TestUser, conditions: string): Promise<Told> => readAs(story, user, `plm:bug-list:${conditions}`);
export const readAgile = (story: StoryHub, user: TestUser): Promise<Told> => readAs(story, user, `agile:mindmap:${MIND_MAP}`);

/** The rows of `circle-hub resource list`: name, the pack, the environment, 启用 or 停用, the addresses, the login state. */
export function resourceRows(list: CommandRun): string[][] {
  return list.stdout.map((line) => line.split('\t'));
}

/** Whether the list shows a business system with this name as in use (启用, not 停用). */
export function listedAsActive(list: CommandRun, name: string): boolean {
  return resourceRows(list).some((row) => row[0] === name && row.includes('启用'));
}

/**
 * The facts of the goal that a text does not state, by the name of the fact (an empty list when it states them all): a failing
 * test then lists every missing fact at once, not just the first.
 */
export function lacks(said: string, facts: Record<string, RegExp>): string[] {
  return Object.entries(facts).filter(([, pattern]) => !pattern.test(said)).map(([fact]) => fact);
}

// ---------------------------------------------------------------- the console's pages

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };

/** The text of a page: tags gone, entities read, white space folded. */
export function pageText(html: string): string {
  return plain(html);
}

/** The text of the page's main part, without the navigation around it: what a failure message shows. */
export function mainText(html: string): string {
  const start = html.indexOf('<main');
  const end = html.indexOf('</main>', start);
  return plain(start < 0 ? html : html.slice(start, end < 0 ? html.length : end));
}

function plain(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of every table row of a page. */
export function tableRows(html: string): string[] {
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) => pageText(row[1]));
}

/** The text of every row of every list of a page. */
export function listRows(html: string): string[] {
  return [...html.matchAll(/<li class="ch-row\b[^>]*>([\s\S]*?)<\/li>/g)].map((row) => pageText(row[1]));
}

/** The business-system form of the console: where the 接入 button and the 尝试连接 button send it, and its CSRF token. */
export function systemForm(html: string): { csrf: string; add: string; tryConnect: string } {
  const at = html.indexOf('name="origins"');
  const start = html.lastIndexOf('<form', at);
  const action = /<form[^>]*\saction="([^"]+)"/.exec(html.slice(start, html.indexOf('>', start) + 1))?.[1];
  const tryConnect = /<button[^>]*\sformaction="([^"]+)"[^>]*>\s*尝试连接\s*<\/button>/.exec(html)?.[1];
  const csrf = /name="csrf" value="([^"]+)"/.exec(html.slice(start))?.[1];
  if (at < 0 || start < 0 || action === undefined || tryConnect === undefined || csrf === undefined) throw new Error('控制台的「接入业务系统」页没有预期的表单：需要 接入 和 尝试连接 两个按钮');
  return { csrf, add: action, tryConnect };
}

/** What an administrator types into the console's business-system form. */
export interface SystemFormFields {
  system: string;
  name: string;
  origins: Origins;
  /** The credential items of the system and the names the Hub keeps them under. */
  credentials: Record<string, string>;
  /** The content of each named credential, as typed. */
  values: Record<string, string>;
  audience?: 'all' | 'none';
}

export function systemFields(fields: SystemFormFields): Record<string, string> {
  const secrets = Object.entries(fields.values);
  return {
    system_pack: fields.system,
    name: fields.name,
    environment: 'test',
    audience: fields.audience ?? 'all',
    plaintext: Object.keys(fields.origins).join(', '),
    origins: Object.entries(fields.origins).map(([role, origin]) => `${role}=${origin}`).join('\n'),
    settings: '',
    credentials: Object.entries(fields.credentials).map(([item, secret]) => `${item}=${secret}`).join('\n'),
    ...Object.fromEntries(secrets.flatMap(([secret, value], index) => [[`secret_name_${index + 1}`, secret], [`value_${index + 1}`, value]])),
  };
}

export type SystemButton = 'add' | 'tryConnect';

/** Presses 接入 or 尝试连接 on the console's business-system page with these fields; the page that comes back. */
export async function pressSystem(console: ConsoleClient, button: SystemButton, fields: SystemFormFields): Promise<{ status: number; page: string; text: string; main: string }> {
  const form = systemForm((await console.get('/console/operations/system')).body);
  const reply = await console.post(button === 'add' ? form.add : form.tryConnect, { csrf: form.csrf, ...systemFields(fields) });
  // `text` is the whole page (a notice may sit outside its main part); `main` is what a failure message quotes.
  return { status: reply.status, page: reply.body, text: pageText(reply.body), main: mainText(reply.body) };
}
