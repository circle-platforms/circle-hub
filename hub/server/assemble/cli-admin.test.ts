import { recordingRunner, socketPort, freePort, captureIo } from '../../platform/test-support.ts';
import type {Environment} from '../../../contracts/generated/vocabulary.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import {secretNameOf} from '../../../contracts/src/variables.ts';
import { addSyntheticResource, setSyntheticCredential, setSyntheticCredentials } from '../../connectors/testing/credentials.ts';
import { repositorySkillVersion } from '../../testing/skills.ts';
// The administrator commands through the server CLI's main, in-process, on a temporary socket-only PostgreSQL: init-admin
// (the token stored, never printed; a token it cannot store is revoked or said to be live), the operator token from
// CIRCLE_HUB_TOKEN or the store and every state-changing command refused without it or for a non-admin, read-only commands
// as the token's account (a token file that cannot be read costs a notice), the pack lifecycle, resources and
// credentials (the portal password kept as the digest its system profile names, values from stdin only; what a running Hub
// keeps in memory), commands without the vault key, knowledge sync with produced, skipped and
// failed builds, its exit code and a second sync that produces nothing, roots and diffs, and text that could steer a
// terminal. The external systems are the connectors' loopback stubs; the packs are tiny synthetic ones written to a
// temporary directory. Every line printed, the assemblies' log lines included, is scanned for secrets.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_LIMITS, type HubConfig } from '../../config/index.ts';
import { ResourceRegistry } from '../../connectors/resources.ts';
import { agileFixture, passwordDigest, startAgileStub, startBuildSiteStub, startStub, type AgileStub, type StubServer } from '../../connectors/testing/api.ts';
import { DEFAULT_KEY_ACCOUNT, DEFAULT_KEY_SERVICE, fileKeyProvider, fileKeyStore, keyDirectory, runPlatformCommand, createContext, postgresFor, runCommand, OPERATOR_TOKEN_ITEM, VAULT_KEY_ITEM, type KeyProvider, type CommandRunner } from '../../platform/api.ts';
import { DEFAULT_ADMIN_NAME, openRecords, type SourceArtifactBody, type RecordKind, type RecordsKit, type User } from '../../records/index.ts';
import { osIsolationAvailable } from '../../rules/api.ts';
import { withFiles, writePack } from '../../runs/api.ts';
import type { AssemblyModule, CliContext, ListenInfo } from '../api.ts';
import { adminCommands, type AdminCommandOptions } from '../cli-admin.ts';
import { CliError } from '../errors.ts';
import { loadServerConfig } from '../main.ts';
import { assembleHub, createAssembly } from './hub.ts';
import { OPERATOR_TOKEN_VARIABLE, fileOperatorTokens, memoryOperatorTokens, type OperatorTokenStore } from './operator-token.ts';
import { openCliHarness, type CliHarness, type Deployment, type RunResult } from './test-cli.ts';
import { LeaseService } from '../../leases/service.ts';
import { ExecutorRegistry } from '../../dispatch/api.ts';
import { definition as executorDefinition } from '../../dispatch/testing/definition.ts';
import { createPool, Database } from '../../records/db.ts';
import { AGILE_PACK, PRODUCT_PACK, REVIEW_PACK, SITE_PACK, agilePack, reviewPack, syncSiteFiles, writeTestPacks } from './test-packs.ts';


const DOCUMENT = 'd7f3k9';
const PASSWORD = 'Synthetic#Pass42';
const WRONG_PASSWORD = 'Wrong#Pass00';

let harness: CliHarness;
let requireOsIsolation: boolean;
let packRoot: string;
let packs: Awaited<ReturnType<typeof writeTestPacks>>;
let agile: AgileStub;
let site: StubServer;
/** Every secret value a test handled: none may appear in any printed line. */
const secrets = new Set<string>([PASSWORD, passwordDigest(PASSWORD), WRONG_PASSWORD, passwordDigest(WRONG_PASSWORD)]);
const deployments: Deployment[] = [];

before(async () => {
  harness = await openCliHarness();
  requireOsIsolation = await osIsolationAvailable();
  packRoot = await mkdtemp(join(tmpdir(), 'circle-hub-assemble-packs-'));
  packs = await writeTestPacks(packRoot);
  agile = await startAgileStub(agileFixture(DOCUMENT, { password: PASSWORD }));
  site = await startBuildSiteStub(syncSiteFiles());
});

after(async () => {
  try {
    for (const deployment of deployments) {
      for (const line of deployment.printed) for (const secret of secrets) assert.ok(!line.includes(secret), `a printed line holds a secret: ${line.slice(0, 80)}`);
    }
  } finally {
    await agile?.close();
    await site?.close();
    await harness?.close();
    if (packRoot) await rm(packRoot, { recursive: true, force: true });
  }
});

interface Admin {
  deployment: Deployment;
  tokens: (OperatorTokenStore & { value: string | null }) | null;
  /** The output of init-admin, when setup ran it. */
  init: RunResult | null;
  /** Values the next `secret set` reads from "stdin", in order. */
  stdin: string[];
  run(argv: string[], env?: Record<string, string>): Promise<RunResult>;
  /** The records of the deployment, opened as the runtime role (closed by the caller). */
  kit(): Promise<RecordsKit>;
}

interface SetupOptions {
  keyProvider?: () => KeyProvider;
  tokens?: OperatorTokenStore & { value: string | null };
  /** Replaces the token store altogether (the deployment's private key file); `tokens` is then null. */
  store?: (config: HubConfig, service: string) => OperatorTokenStore;
  initAdmin?: boolean;
  deployment?: { key?: boolean; migrate?: boolean; extra?: Record<string, string> };
}

async function setup(options: SetupOptions = {}): Promise<Admin> {
  const deployment = await harness.deployment(options.deployment);
  deployments.push(deployment);
  const tokens = options.store === undefined ? (options.tokens ?? memoryOperatorTokens(null, '测试令牌存储')) : null;
  const stdin: string[] = [];
  const commandOptions: AdminCommandOptions = {
    tokens: options.store ?? (() => tokens as OperatorTokenStore),
    readSecret: async () => {
      const value = stdin.shift();
      if (value === undefined) throw new Error('测试没有准备标准输入');
      return value;
    },
    // No `log`: the commands' assemblies write their log lines to the CLI's stderr, which the secret scan covers.
    assembly: { requireOsIsolation, resourceCacheMs: 0 },
  };
  const module: AssemblyModule = {
    assemble: createAssembly(commandOptions.assembly),
    registerCommands: (register) => {
      for (const command of adminCommands(commandOptions)) register(command);
    },
  };
  const admin: Admin = {
    deployment,
    tokens,
    init: null,
    stdin,
    // The server CLI's built-in state-changing commands read the same operator token store as the assembly's commands.
    run: (argv, env = {}) => deployment.run(argv, { assembly: async () => module, operatorTokens: commandOptions.tokens, ...(options.keyProvider ? { keyProvider: options.keyProvider } : {}) }, env),
    kit: () => openRecords(loadServerConfig(deployment.env), { migrate: false, keyProvider: options.keyProvider?.() ?? deployment.key }),
  };
  if (options.initAdmin !== false) {
    const init = await admin.run(['init-admin', '根管理员']);
    assert.equal(init.code, 0, init.text);
    admin.init = init;
    if (tokens?.value) secrets.add(tokens.value);
  }
  return admin;
}

async function withKit<T>(admin: Admin, fn: (kit: RecordsKit) => Promise<T>): Promise<T> {
  const kit = await admin.kit();
  try {
    return await fn(kit);
  } finally {
    await kit.close();
  }
}

/** A user with a token (built-in commands of the server CLI), the token kept secret. */
async function userWithToken(admin: Admin, name: string): Promise<string> {
  assert.equal((await admin.run(['user', 'create', name])).code, 0);
  const issued = await admin.run(['token', 'issue', name]);
  assert.equal(issued.code, 0, issued.text);
  const token = issued.out.find((line) => /^[A-Za-z0-9_-]{43}$/.test(line));
  assert.ok(token);
  secrets.add(token);
  // Built-in issue prints the token once, by design; that line is not one of the assembly's outputs.
  admin.deployment.printed.splice(admin.deployment.printed.indexOf(token), 1);
  return token;
}

async function expectOk(admin: Admin, argv: string[], env?: Record<string, string>): Promise<RunResult> {
  const result = await admin.run(argv, env);
  assert.equal(result.code, 0, `${argv.join(' ')}\n${result.text}`);
  return result;
}

async function countRecords(kit: RecordsKit, kind: RecordKind): Promise<number> {
  let count = 0;
  let cursor: string | null = null;
  do {
    const page: { items: unknown[]; next: string | null } = await kit.store.list({ kind, limit: 500, cursor });
    count += page.items.length;
    cursor = page.next;
  } while (cursor !== null);
  return count;
}

async function countFiles(dir: string): Promise<number> {
  return (await readdir(dir)).length;
}

