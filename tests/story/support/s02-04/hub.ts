// The Hub of steps 03 and 04, assembled the way the story tests need it: the real packages in-process on a temporary
// PostgreSQL (createTestHub), a second listener over the same services that has the console's command bridge (so the console's
// forms run the very `circle-hub` commands, as a deployed Hub does), and `cli()`, which runs a `circle-hub` command as the
// administrator the operator token names. Everything is synthetic: names, passwords, packs and the loopback addresses.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workflowPack, writePack } from '../../../../hub/runs/packs/testing/builder.ts';
import { createApp } from '../../../../hub/server/app.ts';
import { createCommandBridge } from '../../../../hub/server/command-bridge.ts';
import { SYNTHETIC_CONSOLE_PASSWORD, type TestMcpClient } from '../../../../hub/server/testing.ts';
import { createTestHub, type TestHub } from '../../../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../../../hub/testing/postgres.ts';
import { Browser, visibleText } from './browser.ts';

/** A password every rule of the password page can accept: long, mixed, no name, no sequence, not a common one. */
export const STRONG_PASSWORD = 'Copper-Harbor-2719-Quill';
export const INITIAL_PASSWORD_LABEL = '初始密码（仅显示一次，首次登录必须修改）：';

export interface CliRun {
  code: number;
  out: string[];
  err: string[];
  /** Standard output and standard error together, the way a person reads a terminal. */
  text: string;
}

export interface Account {
  id: string;
  name: string;
  role: 'admin' | 'user';
  disabled: boolean;
}

export interface NewMember {
  name: string;
  id: string;
  initialPassword: string;
}

/** The one-time initial password a `user create` or `user password-reset` printed: the line after its label. */
export function initialPasswordOf(lines: readonly string[]): string | null {
  const at = lines.findIndex((line) => line.startsWith('初始密码（'));
  const next = at < 0 ? undefined : lines[at + 1];
  return next !== undefined && /^[A-Za-z0-9_-]{24}$/.test(next) ? next : null;
}

/** The same password as a console result page shows it: after the label, in the page's text. */
export function initialPasswordOnPage(html: string): string | null {
  return /初始密码（[^）]*）：\s*([A-Za-z0-9_-]{24})(?![A-Za-z0-9_-])/.exec(visibleText(html))?.[1] ?? null;
}

export interface StoryHub {
  hub: TestHub;
  /** The listener with the command bridge: console and MCP. */
  port: number;
  admin: { name: string; token: string; password: string };
  /** The configuration of the Hub's own process, as `CIRCLE_HUB_*` variables (what the command bridge runs the commands with). */
  environment: NodeJS.ProcessEnv;
  /** Runs `circle-hub <argv>` as the administrator of the operator token (the Hub's own administrator unless another token is given). */
  cli(argv: string[], options?: { token?: string }): Promise<CliRun>;
  accounts(): Promise<Account[]>;
  /** `circle-hub user create`, with the one-time initial password it printed. */
  createMember(name: string, role?: 'admin' | 'user'): Promise<NewMember>;
  /** `circle-hub token issue <name> --raw`: the access token a member's client connects with. */
  tokenOf(name: string): Promise<string>;
  browser(): Browser;
  adminBrowser(): Promise<Browser>;
  /** Signs the new member in with the initial password and changes it, as the first sign-in requires; the returned browser holds the session. */
  settle(member: NewMember, password?: string): Promise<Browser>;
  /** Publishes a synthetic workflow pack to the Hub's pack space. */
  publishWorkflow(id: string): Promise<void>;
  mcp(token: string): Promise<TestMcpClient>;
  close(): Promise<void>;
}

