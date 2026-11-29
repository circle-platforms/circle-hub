import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorRegistry } from '../dispatch/api.ts';
import type { Principal } from '../records/api.ts';
import type { OpenedPack, PackRegistry } from '../runs/api.ts';
import { followDependencies, followSkill, followWorkflow, warrantFollow } from './publication-follow.ts';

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
  assert.deepEqual(warrantFollow(proof('demo-check.sheet_verified@0.9.0'), undefined, 'demo-check', '1.0.0', CHECKS, ['contract', 'profile']), { kind: 'left', named: 'demo-check.sheet_verified@0.9.0', why: 'documents_missing', slots: ['contract', 'profile'] });
  assert.deepEqual(warrantFollow(proof('demo-check.sheet_verified@0.9.0'), { contract: 'runner-contract', profile: '' }, 'demo-check', '1.0.0', CHECKS, ['contract', 'profile']), { kind: 'left', named: 'demo-check.sheet_verified@0.9.0', why: 'documents_missing', slots: ['profile'] });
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
  assert.deepEqual(await followSkill(registry, BY, { id: 'demo-format', version: '1.0.3', digest: 'b'.repeat(64) }), ['通用技能 demo-format 已安装的版本由 1.0.2 换成 1.0.3']);
  assert.deepEqual(calls, ['demo-format@1.0.3|发布 demo-format@1.0.3 时随版本更换已安装的版本']);
  assert.deepEqual(await followSkill(registry, BY, { id: 'demo-format', version: '1.0.2', digest: 'a'.repeat(64) }), [], 'the installed version published again');
  assert.deepEqual(await followSkill(registry, BY, { id: 'newer', version: '1.9.0', digest: 'd'.repeat(64) }), ['通用技能 newer 已安装的是更高的版本 2.0.0，没有换成 1.9.0']);
  const [hint] = await followSkill(registry, BY, { id: 'embedded-only', version: '1.0.0', digest: 'e'.repeat(64) });
  assert.match(hint!, /^通用技能 embedded-only 没有安装：/);
  assert.match(hint!, /发布依赖它的工作流时它会随之安装/);
  assert.match(hint!, /circle-hub pack install embedded-only@1\.0\.0$/);
  assert.equal(calls.length, 1, 'only the one that moved was installed');
});

test('a skill whose new version cannot be installed keeps the installed one, and the line carries the reason and what to run after the correction', async () => {
  const refusing = skillRegistry([{ id: 'demo-format', version: '1.0.2', digest: 'a'.repeat(64) }], () => { throw Object.assign(new Error('已安装技能包重复声明解析器 demo@1'), { fix: '先卸载冲突技能包，再安装唯一声明者' }); });
  assert.deepEqual(await followSkill(refusing, BY, { id: 'demo-format', version: '1.0.3', digest: 'b'.repeat(64) }), ['通用技能 demo-format 已安装的仍是 1.0.2，没有换成 1.0.3：已安装技能包重复声明解析器 demo@1（处理：先卸载冲突技能包，再安装唯一声明者）。改正后执行 circle-hub pack install demo-format@1.0.3']);
});

test('a skill nobody installed is installed with its publication when a workflow in use depends on it', async () => {
  const calls: string[] = [];
  const workflows: Published[] = [
    { id: 'demo-flow', version: '2.0.0', kind: 'workflow', dependencies: [{ pack: 'demo-format' }, { pack: 'demo-audit' }] },
    { id: 'other-flow', version: '1.0.0', kind: 'workflow', dependencies: [{ pack: 'demo-audit', space: 'usr_01bbbbbbbbbbbbbbbbbbbbbbbb' }] },
    { id: 'demo-format', version: '1.0.0', kind: 'skill', dependencies: [{ pack: 'demo-audit' }] },
  ];
  const registry = skillRegistry([], (ref, note) => calls.push(`${ref}|${note}`), workflows);
  assert.deepEqual(await followSkill(registry, BY, { id: 'demo-audit', version: '1.0.0', digest: 'a'.repeat(64) }), ['通用技能 demo-audit 没有安装，工作流 demo-flow@2.0.0 依赖它，已安装 demo-audit@1.0.0']);
  assert.deepEqual(calls, ['demo-audit@1.0.0|发布 demo-audit@1.0.0 时安装：工作流 demo-flow@2.0.0 依赖它'], 'a dependency in a personal space and a skill that depends on it do not count');
  const refusing = skillRegistry([], () => { throw new Error('缺少技能包依赖 demo-base'); }, workflows);
  assert.deepEqual(await followSkill(refusing, BY, { id: 'demo-audit', version: '1.0.0', digest: 'a'.repeat(64) }), ['通用技能 demo-audit 没有安装，工作流 demo-flow@2.0.0 依赖它，这次也没有装上：缺少技能包依赖 demo-base。改正后执行 circle-hub pack install demo-audit@1.0.0']);
});

const flow = (dependencies: Array<{ pack: string; version?: string; space?: string }>) => ({ info: { id: 'demo-flow', version: '2.0.0', manifest: { dependencies } }, declarations: { kind: 'workflow' } }) as unknown as OpenedPack;