describe('init-admin and the operator token', () => {
  test('user list JSON distinguishes an empty database and existing administrators without exposing password material', async () => {
    const admin=await setup({initAdmin:false});
    assert.deepEqual(JSON.parse((await expectOk(admin,['user','list','--json'])).text),[]);
    const created=await admin.run(['init-admin','合成列表管理员']);assert.equal(created.code,0,created.text);
    const initial=created.out.find(line=>/^[A-Za-z0-9_-]{24}$/.test(line));assert.ok(initial);
    await expectOk(admin,['user','create','合成列表成员']);
    await expectOk(admin,['user','disable','合成列表成员']);
    const listed=await expectOk(admin,['user','list','--json']);const users=JSON.parse(listed.text);
    assert.equal(users.length,2);assert.equal(users.find((user:any)=>user.role==='admin')?.name,'合成列表管理员');
    assert.equal(users.find((user:any)=>user.role==='user')?.disabled,true);
    assert.deepEqual(Object.keys(users[0]).sort(),['id','name','role','disabled','created_at','updated_at'].sort());
    assert.doesNotMatch(listed.text,/password|token/);assert.ok(!listed.text.includes(initial));
  });

  test('password-reset recovers the sole administrator before the first change and revokes console sessions only', async () => {
    const admin=await setup();
    const original=admin.init!.out.find(line=>/^[A-Za-z0-9_-]{24}$/.test(line));assert.ok(original);
    const state=await withKit(admin,async kit=>{
      const users=await kit.principals.list();assert.equal(users.length,1);
      const user=users[0], verified=await kit.principals.verifyPassword(user.name,original);assert.ok(verified?.mustChange);
      const session=await kit.principals.openConsoleSession(user.id,verified.revision);assert.ok(session);
      return {user,session:session.token,history:await kit.principals.history(user.id)};
    });
    const reset=await admin.run(['user','password-reset',state.user.name]);assert.equal(reset.code,0,reset.text);
    const password=reset.out.find(line=>/^[A-Za-z0-9_-]{24}$/.test(line));assert.ok(password&&password!==original);
    assert.equal(reset.out.filter(line=>line===password).length,1);assert.match(reset.text,/初始密码.*仅显示一次.*首次登录必须修改/);
    assert.equal(reset.err.length,0);
    await withKit(admin,async kit=>{
      assert.equal(await kit.principals.verifyPassword(state.user.name,original),null);
      const verified=await kit.principals.verifyPassword(state.user.name,password);assert.ok(verified?.mustChange);
      assert.equal(await kit.principals.authenticate('Bearer '+state.session),null);
      assert.equal((await kit.principals.authenticate('Bearer '+admin.tokens!.value))?.id,state.user.id,'the host operator token remains usable');
      const history=await kit.principals.history(state.user.id);assert.equal(history.length,state.history.length+1);
      assert.equal(history.at(-1)?.password_changed,true);assert.equal(history.at(-1)?.changed_by,state.user.id);
      assert.ok(!JSON.stringify(history).includes(password));
      assert.equal(await kit.principals.changePassword(verified.user,password,'synthetic-recovered-admin-password'),true);
      assert.equal((await kit.principals.verifyPassword(state.user.name,'synthetic-recovered-admin-password'))?.mustChange,false);
    });
    assert.ok(!(await admin.run(['user','list'])).text.includes(password),'listing never retrieves the initial password');
  });

  test('password-reset refuses missing, invalid and member operator tokens and a forged --as without changing history', async () => {
    const admin=await setup();
    const memberToken=await userWithToken(admin,'合成重置权限成员');
    const before=await withKit(admin,async kit=>kit.principals.history((await kit.principals.findByName('根管理员'))!.id));
    for(const token of ['invalid',memberToken])assert.equal((await admin.run(['user','password-reset','根管理员'],{[OPERATOR_TOKEN_VARIABLE]:token})).code,1);
    const stored=admin.tokens!.value;admin.tokens!.value=null;
    assert.equal((await admin.run(['user','password-reset','根管理员'])).code,1);admin.tokens!.value=stored;
    assert.equal((await admin.run(['user','password-reset','根管理员','--as','根管理员'])).code,2);
    assert.equal((await admin.run(['user','password-reset','合成不存在账户'])).code,1);
    assert.equal((await admin.run(['user','password-reset'])).code,2);
    const after=await withKit(admin,async kit=>kit.principals.history((await kit.principals.findByName('根管理员'))!.id));
    assert.deepEqual(after,before);
  });

  test('initial passwords use stdin when supplied and otherwise appear once with a forced first change', async () => {
    const supplied='synthetic-install-password';
    const configured=await setup({initAdmin:false});configured.stdin.push(supplied);
    const created=await configured.run(['init-admin','合成安装管理员','--password-stdin']);assert.equal(created.code,0,created.text);
    assert.ok(!created.text.includes(supplied));
    await withKit(configured,async kit=>{
      const verified=await kit.principals.verifyPassword('合成安装管理员',supplied);assert.ok(verified);assert.equal(verified.mustChange,false);
    });
    const random=await setup();
    const password=random.init!.out.find(line=>/^[A-Za-z0-9_-]{24}$/.test(line));assert.ok(password);
    assert.equal(random.init!.out.filter(line=>line===password).length,1);
    await withKit(random,async kit=>{
      const verified=await kit.principals.verifyPassword('根管理员',password);assert.ok(verified?.mustChange);
    });
    const member=await random.run(['user','create','合成口令成员']);assert.equal(member.code,0,member.text);
    const initial=member.out.find(line=>/^[A-Za-z0-9_-]{24}$/.test(line));assert.ok(initial);
    assert.ok(!(await random.run(['user','list'])).text.includes(initial));
    await withKit(random,async kit=>assert.ok((await kit.principals.verifyPassword('合成口令成员',initial))?.mustChange));
  });
  test('an existing administrator can reissue into the private key file without displaying the token', async () => {
    const admin = await setup({store:(config,service)=>fileOperatorTokens(config.dataDir,service)});
    const config=loadServerConfig(admin.deployment.env);const store=fileOperatorTokens(config.dataDir,DEFAULT_KEY_SERVICE);
    const original=await store.read();assert.ok(original);secrets.add(original);
    const master=fileKeyStore({root:config.dataDir,service:DEFAULT_KEY_SERVICE,account:'synthetic-master',item:VAULT_KEY_ITEM});
    await master.write(Buffer.alloc(32,17));
    const refused=await admin.run(['operator-token','reissue']);
    assert.equal(refused.code,1);assert.match(refused.text,/remove --confirm-only-operator-token/);
    assert.equal((await admin.run(['operator-token','remove'])).code,2);
    assert.equal(await store.read(),original);
    const tokenId=await withKit(admin,async kit=>(await kit.principals.tokens((await kit.principals.findByName('根管理员'))!.id))[0]!.id);
    const revoked=await admin.run(['token','revoke',tokenId]);
    assert.equal(revoked.code,0,revoked.text);assert.match(revoked.text,/remove --confirm-only-operator-token/);
    assert.equal((await admin.run(['operator-token','remove','--confirm-only-operator-token'])).code,0);
    assert.equal(await store.read(),null);
    assert.equal((await admin.run(['operator-token','remove','--confirm-only-operator-token'])).code,0);
    assert.deepEqual(await master.read(),Uint8Array.from(Buffer.alloc(32,17)));
    const result=await admin.run(['operator-token','reissue','--as','根管理员']);
    assert.equal(result.code,0,result.text);const token=await store.read();assert.ok(token && token!==original);secrets.add(token);
    assert.ok(!result.text.includes(token));await expectOk(admin,['user','create','合成用户']);
  });
  test('init-admin creates the first admin and stores its token without printing it; it is refused once an admin exists', async () => {
    const admin = await setup();
    const token = admin.tokens?.value;
    assert.ok(token, 'the token is in the store');
    const principal = await withKit(admin, (kit) => kit.principals.authenticate(`Bearer ${token}`));
    assert.equal(principal?.role, 'admin');
    assert.equal(principal?.name, '根管理员');
    // The token file is the normal path; an exported CIRCLE_HUB_TOKEN would make serve refuse to start.
    assert.match(admin.init?.text ?? '', /它的令牌已存进测试令牌存储，没有显示/);
    assert.doesNotMatch(admin.init?.text ?? '', /usr_|tok_/);
    assert.match(admin.init?.text ?? '', /之后改变状态的命令（user、token 和 pack、resource、secret、knowledge 里的这类命令）都从这个操作令牌文件读管理员令牌/);
    assert.doesNotMatch(admin.init?.text ?? '', /CIRCLE_HUB_TOKEN/);
    const again = await admin.run(['init-admin', '第二位']);
    assert.equal(again.code, 1);
    assert.match(again.text, /已经有管理员/);
    assert.match(again.text, /token issue/);
    assert.match(again.text, /操作令牌丢了（令牌文件丢失，或它的令牌已撤销）就用 circle-hub operator-token reissue/, 'a way that works without the token');
    const unnamed = await admin.run(['init-admin']);
    assert.equal(unnamed.code, 1, 'without a name it is the same refusal once an admin exists');
    assert.match(unnamed.text, /已经有管理员/);
    assert.equal((await admin.run(['init-admin', '甲', '乙'])).code, 2);
  });

  test(`init-admin without a name creates the first admin as ${DEFAULT_ADMIN_NAME}, which signs in with the password read from stdin`, async () => {
    const rejected = await setup({ initAdmin: false });
    rejected.stdin.push('synthetic-default-admin-password');
    const refused = await rejected.run(['init-admin', '--password-stdin']);
    assert.equal(refused.code, 2, refused.text);
    assert.match(refused.text, /当前用户名/);
    const admin = await setup({ initAdmin: false });
    admin.stdin.push('synthetic-default-root-passphrase');
    const created = await admin.run(['init-admin', '--password-stdin']);
    assert.equal(created.code, 0, created.text);
    assert.match(created.text, new RegExp(`已建立第一位管理员 ${DEFAULT_ADMIN_NAME}$`, 'm'));
    assert.doesNotMatch(created.text, /usr_/);
    if (admin.tokens?.value) secrets.add(admin.tokens.value);
    await withKit(admin, async (kit) => {
      const signed = await kit.principals.verifyPassword(DEFAULT_ADMIN_NAME, 'synthetic-default-root-passphrase');
      assert.equal(signed?.user.role, 'admin');
      assert.equal(signed?.mustChange, false);
    });
    assert.match((await admin.run(['help'])).text, new RegExp(`init-admin +\\[<用户名>\\] \\[--password-stdin\\] +建第一位管理员（省略用户名时为 ${DEFAULT_ADMIN_NAME}）`));
  });

  test('init-admin uses the empty database and atomically replaces a previous database operator file without exposing credentials', async () => {
    const previous=await setup();
    const stale=previous.tokens!.value!;assert.ok(stale);
    const replacementFlags:boolean[]=[];
    const admin=await setup({initAdmin:false,store:(config,service)=>{
      const actual=fileOperatorTokens(config.dataDir,service);
      return {...actual,write:async(token,options)=>{replacementFlags.push(options?.replace===true);await actual.write(token,options);}};
    }});
    assert.deepEqual(await withKit(admin,kit=>kit.principals.list()),[]);
    const store=fileOperatorTokens(admin.deployment.dataDir,DEFAULT_KEY_SERVICE);
    await store.write(stale);
    const password='SyntheticFirstAdminPassword93#';secrets.add(password);
    admin.stdin.push(password);
    const result=await expectOk(admin,['init-admin','根管理员','--password-stdin']);
    assert.deepEqual(replacementFlags,[true]);
    assert.match(result.text,/已原子替换上一个库留下的操作令牌文件/);
    const current=await store.read();assert.ok(current && current!==stale);secrets.add(current);
    for(const value of [stale,current,password])assert.ok(!result.text.includes(value),'credentials never appear in CLI output');
    assert.deepEqual(admin.stdin,[]);
    await withKit(admin,async kit=>{
      const users=await kit.principals.list();assert.equal(users.length,1);assert.equal(users[0].role,'admin');
      assert.equal((await kit.principals.authenticate('Bearer '+current))?.id,users[0].id);
      assert.equal(await kit.principals.authenticate('Bearer '+stale),null);
      const signed=await kit.principals.verifyPassword('根管理员',password);
      assert.equal(signed?.user.id,users[0].id);assert.equal(signed?.mustChange,false);
    });
  });

  test('when the token cannot be stored, the admin exists, its token is revoked and the fix is operator-token reissue, which needs no token', async () => {
    const failing = Object.assign(memoryOperatorTokens(null, '测试令牌存储'), {
      async write() {
        throw new Error('密钥目录不可用（合成）');
      },
    });
    const admin = await setup({ tokens: failing, initAdmin: false });
    const result = await admin.run(['init-admin', '根管理员']);
    assert.equal(result.code, 1);
    assert.match(result.text, /没能存进测试令牌存储：密钥目录不可用（合成）。这个令牌已撤销，没有显示/);
    assert.match(result.text, /处理：确认私有密钥目录可用后，用 circle-hub operator-token reissue --as 根管理员 签发新令牌存进测试令牌存储（不显示）$/);
    assert.doesNotMatch(result.text, /token issue/, 'never a command that needs the token that could not be stored');
    await withKit(admin, async (kit) => {
      const user = (await kit.principals.findByName('根管理员'))!;
      const tokens = await kit.principals.tokens(user.id);
      assert.equal(tokens.length, 1);
      assert.notEqual(tokens[0].revoked_at, null, 'the unseen token was revoked');
    });
    assert.ok(!result.out.some((line) => /^[A-Za-z0-9_-]{43}$/.test(line)), 'no token printed');
  });

  test('when the token cannot be stored and its revocation is not confirmed, init-admin says the token may be live and names token revoke', async () => {
    let open: () => Promise<RecordsKit> = () => Promise.reject(new Error('not set up'));
    const failing = Object.assign(memoryOperatorTokens(null, '测试令牌存储'), {
      async write() {
        // The token is taken away before the command's own revocation, which then finds nothing to revoke (false).
        const kit = await open();
        try {
          const user = (await kit.principals.findByName('根管理员'))!;
          const [issued] = await kit.principals.tokens(user.id);
          await kit.principals.revokeToken({ id: user.id, name: user.name, role: user.role }, issued.id);
        } finally {
          await kit.close();
        }
        throw new Error('读回超时（合成）');
      },
    });
    const admin = await setup({ tokens: failing, initAdmin: false });
    open = admin.kit;
    const result = await admin.run(['init-admin', '根管理员']);
    assert.equal(result.code, 1);
    assert.match(result.text, /这个没有显示过的令牌 (tok_[0-9a-z]{26}) 没能确认已经撤销/);
    const id = /令牌 (tok_[0-9a-z]{26}) 没能确认/.exec(result.text)![1];
    // First a working operator token (the reissue needs none), then the revocation (which needs one).
    assert.match(result.text, new RegExp(`处理：确认私有密钥目录可用后，用 circle-hub operator-token reissue --as 根管理员 签发新令牌存进测试令牌存储（不显示）；再用 circle-hub token revoke ${id} 撤销这个没有显示过的令牌$`));
    assert.doesNotMatch(result.text, /这个令牌已撤销/);
  });

  test('when the revocation itself fails, init-admin says so with the reason (a fake context, no database)', async () => {
    const at = '2026-10-22T00:00:00.000Z';
    const user = { id: 'usr_00000000000000000000000001', name: '根管理员', role: 'admin', disabled: false, created_at: at } as unknown as User;
    const kit = {
      principals: {
        list: async () => [],
        bootstrapAdmin: async () => ({ user, token: { id: 'tok_00000000000000000000000001', token: 'A'.repeat(43), label: '', created_at: at } }),
        revokeToken: async () => {
          throw new Error('数据库连接断开（合成）');
        },
      },
    } as unknown as RecordsKit;
    const config: HubConfig = {
      dataDir: join(harness.scratch, 'fake-data'),
      logDir: join(harness.scratch, 'fake-data', 'logs'),
      host: '127.0.0.1',
      port: 0,
      database: { host: harness.postgres.socketDir, port: harness.postgres.config.port, database: 'unused', user: 'unused' },
      limits: { ...DEFAULT_LIMITS },
    };
    const store = Object.assign(memoryOperatorTokens(null, '测试令牌存储'), {
      async write() {
        throw new Error('密钥目录不可用（合成）');
      },
    });
    const ctx: CliContext = {
      io: { stdout: () => {}, stderr: () => {}, env: {}, cwd: harness.scratch },
      config: () => config,
      records: async () => kit,
      deps: async () => Promise.reject(new Error('not used')),
      actingAdmin: async () => Promise.reject(new Error('not used')),
    };
    const initAdmin = adminCommands({ tokens: () => store }).find((command) => command.name === 'init-admin')!;
    await assert.rejects(initAdmin.run(['根管理员'], ctx), (error: unknown) => {
      assert.ok(error instanceof CliError);
      assert.match(error.message, /没能存进测试令牌存储：密钥目录不可用（合成）。这个没有显示过的令牌 tok_00000000000000000000000001 没能确认已经撤销（数据库连接断开（合成））/);
      assert.equal(
        error.hint,
        '确认私有密钥目录可用后，用 circle-hub operator-token reissue --as 根管理员 签发新令牌存进测试令牌存储（不显示）；再用 circle-hub token revoke tok_00000000000000000000000001 撤销这个没有显示过的令牌',
      );
      return true;
    });
  });

  test('a lost operator token file is recovered without any token: operator-token reissue stores a new admin token, never shown, and every refusal on the way names it', async () => {
    const admin = await setup();
    const original = admin.tokens!.value!;
    await userWithToken(admin, '甲');
    // The token file is lost (a reset data root, another machine); init-admin never showed its token.
    admin.tokens!.value = null;
    for (const argv of [['token', 'issue', '根管理员', '--raw'], ['user', 'create', '新管理员', '--role', 'admin'], ['pack', 'grant-publish', '根管理员']]) {
      const refused = await admin.run(argv);
      assert.equal(refused.code, 1, argv.join(' '));
      assert.match(refused.text, /要管理员令牌，没有找到/);
      assert.match(refused.text, /用 circle-hub operator-token reissue 给一位启用中的管理员签发新令牌存进测试令牌存储（不显示）/, argv.join(' '));
    }
    const init = await admin.run(['init-admin', '另一位']);
    assert.match(init.text, /operator-token reissue/);
    // operator-token set wants a token; without one its refusal names the reissue, never `token issue`.
    admin.stdin.push('B'.repeat(43));
    const set = await admin.run(['operator-token', 'set']);
    assert.equal(set.code, 1);
    assert.match(set.text, /手里没有的话，用 circle-hub operator-token reissue 给一位启用中的管理员签发新令牌，直接存进操作令牌文件（不显示）/);
    assert.doesNotMatch(set.text, /token issue/);

    const reissued = await admin.run(['operator-token', 'reissue']);
    assert.equal(reissued.code, 0, reissued.text);
    const token = admin.tokens!.value;
    assert.ok(token !== null && token !== original, 'a new token is in the item');
    secrets.add(token);
    assert.ok(!reissued.text.includes(token), 'never shown');
    const id = /签发新的操作令牌 (tok_[0-9a-z]{26})/.exec(reissued.text)?.[1];
    assert.ok(id, reissued.text);
    assert.match(reissued.text, /^已为管理员 根管理员（usr_[0-9a-z]{26}）签发新的操作令牌 tok_[0-9a-z]{26}，存进了测试令牌存储，没有显示/);
    assert.match(reissued.text, /原来的操作令牌如果还有效（例如还留在另一台机器的令牌文件里），用 circle-hub token list 根管理员 查看/);
    await withKit(admin, async (kit) => {
      assert.equal((await kit.principals.authenticate(`Bearer ${token}`))?.name, '根管理员');
      const root = (await kit.principals.findByName('根管理员'))!;
      const issued = (await kit.principals.tokens(root.id)).find((t) => t.id === id)!;
      assert.equal(issued.label, '操作令牌（重新签发）', 'the token list says where it came from');
      assert.equal(issued.created_by, root.id);
    });
    // The changing commands, built-in and the assembly's, act with it again.
    await expectOk(admin, ['user', 'create', '乙']);
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    // A reissue never replaces an item, working or not.
    const twice = await admin.run(['operator-token', 'reissue']);
    assert.equal(twice.code, 1);
    assert.match(twice.text, /测试令牌存储里已经有操作令牌，不覆盖/);
    assert.match(twice.text, /operator-token remove --confirm-only-operator-token/);
    assert.equal(admin.tokens!.value, token, 'unchanged');
  });

  test('revoking the operator token itself is done and said, with the way back; a dead item is replaced by a reissue once it is removed', async () => {
    const admin = await setup();
    const original = admin.tokens!.value!;
    const bootstrap = await withKit(admin, async (kit) => (await kit.principals.tokens((await kit.principals.findByName('根管理员'))!.id))[0].id);
    // Revocation is how a leaked token is stopped: it is never refused, and here it cuts off the item's own token.
    const revoked = await admin.run(['token', 'revoke', bootstrap]);
    assert.equal(revoked.code, 0, revoked.text);
    assert.ok(revoked.out.includes(`令牌 ${bootstrap} 已撤销，立即失效`));
    assert.ok(
      revoked.err.includes('注意：测试令牌存储里的操作令牌现在已不能用（令牌已撤销或账号已停用）：之后改变状态的命令会被拒绝；恢复：运行 circle-hub operator-token remove --confirm-only-operator-token（仅删除本地操作令牌，不改密钥库主密钥；不会撤销数据库令牌），再运行 circle-hub operator-token reissue（有几位管理员时加 --as <管理员>）'),
      revoked.text,
    );
    const dead = await admin.run(['token', 'issue', '根管理员', '--raw']);
    assert.equal(dead.code, 1);
    assert.match(dead.text, /令牌无效，或者不属于启用中的管理员/);
    assert.match(dead.text, /处理：测试令牌存储里的操作令牌已不能用（已撤销、账号已停用或不再是管理员）：运行 circle-hub operator-token remove --confirm-only-operator-token（仅删除本地操作令牌，不改密钥库主密钥；不会撤销数据库令牌），再运行 circle-hub operator-token reissue/);
    assert.equal((await admin.run(['operator-token', 'reissue'])).code, 1, 'the dead item is still there');
    admin.tokens!.value = null; // removed with operator-token remove
    await expectOk(admin, ['operator-token', 'reissue']);
    secrets.add(admin.tokens!.value!);
    assert.notEqual(admin.tokens!.value, original);
    // Revoking another token says nothing more.
    const other = await userWithToken(admin, '甲');
    const otherId = await withKit(admin, async (kit) => (await kit.principals.tokens((await kit.principals.findByName('甲'))!.id))[0].id);
    const quiet = await admin.run(['token', 'revoke', otherId]);
    assert.equal(quiet.code, 0);
    assert.deepEqual(quiet.err, [], 'the operator token still works');
    assert.ok(!quiet.text.includes(other));
    // CIRCLE_HUB_TOKEN for one command: revoking that very token is said for it alone.
    await expectOk(admin, ['user', 'create', '第二管理员', '--role', 'admin']);
    const extra = await expectOk(admin, ['token', 'issue', '第二管理员', '--raw']);
    const extraToken = extra.out[0];
    secrets.add(extraToken);
    admin.deployment.printed.splice(admin.deployment.printed.indexOf(extraToken), 1);
    const extraId = /签发令牌 (tok_[0-9a-z]{26})/.exec(extra.err[0])![1];
    const self = await admin.run(['token', 'revoke', extraId], { [OPERATOR_TOKEN_VARIABLE]: extraToken });
    assert.equal(self.code, 0, self.text);
    assert.deepEqual(self.err, ['注意：CIRCLE_HUB_TOKEN 给这条命令的管理员令牌现在已不能用（令牌已撤销或账号已停用）']);
    assert.ok(!self.text.includes(extraToken));
  });

  test('disabling the operator token\'s own account is said, with the way back through another admin', async () => {
    const admin = await setup();
    await expectOk(admin, ['user', 'create', '第二管理员', '--role', 'admin']);
    const disabled = await admin.run(['user', 'disable', '根管理员']);
    assert.equal(disabled.code, 0, disabled.text);
    assert.match(disabled.err.join('\n'), /注意：测试令牌存储里的操作令牌现在已不能用（令牌已撤销或账号已停用）：之后改变状态的命令会被拒绝；恢复：/);
    admin.tokens!.value = null;
    // Two admins existed; one is enabled now, so --as may be left out.
    const reissued = await expectOk(admin, ['operator-token', 'reissue']);
    assert.match(reissued.text, /^已为管理员 第二管理员（/);
    secrets.add(admin.tokens!.value!);
    await expectOk(admin, ['user', 'enable', '根管理员']);
  });

  test('operator-token reissue names its admin among several, refuses a user and revokes a token it cannot store', async () => {
    const admin = await setup();
    await expectOk(admin, ['user', 'create', '第二管理员', '--role', 'admin']);
    await userWithToken(admin, '甲');
    admin.tokens!.value = null;
    const ambiguous = await admin.run(['operator-token', 'reissue']);
    assert.equal(ambiguous.code, 1);
    assert.match(ambiguous.text, /有多位管理员，要用 --as <名字> 指明以谁的身份操作/);
    const user = await admin.run(['operator-token', 'reissue', '--as', '甲']);
    assert.equal(user.code, 1);
    assert.match(user.text, /甲 不是启用中的管理员/);
    assert.equal((await admin.run(['operator-token', 'reissue', 'extra'])).code, 2);
    assert.equal(admin.tokens!.value, null, 'nothing was stored');
    const named = await expectOk(admin, ['operator-token', 'reissue', '--as', '第二管理员']);
    assert.match(named.text, /^已为管理员 第二管理员（/);
    const stored = admin.tokens!.value!;
    secrets.add(stored);
    assert.equal((await withKit(admin, (kit) => kit.principals.authenticate(`Bearer ${stored}`)))?.name, '第二管理员');
    // A key directory that refuses the write: the issued token is revoked, never shown, and the message says so.
    admin.tokens!.value = null;
    const write = admin.tokens!.write;
    admin.tokens!.write = async () => {
      throw new Error('密钥目录不可用（合成）');
    };
    try {
      const failed = await admin.run(['operator-token', 'reissue', '--as', '根管理员']);
      assert.equal(failed.code, 1);
      assert.match(failed.text, /^错误：已为管理员 根管理员（usr_[0-9a-z]{26}）签发新的操作令牌 tok_[0-9a-z]{26}，但令牌没能存进测试令牌存储：密钥目录不可用（合成）。这个令牌已撤销，没有显示/);
      const id = /操作令牌 (tok_[0-9a-z]{26})，但/.exec(failed.text)![1];
      await withKit(admin, async (kit) => {
        const root = (await kit.principals.findByName('根管理员'))!;
        assert.notEqual((await kit.principals.tokens(root.id)).find((t) => t.id === id)?.revoked_at, null, 'the unseen token was revoked');
      });
    } finally {
      admin.tokens!.write = write;
    }
  });

  test('operator-token set stores an enabled admin\'s token read from stdin; it refuses an existing item, a user\'s token and anything invalid', async () => {
    const admin = await setup();
    const original = admin.tokens!.value!;
    admin.stdin.push(original);
    const exists = await admin.run(['operator-token', 'set']);
    assert.equal(exists.code, 1);
    assert.match(exists.text, /测试令牌存储里已经有操作令牌，不覆盖/);
    assert.match(exists.text, /operator-token remove --confirm-only-operator-token/);
    assert.deepEqual(admin.stdin, [original], 'no token was read for an item that exists');
    admin.stdin.length = 0;
    const userToken = await userWithToken(admin, '甲');
    // The token file is lost (another machine, a reset data root).
    admin.tokens!.value = null;
    for (const [given, why] of [
      [userToken, /不属于启用中的管理员/],
      ['B'.repeat(43), /令牌无效/],
      ['不是令牌', /令牌无效/],
    ] as const) {
      admin.stdin.push(given);
      const refused = await admin.run(['operator-token', 'set']);
      assert.equal(refused.code, 1, refused.text);
      assert.match(refused.text, why);
      assert.equal(admin.tokens!.value, null, 'nothing was stored');
    }
    admin.stdin.push(`${original}\n`);
    const set = await admin.run(['operator-token', 'set']);
    assert.equal(set.code, 0, set.text);
    assert.equal(admin.tokens!.value, original, 'the admin\'s token is in the item again');
    assert.match(set.text, /已把管理员 根管理员（usr_[0-9a-z]{26}）的操作令牌存进测试令牌存储，没有显示/);
    // The changing commands, built-in and the assembly's, act with it again.
    assert.equal((await admin.run(['pack', 'grant-publish', '根管理员'])).code, 0);
    assert.equal((await admin.run(['user', 'create', '乙'])).code, 0);
    assert.equal((await admin.run(['operator-token', 'show'])).code, 2);
    assert.equal((await admin.run(['operator-token', 'set', 'extra'])).code, 2);
    for (const line of [...exists.out, ...exists.err, ...set.out, ...set.err]) assert.ok(!line.includes(original) && !line.includes(userToken), 'no token printed');
  });

  test('every state-changing command is refused without a token, with a non-admin token and with an invalid one', async () => {
    const admin = await setup();
    const userToken = await userWithToken(admin, '甲');
    const changing: string[][] = [
      ['pack', 'publish', packs.review],
      ['pack', 'grant-publish', '甲'],
      ['pack', 'revoke-publish', '甲'],
      ['pack', 'assign', '甲', REVIEW_PACK],
      ['pack', 'unassign', '甲', REVIEW_PACK],
      ['pack', 'activate', PRODUCT_PACK],
      ['pack', 'deactivate', PRODUCT_PACK],
      ['resource', 'add', AGILE_PACK, '--name', '合成敏捷', '--environment', 'test', '--origin', `agile-oauth=${agile.origin}`, ...syntheticCredentialArgs('username','password')],
      ['resource', 'disable', 'res_00000000000000000000000000'],
      ['resource', 'enable', 'res_00000000000000000000000000'],
      ['resource', 'reset-login', 'res_00000000000000000000000000'],
      ['knowledge', 'sync', '--product', 'DEMO'],
      ['knowledge', 'retract', '--entry', 'a'.repeat(64), '--reason', '合成撤回'],
    ];
    admin.stdin.push('never-read-synthetic-secret');
    for (const argv of changing) {
      const asUser = await admin.run(argv, { [OPERATOR_TOKEN_VARIABLE]: userToken });
      assert.equal(asUser.code, 1, `${argv.join(' ')}: ${asUser.text}`);
      assert.match(asUser.text, /不属于启用中的管理员/, argv.join(' '));
      const invalid = await admin.run(argv, { [OPERATOR_TOKEN_VARIABLE]: 'B'.repeat(43) });
      assert.equal(invalid.code, 1, argv.join(' '));
      assert.match(invalid.text, /令牌无效/);
    }
    const stored = admin.tokens!.value;
    admin.tokens!.value = null;
    for (const argv of changing) {
      const without = await admin.run(argv);
      assert.equal(without.code, 1, argv.join(' '));
      assert.match(without.text, /要管理员令牌，没有找到/);
      // CIRCLE_HUB_TOKEN is offered for this one command only, never as an exported shell variable.
      assert.match(without.text, /CIRCLE_HUB_TOKEN="\$T" circle-hub <命令>/);
      assert.match(without.text, /不要 export CIRCLE_HUB_TOKEN/);
    }
    admin.tokens!.value = stored;
    assert.deepEqual(admin.stdin, ['never-read-synthetic-secret'], 'no secret was read for a refused command');
    await withKit(admin, async (kit) => {
      assert.equal((await kit.store.list({ kind: 'pack_version' })).items.length, 0, 'nothing was published');
      assert.equal(await kit.authorizations.canPublish((await kit.principals.findByName('甲'))!.id), false);
      assert.deepEqual(await kit.vault.list(), [], 'nothing reached the vault');
    });
  });

  test('CIRCLE_HUB_TOKEN acts for the command and is taken out of the environment before the configuration is read', async () => {
    const admin = await setup();
    const token = admin.tokens!.value!;
    admin.tokens!.value = null;
    const env: NodeJS.ProcessEnv = { ...admin.deployment.env, [OPERATOR_TOKEN_VARIABLE]: token };
    const out: string[] = [];
    const { main } = await import('../cli.ts');
    const module: AssemblyModule = { assemble: createAssembly({ requireOsIsolation }), registerCommands: (register) => adminCommands({ tokens: () => admin.tokens!, assembly: { requireOsIsolation } }).forEach(register) };
    const code = await main(['pack', 'grant-publish', '根管理员'], {
      io: { stdout: (line) => out.push(line), stderr: (line) => out.push(line), env, cwd: harness.scratch },
      keyProvider: () => admin.deployment.key,
      assembly: async () => module,
    });
    assert.equal(code, 0, out.join('\n'));
    assert.equal(Object.hasOwn(env, OPERATOR_TOKEN_VARIABLE), false);
    assert.ok(!out.some((line) => line.includes(token)));
  });

  test('read-only commands act as the token\'s account: --as must name that account; without a token --as or the only admin', async () => {
    const admin = await setup();
    const userToken = await userWithToken(admin, '甲');
    const asUser = { [OPERATOR_TOKEN_VARIABLE]: userToken };
    for (const argv of [
      ['resource', 'list', '--as', '根管理员'],
      ['pack', 'list', '--as', '根管理员'],
      ['knowledge', 'roots', 'DEMO', '--as', '根管理员'],
    ]) {
      const result = await admin.run(argv, asUser);
      assert.equal(result.code, 1, `${argv.join(' ')}: ${result.text}`);
      assert.match(result.text, /--as 根管理员 与令牌的账号 甲 不一致：有令牌时只读命令以令牌的账号读取/);
      assert.doesNotMatch(result.text, /还没有资源|密钥库里还没有条目|还没有发布任何内容/, 'nothing of the admin view was printed');
    }
    assert.deepEqual((await expectOk(admin, ['pack', 'list', '--as', '甲'], asUser)).out, ['当前账户没有可用的工作流'], '--as naming the token\'s own account');
    for(const argv of [['secret','list'],['var','list']]){const denied=await admin.run(argv,asUser);assert.equal(denied.code,1);assert.match(denied.text,/管理员/);}
    const invalid = await admin.run(['pack', 'list'], { [OPERATOR_TOKEN_VARIABLE]: 'C'.repeat(43) });
    assert.equal(invalid.code, 1);
    assert.match(invalid.text, /错误：CIRCLE_HUB_TOKEN 的令牌无效（不存在、已撤销，或者账号已停用）/);
    // The token file holds the admin's token: --as must name that admin too.
    assert.equal((await admin.run(['pack', 'list', '--as', '甲'])).code, 1);
    assert.deepEqual((await expectOk(admin, ['pack', 'list', '--as', '根管理员'])).out, ['还没有发布任何内容']);
    // No token at all: --as, or the only enabled admin (reads are not an access boundary).
    admin.tokens!.value = null;
    assert.deepEqual((await expectOk(admin, ['pack', 'list'])).out, ['还没有发布任何内容']);
    const notAdmin = await admin.run(['pack', 'list', '--as', '甲']);
    assert.equal(notAdmin.code, 1);
    assert.match(notAdmin.text, /甲 不是启用中的管理员/);
  });

  test('a token file that cannot be read costs a read-only command a notice, not the listing; a changing command is refused naming the operator token', async () => {
    const services: string[] = [];
    let root = '';
    const admin = await setup({
      store: (config, service) => {
        services.push(service);
        root = config.dataDir;
        return fileOperatorTokens(config.dataDir, service);
      },
    });
    const keys = keyDirectory(root);
    const [file] = await readdir(keys);
    assert.ok(file, 'the token sits in the deployment\'s key directory');
    const where = `私有密钥文件（${keys}，服务 ${DEFAULT_KEY_SERVICE}，账户 operator-token）`;
    secrets.add((await fileOperatorTokens(root, DEFAULT_KEY_SERVICE).read())!);
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    // Wrong permissions: the platform refuses to read the file rather than trust it.
    await chmod(join(keys, file), 0o644);
    for (const argv of [['pack', 'list'], ['resource', 'list']]) {
      const result = await expectOk(admin, argv);
      assert.ok(
        result.err.some((line) => line === `注意：读不出${where}里的操作令牌（${OPERATOR_TOKEN_ITEM.label}文件的属主或权限不对）；这个只读命令按唯一启用的管理员读取`),
        result.text,
      );
      assert.ok(!result.text.includes(VAULT_KEY_ITEM.label), 'the file is the operator token, not the vault master key');
    }
    const secretListing=await admin.run(['secret','list']);assert.equal(secretListing.code,1);assert.match(secretListing.text,/操作令牌/);
    const refused = await admin.run(['pack', 'revoke-publish', '根管理员']);
    assert.equal(refused.code, 1);
    assert.ok(refused.text.includes(`错误：读不出${where}里的操作令牌：${OPERATOR_TOKEN_ITEM.label}文件的属主或权限不对`), refused.text);
    assert.match(refused.text, /处理：检查数据根的 keys 目录（当前服务账户拥有，权限 0700，文件 0600）后重试；或者只给这一条命令一个令牌/);
    assert.ok(!refused.text.includes(VAULT_KEY_ITEM.label), 'the platform\'s vault key wording, whatever it is, never names this file');
    await withKit(admin, async (kit) => assert.equal(await kit.authorizations.canPublish((await kit.principals.findByName('根管理员'))!.id), true, 'nothing changed'));
    assert.ok(services.length > 0 && services.every((service) => service === DEFAULT_KEY_SERVICE), services.join(' '));
    await chmod(join(keys, file), 0o600);
  });
});

describe('source', () => {
  test('the source review commands are gone (decision 161): the command is unknown', async () => {
    const admin = await setup();
    for (const argv of [['source', 'held'], ['source', 'accept', 'a'.repeat(64)]]) assert.equal((await admin.run(argv)).code, 2, argv.join(' '));
  });
});