export async function openStoryHub(): Promise<StoryHub> {
  const postgres: TemporaryPostgres = await startPostgres({ socket: true, passwordless: true });
  let hub: TestHub | undefined;
  let app: ReturnType<typeof createApp> | undefined;
  const scratch: string[] = [];
  const closeAll = async (): Promise<void> => {
    await app?.close().catch(() => undefined);
    await hub?.close().catch(() => undefined);
    await postgres.stop().catch(() => undefined);
    for (const directory of scratch) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  };
  try {
    hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
    const records = hub.records;
    // What the deployed Hub's own process is configured with: the command bridge runs each command against the same database.
    const env: NodeJS.ProcessEnv = {
      CIRCLE_HUB_DATA_DIR: records.dataDir,
      CIRCLE_HUB_LOG_DIR: join(records.dataDir, 'logs'),
      CIRCLE_HUB_HOST: '127.0.0.1',
      CIRCLE_HUB_PORT: '0',
      CIRCLE_HUB_DATABASE_SOCKET_DIR: records.database.host,
      CIRCLE_HUB_DATABASE_PORT: String(records.database.port),
      CIRCLE_HUB_DATABASE_NAME: records.database.database,
      CIRCLE_HUB_DATABASE_USER: records.database.user,
    };
    const bridge = createCommandBridge({ cwd: records.dataDir, env, overrides: { keyProvider: () => records.keyProvider } });
    app = createApp(hub.deps, { codeRoot: records.dataDir, log: () => undefined, closeTimeoutMs: 5000, bridge });
    const listening = await app.listen();
    const testHub = hub;
    const adminToken = testHub.admin.token;

    const cli = async (argv: string[], options: { token?: string } = {}): Promise<CliRun> => {
      const run = await bridge.run(argv, { token: options.token ?? adminToken });
      return { code: run.code, out: run.stdout, err: run.stderr, text: [...run.stdout, ...run.stderr].join('\n') };
    };
    // The Hub's first administrator gets a synthetic name through the ordinary rename command.
    const renamed = await cli(['user', 'rename', testHub.admin.user.name, 'synthetic-admin']);
    if (renamed.code !== 0) throw new Error(`the administrator could not be renamed: ${renamed.text}`);

    const accounts = async (): Promise<Account[]> => {
      const listed = await cli(['user', 'list', '--json']);
      if (listed.code !== 0) throw new Error(`user list failed: ${listed.text}`);
      return JSON.parse(listed.out.join('')) as Account[];
    };
    const browser = (): Browser => new Browser({ port: listening.port });
    const story: StoryHub = {
      hub: testHub,
      port: listening.port,
      admin: { name: 'synthetic-admin', token: adminToken, password: SYNTHETIC_CONSOLE_PASSWORD },
      environment: env,
      cli,
      accounts,
      async createMember(name, role = 'user') {
        const created = await cli(['user', 'create', name, '--role', role]);
        const initialPassword = initialPasswordOf(created.out);
        if (created.code !== 0 || initialPassword === null) throw new Error(`user create ${name} failed: ${created.text}`);
        const id = (await accounts()).find((account) => account.name === name)?.id;
        if (id === undefined) throw new Error(`${name} was not created`);
        return { name, id, initialPassword };
      },
      async tokenOf(name) {
        const issued = await cli(['token', 'issue', name, '--raw']);
        const token = issued.out[0];
        if (issued.code !== 0 || token === undefined) throw new Error(`token issue ${name} failed: ${issued.text}`);
        return token;
      },
      browser,
      async adminBrowser() {
        const person = browser();
        const reply = await person.signIn('synthetic-admin', SYNTHETIC_CONSOLE_PASSWORD);
        if (reply.status !== 303) throw new Error(`the administrator could not sign in: ${reply.status}`);
        return person;
      },
      async settle(member, password = STRONG_PASSWORD) {
        const person = browser();
        const signedIn = await person.signIn(member.name, member.initialPassword);
        if (signedIn.status !== 303) throw new Error(`${member.name} could not sign in with the initial password: ${signedIn.status}`);
        const changed = await person.submit('/console/password', '/console/password', { current: member.initialPassword, password, confirm: password });
        if (changed.status !== 200) throw new Error(`${member.name} could not change the initial password: ${changed.status} ${visibleText(changed.body).slice(0, 200)}`);
        const again = await person.signIn(member.name, password);
        if (again.status !== 303) throw new Error(`${member.name} could not sign in with the new password: ${again.status}`);
        return person;
      },
      async publishWorkflow(id) {
        const directory = await mkdtemp(join(tmpdir(), 'story-pack-'));
        scratch.push(directory);
        const spec = workflowPack({ id, product: { catalogs: [] } });
        spec.files['knowledge.json'] = { schema: 'knowledge@1', requires: [] };
        const written = await writePack(join(directory, 'pack'), spec);
        await testHub.publishPack(written.dir);
      },
      mcp: (token) => testHub.client(token),
      close: closeAll,
    };
    return story;
  } catch (error) {
    await closeAll();
    throw error;
  }
}
