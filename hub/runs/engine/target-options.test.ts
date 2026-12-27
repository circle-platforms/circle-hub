// An unknown build name is answered as a claim (D05 R[8]): the lookup's rule, scope and time, and every build a run can
// lock as options with their coverage (A05 R[1]): version lines newest first, inside a line the builds with a root of
// their own first; a list cut at the limit lists every such build first and says how many each line has.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StartRunInput } from '../../../contracts/src/tools.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import type { KnownBuild } from '../../../contracts/src/product.ts';
import type { LoadedWorkflow, ProductHandle, RootInfo } from '../../ports.ts';
import type { Principal } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { Refusal } from './errors.ts';
import { resolveTarget } from './target.ts';

const root = 'a'.repeat(64), composition = 'b'.repeat(64);
const product = { id: 'meridian', version: '1.0.0', digest: 'd'.repeat(64), kind: 'product', directory: '/synthetic',
  product: { schema: 'product@1', id: 'meridian', title: 'Meridian', names: ['Meridian'], catalogs: [], producers: [] } } as ProductHandle;
const workflow = { pack: { id: 'synthetic', digest: 'c'.repeat(64) }, workflow: { product: { id: 'meridian', catalogs: [] } } } as unknown as LoadedWorkflow;
const user = { id: 'usr_00000000000000000000000000', role: 'user' } as Principal;
const AT = '2026-11-01T00:00:00.000Z';

const build = (name: string, line: string, own: boolean): KnownBuild => ({ name, family: 'Meridian', line, base: name, platform: null, built_at: null, released_at: null, root: own ? root : null, sources: {} });

/** A product whose seedling lines lend a root to every build of the line; other lines only to builds with their own. */
function context(builds: KnownBuild[], seedlingLines: ReadonlySet<string>): EngineContext {
  const info = (line: string): RootInfo => ({ root, composition, product: 'meridian', build: builds.find((b) => b.line === line)!, produced_at: AT });
  const knowledge = {
    async builds() { return builds; },
    async resolveBuild(_product: string, name: string) { return builds.find((b) => b.name.toLowerCase() === name.toLowerCase()) ?? null; },
    async seedlingRoot(_product: string, line: string) { return seedlingLines.has(line) ? info(line) : null; },
    async unversionedRoot() { return null; },
  };
  const packs = { async readableProducts() { return new Set(['meridian']); }, async productByName() { return product; }, async productById() { return product; }, async products() { return [product]; } };
  return { deps: { packs, knowledge }, log() {} } as unknown as EngineContext;
}

async function refusalOf(ctx: EngineContext, name: string): Promise<ProtocolError> {
  try {
    await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', build: name, inputs: {} }), AT, 'synthetic');
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    assert.equal(error.errors.length, 1);
    return error.errors[0]!;
  }
  assert.fail('an unknown build name is refused');
}

test('an unknown build name lists every lockable build, newest line first, own roots first, with the lookup as a claim', async () => {
  const builds = [
    build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true),
    build('Rel_MERIDIAN_10_8_1_62', '10.8.1', true),
    build('Beta_MERIDIAN_10_9_0_12', '10.9', false),
    build('Beta_MERIDIAN_10_9_0_521', '10.9', true),
    build('Rel_MERIDIAN_10_8_2_8', '10.8.2', true),
    build('Beta_MERIDIAN_10_9_0_700', '10.9', false),
    build('Rel_MERIDIAN_10_7_0_61', '10.7', false),
  ];
  const error = await refusalOf(context(builds, new Set(['10.9'])), '10.9.0.521');
  assert.equal(error.code, 'REFERENCE_UNRESOLVED');
  assert.equal(error.message, '产品线 meridian 里没有名字或别名是“10.9.0.521”的构建');
  assert.equal(error.warrant, 'runs.build_name@1');
  assert.equal(error.provenance, 'projected');
  assert.equal(error.collected_at, AT);
  assert.deepEqual({ ...error.coverage, note: undefined }, { complete: true, examined: 7, total: 7, note: undefined });
  // 10.7 has neither a root of its own nor a seedling: not lockable, not an option.
  assert.deepEqual(error.options, ['Beta_MERIDIAN_10_9_0_521', 'Beta_MERIDIAN_10_9_0_12', 'Beta_MERIDIAN_10_9_0_700', 'Rel_MERIDIAN_10_8_2_8', 'Rel_MERIDIAN_10_8_1_66', 'Rel_MERIDIAN_10_8_1_62']);
  assert.equal(error.options_coverage?.complete, true);
  assert.equal(error.options_coverage?.examined, 6);
  assert.equal(error.options_coverage?.total, 6);
  assert.match(error.options_coverage?.note ?? '', /各版本线：10\.9 3 个（有自己知识根的 1 个）、10\.8\.2 1 个、10\.8\.1 2 个/);
  assert.deepEqual([error.provenance, error.collected_at, error.warrant], ['projected', '2026-11-01T00:00:00.000Z', 'runs.build_name@1']);
  assert.deepEqual([error.coverage?.complete, error.coverage?.examined, error.coverage?.total], [true, 7, 7]);
});