describe('lease', () => {
  const holder = { user: 'usr_0123456789abcdefghjkmnpqrs', run: 'run_0123456789abcdefghjkmnpqrs' };

  /** A pool on the deployment's database as the runtime role. */
  const databaseOf = (admin: Admin, max: number): Database =>
    new Database(
      createPool(
        {
          host: admin.deployment.env.CIRCLE_HUB_DATABASE_SOCKET_DIR as string,
          port: Number(admin.deployment.env.CIRCLE_HUB_DATABASE_PORT),
          database: admin.deployment.env.CIRCLE_HUB_DATABASE_NAME as string,
          user: admin.deployment.env.CIRCLE_HUB_DATABASE_USER as string,
        },
        max,
      ),
    );
  /** A lease service over the deployment's database (the runtime role may lease). */
  const leaseServiceOf = (admin: Admin): LeaseService => new LeaseService(databaseOf(admin, 2));

  test('a lease command ends the pools it opened, so the process exits once it has printed', async () => {
    const admin = await setup();
    const probe = databaseOf(admin, 1);
    try {
      const others = async (): Promise<number> => Number((await probe.query<{ n: string }>(
        'SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()')).rows[0].n);
      const before = await others();
      await expectOk(admin, ['lease', 'list']);
      // A closed connection leaves pg_stat_activity within moments; a pool left open keeps it for its 30-second idle timeout.
      let after = await others();
      for (let waited = 0; after > before && waited < 3000; waited += 100) { await new Promise((done) => setTimeout(done, 100)); after = await others(); }
      assert.equal(after, before, 'no connection of the command is left idle after it returns');
    } finally {
      await probe.end();
    }
  });

  test('list shows the unexpired rows of a prefix with their holders and ends, and nothing without one', async () => {
    const admin = await setup();
    const leases = leaseServiceOf(admin);
    await leases.acquire({ keys: ['meadow/zone-1/target-a', 'meadow/zone-1/target-b'], ttlSeconds: 600, holder, prefix: 'meadow/', maxTtlSeconds: 1200 });
    const all = await expectOk(admin, ['lease', 'list']);
    assert.ok(all.out.some((line) => line.startsWith(`meadow/zone-1/target-a\t`)), all.text);
    assert.ok(all.out.some((line) => line.startsWith(`meadow/zone-1/target-b\t`)), all.text);
    const filtered = await expectOk(admin, ['lease', 'list', '--prefix', 'meadow/zone-2/']);
    assert.ok(filtered.out.every((line: string) => !line.startsWith('meadow/')), 'no row of another prefix');
    for (const line of all.out) assert.ok(!line.includes('lse_'), 'the lease id is internal; the line names key, holder, until');
    assert.ok(all.out.every((line) => line.split('\t').length >= 3), 'key, run, until on every line');
  });

  test('release frees the key with a reason; the reason lands in the action record; --reason is required', async () => {
    const admin = await setup();
    const leases = leaseServiceOf(admin);
    await leases.acquire({ keys: ['meadow/zone-9/target-x'], ttlSeconds: 600, holder, prefix: 'meadow/', maxTtlSeconds: 1200 });
    const missing = await admin.run(['lease', 'release', 'meadow/zone-9/target-x']);
    assert.equal(missing.code, 2, '--reason is required');
    const done = await expectOk(admin, ['lease', 'release', 'meadow/zone-9/target-x', '--reason', '维护窗口']);
    assert.ok(done.out.some((line) => /已释放/.test(line) && /meadow\/zone-9\/target-x/.test(line)), JSON.stringify(done.out));
    const view = await leases.view('meadow/');
    assert.ok(!view.entries.some((e: { key: string }) => e.key === 'meadow/zone-9/target-x'), 'the row is free');
    const log = await leases.actionLog('meadow/zone-9/');
    const forced = log.find((entry: Record<string, unknown>) => entry.op === 'force_release');
    assert.ok(forced, 'a force_release action was written');
    assert.match(JSON.stringify(forced), /维护窗口/, 'the reason is in the action record');
    const again = await admin.run(['lease', 'release', 'meadow/zone-9/target-x', '--reason', '再来一次']);
    assert.equal(again.code, 1);
    assert.match(again.text, /没有租约行/);
  });

  test('a user who is not an administrator gets the same answer as for a row that does not exist', async () => {
    const admin = await setup();
    const leases = leaseServiceOf(admin);
    await leases.acquire({ keys: ['meadow/zone-4/target-y'], ttlSeconds: 600, holder, prefix: 'meadow/', maxTtlSeconds: 1200 });
    const userToken = await userWithToken(admin, '丙');
    const listed = await admin.run(['lease', 'list'], { [OPERATOR_TOKEN_VARIABLE]: userToken });
    assert.equal(listed.code, 1);
    assert.match(listed.text, /只有管理员/);
    const released = await admin.run(['lease', 'release', 'meadow/zone-4/target-y', '--reason', 'r'], { [OPERATOR_TOKEN_VARIABLE]: userToken });
    assert.equal(released.code, 1);
    assert.ok(!released.text.includes('meadow/zone-4/target-y'), released.text);
    assert.match(released.text, /只有管理员|没有租约行/, 'the refusal does not reveal that the row exists');
    const view = await leases.view('meadow/');
    assert.ok(view.entries.some((e: { key: string }) => e.key === 'meadow/zone-4/target-y'), 'nothing was released');
  });
});

