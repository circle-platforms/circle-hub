import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorRegistry } from '../dispatch/api.ts';
import type { Principal } from '../records/api.ts';
import type { OpenedPack, PackRegistry } from '../runs/api.ts';
import { ConnectorError, type ResourceAdmin } from '../connectors/api.ts';
import { followDependencies, followSkill, followSystem, followWorkflow, warrantFollow } from './publication-follow.ts';

const BY = { id: 'usr_01aaaaaaaaaaaaaaaaaaaaaaaa' } as unknown as Principal;
const CHECKS = new Set(['sheet_verified', 'dispatch_policy']);
const proof = (warrant: string, pack = 'demo-check') => ({ package: pack, warrant_id: warrant });

test('an executor follows a published version when it names an older version of a check that version still has and has registered every document the version binds to it', () => {
  assert.deepEqual(warrantFollow(proof('demo-check.sheet_verified@0.9.0'), undefined, 'demo-check', '1.0.0', CHECKS, []), { kind: 'follow', from: 'demo-check.sheet_verified@0.9.0', to: 'demo-check.sheet_verified@1.0.0' });
  assert.deepEqual(warrantFollow(proof('demo-check.sheet_verified@0.9.0'), { contract: 'runner-contract', profile: 'runtime-profile' }, 'demo-check', '1.0.0', CHECKS, ['contract', 'profile']), { kind: 'follow', from: 'demo-check.sheet_verified@0.9.0', to: 'demo-check.sheet_verified@1.0.0' });
  // Nothing to do: the same version, a newer one (never lowered), another pack, an identity that is no pack function.
  for (const warrant of ['demo-check.sheet_verified@1.0.0', 'demo-check.sheet_verified@1.0.1']) assert.equal(warrantFollow(proof(warrant), undefined, 'demo-check', '1.0.0', CHECKS, []), null, warrant);
  assert.equal(warrantFollow(proof('other-pack.sheet_verified@0.9.0', 'other-pack'), undefined, 'demo-check', '1.0.0', CHECKS, []), null);
  assert.equal(warrantFollow(proof('other-pack.sheet_verified@0.9.0'), undefined, 'demo-check', '1.0.0', CHECKS, []), null, 'the warrant names another pack than the proof');
  assert.equal(warrantFollow(proof('core.rule@1'), undefined, 'demo-check', '1.0.0', CHECKS, []), null);
  assert.equal(warrantFollow(undefined, undefined, 'demo-check', '1.0.0', CHECKS, []), null);
});

test('an executor is left as it is, with the reason, when the version dropped its check or binds a document it has not registered', () => {
  assert.deepEqual(warrantFollow(proof('demo-check.old_check@0.9.0'), undefined, 'demo-check', '1.0.0', CHECKS, []), { kind: 'left', named: 'demo-check.old_check@0.9.0', why: 'check_gone', check: 'old_check' });
  assert.deepEqual(warrantFollow(proof('demo-check.sheet_verified@0.9.0'), undefined, 'demo-check', '1.0.0', CHECKS, ['contract', 'profile']), { kind: 'left', named: 'demo-check.sheet_verified@0.9.0', why: 'documents_missing', slots: ['contract', 'profile'], to: 'demo-check.sheet_verified@1.0.0' });
  assert.deepEqual(warrantFollow(proof('demo-check.sheet_verified@0.9.0'), { contract: 'runner-contract', profile: '' }, 'demo-check', '1.0.0', CHECKS, ['contract', 'profile']), { kind: 'left', named: 'demo-check.sheet_verified@0.9.0', why: 'documents_missing', slots: ['profile'], to: 'demo-check.sheet_verified@1.0.0' });
});