test('a list past the limit names every build with a root of its own first and says how to list one line in full', async () => {
  const builds: KnownBuild[] = [];
  for (let i = 0; i < 450; i++) builds.push(build(`Rel_MERIDIAN_10_8_0_${i}`, '10.8.0', false));
  builds.push(build('Rel_MERIDIAN_10_8_0_own', '10.8.0', true));
  for (let i = 0; i < 30; i++) builds.push(build(`Beta_MERIDIAN_10_9_0_${i}`, '10.9', i % 10 === 0));
  const error = await refusalOf(context(builds, new Set(['10.8.0', '10.9'])), 'no-such-build');
  assert.equal(error.options?.length, 400);
  assert.deepEqual(error.options?.slice(0, 4), ['Beta_MERIDIAN_10_9_0_0', 'Beta_MERIDIAN_10_9_0_10', 'Beta_MERIDIAN_10_9_0_20', 'Rel_MERIDIAN_10_8_0_own']);
  assert.equal(error.options_coverage?.complete, false);
  assert.equal(error.options_coverage?.examined, 400);
  assert.equal(error.options_coverage?.total, 481);
  assert.match(error.options_coverage?.note ?? '', /先按版本线从新到旧列出全部有自己知识根的，再列其余的/);
  assert.match(error.options_coverage?.note ?? '', /10\.9 30 个（有自己知识根的 3 个）、10\.8\.0 451 个（有自己知识根的 1 个）/);
  assert.match(error.options_coverage?.note ?? '', /start_run 写上 version（版本线），这里就只列这条线的全部构建/);
});

test('the build basis says the scope the default chose from and which root the run locks (B01 qualifier)', async () => {
  const builds = [
    { ...build('Rel_MERIDIAN_10_9_0_12', '10.9', true), released_at: '2026-01-24T00:00:00.000Z' },
    build('Beta_MERIDIAN_10_9_0_521', '10.9', true),
    build('Beta_MERIDIAN_10_9_0_668', '10.9', true),
  ];
  const seedling: RootInfo = { root, composition, product: 'meridian', build: builds[1]!, produced_at: AT };
  const ctx = context(builds, new Set());
  (ctx.deps.knowledge as unknown as { rootForRead: unknown }).rootForRead = async () => ({ info: seedling, source: 'seedling', sync: { ...seedling, root: 'f'.repeat(64), build: builds[0]! } });
  const target = await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', version: '10.9', inputs: {} }), AT, 'synthetic');
  assert.equal(target.buildName, 'Rel_MERIDIAN_10_9_0_12');
  const text = target.basis.find((claim) => (claim.statement.data as { field?: string }).field === 'build')!.statement.text;
  assert.match(text, /按默认规则选定版本线 10\.9 中最新的已发布构建 Rel_MERIDIAN_10_9_0_12/);
  assert.match(text, /另有 2 个可以锁定知识根的未发布构建不参加默认选择，要用它们就在 build 里写名字/);
  assert.match(text, /锁定的是版本线 10\.9 的树苗根 aaaaaaaaaaaa，这个根产自构建 Beta_MERIDIAN_10_9_0_521；这个构建另有同步根 ffffffffffff，没有锁定/);
});