describe('original', () => {
  const one = Buffer.from('# 发布说明（合成）\n\n修复了 ALM-1。\n', 'utf8');
  const two = Buffer.from('<cli><tree/></cli>\n', 'utf8');
  const shaOne = createHash('sha256').update(one).digest('hex');
  const shaTwo = createHash('sha256').update(two).digest('hex');
  const readOrigin = (object: string) => ({ read: { object, resource: 'agile', action: null } });

  async function withOriginals(fn: (admin: Admin) => Promise<void>): Promise<void> {
    const admin = await setup();
    await withKit(admin, async (kit) => {
      await kit.artifacts.ingest({ bytes: one, mediaType: 'text/markdown', origin: readOrigin('agile:page:release-100@1'), author: { user: null }, provenanceType: 'observed', visibility: { readers: [], admins: true, packs: [], shareable: false }, name: 'release-100.md' });
      await kit.artifacts.ingest({ bytes: two, mediaType: 'text/xml', origin: readOrigin('build:file:tree-100.xml@1'), author: { user: null }, provenanceType: 'observed', visibility: { readers: [], admins: true, packs: [], shareable: false }, name: 'tree-100.xml' });
    });
    await fn(admin);
  }

  test('lists read originals with external id, digest, size and read time, filtered by prefix, without content', async () => {
    await withOriginals(async (admin) => {
      const all = await expectOk(admin, ['original', 'list']);
      assert.ok(all.out.some((line) => line.startsWith(`agile:page:release-100@1\t${shaOne}\t`) && line.includes(`${one.length} 字节`)), all.text);
      assert.ok(all.out.some((line) => line.startsWith(`build:file:tree-100.xml@1\t${shaTwo}\t`) && line.includes(`${two.length} 字节`)), all.text);
      const filtered = await expectOk(admin, ['original', 'list', '--external', 'agile:']);
      assert.equal(filtered.out.length, 1);
      assert.ok(filtered.out[0].startsWith(`agile:page:release-100@1\t${shaOne}`), filtered.text);
      const suffix = await expectOk(admin, ['original', 'list', '--suffix', '.xml@1', '--limit', '1']);
      assert.equal(suffix.out.length, 1);
      assert.ok(suffix.out[0].startsWith(`build:file:tree-100.xml@1\t${shaTwo}`), suffix.text);
      const limited = await expectOk(admin, ['original', 'list', '--limit', '1']);
      assert.equal(limited.out.length, 1);
      for (const line of [...all.out, ...filtered.out]) {
        assert.ok(!line.includes('修复了'), 'the content never reaches the screen');
        assert.ok(!line.includes('<tree'), 'the content never reaches the screen');
      }
    });
  });

  test('an unmatched suffix names the suffix filter with or without a prefix', async () => {
    await withOriginals(async admin => {
      for (const prefix of [[], ['--external', 'agile:']]) {
        const empty = await expectOk(admin, ['original', 'list', ...prefix, '--suffix', '.synthetic-missing']);
        assert.match(empty.text, /后缀/);
        assert.ok(!empty.text.includes('以这个前缀开头'));
      }
    });
  });

  test('exports a stored original to a new file with mode 0600, printing only size and digest', async () => {
    await withOriginals(async (admin) => {
      const dir = await mkdtemp(join(tmpdir(), 'circle-hub-original-'));
      try {
        const target = join(dir, 'release-100.md');
        const exported = await expectOk(admin, ['original', 'export', shaOne, '--out', target]);
        assert.ok(exported.out.some((line) => line.includes(`${one.length} 字节`) && line.includes(shaOne)), exported.text);
        const written = await readFile(target);
        assert.deepEqual(written, one, 'the file holds the exact bytes');
        const mode = (await stat(target)).mode & 0o777;
        assert.equal(mode, 0o600, 'the file is private to its owner');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  test('refuses an unknown digest, an existing file, a path that cannot be written and a bad digest shape', async () => {
    await withOriginals(async (admin) => {
      const dir = await mkdtemp(join(tmpdir(), 'circle-hub-original-'));
      try {
        const absent = await admin.run(['original', 'export', 'a'.repeat(64), '--out', join(dir, 'a')]);
        assert.equal(absent.code, 1);
        assert.match(absent.text, /Hub 没有保存这份原件/);
        assert.ok(!absent.text.includes('发布说明'), absent.text);
        const exists = join(dir, 'release-100.md');
        await writeFile(exists, '旧内容', { mode: 0o600 });
        const refused = await admin.run(['original', 'export', shaOne, '--out', exists]);
        assert.equal(refused.code, 1);
        assert.match(refused.text, /已存在/);
        assert.equal(await readFile(exists, 'utf8'), '旧内容', 'an existing file is never overwritten');
        const unwritable = await admin.run(['original', 'export', shaOne, '--out', join(dir, 'no-such-dir', 'x')]);
        assert.equal(unwritable.code, 1);
        assert.match(unwritable.text, /写不了|无法写|不能写/);
        assert.equal((await admin.run(['original', 'export', 'xyz', '--out', join(dir, 'b')])).code, 2);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  test('a user who is not an administrator gets the same answer as for a nonexistent original', async () => {
    await withOriginals(async (admin) => {
      const userToken = await userWithToken(admin, '乙');
      const listed = await admin.run(['original', 'list'], { [OPERATOR_TOKEN_VARIABLE]: userToken });
      assert.equal(listed.code, 1);
      assert.match(listed.text, /只有管理员/);
      const dir = await mkdtemp(join(tmpdir(), 'circle-hub-original-'));
      try {
        const exported = await admin.run(['original', 'export', shaOne, '--out', join(dir, 'x')], { [OPERATOR_TOKEN_VARIABLE]: userToken });
        assert.equal(exported.code, 1);
        assert.ok(!exported.text.includes(shaOne), exported.text);
        assert.ok(!exported.text.includes('agile:page:release-100'), exported.text);
        assert.match(exported.text, /Hub 没有保存这份原件|只有管理员/, 'the refusal does not reveal that the original exists');
        assert.equal(await countFiles(dir), 0, 'nothing is written');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
});

describe('pack publish --stage', () => {
  test('publishes a copy of exactly the files pack.json lists, so a source directory may hold tests and a README', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const dir = (await writePack(join(packRoot, 'with-extras'), reviewPack('2.0.0'))).dir;
    await writeFile(join(dir, 'README.md'), '# notes\n');
    await writeFile(join(dir, 'functions-extra.test.ts'), 'export {};\n');
    const plain = await admin.run(['pack', 'publish', dir]);
    assert.equal(plain.code, 1, 'without --stage the extra files are a publish problem');
    assert.match(plain.text, /manifest\.unlisted_file|illegal_path/);
    const staged = await expectOk(admin, ['pack', 'publish', dir, '--stage']);
    assert.match(staged.text, /已发布 demo-check@2\.0\.0/);
    // A path that leaves the directory is refused before any copy; a listed file that is missing is reported by name.
    const original = await readFile(join(dir, 'pack.json'), 'utf8');
    const manifest = JSON.parse(original);
    await writeFile(join(dir, 'pack.json'), JSON.stringify({ ...manifest, files: manifest.files.map((f: { path: string }, k: number) => (k === 1 ? { ...f, path: '../escape.json' } : f)) }));
    const escaped = await admin.run(['pack', 'publish', dir, '--stage']);
    assert.equal(escaped.code, 1);
    assert.match(escaped.text, /不合法的文件路径/);
    await writeFile(join(dir, 'pack.json'), original);
    await rm(join(dir, manifest.files[0].path));
    const missing = await admin.run(['pack', 'publish', dir, '--stage']);
    assert.equal(missing.code, 1);
    assert.ok(missing.text.includes(`${manifest.files[0].path} 不是目录里的普通文件`), missing.text);
  });
});

describe('pack publish --dry-run', () => {
  test('runs every check of publish and writes nothing: exit 0 when publish would succeed, 1 when it would refuse', async () => {
    const admin = await setup();
    const unpublished = async (): Promise<void> => withKit(admin, async (kit) => {
      assert.equal((await kit.store.list({ kind: 'pack_version' })).items.length, 0, 'a check publishes nothing');
      assert.equal(await kit.authorizations.ownerOf(REVIEW_PACK), null, 'a check makes nobody the owner');
    });
    const refused = await admin.run(['pack', 'publish', packs.review, '--dry-run']);
    assert.equal(refused.code, 1, refused.text);
    assert.match(refused.text, /\[publish\.no_right\]/);
    assert.match(refused.text, /发布内容未通过发布校验：1 个问题/);
    assert.match(refused.text, /pack grant-publish 根管理员/);
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const checked = await expectOk(admin, ['pack', 'publish', packs.review, '--dry-run']);
    assert.match(checked.text, /发布校验通过：demo-check@1\.0\.0（工作流，摘要 [0-9a-f]{64}）：样例 4\/4 通过/);
    assert.match(checked.text, /包 demo-check 还没有已发布的版本，没有可比较的当前版本/);
    assert.match(checked.text, /试运行：没有发布，也没有写入任何内容/);
    await unpublished();
    const broken = (await writePack(join(packRoot, 'dry-run-broken'), withFiles(reviewPack('1.0.0'), { 'samples/negative/codes-bad.json': null }))).dir;
    const failing = await admin.run(['pack', 'publish', broken, '--dry-run']);
    assert.equal(failing.code, 1, 'a check that publish would refuse exits 1');
    assert.match(failing.text, /\[publish\.unsampled\]/);
    await unpublished();

    const published = await expectOk(admin, ['pack', 'publish', packs.review]);
    assert.match(published.text, /已发布 demo-check@1\.0\.0/, 'the check before it did not take the version');
    const again = await expectOk(admin, ['pack', 'publish', packs.review, '--dry-run']);
    assert.match(again.text, /demo-check@1\.0\.0 已经以同样的内容发布过/);
    assert.match(again.text, /与当前版本 demo-check@1\.0\.0 内容相同/);
    // A new version is compared with the version in use, file by file; the staged copy is checked like --stage publishes.
    const next = (await writePack(join(packRoot, 'dry-run-next'), withFiles(reviewPack('1.1.0'), { 'SKILL.md': '# 合成用例检查\n\n改过的说明。\n' }))).dir;
    await writeFile(join(next, 'README.md'), '# notes\n');
    const compared = await expectOk(admin, ['pack', 'publish', next, '--stage', '--dry-run']);
    assert.match(compared.text, /发布校验通过：demo-check@1\.1\.0/);
    assert.match(compared.text, /当前版本 demo-check@1\.0\.0，本次 demo-check@1\.1\.0：新增 0 个文件，修改 1 个，删除 0 个/);
    assert.ok(compared.out.includes('  修改 SKILL.md'), compared.text);
    await withKit(admin, async (kit) => assert.equal((await kit.store.list({ kind: 'pack_version' })).items.length, 1, 'still only the version published above'));
    const reused = await admin.run(['pack', 'publish', (await writePack(join(packRoot, 'dry-run-reused'), { ...reviewPack('1.0.0'), title: '改过的标题' })).dir, '--dry-run']);
    assert.equal(reused.code, 1);
    assert.match(reused.text, /\[publish\.version_reused\]/);
  });
});

describe('pack', () => {
  test('an executor registration is read out and repaired without its definition file, against the workflow versions the Hub has published: show, then warrant and documents (open item of 2026-11-30)', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    // A workflow that declares two input slots as documents of the executor.
    const documentSlot = (slot: string) => ({ slot, role: 'expected', description: `合成文档 ${slot}`, accepts: ['doc:doc'], required: false, many: false, executor_document: true });
    const withDocumentSlots = (version: string) => {
      const pack = reviewPack(version);
      const workflow = pack.files['workflow.json'] as { inputs: unknown[] };
      return withFiles(pack, { 'workflow.json': { ...workflow, inputs: [...workflow.inputs, documentSlot('rules'), documentSlot('profile')] } });
    };
    await expectOk(admin, ['pack', 'publish', (await writePack(join(packRoot, 'documents-1'), withDocumentSlots('1.0.0'))).dir]);
    const base = executorDefinition('http://127.0.0.1:9/mcp');
    const id = await withKit(admin, async (kit) => (await new ExecutorRegistry(kit).add((await kit.principals.findByName('根管理员'))!, { ...base, credential: '${secret:DEMO_EXECUTOR_KEY}', proof: { ...base.proof, package: 'demo-check', warrant_id: 'demo-check.titles@1.0.0' } })).id);
    const stored = () => withKit(admin, async (kit) => (await new ExecutorRegistry(kit).readSource(id))!.source as unknown as Record<string, unknown>);
    const first = await stored();
    // The definition is read out as it is stored; the credential is the name of a secret.
    const shown = await expectOk(admin, ['executor', 'show', id, '--json']);
    assert.deepEqual(JSON.parse(shown.out.join('\n')), first);
    assert.equal((JSON.parse(shown.out.join('\n')) as { credential: string }).credential, '${secret:DEMO_EXECUTOR_KEY}');
    const summary = await expectOk(admin, ['executor', 'show', id]);
    assert.ok(summary.out.includes('指定的核验函数 demo-check.titles@1.0.0') && summary.out.includes('输入槽文档 没有登记'), summary.text);
    // A slot the workflow does not declare as a document of the executor is refused, as executor update refuses it.
    const refused = await admin.run(['executor', 'documents', id, 'map=some-document']);
    assert.equal(refused.code, 1, refused.text);
    assert.match(refused.text, /参数无效：input_documents 中的 map 未被工作流 demo-check@1\.0\.0 声明为执行器文档槽。可声明的槽位：rules、profile/);
    assert.deepEqual(await stored(), first, 'a refused change writes nothing');
    // The version of the workflow in use moves on: the executor, which has no documents, stays behind and the publication says what to run.
    const published = await expectOk(admin, ['pack', 'publish', (await writePack(join(packRoot, 'documents-2'), withDocumentSlots('1.1.0'))).dir]);
    const line = published.out.find((text) => text.includes(`执行器 ${id}：`));
    assert.equal(line, `测试环境 synthetic-bed 的执行器 ${id}：指定的核验函数是 demo-check.titles@1.0.0，demo-check 1.1.0 要求执行器登记输入槽 rules、profile 用的命名文档，这台执行器的登记里没有，登记没有改；1.1.0 核验的结果在这个执行器上不放行上机验证。更新：先执行 circle-hub executor warrant ${id} demo-check.titles@1.1.0，再执行 circle-hub executor documents ${id} rules=<文档名> profile=<文档名>。先改核验函数：它现在指着被换掉的版本，输入槽没法按那个版本核对`, published.text);
    assert.deepEqual(await stored(), first, 'the publication did not touch it');
    // The version it names is replaced now: slots are checked against a version the Hub still has, so the function comes first.
    const stale = await admin.run(['executor', 'documents', id, 'rules=rules-a', 'profile=profile-a']);
    assert.equal(stale.code, 1, stale.text);
    assert.match(stale.text, /未找到：没有已发布的工作流 demo-check@1\.0\.0/);
    assert.match(stale.text, new RegExp(`处理：这台执行器指定的核验函数是 demo-check\\.titles@1\\.0\\.0。它指着的版本已被新版本换掉的话，先执行 circle-hub executor warrant ${id} <现行版本的核验函数>，再执行这条命令。`));
    assert.deepEqual(await stored(), first);
    const moved = await expectOk(admin, ['executor', 'warrant', id, 'demo-check.titles@1.1.0']);
    assert.ok(moved.out.includes('指定的核验函数由 demo-check.titles@1.0.0 改为 demo-check.titles@1.1.0'), moved.text);
    const done = await expectOk(admin, ['executor', 'documents', id, 'rules=rules-a', 'profile=profile-a']);
    assert.ok(done.out.includes('输入槽文档 profile=profile-a、rules=rules-a'), done.text);
    // Nothing else in the definition changed in the two commands, and nothing printed holds the secret's name's value.
    const repaired = await stored();
    assert.deepEqual(repaired, { ...first, input_documents: { rules: 'rules-a', profile: 'profile-a' }, proof: { ...(first.proof as object), warrant_id: 'demo-check.titles@1.1.0' } });
    // A slot is dropped by its name, and a name the workflow no longer declares as a document is refused.
    assert.equal((await expectOk(admin, ['executor', 'documents', id, '--remove=profile'])).code, 0);
    assert.deepEqual((await stored()).input_documents, { rules: 'rules-a' });
    const gone = await admin.run(['executor', 'documents', id, 'unknown_slot=some-document']);
    assert.equal(gone.code, 1);
    assert.match(gone.text, /input_documents 中的 unknown_slot 未被工作流 demo-check@1\.1\.0 声明为执行器文档槽/);
    // A change by someone who is no administrator is refused, and the definition is unread by him.
    const userToken = await userWithToken(admin, '丙');
    for (const argv of [['executor', 'show', id], ['executor', 'documents', id, 'rules=rules-b'], ['executor', 'warrant', id, 'demo-check.titles@1.1.0']]) {
      const denied = await admin.run(argv, { [OPERATOR_TOKEN_VARIABLE]: userToken });
      assert.equal(denied.code, 1, argv.join(' '));
      assert.match(denied.text, /只有管理员能执行/);
    }
    assert.deepEqual((await stored()).input_documents, { rules: 'rules-a' });
  });

  test('publishing a workflow version takes its enabled executors along: one that names an older version of a check the version still has follows it, one that cannot is told why (decision 204)', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const base = executorDefinition('http://127.0.0.1:9/mcp');
    const ids = await withKit(admin, async (kit) => {
      const by = (await kit.principals.findByName('根管理员'))!;
      const registry = new ExecutorRegistry(kit);
      const add = async (warrant: string, enabled = true) => (await registry.add(by, { ...base, enabled, credential: '${secret:DEMO_EXECUTOR_KEY}', proof: { ...base.proof, package: 'demo-check', warrant_id: warrant } })).id;
      return { behind: await add('demo-check.titles@0.9.0'), current: await add('demo-check.titles@1.0.0'), off: await add('demo-check.titles@0.9.0', false), gone: await add('demo-check.no_such_check@0.9.0') };
    });
    const sources = () => withKit(admin, async (kit) => new Map((await new ExecutorRegistry(kit).sources((await kit.principals.findByName('根管理员'))!)).map((entry) => [entry.id, entry.source as unknown as Record<string, any>])));
    const before = await sources();
    const published = await expectOk(admin, ['pack', 'publish', packs.review]);
    assert.match(published.text, /已发布 demo-check@1\.0\.0/);
    assert.ok(published.out.includes(`测试环境 synthetic-bed 的执行器 ${ids.behind}：指定的核验函数由 demo-check.titles@0.9.0 改为 demo-check.titles@1.0.0`), published.text);
    assert.ok(published.out.includes(`测试环境 synthetic-bed 的执行器 ${ids.gone}：指定的核验函数是 demo-check.no_such_check@0.9.0，demo-check 1.0.0 里没有检查 no_such_check，登记没有改；1.0.0 核验的结果在这个执行器上不放行上机验证。更新：按 1.0.0 的检查名执行 circle-hub executor warrant ${ids.gone} demo-check.<检查名>@1.0.0`), published.text);
    assert.ok(!published.text.includes(ids.current) && !published.text.includes(ids.off), 'an executor that names this version, and a disabled one, are not mentioned');
    // The definition that followed differs in the one field; the others are what they were.
    const after = await sources();
    assert.deepEqual(after.get(ids.behind), { ...before.get(ids.behind), proof: { ...before.get(ids.behind)!.proof, warrant_id: 'demo-check.titles@1.0.0' } });
    for (const id of [ids.current, ids.off, ids.gone]) assert.deepEqual(after.get(id), before.get(id), id);
    // The same publication again has nothing left to take along and still says which executor stays behind; another workflow's publication says nothing of them.
    const again = await expectOk(admin, ['pack', 'publish', packs.review]);
    assert.ok(!again.text.includes(ids.behind) && again.text.includes(ids.gone), again.text);
    assert.ok(!(await expectOk(admin, ['pack', 'publish', packs.agile])).text.includes('指定的核验函数'));
  });

  test('publishing a new version of an installed generic skill moves the installation to it; a skill nobody installed is only pointed out (decision 204)', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const version = await repositorySkillVersion('xml-format'), [major, minor, patch] = version.split('.').map(Number), next = `${major}.${minor}.${patch! + 1}`;
    const first = await expectOk(admin, ['pack', 'publish', packs.xml]);
    assert.ok(first.out.some((line) => line.startsWith('通用技能 xml-format 没有安装：') && line.endsWith(`circle-hub pack install xml-format@${version}`)), first.text);
    await expectOk(admin, ['pack', 'install', `xml-format@${version}`]);
    // The next version: the same files under a higher version number.
    const bumped = join(packRoot, 'xml-format-next');
    await cp(packs.xml, bumped, { recursive: true });
    await writeFile(join(bumped, 'pack.json'), JSON.stringify({ ...JSON.parse(await readFile(join(bumped, 'pack.json'), 'utf8')), version: next }, null, 2) + '\n');
    const installedDigest = () => withKit(admin, async (kit) => (await kit.authorizations.latest('assign', '*', 'xml-format'))?.body.bound ?? null);
    const old = await installedDigest();
    const second = await expectOk(admin, ['pack', 'publish', bumped]);
    assert.match(second.text, new RegExp(`已发布 xml-format@${next.replaceAll('.', '\\.')}`));
    assert.ok(second.out.includes(`通用技能 xml-format 已安装的版本由 ${version} 换成 ${next}`), second.text);
    const now = await installedDigest();
    assert.ok(now !== null && now !== old, 'the installation is bound to the new version');
    assert.match(second.text, new RegExp(`摘要 ${now}`));
    // Published again, the version is already the installed one: nothing is said and nothing is written.
    const third = await expectOk(admin, ['pack', 'publish', bumped]);
    assert.ok(!third.text.includes('已安装'), third.text);
    assert.equal(await installedDigest(), now);
  });

  test('publishing a workflow installs the generic skills it depends on that were published and never installed (decision 204)', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const version = await repositorySkillVersion('xml-format');
    await expectOk(admin, ['pack', 'publish', packs.xml]);
    const installedDigest = () => withKit(admin, async (kit) => { const row = await kit.authorizations.latest('assign', '*', 'xml-format'); return row === null || row.body.revoked ? null : row.body.bound ?? null; });
    assert.equal(await installedDigest(), null, 'published only');
    const flow = (await writePack(join(packRoot, 'depends-on-xml'), { ...reviewPack('3.0.0'), dependencies: [{ pack: 'xml-format' }] })).dir;
    const published = await expectOk(admin, ['pack', 'publish', flow]);
    assert.match(published.text, /已发布 demo-check@3\.0\.0/);
    assert.ok(published.out.includes(`demo-check 3.0.0 依赖的通用技能 xml-format 没有安装，已安装 xml-format@${version}`), published.text);
    assert.notEqual(await installedDigest(), null);
    // Published again there is nothing left to install, and nothing is said about it.
    assert.ok(!(await expectOk(admin, ['pack', 'publish', flow])).text.includes('依赖的通用技能'));
  });

  test('publishing a new version of a system pack moves the resources made from the old one to it, so reads through them go on without another command; a workflow, a skill and the same version again touch none (decision 204)', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    await addImportResource(admin);
    const next = (await writePack(join(packRoot, 'agile-next'), await agilePack('1.1.0'))).dir;
    const logins = agile.logins;
    // No other kind of pack has resources: its publication says nothing of them and sends nothing to the business system.
    for (const other of [packs.review, packs.xml]) assert.doesNotMatch((await expectOk(admin, ['pack', 'publish', other])).text, /^资源 .*业务系统接入/m, other);
    assert.equal(agile.logins, logins);
    const published = await expectOk(admin, ['pack', 'publish', next]);
    assert.match(published.text, /已发布 demo-agile@1\.1\.0/);
    assert.ok(published.out.includes('资源 合成导入（环境 测试）：业务系统接入由 demo-agile@1.0.0 换成 demo-agile@1.1.0（换之前做了连接验证：登录 1 次）'), published.text);
    assert.equal(agile.logins, logins + 1, 'the connection check logged in once, as resource update does, and nothing repeated it');
    const listed = (await expectOk(admin, ['resource', 'list'])).out[0].split('\t');
    assert.deepEqual(listed.slice(0, 4), ['合成导入', 'demo-agile@1.1.0', '测试', '启用']);
    // Without any further command a read through the resource works on the new version.
    await withKit(admin, async (kit) => {
      const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, resourceCacheMs: 0, log: (line) => admin.deployment.printed.push(line) });
      const by = (await kit.principals.findByName('根管理员'))!;
      const read = await hub.external.read(`agile:mindmap:${DOCUMENT}`, { principal: { id: by.id, name: by.name, role: by.role }, purpose: '测试' });
      assert.equal(read.ok, true, read.ok ? '' : read.reason);
    });
    const afterRead = agile.logins;
    const again = await expectOk(admin, ['pack', 'publish', next]);
    assert.match(again.text, /demo-agile@1\.1\.0 已经以同样的内容发布过/);
    assert.doesNotMatch(again.text, /^资源 .*业务系统接入/m, 'the resource already names the version: nothing is said');
    assert.equal(agile.logins, afterRead, 'and nothing is sent');
  });

  test('a resource the publication cannot move stays on its version: one login that is not repeated, the reason, that reads fail until it is moved, and the command that works once the cause is corrected; a disabled resource is named (decision 204)', async () => {
    const rotated = 'Rotated#Pass77';
    secrets.add(rotated);
    secrets.add(passwordDigest(rotated));
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    const id = await addImportResource(admin, 'test', '合成甲');
    const idle = await addImportResource(admin, 'shared', '合成乙');
    await expectOk(admin, ['resource', 'disable', idle]);
    const next = (await writePack(join(packRoot, 'agile-next-left'), await agilePack('1.1.0'))).dir;
    try {
      // The business system no longer accepts the stored password.
      agile.setPassword(rotated);
      const logins = agile.logins;
      const published = await admin.run(['pack', 'publish', next]);
      assert.equal(published.code, 1, `an enabled resource is left on a version that no longer works: the exit code says so. ${published.text}`);
      assert.match(published.text, /已发布 demo-agile@1\.1\.0/, 'the publication stands');
      assert.deepEqual(published.err.filter((line) => line.startsWith('注意：发布已完成')), ['注意：发布已完成，但有 1 个启用的资源没有换成新版本，经它们的读取在换成以前都会失败。按上面每个资源写的命令处理']);
      const command = "circle-hub resource update '合成甲' --system-pack demo-agile@1.1.0";
      assert.ok(published.out.includes(`资源 合成甲（环境 测试）：业务系统接入仍是 demo-agile@1.0.0，没有换成 demo-agile@1.1.0：连接失败：登录失败（信封码 1005）（处理：请核对用户名、密码与登录地址（可用公用或个人账号）；同一组失败凭据不会自动重试）；系统包 demo-agile@1.0.0 不可用（未发布、已撤回或已退役），在换成 demo-agile@1.1.0 以前，经这个资源的读取都会失败。改正后执行 ${command}`), published.text);
      assert.ok(published.out.includes("资源 合成乙（环境 共享）已停用：业务系统接入仍是 demo-agile@1.0.0，没有换成 demo-agile@1.1.0；停用的资源不随发布换。系统包 demo-agile@1.0.0 不可用（未发布、已撤回或已退役），所以它现在启用不了。要继续用它：先执行 circle-hub resource update '合成乙' --system-pack demo-agile@1.1.0，它换了版本仍是停用的；再执行 circle-hub resource enable '合成乙' 启用"), published.text);
      assert.equal(agile.logins, logins + 1, 'one login for the one enabled resource, none for the disabled one, and no second try of the failed one');
      // What the line says is what the administrator sees: the resource is on the replaced version, and the disabled one cannot be enabled.
      const stays = (await expectOk(admin, ['resource', 'list'])).out.find((line) => line.startsWith('合成甲\t'))!;
      assert.ok(stays.startsWith('合成甲\tdemo-agile@1.0.0\t测试\t启用\t'), stays);
      assert.ok(stays.endsWith('登录状态读不出：系统包 demo-agile@1.0.0 不可用（未发布、已撤回或已退役）'), stays);
      const enable = await admin.run(['resource', 'enable', idle]);
      assert.equal(enable.code, 1);
      assert.ok(enable.text.includes(`系统包 demo-agile@1.0.0 不可用（未发布、已撤回或已退役）。先执行 circle-hub resource update ${idle} --system-pack demo-agile，它换了版本仍是停用的；再启用`), enable.text);
      // The command of the line does not send the failed login again; with a corrected password it moves the resource.
      const argv = ['resource', 'update', '合成甲', '--system-pack', 'demo-agile@1.1.0'];
      const refused = await admin.run(argv);
      assert.equal(refused.code, 1, refused.text);
      assert.match(refused.text, /同样的凭据此前登录失败，未再次发送；更正凭据后再试/);
      assert.equal(agile.logins, logins + 1, 'the same failed values are not sent again, by the publication or by its command');
      admin.stdin.push(rotated);
      await expectOk(admin, await setArgs(admin, id, 'password'));
      const done = await expectOk(admin, argv);
      assert.match(done.text, /已更新资源 合成甲（业务系统接入 demo-agile@1\.1\.0，环境 测试）/);
      assert.equal(agile.logins, logins + 2, 'the corrected values were sent once');
      await withKit(admin, async (kit) => {
        const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, resourceCacheMs: 0, log: (line) => admin.deployment.printed.push(line) });
        const by = (await kit.principals.findByName('根管理员'))!;
        const read = await hub.external.read(`agile:mindmap:${DOCUMENT}`, { principal: { id: by.id, name: by.name, role: by.role }, purpose: '测试' });
        assert.equal(read.ok, true, read.ok ? '' : read.reason);
      });
    } finally {
      agile.setPassword(PASSWORD);
    }
  });

  test('a disabled resource that names a replaced version is updated, with the one login of the connection check, and stays disabled; then it is enabled and read through; the publication that names it is not an error', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    const id = await addImportResource(admin, 'shared', '合成乙');
    await expectOk(admin, ['resource', 'disable', id]);
    const next = (await writePack(join(packRoot, 'agile-next-disabled'), await agilePack('1.1.0'))).dir;
    const logins = agile.logins;
    // Nothing reads through a disabled resource: the publication names it, sends nothing and exits 0.
    const published = await expectOk(admin, ['pack', 'publish', next]);
    assert.ok(published.out.includes("资源 合成乙（环境 共享）已停用：业务系统接入仍是 demo-agile@1.0.0，没有换成 demo-agile@1.1.0；停用的资源不随发布换。系统包 demo-agile@1.0.0 不可用（未发布、已撤回或已退役），所以它现在启用不了。要继续用它：先执行 circle-hub resource update '合成乙' --system-pack demo-agile@1.1.0，它换了版本仍是停用的；再执行 circle-hub resource enable '合成乙' 启用"), published.text);
    assert.doesNotMatch(published.err.join('\n'), /注意：发布已完成/);
    assert.equal(agile.logins, logins);
    // It cannot be enabled as it is; the refusal says what to run.
    const refused = await admin.run(['resource', 'enable', id]);
    assert.equal(refused.code, 1);
    assert.ok(refused.text.includes(`先执行 circle-hub resource update ${id} --system-pack demo-agile，它换了版本仍是停用的；再启用`), refused.text);
    // The update works on it, makes the connection check once as for any resource, and leaves it disabled with the new definition.
    const updated = await expectOk(admin, ['resource', 'update', '合成乙', '--system-pack', 'demo-agile@1.1.0']);
    assert.match(updated.text, /已更新资源 合成乙（业务系统接入 demo-agile@1\.1\.0，环境 共享）/);
    assert.ok(updated.out.includes("资源仍是停用的。要用它，执行 circle-hub resource enable '合成乙'"), updated.text);
    assert.equal(agile.logins, logins + 1, 'the check of the update logged in once: enabling does not check, so the update is where the definition is checked');
    const listed = (await expectOk(admin, ['resource', 'list'])).out[0].split('\t');
    assert.deepEqual(listed.slice(0, 4), ['合成乙', 'demo-agile@1.1.0', '共享', '停用']);
    // The decisions are two, in one transaction: the definition, then the disabling that follows it.
    await withKit(admin, async (kit) => {
      const history = await kit.authorizations.history({ permission: 'resource_config', subject: '*', object: id, newestFirst: false, limit: 20 });
      assert.deepEqual(history.items.map((row) => [row.body.revoked, row.body.bound === null]), [[false, false], [true, true], [false, false], [true, true]], 'added, disabled, then the update and the disabling it carries');
      assert.equal(history.items[3].body.supersedes, history.items[2].digest);
    });
    // Enabled, it reads on the new version.
    await expectOk(admin, ['resource', 'enable', '合成乙']);
    assert.equal((await expectOk(admin, ['resource', 'list'])).out[0].split('\t')[3], '启用');
    await withKit(admin, async (kit) => {
      const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, resourceCacheMs: 0, log: (line) => admin.deployment.printed.push(line) });
      const by = (await kit.principals.findByName('根管理员'))!;
      const read = await hub.external.read(`agile:mindmap:${DOCUMENT}`, { principal: { id: by.id, name: by.name, role: by.role }, purpose: '测试' });
      assert.equal(read.ok, true, read.ok ? '' : read.reason);
    });
  });

  test('updating a disabled resource is not checked against the enabled ones: the check is made when it is enabled', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    const first = await addImportResource(admin, 'test', '合成甲');
    await expectOk(admin, ['resource', 'disable', first]);
    // Another resource of the same environment reads the same type and is enabled now.
    await addImportResource(admin, 'test', '合成同环境');
    const renamed = await expectOk(admin, ['resource', 'update', '合成甲', '--name', '合成甲改名']);
    assert.match(renamed.text, /已更新资源 合成甲改名/, 'a name changes while the resource stays out of the way of the enabled one');
    assert.equal((await expectOk(admin, ['resource', 'list'])).out.find((line) => line.startsWith('合成甲改名\t'))!.split('\t')[3], '停用');
    const enable = await admin.run(['resource', 'enable', first]);
    assert.equal(enable.code, 1);
    assert.match(enable.text, /已由资源 .* 启用；停用冲突资源或选择其他环境后再配置/);
  });

  test('a lower version published after a higher one leaves the resources on the higher one, which no longer works, and the line says so and names the command that lowers them (decision 204)', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    await addImportResource(admin, 'test', '合成丙');
    const higher = (await writePack(join(packRoot, 'agile-higher'), await agilePack('1.2.0'))).dir;
    const lower = (await writePack(join(packRoot, 'agile-lower'), await agilePack('1.1.0'))).dir;
    assert.ok((await expectOk(admin, ['pack', 'publish', higher])).out.includes('资源 合成丙（环境 测试）：业务系统接入由 demo-agile@1.0.0 换成 demo-agile@1.2.0（换之前做了连接验证：登录 1 次）'));
    const logins = agile.logins;
    const published = await admin.run(['pack', 'publish', lower]);
    assert.equal(published.code, 1, 'the enabled resource stays on a version that no longer works: the exit code says so');
    assert.match(published.text, /已发布 demo-agile@1\.1\.0/, 'and the publication stands');
    const command = "circle-hub resource update '合成丙' --system-pack demo-agile@1.1.0";
    assert.ok(published.out.includes(`资源 合成丙（环境 测试）：业务系统接入是更高的版本 demo-agile@1.2.0，没有换成 demo-agile@1.1.0；系统包 demo-agile@1.2.0 不可用（未发布、已撤回或已退役），在换成 demo-agile@1.1.0 以前，经这个资源的读取都会失败。要换成 demo-agile@1.1.0，执行 ${command}`), published.text);
    assert.equal(agile.logins, logins, 'nothing is sent: a version is never lowered by a publication');
    assert.match((await expectOk(admin, ['resource', 'update', '合成丙', '--system-pack', 'demo-agile@1.1.0'])).text, /已更新资源 合成丙（业务系统接入 demo-agile@1\.1\.0，环境 测试）/);
  });

  test('a publication of a system pack stands when the resources cannot be read: one line says what was not checked', async (t) => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    t.mock.method(ResourceRegistry.prototype, 'list', async () => { throw new Error('synthetic resource registry failure'); });
    const published = await expectOk(admin, ['pack', 'publish', packs.agile]);
    assert.match(published.text, /已发布 demo-agile@1\.0\.0/);
    assert.match(published.text, /注意：没有读到资源的登记或业务系统接入现行的版本，没有核对资源用的是不是现行版本；用 circle-hub resource list 核对/);
    assert.doesNotMatch(published.text, /synthetic resource registry failure/);
    await withKit(admin, async (kit) => assert.equal((await kit.store.list({ kind: 'pack_version' })).items.length, 1));
  });

  test('a publication stands when the executors cannot be read: one line says what was not checked', async (t) => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    t.mock.method(ExecutorRegistry.prototype, 'sources', async () => { throw new Error('synthetic executor registry failure'); });
    const published = await expectOk(admin, ['pack', 'publish', packs.review]);
    assert.match(published.text, /已发布 demo-check@1\.0\.0/);
    assert.match(published.text, /注意：没有读到执行器登记或工作流现行的版本，没有核对执行器指定的核验函数是不是现行版本的；用 circle-hub executor list 核对/);
    assert.doesNotMatch(published.text, /synthetic executor registry failure/);
    await withKit(admin, async (kit) => assert.equal((await kit.store.list({ kind: 'pack_version' })).items.length, 1));
  });

  test('publish needs the publish right; then publish, list, assign, activate, unassign and retire', async () => {
    const admin = await setup();
    const userToken = await userWithToken(admin, '甲');
    const refused = await admin.run(['pack', 'publish', packs.review]);
    assert.equal(refused.code, 1);
    assert.match(refused.text, /publish\.no_right/);
    assert.match(refused.text, /pack grant-publish 根管理员/);
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const published = await expectOk(admin, ['pack', 'publish', packs.review]);
    assert.match(published.text, /已发布 demo-check@1\.0\.0（工作流，摘要 [0-9a-f]{64}）：样例 4\/4 通过/);
    assert.match(published.text, /pack assign <用户> demo-check/);
    assert.match((await expectOk(admin, ['pack', 'publish', packs.review])).text, /已经以同样的内容发布过/);
    const brokenDir = (await writePack(join(packRoot, 'broken'), withFiles(reviewPack('1.0.1'), { 'samples/negative/codes-bad.json': null }))).dir;
    const broken = await admin.run(['pack', 'publish', brokenDir]);
    assert.equal(broken.code, 1);
    assert.match(broken.text, /\[publish\.unsampled\]/);
    assert.match(broken.text, /发布内容没有发布：1 个问题/);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    assert.match((await expectOk(admin, ['pack', 'publish', packs.product])).text, /pack activate demo/);

    const listed = await expectOk(admin, ['pack', 'list']);
    assert.ok(listed.out.some((line) => line.startsWith('demo-check@1.0.0\t工作流\t合成用例检查\t已发布\t所有者 根管理员')), listed.text);
    assert.ok(listed.out.some((line) => line.startsWith('demo@1.0.0\t产品知识来源\t合成产品线\t未启用')));
    assert.ok(listed.out.some((line) => line.startsWith('demo-agile@1.0.0\t业务系统接入')));

    await expectOk(admin, ['pack', 'assign', '甲', REVIEW_PACK]);
    const product = await admin.run(['pack', 'assign', '甲', PRODUCT_PACK]);
    assert.equal(product.code, 1);
    assert.match(product.text, /处理：用 activate 启用这个产品包/);
    assert.equal((await admin.run(['pack', 'assign', '甲', AGILE_PACK])).code, 1);
    assert.equal((await admin.run(['pack', 'assign', '甲', `${REVIEW_PACK}@1.0.0`])).code, 2, 'assignments name a pack id');
    const mine = await expectOk(admin, ['pack', 'list'], { [OPERATOR_TOKEN_VARIABLE]: userToken });
    assert.deepEqual(mine.out, ['demo-check@1.0.0\t工作流\t合成用例检查\t已发布'], 'a user sees the packs assigned to them');
    assert.match((await expectOk(admin, ['pack', 'list'])).text, /分配给 甲/);

    await expectOk(admin, ['pack', 'activate', PRODUCT_PACK]);
    assert.ok((await expectOk(admin, ['pack', 'list'])).out.some((line) => line.startsWith('demo@1.0.0\t产品知识来源\t合成产品线\t已启用')));
    await expectOk(admin, ['pack', 'deactivate', PRODUCT_PACK]);
    assert.ok((await expectOk(admin, ['pack', 'list'])).out.some((line) => line.startsWith('demo@1.0.0\t产品知识来源\t合成产品线\t未启用')));

    await expectOk(admin, ['pack', 'unassign', '甲', REVIEW_PACK]);
    assert.deepEqual((await expectOk(admin, ['pack', 'list'], { [OPERATOR_TOKEN_VARIABLE]: userToken })).out, ['当前账户没有可用的工作流']);
    assert.equal((await admin.run(['pack', 'rollback', REVIEW_PACK])).code, 2, 'rollback is not a pack command');
    assert.equal((await admin.run(['pack'])).code, 2);
    assert.equal((await admin.run(['pack', 'revoke-publish', '根管理员'])).code, 0);
    assert.equal((await admin.run(['pack', 'publish', packs.site])).code, 1, 'without the right again');
  });

  test('a team is named by its name where a workflow is assigned to it, and a member names only the teams they are in', async () => {
    const admin = await setup();
    const userToken = await userWithToken(admin, '甲');
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.review]);
    for (const argv of [['team', 'create', '甲组'], ['team', 'create', '乙组'], ['team', 'add', '甲组', '甲']]) await expectOk(admin, argv);
    const asUser = { [OPERATOR_TOKEN_VARIABLE]: userToken };
    const listedFor = async () => (await expectOk(admin, ['pack', 'list'], asUser)).out;
    assert.deepEqual(await listedFor(), ['当前账户没有可用的工作流']);

    // The workflow is given to the team by its name; its member uses it, and no answer carries a number.
    const assigned = await expectOk(admin, ['pack', 'assign', REVIEW_PACK, '--team=甲组']);
    assert.deepEqual(assigned.out, ['已把 合成用例检查 分配给团队 甲组']);
    assert.deepEqual(await listedFor(), ['demo-check@1.0.0\t工作流\t合成用例检查\t已发布']);
    // A personal assignment withdrawn alone leaves what the team gives, and the answer says so.
    await expectOk(admin, ['pack', 'assign', '甲', REVIEW_PACK]);
    const personal = await expectOk(admin, ['pack', 'unassign', '甲', REVIEW_PACK]);
    assert.deepEqual(personal.out, ['已撤回 甲 的 合成用例检查 个人分配；经团队分配的不受影响']);
    assert.equal((await listedFor()).length, 1, 'the team still gives it');
    const withdrawn = await expectOk(admin, ['pack', 'unassign', REVIEW_PACK, '--team=甲组']);
    assert.deepEqual(withdrawn.out, ['已撤回团队 甲组 的 合成用例检查 分配']);
    assert.deepEqual(await listedFor(), ['当前账户没有可用的工作流']);
    const unknown = await admin.run(['pack', 'assign', REVIEW_PACK, '--team=没有的组']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.text, /没有叫「没有的组」的团队；团队的名字用 circle-hub team list 查看/);

    // A member shows their own team by its name, with no members or assignments; another team's name is answered as a name no team has.
    assert.deepEqual((await expectOk(admin, ['team', 'show', '甲组'], asUser)).out, ['甲组']);
    const foreign = await admin.run(['team', 'show', '乙组'], asUser);
    const absent = await admin.run(['team', 'show', '没有的组'], asUser);
    assert.deepEqual([foreign.code, absent.code], [2, 2]);
    assert.match(absent.text, /没有叫「没有的组」的团队/);
    assert.equal(foreign.text.replace('乙组', '没有的组'), absent.text, 'the same words with the name asked: the answer does not say that the team exists');
    assert.equal((await expectOk(admin, ['team', 'show', '乙组'])).out[0], '乙组', 'an administrator names any team');
  });

  test('text from a pack, a resource or an argument reaches the terminal with every control character shown as an escape', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    const ESC = String.fromCodePoint(0x1b);
    const BEL = String.fromCodePoint(0x07);
    const CSI = String.fromCodePoint(0x9b);
    const RLO = String.fromCodePoint(0x202e);
    // A title that would clear the line, move up, fake a second line, colour the rest and reverse it.
    const title = `${ESC}[2K${ESC}[1A伪造的行\n第二行${CSI}31m${RLO}反向${BEL}`;
    const dir = (await writePack(join(packRoot, 'hostile-title'), { ...reviewPack('1.0.0'), title })).dir;
    await expectOk(admin, ['pack', 'publish', dir]);
    const listed = await expectOk(admin, ['pack', 'list']);
    const line = listed.out.find((l) => l.startsWith('demo-check@1.0.0\t'));
    assert.ok(line, listed.text);
    const shown = ['\\x1b[2K\\x1b[1A伪造的行\\x0a第二行\\x9b31m', '\\', 'u202e反向\\x07'].join('');
    assert.equal(line.split('\t')[2], shown);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    admin.stdin.push('reader', PASSWORD);
    await expectOk(admin, ['secret', 'set', '--name', 'DEMO_ESC_USER', '--short', 'DEMO_ESC_USER', '--reason', '合成转义接入']);
    await expectOk(admin, ['secret', 'set', '--name', 'DEMO_ESC_PASS', '--digest', 'DEMO_ESC_PASS=sha512_base64', '--reason', '合成转义接入']);
    const renamed = await expectOk(admin, [
      'resource', 'add', AGILE_PACK, '--name', `合成${ESC}]0;改了标题${BEL}`, '--environment', 'test',
      '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api',
      '--credential', 'username=DEMO_ESC_USER', '--credential', 'password=DEMO_ESC_PASS']);
    const usage = await admin.run(['pack', 'assign', `${ESC}[31m坏${BEL}`, `${REVIEW_PACK}@1.0.0`]);
    assert.equal(usage.code, 2);
    const printed = [...listed.out, ...listed.err, ...usage.out, ...usage.err, ...renamed.out, ...renamed.err];
    for (const text of printed) {
      assert.ok(![ESC, BEL, CSI, RLO].some((char) => text.includes(char)), `a raw control character reached the terminal: ${JSON.stringify(text.slice(0, 120))}`);
    }
    // The line breaks in the title cannot fake a line (the server core's own usage block is one multi-line text by design).
    assert.ok(!line.includes('\n'));
    assert.ok(usage.err.some((l) => l === '错误：分配按包号写，不带版本：demo-check@1.0.0'), usage.text);
    assert.ok(renamed.out.some((l) => l.includes('合成\\x1b]0;改了标题\\x07')), renamed.text);
  });
});

