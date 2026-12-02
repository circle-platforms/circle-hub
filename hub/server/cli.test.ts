// The CLI: the retired-environment refusal (in-process and through bin/circle-hub), serve --migrate-only as the owner role
// with the runtime role granted, serve refusing a placeholder assembly and an operator token and serving with an assembly,
// user and token management as the operator token's admin (a token is printed once; --raw prints the token alone), the
// call-log export without argument content, run show through the command-time assembly, the extension point for the
// assembly's commands, and delegation to the platform commands without the operator token. A temporary socket-only
// PostgreSQL; operator tokens in memory (never the owner's token file), no launchd.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { labelOf, uiLabelOf } from '../../contracts/generated/vocabulary.ts';
import { DEFAULT_ADMIN_NAME, FileKeyProvider, MIGRATIONS, openRecords } from '../records/index.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import type { AssemblyModule, CliCommand, CliIo } from './api.ts';
import { memoryOperatorTokens, type OperatorTokenStore } from './assemble/operator-token.ts';
import { AssemblyMissingError } from './errors.ts';
import { main, registerCommand } from './cli.ts';
import { loadServerConfig } from './main.ts';
import { fakeDeps } from './testing.ts';

const WORKTREE = fileURLToPath(new URL('../../', import.meta.url));
const RUNTIME = 'hub_runtime';
let postgres: TemporaryPostgres;
let scratch: string;

before(async () => {
  postgres = await startPostgres({ socket: true, passwordless: true });
  scratch = await mkdtemp(join(tmpdir(), 'circle-hub-cli-'));
  const client = new pg.Client({ host: postgres.socketDir, port: postgres.config.port, user: postgres.config.user, database: 'postgres' });
  await client.connect();
  await client.query(`CREATE ROLE ${RUNTIME} LOGIN NOSUPERUSER`);
  await client.end();
});
after(async () => {
  await postgres?.stop();
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

let databases = 0;
/** A fresh database and data directory, and the CIRCLE_HUB_* environment of a server running as the runtime role. */
async function environment(extra: Record<string, string> = {}): Promise<NodeJS.ProcessEnv> {
  databases += 1;
  const database = await postgres.createDatabase();
  // Only the synthetic database owner adjusts the fixture's unsafe PostgreSQL default.
  const owner = new pg.Client({ host: postgres.socketDir, port: postgres.config.port, user: postgres.config.user, database: 'postgres' });
  await owner.connect();
  try {
    await owner.query(`REVOKE TEMPORARY ON DATABASE "${database.database}" FROM PUBLIC`);
  } finally {
    await owner.end();
  }
  const dataDir = join(scratch, `data-${databases}`);
  return {
    CIRCLE_HUB_DATA_DIR: dataDir,
    CIRCLE_HUB_PORT: '0',
    CIRCLE_HUB_DATABASE_SOCKET_DIR: postgres.socketDir,
    CIRCLE_HUB_DATABASE_PORT: String(postgres.config.port),
    CIRCLE_HUB_DATABASE_NAME: database.database,
    CIRCLE_HUB_DATABASE_USER: RUNTIME,
    ...extra,
  };
}

function capture(env: NodeJS.ProcessEnv): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (line) => out.push(line), stderr: (line) => err.push(line), env, cwd: scratch }, out, err };
}

const keyProvider = () => new FileKeyProvider(join(scratch, 'vault.key'));
/** A placeholder assembly module (no packages wired): what the CLI must refuse clearly. */
const missingAssembly = async (): Promise<AssemblyModule> => ({ assemble: () => { throw new AssemblyMissingError(); } });
const owner = () => postgres.config.user;
/** Where the built-in commands look for the operator token: in memory, never the owner's token file. */
const tokensIn = (store: OperatorTokenStore) => ({ operatorTokens: () => store });

async function run(argv: string[], env: NodeJS.ProcessEnv, extra: Record<string, unknown> = {}) {
  const c = capture(env);
  const code = await main(argv, { io: c.io, keyProvider, ownerRole: owner(), ...tokensIn(memoryOperatorTokens(null, '测试的空令牌存储')), ...extra });
  return { code, out: c.out, err: c.err, text: [...c.out, ...c.err].join('\n') };
}

async function migrated(extra: Record<string, string> = {}): Promise<NodeJS.ProcessEnv> {
  const env = await environment(extra);
  const result = await run(['serve', '--migrate-only'], env);
  assert.equal(result.code, 0, result.text);
  return env;
}

describe('retired names and startup', () => {
  test('a retired CIRCLE_SERVER_* variable refuses every command before anything starts', async () => {
    const env = await environment({ CIRCLE_SERVER_PORT: '7420' });
    for (const argv of [['serve'], ['serve', '--migrate-only'], ['user', 'list'], ['status']]) {
      const result = await run(argv, env);
      assert.equal(result.code, 1, argv.join(' '));
      assert.match(result.text, /不再读取 CIRCLE_SERVER_\*/);
      assert.match(result.text, /CIRCLE_SERVER_PORT/);
      assert.doesNotMatch(result.text, /7420/, 'values are never printed');
    }
  });

  test('bin/circle-hub and the server CLI in a child process refuse a retired name, even an empty one', () => {
    const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', CIRCLE_SERVER_DATA_DIR: '' };
    const bin = spawnSync(process.execPath, [join(WORKTREE, 'bin', 'circle-hub'), 'serve'], { env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(bin.status, 1);
    assert.match(bin.stderr, /不再读取 CIRCLE_SERVER_\*/);
    const script = `const { main } = await import(${JSON.stringify(new URL('./cli.ts', import.meta.url).href)}); process.exitCode = await main(['serve']);`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stderr, /不再读取 CIRCLE_SERVER_\*/);
  });

  test('a configuration problem is listed in Chinese and refuses to start', async () => {
    const env = await environment({ CIRCLE_HUB_PORT: 'eighty', CIRCLE_HUB_TYPO: 'x' });
    const result = await run(['serve'], env);
    assert.equal(result.code, 1);
    assert.match(result.text, /CIRCLE_HUB_PORT 必须是/);
    assert.match(result.text, /CIRCLE_HUB_TYPO 不是 Hub 的配置项/);
  });

  test('serve invalid flags remain usage errors before initialization', async () => {
    const env=await environment();
    assert.equal((await run(['serve','--bogus'],env)).code,2);
    assert.equal((await run(['serve','--migrate-only','--migrate'],env)).code,2);
  });
});

describe('serve --migrate-only', () => {
  test('refuses unsafe runtime temporary privileges without silently revoking the database policy', async () => {
    const env = await environment();
    const admin = new pg.Client({ host: postgres.socketDir, port: postgres.config.port, user: postgres.config.user, database: 'postgres' });
    await admin.connect();
    try {
      await admin.query(`GRANT TEMPORARY ON DATABASE "${env.CIRCLE_HUB_DATABASE_NAME}" TO ${RUNTIME}`);
      const result = await run(['serve', '--migrate-only'], env);
      assert.equal(result.code, 1, result.text);
      assert.match(result.text, /运行角色.*创建临时对象/);
      const privilege = await admin.query("SELECT pg_catalog.has_database_privilege($1,$2,'TEMPORARY') AS allowed", [RUNTIME, env.CIRCLE_HUB_DATABASE_NAME]);
      assert.equal(privilege.rows[0].allowed, true, 'the operator must correct the database policy explicitly');
    } finally {
      await admin.end();
    }
  });

  test('migrates as the owner role, grants the runtime role and exits 0; again it applies nothing', async () => {
    const env = await environment();
    const first = await run(['serve', '--migrate-only'], env);
    assert.equal(first.code, 0, first.text);
    assert.match(first.out.join('\n'), new RegExp(`以角色 ${owner()} 应用了 ${MIGRATIONS.length} 个迁移`));
    assert.match(first.out.join('\n'), new RegExp(`运行角色 ${RUNTIME} 已按最小权限授权`));
    const second = await run(['serve', '--migrate-only'], env);
    assert.equal(second.code, 0);
    assert.match(second.out.join('\n'), /应用了 0 个迁移/);
    // The runtime role opens the records without migrating, and may not delete history.
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      await kit.store.put({ kind: 'claim', schema: 'claim@1', provenance: 'declared', body: { synthetic: true } });
    } finally {
      await kit.close();
    }
    const client = new pg.Client({ host: postgres.socketDir, port: postgres.config.port, user: RUNTIME, database: String(env.CIRCLE_HUB_DATABASE_NAME) });
    await client.connect();
    try {
      await assert.rejects(client.query('DELETE FROM records'), /permission denied/);
      await assert.rejects(client.query('ALTER TABLE records DISABLE TRIGGER ALL'), /must be owner/);
    } finally {
      await client.end();
    }
  });
});