test('a failed refresh keeps the build, records the gap and confines its cause to the admin log', async () => {
  const chosen = build('Example', '10.9', true);
  const ctx = context([chosen], new Set());
  const info = { root, composition, product: 'meridian', build: chosen, produced_at: AT };
  const notes: string[] = [];
  ctx.log = entry => { notes.push(entry.detail); };
  Object.assign(ctx.deps.knowledge, {
    rootForRead: async () => ({ info, source: 'sync', sync: info }),
    ensureVersionReady: async () => ({ ok: true, root: info, searched: [], query: [], reason: 'private synthetic failure' }),
  });
  const target = await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', build: chosen.name, inputs: {} }), AT, 'synthetic');
  assert.equal(target.root?.root, root);
  assert.equal(target.basis.find(c => c.statement.data?.field === 'build')?.statement.data?.refresh_confirmed, false);
  assert.doesNotMatch(JSON.stringify(target), /private synthetic/);
  assert.match(notes.join(' '), /private synthetic failure/);
  Object.assign(ctx.deps.knowledge, {
    ensureVersionReady: async () => ({ ok: true, root: info, updated: true, searched: [{ outcome: 'unavailable', detail: 'partial synthetic failure' }], query: [] }),
  });
  const fresh = await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', build: chosen.name, inputs: {} }), AT, 'synthetic');
  assert.equal(fresh.basis.find(c => c.statement.data?.field === 'build')?.statement.data?.refresh_confirmed, undefined);
  assert.match(notes.join(' '), /partial synthetic failure/);
});

// Issue 131: a product line with no build to list never answers "pick one listed below"; it says which fact is missing and,
// when the product pack declares where builds come from, the administrator's sync that would give them.
const syncing = { ...product, product: { ...product.product, sync: { start: [{ external: 'buildsite:index:/' }], plan: { module: 'functions/sync.ts' } } } } as unknown as ProductHandle;

function withProduct(ctx: EngineContext, handle: ProductHandle): EngineContext {
  const packs = { async readableProducts() { return new Set(['meridian']); }, async productByName() { return handle; }, async productById() { return handle; }, async products() { return [handle]; } };
  return { ...ctx, deps: { ...ctx.deps, packs } } as unknown as EngineContext;
}

test('issue 131: a named build on a line with no builds says the build list is missing and gives the sync, no empty list', async () => {
  const error = await refusalOf(withProduct(context([], new Set()), syncing), 'Rel_MERIDIAN_10_6_1_57');
  assert.equal(error.code, 'REFERENCE_UNRESOLVED');
  assert.equal(error.path, '/build');
  assert.equal(error.options, undefined, 'no options when nothing can be listed');
  assert.equal(error.options_coverage, undefined);
  assert.deepEqual({ ...error.coverage, note: undefined }, { complete: true, examined: 0, total: 0, note: undefined });
  assert.match(error.missing ?? '', /产品线 meridian在知识库里一个构建也没有/);
  assert.match(error.fix ?? '', /由管理员同步这条产品线（circle-hub knowledge sync --product Meridian）/);
  assert.doesNotMatch(`${error.message}${error.fix}`, /下面列出/);
});

test('issue 131: without a declared build source the missing fact names it and the step is the pack owner\'s', async () => {
  const error = await refusalOf(context([], new Set()), 'Rel_MERIDIAN_10_6_1_57');
  assert.match(error.fix ?? '', /由产品包负责人在 product\.json 里声明 sync/);
  assert.doesNotMatch(error.fix ?? '', /resolve_reference/);
  assert.match(error.missing ?? '', /产品包 meridian@1\.0\.0 没有声明构建同步（product\.json 的 sync）/);
  assert.doesNotMatch(`${error.message}${error.fix}`, /下面列出/);
});