type Published = { id: string; version: string; kind: string; dependencies?: Array<{ pack: string; version?: string; space?: string }> };
/** A registry of installed skills and of published versions in use, as far as the follow-ups read it. */
const skillRegistry = (installed: Array<{ id: string; version: string; digest: string }>, install: (ref: string, note?: string | null) => void, published: Published[] = []) => ({
  installedSkills: async () => installed.map((info) => ({ info })),
  install: async (_by: Principal, ref: string, note?: string | null) => { install(ref, note); return {}; },
  listPacks: async () => published.map((pack) => ({ id: pack.id, kind: pack.kind })),
  latestVersion: async (id: string) => { const pack = published.find((row) => row.id === id); return pack === undefined ? null : { id: pack.id, version: pack.version, kind: pack.kind, manifest: { dependencies: pack.dependencies } }; },
  getVersion: async (id: string, version: string) => { const pack = published.find((row) => row.id === id && row.version === version); return pack === undefined ? null : { id: pack.id, version: pack.version, kind: pack.kind, manifest: { dependencies: pack.dependencies } }; },
}) as unknown as Pick<PackRegistry, 'installedSkills' | 'install' | 'listPacks' | 'latestVersion' | 'getVersion'>;

test('the installed version of a generic skill moves to the version just published; the same version, a higher installed one and a skill nobody installed are left', async () => {
  const calls: string[] = [];
  const registry = skillRegistry([{ id: 'demo-format', version: '1.0.2', digest: 'a'.repeat(64) }, { id: 'newer', version: '2.0.0', digest: 'c'.repeat(64) }], (ref, note) => calls.push(`${ref}|${note}`));
  assert.deepEqual(await followSkill(registry, BY, { id: 'demo-format', version: '1.0.3', digest: 'b'.repeat(64) }), ['通用 skill demo-format 已安装的版本由 1.0.2 换成 1.0.3']);
  assert.deepEqual(calls, ['demo-format@1.0.3|发布 demo-format@1.0.3 时随版本更换已安装的版本']);
  assert.deepEqual(await followSkill(registry, BY, { id: 'demo-format', version: '1.0.2', digest: 'a'.repeat(64) }), [], 'the installed version published again');
  assert.deepEqual(await followSkill(registry, BY, { id: 'newer', version: '1.9.0', digest: 'd'.repeat(64) }), ['通用 skill newer 已安装的是更高的版本 2.0.0，没有换成 1.9.0']);
  const [hint] = await followSkill(registry, BY, { id: 'embedded-only', version: '1.0.0', digest: 'e'.repeat(64) });
  assert.match(hint!, /^通用 skill embedded-only 没有安装：/);
  assert.match(hint!, /发布依赖它的工作流时它会随之安装/);
  assert.match(hint!, /circle-hub pack install embedded-only@1\.0\.0$/);
  assert.equal(calls.length, 1, 'only the one that moved was installed');
});

test('a skill whose new version cannot be installed keeps the installed one, and the line carries the reason and what to run after the correction', async () => {
  const refusing = skillRegistry([{ id: 'demo-format', version: '1.0.2', digest: 'a'.repeat(64) }], () => { throw Object.assign(new Error('已安装 skill 包重复声明解析器 demo@1'), { fix: '先卸载冲突 skill 包，再安装唯一声明者' }); });
  assert.deepEqual(await followSkill(refusing, BY, { id: 'demo-format', version: '1.0.3', digest: 'b'.repeat(64) }), ['通用 skill demo-format 已安装的仍是 1.0.2，没有换成 1.0.3：已安装 skill 包重复声明解析器 demo@1（处理：先卸载冲突 skill 包，再安装唯一声明者）。改正后执行 circle-hub pack install demo-format@1.0.3']);
});