describe('serve', () => {
  test('with a placeholder assembly module serve refuses with a message that says what is missing', async () => {
    const env = await migrated();
    const result = await run(['serve'], env, { assembly: missingAssembly });
    assert.equal(result.code, 1);
    assert.match(result.text, /错误：这个装配模块是占位，没有接上运行、知识、工作流和资源这几个包（默认的 hub\/server\/assemble\.ts 会接上）/);
  });

  test('serve refuses an operator token in its environment, by name and without its value, before anything starts', async () => {
    const env = await migrated();
    let assembled = 0;
    const assembly: AssemblyModule = { assemble: (config, records) => (assembled++, fakeDeps(config, records).deps) };
    for (const argv of [['serve'], ['serve', '--migrate-only']]) {
      const result = await run(argv, { ...env, CIRCLE_HUB_TOKEN: 'synthetic-operator-token-91af' }, { assembly: async () => assembly, stopSignal: () => Promise.resolve() });
      assert.equal(result.code, 1, argv.join(' '));
      assert.match(result.text, /serve 不接受 CIRCLE_HUB_TOKEN：服务器不以管理员身份做任何事/);
      assert.match(result.text, /unset CIRCLE_HUB_TOKEN/);
      assert.doesNotMatch(result.text, /synthetic-operator-token-91af/, 'the value is never printed');
    }
    assert.equal(assembled, 0, 'nothing was assembled');
    const empty = await run(['serve'], { ...env, CIRCLE_HUB_TOKEN: '' }, { assembly: async () => assembly, stopSignal: () => Promise.resolve() });
    assert.equal(empty.code, 1, 'an empty one is refused too: the name is set');
    const retired = await run(['serve'], { ...env, CIRCLE_HUB_TOKEN: 'x', CIRCLE_SERVER_PORT: '1' });
    assert.match(retired.text, /不再读取 CIRCLE_SERVER_\*/, 'the retired names are said first');
  });

  test('with an assembly it listens on loopback, answers /healthz and stops on the stop signal; the database keeps running', async () => {
    const env = await migrated();
    let stop: () => void = () => {};
    const stopped = new Promise<void>((resolve) => (stop = resolve));
    let url = '';
    const assembly: AssemblyModule = { assemble: (config, records) => fakeDeps(config, records).deps };
    const c = capture(env);
    const listeners = process.listeners('unhandledRejection');
    const serving = main(['serve'], {
      io: c.io,
      keyProvider,
      assembly: async () => assembly,
      stopSignal: () => stopped,
      onListening: (info) => {
        url = info.url;
      },
    });
    // A failed check still stops the server, so the test fails instead of keeping the process alive.
    try {
      for (let i = 0; i < 200 && url === ''; i++) await new Promise((resolve) => setTimeout(resolve, 25));
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
      const health = await fetch(`${url}/healthz`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: 'ok', release: null });
      // While serving, a rejection nobody handled is reported to the operator's log instead of ending the process.
      const added = process.listeners('unhandledRejection').filter((listener) => !listeners.includes(listener));
      assert.equal(added.length, 1, 'serve listens for unhandled rejections');
      (added[0] as (reason: unknown, promise: Promise<unknown>) => void)(new Error('合成的未处理错误'), Promise.resolve());
      assert.ok(c.err.some((line) => /未处理的异步错误（服务继续运行）：Error: 合成的未处理错误/.test(line)));
      // The operator's log is one line per event and never steers a terminal, whatever an error quotes.
      (added[0] as (reason: unknown, promise: Promise<unknown>) => void)(new Error('伪造\n2026-10-22T09:00:00Z circle-hub 已停止（数据库保持运行）\u001b]0;pwned\u0007'), Promise.resolve());
      const forged = c.err.at(-1) ?? '';
      assert.ok(![...'\n\r\u001b\u0007'].some((char) => forged.includes(char)), JSON.stringify(forged));
      assert.match(forged, /^未处理的异步错误（服务继续运行）：Error: 伪造\\x0a2026-10-22T09:00:00Z circle-hub 已停止（数据库保持运行）\\x1b\]0;pwned\\x07$/);
    } finally {
      stop();
    }
    assert.equal(await serving, 0);
    assert.deepEqual(process.listeners('unhandledRejection'), listeners, 'and stops listening when it stops');
    assert.match(c.out.join('\n'), /已停止（数据库保持运行）/);
    await assert.rejects(fetch(`${url}/healthz`));
    const client = new pg.Client({ host: postgres.socketDir, port: postgres.config.port, user: RUNTIME, database: String(env.CIRCLE_HUB_DATABASE_NAME) });
    await client.connect();
    await client.end();
  });
});