test('issue 131: builds that exist but none with a root, and the default choice over no builds, say so instead of listing nothing', async () => {
  const named = await refusalOf(withProduct(context([build('Rel_MERIDIAN_10_7_0_61', '10.7', false)], new Set()), syncing), 'no-such-build');
  assert.equal(named.options, undefined);
  assert.match(named.missing ?? '', /已知的 1 个构建都还没有知识根/);
  assert.match(named.fix ?? '', /circle-hub knowledge sync --product Meridian/);
  try {
    await resolveTarget(withProduct(context([], new Set()), syncing), user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', version: '10.6', inputs: {} }), AT, 'synthetic');
    assert.fail('no build to lock is refused');
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    const refusal = error.errors[0]!;
    assert.equal(refusal.path, '/version');
    assert.equal(refusal.options, undefined);
    assert.match(refusal.missing ?? '', /产品线 meridian 版本线 10\.6在知识库里一个构建也没有/);
    assert.match(refusal.fix ?? '', /circle-hub knowledge sync --product Meridian --line 10\.6/);
    assert.doesNotMatch(refusal.fix ?? '', /换一个版本线/);
  }
});

test('a version that is still being read is refused as retryable, with since when and when to ask again, before any build is looked up', async () => {
  const ctx = context([build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true)], new Set());
  const knowledge = (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge;
  let lookedUp = 0;
  knowledge.resolveBuild = async () => { lookedUp++; return null; };
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], pending: { since: '2026-11-01T00:00:00.000Z', retry_at: '2026-11-01T00:01:15.000Z' } });
  const error = await refusalOf(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(error.code, 'SOURCE_RETRYABLE');
  assert.equal(error.path, '/build');
  assert.equal(error.message, '缺少构建 Beta_MERIDIAN_10_9_0_585 的资料（手册、命令树）：Hub 自 2026-11-01T00:00:00.000Z 起在从来源系统读取，还没有读完；下一次重读时间 2026-11-01T00:01:15.000Z');
  assert.equal(error.fix, '读取在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run');
  assert.equal(lookedUp, 0);
});

const ABSENT_SAID = '来源系统里确定没有这个版本要用的一项来源（SOURCE_ABSENT），是哪一项记在管理员的调用日志里';
async function refusedWithNote(ctx: EngineContext, name: string): Promise<{ error: ProtocolError; adminNote: string | null }> {
  try {
    await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', build: name, inputs: {} }), AT, 'synthetic');
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    return { error: error.errors[0]!, adminNote: error.adminNote };
  }
  assert.fail('the build is refused');
}

test('a reading that follows one which produced no knowledge says when that one ended and that a source is absent when the code says so; the reason\'s own words go to the administrator', async () => {
  const ctx = context([build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true)], new Set());
  const knowledge = (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge;
  const pending = { since: '2026-11-01T00:30:00.000Z', retry_at: '2026-11-01T00:31:15.000Z' };
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], pending: { ...pending, previous: { ended: '2026-11-01T00:22:00.000Z', reason: '生产器 manual 运行失败：缺少目录清单', reason_code: 'SOURCE_ABSENT' } } });
  const absent = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(absent.error.code, 'SOURCE_RETRYABLE');
  assert.equal(absent.error.message, `缺少构建 Beta_MERIDIAN_10_9_0_585 的资料（手册、命令树）：Hub 上一次读取在 2026-11-01T00:22:00.000Z 结束，没有产出这份资料（${ABSENT_SAID}）；Hub 自 2026-11-01T00:30:00.000Z 起在重新从来源系统读取，还没有读完；下一次重读时间 2026-11-01T00:31:15.000Z`);
  assert.equal(absent.error.fix, '重读在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run。上一次没有产出的原因记在管理员的调用日志里，原因不变时这一次的结果相同：请管理员先按它修复，再同步这条版本线（circle-hub knowledge sync --product Meridian）');
  assert.equal(absent.adminNote, '上一次按需读取（2026-11-01T00:22:00.000Z 结束）没有产出知识根（SOURCE_ABSENT）：生产器 manual 运行失败：缺少目录清单');
  // A reason of any other kind is not said at all (D05 R[3]); the earlier ending is, and the administrator gets the words.
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], pending: { ...pending, previous: { ended: '2026-11-01T00:22:00.000Z', reason: '处理时出错：连接被拒绝' } } });
  const other = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(other.error.message, '缺少构建 Beta_MERIDIAN_10_9_0_585 的资料（手册、命令树）：Hub 上一次读取在 2026-11-01T00:22:00.000Z 结束，没有产出这份资料；Hub 自 2026-11-01T00:30:00.000Z 起在重新从来源系统读取，还没有读完；下一次重读时间 2026-11-01T00:31:15.000Z');
  assert.equal(other.adminNote, '上一次按需读取（2026-11-01T00:22:00.000Z 结束）没有产出知识根：处理时出错：连接被拒绝');
  // A reading that ended with an error has no reason to pass on, and nothing is known that an administrator could repair.
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], pending: { ...pending, previous: { ended: '2026-11-01T00:22:00.000Z' } } });
  const errored = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(errored.adminNote, null);
  assert.equal(errored.error.fix, '重读在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run');
});