test('a skill nobody installed is installed with its publication when a workflow in use depends on it', async () => {
  const calls: string[] = [];
  const workflows: Published[] = [
    { id: 'demo-flow', version: '2.0.0', kind: 'workflow', dependencies: [{ pack: 'demo-format' }, { pack: 'demo-audit' }] },
    { id: 'other-flow', version: '1.0.0', kind: 'workflow', dependencies: [{ pack: 'demo-audit', space: 'usr_01bbbbbbbbbbbbbbbbbbbbbbbb' }] },
    { id: 'demo-format', version: '1.0.0', kind: 'skill', dependencies: [{ pack: 'demo-audit' }] },
  ];
  const registry = skillRegistry([], (ref, note) => calls.push(`${ref}|${note}`), workflows);
  assert.deepEqual(await followSkill(registry, BY, { id: 'demo-audit', version: '1.0.0', digest: 'a'.repeat(64) }), ['通用 skill demo-audit 没有安装，工作流 demo-flow@2.0.0 依赖它，已安装 demo-audit@1.0.0']);
  assert.deepEqual(calls, ['demo-audit@1.0.0|发布 demo-audit@1.0.0 时安装：工作流 demo-flow@2.0.0 依赖它'], 'a dependency in a personal space and a skill that depends on it do not count');
  const refusing = skillRegistry([], () => { throw new Error('缺少 skill 包依赖 demo-base'); }, workflows);
  assert.deepEqual(await followSkill(refusing, BY, { id: 'demo-audit', version: '1.0.0', digest: 'a'.repeat(64) }), ['通用 skill demo-audit 没有安装，工作流 demo-flow@2.0.0 依赖它，这次也没有装上：缺少 skill 包依赖 demo-base。改正后执行 circle-hub pack install demo-audit@1.0.0']);
});

const flow = (dependencies: Array<{ pack: string; version?: string; space?: string }>) => ({ info: { id: 'demo-flow', version: '2.0.0', manifest: { dependencies } }, declarations: { kind: 'workflow' } }) as unknown as OpenedPack;

test('the skills a workflow depends on are installed with its publication: each one that is published and not installed', async () => {
  const calls: string[] = [];
  const published: Published[] = [{ id: 'demo-audit', version: '1.0.2', kind: 'skill' }, { id: 'demo-pinned', version: '3.0.0', kind: 'skill' }, { id: 'not-a-skill', version: '1.0.0', kind: 'workflow' }];
  const registry = skillRegistry([{ id: 'demo-format', version: '1.0.0', digest: 'a'.repeat(64) }], (ref, note) => { if (ref.startsWith('demo-pinned@')) throw Object.assign(new Error('已安装 skill 包重复声明解析器 demo@1'), { fix: '先卸载冲突 skill 包，再安装唯一声明者' }); calls.push(`${ref}|${note}`); }, published);
  const lines = await followDependencies(registry, flow([{ pack: 'demo-format' }, { pack: 'demo-audit' }, { pack: 'demo-pinned', version: '3.0.0' }, { pack: 'absent' }, { pack: 'not-a-skill' }, { pack: 'demo-personal', space: 'usr_01bbbbbbbbbbbbbbbbbbbbbbbb' }]), BY);
  assert.deepEqual(lines, [
    'demo-flow 2.0.0 依赖的通用 skill demo-audit 没有安装，已安装 demo-audit@1.0.2',
    'demo-flow 2.0.0 依赖的通用 skill demo-pinned 没有安装，这次也没有装上：已安装 skill 包重复声明解析器 demo@1（处理：先卸载冲突 skill 包，再安装唯一声明者）。改正后执行 circle-hub pack install demo-pinned@3.0.0',
    'demo-flow 2.0.0 依赖的通用 skill absent 在这个 Hub 上没有发布，用这个工作流的运行开始不了。请先发布它，再把这个版本重新发布一次',
    'demo-flow 2.0.0 依赖的通用 skill not-a-skill 在这个 Hub 上没有发布，用这个工作流的运行开始不了。请先发布它，再把这个版本重新发布一次',
  ]);
  assert.deepEqual(calls, ['demo-audit@1.0.2|发布 demo-flow@2.0.0 时安装它依赖的通用 skill'], 'the installed one and the one in a personal space are left alone');
  assert.deepEqual(await followDependencies(registry, flow([]), BY), []);
});