describe('users, tokens and logs', () => {
  test('the first admin is bootstrapped with its token shown once; users and tokens are managed as the operator token\'s admin; token values never listed', async () => {
    const env = await migrated();
    assert.match((await run(['user', 'list'], env)).text, /还没有用户/);
    const early = await run(['user', 'create', '甲'], env);
    assert.equal(early.code, 1);
    assert.match(early.text, /还没有管理员/);
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    assert.equal(root.code, 0, root.text);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line));
    assert.ok(rootToken, 'the bootstrap token is printed once');
    // The deployment's operator token item holds the admin's token (init-admin or operator-token set write it).
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    const created = await run(['user', 'create', '甲'], env, operator);
    assert.equal(created.code, 0, created.text);
    assert.match(created.text, /已建立用户 甲（用户）/);
    assert.doesNotMatch(created.text, /usr_|token issue/);
    assert.equal((await run(['user', 'create', '乙', '--role', 'superuser'], env, operator)).code, 2);
    const issued = await run(['token', 'issue', '甲', '--label', '笔记本'], env, operator);
    assert.equal(issued.code, 0, issued.text);
    const token = issued.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const listed = await run(['token', 'list'], env);
    assert.equal(listed.code, 0);
    assert.ok(!listed.text.includes(token) && !listed.text.includes(rootToken), 'no token value in a listing');
    assert.match(listed.text, /笔记本/);
    const users = await run(['user', 'list'], env);
    assert.match(users.text, /根管理员\t管理员/);
    assert.ok(users.text.includes(`甲\t用户\t${labelOf('account_status', 'enabled')}`));

    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      const alice = await kit.principals.authenticate(`Bearer ${token}`);
      assert.equal(alice?.name, '甲');
      const tokenId = /令牌 (tok_[0-9a-z]{26})/.exec(issued.text)![1];
      assert.equal((await run(['token', 'revoke', tokenId], env, operator)).code, 0);
      assert.equal(await kit.principals.authenticate(`Bearer ${token}`), null, 'revocation takes effect at once');
      assert.equal((await run(['token', 'revoke', tokenId], env, operator)).code, 1);
      assert.equal((await run(['user', 'disable', '甲'], env, operator)).code, 0);
      assert.equal((await kit.principals.findByName('甲'))?.disabled, true);
      assert.equal((await run(['user', 'enable', '甲'], env, operator)).code, 0);
      // A second admin no longer makes the commands ask who acts: the operator token says it.
      assert.equal((await run(['user', 'create', '丙', '--role', 'admin'], env, operator)).code, 0);
      const second = await run(['token', 'issue', '甲'], env, operator);
      assert.equal(second.code, 0, second.text);
      const decided = await kit.principals.tokens((await kit.principals.findByName('甲'))!.id);
      const rootId = (await kit.principals.findByName('根管理员'))!.id;
      assert.ok(decided.every((t) => t.created_by === rootId), 'every token was issued by the operator token\'s admin');
      // Invitation codes are retired (decision 212): the command is no subcommand any more.
      const invited = await run(['user', 'invite', '甲'], env, operator);
      assert.equal(invited.code, 2, invited.text);
      assert.match(invited.text, /user 的子命令是 create、list、disable、enable、rename、set-role、delete 或 password-reset/);
      const named = await run(['token', 'issue', '甲', '--as', '丙'], env, operator);
      assert.equal(named.code, 2, '--as is a usage error for a state-changing command');
      assert.match(named.text, /改变状态的命令不用 --as：它以操作令牌的管理员身份执行/);
    } finally {
      await kit.close();
    }
  });

  test('token list does not print a token past its end as valid: the token handed to the model is never revoked when it runs out (R01 R[16])', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const operator = tokensIn(memoryOperatorTokens(root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!, '测试令牌存储'));
    assert.equal((await run(['user', 'create', '甲'], env, operator)).code, 0);
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      const alice = (await kit.principals.findByName('甲'))!;
      const ofAlice = { id: alice.id, name: alice.name, role: alice.role };
      const own = await kit.principals.issueToken(ofAlice, alice.id, '笔记本');
      const handed = await kit.principals.issueModelToken!(ofAlice, null, own.id);
      const listed = async () => (await run(['token', 'list', '甲'], env)).out;
      const status = (lines: string[], id: string) => lines.find((line) => line.startsWith(id + '\t'))?.split('\t').at(-1);
      const before = await listed();
      assert.equal(status(before, handed.id), '有效');
      assert.equal(status(before, own.id), '有效');
      // Time passes for the token that ends by itself: the database's owner role moves its end into the past.
      const client = new pg.Client({ host: postgres.socketDir, port: postgres.config.port, user: postgres.config.user, database: String(env.CIRCLE_HUB_DATABASE_NAME) });
      await client.connect();
      try {
        await client.query("UPDATE tokens SET expires_at = now() - interval '1 minute' WHERE id = $1", [handed.id]);
      } finally {
        await client.end();
      }
      const after = await listed();
      assert.equal(status(after, handed.id), undefined, 'an expired token is not listed, let alone as valid');
      assert.equal(status(after, own.id), '有效');
      assert.equal(after.some((line) => line.includes('发给模型的短期令牌')), false);
    } finally {
      await kit.close();
    }
  });

  test('user create without a name bootstraps the first admin as the default name; once an admin exists a name is required', async () => {
    const env = await migrated();
    const early = await run(['user', 'create'], env);
    assert.equal(early.code, 1);
    assert.match(early.text, new RegExp(`还没有管理员[\\s\\S]*省略名字时为 ${DEFAULT_ADMIN_NAME}`));
    const root = await run(['user', 'create', '--role', 'admin'], env);
    assert.equal(root.code, 0, root.text);
    assert.match(root.text, new RegExp(`已建立第一位管理员 ${DEFAULT_ADMIN_NAME}$`, 'm'));
    assert.doesNotMatch(root.text, /usr_/);
    const operator = tokensIn(memoryOperatorTokens(root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!, '测试令牌存储'));
    const unnamed = await run(['user', 'create'], env, operator);
    assert.equal(unnamed.code, 2, unnamed.text);
    assert.match(unnamed.text, /已经有管理员：建用户要给出名字/);
    assert.equal((await run(['user', 'create', '甲', '乙'], env, operator)).code, 2);
    assert.match((await run(['user', 'list'], env)).text, new RegExp(`^${DEFAULT_ADMIN_NAME}\\t管理员`, 'm'));
  });

  test('user rename renames an account as the operator token\'s admin (the first admin to the default name included) and refuses what it cannot rename', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '合成管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    assert.equal((await run(['user', 'create', '甲'], env, operator)).code, 0);
    const self = await run(['user', 'rename', '合成管理员', DEFAULT_ADMIN_NAME], env, operator);
    assert.equal(self.code, 0, self.text);
    assert.match(self.text, new RegExp(`已把 合成管理员（usr_[0-9a-z]{26}）改名为 ${DEFAULT_ADMIN_NAME}；登录控制台和 --as 从现在起用新名字，旧名字不再可用`));
    // The operator token belongs to the id: it still acts, now under the new name.
    const renamed = await run(['user', 'rename', '甲', '合成甲'], env, operator);
    assert.equal(renamed.code, 0, renamed.text);
    const refused: [string[], number, RegExp][] = [
      [['user', 'rename', '合成甲', '合成甲'], 1, /新名字与现在的名字相同/],
      [['user', 'rename', '合成甲', DEFAULT_ADMIN_NAME], 1, /用户名已经存在/],
      [['user', 'rename', '甲', '合成乙'], 1, /没有用户 甲/],
      [['user', 'rename', '合成甲', ' 合成空格'], 1, /user names are 1 to 100 characters/],
      [['user', 'rename', '合成甲'], 2, /需要 2 个参数，给了 1 个/],
      [['user', 'rename', '合成甲', '合成乙', '--as', DEFAULT_ADMIN_NAME], 2, /改变状态的命令不用 --as/],
    ];
    for (const [argv, code, message] of refused) {
      const result = await run(argv, env, operator);
      assert.equal(result.code, code, `${argv.join(' ')}: ${result.text}`);
      assert.match(result.text, message, argv.join(' '));
    }
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      const admin = (await kit.principals.authenticate(`Bearer ${rootToken}`))!;
      assert.equal(admin.name, DEFAULT_ADMIN_NAME);
      assert.equal(await kit.principals.findByName('合成管理员'), null);
      assert.deepEqual((await kit.principals.list()).map((user) => user.name).sort(), [DEFAULT_ADMIN_NAME, '合成甲'].sort());
      const history = await kit.principals.history(admin.id);
      assert.deepEqual(history.map((change) => [change.name, change.changed_by]), [['合成管理员', null], [DEFAULT_ADMIN_NAME, admin.id]]);
    } finally {
      await kit.close();
    }
    assert.match((await run(['help'], env)).text, /user rename <用户> <新名字>/);
  });

  test('user set-role changes roles without revoking existing sessions or tokens, takes effect on the next request, and protects the last enabled admin', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '合成根管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    const created = await run(['user', 'create', '甲'], env, operator);
    assert.equal(created.code, 0, created.text);
    const memberToken = (await run(['token', 'issue', '甲', '--raw'], env, operator)).out[0];
    const initialKit = await openRecords(loadServerConfig(env), { migrate: false });
    let memberConsoleSession: string;
    try {
      const member = (await initialKit.principals.findByName('甲'))!;
      const state = await initialKit.principals.passwordState(member.id);
      memberConsoleSession = (await initialKit.principals.openConsoleSession(member.id, state.revision))!.token;
    } finally {
      await initialKit.close();
    }

    const promoted = await run(['user', 'set-role', '甲', 'admin'], env, operator);
    assert.equal(promoted.code, 0, promoted.text);
    assert.match(promoted.text, /已将 甲（usr_[0-9a-z]{26}）的角色改为管理员；现有会话与客户端令牌保持有效，自下一次请求起按新角色鉴权/);
    assert.match((await run(['user', 'set-role', '甲', 'admin'], env, operator)).text, /现在已经是管理员/);

    const promotedKit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      assert.equal((await promotedKit.principals.authenticate(`Bearer ${memberToken}`))?.role, 'admin', 'existing Bearer token stays valid and sees new role on next request');
      assert.equal((await promotedKit.principals.authenticateConsoleSession?.(`Bearer ${memberConsoleSession}`))?.role, 'admin', 'existing console session stays valid and sees new role on next request');
    } finally {
      await promotedKit.close();
    }

    const demoted = await run(['user', 'set-role', '甲', 'user'], env, operator);
    assert.equal(demoted.code, 0, demoted.text);
    assert.match(demoted.text, /角色改为用户/);
    const demotedKit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      assert.equal((await demotedKit.principals.authenticate(`Bearer ${memberToken}`))?.role, 'user');
    } finally {
      await demotedKit.close();
    }

    const refused: [string[], number, RegExp][] = [
      [['user', 'set-role', '合成根管理员', 'user'], 1, /最后一位启用.*管理员|至少保留一名/],
      [['user', 'set-role', '不存在', 'admin'], 1, /没有用户 不存在/],
      [['user', 'set-role', '甲', 'owner'], 2, /角色只能是/],
      [['user', 'set-role', '甲'], 2, /需要 2 个参数，给了 1 个/],
      [['user', 'set-role', '甲', 'admin', '--as', '合成根管理员'], 2, /改变状态的命令不用 --as/],
    ];
    for (const [argv, code, message] of refused) {
      const result = await run(argv, env, operator);
      assert.equal(result.code, code, `${argv.join(' ')}: ${result.text}`);
      assert.match(result.text, message, argv.join(' '));
    }
    assert.match((await run(['help'], env)).text, /user set-role <用户> <user\|admin>/);
  });

  test('state-changing built-ins need an admin\'s operator token: none, a user\'s or an invalid one is refused before anything changes; CIRCLE_HUB_TOKEN works for one command', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    assert.equal((await run(['user', 'create', '甲'], env, operator)).code, 0);
    const userToken = (await run(['token', 'issue', '甲', '--raw'], env, operator)).out[0];
    const changing = [['user', 'create', '乙'], ['user', 'disable', '甲'], ['user', 'enable', '甲'], ['user', 'rename', '甲', '合成改名'], ['user', 'set-role', '甲', 'admin'], ['token', 'issue', '甲'], ['token', 'revoke', 'tok_00000000000000000000000001']];
    for (const argv of changing) {
      const without = await run(argv, env);
      assert.equal(without.code, 1, `${argv.join(' ')}: ${without.text}`);
      assert.match(without.text, /要管理员令牌，没有找到/);
      assert.match(without.text, /operator-token set/);
      const asUser = await run(argv, { ...env, CIRCLE_HUB_TOKEN: userToken });
      assert.equal(asUser.code, 1, argv.join(' '));
      assert.match(asUser.text, /不属于启用中的管理员/);
      const invalid = await run(argv, { ...env, CIRCLE_HUB_TOKEN: 'B'.repeat(43) });
      assert.equal(invalid.code, 1, argv.join(' '));
      assert.match(invalid.text, /令牌无效/);
      for (const result of [without, asUser, invalid]) assert.ok(!result.text.includes(userToken) && !result.text.includes(rootToken), 'no token is printed');
    }
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      assert.deepEqual((await kit.principals.list()).map((u) => u.name).sort(), ['根管理员', '甲'], 'nobody was created');
      assert.equal((await kit.principals.findByName('甲'))?.disabled, false, 'nobody was disabled');
      // CIRCLE_HUB_TOKEN gives one command its token (the configuration accepts the name for commands) and is taken out.
      const once = { ...env, CIRCLE_HUB_TOKEN: rootToken };
      const created = await run(['user', 'create', '乙'], once);
      assert.equal(created.code, 0, created.text);
      assert.equal(Object.hasOwn(once, 'CIRCLE_HUB_TOKEN'), false, 'taken out of the environment');
      assert.ok(!created.text.includes(rootToken));
      assert.equal((await run(['user', 'list'], { ...env, CIRCLE_HUB_TOKEN: rootToken })).code, 0, 'read-only commands accept the name too');
    } finally {
      await kit.close();
    }
  });

  test('token issue --raw prints the token and a newline on stdout and nothing else; the confirmation goes to stderr', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    assert.equal((await run(['user', 'create', '甲'], env, operator)).code, 0);
    const raw = await run(['token', 'issue', '甲', '--raw', '--label', '脚本'], env, operator);
    assert.equal(raw.code, 0, raw.text);
    assert.equal(raw.out.length, 1, 'one line on stdout');
    assert.match(raw.out[0], /^[A-Za-z0-9_-]{43}$/, 'the token alone');
    assert.equal(raw.err.length, 1);
    assert.match(raw.err[0], /^已为 甲 签发令牌 tok_[0-9a-z]{26}（脚本）；令牌只在标准输出上出现这一次$/);
    assert.ok(!raw.err[0].includes(raw.out[0]), 'the confirmation never holds the token');
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      assert.equal((await kit.principals.authenticate(`Bearer ${raw.out[0]}`))?.name, '甲', 'the printed token works');
    } finally {
      await kit.close();
    }
    // Through a real process: stdout is exactly the token and one newline (what TOKEN=$(...) captures). The admin token
    // goes the way an operator gives it, CIRCLE_HUB_TOKEN for this one command: never on a command line (ps shows those to
    // every local user, and node would read one that starts with '-' as its own option). No token file is read: the
    // store is an empty one in memory.
    const script = `const { main } = await import(${JSON.stringify(new URL('./cli.ts', import.meta.url).href)});
const { memoryOperatorTokens } = await import(${JSON.stringify(new URL('./assemble/operator-token.ts', import.meta.url).href)});
const { FileKeyProvider } = await import(${JSON.stringify(new URL('../records/index.ts', import.meta.url).href)});
const empty = memoryOperatorTokens(null, 'child');
process.exitCode = await main(['token', 'issue', '甲', '--raw'], { keyProvider: () => new FileKeyProvider(${JSON.stringify(join(scratch, 'vault.key'))}), operatorTokens: () => empty });`;
    const childEnv = { ...env, PATH: process.env.PATH ?? '/usr/bin:/bin', CIRCLE_HUB_TOKEN: rootToken };
    const argv = ['--input-type=module', '-e', script];
    assert.ok(!argv.some((arg) => arg.includes(rootToken)), 'the token is not an argument');
    const child = spawnSync(process.execPath, argv, { env: childEnv, encoding: 'utf8', timeout: 60_000 });
    assert.equal(child.status, 0, child.stderr.replaceAll(rootToken, '<令牌>'));
    assert.match(child.stdout, /^[A-Za-z0-9_-]{43}\n$/, 'exactly the token and a newline');
    assert.notEqual(child.stdout.trim(), rootToken, 'a new token, issued with the given one');
    assert.match(child.stderr, /已为 甲 签发令牌/);
    assert.ok(!child.stdout.includes(rootToken) && !child.stderr.includes(rootToken), 'the given token is never printed');
  });

  test('logs export and run show read as the operator token\'s account, as the assembly\'s read-only commands do: --as must name it; without a token --as or the only admin', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    assert.equal((await run(['user', 'create', '第二管理员', '--role', 'admin'], env, operator)).code, 0);
    assert.equal((await run(['user', 'create', '甲'], env, operator)).code, 0);
    const userToken = (await run(['token', 'issue', '甲', '--raw'], env, operator)).out[0];
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      for (const name of ['根管理员', '甲']) {
        const user = (await kit.principals.findByName(name))!;
        await kit.callLog.append({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', userId: user.id, sessionId: 's-1', tool: 'start_run', runId: null, arguments: {}, callResult: 'ok', durationMs: 3, adminNote: `${name} 的合成备注` });
      }
    } finally {
      await kit.close();
    }
    const lines = (result: { out: string[] }) => result.out.map((line) => JSON.parse(line) as { user: string; admin_note?: string });
    // Two enabled admins and no token: --as decides, as before.
    const ambiguous = await run(['logs', 'export'], env);
    assert.equal(ambiguous.code, 1);
    assert.match(ambiguous.text, /有多位管理员，要用 --as/);
    assert.equal(lines(await run(['logs', 'export', '--as', '第二管理员'], env)).length, 2);
    // A token says who reads: the admin's view, every call with its admin note (CIRCLE_HUB_TOKEN, taken out, or the item).
    const once: NodeJS.ProcessEnv = { ...env, CIRCLE_HUB_TOKEN: rootToken };
    const asRoot = await run(['logs', 'export'], once);
    assert.equal(asRoot.code, 0, asRoot.text);
    assert.equal(Object.hasOwn(once, 'CIRCLE_HUB_TOKEN'), false, 'taken out of the environment');
    assert.equal(lines(asRoot).filter((line) => line.admin_note !== undefined).length, 2);
    assert.equal(lines(await run(['logs', 'export'], env, operator)).length, 2, 'the stored operator token reads the same');
    // A user's token: their own calls only, never an admin note.
    const mine = await run(['logs', 'export'], { ...env, CIRCLE_HUB_TOKEN: userToken });
    assert.equal(mine.code, 0, mine.text);
    assert.equal(lines(mine).length, 1);
    assert.equal(lines(mine)[0].admin_note, undefined);
    for (const argv of [['logs', 'export', '--as', '第二管理员'], ['run', 'show', 'run_00000000000000000000000001', '--as', '第二管理员']]) {
      const other = await run(argv, { ...env, CIRCLE_HUB_TOKEN: rootToken });
      assert.equal(other.code, 1, argv.join(' '));
      assert.match(other.text, /--as 第二管理员 与令牌的账号 根管理员 不一致：有令牌时只读命令以令牌的账号读取/);
    }
    // run show reads as the same account.
    const seen: string[] = [];
    const assembly: AssemblyModule = {
      assemble: () => Promise.reject(new Error('not used')),
      assembleCommand: (config, records) => {
        const { deps, fakes } = fakeDeps(config, records);
        const original = fakes.runs.getRun.bind(fakes.runs);
        fakes.runs.getRun = async (user, id) => (seen.push(user.name), original(user, id));
        return deps;
      },
    };
    const shown = await run(['run', 'show', 'run_00000000000000000000000001'], { ...env, CIRCLE_HUB_TOKEN: userToken }, { assembly: async () => assembly });
    assert.match(shown.text, /没有运行 run_00000000000000000000000001/);
    assert.deepEqual(seen, ['甲'], 'the token\'s account reads, not an admin');
    assert.equal((await run(['run', 'show', 'run_00000000000000000000000001', '--as', '第二管理员'], env, { assembly: async () => assembly })).code, 1);
    assert.deepEqual(seen, ['甲', '第二管理员'], 'without a token, --as');
  });

  test('stored text reaches the terminal with every control character as an escape: run show, user list, token list; JSON escapes what JSON.stringify leaves raw', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    const ESC = String.fromCodePoint(0x1b);
    const BEL = String.fromCodePoint(0x07);
    const CSI = String.fromCodePoint(0x9b);
    const RLO = String.fromCodePoint(0x202e);
    const LS = String.fromCodePoint(0x2028);
    const raw = [ESC, BEL, CSI, RLO, LS, '\r'];
    // A label from a user's mind map (the projection keeps an ESC), an id and a build name with sequences of their own.
    const label = `标题ok${ESC}[2J${ESC}]0;pwned${BEL}${ESC}]52;c;ZWNobyBoaQ==${BEL}${CSI}31m${RLO}反向`;
    const item = `doc:n1${ESC}[1A\r伪造`;
    const run0 = 'run_00000000000000000000000001';
    const detail = {
      run: { run: run0, pack: `review@1.0.0${LS}伪造的行`, started_at: '2026-10-22T08:00:00.000Z', build: `b-2.1${ESC}[2K`, items: [{ id: item, label }], requirements: [{ key: 'structure' }] },
      submissions: [],
      latest: { record: 'a'.repeat(64), result: { acceptance: 'accepted', partitions: { accepted: [{ item, label, requirements: [] }], rejected: [], quarantined: [], pending: [] } } },
    };
    const assembly: AssemblyModule = {
      assemble: () => Promise.reject(new Error('not used')),
      assembleCommand: (config, records) => {
        const { deps, fakes } = fakeDeps(config, records);
        fakes.runs.getRun = async () => detail as never;
        return deps;
      },
    };
    const shown = await run(['run', 'show', run0], env, { assembly: async () => assembly });
    assert.equal(shown.code, 0, shown.text);
    for (const line of shown.out) assert.ok(!raw.some((char) => line.includes(char)), `a raw control character reached the terminal: ${JSON.stringify(line)}`);
    assert.ok(shown.out.includes(`- 已交付 doc:n1\\x1b[1A\\x0d伪造 标题ok\\x1b[2J\\x1b]0;pwned\\x07\\x1b]52;c;ZWNobyBoaQ==\\x07\\x9b31m\\u202e反向`), shown.text);
    assert.ok(shown.out.some((line) => line.includes('构建 b-2.1\\x1b[2K')));
    assert.ok(shown.out.some((line) => line.includes('工作流 review@1.0.0\\u2028伪造的行')));
    const json = await run(['run', 'show', run0, '--json'], env, { assembly: async () => assembly });
    assert.equal(json.code, 0);
    const text = json.out.join('\n');
    assert.ok(!raw.some((char) => text.includes(char)), 'the JSON text holds no raw control character');
    assert.deepEqual(JSON.parse(text), detail, 'the same JSON value');

    // A user name and a token label may hold a bidirectional control or a line separator (records refuse only C0 and C1).
    assert.equal((await run(['user', 'create', `甲${RLO}乙`], env, operator)).code, 0);
    assert.equal((await run(['token', 'issue', `甲${RLO}乙`, '--label', `笔记本${LS}伪造`, '--raw'], env, operator)).code, 0);
    const users = await run(['user', 'list'], env);
    const tokens = await run(['token', 'list'], env);
    for (const line of [...users.out, ...tokens.out]) assert.ok(!raw.some((char) => line.includes(char)), JSON.stringify(line));
    assert.ok(users.out.some((line) => line.includes('甲\\u202e乙')));
    assert.ok(tokens.out.some((line) => line.includes('笔记本\\u2028伪造')));

    // logs export: what a caller sent (a tool name, a note quoting it) with C1 and bidirectional controls.
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      const admin = (await kit.principals.findByName('根管理员'))!;
      await kit.callLog.append({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', userId: admin.id, sessionId: 's-1', tool: 'start_run', runId: null, arguments: {}, callResult: 'ok', durationMs: 3, adminNote: `pack x${CSI}2J${RLO}${LS} is unknown` });
    } finally {
      await kit.close();
    }
    const exported = await run(['logs', 'export'], env);
    assert.equal(exported.code, 0);
    assert.ok(!raw.some((char) => exported.out.join('\n').includes(char)));
    assert.equal(JSON.parse(exported.out[0]).admin_note, `pack x${CSI}2J${RLO}${LS} is unknown`, 'the same value');
    const file = join(scratch, `calls-safe-${databases}.jsonl`);
    assert.equal((await run(['logs', 'export', '--out', file], env)).code, 0);
    const written = await readFile(file, 'utf8');
    assert.ok(!raw.some((char) => written.includes(char)), 'the file too');
  });

  test('logs export writes JSON lines without argument content, to stdout or to a new private file', async () => {
    const env = await migrated();
    await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const kit = await openRecords(loadServerConfig(env), { migrate: false });
    try {
      const admin = (await kit.principals.findByName('根管理员'))!;
      for (const tool of ['upload_file', 'start_run']) {
        await kit.callLog.append({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', userId: admin.id, sessionId: 's-1', tool, runId: null, arguments: { note: 'MARKER-ARG-31ab' }, callResult: 'ok', durationMs: 3 });
      }
    } finally {
      await kit.close();
    }
    const exported = await run(['logs', 'export'], env);
    assert.equal(exported.code, 0, exported.text);
    const lines = exported.out.map((line) => JSON.parse(line) as { tool: string; args_digest: string });
    assert.deepEqual(lines.map((line) => line.tool), ['upload_file', 'start_run']);
    assert.ok(!exported.text.includes('MARKER-ARG-31ab'));
    const filtered = await run(['logs', 'export', '--tool', 'start_run'], env);
    assert.equal(filtered.out.length, 1);
    const file = join(scratch, `calls-${databases}.jsonl`);
    assert.equal((await run(['logs', 'export', '--out', file], env)).code, 0);
    assert.equal(((await stat(file)).mode & 0o777).toString(8), '600');
    assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 2);
    const again = await run(['logs', 'export', '--out', file], env);
    assert.equal(again.code, 1);
    assert.match(again.text, /已经存在，不覆盖/);
    assert.equal((await run(['logs', 'export', '--from', 'yesterday'], env)).code, 2);
  });
});