test('a build whose reading ended without a root is refused with what that reading ended with: that a source is absent or that the reason is with the administrator, when it was read, until when the Hub answers with it, and the administrator\'s step', async () => {
  const ctx = context([build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true), build('Beta_MERIDIAN_10_9_0_585', '10.9', false)], new Set());
  const knowledge = (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge;
  knowledge.rootOfBuild = async (_product: string, name: string) => name === 'Rel_MERIDIAN_10_8_1_66' ? { root, composition, product: 'meridian', build: build(name, '10.8.1', true), produced_at: AT } : null;
  const read = { since: '2026-11-01T00:00:00.000Z', ended: '2026-11-01T00:22:00.000Z', again_at: '2026-11-01T00:44:00.000Z' };
  // A kept answer is of a reading made for an earlier call: it is said with that reading's times, not as read for this call.
  const kept = (why: string): string => `；Hub 在 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z 读取资料，没有产出这个版本的资料：${why}；2026-11-01T00:44:00.000Z 之前 Hub 不重读来源系统`;
  const repair = '这个版本的资料 Hub 没有产出：请管理员按调用日志里这次调用记下的原因修复，再同步这条版本线（circle-hub knowledge sync --product Meridian --line 10.9），同步出根后用同样的参数重试；也可改用下面列出的一个构建';
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], reason: '生产器 manual 运行失败：缺少目录清单', reason_code: 'SOURCE_ABSENT', definite: true, read });
  const absent = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(absent.error.code, 'REFERENCE_UNRESOLVED');
  assert.equal(absent.error.path, '/build');
  assert.equal(absent.error.message, `构建 Beta_MERIDIAN_10_9_0_585 还没有知识根${kept(ABSENT_SAID)}`);
  assert.equal(absent.error.fix, repair);
  assert.deepEqual(absent.error.options, ['Rel_MERIDIAN_10_8_1_66']);
  // The member never reads the reason's own words; the administrator's call log has them, with the code and the reading.
  assert.doesNotMatch(absent.error.message + absent.error.fix, /目录清单/);
  assert.equal(absent.adminNote, '按需读取没有产出知识根（SOURCE_ABSENT）：生产器 manual 运行失败：缺少目录清单；读取自 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z');
  // A reason of any other kind: nothing of it is said, only where it is.
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], reason: '变量 SYNTHETIC_ROOT 没设置', read });
  const other = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(other.error.message, `构建 Beta_MERIDIAN_10_9_0_585 还没有知识根${kept('原因记在管理员的调用日志里')}`);
  assert.equal(other.error.fix, repair);
  assert.equal(other.adminNote, '按需读取没有产出知识根：变量 SYNTHETIC_ROOT 没设置；读取自 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z');
  // A reading that ended in the call's own wait has no kept window to name.
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], reason: '生产器 manual 运行失败：缺少目录清单', reason_code: 'SOURCE_ABSENT' });
  const direct = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(direct.error.message, `构建 Beta_MERIDIAN_10_9_0_585 还没有知识根；Hub 为这次调用读取资料，没有产出这个版本的资料：${ABSENT_SAID}`);
  // No reason at all (the version is simply not there): the answer is as it was, with the window when it is a kept one.
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: ['Beta_MERIDIAN_10_9_0_585'], read });
  const bare = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
  assert.equal(bare.error.message, '构建 Beta_MERIDIAN_10_9_0_585 还没有知识根；这是 Hub 在 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z 那次读取的结果，2026-11-01T00:44:00.000Z 之前 Hub 不重读来源系统');
  assert.equal(bare.adminNote, null);
});