describe('resource and secret', () => {
  test('add and list a resource, set its credentials from stdin (the password kept as its digest), read through it, disable and enable', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    const usage = [
      ['resource', 'add', AGILE_PACK, '--name', 'x', '--environment', 'staging', '--origin', `agile-oauth=${agile.origin}`, ...syntheticCredentialArgs('username','password')],
      ['resource', 'add', AGILE_PACK, '--environment', 'test', '--origin', `agile-oauth=${agile.origin}`, ...syntheticCredentialArgs('username','password')],
      ['resource', 'add', AGILE_PACK, '--name', 'x', '--environment', 'test', '--origin', `agile-oauth=${agile.origin}`, '--allow-plaintext', 'agile-api', ...syntheticCredentialArgs('username','password')],
      ['resource', 'add', AGILE_PACK, '--name', 'x', '--environment', 'test', '--origin', 'no-equals-sign', ...syntheticCredentialArgs('username','password')],
      ['resource', 'add', '--name', 'x', '--environment', 'test'],
    ];
    for (const argv of usage) assert.equal((await admin.run(argv)).code, 2, argv.join(' '));
    assert.match((await admin.run(usage[0])).text, /test（测试）、shared（共享）、production（生产）/);
    // Adding before secrets exist, with wrong password, without allow-plaintext, or pointing at an unreachable port must refuse before saving.
    const unsetSecret = await admin.run([
      'resource', 'add', AGILE_PACK, '--name', '未设密钥系统', '--environment', 'test',
      '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`,
      '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api',
      '--credential', 'username=DEMO_UNSET_U', '--credential', 'password=DEMO_UNSET_P',
    ]);
    assert.equal(unsetSecret.code, 1);
    assert.match(unsetSecret.text, /不可用|还没有设置/);
    assert.deepEqual((await expectOk(admin, ['resource', 'list'])).out, ['还没有资源']);

    const userKey = 'DEMO_ADD_USER_1';
    const passKey = 'DEMO_ADD_PASS_1';
    admin.stdin.push('reader', WRONG_PASSWORD);
    await expectOk(admin, ['secret', 'set', '--name', userKey, '--short', userKey, '--reason', 'DEMO_ADD']);
    const wrongSet = await expectOk(admin, ['secret', 'set', '--name', passKey, '--digest', `${passKey}=sha512_base64`, '--reason', 'DEMO_ADD']);
    assert.match(wrongSet.text, /Base64\(SHA-512\)/);

    const loginsBeforeWrong = agile.logins;
    const badLoginAdd = await admin.run([
      'resource', 'add', AGILE_PACK, '--name', '错密码系统', '--environment', 'test',
      '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`,
      '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api',
      '--credential', `username=${userKey}`, '--credential', `password=${passKey}`,
    ]);
    assert.equal(badLoginAdd.code, 1);
    assert.match(badLoginAdd.text, /连接失败/);
    assert.match(badLoginAdd.text, /登录失败/);
    assert.doesNotMatch(badLoginAdd.text, /登录未成功/);
    assert.equal(agile.logins, loginsBeforeWrong + 1);
    const noRetryAdd = await admin.run([
      'resource', 'add', AGILE_PACK, '--name', '错密码系统', '--environment', 'test',
      '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`,
      '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api',
      '--credential', `username=${userKey}`, '--credential', `password=${passKey}`,
    ]);
    assert.equal(noRetryAdd.code, 1);
    assert.match(noRetryAdd.text, /未再次发送/);
    assert.equal(agile.logins, loginsBeforeWrong + 1, 'same wrong credentials must never retry');
    assert.deepEqual((await expectOk(admin, ['resource', 'list'])).out, ['还没有资源']);

    admin.stdin.push(PASSWORD);
    const set = await expectOk(admin, ['secret', 'set', '--name', passKey, '--digest', `${passKey}=sha512_base64`, '--reason', 'DEMO_FIX']);
    assert.match(set.text, /Base64\(SHA-512\)/);
    assert.match(set.text, /第 2 版/);
    assert.equal(admin.stdin.length, 0, 'named credential values were consumed');

    const noPlainAdd = await admin.run([
      'resource', 'add', AGILE_PACK, '--name', '未放行明文系统', '--environment', 'test',
      '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`,
      '--credential', `username=${userKey}`, '--credential', `password=${passKey}`,
    ]);
    assert.equal(noPlainAdd.code, 1);
    assert.match(noPlainAdd.text, /明文 HTTP/);
    assert.deepEqual((await expectOk(admin, ['resource', 'list'])).out, ['还没有资源']);

    const closedPort = await freePort();
    const unreachableAdd = await admin.run([
      'resource', 'add', AGILE_PACK, '--name', '端口不通系统', '--environment', 'test',
      '--origin', `agile-oauth=http://127.0.0.1:${closedPort}`, '--origin', `agile-api=http://127.0.0.1:${closedPort}`,
      '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api',
      '--credential', `username=${userKey}`, '--credential', `password=${passKey}`,
    ]);
    assert.equal(unreachableAdd.code, 1);
    assert.match(unreachableAdd.text, /连不上来源|连接失败/);
    assert.deepEqual((await expectOk(admin, ['resource', 'list'])).out, ['还没有资源']);

    const loginsBeforeOk = agile.logins;
    const added = await expectOk(admin, [
      'resource',
      'add',
      AGILE_PACK,
      '--name',
      '合成敏捷平台',
      '--environment',
      'test',
      '--origin',
      `agile-oauth=${agile.origin}`,
      '--origin',
      `agile-api=${agile.origin}`,
      '--allow-plaintext',
      'agile-oauth',
      '--allow-plaintext',
      'agile-api',
      '--setting-json',
      'roots=["7714"]',
      '--credential', `username=${userKey}`, '--credential', `password=${passKey}`]);
    assert.match(added.text, /已添加资源 合成敏捷平台（业务系统接入 demo-agile@1\.0\.0，环境 测试）/);
    assert.doesNotMatch(added.out.join('\n'), /res_/);
    const id = resourceIdFromAdded(added);
    await expectOk(admin,['resource','assign',id,'--all']);
    const listed = await expectOk(admin, ['resource', 'list']);
    assert.equal(listed.out.length, 1);
    assert.doesNotMatch(listed.out.join('\n'), /res_/);
    const fields = listed.out[0].split('\t');
    assert.deepEqual(fields.slice(0, 4), ['合成敏捷平台', 'demo-agile@1.0.0', '测试', '启用']);
    assert.deepEqual(fields[4].split(' ').sort(), [`agile-api=${agile.origin}`, `agile-oauth=${agile.origin}`]);
    assert.equal(fields[5],`允许明文 ${agile.origin}`);
    await withKit(admin, async (kit) => {
      assert.equal(await storedNamed(kit,id,'password'), passwordDigest(PASSWORD), 'Base64(SHA-512) as the profile says, never the value');
      assert.equal(await storedNamed(kit,id,'username'), 'reader');
      // The stored digest logs in: a read through the resource works.
      const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, resourceCacheMs: 0, log: (line) => admin.deployment.printed.push(line) });
      const by = (await kit.principals.findByName('根管理员'))!;
      const read = await hub.external.read(`agile:mindmap:${DOCUMENT}`, { principal: { id: by.id, name: by.name, role: by.role }, purpose: '测试' });
      assert.equal(read.ok, true, read.ok ? '' : read.reason);
    });
    assert.equal(agile.logins, loginsBeforeOk + 2, 'one login during add verification and one during first read');

    const names = await expectOk(admin, ['secret', 'list']);
    assert.match(names.text,/第 2 版/);assert.ok(!names.text.includes(PASSWORD));
    const userToken = await userWithToken(admin, '甲');
    assert.equal((await admin.run(['secret', 'list'], { [OPERATOR_TOKEN_VARIABLE]: userToken })).code, 1, 'names are for admins');
    const forUser = await admin.run(['resource', 'list'], { [OPERATOR_TOKEN_VARIABLE]: userToken });
    assert.equal(forUser.code, 1, 'resources are for admins');
    assert.match(forUser.text, /只有管理员能列出资源/);

    assert.match((await expectOk(admin, ['resource', 'list'])).out[0], /\t密钥库里的登录状态：已登录（到期 /);
    await expectOk(admin, ['resource', 'disable', id]);
    assert.match((await expectOk(admin, ['resource', 'list'])).out[0], /\t停用/);
    const hiddenSettings=await expectOk(admin,['resource','show',id]);assert.match(hiddenSettings.out.join('\n'),/^合成敏捷平台 demo-agile@1\.0\.0/m);assert.match(hiddenSettings.out.join('\n'),/设置 roots/);assert.doesNotMatch(hiddenSettings.out.join('\n'),/res_/);assert.ok(!hiddenSettings.out.join('\n').includes('[\"7714\"]'));
    const literalSettings=await expectOk(admin,['resource','show',id,'--values']);assert.ok(literalSettings.out.join('\n').includes('[\"7714\"]'));assert.doesNotMatch(literalSettings.out.join('\n'),/res_/);
    await expectOk(admin, ['resource', 'enable', id]);
    await expectOk(admin, ['resource', 'reset-login', id]);
    assert.match((await expectOk(admin, ['resource', 'list'])).out[0], /\t启用\t.*\t密钥库里的登录状态：还没有登录$/);
    assert.equal((await admin.run(['resource', 'disable', 'res_00000000000000000000000000'])).code, 1);
  });

  test('update changes metadata and addresses while merging settings by key, and refuses what makes no sense', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    admin.stdin.push('reader', PASSWORD);
    const credArgs = syntheticCredentialArgs('username', 'password');
    await expectOk(admin, ['secret', 'set', '--name', credArgs[1].split('=')[1], '--short', credArgs[1].split('=')[1], '--reason', 'DEMO_UPDATE']);
    await expectOk(admin, ['secret', 'set', '--name', credArgs[3].split('=')[1], '--digest', `${credArgs[3].split('=')[1]}=sha512_base64`, '--reason', 'DEMO_UPDATE']);
    const added = await expectOk(admin, ['resource', 'add', AGILE_PACK, '--name', '甲', '--environment', 'test', '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', '--setting-json', 'roots=["7714"]', ...credArgs]);
    assert.doesNotMatch(added.out.join('\n'), /res_/);
    const id = resourceIdFromAdded(added);
    const renamed = await expectOk(admin, ['resource', 'update', id, '--name', '乙', '--environment', 'shared', '--setting-json', 'roots=["7714","7001"]']);
    assert.match(renamed.text, /已更新资源 乙（业务系统接入 demo-agile@1\.0\.0，环境 共享）/);
    assert.doesNotMatch(renamed.out.join('\n'), /res_/);
    const listed = await expectOk(admin, ['resource', 'list']);
    assert.doesNotMatch(listed.out.join('\n'), /res_/);
    const fields = listed.out[0].split('\t');
    assert.deepEqual(fields.slice(0, 4), ['乙', 'demo-agile@1.0.0', '共享', '启用']);
    assert.deepEqual(fields[4].split(' ').sort(), [`agile-api=${agile.origin}`, `agile-oauth=${agile.origin}`], 'what was not given is kept');
    for (const argv of [
      ['resource', 'update', id],
      ['resource', 'update', id, '--environment', 'staging'],
      ['resource', 'update', id, '--allow-plaintext', 'agile-api'],
      ['resource', 'update', id, '--name', ' '],
    ]) assert.equal((await admin.run(argv)).code, 2, argv.join(' '));
    assert.equal((await admin.run(['resource', 'update', 'res_00000000000000000000000000', '--name', '丙'])).code, 1, 'an unknown resource');
  });

  test('an update that names a secret for an owned credential entry the vault never held says how to set its value', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    admin.stdin.push('reader', PASSWORD);
    const credArgs = syntheticCredentialArgs('username', 'password');
    await expectOk(admin, ['secret', 'set', '--name', credArgs[1].split('=')[1], '--short', credArgs[1].split('=')[1], '--reason', 'DEMO_LEGACY']);
    await expectOk(admin, ['secret', 'set', '--name', credArgs[3].split('=')[1], '--digest', `${credArgs[3].split('=')[1]}=sha512_base64`, '--reason', 'DEMO_LEGACY']);
    const added = await expectOk(admin, ['resource', 'add', AGILE_PACK, '--name', '甲', '--environment', 'test', '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', ...credArgs]);
    const id = resourceIdFromAdded(added);
    await withKit(admin, async (kit) => {
      const { canonicalBytes } = await import('../../records/api.ts');
      const bound = (await kit.authorizations.resourceConfig(id))?.body.bound;
      const bytes = await kit.objects.get(String(bound));
      assert.ok(bytes, 'the current definition is stored');
      const current = JSON.parse(Buffer.from(bytes).toString('utf8'));
      const legacy = { ...current, credentials: { ...current.credentials, username: `connector.${id}.username` } };
      const object = await kit.objects.put(canonicalBytes(legacy), 'application/json');
      const by = (await kit.principals.list()).find((user) => user.role === 'admin');
      assert.ok(by);
      await kit.authorizations.configureResource(by, id, object.sha256, 'DEMO_LEGACY');
    });
    admin.stdin.push('reader', PASSWORD);
    await expectOk(admin, ['secret', 'set', '--name', 'DEMO_RENAMED_USER', '--short', 'DEMO_RENAMED_USER', '--reason', 'DEMO_RENAMED']);
    await expectOk(admin, ['secret', 'set', '--name', 'DEMO_RENAMED_PASSWORD', '--digest', 'DEMO_RENAMED_PASSWORD=sha512_base64', '--reason', 'DEMO_RENAMED']);
    const updated = await expectOk(admin, ['resource', 'update', id, '--credential', 'username=DEMO_RENAMED_USER']);
    assert.match(updated.text, /原值不在密钥库里：接着用 circle-hub secret set --name DEMO_RENAMED_USER 设置/);
    assert.match(updated.text, /已更新资源 甲/);
    const again = await expectOk(admin, ['resource', 'update', id, '--credential', 'password=DEMO_RENAMED_PASSWORD']);
    assert.doesNotMatch(again.text, /原值不在密钥库里/, 'a credential that already names a secret is not an owned entry');
  });

  test('resource update origins prunes stale allow-plaintext entries with notification, clear-plaintext, and validates plaintext matching', async () => {
    const admin = await setup();
    const secondSite = await startBuildSiteStub(syncSiteFiles());
    const thirdSite = await startBuildSiteStub(syncSiteFiles());
    try {
      await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
      await expectOk(admin, ['pack', 'publish', packs.site]);
      await expectOk(admin, ['pack', 'publish', packs.agile]);
      admin.stdin.push('reader', PASSWORD);
      const credArgs = syntheticCredentialArgs('username', 'password');
      await expectOk(admin, ['secret', 'set', '--name', credArgs[1].split('=')[1], '--short', credArgs[1].split('=')[1], '--reason', 'DEMO_PLAINTEXT']);
      await expectOk(admin, ['secret', 'set', '--name', credArgs[3].split('=')[1], '--digest', `${credArgs[3].split('=')[1]}=sha512_base64`, '--reason', 'DEMO_PLAINTEXT']);

      const siteAdded = await expectOk(admin, [
        'resource', 'add', SITE_PACK,
        '--name', '明文构建站',
        '--environment', 'test',
        '--origin', `build-site=${site.origin}`,
        '--allow-plaintext', 'build-site',
      ]);
      const siteId = resourceIdFromAdded(siteAdded);
      const siteMoved = await expectOk(admin, [
        'resource', 'update', siteId,
        '--origin', `build-site=${secondSite.origin}`,
      ]);
      assert.match(siteMoved.text, /已清掉角色 build-site 的明文放行/);
      assert.ok(!(await expectOk(admin, ['resource', 'list'])).out.some((line) => line.includes('允许明文')));

      const added = await expectOk(admin, [
        'resource', 'add', AGILE_PACK,
        '--name', '明文测试资源',
        '--environment', 'test',
        '--origin', `agile-oauth=${agile.origin}`,
        '--origin', `agile-api=${agile.origin}`,
        '--allow-plaintext', 'agile-oauth',
        '--allow-plaintext', 'agile-api',
        '--setting-json', 'roots=["7714"]',
        ...credArgs,
      ]);
      assert.doesNotMatch(added.out.join('\n'), /res_/);
      const id = resourceIdFromAdded(added);

      const renamed = await expectOk(admin, ['resource', 'update', id, '--name', '改名测试', '--setting-json', 'roots=["7714","7002"]']);
      assert.ok(!renamed.text.includes('已清掉角色'));
      assert.ok(!renamed.text.includes('已清空所有明文放行'));
      const listAfterRename = await expectOk(admin, ['resource', 'list']);
      assert.ok(listAfterRename.out.some((line) => line.includes(`允许明文 ${agile.origin}`)), 'allow-plaintext remains when changing name/settings only');

      const refusedUnallowlisted = await admin.run([
        'resource', 'update', id,
        '--origin', `agile-oauth=${secondSite.origin}`,
        '--origin', `agile-api=${thirdSite.origin}`,
      ]);
      assert.equal(refusedUnallowlisted.code, 1, 'moving plain-http agile origin without re-declaring allow-plaintext fails live verification');

      const agile2 = await startAgileStub(agileFixture(DOCUMENT, { password: PASSWORD }));
      try {
        const allowed = await expectOk(admin, [
          'resource', 'update', id,
          '--origin', `agile-oauth=${agile2.origin}`,
          '--origin', `agile-api=${agile2.origin}`,
          '--allow-plaintext', 'agile-oauth',
          '--allow-plaintext', 'agile-api',
        ]);
        assert.ok(!allowed.text.includes('已清掉角色'));
        const listAfterAllow = await expectOk(admin, ['resource', 'list']);
        assert.ok(listAfterAllow.out.some((line) => line.includes(`允许明文 ${agile2.origin}`)));

        const conflict = await admin.run(['resource', 'update', id, '--clear-plaintext', '--allow-plaintext', 'agile-api']);
        assert.equal(conflict.code, 2);
        assert.match(conflict.text, /--clear-plaintext 与 --allow-plaintext 不能同时给/);

        const httpsRole = await admin.run([
          'resource', 'update', id,
          '--origin', 'agile-oauth=https://oauth.example.invalid',
          '--origin', `agile-api=${agile2.origin}`,
          '--allow-plaintext', 'agile-oauth',
        ]);
        assert.equal(httpsRole.code, 2);
        assert.match(httpsRole.text, /--allow-plaintext agile-oauth：只有 http 地址才需要允许明文/);

        const missingRole = await admin.run([
          'resource', 'update', id,
          '--origin', `agile-oauth=${agile2.origin}`,
          '--origin', `agile-api=${agile2.origin}`,
          '--allow-plaintext', 'other-role',
        ]);
        assert.equal(missingRole.code, 2);
        assert.match(missingRole.text, /--allow-plaintext other-role：同一条命令里要用 --origin 给出这个角色的地址（地址整项替换）/);

        const clearedPlain = await admin.run(['resource', 'update', id, '--clear-plaintext']);
        assert.equal(clearedPlain.code, 1, 'clearing allow-plaintext on a credentialed plain-http resource refuses during live verification');
        assert.match(clearedPlain.text, /明文 HTTP/);
        const listAfterRefusedClear = await expectOk(admin, ['resource', 'list']);
        assert.ok(listAfterRefusedClear.out.some((line) => line.includes(`允许明文 ${agile2.origin}`)), 'plaintext preserved when clear update fails verification');

        await expectOk(admin, [
          'resource', 'update', siteId,
          '--origin', `build-site=${secondSite.origin}`,
          '--allow-plaintext', 'build-site',
        ]);
        const clearedSite = await expectOk(admin, ['resource', 'update', siteId, '--clear-plaintext']);
        assert.match(clearedSite.text, /已清空所有明文放行/);
        const listAfterClear = await expectOk(admin, ['resource', 'list']);
        assert.ok(!listAfterClear.out.some((line) => line.includes(`允许明文 ${secondSite.origin}`)), 'site-pack plaintext cleared');
      } finally {
        await agile2.close();
      }
    } finally {
      await secondSite.close();
      await thirdSite.close();
    }
  });

  test('a credential set or a login reset clears the vault\'s login state; a running Hub ends its stop at its next read, without a restart, and both commands say so', async () => {
    const admin = await setup();
    const stub = await startAgileStub(agileFixture(DOCUMENT, { password: PASSWORD }));
    try {
      await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
      await expectOk(admin, ['pack', 'publish', packs.agile]);
      admin.stdin.push('reader', PASSWORD);
      const credArgs = syntheticCredentialArgs('username', 'password');
      await expectOk(admin, ['secret', 'set', '--name', credArgs[1].split('=')[1], '--short', credArgs[1].split('=')[1], '--reason', 'DEMO_LOGIN_STATE']);
      await expectOk(admin, ['secret', 'set', '--name', credArgs[3].split('=')[1], '--digest', `${credArgs[3].split('=')[1]}=sha512_base64`, '--reason', 'DEMO_LOGIN_STATE']);
      const added = await expectOk(admin, [
        'resource', 'add', AGILE_PACK, '--name', '合成敏捷平台', '--environment', 'test',
        '--origin', `agile-oauth=${stub.origin}`, '--origin', `agile-api=${stub.origin}`,
        '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', '--setting-json', 'roots=["7714"]', ...credArgs]);
      assert.doesNotMatch(added.out.join('\n'), /res_/);
      const id = resourceIdFromAdded(added);
      await expectOk(admin,['resource','assign',id,'--all']);
      admin.stdin.push('reader', WRONG_PASSWORD);
      await expectOk(admin, await setArgs(admin,id,'username'));
      await expectOk(admin, await setArgs(admin,id,'password'));

      // The running Hub: an assembly of its own over the same records and vault, as `serve` has in its own process.
      const kit = await admin.kit();
      try {
        const options = { requireOsIsolation, resourceCacheMs: 0, log: (line: string) => admin.deployment.printed.push(line) };
        const server = await assembleHub(loadServerConfig(admin.deployment.env), kit, options);
        const root = (await kit.principals.findByName('根管理员'))!;
        const principal = { id: root.id, name: root.name, role: root.role };
        const read = (hub = server) => hub.external.read(`agile:mindmap:${DOCUMENT}`, { principal, purpose: '测试' });
        const refused = await read();
        assert.equal(refused.ok, false);
        assert.match(refused.ok ? '' : refused.reason, /LOGIN_FAILED/);
        assert.equal(stub.logins, 2);
        assert.equal((await server.connectors.admin.loginStatus(principal, id))?.stopped, true);
        assert.match(
          (await expectOk(admin, ['resource', 'list'])).out[0],
          /\t密钥库里的登录状态：登录已停止（LOGIN_FAILED:1005）：用 secret set 重设凭据或 resource reset-login 解除（正在运行的 Hub 不用重启）$/,
        );

        admin.stdin.push(PASSWORD);
        const set = await expectOk(admin, await setArgs(admin,id,'password'));
        assert.match(set.text,/第 3 版/);
        assert.match(set.text,/在签发方吊销或换掉旧值/);
        assert.doesNotMatch(set.text, /要重启 Hub 才解除/);
        assert.match((await expectOk(admin, ['resource', 'list'])).out[0], /\t密钥库里的登录状态：还没有登录$/, 'the column is the vault\'s state, read fresh');
        // What the messages describe (hub/connectors, "Between processes"): the running Hub reads the session entry again at
        // its next read that needs the credential, ends the stop it held and logs in once with the new value.
        const after = await read();
        assert.equal(after.ok, true, after.ok ? '' : after.reason);
        assert.equal(stub.logins, 3, 'one login with the new value, no restart');
        const reset = await expectOk(admin, ['resource', 'reset-login', id]);
        assert.match(reset.out.join('\n'), new RegExp(`资源 ${id} 在密钥库里的登录状态已清除：Hub 下一次要用这个资源的凭据时用已存的凭据登录一次`));
        assert.match(reset.err.join('\n'),/旧令牌、停止和冷却不再沿用/);
        // The running Hub holds a usable token: it keeps using it, no new login.
        assert.equal((await read()).ok, true);
        assert.equal(stub.logins,4,'reset invalidates the old token at the next read');
        // A restart takes the new version-bound session already stored by that read.
        const restarted = await assembleHub(loadServerConfig(admin.deployment.env), kit, options);
        const again = await read(restarted);
        assert.equal(again.ok, true, again.ok ? '' : again.reason);
        assert.equal(stub.logins,4);
      } finally {
        await kit.close();
      }
    } finally {
      await stub.close();
    }
  });

  test('without the vault master key the listings work, uncredentialed connect works while credentialed add and secret set refuse before reading', async () => {
    const admin = await setup({ deployment: { key: false } });
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    await expectOk(admin, ['pack', 'publish', packs.site]);
    const refusedAgile = await admin.run([
      'resource', 'add', AGILE_PACK, '--name', '合成敏捷平台', '--environment', 'test',
      '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', ...syntheticCredentialArgs('username','password')]);
    assert.equal(refusedAgile.code, 1);
    assert.match(refusedAgile.text, /不可用（密钥 DEMO_USERNAME_\d+ 名字不存在或已撤回|主密钥、封存或认证元数据不可核对|密钥库主密钥不存在/);
    const addedSite = await expectOk(admin, [
      'resource', 'add', SITE_PACK, '--name', '合成无密钥构建站', '--environment', 'shared',
      '--origin', `build-site=${site.origin}`]);
    const id = resourceIdFromAdded(addedSite);
    assert.ok((await expectOk(admin, ['pack', 'list'])).out.some((line) => /^demo-agile@1\.0\.0\t业务系统接入/.test(line)));
    assert.ok(!(await expectOk(admin,['secret','list'])).text.includes(PASSWORD));
    assert.match((await expectOk(admin, ['resource', 'list'])).out[0], /合成无密钥构建站/);
    await expectOk(admin, ['resource', 'reset-login', id]);
    admin.stdin.push(PASSWORD);
    for (const argv of [['secret', 'set', '--name', 'DEMO_KEYLESS_PASS', '--reason', 'DEMO_KEYLESS'], ['knowledge', 'sync', '--product', 'DEMO']]) {
      const refused = await admin.run(argv);
      assert.equal(refused.code, 1, argv.join(' '));
      assert.match(refused.text, /错误：密钥库主密钥不可用，这个命令要用密钥库，没有执行：密钥库主密钥不存在/, argv.join(' '));
      assert.doesNotMatch(refused.text, /Hub 不启动/);
    }
    assert.deepEqual(admin.stdin, [PASSWORD], 'no value was read');
  });
});