const opened = (documentSlots: string[] = []) => ({
  info: { id: 'demo-check', version: '1.0.0' },
  declarations: { kind: 'workflow', checks: { checks: [{ id: 'sheet_verified' }] }, workflow: { inputs: [{ slot: 'subject' }, ...documentSlots.map((slot) => ({ slot, executor_document: true }))] } },
}) as unknown as OpenedPack;
const source = (id: string, warrant: string, extra: Record<string, unknown> = {}) => ({ id, source: { id, enabled: true, target: '${var:TARGET}', proof: { package: 'demo-check', warrant_id: warrant, slot: 'sheet' }, ...extra } });

test('publishing a workflow version rewrites nothing but the verification function of the executors that can follow, and tells each other one why it stays', async () => {
  const updates: Array<{ id: string; input: any; note?: string }> = [];
  const executors = {
    sources: async () => [
      source('exe_follow', 'demo-check.sheet_verified@0.9.0', { resources: ['bed/a/1'] }),
      source('exe_current', 'demo-check.sheet_verified@1.0.0'),
      // Switched off with devices of its own: left alone. Switched off with none: a verification program, which follows.
      source('exe_off', 'demo-check.sheet_verified@0.9.0', { enabled: false, resources: ['bed/a/2'] }),
      source('exe_program', 'demo-check.sheet_verified@0.9.0', { enabled: false, resources: [] }),
      source('exe_gone', 'demo-check.old_check@0.9.0'),
      source('exe_refused', 'demo-check.sheet_verified@0.8.0'),
    ],
    get: async (id: string) => ({ definition: { target: id === 'exe_gone' ? 'bed-b' : id === 'exe_program' ? 'program-a' : 'bed-a' } }),
    update: async (_by: Principal, id: string, input: unknown, note?: string) => { if (id === 'exe_refused') throw new Error('执行器身份或资源仍被作业 x 占用。'); updates.push({ id, input, note }); return {}; },
  } as unknown as Pick<ExecutorRegistry, 'sources' | 'update' | 'get'>;
  const lines = await followWorkflow(executors, opened(), BY);
  assert.deepEqual(lines, [
    '测试环境 bed-a 的执行器 exe_follow：指定的核验函数由 demo-check.sheet_verified@0.9.0 改为 demo-check.sheet_verified@1.0.0',
    '验证程序 exe_program（program-a）：指定的核验函数由 demo-check.sheet_verified@0.9.0 改为 demo-check.sheet_verified@1.0.0',
    '测试环境 bed-b 的执行器 exe_gone：指定的核验函数是 demo-check.old_check@0.9.0，demo-check 1.0.0 里没有检查 old_check，登记没有改；1.0.0 核验的结果在这个执行器上不放行测试执行。更新：按 1.0.0 的检查名执行 circle-hub executor warrant exe_gone demo-check.<检查名>@1.0.0',
    '测试环境 bed-a 的执行器 exe_refused：指定的核验函数仍是 demo-check.sheet_verified@0.8.0，没有改成 demo-check.sheet_verified@1.0.0：执行器身份或资源仍被作业 x 占用；1.0.0 核验的结果在这个执行器上不放行测试执行。改正后执行 circle-hub executor warrant exe_refused demo-check.sheet_verified@1.0.0',
  ]);
  assert.deepEqual(updates, [
    { id: 'exe_follow', input: { id: 'exe_follow', enabled: true, target: '${var:TARGET}', proof: { package: 'demo-check', warrant_id: 'demo-check.sheet_verified@1.0.0', slot: 'sheet' }, resources: ['bed/a/1'] }, note: '发布 demo-check@1.0.0 时随版本更新指定的核验函数' },
    { id: 'exe_program', input: { id: 'exe_program', enabled: false, target: '${var:TARGET}', proof: { package: 'demo-check', warrant_id: 'demo-check.sheet_verified@1.0.0', slot: 'sheet' }, resources: [] }, note: '发布 demo-check@1.0.0 时随版本更新指定的核验函数' },
  ], 'the source definition goes back as it was, variables unresolved, with the one field changed; the program stays switched off');
});