describe('commands of other packages', () => {
  test('run batch starts one run per listed object as the administrator, sums up what did not start and refuses what it is not for', async () => {
    const env = await migrated();
    const root = await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const rootToken = root.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line))!;
    const operator = tokensIn(memoryOperatorTokens(rootToken, '测试令牌存储'));
    await run(['user', 'create', '甲'], env, operator);
    const memberToken = (await run(['token', 'issue', '甲', '--raw'], env, operator)).out[0];
    const directory = await mkdtemp(join(tmpdir(), 'circle-hub-batch-'));
    try {
      const list = join(directory, 'objects.txt');
      await writeFile(list, '# 合成清单\ntoy:mindmap:1\ntoy:mindmap:2\n\ntoy:mindmap:3\ntoy:mindmap:1\n');
      const started: Array<{ user: string; role: string; input: unknown }> = [];
      let fakeStart: ((...args: unknown[]) => Promise<never>) | undefined;
      const facts = { workflow: { inputs: [{ slot: 'map', accepts: [] }, { slot: 'maps', accepts: [], many: true }] }, requirements: [{ accepted_producer: 'fact' }] };
      const judged = { workflow: { inputs: [{ slot: 'map', accepts: [] }] }, requirements: [{ accepted_producer: 'fact' }, { accepted_producer: 'model' }] };
      const assembly: AssemblyModule = {
        assemble: () => Promise.reject(new Error('not used')),
        assembleCommand: (config, records) => {
          const { deps, fakes } = fakeDeps(config, records);
          fakes.workflows.forUser = async (_user, ref) => (ref === 'synthetic-facts' ? facts : ref === 'synthetic-judged' ? judged : null) as never;
          fakes.runs.startRun = async (user, input, context) => {
            started.push({ user: user.name, role: user.role, input });
            if (fakeStart) return fakeStart(user, input, context);
            const object = (input.inputs.map as { external: string }).external;
            if (object.endsWith(':2')) return { call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', message: '合成：没有这份文档', fix: '合成' }] } as never;
            return { call_result: 'ok', errors: [], run: { run: `run_${'0'.repeat(25)}${object.slice(-1)}` }, result: { reference: `rec:${'a'.repeat(64)}` } } as never;
          };
          return deps;
        },
      };
      const extra = { assembly: async () => assembly };
      // A fresh environment each time: the command takes the token out of the one it is given.
      const admin = () => ({ ...env, CIRCLE_HUB_TOKEN: rootToken });
      const failedOut = join(directory, 'failed.txt');
      const done = await run(['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', list, '--product', 'Meadow', '--concurrency', '1', '--failed-out', failedOut], admin(), extra);
      assert.equal(done.code, 1, 'one object did not start: ' + done.text);
      assert.deepEqual(started.map((call) => [call.user, call.role]), [['根管理员', 'admin'], ['根管理员', 'admin'], ['根管理员', 'admin']], 'the administrator is the runner; the repeated line starts once');
      assert.deepEqual(started.map((call) => call.input), ['1', '2', '3'].map((n) => ({ pack: 'synthetic-facts', product: 'Meadow', inputs: { map: { external: `toy:mindmap:${n}` } } })));
      assert.ok(done.out.includes('开始 3 个对象、3 次运行：工作流 synthetic-facts，输入槽 map，每次运行 1 个，并发 1，间隔 0 毫秒；运行者 根管理员'), done.text);
      assert.ok(done.out.includes(`[1/3] toy:mindmap:1 → 运行 run_${'0'.repeat(25)}1，结果 rec:${'a'.repeat(64)}`), done.text);
      assert.ok(done.out.includes('[2/3] 没有开始 toy:mindmap:2：SOURCE_ABSENT'), done.text);
      assert.ok(done.out.includes('共 3 个对象、3 次运行：开始并得到结果 2 次，开始但没有结果 0 次，没有开始 1 次'), done.text);
      assert.ok(done.out.includes('没有开始的原因：SOURCE_ABSENT 1 次'), done.text);
      assert.ok(done.out.includes('- 没有开始 toy:mindmap:2：SOURCE_ABSENT 合成：没有这份文档'), done.text);
      assert.ok(done.out.some((line) => /^用时 .+，平均每个对象 .+（每次运行 1 个，并发 1，间隔 0 毫秒）；按这个速度 100 个对象约 .+$/.test(line)), done.text);
      assert.equal(await readFile(failedOut, 'utf8'), 'toy:mindmap:2\n', 'what did not start is a list for the next attempt');
      // The summary as JSON, for a script.
      started.length = 0;
      const json = await run(['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', list, '--json'], admin(), extra);
      assert.equal(json.code, 1, json.text);
      assert.deepEqual(json.err, [], json.text);
      const summary = JSON.parse(json.out.join('\n')) as { total: number; started: number; failed: number; by_code: unknown; rows: Array<{ objects: string[]; run?: string }> };
      assert.deepEqual({ total: summary.total, started: summary.started, failed: summary.failed, by_code: summary.by_code }, { total: 3, started: 2, failed: 1, by_code: [{ code: 'SOURCE_ABSENT', count: 1 }] });
      assert.deepEqual(summary.rows.map((row) => [row.objects, row.run !== undefined]), [[['toy:mindmap:1'], true], [['toy:mindmap:2'], false], [['toy:mindmap:3'], true]]);
      // A slot that takes many: the objects go two to a run.
      started.length = 0;
      fakeStart = async () => ({ call_result: 'ok', errors: [], run: { run: `run_${'0'.repeat(26)}` }, result: { reference: `rec:${'a'.repeat(64)}` } }) as never;
      const grouped = await run(['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'maps', '--from', list, '--per-run', '2'], admin(), extra);
      assert.equal(grouped.code, 0, grouped.text);
      assert.deepEqual(started.map((call) => (call.input as { inputs: { maps: unknown } }).inputs.maps), [[{ external: 'toy:mindmap:1' }, { external: 'toy:mindmap:2' }], [{ external: 'toy:mindmap:3' }]]);
      assert.ok(grouped.out.includes('共 3 个对象、2 次运行：开始并得到结果 2 次，开始但没有结果 0 次，没有开始 0 次'), grouped.text);
      fakeStart = undefined;
      // What it is not for, each refused before any run starts.
      started.length = 0;
      const cases: Array<[string[], () => NodeJS.ProcessEnv, RegExp]> = [
        [['run', 'batch', '--pack', 'synthetic-judged', '--slot', 'map', '--from', list], admin, /错误：工作流 synthetic-judged 的结果要等提交，不能批量开始/],
        [['run', 'batch', '--pack', 'synthetic-absent', '--slot', 'map', '--from', list], admin, /错误：管理员用不了工作流 synthetic-absent/],
        [['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'other', '--from', list], admin, /错误：工作流 synthetic-facts 没有输入槽 other[\s\S]*它的输入槽：map/],
        [['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', join(directory, 'missing.txt')], admin, /错误：读不到文件/],
        [['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', list, '--concurrency', '9'], admin, /--concurrency 要 1 到 8 的整数/],
        [['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', list, '--per-run', '2'], admin, /错误：输入槽 map 一次只接受一个对象/],
        [['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map'], admin, /用法：run batch --pack/],
        [['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', list], () => ({ ...env, CIRCLE_HUB_TOKEN: memberToken }), /错误：只有管理员可以批量开始运行/],
      ];
      for (const [argv, environment, expected] of cases) {
        const refused = await run(argv, environment(), extra);
        assert.notEqual(refused.code, 0, argv.join(' '));
        assert.match(refused.text, expected, argv.join(' '));
      }
      assert.equal(started.length, 0, 'a refused batch starts nothing');
      const missing = await run(['run', 'batch', '--pack', 'synthetic-facts', '--slot', 'map', '--from', list], admin(), { assembly: missingAssembly });
      assert.match(missing.text, /错误：run batch 要用运行模块，这个装配模块没有提供/);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('run show and the reserved commands say clearly what a placeholder assembly module lacks; an unknown command is a usage error', async () => {
    const env = await migrated();
    await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const show = await run(['run', 'show', 'run_00000000000000000000000001'], env, { assembly: missingAssembly });
    assert.equal(show.code, 1);
    assert.match(show.text, /错误：run show 要用运行模块，这个装配模块没有提供/);
    assert.match(show.text, /处理：这个装配模块没有给单条命令用的装配（assembleCommand）/);
    for (const name of ['pack', 'resource', 'secret', 'knowledge', 'team', 'init-admin', 'operator-token']) {
      const result = await run([name, 'list'], env, { assembly: missingAssembly });
      assert.equal(result.code, 1, name);
      assert.match(result.text, new RegExp(`命令 ${name} 由装配模块注册（默认的 hub/server/assemble\\.ts 注册 pack、resource、secret、knowledge、team、init-admin、operator-token），这个装配模块没有注册它`));
    }
    for (const name of ['frobnicate', 'constructor', 'toString', '__proto__']) {
      const unknown = await run([name], env);
      assert.equal(unknown.code, 2, name);
      assert.match(unknown.text, /未知命令/);
    }
    const help = await run(['help'], env);
    assert.equal(help.code, 0);
    assert.match(help.text, /token issue/);
    assert.equal((await run([], env)).code, 2);
  });

  test('registerCommand and the assembly hook add commands with records and the acting admin; built-in names are refused', async () => {
    const env = await migrated();
    await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const seen: string[][] = [];
    const demo: CliCommand = {
      name: 'demo-check',
      summary: '合成的演示命令',
      run: async (args, ctx) => {
        const admin = await ctx.actingAdmin();
        seen.push([...args, admin.name, String((await (await ctx.records()).principals.list()).length)]);
        ctx.io.stdout('演示完成');
        return 0;
      },
    };
    registerCommand(demo);
    assert.throws(() => registerCommand(demo), /已经注册过/);
    assert.throws(() => registerCommand({ ...demo, name: 'user' }), /内置命令/);
    assert.throws(() => registerCommand({ ...demo, name: 'backup' }), /内置命令/);
    const result = await run(['demo-check', 'a'], env);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(seen, [['a', '根管理员', '1']]);
    const packCommand: CliCommand = { name: 'pack', summary: '合成的工作流命令', run: async (args, ctx) => (ctx.io.stdout(`pack ${args.join(' ')}`), 0) };
    const assembly: AssemblyModule = { assemble: () => Promise.reject(new Error('not used')), registerCommands: (register) => register(packCommand) };
    const pack = await run(['pack', 'list'], env, { assembly: async () => assembly });
    assert.equal(pack.code, 0, pack.text);
    assert.deepEqual(pack.out, ['pack list']);
    const help = await run(['help'], env, { assembly: async () => assembly });
    assert.match(help.text, /合成的工作流命令/);
  });

  test('run show reads through the module\'s command-time assembly with the CLI\'s stderr, never serve\'s', async () => {
    const env = await migrated();
    await run(['user', 'create', '根管理员', '--role', 'admin'], env);
    const calls: string[] = [];
    const assembly: AssemblyModule = {
      assemble: () => {
        calls.push('assemble');
        return Promise.reject(new Error('serve 的装配不该被调用'));
      },
      assembleCommand: (config, records, io) => {
        calls.push('assembleCommand');
        io.stderr('合成的装配日志');
        return fakeDeps(config, records).deps;
      },
    };
    const shown = await run(['run', 'show', 'run_00000000000000000000000001'], env, { assembly: async () => assembly });
    assert.equal(shown.code, 1);
    assert.match(shown.text, /错误：没有运行 run_00000000000000000000000001/);
    assert.deepEqual(calls, ['assembleCommand']);
    assert.deepEqual(shown.err.slice(0, 1), ['合成的装配日志'], 'the assembly\'s log lines go to the CLI\'s stderr');
  });

  test('platform commands are delegated to hub/platform, with CIRCLE_HUB_TOKEN accepted and not passed on', async () => {
    const env = { CIRCLE_HUB_DATA_DIR: join(scratch, 'platform-root') };
    const result = await run(['init', '--bogus'], env);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /init --environment/);
    // An admin shell's token does not stop a platform command (it is a usage error here, not an unknown name)...
    const withToken: NodeJS.ProcessEnv = { ...env, CIRCLE_HUB_TOKEN: 'synthetic-operator-token-55cd' };
    const delegated = await run(['init', '--bogus'], withToken);
    assert.equal(delegated.code, 2, delegated.text);
    assert.match(delegated.text, /init --environment/);
    assert.doesNotMatch(delegated.text, /CIRCLE_HUB_TOKEN 不是 circle-hub 的配置项/);
    assert.doesNotMatch(delegated.text, /synthetic-operator-token-55cd/);
    // ...and is taken out of the environment before the platform (and whatever it starts) gets it.
    assert.equal(Object.hasOwn(withToken, 'CIRCLE_HUB_TOKEN'), false);
    // A name nobody knows is still refused by the platform.
    const typo = await run(['init', '--bogus'], { ...env, CIRCLE_HUB_TOKN: 'x' });
    assert.equal(typo.code, 1);
    assert.match(typo.text, /CIRCLE_HUB_TOKN 不是 circle-hub 的配置项/);
  });
});

test('member deletion commands are read-only until confirmed, compare the preview and replay the same digest-only operation',async()=>{
 const env=await migrated(),kit=await openRecords(loadServerConfig(env),{migrate:false});
 try{
  const {user:admin,token}=await kit.principals.bootstrapAdmin('合成删除管理员'),member=await kit.principals.createUser(admin,'合成待删除成员'),operator=tokensIn(memoryOperatorTokens(token.token,'synthetic deletion operator'));
  const memberToken=await kit.principals.issueToken(admin,member.id,'synthetic deletion token');
  const first=await kit.store.put({kind:'memory_version',schema:'memory-version@1',provenance:'declared',body:{space:member.id,markdown:'合成命令清除正文'}}),before=await kit.store.watermark!();
  assert.equal((await run(['user','delete',member.name],env,operator)).code,2);
  const check=await run(['user','delete',member.id,'--dry-run','--json'],env,operator);assert.equal(check.code,0,check.text);const old=JSON.parse(check.out[0]);assert.equal(await kit.store.watermark!(),before);assert.equal((await kit.principals.get(member.id))?.disabled,false);assert.doesNotMatch(check.text,/合成命令清除正文/);
  const execute=(p:any)=>run(['user','delete',member.id,'--confirm','--json','--operation-id='+p.operation_id,'--expected-state='+p.preview.state,'--epoch='+p.preview.epoch],env,operator);
  await kit.store.put({kind:'memory_version',schema:'memory-version@1',provenance:'declared',body:{space:member.id,markdown:'合成检查后的修改'}});assert.equal((await execute(old)).code,1);assert.equal((await kit.principals.get(member.id))?.disabled,false);
  const fresh=JSON.parse((await run(['user','delete',member.id,'--dry-run','--json'],env,operator)).out[0]),done=await execute(fresh);assert.equal(done.code,0,done.text);const receipt=JSON.parse(done.out[0]);assert.equal(await kit.store.get(first.digest),null);assert.ok((await kit.principals.get(member.id))?.deleted_at);assert.doesNotMatch(done.text,/合成命令清除正文|合成检查后的修改/);
  const replay=await run(['user','delete',member.id,'--confirm','--json','--operation-id='+fresh.operation_id],env,operator);assert.equal(replay.code,0,replay.text);assert.deepEqual(JSON.parse(replay.out[0]),receipt);assert.equal((await kit.store.list({kind:'member_deletion'})).items.length,1);
  assert.equal((await run(['user','enable',member.id],env,operator)).code,1);assert.equal((await run(['user','delete',admin.id,'--dry-run'],env,operator)).code,1);
  const textList=await run(['user','list'],env,operator);assert.equal(textList.code,0,textList.text);assert.ok(textList.text.includes(uiLabelOf('account_display_name','deleted_member')));assert.ok(!textList.text.includes(member.name));assert.doesNotMatch(textList.text,/usr_/);
  const jsonList=await run(['user','list','--json'],env,operator);assert.equal(jsonList.code,0,jsonList.text);assert.ok(jsonList.text.includes(member.id));assert.ok(jsonList.text.includes(uiLabelOf('account_display_name','deleted_member')));assert.ok(!jsonList.text.includes(member.name));
  assert.equal((await kit.principals.get(member.id))?.name,member.name,'display masking does not rewrite the identity tombstone');
  for(const args of [['token','list'],['token','list',member.id]]){const listed=await run(args,env,operator);assert.equal(listed.code,0,listed.text);assert.ok(listed.text.includes(memberToken.id)&&listed.text.includes(member.id)&&listed.text.includes(uiLabelOf('account_display_name','deleted_member')));assert.ok(!listed.text.includes(member.name));assert.ok(!listed.text.includes(memberToken.token));}
 }finally{await kit.close();}
});

test('user disable releases held leases atomically unless an unfinished dispatch job exists, and user delete supports --handover-to', async t => {
 const env = await migrated();
 const kit = await openRecords(loadServerConfig(env), { migrate: false });
 t.after(() => kit.close());
 const { newId, Database, createPool } = await import('../records/api.ts');
 const db = new Database(createPool(loadServerConfig(env).database, 2));
 t.after(() => db.end());
 const { LeaseService } = await import('../leases/api.ts');
 const leases = new LeaseService(db, { records: kit.store });
 const { user: earliest, token } = await kit.principals.bootstrapAdmin('合成最早管理员');
 const secondAdmin = await kit.principals.createUser(earliest, '合成第二管理员', 'admin');
 const member = await kit.principals.createUser(earliest, '合成交接成员');
 const other = await kit.principals.createUser(earliest, '合成同组接手成员');
 const operator = tokensIn(memoryOperatorTokens(token.token, 'synthetic-handover-cli-op'));
 // Unfinished dispatch job blocks disabling without releasing leases.
 assert.ok((await leases.register({ prefix: 'cli-handover/one/', declaredPrefix: 'cli-handover/', owner: member.id, by: earliest.id, admin: true, reason: '合成前缀' })).ok);
 assert.ok((await leases.acquire({ keys: ['cli-handover/one/env-1'], prefix: 'cli-handover/', holder: { user: member.id, run: newId('run') } })).ok);
 const time = new Date().toISOString();
 const job = 'a'.repeat(64);
 const binding = { job, initiated_by: member.id, user: member.id, executor: 'synthetic', executor_digest: 'b'.repeat(64), target_key: 'synthetic', input: null, resources: ['cli-handover/one/env-1'] };
 await kit.store.put({ kind: 'action', schema: 'action@1', provenance: 'observed', created_at: time, body: { action: 'validate', run: null, item: null, inputs: [], component: 'dispatch@1', lease: null, started_at: time, ended_at: time, result: 'completed', error_code: null, acceptance: null, codes: [], detail: { job, phase: 'reservation', binding } }, index: [{ key: 'dispatch.phase', value: 'reservation' }, { key: 'dispatch.job', value: job }] });
 const blocked = await run(['user', 'disable', member.name], env, operator);
 assert.equal(blocked.code, 1, blocked.text);
 assert.match(blocked.text, /还没有终态/);
 assert.equal((await kit.principals.get(member.id))?.disabled, false);
 assert.equal((await leases.activeForUser(member.id)).length, 1);
 // Once the job finishes, disabling succeeds and releases the lease immediately.
 await kit.store.put({ kind: 'action', schema: 'action@1', provenance: 'observed', created_at: time, body: { action: 'validate', run: null, item: null, inputs: [], component: 'dispatch@1', lease: null, started_at: time, ended_at: time, result: 'completed', error_code: null, acceptance: null, codes: [], detail: { job, phase: 'complete', done: true } }, index: [{ key: 'dispatch.job', value: job }] });
 const disabled = await run(['user', 'disable', member.name], env, operator);
 assert.equal(disabled.code, 0, disabled.text);
 assert.equal((await kit.principals.get(member.id))?.disabled, true);
 assert.equal((await leases.activeForUser(member.id)).length, 0);
 assert.ok((await leases.acquire({ keys: ['cli-handover/one/env-1'], prefix: 'cli-handover/', holder: { user: other.id, run: newId('run') } })).ok);
 // Delete with explicit --handover-to transfers lease registration to secondAdmin, not earliest.
 const dryRun = await run(['user', 'delete', member.id, '--dry-run', '--json', '--handover-to', secondAdmin.name], env, operator);
 assert.equal(dryRun.code, 0, dryRun.text);
 const check = JSON.parse(dryRun.out[0]);
 assert.equal(check.preview.handover_to, secondAdmin.id);
 assert.equal(check.preview.handover_source, 'explicit');
 assert.match(check.command, new RegExp(`--handover-to=${secondAdmin.id}`));
 const deleted = await run(['user', 'delete', member.id, '--confirm', '--json', '--operation-id=' + check.operation_id, '--expected-state=' + check.preview.state, '--epoch=' + check.preview.epoch, '--handover-to=' + secondAdmin.id], env, operator);
 assert.equal(deleted.code, 0, deleted.text);
 assert.deepEqual(await leases.ownedPrefixes(secondAdmin.id), ['cli-handover/one/']);
 assert.deepEqual(await leases.ownedPrefixes(earliest.id), []);
});