describe('knowledge', () => {
  test('sync reports produced, skipped and failed builds and exits non-zero on a failure; a second sync produces nothing; roots and diff read the result', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.site]);
    await expectOk(admin, ['pack', 'publish', packs.xml]);
    await expectOk(admin, ['pack', 'install', 'xml-format@' + await repositorySkillVersion('xml-format')]);
    await expectOk(admin, ['pack', 'publish', packs.html]);
    await expectOk(admin, ['pack', 'install', 'html-format@' + await repositorySkillVersion('html-format')]);
    await expectOk(admin, ['pack', 'publish', packs.product]);
    await expectOk(admin, ['pack', 'activate', PRODUCT_PACK]);
    const source=await expectOk(admin, ['resource', 'add', SITE_PACK, '--name', '合成构建站', '--environment', 'shared', '--origin', `build-site=${site.origin}`]);
    assert.doesNotMatch(source.out.join('\n'), /res_/);
    await expectOk(admin,['resource','assign',resourceIdFromAdded(source),'--all']);

    const first = await admin.run(['knowledge', 'sync', '--product', 'DEMO']);
    assert.equal(first.code, 1, first.text);
    assert.match(first.text, /构建：产出 1，只登记名字 1，跳过 2，失败 1/);
    assert.match(first.text, /\[产出\] Rel_DEMO_2_1_0_5（DEMO，2\.1\.0）/);
    assert.match(first.text, /\[登记\] Rel_DEMO_2_1_0_7（DEMO，2\.1\.0）：没有可读的来源，只登记名字/);
    assert.match(first.text, /\[失败\] Rel_DEMO_2_0_0_9（DEMO，2\.0\.0）/);
    assert.match(first.text, /\[跳过\] Rel_ALT_2_1_0_5（ALT，2\.1\.0，基于 Rel_DEMO_2_1_0_5）/);
    assert.match(first.text, /\[跳过\] Rel_DEMO_2_1_0_6/);
    assert.doesNotMatch(first.text, /判断服务|模型归类/, 'no judgment-service wording in the sync report');

    // Idempotence: the same sources and producer give no new root and no new node.
    const trees = () => withKit(admin, async (kit) => ({ roots: await countRecords(kit, 'tree_root'), nodes: await countRecords(kit, 'tree_node') }));
    const before = await trees();
    assert.ok(before.roots > 0 && before.nodes > 0, JSON.stringify(before));
    const again = await admin.run(['knowledge', 'sync', '--product', 'DEMO']);
    assert.equal(again.code, 1, 'the build without a tree still fails');
    assert.match(again.text, /构建：产出 0，/);
    assert.match(again.text, /\[跳过\] Rel_DEMO_2_1_0_5（DEMO，2\.1\.0）：已有根，来源和生产器都没有变/);
    assert.deepEqual(await trees(), before, 'no tree_root or tree_node record was written');

    const line = await admin.run(['knowledge', 'sync', '--product', 'ALT', '--line', '2.1.0']);
    assert.equal(line.code, 0, line.text);
    assert.match(line.text, /失败 0/);
    const dry = await admin.run(['knowledge', 'sync', '--product', 'demo', '--line', '2.1.0', '--include-unreleased', '--dry-run']);
    assert.equal(dry.code, 0, dry.text);
    assert.match(dry.text, /试运行/);
    const newer = await admin.run(['knowledge', 'sync', '--product', 'demo', '--line', '2.1.0', '--include-unreleased']);
    assert.equal(newer.code, 0, newer.text);
    assert.match(newer.text, /\[产出\] Rel_DEMO_2_1_0_6/);
    assert.equal((await admin.run(['knowledge', 'sync', '--product', 'nothing'])).code, 1);
    assert.equal((await admin.run(['knowledge', 'sync'])).code, 2);
    assert.equal((await admin.run(['knowledge', 'sync', '--product', 'DEMO', '--bogus'])).code, 2);

    const roots = await expectOk(admin, ['knowledge', 'roots', 'ALT']);
    assert.match(roots.out[0], /^产品线 demo（DEMO、ALT）：5 个构建，2 条版本线$/);
    // Builds with a root come first, one line each; the name-only ones close the line as one count, not a flood.
    assert.match(roots.out.find((l) => l.includes('版本线 2.1.0：')) ?? '', /^版本线 2\.1\.0：当前根 /);
    assert.ok(roots.out.some((l) => /^  另有 1 个构建只有名字，还没有根$/.test(l)), roots.text);
    assert.ok(!roots.out.some((l) => l.startsWith('  Rel_DEMO_2_1_0_7\t')), 'a name-only build has no row of its own');
    assert.ok(roots.out.some((l) => /^版本线 2\.1\.0：当前根 [0-9a-f]{64}（构建 Rel_(DEMO|ALT)_2_1_0_5，产出于 /.test(l)), roots.text);
    assert.ok(roots.out.some((l) => /^版本线 2\.0\.0：还没有当前根$/.test(l)), 'the failed build has no root');
    const rootOf = (build: string) => new RegExp(`^  ${build}\\t.*\\t根 ([0-9a-f]{64})$`).exec(roots.out.find((l) => l.startsWith(`  ${build}\t`)) ?? '')?.[1];
    const older = rootOf('Rel_DEMO_2_1_0_5');
    const newest = rootOf('Rel_DEMO_2_1_0_6');
    assert.ok(older && newest && older !== newest, roots.text);
    assert.match(roots.out.find((l) => l.startsWith('  Rel_ALT_2_1_0_5\t')) ?? '', /基于 Rel_DEMO_2_1_0_5\t发布于 /);
    assert.match(roots.out.find((l) => l.startsWith('  Rel_DEMO_2_1_0_5\t')) ?? '', /\tDEMO\t自身为基础构建\t发布于 /);

    const diff = await expectOk(admin, ['knowledge', 'diff', older, newest]);
    assert.match(diff.out[0], new RegExp(`^从 ${older} 到 ${newest}：增加 [1-9]\\d*，删除 0，改动 \\d+$`));
    assert.ok(diff.out.includes('+ /commands/widget/reset'), diff.text);
    assert.equal((await admin.run(['knowledge', 'diff', older, 'not-a-root'])).code, 2);
    const unknown = await admin.run(['knowledge', 'diff', 'a'.repeat(64), 'b'.repeat(64)]);
    assert.equal(unknown.code, 1);
    assert.match(unknown.text, /没有这两个知识根/);

    const userToken = await userWithToken(admin, '甲');
    const neutral = await admin.run(['knowledge', 'roots', 'DEMO'], { [OPERATOR_TOKEN_VARIABLE]: userToken });
    assert.equal(neutral.code, 1, 'a user without a pack that binds the line reads nothing');
    assert.equal((await admin.run(['knowledge', 'diff', older, newest], { [OPERATOR_TOKEN_VARIABLE]: userToken })).code, 1);
    assert.equal((await admin.run(['knowledge'])).code, 2);
  });
});

describe('doc', () => {
  test('doc put/list/show publish and replace a named document; only name, digest and size are printed; non-admins get the same answer as for a missing doc', async () => {
    const admin = await setup();
    const file = join(packRoot, 'demo-doc.json');
    const first = JSON.stringify({ items: [{ title: '甲', expected: ['乙'] }] });
    await writeFile(file, first);
    const size1 = Buffer.byteLength(first);
    const put = await expectOk(admin, ['doc', 'put', 'topo-demo', file]);
    assert.match(put.out.join('\n'), /^已发布命名文档 topo-demo（摘要 [0-9a-f]{64}，\d+ 字节）$/m);
    const sha1 = /摘要 ([0-9a-f]{64})/.exec(put.out.join('\n'))![1];
    const listed = await expectOk(admin, ['doc', 'list']);
    assert.ok(listed.out.some((line) => line === `topo-demo\t${sha1}\t${size1} 字节`), listed.out.join('\n'));
    const shown = await expectOk(admin, ['doc', 'show', 'topo-demo']);
    assert.deepEqual(shown.out, [`topo-demo\t${sha1}\t${size1} 字节`]);

    const second = JSON.stringify({ items: [{ title: '甲', expected: ['乙'] }, { title: '丙', expected: ['丁'] }] });
    await writeFile(file, second);
    const size2 = Buffer.byteLength(second);
    const again = await expectOk(admin, ['doc', 'put', 'topo-demo', file]);
    const sha2 = /摘要 ([0-9a-f]{64})/.exec(again.out.join('\n'))![1];
    assert.notEqual(sha2, sha1, 'a replacement moves the pointer');
    const same = await expectOk(admin, ['doc', 'put', 'topo-demo', file]);
    assert.match(same.out.join('\n'), /已经是这份/);
    assert.deepEqual((await expectOk(admin, ['doc', 'show', 'topo-demo'])).out, [`topo-demo\t${sha2}\t${size2} 字节`]);

    const missing = await admin.run(['doc', 'show', 'no-such-doc']);
    assert.equal(missing.code, 1);
    assert.match(missing.text, /没有叫 no-such-doc 的命名文档/);

    const userToken = await userWithToken(admin, '甲');
    const env = { [OPERATOR_TOKEN_VARIABLE]: userToken };
    assert.deepEqual((await expectOk(admin, ['doc', 'list'], env)).out, ['还没有命名文档'], 'a non-admin lists as if none existed');
    const shownByUser = await admin.run(['doc', 'show', 'topo-demo'], env);
    assert.equal(shownByUser.code, 1);
    assert.match(shownByUser.text, /没有叫 topo-demo 的命名文档/, 'same answer as for a missing doc');
    const putByUser = await admin.run(['doc', 'put', 'other-doc', file], env);
    assert.equal(putByUser.code, 1);
    assert.match(putByUser.text, /没有叫 other-doc 的命名文档/);
    await withKit(admin, async (kit) => {
      const current = await kit.pointers.get('doc:other-doc');
      assert.equal(current, null, 'a non-admin put stored nothing');
    });

    const big = join(packRoot, 'big-doc.json');
    await writeFile(big, Buffer.alloc(2 * 1024 * 1024 + 1, 120));
    const over = await admin.run(['doc', 'put', 'topo-big', big]);
    assert.equal(over.code, 1);
    assert.match(over.text, /超过.*上限/);
    assert.equal((await admin.run(['doc', 'show', 'topo-big'])).code, 1, 'the oversize file was not stored');
    for (const bad of ['9bad', 'BAD']) {
      const refused = await admin.run(['doc', 'put', bad, file]);
      assert.equal(refused.code, 1, bad);
      assert.match(refused.text, /命名文档的名字/);
    }
    assert.equal((await admin.run(['doc'])).code, 2);
  });

  test('doc put refuses a file whose name gives no readable format and stores nothing, so a JSON document published under another ending is caught at publish time instead of at every start that binds it', async () => {
    const admin = await setup();
    const content = JSON.stringify({ schema: 'synthetic@1', items: [] });
    const asJson = join(packRoot, 'synthetic-profile.json');
    const asBin = join(packRoot, 'synthetic-profile.bin');
    await writeFile(asJson, content);
    await writeFile(asBin, content);
    const refused = await admin.run(['doc', 'put', 'synthetic-profile', asBin]);
    assert.equal(refused.code, 1);
    assert.match(refused.text, /命名文档 synthetic-profile 没有发布：文件名 synthetic-profile\.bin 的扩展名认不出格式，Hub 没有能读它的解析器/);
    assert.match(refused.text, /\.json/, 'the answer names the endings that work');
    assert.equal((await admin.run(['doc', 'show', 'synthetic-profile'])).code, 1, 'nothing was stored');
    await withKit(admin, async (kit) => assert.equal(await kit.pointers.get('doc:synthetic-profile'), null));
    const put = await expectOk(admin, ['doc', 'put', 'synthetic-profile', asJson]);
    assert.match(put.out.join('\n'), /^已发布命名文档 synthetic-profile（摘要 [0-9a-f]{64}，\d+ 字节）$/m);
  });
});

describe('help', () => {
  test('the help text lists the administrator commands', async () => {
    const admin = await setup({ initAdmin: false });
    const help = await expectOk(admin, ['help']);
    for (const name of ['pack', 'resource', 'secret', 'knowledge', 'init-admin', 'operator-token', 'doc']) assert.match(help.text, new RegExp(`\\n  ${name} `), name);
    assert.doesNotMatch(help.text, /这个装配模块没有注册它/, 'every reserved command is registered');
    assert.match(help.text, /operator-token\s+set   从标准输入读一个启用中的管理员的令牌/);
  });
});