test('a version that binds documents to the executor takes along only the executors that registered them', async () => {
  const updated: string[] = [];
  const executors = {
    sources: async () => [source('exe_with', 'demo-check.sheet_verified@0.9.0', { input_documents: { contract: 'runner-contract', profile: 'runtime-profile' } }), source('exe_without', 'demo-check.sheet_verified@0.9.0')],
    get: async () => { throw new Error('a variable has no value'); },
    update: async (_by: Principal, id: string) => { updated.push(id); return {}; },
  } as unknown as Pick<ExecutorRegistry, 'sources' | 'update' | 'get'>;
  const lines = await followWorkflow(executors, opened(['contract', 'profile']), BY);
  assert.deepEqual(updated, ['exe_with']);
  assert.equal(lines[0], '执行器 exe_with：指定的核验函数由 demo-check.sheet_verified@0.9.0 改为 demo-check.sheet_verified@1.0.0', 'without a resolved target the line names the executor alone');
  assert.equal(lines[1], '执行器 exe_without：指定的核验函数是 demo-check.sheet_verified@0.9.0，demo-check 1.0.0 要求执行器登记输入槽 contract、profile 用的命名文档，这台执行器的登记里没有，登记没有改；1.0.0 核验的结果在这个执行器上不放行测试执行。更新：先执行 circle-hub executor warrant exe_without demo-check.sheet_verified@1.0.0，再执行 circle-hub executor documents exe_without contract=<文档名> profile=<文档名>。先改核验函数：它现在指着被换掉的版本，输入槽没法按那个版本检查');
  assert.deepEqual(await followWorkflow(executors, { info: { id: 'demo-format', version: '1.0.0' }, declarations: { kind: 'skill' } } as unknown as OpenedPack, BY), [], 'another kind of pack has no executors to take along');
});

// ---------------------------------------------------------------- the resources of a system pack

const SYSTEM = { id: 'demo-system', version: '1.1.0', kind: 'system' };
const FIRST = 'res_01aaaaaaaaaaaaaaaaaaaaaaaa', SECOND = 'res_01bbbbbbbbbbbbbbbbbbbbbbbb', THIRD = 'res_01cccccccccccccccccccccccc';
type Row = { id: string; name: string; system_pack: string; environment: string; enabled: boolean; binding_error?: { code: string; message: string; fix: string } };
/** What the resource listing says of a resource whose system pack version is withdrawn or no longer held by the Hub. */
const gone = (ref: string) => ({ code: 'PACK_UNAVAILABLE', message: `系统包 ${ref} 不可用（未发布、已撤回或已退役）`, fix: '缺少绑定原包的核验结果；请管理员恢复原包或重新配置该资源' });
const row = (id: string, name: string, system_pack: string, extra: Partial<Row> = {}): Row => ({ id, name, system_pack, environment: 'test', enabled: true, ...extra });
const checked = (login: boolean) => ({ ok: true, reason: null, hint: null, code: null, stopped: false, report: { auth: { kind: 'login_token', sent: login, ok: login } } });
/** The connectors' administration as far as the follow reads it, with every call it receives, in order. */
function resourceAdmin(rows: Row[], options: { verify?: (input: unknown) => unknown; update?: (id: string, changes: Record<string, unknown>) => unknown } = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const admin = {
    listResources: async () => { calls.push(['list']); return rows; },
    describe: async (_by: Principal, id: string) => {
      calls.push(['describe', id]);
      const found = rows.find((candidate) => candidate.id === id);
      return found === undefined ? null : { ...found, origins: { api: 'https://192.0.2.1', login: 'https://192.0.2.2' }, allow_plaintext: ['http://192.0.2.3'], credentials: [{ name: 'user', entry: '${secret:DEMO_USER}', digest: 'plain', set: true }, { name: 'password', entry: '${secret:DEMO_PASSWORD}', digest: 'sha512_base64', set: true }] };
    },
    verifyConnection: async (_by: Principal, input: unknown) => { calls.push(['verify', input]); return options.verify === undefined ? checked(true) : options.verify(input); },
    updateResource: async (_by: Principal, id: string, changes: Record<string, unknown>) => {
      calls.push(['update', id, changes]);
      return options.update === undefined ? { ...rows.find((candidate) => candidate.id === id)!, system_pack: changes.system_pack } : options.update(id, changes);
    },
  } as unknown as Pick<ResourceAdmin, 'listResources' | 'describe' | 'verifyConnection' | 'updateResource'>;
  return { admin, calls };
}
const HINT = '请核对用户名、密码与登录地址（可用公用或个人账号）；同一组失败凭据不会自动重试。';