test('a reason whose code is anything but SOURCE_ABSENT is never said to be an absence: the member is told only where the reason is', async () => {
  const ctx = context([build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true), build('Beta_MERIDIAN_10_9_0_585', '10.9', false)], new Set());
  const knowledge = (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge;
  knowledge.rootOfBuild = async () => null;
  const read = { since: '2026-11-01T00:00:00.000Z', ended: '2026-11-01T00:22:00.000Z', again_at: '2026-11-01T00:24:00.000Z' };
  for (const code of ['SOURCE_UNPARSEABLE', 'SOURCE_UNAVAILABLE', 'SOURCE_NOT_PERMITTED']) {
    knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: [], reason: '构建时间格式无法识别', reason_code: code, read });
    const kept = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
    assert.equal(kept.error.message, '构建 Beta_MERIDIAN_10_9_0_585 还没有知识根；Hub 在 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z 读取资料，没有产出这个版本的资料：原因记在管理员的调用日志里；2026-11-01T00:24:00.000Z 之前 Hub 不重读来源系统', code);
    assert.doesNotMatch(kept.error.message + (kept.error.fix ?? ''), /SOURCE_|确定没有|构建时间格式/, code);
    assert.equal(kept.adminNote, `按需读取没有产出知识根（${code}）：构建时间格式无法识别；读取自 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z`);
    knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: [], pending: { since: AT, retry_at: AT, previous: { ended: '2026-11-01T00:22:00.000Z', reason: '构建时间格式无法识别', reason_code: code } } });
    const pending = await refusedWithNote(ctx, 'Beta_MERIDIAN_10_9_0_585');
    assert.doesNotMatch(pending.error.message + (pending.error.fix ?? ''), /SOURCE_|确定没有|构建时间格式/, code);
    assert.match(pending.error.message, /Hub 上一次读取在 2026-11-01T00:22:00\.000Z 结束，没有产出这份资料；/);
    assert.equal(pending.adminNote, `上一次按需读取（2026-11-01T00:22:00.000Z 结束）没有产出知识根（${code}）：构建时间格式无法识别`);
  }
});

