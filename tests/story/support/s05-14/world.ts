// The story bed: one Hub assembled from the real packages on a temporary PostgreSQL, the way the acceptance tests do it
// (createTestHub), plus what a story step needs beyond them: the `circle-hub` command line run in-process against that very
// database as a signed-in person (the command bridge the console itself uses, so a command prints exactly what the terminal
// and the console page show), and a second console listener that has the command bridge, so the 发布 pages work over HTTP.
// Everything here is synthetic: loopback listeners, a private PostgreSQL socket, scratch directories, scripted data.
import '../../../../hub/testing/own-folder.ts';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';
import type { PermissionRole } from '../../../../contracts/generated/vocabulary.ts';
import type { HubApp } from '../../../../hub/server/api.ts';
import { createApp } from '../../../../hub/server/app.ts';
import { adminCommands } from '../../../../hub/server/cli-admin.ts';
import { createCommandBridge, type CommandBridge } from '../../../../hub/server/command-bridge.ts';
import { memoryOperatorTokens } from '../../../../hub/server/assemble/operator-token.ts';
import { createTestHub, type TestHub, type TestHubOptions, type TestUser } from '../../../../hub/server/testing-real.ts';
import { osIsolationAvailable } from '../../../../hub/rules/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../../../hub/testing/postgres.ts';
import { openConsole, type ConsoleClient, type ConsoleReply } from '../../../acceptance/support/console.ts';
import { connect, type McpClient } from '../../../acceptance/support/mcp.ts';

/** What one `circle-hub` command printed and how it ended (0 done, 1 refused or failed, 2 wrong usage). */
export interface Cli {
  code: number;
  out: string[];
  err: string[];
  /** Standard output and standard error, one line after the other. */
  text: string;
}

export interface World {
  postgres: TemporaryPostgres;
  hub: TestHub;
  /** A scratch directory of this world: what a test writes (pack folders) goes below it. */
  scratch: string;
  /** Runs `circle-hub <argv>` as this person: their token is the command's only credential. */
  cli(as: TestUser, argv: string[]): Promise<Cli>;
  /** The console, listening with the command bridge, signed in as this person (an administrator for the 发布 pages). */
  console(as: TestUser): Promise<ConsoleClient>;
  /** An MCP session of this person on the Hub (the Circle side of every story). */
  mcp(as: TestUser, session?: string): Promise<McpClient>;
  /**
   * A new account. An administrator gets the publish right too, as the test Hub gives it to its own first administrator
   * (what an administrator may publish is not what these tests ask about).
   */
  person(name: string, role?: PermissionRole): Promise<TestUser>;
  close(): Promise<void>;
}

export type WorldOptions = Omit<TestHubOptions, 'postgres'>;

/** The configuration the in-process command line reads: the Hub's own CIRCLE_HUB_* variables, never a secret. */
function commandEnvironment(hub: TestHub, postgres: TemporaryPostgres): NodeJS.ProcessEnv {
  const database = hub.records.database;
  return {
    CIRCLE_HUB_DATA_DIR: hub.records.dataDir,
    CIRCLE_HUB_LOG_DIR: join(hub.records.dataDir, 'logs'),
    CIRCLE_HUB_HOST: '127.0.0.1',
    CIRCLE_HUB_PORT: '0',
    CIRCLE_HUB_DATABASE_SOCKET_DIR: postgres.socketDir,
    CIRCLE_HUB_DATABASE_PORT: String(database.port),
    CIRCLE_HUB_DATABASE_NAME: database.database,
    CIRCLE_HUB_DATABASE_USER: database.user,
  };
}