test('the enabled resources made from an older version of a system pack move to the version just published, each by the check and the update of resource update', async () => {
  const f = resourceAdmin([
    row(FIRST, '合成甲', 'demo-system@1.0.0', { binding_error: gone('demo-system@1.0.0') }),
    row(SECOND, '合成乙', 'demo-system@1.0.5', { environment: 'shared', binding_error: gone('demo-system@1.0.5') }),
  ]);
  const moved = await followSystem(f.admin, BY, SYSTEM);
  assert.deepEqual(moved.lines, [
    '资源 合成甲（环境 测试）：业务系统接入由 demo-system@1.0.0 换成 demo-system@1.1.0（换之前做了连接验证：登录 1 次）',
    '资源 合成乙（环境 共享）：业务系统接入由 demo-system@1.0.5 换成 demo-system@1.1.0（换之前做了连接验证：登录 1 次）',
  ]);
  assert.equal(moved.left, 0, 'every enabled resource moved: none is left');
  const verify = (): unknown => ({ system_pack: 'demo-system@1.1.0', environment: 'test', origins: { api: 'https://192.0.2.1', login: 'https://192.0.2.2' }, allow_plaintext: ['http://192.0.2.3'], credential_names: { user: 'DEMO_USER', password: 'DEMO_PASSWORD' } });
  assert.deepEqual(f.calls, [
    ['list'],
    ['describe', FIRST], ['verify', verify()], ['update', FIRST, { system_pack: 'demo-system@1.1.0' }],
    ['describe', SECOND], ['verify', { ...(verify() as object), environment: 'shared' }], ['update', SECOND, { system_pack: 'demo-system@1.1.0' }],
  ], 'one connection check per resource with the addresses and the secrets it already has, then the update of the system pack alone');
  // The business system has no login to answer: the line says so instead of a login.
  const open = resourceAdmin([row(FIRST, '合成甲', 'demo-system@1.0.0')], { verify: () => checked(false) });
  assert.deepEqual((await followSystem(open.admin, BY, SYSTEM)).lines, ['资源 合成甲（环境 测试）：业务系统接入由 demo-system@1.0.0 换成 demo-system@1.1.0（换之前做了连接验证：没有登录）']);
});