test('the skills a workflow depends on are installed with its publication: each one that is published and not installed', async () => {
  const calls: string[] = [];
  const published: Published[] = [{ id: 'demo-audit', version: '1.0.2', kind: 'skill' }, { id: 'demo-pinned', version: '3.0.0', kind: 'skill' }, { id: 'not-a-skill', version: '1.0.0', kind: 'workflow' }];
  const registry = skillRegistry([{ id: 'demo-format', version: '1.0.0', digest: 'a'.repeat(64) }], (ref, note) => { if (ref.startsWith('demo-pinned@')) throw Object.assign(new Error('已安装技能包重复声明解析器 demo@1'), { fix: '先卸载冲突技能包，再安装唯一声明者' }); calls.push(`${ref}|${note}`); }, published);
  const lines = await followDependencies(registry, flow([{ pack: 'demo-format' }, { pack: 'demo-audit' }, { pack: 'demo-pinned', version: '3.0.0' }, { pack: 'absent' }, { pack: 'not-a-skill' }, { pack: 'demo-personal', space: 'usr_01bbbbbbbbbbbbbbbbbbbbbbbb' }]), BY);
  assert.deepEqual(lines, [
    'demo-flow 2.0.0 依赖的通用技能 demo-audit 没有安装，已安装 demo-audit@1.0.2',
    'demo-flow 2.0.0 依赖的通用技能 demo-pinned 没有安装，这次也没有装上：已安装技能包重复声明解析器 demo@1（处理：先卸载冲突技能包，再安装唯一声明者）。改正后执行 circle-hub pack install demo-pinned@3.0.0',
    'demo-flow 2.0.0 依赖的通用技能 absent 在这个 Hub 上没有发布，用这个工作流的运行开始不了。请先发布它，再把这个版本重新发布一次',
    'demo-flow 2.0.0 依赖的通用技能 not-a-skill 在这个 Hub 上没有发布，用这个工作流的运行开始不了。请先发布它，再把这个版本重新发布一次',
  ]);
  assert.deepEqual(calls, ['demo-audit@1.0.2|发布 demo-flow@2.0.0 时安装它依赖的通用技能'], 'the installed one and the one in a personal space are left alone');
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
      source('exe_off', 'demo-check.sheet_verified@0.9.0', { enabled: false }),
      source('exe_gone', 'demo-check.old_check@0.9.0'),
      source('exe_refused', 'demo-check.sheet_verified@0.8.0'),
    ],
    get: async (id: string) => ({ definition: { target: id === 'exe_gone' ? 'bed-b' : 'bed-a' } }),
    update: async (_by: Principal, id: string, input: unknown, note?: string) => { if (id === 'exe_refused') throw new Error('执行器身份或资源仍被作业 x 占用。'); updates.push({ id, input, note }); return {}; },
  } as unknown as Pick<ExecutorRegistry, 'sources' | 'update' | 'get'>;
  const lines = await followWorkflow(executors, opened(), BY);
  assert.deepEqual(lines, [
    '测试环境 bed-a 的执行器 exe_follow：指定的核验函数由 demo-check.sheet_verified@0.9.0 改为 demo-check.sheet_verified@1.0.0',
    '测试环境 bed-b 的执行器 exe_gone：指定的核验函数是 demo-check.old_check@0.9.0，demo-check 1.0.0 里没有检查 old_check，登记没有改；1.0.0 核验的结果在这个执行器上不放行上机验证。更新：按 1.0.0 的检查名改定义里的 /proof/warrant_id，再执行 circle-hub executor update exe_gone <定义文件>',
    '测试环境 bed-a 的执行器 exe_refused：指定的核验函数仍是 demo-check.sheet_verified@0.8.0，没有改成 demo-check.sheet_verified@1.0.0：执行器身份或资源仍被作业 x 占用；1.0.0 核验的结果在这个执行器上不放行上机验证。改正后执行 circle-hub executor update exe_refused <定义文件>',
  ]);
  assert.deepEqual(updates, [{ id: 'exe_follow', input: { id: 'exe_follow', enabled: true, target: '${var:TARGET}', proof: { package: 'demo-check', warrant_id: 'demo-check.sheet_verified@1.0.0', slot: 'sheet' }, resources: ['bed/a/1'] }, note: '发布 demo-check@1.0.0 时随版本更新指定的核验函数' }], 'the source definition goes back as it was, variables unresolved, with the one field changed');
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
  assert.equal(lines[1], '执行器 exe_without：指定的核验函数是 demo-check.sheet_verified@0.9.0，demo-check 1.0.0 要求执行器登记输入槽 contract、profile 用的命名文档，这台执行器的登记里没有，登记没有改；1.0.0 核验的结果在这个执行器上不放行上机验证。更新：在定义的 /input_documents 里写上这些输入槽的文档名，再执行 circle-hub executor update exe_without <定义文件>，之后重新发布这个版本，核验函数随之更新');
  assert.deepEqual(await followWorkflow(executors, { info: { id: 'demo-format', version: '1.0.0' }, declarations: { kind: 'skill' } } as unknown as OpenedPack, BY), [], 'another kind of pack has no executors to take along');
});