export async function openWorld(options: WorldOptions = {}): Promise<World> {
  // A Unix-socket cluster without a password: the command line is configured by CIRCLE_HUB_* variables alone.
  const postgres = await startPostgres({ socket: true, passwordless: true });
  const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-story-'));
  let hub: TestHub | null = null;
  let app: HubApp | null = null;
  try {
    hub = await createTestHub({
      repositoryPacks: false,
      stubs: false,
      mindmapSkill: false,
      workbookSkill: false,
      xmlSkill: false,
      htmlSkill: false,
      ...options,
      postgres,
    });
    const running = hub;
    const isolation = await osIsolationAvailable();
    const bridge: CommandBridge = createCommandBridge({
      cwd: scratch,
      env: commandEnvironment(running, postgres),
      overrides: { keyProvider: () => running.records.keyProvider, operatorTokens: () => memoryOperatorTokens(null, '故事测试的空令牌存储') },
      adminCommands: ({ readSecret }) => adminCommands({ readSecret, assembly: { requireOsIsolation: isolation, resourceCacheMs: 0 } }),
    });
    const second = createApp(running.deps, { codeRoot: running.records.dataDir, log: () => {}, closeTimeoutMs: 5000, bridge });
    app = second;
    const { port } = await second.listen();
    const clients: McpClient[] = [];
    return {
      postgres,
      hub: running,
      scratch,
      async cli(as, argv) {
        const run = await bridge.run(argv, { token: as.token });
        return { code: run.code, out: run.stdout, err: run.stderr, text: [...run.stdout, ...run.stderr].join('\n') };
      },
      console: (as) => openConsole({ port }, as.token),
      async mcp(as, session) {
        const client = await connect(running, as.token, session);
        clients.push(client);
        return client;
      },
      async person(name, role = 'user') {
        const created = await running.createUser(name, role);
        if (role === 'admin') await running.records.authorizations.grantPublishRight(running.admin.principal, created.user.id, '故事测试：管理员发布任务包');
        return created;
      },
      async close() {
        for (const client of clients) await client.close().catch(() => undefined);
        await second.close().catch(() => undefined);
        await running.close().catch(() => undefined);
        await postgres.stop().catch(() => undefined);
        await rm(scratch, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await app?.close().catch(() => undefined);
    await hub?.close().catch(() => undefined);
    await postgres.stop().catch(() => undefined);
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}

// ---------------------------------------------------------------- the publish pages: uploading a pack folder

const BOUNDARY = 'synthetic-story-boundary-27182';
const csrfOf = (body: string): string => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';

async function filesOf(directory: string): Promise<Record<string, Uint8Array>> {
  const files: Record<string, Uint8Array> = {};
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files[`pack/${relative(directory, path).split('\\').join('/')}`] = new Uint8Array(await readFile(path));
    }
  };
  await walk(directory);
  return files;
}

function sendBinary(port: number, path: string, headers: Record<string, string>, body: Buffer): Promise<ConsoleReply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'POST', agent: false, setHost: false, headers: { host: `127.0.0.1:${port}`, ...headers, 'content-length': String(body.length) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * What an administrator does on the 发布 page of the console: opens the page, uploads the pack folder as a zip and reads the
 * check's answer (the page for workflows; its other kinds take a `?kind=`, which these stories do not use).
 */
export async function uploadPackToConsole(web: ConsoleClient, directory: string): Promise<ConsoleReply> {
  const form = await web.get('/console/operations/pack');
  const csrf = csrfOf(form.body);
  const zip = Buffer.from(zipSync(await filesOf(directory)));
  const body = Buffer.concat([
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${csrf}\r\n`),
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="archive"; filename="pack.zip"\r\nContent-Type: application/zip\r\n\r\n`),
    zip,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ]);
  const origin = `http://127.0.0.1:${web.port}`;
  return sendBinary(web.port, '/console/admin/do/pack-stage', {
    'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
    origin,
    referer: `${origin}/console/operations/pack`,
    ...(web.sessionCookie ? { cookie: `circle_hub_session=${web.sessionCookie}` } : {}),
  }, body);
}

/**
 * The whole of loading a pack on the console: the upload and its check, and, when the check leaves a stage waiting, the
 * 发布 button pressed on it. `published` is the page after that button; null when the check ended the matter.
 */
export async function loadThroughConsole(web: ConsoleClient, directory: string): Promise<{ checked: ConsoleReply; published: ConsoleReply | null }> {
  const checked = await uploadPackToConsole(web, directory);
  const stage = /name="stage" value="([^"]+)"/.exec(checked.body)?.[1];
  if (stage === undefined) return { checked, published: null };
  return { checked, published: await web.post('/console/admin/do/pack-publish', { csrf: csrfOf(checked.body), stage }) };
}

/** The words a person reads on a console page: no scripts, styles or tags, entities decoded, white space collapsed. */
export function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The lines a person reads on a console page: block ends and line breaks end a line, so that what a command printed inside
 * the page (it is shown as it was printed) and every entry of a list come back as lines of their own.
 */
export function visibleLines(html: string): string[] {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<\/(?:p|li|div|pre|h[1-6]|tr|section|ul|ol|table|form|label|footer|header|button|dd|dt)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '');
}