test('a resource whose connection check fails stays on its version: one check, no update, the reason, that reads through it fail where its version no longer works, and the command to run after the correction', async () => {
  const refusing = resourceAdmin([row(FIRST, '合成甲', 'demo-system@1.0.0', { binding_error: gone('demo-system@1.0.0') })], {
    verify: () => ({ ok: false, reason: '连接失败：登录失败（信封码 1005）。', hint: HINT, code: 'LOGIN_FAILED', stopped: true, report: null }),
  });
  const refused = await followSystem(refusing.admin, BY, SYSTEM);
  assert.equal(refused.left, 1, 'the resource that could not move and whose version no longer works is counted: the exit code of the publication answers for it');
  assert.deepEqual(refused.lines, [
    '资源 合成甲（环境 测试）：业务系统接入仍是 demo-system@1.0.0，没有换成 demo-system@1.1.0：连接失败：登录失败（信封码 1005）（处理：请核对用户名、密码与登录地址（可用公用或个人账号）；同一组失败凭据不会自动重试）；系统包 demo-system@1.0.0 不可用（未发布、已撤回或已退役），在换成 demo-system@1.1.0 以前，经这个资源的读取都会失败。改正后执行 circle-hub resource update \'合成甲\' --system-pack demo-system@1.1.0',
  ]);
  assert.deepEqual(refusing.calls.map((call) => call[0]), ['list', 'describe', 'verify'], 'a failed login is not sent again and nothing is saved');
  // The update itself can refuse (the new version needs what the resource does not have); a name two resources share is not a command, so the number takes its place.
  // Only the resource whose own version no longer works is counted: the other goes on reading through the version it was configured with (B04 R[1]).
  const unfit = resourceAdmin([
    row(FIRST, 'demo-ascii', 'demo-system@1.0.0', { binding_error: gone('demo-system@1.0.0') }),
    row(SECOND, '合成同名', 'demo-system@1.0.0'),
    row(THIRD, '合成同名', 'demo-system@1.1.0', { environment: 'shared' }),
  ], { update: () => { throw new ConnectorError('RESOURCE_INVALID', '凭据项 token 缺少密钥名字：用 --credential <凭据项>=<密钥名>'); } });
  const unmoved = await followSystem(unfit.admin, BY, SYSTEM);
  assert.equal(unmoved.left, 1, 'the resource whose version no longer works is counted; the one that still reads through its own version is not, whether or not another resource shares its name');
  assert.deepEqual(unmoved.lines, [
    '资源 demo-ascii（环境 测试）：业务系统接入仍是 demo-system@1.0.0，没有换成 demo-system@1.1.0：凭据项 token 缺少密钥名字：用 --credential <凭据项>=<密钥名>；系统包 demo-system@1.0.0 不可用（未发布、已撤回或已退役），在换成 demo-system@1.1.0 以前，经这个资源的读取都会失败。改正后执行 circle-hub resource update demo-ascii --system-pack demo-system@1.1.0',
    `资源 合成同名（环境 测试）：业务系统接入仍是 demo-system@1.0.0，没有换成 demo-system@1.1.0：凭据项 token 缺少密钥名字：用 --credential <凭据项>=<密钥名>。改正后执行 circle-hub resource update ${SECOND} --system-pack demo-system@1.1.0`,
  ]);
  assert.deepEqual(unfit.calls.map((call) => call[0]), ['list', 'describe', 'verify', 'update', 'describe', 'verify', 'update'], 'each resource is tried once; one that cannot move does not stop the next');
});

test('a disabled resource is named and not moved by a publication, which sends no login for it: the two commands that put it on the version in use are written, and it is not counted among the resources left unreadable', async () => {
  const f = resourceAdmin([
    row(FIRST, '合成甲', 'demo-system@1.0.0', { enabled: false, binding_error: gone('demo-system@1.0.0') }),
    row(SECOND, '合成乙', 'demo-system@1.0.5', { enabled: false, environment: 'production' }),
    row(THIRD, '合成丙', 'demo-system@1.2.0', { enabled: false, binding_error: gone('demo-system@1.2.0') }),
    row('res_01dddddddddddddddddddddddd', '合成丁', 'demo-system@1.3.0', { enabled: false }),
  ]);
  const followed = await followSystem(f.admin, BY, SYSTEM);
  assert.deepEqual(followed.lines, [
    '资源 合成甲（环境 测试）已停用：业务系统接入仍是 demo-system@1.0.0，没有换成 demo-system@1.1.0；停用的资源不随发布换。系统包 demo-system@1.0.0 不可用（未发布、已撤回或已退役），所以它现在启用不了。要继续用它：先执行 circle-hub resource update \'合成甲\' --system-pack demo-system@1.1.0，它换了版本仍是停用的；再执行 circle-hub resource enable \'合成甲\' 启用',
    '资源 合成乙（环境 生产）已停用：业务系统接入仍是 demo-system@1.0.5，没有换成 demo-system@1.1.0；停用的资源不随发布换。要用它时：先执行 circle-hub resource update \'合成乙\' --system-pack demo-system@1.1.0，它换了版本仍是停用的；再执行 circle-hub resource enable \'合成乙\' 启用',
    '资源 合成丙（环境 测试）已停用：业务系统接入仍是 demo-system@1.2.0，没有换成 demo-system@1.1.0；停用的资源不随发布换。系统包 demo-system@1.2.0 不可用（未发布、已撤回或已退役），所以它现在启用不了。要继续用它：先执行 circle-hub resource update \'合成丙\' --system-pack demo-system@1.1.0，它换了版本仍是停用的；再执行 circle-hub resource enable \'合成丙\' 启用',
  ]);
  assert.equal(followed.left, 0, 'nothing reads through a disabled resource: it does not make the publication an error');
  assert.deepEqual(f.calls, [['list']], 'no resource was read, checked or changed');
});