test('R32 a fresh administrator command exposes noncanonical action diagnostics without body text',async t=>{
  const admin=await setup();const kit=await admin.kit();t.after(()=>kit.close());
  const {newId,recordDigest}=await import('../../records/api.ts');
  const owner=new Database(createPool({...loadServerConfig(admin.deployment.env).database,user:harness.postgres.config.user},2));t.after(()=>owner.end());
  const input={kind:'action' as const,schema:'action@1',provenance:'observed' as const,created_at:'2026-10-23T00:00:00.000Z',body:{private_message:'SYNTHETIC_PRIVATE_DIAGNOSTIC',value:1}};
  const digest=recordDigest(input),text='{ "value": 1, "private_message": "SYNTHETIC_PRIVATE_DIAGNOSTIC" }';
  await owner.query('INSERT INTO records(id,digest,kind,schema,provenance,created_at,body,size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[newId('rcd'),digest,input.kind,input.schema,input.provenance,input.created_at,text,Buffer.byteLength(text)]);
  const result=await admin.run(['records','verify','--kind','action']);assert.equal(result.code,0,result.text);
  assert.match(result.text,/正文不是规范写法/);assert.match(result.text,new RegExp(digest));assert.doesNotMatch(result.text,/SYNTHETIC_PRIVATE_DIAGNOSTIC/);
});

test('R34 records verify --shape reads the records of the changed kinds through the store, counts them and names the refused ones without any body text',async t=>{
  const admin=await setup();const kit=await admin.kit();t.after(()=>kit.close());
  const {newId,recordDigest,canonicalize}=await import('../../records/api.ts');
  const {readFileSync}=await import('node:fs');
  const fixtures=(JSON.parse(readFileSync(new URL('../../../tests/fixtures/legacy-vocabulary/contract-fixtures.old.json',import.meta.url),'utf8')) as {values:Record<string,any>}).values;
  const owner=new Database(createPool({...loadServerConfig(admin.deployment.env).database,user:harness.postgres.config.user},2));t.after(()=>owner.end());
  const SECRET='SYNTHETIC_PRIVATE_BODY_TEXT';
  const insert=async(kind:string,schema:string,body:unknown)=>{const created_at='2026-10-23T00:00:00.000Z',text=canonicalize(body),digest=recordDigest({kind,schema,provenance:'observed',created_at,body} as never);
    await owner.query('INSERT INTO records(id,digest,kind,schema,provenance,created_at,body,size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[newId('rcd'),digest,kind,schema,'observed',created_at,text,Buffer.byteLength(text)]);return digest;};
  const oldClaim={statement:{text:SECRET,verdict:'support'},qualifier:{nature:'fact',provenance:'projected',marks:[]},grounds:[],warrant:{producer:'function',id:'rule@1'},validity:{status:'valid',bound:[],premises:[]}};
  const resultDigest=await insert('validation_result','validation@1',fixtures.accepted);
  await insert('claim','claim@1',oldClaim);
  await insert('claim','claim@1',{...oldClaim,qualifier:{epistemic:'verified',provenance:'projected',marks:[]},statement:{text:SECRET,verdict:'pass'}});
  await insert('run','run@1',fixtures.hubRun);
  await insert('submission','submission@1',fixtures.submission);
  await insert('claim','knowledge-build@1',{build:'x'});
  await insert('result_summary','result-summary@1',{run:fixtures.accepted.run,result:resultDigest,submission:fixtures.accepted.submission,acceptance:'accepted',system_input:false,statistics:{result:'passed',pending:0,checks:[],blockers:[]},grounds:[],bound:[],unavailable_references:[]});
  const clean=await admin.run(['records','verify','--shape']);
  assert.equal(clean.code,0,clean.text);
  assert.match(clean.text,/^claim：读取 2；换算 1；已是现行 1；拒绝 0；另有 1 条是其他格式，不在核对范围$/m);
  assert.match(clean.text,/^validation_result：读取 1；换算 1；已是现行 0；拒绝 0$/m);
  assert.match(clean.text,/^run：读取 1；换算 1；已是现行 0；拒绝 0$/m);
  assert.match(clean.text,/^submission：读取 1；换算 1；已是现行 0；拒绝 0$/m);
  assert.match(clean.text,/^result_summary：读取 1；换算 1；已是现行 0；拒绝 0$/m,'a summary of the older shape is read by working the result out again');
  assert.match(clean.text,/形状核对通过/);assert.doesNotMatch(clean.text,new RegExp(SECRET));
  const before=(await owner.query<{n:number}>('SELECT count(*)::int AS n FROM records')).rows[0].n;
  const mixed=await insert('claim','claim@1',{...oldClaim,qualifier:{nature:'fact',epistemic:'verified',provenance:'projected',marks:[]}});
  const undecided=JSON.parse(JSON.stringify(fixtures.accepted));delete undecided.partitions.delivered[1].requirements[1].layers[0].reason;undecided.run='run_01jacd5z8q3w7v9h2k4m6n8p0q';
  const undecidedDigest=await insert('validation_result','validation@1',undecided);
  const refused=await admin.run(['records','verify','--shape']);
  assert.equal(refused.code,1,refused.text);
  assert.match(refused.text,/^claim：读取 3；换算 1；已是现行 1；拒绝 1/m);
  assert.match(refused.text,/^validation_result：读取 2；换算 1；已是现行 0；拒绝 1$/m);
  assert.match(refused.text,new RegExp('拒绝：记录 rcd_[0-9a-z]{26}；摘要 '+mixed+'；claim；'));
  assert.match(refused.text,new RegExp('拒绝：记录 rcd_[0-9a-z]{26}；摘要 '+undecidedDigest+'；validation_result；'));
  assert.match(refused.text,/形状核对没有通过：2 条记录读不成现行形状/);
  assert.doesNotMatch(refused.text,new RegExp(SECRET),'no body text');
  const onlyClaims=await admin.run(['records','verify','--shape','--kind','claim']);
  assert.equal(onlyClaims.code,1);assert.doesNotMatch(onlyClaims.text,/^validation_result：/m);
  const bad=await admin.run(['records','verify','--shape','--kind','tree_node']);
  assert.notEqual(bad.code,0);assert.match(bad.text,/--shape 只核对这些记录类型/);
  assert.equal((await owner.query<{n:number}>('SELECT count(*)::int AS n FROM records')).rows[0].n,before+2,'the check wrote no record');
  const plainVerify=await admin.run(['records','verify','--kind','claim']);assert.equal(plainVerify.code,1,'the digest check reads through the same store: the refused record is named there too');
});

test('R33 lease release honors the configured record byte limit atomically',async t=>{
  const admin=await setup({deployment:{extra:{CIRCLE_HUB_MAX_RECORD_BYTES:'65536'}}});
  const kit=await admin.kit();t.after(()=>kit.close());const db=new Database(createPool(loadServerConfig(admin.deployment.env).database,2));t.after(()=>db.end());
  const {newId}=await import('../../records/api.ts');const user=await kit.principals.findByName('根管理员');assert.ok(user);
  const leases=new LeaseService(db,{records:kit.store});const key='synthetic/r33';
  const acquired=await leases.acquire({keys:[key],prefix:'synthetic/',ttlSeconds:60,maxTtlSeconds:3600,holder:{user:user.id,run:newId('run')}});assert.equal(acquired.ok,true);
  const result=await admin.run(['lease','release',key,'--reason','合成限额原因'.repeat(10000)]);
  assert.notEqual(result.code,0);assert.equal((await leases.holderSnapshot([key]))[0].released,false);
});

let syntheticCredentialCounter=0;
function syntheticCredentialArgs(...items:string[]) {const index=++syntheticCredentialCounter;return items.flatMap(item=>['--credential',item+'=DEMO_'+item.toUpperCase()+'_'+index]);}
const namedResourceCache=new Map<string,Record<string,string>>();
async function nameOf(admin:Admin,id:string,item:string):Promise<string>{
 let names=namedResourceCache.get(id);
 if(!names){names=await withKit(admin,async kit=>{const config=await kit.authorizations.resourceConfig(id);assert.ok(config?.body.bound);const source=JSON.parse(Buffer.from((await kit.objects.get(config.body.bound))!).toString());return Object.fromEntries(Object.entries(source.credentials).map(([key,value])=>{assert.equal(typeof value,'string');const name=secretNameOf(value as string);assert.ok(name);return [key,name];}));});namedResourceCache.set(id,names);}
 assert.ok(names[item],'synthetic resource must explicitly name the requested credential');return names[item];
}
async function setArgs(admin:Admin,id:string,item:string):Promise<string[]>{const name=await nameOf(admin,id,item);return ['secret','set','--name',name,'--reason','DEMO_ROTATE',...(item==='username'?['--short',name]:[]),...(item==='password'?['--digest',name+'=sha512_base64']:[])];}
async function storedNamed(kit:RecordsKit,id:string,item:string):Promise<string|null>{
 const config=await kit.authorizations.resourceConfig(id);assert.ok(config?.body.bound);const source=JSON.parse(Buffer.from((await kit.objects.get(config.body.bound))!).toString());const name=secretNameOf(source.credentials[item]);assert.ok(name);
 return (await kit.vault.readSecret(name))?.value ?? null;
}
async function importResource(admin: Admin): Promise<string> {
  await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
  await expectOk(admin, ['pack', 'publish', packs.agile]);
  return addImportResource(admin);
}
function resourceIdFromAdded(added: RunResult): string {
  const id = /resource_added (res_[0-9a-z]{26})/.exec(added.text)?.[1];
  assert.ok(id, added.text);
  return id;
}
async function addImportResource(admin: Admin,environment:Environment='test',name='合成导入'): Promise<string> {
  const credArgs = syntheticCredentialArgs('username','password');
  const userName = credArgs[1].split('=')[1], passName = credArgs[3].split('=')[1];
  admin.stdin.push('reader', PASSWORD);
  await expectOk(admin, ['secret', 'set', '--name', userName, '--short', userName, '--reason', 'DEMO_PREPARE']);
  await expectOk(admin, ['secret', 'set', '--name', passName, '--digest', `${passName}=sha512_base64`, '--reason', 'DEMO_PREPARE']);
  const added = await expectOk(admin, ['resource', 'add', AGILE_PACK, '--name', name, '--environment', environment, '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', ...credArgs]);
  assert.doesNotMatch(added.out.join('\n'), /res_/);
  const id = resourceIdFromAdded(added);
  await expectOk(admin,['resource','assign',id,'--all']);
  return id;
}
async function importFile(admin: Admin, bytes: string | Uint8Array): Promise<string> {
  const path = join(admin.deployment.dataDir, 'synthetic.env');
  await writeFile(path, bytes, { mode: 0o600 }); return path;
}
const importArgs = async (admin:Admin,file:string,id:string) => {
 const user=await nameOf(admin,id,'username'),password=await nameOf(admin,id,'password');
 return ['secret','import','--env-file',file,'--key',`PORTAL_USER=${user}`,'--key',`PORTAL_PASSWORD=${password}`,'--digest',password+'=sha512_base64','--short',user,'--reason','DEMO_IMPORT'];
};

describe('secret import', () => {
  test('imports grouped credentials, hashes the password, shares a key across resources and supports dry run', async () => {
    const admin = await setup();
    await expectOk(admin, ['pack', 'grant-publish', '根管理员']);
    await expectOk(admin, ['pack', 'publish', packs.agile]);
    const idx = ++syntheticCredentialCounter;
    const u1 = `DEMO_USER_${idx}`, p1 = `DEMO_PASS_${idx}`, u2 = `DEMO_USER_${idx + 1}`, p2 = `DEMO_PASS_${idx + 1}`;
    syntheticCredentialCounter += 1;
    const unrelated = 'SyntheticUnrelatedValue47'; secrets.add(unrelated); secrets.add('reader');
    const file = await importFile(admin, `# --- synthetic ---\nPORTAL_USER = reader\nPORTAL_PASSWORD = "${PASSWORD}"\nUNRELATED = ${unrelated}\n`);
    const args = ['secret', 'import', '--env-file', file, '--key', `PORTAL_USER=${u1}`, '--key', `PORTAL_USER=${u2}`, '--key', `PORTAL_PASSWORD=${p1}`, '--key', `PORTAL_PASSWORD=${p2}`, '--digest', `${p1}=sha512_base64`, '--digest', `${p2}=sha512_base64`, '--short', u1, '--short', u2, '--reason', 'DEMO_IMPORT'];
    const dry = await expectOk(admin, [...args, '--dry-run']); assert.match(dry.text, /PORTAL_USER：找到，长度 6/);
    assert.deepEqual(await withKit(admin, (kit) => kit.vault.list()), []);
    const result = await expectOk(admin, args); assert.match(result.text, /Base64\(SHA-512\)/);
    const id = resourceIdFromAdded(await expectOk(admin, ['resource', 'add', AGILE_PACK, '--name', '合成导入', '--environment', 'test', '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', '--credential', `username=${u1}`, '--credential', `password=${p1}`]));
    const second = resourceIdFromAdded(await expectOk(admin, ['resource', 'add', AGILE_PACK, '--name', '合成导入二', '--environment', 'production', '--origin', `agile-oauth=${agile.origin}`, '--origin', `agile-api=${agile.origin}`, '--allow-plaintext', 'agile-oauth', '--allow-plaintext', 'agile-api', '--credential', `username=${u2}`, '--credential', `password=${p2}`]));
    await expectOk(admin, ['resource', 'assign', id, '--all']);
    await expectOk(admin, ['resource', 'assign', second, '--all']);
    await withKit(admin, async (kit) => {
      assert.equal(await storedNamed(kit,id,'password'), passwordDigest(PASSWORD));
      assert.equal(await storedNamed(kit,second,'username'), 'reader');
      for (const material of await kit.vault.recentSecrets()) assert.ok(!material.value.includes(unrelated));
      const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, log: (line) => admin.deployment.printed.push(line) });
      const by = (await kit.principals.findByName('根管理员'))!;
      assert.equal((await hub.connectors.executeRead(id, 'mindmap', { id: DOCUMENT }, { principal: by, purpose: '合成导入核对' })).ok, true);
    });
  });

  test('review 5: an invalid later resource value is refused before any credential is written', async () => {
    const admin = await setup();
    const u1 = 'DEMO_REV5_USER_1', p2 = 'DEMO_REV5_PASS_2';
    const bad = 'Synthetic\tInvalidValue85'; secrets.add(bad); secrets.add('reader');
    const file = await importFile(admin, `PORTAL_USER=reader\nBAD=${bad}`);
    const result = await admin.run(['secret', 'import', '--env-file', file, '--key', `PORTAL_USER=${u1}`, '--key', `BAD=${p2}`, '--reason', 'DEMO_IMPORT']);
    assert.equal(result.code, 1); assert.ok(!result.text.includes('已设置'));
    assert.deepEqual(await withKit(admin, (kit) => kit.vault.list()), []);
  });

  test('missing and commented keys write nothing, malformed files disclose no values or paths', async () => {
    const admin = await setup();
    const u = 'DEMO_MALFORMED_USER', p = 'DEMO_MALFORMED_PASS';
    const argsFor = (file: string) => ['secret', 'import', '--env-file', file, '--key', `PORTAL_USER=${u}`, '--key', `PORTAL_PASSWORD=${p}`, '--digest', `${p}=sha512_base64`, '--short', u, '--reason', 'DEMO_IMPORT'];
    const value = 'SyntheticMalformedValue58'; secrets.add(value); secrets.add(value.slice(0, 12));
    for (const bytes of [`PORTAL_USER=${value}\n# PORTAL_PASSWORD=${value}\n`, `PORTAL_USER=${value}\nPORTAL_USER=${value}\n`, `PORTAL_USER=${value}\0\n`, Buffer.from([0xff, 0xfe]), `PORTAL_USER=${value}\n${'x'.repeat(65536)}`]) {
      const file = await importFile(admin, bytes); const result = await admin.run(argsFor(file));
      assert.equal(result.code, 1); assert.ok(!result.text.includes(file)); assert.ok(!result.text.includes(value.slice(0, 12)));
      assert.deepEqual(await withKit(admin, (kit) => kit.vault.list()), []);
    }
    const emptyFile = await importFile(admin, `PORTAL_USER=\nPORTAL_PASSWORD=${value}`);
    const empty = await admin.run(argsFor(emptyFile));
    assert.equal(empty.code, 1); assert.match(empty.text, /PORTAL_USER：是空的/);
    assert.deepEqual(await withKit(admin, (kit) => kit.vault.list()), []);
    const linked = join(admin.deployment.dataDir, 'linked.env');
    await symlink(join(admin.deployment.dataDir, 'synthetic.env'), linked);
    for (const path of [admin.deployment.dataDir, linked]) {
      const refused = await admin.run(argsFor(path));
      assert.equal(refused.code, 1); assert.ok(!refused.text.includes(path));
    }
    const file = await importFile(admin, `PORTAL_USER=has:colon\nPORTAL_PASSWORD=${value}`); secrets.add('has:colon');
    assert.equal((await admin.run(['secret', 'import', '--env-file', file, '--basic', `PORTAL_USER:PORTAL_PASSWORD=${u}`, '--reason', 'DEMO_IMPORT'])).code, 1);
    assert.deepEqual(await withKit(admin, (kit) => kit.vault.list()), []);
  });

  test('authorization, vault and mapping syntax are checked before opening the environment file', async () => {
    const admin = await setup(); const missingFile = join(admin.deployment.dataDir, 'must-not-open');
    const u = 'DEMO_ORDER_USER', p = 'DEMO_ORDER_PASS';
    const baseArgs = ['secret', 'import', '--env-file', missingFile, '--key', `PORTAL_USER=${u}`, '--key', `PORTAL_PASSWORD=${p}`, '--digest', `${p}=sha512_base64`, '--short', u, '--reason', 'DEMO_IMPORT'];
    const duplicate = await admin.run([...baseArgs, '--key', `OTHER=${u}`]);
    assert.notEqual(duplicate.code, 0); assert.doesNotMatch(duplicate.text, /环境文件/);
    const user = await userWithToken(admin, '导入普通用户');
    assert.match((await admin.run(baseArgs, { [OPERATOR_TOKEN_VARIABLE]: user })).text, /管理员/);
    admin.tokens!.value = null;
    assert.match((await admin.run(baseArgs)).text, /没有找到/);
    const noKey = await setup({ deployment: { key: false } });
    assert.match((await noKey.run(baseArgs)).text, /主密钥不可用/);
    const dry = await noKey.run([...baseArgs, '--dry-run']);
    assert.match(dry.text, /环境文件/); assert.doesNotMatch(dry.text, /主密钥不可用/);
  });
});


describe('reimport after key loss', () => {
  // Decision 137: on macOS as on Linux the vault master key and the operator token are private files under the data root.
  for (const platform of [false, true] as const) test(platform ? 'platform key file loss recovers through key init --set-aside-vault, operator-token reissue and secret import without host tools' : 'file key loss requires a fresh vault before reimport', async () => {
    const directory = await mkdtemp(join(harness.scratch, 'key-loss-'));
    let root = '';
    let resetWithPlatform: (() => Promise<void>) | undefined;
    let stopPlatform: (() => Promise<void>) | undefined;
    const master = () => fileKeyStore({ root, service: DEFAULT_KEY_SERVICE, account: DEFAULT_KEY_ACCOUNT, item: VAULT_KEY_ITEM });
    const operator = () => fileKeyStore({ root, service: DEFAULT_KEY_SERVICE, account: 'operator-token', item: OPERATOR_TOKEN_ITEM });
    const provider = () => fileKeyProvider({ root, service: DEFAULT_KEY_SERVICE, account: DEFAULT_KEY_ACCOUNT });
    const tokens = () => fileOperatorTokens(root, DEFAULT_KEY_SERVICE);
    try {
      const admin = await setup(platform ? { deployment: { key: false, migrate: false }, initAdmin: false, keyProvider: provider, store: tokens } : {});
      root = admin.deployment.dataDir;
      if (platform) {
        const port = await freePort(), databasePort = socketPort();
        const env = { CIRCLE_HUB_DATA_DIR: admin.deployment.dataDir, CIRCLE_HUB_PORT: String(port), CIRCLE_HUB_DATABASE_PORT: String(databasePort) };
        // launchctl is answered here; any other host tool but PostgreSQL's (security included) is refused by the guard.
        const host = recordingRunner(call => {
          if (call.command === '/bin/launchctl') {
            assert.equal(call.args[0], 'print');
            return { code: 113, stdout: '', stderr: 'synthetic service stopped' };
          }
          return undefined;
        });
        const overrides = { platform: 'darwin' as const, runner: host.runner, home: directory, launchAgentsDir: join(directory, 'agents') };
        const context = createContext(env, overrides);
        stopPlatform = async () => { await postgresFor(context).stop(); };
        const platformRun = async (argv: string[]) => {
          const captured = captureIo(env, directory);
          assert.equal(await runPlatformCommand(argv, captured.io, overrides), 0, captured.err.join('\n'));
          admin.deployment.printed.push(...captured.out, ...captured.err);
          return captured;
        };
        await platformRun(['init', '--environment', 'test', '--port', String(port)]);
        await platformRun(['key', 'init']);
        Object.assign(admin.deployment.env, env, {
          CIRCLE_HUB_DATABASE_SOCKET_DIR: join(admin.deployment.dataDir, 'run'),
          CIRCLE_HUB_DATABASE_NAME: context.database.name,
          CIRCLE_HUB_DATABASE_USER: context.database.role,
        });
        const migrated = await admin.deployment.run(['serve', '--migrate-only'], { keyProvider: provider, ownerRole: context.user });
        assert.equal(migrated.code, 0, migrated.text);
        await expectOk(admin, ['init-admin', '根管理员']);
        resetWithPlatform = async () => {
          await platformRun(['service', 'stop']);
          const captured = await platformRun(['key', 'init', '--set-aside-vault']);
          assert.ok(captured.out.some(line => line.includes('原文件保留')));
          assert.ok((await readdir(join(admin.deployment.dataDir, 'set-aside'))).some(name => name.endsWith('-key-loss')));
          assert.deepEqual(await readdir(join(admin.deployment.dataDir, 'vault')), []);
          assert.equal((await master().status()).present, true);
        };
        assert.ok(host.calls.every(call => basename(call.command) !== 'security'), 'security never ran');
      }
      const id = await importResource(admin);
      const env = await importFile(admin, `PORTAL_USER=reader\nPORTAL_PASSWORD=${PASSWORD}\nUNUSED=SyntheticUnusedValue79`);
      secrets.add('reader'); secrets.add('SyntheticUnusedValue79');
      await expectOk(admin, await importArgs(admin,env,id));
      const loginsBefore = agile.logins;
      const read = async () => withKit(admin, async (kit) => {
        const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, log: (line) => admin.deployment.printed.push(line) });
        const by = (await kit.principals.findByName('根管理员'))!;
        assert.equal((await hub.connectors.executeRead(id, 'mindmap', { id: DOCUMENT }, { principal: by, purpose: '合成钥匙恢复核对' })).ok, true);
      });
      await read(); assert.equal(agile.logins, loginsBefore + 1);
      if (platform) {
        const bytes = await master().read(); secrets.add(Buffer.from(bytes).toString('hex')); bytes.fill(0);
        const operatorBytes = await operator().read();
        secrets.add(Buffer.from(operatorBytes).toString('hex')); secrets.add(Buffer.from(operatorBytes).toString('base64url')); operatorBytes.fill(0);
        // Both key files are lost (a reset data root's keys directory, another machine).
        await master().delete(); await operator().delete();
        const refused = await admin.run(await importArgs(admin,join(directory,'not-readable'),id));
        assert.equal(refused.code, 1); assert.match(refused.text, /operator-token reissue/);
        await resetWithPlatform!();
        await expectOk(admin, ['operator-token', 'reissue']);
        secrets.add((await tokens().read())!);
      } else {
        await rm(admin.deployment.key.path);
        const refused = await admin.run(await importArgs(admin,join(directory,'not-readable'),id));
        assert.equal(refused.code, 1); assert.match(refused.text, /主密钥不可用/); assert.match(refused.text, /set-aside/); assert.doesNotMatch(refused.text, /环境文件/);
        for(const step of ['operator-token reissue','secret import','最后起服务']) assert.ok(refused.text.includes(step),step);
        assert.ok(refused.text.indexOf('operator-token reissue') < refused.text.indexOf('secret import'), refused.text);
        assert.ok(refused.text.indexOf('secret import') < refused.text.indexOf('最后起服务'), refused.text);
        assert.equal((await admin.run(['resource', 'list'])).code, 0);
        const aside = join(admin.deployment.dataDir, 'set-aside');
        await mkdir(aside, { mode: 0o700 });
        await rename(join(admin.deployment.dataDir, 'vault'), join(aside, 'synthetic-key-loss'));
        await admin.deployment.key.initKey();
      }
      await expectOk(admin, await importArgs(admin,env,id));
      assert.equal(await withKit(admin, (kit) => storedNamed(kit,id,'password')), passwordDigest(PASSWORD));
      await read(); assert.equal(agile.logins, loginsBefore + 2);
      if (platform) {
        let listening: ListenInfo | undefined;
        let stop = () => {};
        const stopped = new Promise<void>(resolve => { stop = resolve; });
        const serving = admin.deployment.run(['serve'], {
          keyProvider: provider,
          operatorTokens: tokens,
          assembly: async () => ({ assemble: createAssembly({ requireOsIsolation }) }),
          stopSignal: () => stopped,
          onListening: info => { listening = info; },
        });
        try {
          for (let i = 0; i < 400 && !listening; i++) await new Promise(resolve => setTimeout(resolve, 25));
          assert.ok(listening, 'recovered Hub actually listens');
          assert.equal(listening.host, '127.0.0.1');
          const response = await fetch(listening.url + '/healthz');
          assert.equal(response.status, 200);
          assert.equal((await response.json() as { status: string }).status, 'ok');
        } finally {
          stop();
          const result = await serving;
          assert.equal(result.code, 0, result.text);
        }
      }
    } finally {
      await stopPlatform?.();
    }
  });
});

describe('resource read', () => {
  test('a read prints only declared names, outcome codes and artifact sizes and digests', async () => {
    const admin = await setup(); const id = await importResource(admin);
    const file = await importFile(admin, `PORTAL_USER=reader\nPORTAL_PASSWORD=${PASSWORD}`);
    await expectOk(admin, await importArgs(admin,file,id));
    const result = await expectOk(admin, ['resource', 'read', id, 'mindmap', DOCUMENT]);
    assert.match(result.text, /demo-agile@1\.0\.0\/mindmap：读取完成/);
    assert.match(result.text, /产物 original [0-9a-f]{64} [0-9]+ 字节/); assert.match(result.text, /读清单 [0-9a-f]{64}/);
    assert.ok(!result.text.includes(DOCUMENT));
    // All response strings of at least eight characters must stay out of command output.
    const kit = await admin.kit();
    try {
      const originals = await kit.store.list<SourceArtifactBody>({ kind: 'source_artifact', limit: 100 });
      for (const original of originals.items) {
        const bytes = await kit.artifacts.trustedBytes(original.body.sha256); if (!bytes) continue;
        let value: unknown; try { value = JSON.parse(Buffer.from(bytes).toString()); } catch { continue; }
        const walk = (v: unknown): void => { if (typeof v === 'string' && v.length >= 8 && !/^[0-9a-f]{64}$/.test(v)) assert.ok(!result.text.includes(v)); else if (v && typeof v === 'object') for (const child of Object.values(v)) walk(child); }; walk(value);
      }
    } finally { await kit.close(); }
    const badRead = await admin.run(['resource', 'read', id, 'undeclared', DOCUMENT]); assert.equal(badRead.code, 1); assert.ok(!badRead.text.includes(DOCUMENT));
    const absent = await admin.run(['resource', 'read', 'res_00000000000000000000000000', 'mindmap', DOCUMENT]); assert.equal(absent.code, 1);
    const user = await userWithToken(admin, '冒烟普通用户'); assert.equal((await admin.run(['resource', 'read', id, 'mindmap', DOCUMENT], { [OPERATOR_TOKEN_VARIABLE]: user })).code, 1);
    const missing = await admin.run(['resource', 'read', id, 'mindmap', 'synthetic-missing-document']);
    // A permitted digest can contain 404: verify the complete declared output instead of scanning digest digits as body text.
    assert.equal(missing.code, 1); assert.match(missing.text, /^demo-agile@1\.0\.0\/mindmap：失败（[A-Z_]+）\n读清单 [0-9a-f]{64}$/);
    admin.stdin.push(WRONG_PASSWORD); await expectOk(admin, await setArgs(admin,id,'password'));
    const login = await admin.run(['resource', 'read', id, 'mindmap', DOCUMENT]);
    assert.equal(login.code, 1); assert.match(login.text, /失败（[A-Z_]+）/); assert.ok(!login.text.includes(DOCUMENT));
  });
});


test('review 1: resource read exposes connector diagnostics only with the explicit events flag', async () => {
  const admin = await setup(); const id = await importResource(admin);
  const file = await importFile(admin, `PORTAL_USER=reader\nPORTAL_PASSWORD=${PASSWORD}`);
  await expectOk(admin, await importArgs(admin,file,id));
  const quiet = await expectOk(admin, ['resource', 'read', id, 'mindmap', DOCUMENT]);
  assert.ok(!quiet.err.some(line => line.includes('read_ok')));
  const events = await expectOk(admin, ['resource', 'read', id, 'mindmap', DOCUMENT, '--events']);
  assert.ok(events.err.some(line => line.includes('read_ok')));
  const failure = await admin.run(['resource', 'read', id, 'mindmap', 'synthetic-missing', '--events']);
  assert.equal(failure.code, 1); assert.ok(failure.err.some(line => line.includes('read_failed')));
});


test('review 5: dry-run and real import validate every value before the first write', async () => {
  const admin = await setup();
  const u1 = 'DEMO_REV5_USER_A', p2 = 'DEMO_REV5_PASS_B';
  for (const value of ['SensitiveCtlPrivate95\tValue', 'X'.repeat(4097)]) {
    secrets.add(value); secrets.add(value.slice(0, 12));
    const file = await importFile(admin, `PORTAL_USER=reader\nBAD=${value}`);
    const args = ['secret', 'import', '--env-file', file, '--key', `PORTAL_USER=${u1}`, '--key', `BAD=${p2}`, '--reason', 'DEMO_IMPORT'];
    for (const suffix of [['--dry-run'], []]) {
      const result = await admin.run([...args, ...suffix]); assert.equal(result.code, 1); assert.match(result.text, /BAD/);
      assert.deepEqual(await withKit(admin, kit => kit.vault.list()), []);
    }
  }
  const id = await importResource(admin);
  await withKit(admin, async kit => {
    const hub = await assembleHub(loadServerConfig(admin.deployment.env), kit, { requireOsIsolation, log: line => admin.deployment.printed.push(line) });
    const by = (await kit.principals.findByName('根管理员'))!;
    for (const value of ['SensitiveCtlPrivate95\tValue', 'X'.repeat(4097)]) {
      await assert.rejects(setSyntheticCredentials(kit, hub.connectors, by, id, { password: value }));
    }
  });
  const valid = 'V'.repeat(4096); secrets.add(valid);
  const file = await importFile(admin, `PORTAL_USER=${valid}`);
  const userSecret = await nameOf(admin, id, 'username');
  const args = ['secret', 'import', '--env-file', file, '--key', `PORTAL_USER=${userSecret}`, '--reason', 'DEMO_IMPORT'];
  await expectOk(admin, [...args, '--dry-run']); await expectOk(admin, args);
  assert.equal((await withKit(admin, kit => storedNamed(kit, id, 'username')))?.length, 4096);
});


test('review 6: missing and empty keys refuse explicitly with corrective hints and no writes', async () => {
  const admin = await setup();
  const args = (file: string) => ['secret', 'import', '--env-file', file, '--key', 'PORTAL_USER=DEMO_REV6_U', '--key', 'PORTAL_PASSWORD=DEMO_REV6_P', '--digest', 'DEMO_REV6_P=sha512_base64', '--short', 'DEMO_REV6_U', '--reason', 'DEMO_IMPORT'];
  for (const body of [`PORTAL_USER=reader`, `PORTAL_USER=\nPORTAL_PASSWORD=${PASSWORD}`]) {
    const file = await importFile(admin, body); const result = await admin.run(args(file));
    assert.equal(result.code, 1); assert.match(result.text, /未写入任何密钥/); assert.match(result.text, /--dry-run/);
    assert.deepEqual(await withKit(admin, kit => kit.vault.list()), []);
    if (body.includes('PORTAL_USER=\n')) assert.match(result.text, /PORTAL_USER：是空的/);
  }
});


test('ordinary key import sets an independent vault name without a deployment consumer', async () => {
  const admin=await setup();
  const value='SyntheticIndependentVaultValue93';secrets.add(value);
  const file=await importFile(admin,'USER='+value);
  const result=await expectOk(admin,['secret','import','--env-file',file,'--key','USER=DEMO_UNREFERENCED','--reason','DEMO_IMPORT']);
  assert.ok(!result.text.includes(value));assert.ok(!result.text.includes(file));
  await withKit(admin,async kit=>{
    assert.deepEqual(await (await import('../variables.ts')).deploymentDefinitions(kit),[]);
    assert.equal((await kit.vault.readSecret('DEMO_UNREFERENCED'))?.value,value);
    const metadata=await kit.vault.secretMetadata('DEMO_UNREFERENCED');
    assert.equal(metadata?.version,1);
  });
});