test('every refusal of a version without a root carries what the reading ended with and hands the reason to the administrator: an unknown build name, a version line alone, and a build with nothing to list', async () => {
  const read = { since: '2026-11-01T00:00:00.000Z', ended: '2026-11-01T00:22:00.000Z', again_at: '2026-11-01T00:44:00.000Z' };
  const ensured = { ok: false, root: null, searched: [], query: [], reason: '生产器 manual 运行失败：缺少目录清单', reason_code: 'SOURCE_ABSENT', definite: true, read };
  const said = `；Hub 在 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z 读取资料，没有产出这个版本的资料：${ABSENT_SAID}；2026-11-01T00:44:00.000Z 之前 Hub 不重读来源系统`;
  const note = '按需读取没有产出知识根（SOURCE_ABSENT）：生产器 manual 运行失败：缺少目录清单；读取自 2026-11-01T00:00:00.000Z 至 2026-11-01T00:22:00.000Z';
  const refused = async (ctx: EngineContext, input: Record<string, unknown>): Promise<{ error: ProtocolError; adminNote: string | null }> => {
    (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge.ensureVersionReady = async () => ensured;
    try {
      await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', inputs: {}, ...input }), AT, 'synthetic');
    } catch (error) {
      assert.ok(error instanceof Refusal, String(error));
      return { error: error.errors[0]!, adminNote: error.adminNote };
    }
    assert.fail('refused');
  };
  // A name no build has, with builds to list and with none.
  const unknown = await refused(withProduct(context([build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true)], new Set()), syncing), { build: 'no-such-build' });
  assert.equal(unknown.error.path, '/build');
  assert.equal(unknown.error.message, `产品线 meridian 里没有名字或别名是“no-such-build”的构建${said}`);
  assert.equal(unknown.adminNote, note);
  const unknownAlone = await refused(withProduct(context([], new Set()), syncing), { build: 'no-such-build' });
  assert.equal(unknownAlone.error.message, `产品线 meridian 里没有名字或别名是“no-such-build”的构建${said}`);
  assert.equal(unknownAlone.adminNote, note);
  // A version line alone, with builds of the line that have no root and with no build at all: the step is the administrator's,
  // and the line, which is the caller's own words, is quoted in the command.
  const repair = (line: string): string => `这个版本的资料 Hub 没有产出：请管理员按调用日志里这次调用记下的原因修复，再同步这条版本线（circle-hub knowledge sync --product Meridian --line ${line}），同步出根后用同样的参数重试`;
  const lineOnly = await refused(withProduct(context([build('Beta_MERIDIAN_10_9_0_585', '10.9', false)], new Set()), syncing), { version: '10.9' });
  assert.equal(lineOnly.error.path, '/version');
  assert.equal(lineOnly.error.message, `产品线 meridian 版本线 10.9 下没有已产出知识根的构建${said}`);
  assert.equal(lineOnly.error.fix, repair('10.9'));
  assert.equal(lineOnly.adminNote, note);
  const lineAlone = await refused(withProduct(context([], new Set()), syncing), { version: '$(touch x)' });
  assert.equal(lineAlone.error.fix, repair(`'$(touch x)'`));
  assert.equal(lineAlone.adminNote, note);
  // A build the Hub knows, with no other build to offer.
  const ctx = withProduct(context([build('Beta_MERIDIAN_10_9_0_585', '10.9', false)], new Set()), syncing);
  (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge.rootOfBuild = async () => null;
  const alone = await refused(ctx, { build: 'Beta_MERIDIAN_10_9_0_585' });
  assert.equal(alone.error.message, `构建 Beta_MERIDIAN_10_9_0_585 还没有知识根${said}`);
  assert.equal(alone.error.fix, repair('10.9'));
  assert.equal(alone.error.options, undefined);
  assert.equal(alone.adminNote, note);
  for (const answer of [unknown, unknownAlone, lineOnly, lineAlone, alone]) assert.doesNotMatch(JSON.stringify(answer.error), /目录清单/);
});

test('the sync command of a refusal with nothing to list quotes the caller\'s own version line too', async () => {
  try {
    await resolveTarget(withProduct(context([], new Set()), syncing), user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', version: '10.9; echo', inputs: {} }), AT, 'synthetic');
    assert.fail('no build to lock is refused');
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    assert.match(error.errors[0]!.fix ?? '', /circle-hub knowledge sync --product Meridian --line '10\.9; echo'）/);
  }
});

test('the sync command an answer hands the administrator puts a version line that is not plain in single quotes, where a shell expands nothing', async () => {
  const ctx = context([build('Rel_MERIDIAN_10_8_1_66', '10.8.1', true)], new Set());
  const knowledge = (ctx.deps as unknown as { knowledge: Record<string, unknown> }).knowledge;
  knowledge.ensureVersionReady = async () => ({ ok: false, root: null, searched: [], query: [], pending: { since: AT, retry_at: AT, previous: { ended: AT, reason: '合成原因' } } });
  const fixOf = async (version: string): Promise<string> => {
    try {
      await resolveTarget(ctx, user, workflow, StartRunInput.parse({ pack: 'synthetic', product: 'Meridian', version, inputs: {} }), AT, 'synthetic');
    } catch (error) {
      assert.ok(error instanceof Refusal, String(error));
      return error.errors[0]!.fix ?? '';
    }
    assert.fail('a version still being read is refused');
  };
  assert.ok((await fixOf('10.9')).endsWith('（circle-hub knowledge sync --product Meridian --line 10.9）'));
  assert.ok((await fixOf('10.9; echo')).endsWith(`（circle-hub knowledge sync --product Meridian --line '10.9; echo'）`));
  assert.ok((await fixOf('$(touch x)')).endsWith(`（circle-hub knowledge sync --product Meridian --line '$(touch x)'）`));
  assert.ok((await fixOf(`a'b`)).endsWith(`（circle-hub knowledge sync --product Meridian --line 'a'\\''b'）`));
});