test('a resource that names the version just published, a higher one that still works, another pack or no version is left without a word', async () => {
  const f = resourceAdmin([
    row(FIRST, '合成甲', 'demo-system@1.1.0'),
    row(SECOND, '合成乙', 'demo-system@1.2.0'),
    row(THIRD, '合成丙', 'other-system@1.0.0', { binding_error: gone('other-system@1.0.0') }),
    row('res_01dddddddddddddddddddddddd', '合成丁', 'demo-system'),
    row('res_01eeeeeeeeeeeeeeeeeeeeeeee', '合成戊', 'demo-system@1.1'),
  ]);
  const untouched = await followSystem(f.admin, BY, SYSTEM);
  assert.deepEqual(untouched, { lines: [], left: 0 });
  assert.deepEqual(f.calls, [['list']]);
  assert.deepEqual((await followSystem(resourceAdmin([]).admin, BY, SYSTEM)).lines, [], 'no resource');
  // A resource that names a higher version no longer works once a lower one is the version in use (a version published again after a higher one): that is said, and nothing is lowered by itself.
  const rolledBack = resourceAdmin([row(FIRST, '合成甲', 'demo-system@1.2.0', { binding_error: gone('demo-system@1.2.0') })]);
  const stuck = await followSystem(rolledBack.admin, BY, SYSTEM);
  assert.equal(stuck.left, 1, 'an enabled resource on a higher version that no longer works is left unreadable too');
  assert.deepEqual(stuck.lines, [
    '资源 合成甲（环境 测试）：业务系统接入是更高的版本 demo-system@1.2.0，没有换成 demo-system@1.1.0；系统包 demo-system@1.2.0 不可用（未发布、已撤回或已退役），在换成 demo-system@1.1.0 以前，经这个资源的读取都会失败。要换成 demo-system@1.1.0，执行 circle-hub resource update \'合成甲\' --system-pack demo-system@1.1.0',
  ]);
  assert.deepEqual(rolledBack.calls, [['list']]);
  // What cannot be read is the caller's to say: the publication stands and one line names what was not checked (cli-pack).
  await assert.rejects(followSystem({ listResources: async () => { throw new Error('synthetic listing failure'); } } as unknown as Pick<ResourceAdmin, 'listResources' | 'describe' | 'verifyConnection' | 'updateResource'>, BY, SYSTEM), /synthetic listing failure/);
});

test('the publication of a workflow, a skill or a product pack touches no resource', async () => {
  for (const kind of ['workflow', 'skill', 'product']) {
    const f = resourceAdmin([row(FIRST, '合成甲', 'demo-system@1.0.0', { binding_error: gone('demo-system@1.0.0') })]);
    assert.deepEqual((await followSystem(f.admin, BY, { id: 'demo-system', version: '1.1.0', kind })).lines, [], kind);
    assert.deepEqual(f.calls, [], `${kind}: resources are not even listed`);
  }
});