test('Basic import validates encoding and sends the declared static Authorization header without echoing values', async () => {
  const admin = await setup();
  await expectOk(admin,['pack','grant-publish','根管理员']);
  const username = 'SyntheticBasicUser'; const password = 'SyntheticBasicPassword92';
  const header = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  for (const value of [username, password, header, header.slice(6)]) secrets.add(value);
  const stub = await startStub((request) => {
    assert.equal(request.headers.authorization, header);
    return { headers: { 'content-type': 'text/plain' }, body: 'synthetic read response' };
  });
  try {
    const profile = {
      schema: 'system@1', title: '合成头值认证', roles: [{ name: 'repository' }],
      auth: { kind: 'static_header', header: { name: 'Authorization', scheme: 'raw' }, roles: ['repository'], credential: 'authorization' },
      routes: [{ id: 'document', role: 'repository', method: 'GET', path: '/{id}',
        params: { id: { type: 'string', maxLength: 40, pattern: '^[a-z0-9-]+$' } }, response: 'text', max_bytes: 4096, read: true }],
      reads: [{ name: 'document', external: 'synthetic-repo:document', request: { route: 'document', params: { id: '{id}' } } }],
    };
    const pack = await writePack(join(packRoot, 'synthetic-basic'), { id: 'demo-basic', version: '1.0.0', kind: 'system',
      title: '合成头值认证', description: '合成只读认证核对', files: { 'system.json': profile } });
    await expectOk(admin, ['pack', 'publish', pack.dir]);
    const authSecret = 'DEMO_BASIC_AUTH_1';
    const args = (file: string) => ['secret', 'import', '--env-file', file, '--basic', `USER:PASS=${authSecret}`, '--reason', 'DEMO_IMPORT'];
    const colonFile = await importFile(admin, `USER=has:colon\nPASS=${password}`); secrets.add('has:colon');
    const colon = await admin.run(args(colonFile)); assert.equal(colon.code, 1); assert.match(colon.text, /用户名含冒号/);
    assert.deepEqual(await withKit(admin, kit => kit.vault.list()), []);
    const file = await importFile(admin, `USER=${username}\nPASS=${password}`);
    await expectOk(admin, [...args(file), '--dry-run']);
    assert.deepEqual(await withKit(admin, kit => kit.vault.list()), []);
    await expectOk(admin, args(file));
    const added = await expectOk(admin, ['resource', 'add', 'demo-basic', '--name', '合成认证', '--environment', 'test',
      '--origin', `repository=${stub.origin}`, '--allow-plaintext', 'repository', '--credential', `authorization=${authSecret}`]);
    assert.doesNotMatch(added.out.join('\n'), /res_/);
    const id = resourceIdFromAdded(added);
    await expectOk(admin,['resource','assign',id,'--all']);
    assert.equal(await withKit(admin, kit => storedNamed(kit,id,'authorization')), header);
    await expectOk(admin, ['resource', 'read', id, 'document', 'synthetic-file', '--events']);
    assert.equal(stub.requests.length, 2, 'one reachability probe during add verification and one read');
  } finally { await stub.close(); }
});

test('c3 Secrets documentation follows the supported irreversible key loss procedure',async()=>{
 const text=await readFile(new URL('./README.md',import.meta.url),'utf8');
 const procedure=text.slice(text.indexOf('- **Irrecoverable key loss**'),text.indexOf('- **Login state.**'));
 const steps=['stop the service','circle-hub key init --set-aside-vault','circle-hub operator-token reissue','secret import','start the service'];
 let previous=-1;for(const step of steps){const at=procedure.indexOf(step,previous+1);assert.ok(at>previous,step);previous=at;}
 assert.match(procedure,/loaded service/);assert.match(procedure,/configured port/);assert.match(procedure,/present key/);assert.match(procedure,/Plain `key init` refuses a nonempty vault/);
 assert.ok(!text.includes('the advice is always to restore'));
});

test('pack publish forwards repeated explicit answer-request flags without touching the real key files',async()=>{
  const admin=await setup();
  await expectOk(admin,['pack','grant-publish','根管理员']);
  await expectOk(admin,['pack','publish',packs.review]);
  const requestIds=await withKit(admin,async kit=>{
    const {createRequestService}=await import('../../requests/api.ts');
    const owner=(await kit.principals.findByName('根管理员'))!;
    const version=(await kit.store.list<{digest:string}>({kind:'pack_version',limit:10})).items[0];
    const requests=createRequestService(kit);
    return Promise.all(['合成缺口甲','合成缺口乙'].map(missing=>requests.write({pack_digest:version.body.digest,kind:'repair',audience:owner.id,due:'2026-10-26T00:00:00.000Z',missing,next_action:'发布修复版本',source:version.digest,code:'check_error'}))).then(records=>records.map(r=>r.digest));
  });
  const dir=(await writePack(join(packRoot,'explicit-answer'),reviewPack('1.0.1'))).dir;
  const answer=await expectOk(admin,['pack','publish',dir,'--answer-request',requestIds[0],'--answer-request',requestIds[1]]);
  assert.match(answer.text,/请求作答.*2 个指定请求/);
  await withKit(admin,async kit=>{const {createRequestService}=await import('../../requests/api.ts');for(const id of requestIds)assert.ok((await createRequestService(kit).inspect(id))?.answered_by);});
});

test('administrator listings mask deleted owners, assignees, lease principals and share subjects but retain their ids',async t=>{
 const admin=await setup(),name='合成已删除命令成员',token=await userWithToken(admin,name),kit=await admin.kit();t.after(()=>kit.close());
 const actor=(await kit.principals.findByName('根管理员'))!,member=(await kit.principals.findByName(name))!;
 await kit.principals.setRole(actor,member.id,'admin');
 await expectOk(admin,['pack','grant-publish',member.id]);await expectOk(admin,['pack','publish',packs.review],{[OPERATOR_TOKEN_VARIABLE]:token});await expectOk(admin,['pack','assign',member.id,REVIEW_PACK]);
 const {newId}=await import('../../records/api.ts'),{randomUUID}=await import('node:crypto'),db=new Database(createPool(loadServerConfig(admin.deployment.env).database,2));t.after(()=>db.end());
 const leases=new LeaseService(db,{records:kit.store});assert.ok((await leases.register({prefix:'synthetic/deleted/',declaredPrefix:'synthetic/',owner:member.id,by:actor.id,reason:'合成删除身份回归',admin:true})).ok);assert.ok((await leases.acquire({keys:['synthetic/deleted/held'],prefix:'synthetic/',holder:{user:member.id,run:newId('run')}})).ok);
 await kit.authorizations.share(actor,newId('run'),[member.id],'合成分享身份回归');
 const api=kit.memberDeletions!,preview=await api.preview(actor,member.id),intent=await api.prepare(actor,{...preview,operation_id:randomUUID()});await api.finish(actor,member.id,intent.operation_id);
 const expected=uiLabelOf('account_display_name','deleted_member')+'（'+member.id+'）';
 // Per agy-1127-goal.md Step 14 (14-4), member deletion automatically transfers owned team packs to the earliest
 // active administrator (`actor`), while deleted-member identity masking remains enforced in lease/share/revocation
 // views (here `openRecords` alone leaves leases unwired so lease list still masks the deleted holder/owner).
 const packsListed=await expectOk(admin,['pack','list']);assert.ok(packsListed.text.includes('所有者 '+actor.name),packsListed.text);assert.ok(packsListed.text.includes('分配给 无'),packsListed.text);assert.ok(!(await kit.authorizations.usersOf(REVIEW_PACK)).includes(member.id));
 for(const command of [['lease','list'],['share','list']]){const listed=await expectOk(admin,command);assert.ok(listed.text.includes(expected),listed.text);assert.ok(!listed.text.includes(name),listed.text);}
 assert.ok(!packsListed.text.includes(name));assert.equal((await kit.principals.get(member.id))?.name,name);
 const changed=await expectOk(admin,['pack','revoke-publish',member.id]);assert.ok(changed.text.includes(uiLabelOf('account_display_name','deleted_member'))&&changed.text.includes(member.id));assert.ok(!changed.text.includes(name),changed.text);
 const assignments=()=>kit.authorizations.history({permission:'assign',subject:member.id,object:REVIEW_PACK});
 const before=(await assignments()).items.map(record=>record.digest);
 const refused=await admin.run(['pack','unassign',member.id,REVIEW_PACK]);
 assert.equal(refused.code,1);assert.equal(refused.text,'错误：分配对象不存在或未启用');
 assert.deepEqual((await assignments()).items.map(record=>record.digest),before,'a deleted subject cannot append another assignment decision');
 assert.ok(!refused.text.includes(name));
});

test('lease release refuses an unfinished dispatch job before changing the row',async t=>{
  const admin=await setup();const kit=await admin.kit();t.after(()=>kit.close());
  const user=(await kit.principals.findByName('根管理员'))!;
  const db=new Database(createPool(loadServerConfig(admin.deployment.env).database,2));t.after(()=>db.end());
  const leases=new LeaseService(db,{records:kit.store});const key='synthetic/pending-release/k';
  const {newId,sha256Hex}=await import('../../records/api.ts');
  assert.ok((await leases.acquire({keys:[key],prefix:'synthetic/',holder:{user:user.id,run:newId('run')}})).ok);
  const time=new Date().toISOString();const job='synthetic-pending-release';
  await kit.store.put({kind:'action',schema:'action@1',provenance:'observed',created_at:time,
    body:{action:'validate',run:null,item:null,inputs:[],component:'dispatch@1',lease:null,started_at:time,ended_at:time,result:'completed',error_code:null,acceptance:null,codes:[],detail:{job,phase:'reservation',binding:{job,initiated_by:user.id,user:user.id,executor:'synthetic',executor_digest:'a'.repeat(64),target_key:'synthetic',input:null,resources:[key]}}},
    index:[{key:'dispatch.resource',value:sha256Hex(key)},{key:'dispatch.job',value:job}]});
  const refused=await admin.run(['lease','release',key,'--reason','合成处置']);
  assert.equal(refused.code,1,refused.text);
  assert.match(refused.text,/还没有终态/);assert.match(refused.text,/job dispose/);
  assert.equal((await leases.holders([key]))[0]!.released,false);
});

test('lease ownership commands audit reassignment and list owner, holder and run without internal identities',async t=>{
  const admin=await setup();
  const {stage}=await import('../../../packs/workflow/test-bed/pack-files.ts');
  const directory=await mkdtemp(join(tmpdir(),'ownership-cli-pack-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  await stage(directory);
  await expectOk(admin,['pack','grant-publish','根管理员']);await expectOk(admin,['pack','publish',directory]);
  await expectOk(admin,['user','create','合成主人']);await expectOk(admin,['user','create','合成后继主人']);
  const kit=await admin.kit();t.after(()=>kit.close());
  const owner=(await kit.principals.findByName('合成主人'))!;
  const next=(await kit.principals.findByName('合成后继主人'))!;
  await expectOk(admin,['lease','register','bed/sample/','--owner',owner.name,'--reason','合成登记']);
  const db=new Database(createPool(loadServerConfig(admin.deployment.env).database,2));t.after(()=>db.end());
  const leases=new LeaseService(db,{records:kit.store});const key='bed/sample/client';
  const {newId}=await import('../../records/api.ts');const run=newId('run');
  assert.ok((await leases.acquire({keys:[key],prefix:'bed/',holder:{user:next.id,run}})).ok);
  const listed=await expectOk(admin,['lease','list']);
  assert.ok(listed.text.includes(owner.name)&&listed.text.includes(next.name)&&listed.text.includes(run),listed.text);
  assert.ok(!listed.text.includes('lse_')&&!listed.text.includes('fencing'));
  await expectOk(admin,['lease','register','bed/sample/','--owner',next.id,'--reason','合成归属更正']);
  assert.equal((await leases.registrations('bed/'))[0]!.owner,next.id);
  const busy=await admin.run(['lease','unregister','bed/sample/','--reason','合成注销']);
  assert.equal(busy.code,1);assert.match(busy.text,/先强制释放，或等它释放/);
  await expectOk(admin,['lease','release',key,'--reason','合成主人要求收回']);
  await expectOk(admin,['lease','unregister','bed/sample/','--reason','合成注销']);
  assert.deepEqual(await leases.registrations('bed/'),[]);
  const actions=await leases.actionLog('bed/');
  assert.ok(actions.some(row=>row.op==='register'&&row.owner===next.id&&row.previous_owner===owner.id&&row.reason==='合成归属更正'));
  assert.ok(actions.some(row=>row.op==='unregister'&&row.owner===next.id));
  assert.equal((await admin.run(['lease','register','bed/sample/','--owner',next.id])).code,2);
});

test('lease list says which owners were never given the executor that covers their prefix, and stops saying it once they are', async t => {
  const admin = await setup();
  const { stage } = await import('../../../packs/workflow/test-bed/pack-files.ts');
  const directory = await mkdtemp(join(tmpdir(), 'ownership-report-pack-')); t.after(() => rm(directory, { recursive: true, force: true }));
  await stage(directory);
  await expectOk(admin, ['pack', 'grant-publish', '根管理员']); await expectOk(admin, ['pack', 'publish', directory]);
  await expectOk(admin, ['user', 'create', '合成登记主人']);
  const kit = await admin.kit(); t.after(() => kit.close());
  const root = (await kit.principals.findByName('根管理员'))!;
  const owner = (await kit.principals.findByName('合成登记主人'))!;
  const { ExecutorRegistry } = await import('../../dispatch/api.ts');
  const { definition } = await import('../../dispatch/testing/definition.ts');
  const executor = await new ExecutorRegistry(kit).add(root, { ...definition('http://127.0.0.1:1/mcp'), target: 'sample', resources: ['bed/sample/client'] });
  await expectOk(admin, ['lease', 'register', 'bed/sample/', '--owner', owner.name, '--reason', '合成登记']);
  const before = await expectOk(admin, ['lease', 'list']);
  const notes = before.out.filter((line) => line.startsWith('注意：'));
  assert.equal(notes.length, 1, before.text);
  assert.ok(notes[0]!.includes('bed/sample/') && notes[0]!.includes(owner.name) && notes[0]!.includes(executor.id), notes[0]);
  assert.match(notes[0]!, /executor assign/);
  assert.match(notes[0]!, /lease unregister bed\/sample\//);
  assert.ok(before.out.filter((line) => !line.startsWith('注意：')).every((line) => line.split('\t').length >= 3), 'the rows keep their columns');
  await kit.authorizations.assignResource(root, executor.id, owner.id);
  const after = await expectOk(admin, ['lease', 'list']);
  assert.deepEqual(after.out.filter((line) => line.startsWith('注意：')), [], after.text);
});

test('administrator sharing commands cover users package audiences policy listing and withdrawals', async t => {
  const admin = await setup();
  await expectOk(admin,['pack','grant-publish','根管理员']); await expectOk(admin,['pack','publish',packs.review]);
  const token = await userWithToken(admin,'合成分享读者');
  await expectOk(admin,['pack','assign','合成分享读者',REVIEW_PACK]);
  const kit = await admin.kit(); t.after(()=>kit.close());
  const {RunRecord} = await import('../../../contracts/src/run.ts');
  const {newId,productionShareKey} = await import('../../records/api.ts');
  const owner = (await kit.principals.findByName('根管理员'))!;
  const reader = (await kit.principals.findByName('合成分享读者'))!;
  const run = newId('run');
  const body = RunRecord.parse({run,pack:REVIEW_PACK+'@1.0.0',pack_digest:'a'.repeat(64),target_basis:[],sources:[],requirements:[],items:[],instructions:'合成说明',instructions_digest:'b'.repeat(64),started_at:'2026-10-24T00:00:00Z',runner:owner.id,host:'local_circle',trigger:'session',parameters:{},session:'synthetic-session',client_key:'synthetic-key',request_digest:'c'.repeat(64),client_key_expires_at:'2026-10-25T00:00:00Z'});
  await kit.store.put({kind:'run',schema:'run@1',provenance:'observed',body,index:[{key:'runs.id',value:run}]});
  await expectOk(admin,['share','run',run,'--users',reader.name,'--reason','合成只读分享']);
  assert.equal(await kit.authorizations.isSharedWith(reader.id,run),true);
  assert.match((await expectOk(admin,['share','list','--object',run])).text,new RegExp(run));
  await expectOk(admin,['unshare','run',run,'--user',reader.name]);
  assert.equal(await kit.authorizations.isSharedWith(reader.id,run),false);
  await expectOk(admin,['share','run',run,'--pack-users']);
  assert.equal(await kit.authorizations.isSharedWith(reader.id,run),true);
  await expectOk(admin,['unshare','run',run,'--pack-users']);
  assert.equal(await kit.authorizations.isSharedWith(reader.id,run),false);
  await expectOk(admin,['share','production',REVIEW_PACK]);
  assert.equal(await kit.authorizations.isSharedWith(reader.id,productionShareKey(REVIEW_PACK)),true);
  await expectOk(admin,['unshare','production',REVIEW_PACK]);
  assert.equal(await kit.authorizations.isSharedWith(reader.id,productionShareKey(REVIEW_PACK)),false);
  for(const args of [['share','list'],['share','run',run,'--pack-users'],['unshare','run',run,'--pack-users'],['share','production',REVIEW_PACK],['unshare','production',REVIEW_PACK]]) assert.equal((await admin.run(args,{[OPERATOR_TOKEN_VARIABLE]:token})).code,1);
  const missing = await admin.run(['share','run','run_'+'1'.repeat(26),'--pack-users']); assert.equal(missing.code,1); assert.match(missing.text,/对你不可用/);
});

test('pack shapes lists only unruled identities and refuses nonadministrators',async()=>{
 const admin=await setup();
 assert.deepEqual((await expectOk(admin,['pack','shapes','synthetic'])).out,['没有未裁定的形状']);
 const kit=await admin.kit();
 try {
  const fixtures=await import('../../../contracts/src/fixtures.ts');
  await kit.store.put({kind:'validation_result',schema:'validation@1',provenance:'projected',body:{...fixtures.accepted,locks:{pack:'synthetic@10.6.0',pack_digest:fixtures.H},cross_item:[{...fixtures.judgment,qualifier:{...fixtures.judgment.qualifier,marks:['decision_shape_unruled']},statement:{text:'合成形状',data:{requirement:'r',interpreter:'future@1'}}}]}});
 } finally {await kit.close();}
 const listed=await expectOk(admin,['pack','shapes','synthetic']);
 assert.match(listed.text,/r\tfuture@1\t1\trun_/);
 assert.doesNotMatch(listed.text,/合成形状/);
 const token=await userWithToken(admin,'普通读者');
 const denied=await admin.run(['pack','shapes','synthetic'],{[OPERATOR_TOKEN_VARIABLE]:token});
 assert.equal(denied.code,1);assert.match(denied.text,/管理员/);
});

// The masking dictionary (B02 R[11], decision 159): listed, set, tried on a sample and removed from the command line.
test('mask: an administrator sets, lists, tries and removes rules; a sample\'s matched values are never printed', async () => {
  const admin = await setup();
  const SECRET = 'synthetic-pass-20261112';
  assert.deepEqual((await expectOk(admin, ['mask', 'list'])).out, ['遮盖字典里没有规则：业务系统的应答原样保存']);
  const sample = join(admin.deployment.dataDir, 'synthetic-sample.txt');
  await writeFile(sample, `第一行没有口令\nlogin password=${SECRET} 结束\n第三行 PASSWORD=${SECRET}\n`);
  // A draft is tried before it is set: the counts and the replaced lines, never the value.
  const draft = await expectOk(admin, ['mask', 'test', '--pattern', 'password=(?<secret>\\S+)', '--label', '密码', '--file', sample]);
  assert.match(draft.out[0], /^样本 \d+ 字节，1 条规则，替换 1 处，用时 .+ 毫秒$/);
  assert.deepEqual(draft.out.slice(1), ['  draft：1 处', '替换后的行：', '  2: login password=[密码已遮盖 *****] 结束']);
  assert.ok(!draft.text.includes(SECRET));
  const set = await expectOk(admin, ['mask', 'set', 'device-password', '--label', '密码', '--pattern', 'password=(?<secret>\\S+)', '--ignore-case', '--reason', '合成设备口令不进知识']);
  assert.deepEqual(set.out, ['已添加遮盖规则 device-password  [密码已遮盖 *****]  /password=(?<secret>\\S+)/i（只替换 secret 分组）', '现在共 1 条规则；之后读到的业务系统应答按新规则替换，已经保存的内容不改写']);
  const pattern = join(admin.deployment.dataDir, 'synthetic-pattern.txt');
  await writeFile(pattern, 'sk-[a-z0-9]{12}\n');
  assert.match((await expectOk(admin, ['mask', 'set', 'api-key', '--label', '密钥', '--pattern-file', pattern, '--reason', '合成密钥规则'])).out[0], /^已添加遮盖规则 api-key  \[密钥已遮盖 \*\*\*\*\*\]  \/sk-\[a-z0-9\]\{12\}\/$/);
  assert.match((await expectOk(admin, ['mask', 'set', 'api-key', '--label', '接口密钥', '--pattern-file', pattern, '--reason', '合成改标签'])).out[0], /^已更新遮盖规则 api-key  \[接口密钥已遮盖/);
  const listed = await expectOk(admin, ['mask', 'list']);
  assert.equal(listed.out.length, 3); assert.match(listed.out[0], /^遮盖字典 2 条规则/);
  const json = JSON.parse((await expectOk(admin, ['mask', 'list', '--json'])).out[0]);
  assert.deepEqual(json.rules.map((rule: { name: string }) => rule.name), ['device-password', 'api-key']); assert.match(json.dictionary, /^[0-9a-f]{64}$/);
  // The rules in force on the sample: case is ignored now, so both lines are replaced.
  const all = await expectOk(admin, ['mask', 'test', '--all', '--file', sample]);
  assert.deepEqual(all.out.slice(1), ['  device-password：2 处', '替换后的行：', '  2: login password=[密码已遮盖 *****] 结束', '  3: 第三行 PASSWORD=[密码已遮盖 *****]']);
  assert.ok(!all.text.includes(SECRET));
  assert.deepEqual((await expectOk(admin, ['mask', 'test', 'api-key', '--file', sample])).out.slice(1), []);
  // What is refused, and how.
  for (const [argv, message] of [
    [['mask', 'set', 'runaway', '--label', '密码', '--pattern', '(a+)+$', '--reason', '合成'], /过慢/],
    [['mask', 'set', 'Bad', '--label', '密码', '--pattern', 'x', '--reason', '合成'], /规则名/],
    [['mask', 'set', 'no-reason', '--label', '密码', '--pattern', 'x'], /用法：circle-hub mask/],
    [['mask', 'set', 'both', '--label', '密码', '--pattern', 'x', '--pattern-file', pattern, '--reason', '合成'], /用法：circle-hub mask/],
    [['mask', 'remove', 'absent', '--reason', '合成'], /没有名为 absent 的规则/],
    [['mask', 'test', 'absent', '--file', sample], /没有名为 absent 的规则/],
    [['mask', 'test', '--all'], /用法：circle-hub mask/],
    [['mask', 'unknown'], /用法：circle-hub mask/],
  ] as const) { const refused = await admin.run([...argv]); assert.equal(refused.code, /用法/.test(message.source) ? 2 : 1, argv.join(' ')); assert.match(refused.text, message, argv.join(' ')); }
  assert.deepEqual((await expectOk(admin, ['mask', 'remove', 'device-password', '--reason', '合成规则不再需要'])).out, ['已删除遮盖规则 device-password；现在共 1 条规则。已经按它替换过的内容不恢复']);
  // Only an administrator: a member's token reads nothing of the dictionary.
  const token = await userWithToken(admin, '普通读者');
  for (const argv of [['mask', 'list'], ['mask', 'set', 'x', '--label', '密码', '--pattern', 'x', '--reason', '合成']]) { const denied = await admin.run(argv, { [OPERATOR_TOKEN_VARIABLE]: token }); assert.equal(denied.code, 1); assert.match(denied.text, /管理员/); }
});
