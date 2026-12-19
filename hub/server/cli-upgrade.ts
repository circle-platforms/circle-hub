// circle-hub upgrade --to <directory> [--wait <seconds>] [--node <path>] [--dry-run]: the upgrade of an instance as one command,
// built from what the platform and the server already have. In order, stopping at the first failure and naming the way back:
// the target (an unpacked release bundle, a git work tree or a directory), the compiles and device jobs that are running (the
// upgrade is refused while one is), the migrations the database still lacks, the backup, the switch (the platform's deploy: stop,
// backup, switch current, migrate, start, health, with its own recovery), records verify --shape, the packs whose versions
// changed, a last health check. One line each; --dry-run lists every step and what it would do, and changes nothing.
//
// The target's own code runs the command. The shape check reads every older record through the code that has to read it
// afterwards, and the packs are checked and published by the code that will run them, so a process running another release
// would answer about the wrong code: it is refused, naming the command of the target to run instead. Nothing opens the
// records before the switch either: the target may need migrations the database lacks, which the records refuse to start on.
import { cp, mkdir, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { versionOrder } from '../dispatch/api.ts';
import {
  PlatformError,
  activeCompilesInCluster,
  backupPath,
  createContext,
  deploy,
  deployLogPath,
  deployNode,
  exists,
  formatCompiles,
  planRelease,
  progressText,
  readCurrentRelease,
  readProgress,
  settingsOf,
  waitForActiveCompiles,
  waitForHealth,
  type ActiveCompile,
  type DeployHost,
  type DeployReport,
  type HealthResult,
  type PlatformContext,
  type ReleasePlan,
  type ReleaseRef,
  type ReleaseSource,
} from '../platform/api.ts';
import { diagnoseRecordsSchema, type RecordsSchemaCompatibility } from '../records/api.ts';
import { createPackRegistry, summarizeStored } from '../runs/api.ts';
import { terminalSafe } from './assemble/terminal.ts';
import { shapeReportLines } from './cli-admin.ts';
import { parse } from './cli-arguments.ts';
import { packCommand } from './cli-pack.ts';
import { ONE_COMMAND_TOKEN, REISSUE, Session } from './cli-session.ts';
import { UPGRADE_SYNOPSIS } from './cli-command-usage.ts';
import { CliError, UsageError } from './errors.ts';
import { discoverPackBundle, formatMissingDependencies, PackBundleError, planPackBundle, type DiscoveredBundle, type DiscoveredPack, type PublishedPackRef } from './pack-bundle.ts';
import { verifyShapes } from './records-shape.ts';

/** What a test may replace; the command itself passes nothing. */
export interface UpgradeOverrides {
  /** The environment the platform commands read (the data root, the deployment names); default the command's own. */
  environment?: NodeJS.ProcessEnv;
  /** Overrides of the platform context: the layout, the runner, the code root, the platform. */
  platform?: Partial<PlatformContext>;
  /** The host of the deploy; default the system host. */
  deployHost?: DeployHost;
  /** The compiles and device jobs that are running; default the ones the database tells. */
  activeCompiles?: () => Promise<ActiveCompile[]>;
  /** The last health check; default the health check of the deployment on its loopback port. */
  health?: (release: string) => Promise<HealthResult>;
}

export interface UpgradeArguments {
  to: string;
  /** Seconds to wait for running compiles; 0 refuses at once. */
  wait: number;
  node?: string;
  dryRun: boolean;
}

export function parseUpgradeArguments(args: readonly string[]): UpgradeArguments {
  const { values } = parse(args, { to: { type: 'string' }, wait: { type: 'string' }, node: { type: 'string' }, 'dry-run': { type: 'boolean' } }, 0);
  if (values.to === undefined || values.to === '') throw new UsageError(`参数无效：--to 没有给出。下一步：写目标版本的目录，用法：${UPGRADE_SYNOPSIS}`);
  let wait = 0;
  if (values.wait !== undefined) {
    if (!/^(?:0|[1-9][0-9]{0,3})$/.test(values.wait)) throw new UsageError(`参数无效：--wait 要是非负整数秒，给的是 ${values.wait}`);
    wait = Number(values.wait);
  }
  return { to: values.to, wait, ...(values.node === undefined ? {} : { node: values.node }), dryRun: values['dry-run'] === true };
}

export interface UpgradeTarget {
  /** The directory that was given, absolute. */
  path: string;
  kind: 'bundle' | 'release' | 'git' | 'copy';
  source: ReleaseSource;
  /** The directory with the code the release runs: app/ of a bundle, else the directory itself. */
  appRoot: string;
}

/**
 * An unpacked bundle (it has bundle.json), a release that is built already in this data root (it has release.json: releases/<id>,
 * or current), a git work tree (deployed at HEAD, as it is checked out) or any other directory (copied).
 */
export async function resolveTarget(to: string, cwd: string): Promise<UpgradeTarget> {
  const path = resolve(cwd, to);
  const info = await stat(path).catch(() => null);
  if (info === null || !info.isDirectory()) throw new CliError(`未找到：${path} 不是一个目录`, '--to 写目标版本的目录：解开的发布包、已建好的发布目录，或源码目录');
  if (await exists(join(path, 'bundle.json'))) return { path, kind: 'bundle', source: { path, bundle: true }, appRoot: join(path, 'app') };
  if (await exists(join(path, 'release.json'))) return { path, kind: 'release', source: { path, release: true }, appRoot: path };
  if (await exists(join(path, '.git'))) return { path, kind: 'git', source: { path }, appRoot: path };
  return { path, kind: 'copy', source: { path, copy: true }, appRoot: path };
}

const KIND_TEXT = { bundle: '发布包', release: '已建好的发布', git: 'git 工作区的当前提交', copy: '目录' } as const;

async function sameDirectory(left: string, right: string): Promise<boolean> {
  try {
    return (await realpath(left)) === (await realpath(right));
  } catch {
    return false;
  }
}

/** The command that runs the upgrade with the target's own code. */
function ownCommand(target: UpgradeTarget): string {
  const node = target.kind === 'bundle' ? join(target.path, 'node', 'bin', 'node') : 'node';
  return `${node} ${join(target.appRoot, 'bin', 'circle-hub')} upgrade --to ${target.path}`;
}

// ---------------------------------------------------------------- the migrations of the database

export type MigrationFacts =
  | { state: 'current' }
  | { state: 'pending'; versions: number[] }
  | { state: 'unknown'; reason: string }
  | { state: 'refused'; reason: string };

/** What the database lacks of the migrations of the code that runs this command, which are the target's. */
export function migrationFacts(diagnosis: RecordsSchemaCompatibility): MigrationFacts {
  if (diagnosis.status === 'unavailable') return { state: 'unknown', reason: '读不到数据库的迁移登记：数据库没有运行，或这个账号读不了' };
  if (diagnosis.compatible) return { state: 'current' };
  const { applied, expected } = diagnosis;
  if (applied === null) return { state: 'refused', reason: '数据库里没有迁移登记，它不是一个已部署的 Hub 数据库' };
  const unknown = applied.filter((row) => !expected.some((migration) => migration.version === row.version));
  if (unknown.length > 0) return { state: 'refused', reason: `数据库已应用的迁移 ${unknown.map((row) => row.version).join('、')} 目标版本不认识：目标版本比数据库旧，这不是升级` };
  for (const [index, row] of applied.entries()) {
    const migration = expected[index];
    if (migration === undefined || migration.version !== row.version) return { state: 'refused', reason: `数据库已应用的迁移缺了版本 ${expected[index]?.version ?? row.version}，迁移只能向前` };
    if (migration.name !== row.name || migration.sha256 !== row.sha256) return { state: 'refused', reason: `已应用的迁移 ${row.version}（${row.name}）与目标版本的不一致；已应用的迁移不能改` };
  }
  return { state: 'pending', versions: expected.slice(applied.length).map((migration) => migration.version) };
}

const pendingText = (versions: readonly number[]): string => `待应用 ${versions.length} 个（版本 ${versions.join('、')}）`;

// ---------------------------------------------------------------- the packs whose versions changed

export interface PackLoadPlan {
  /** The packs to publish, the ones they depend on first. */
  ordered: DiscoveredPack[];
  /** Why each is loaded, by id@version: a newer version of a pack the Hub has (changed), or a dependency of one (needed). */
  reasons: Map<string, 'changed' | 'needed'>;
  /** How many packs of the release are in the Hub as they are. */
  current: number;
  /** Packs the Hub has in a higher version than the release: left alone, so that an older version never replaces a newer one. */
  newer: Array<{ id: string; published: string; given: string }>;
  /** Refusals: a version the Hub has with other content, a missing dependency, a cycle. */
  problems: string[];
}

const refOf = (pack: { id: string; version: string }): string => `${pack.id}@${pack.version}`;

/**
 * The packs of the release that an upgrade loads: each pack the Hub has in another version moves to the version of the
 * release (a pack the Hub never had is left alone), together with the packs these depend on that the Hub does not have. A
 * version the Hub has with other content is a refusal; a pack the Hub has in a higher version is left as it is.
 */
export function planPackLoad(discovered: DiscoveredBundle | null, published: readonly PublishedPackRef[]): PackLoadPlan {
  const packs = discovered?.packs ?? [];
  const active = published.filter((item) => !item.withdrawn && (!item.space || item.space === 'team'));
  const byRef = new Map(active.map((item) => [refOf(item), item]));
  const ids = new Set(active.map((item) => item.id));
  const highest = (id: string): string | null =>
    active.filter((item) => item.id === id).reduce<string | null>((top, item) => (top === null || versionOrder(item.version, top) > 0 ? item.version : top), null);
  const problems: string[] = [];
  const newer: PackLoadPlan['newer'] = [];
  const changed: DiscoveredPack[] = [];
  let current = 0;
  for (const pack of packs) {
    const same = byRef.get(refOf(pack));
    if (same !== undefined) {
      if (same.digest === pack.digest) current += 1;
      else problems.push(`${refOf(pack)} 已经发布，内容和发布包里的不同；内容变了，版本号也要变`);
      continue;
    }
    if (!ids.has(pack.id)) continue;
    const top = highest(pack.id);
    if (top !== null && versionOrder(top, pack.version) > 0) {
      newer.push({ id: pack.id, published: top, given: pack.version });
      continue;
    }
    changed.push(pack);
  }
  const selected = new Map(changed.map((pack) => [refOf(pack), pack]));
  const reasons = new Map<string, 'changed' | 'needed'>(changed.map((pack) => [refOf(pack), 'changed']));
  const queue = [...changed];
  for (let pack = queue.pop(); pack !== undefined; pack = queue.pop()) {
    for (const dependency of pack.dependencies) {
      if (dependency.personalSpace) continue;
      if (dependency.version === null ? ids.has(dependency.pack) : byRef.has(`${dependency.pack}@${dependency.version}`)) continue;
      for (const candidate of packs) {
        if (candidate.id !== dependency.pack || (dependency.version !== null && candidate.version !== dependency.version) || selected.has(refOf(candidate))) continue;
        selected.set(refOf(candidate), candidate);
        reasons.set(refOf(candidate), 'needed');
        queue.push(candidate);
      }
    }
  }
  if (selected.size === 0) return { ordered: [], reasons, current, newer, problems };
  const planned = planPackBundle({ mode: 'bundle', packs: [...selected.values()] }, published);
  if (planned.duplicate !== null) problems.push(planned.duplicate);
  if (planned.cycle !== null) problems.push(planned.cycle);
  if (planned.missing.length > 0) problems.push(formatMissingDependencies(planned.missing));
  return { ordered: planned.ordered, reasons, current, newer, problems };
}

function packText(plan: PackLoadPlan): string {
  const left = plan.newer.length > 0 ? `；${plan.newer.length} 个包在 Hub 里的版本比发布包里的高，不动` : '';
  if (plan.ordered.length === 0) return plan.current + plan.newer.length === 0 ? '发布包里没有 Hub 已经有的包，没有要载入的' : `没有要载入的：发布包里的 ${plan.current} 个包已是 Hub 里的版本${left}`;
  const changed = plan.ordered.filter((pack) => plan.reasons.get(refOf(pack)) === 'changed').length;
  const needed = plan.ordered.length - changed;
  const shown = plan.ordered.slice(0, 6).map(refOf).join('、') + (plan.ordered.length > 6 ? `等 ${plan.ordered.length} 个` : '');
  return `载入 ${plan.ordered.length} 个包（版本有变化的 ${changed} 个${needed > 0 ? `，它们依赖而 Hub 里没有的 ${needed} 个` : ''}）：${shown}${left}`;
}

/** A session whose lines print two spaces in, so that what a command says under a step stays under it; the token and the records are the parent's. */
class NestedSession extends Session {
  readonly #parent: Session;
  constructor(parent: Session) {
    super(parent.ctx, parent.options);
    this.#parent = parent;
  }
  override out(line: string): void {
    this.ctx.io.stdout(`  ${terminalSafe(line)}`);
  }
  override err(line: string): void {
    this.ctx.io.stderr(`  ${terminalSafe(line)}`);
  }
  override operatorToken(): Promise<string | null> {
    return this.#parent.operatorToken();
  }
  override records(): ReturnType<Session['records']> {
    return this.#parent.records();
  }
}

/** Publishes the planned packs as one folder (pack publish --stage), which checks every pack before it writes the first and publishes in dependency order. */
async function loadPacks(session: Session, plan: PackLoadPlan): Promise<void> {
  const stage = await mkdtemp(join(tmpdir(), 'circle-hub-upgrade-'));
  const nested = new NestedSession(session);
  try {
    for (const pack of plan.ordered) {
      await mkdir(join(stage, pack.relativePath, '..'), { recursive: true });
      await cp(pack.dir, join(stage, pack.relativePath), { recursive: true, filter: (path) => !['node_modules', '.git'].includes(basename(path)) });
    }
    if ((await packCommand(nested, ['publish', stage, '--stage'])) !== 0) throw new CliError('包没有载入完');
  } finally {
    await nested.close().catch(() => {});
    await rm(stage, { recursive: true, force: true });
  }
}

async function packsOf(session: Session, appRoot: string, registry: { publications(): Promise<PublishedPackRef[]> }): Promise<PackLoadPlan> {
  const root = join(appRoot, 'packs');
  let discovered: DiscoveredBundle | null = null;
  try {
    if (await exists(root)) discovered = await discoverPackBundle(root);
  } catch (error) {
    if (error instanceof PackBundleError) throw new CliError(`内容无效：发布包里的包读不了：${error.message}`, '检查发布包是否完整');
    throw error;
  }
  return planPackLoad(discovered, await registry.publications());
}

// ---------------------------------------------------------------- the command

const STEPS = ['目标版本', '编译和测试执行作业', '数据库迁移', '备份', '切换', '记录形状', '载入包', '健康检查'] as const;

interface Refusal {
  message: string;
  hint: string;
}

interface Inspection {
  plan: ReleasePlan;
  current: ReleaseRef;
  /** The target is the release that runs: nothing to switch, the checks after the switch are still done. */
  resume: boolean;
}

/** A step that said what went wrong itself: the command only adds the way back. */
class StepFailed extends CliError {}

async function inspect(session: Session, context: PlatformContext, target: UpgradeTarget): Promise<Inspection | Refusal> {
  const current = await readCurrentRelease(context.layout);
  if (current === undefined) {
    return { message: '未找到：这个数据根里没有部署过的发布（没有 current），不是平台命令部署的实例', hint: '这条命令只升级 circle-hub deploy 或安装脚本部署的实例；手写系统单元的实例按管理员手册的路线 B 升级，第一次部署用 circle-hub deploy' };
  }
  const pending = await readProgress(context.layout);
  if (pending !== undefined) return { message: `已被占用：${progressText(pending)}`, hint: `先运行 circle-hub ${pending.operation} 完成它` };
  if (!(await sameDirectory(context.codeRoot, target.appRoot))) {
    return { message: '冲突：运行这条命令的不是目标版本的代码', hint: `用目标版本自己的命令：${ownCommand(target)}` };
  }
  try {
    const plan = await planRelease(target.source, { layout: context.layout, runner: context.runner, env: context.env, git: context.git, log: (line) => session.out(line) });
    return { plan, current, resume: plan.id === current.id };
  } catch (error) {
    if (error instanceof PlatformError) return { message: `参数无效：${error.message}`, hint: error.hint ?? '检查目标版本的目录后重试' };
    throw error;
  }
}

export async function upgradeCommand(session: Session, args: readonly string[]): Promise<number> {
  const values = parseUpgradeArguments(args);
  const dry = values.dryRun;
  const overrides = session.options.upgrade ?? {};
  // The session took the operator token out of this environment: nothing the platform starts sees it.
  const context = createContext(overrides.environment ?? session.ctx.io.env, { log: (line) => session.out(line), ...overrides.platform });
  // `current` is the release in force of this data root (a directory of that name here is ./current).
  const target = await resolveTarget(values.to === 'current' ? context.layout.current : values.to, session.ctx.io.cwd);
  const settings = await settingsOf(context);
  const retry = `circle-hub upgrade --to ${target.path}`;
  const say = (index: number, text: string): void => session.out(`[${index + 1}/${STEPS.length}] ${STEPS[index]}：${text}`);
  const refusals: string[] = [];
  /** A refusal: a dry run lists it and goes on; a real run says the step failed and stops with the refusal. */
  const refuse = (index: number, refusal: Refusal): void => {
    if (!dry) {
      say(index, '失败');
      throw new CliError(refusal.message, refusal.hint);
    }
    refusals.push(refusal.message);
    say(index, `会被拒绝：${refusal.message}。${refusal.hint}`);
  };
  const finish = (resume: boolean): number => {
    if (refusals.length > 0) {
      session.out(`试运行结束：有 ${refusals.length} 处会被拒绝，没有改动任何东西`);
      return 1;
    }
    session.out(`试运行结束：没有改动任何东西${resume ? '；目标版本已经是当前发布，实际运行只做记录形状、载入包和健康检查' : ''}`);
    return 0;
  };
  session.out(`${dry ? '升级试运行（不改动任何东西）' : '升级'}：${KIND_TEXT[target.kind]} ${target.path}`);

  // 1. the target
  const first = await inspect(session, context, target);
  if ('message' in first) {
    refuse(0, first);
    for (let index = 1; index < STEPS.length; index++) say(index, '没有检查：目标版本还没有确定');
    return finish(false);
  }
  const { plan, current, resume } = first;
  say(0, resume
    ? `发布 ${plan.id} 就是当前发布，不切换；只做记录形状、载入包和健康检查`
    : `发布 ${plan.id}（${plan.version === undefined ? KIND_TEXT[target.kind] : `发布包 ${plan.version}`}，${plan.reused ? '已经建好，沿用' : '将建立'}）；当前发布 ${current.id}`);

  // 2. the compiles and device jobs that are running
  const running = overrides.activeCompiles ?? (() => activeCompilesInCluster(context, current));
  if (resume) say(1, '不切换，不用检查');
  else if (dry || values.wait === 0) {
    const active = await running();
    if (active.length === 0) say(1, '没有进行中的');
    else refuse(1, { message: `已被占用：仍有 ${active.length} 项进行中的编译或测试执行作业：${formatCompiles(active)}`, hint: '等它们结束后重跑，或用 --wait <秒> 等它们' });
  } else {
    try {
      await waitForActiveCompiles({ activeCompiles: running, log: async () => {}, note: (message) => session.out(message), interrupted: () => undefined }, current, values.wait * 1000, 1000, retry);
    } catch (error) {
      say(1, '失败');
      throw error;
    }
    say(1, '没有进行中的');
  }

  // 3. the migrations
  let facts: MigrationFacts = { state: 'current' };
  if (resume) say(2, '不切换，不用检查');
  else {
    facts = migrationFacts(await diagnoseRecordsSchema(session.config()));
    if (facts.state === 'refused') refuse(2, { message: `冲突：${facts.reason}`, hint: '这条命令只往新版本升级；要回到旧版本用 circle-hub rollback' });
    else say(2, facts.state === 'pending' ? pendingText(facts.versions) : facts.state === 'unknown' ? `未知：${facts.reason}` : '没有待应用的迁移');
  }

  // The operator token is needed after the switch; finding that out then would be late.
  const noToken: Refusal | null = (await session.operatorToken()) === null
    ? { message: '无权限：没有找到操作令牌，记录形状和载入包要用它', hint: `先运行 ${REISSUE}，或${ONE_COMMAND_TOKEN}` }
    : null;

  /** The packs to load, read before the switch: only a database at the target's schema can be read by the target's records. */
  const readyPacks = async (): Promise<PackLoadPlan | { unknown: string }> => {
    try {
      const kit = await session.records();
      return await packsOf(session, target.appRoot, createPackRegistry({ records: kit, extractDir: join(session.config().dataDir, 'packs') }));
    } catch (error) {
      if (error instanceof CliError) throw error;
      return { unknown: (error as Error).message };
    }
  };

  if (dry) {
    if (resume) {
      say(3, '不切换，不需要');
      say(4, '不需要');
    } else {
      say(3, `停服务之后、切换之前做一份完整备份；失败时恢复它，回滚也要用它${facts.state === 'pending' ? '（有待应用的迁移，这份备份必不可少）' : ''}`);
      say(4, `停服务、切换 current、${facts.state === 'current' ? '' : '应用迁移、'}启动服务、等健康检查；任何一步失败都恢复备份并切回上一版`);
    }
    say(5, '切换之后读出全部记录，检查都读成现行形状（只读，不写任何记录）');
    if (noToken !== null) refuse(6, noToken);
    else if (facts.state === 'pending' || facts.state === 'unknown') say(6, '未知：数据库要切换之后才迁移到目标版本，已发布的包要到那时才读得到');
    else if (facts.state === 'refused') say(6, '没有检查：数据库与目标版本不合');
    else {
      const loading = await readyPacks();
      if ('unknown' in loading) say(6, `未知：读不到已发布的包（${loading.unknown}）`);
      else if (loading.problems.length > 0) refuse(6, { message: `内容无效：载入包的检查发现问题：${loading.problems.join('；')}`, hint: '检查发布包里的包，或换一个发布包' });
      else say(6, packText(loading));
    }
    say(7, `最后确认一次服务应答，并且是发布 ${plan.id}`);
    return finish(resume);
  }
  if (noToken !== null) refuse(6, noToken);
  // A pack that cannot be loaded is found out before the switch when the database can be read now.
  if (facts.state === 'current') {
    const loading = await readyPacks();
    if (!('unknown' in loading) && loading.problems.length > 0) refuse(6, { message: `内容无效：载入包的检查发现问题：${loading.problems.join('；')}`, hint: '检查发布包里的包，或换一个发布包' });
  }

  // ---- from here on things change
  let report: DeployReport | undefined;
  if (!resume) {
    try {
      const node = await deployNode(context, values.node);
      report = await deploy(node === undefined ? context : { ...context, nodePath: node }, target.source, overrides.deployHost, {
        compileGraceMs: values.wait * 1000,
        retry,
        onStep: (event) => {
          if (event.step === 'backup' && event.detail !== undefined) say(3, `已做：${event.detail}`);
        },
      });
    } catch (error) {
      // The deploy says by itself what it undid and what is left; before anything changed it says so.
      say(4, '失败');
      throw error;
    }
    say(4, `current 已指向发布 ${report.release}（上一版 ${report.previous ?? '没有'}）；${facts.state === 'pending' ? `迁移已应用（版本 ${facts.versions.join('、')}）；` : ''}服务已启动，健康检查正常`);
  } else {
    say(3, '不切换，不需要');
    say(4, '不需要');
  }
  const release = report?.release ?? plan.id;
  const wayBack = (index: number): string =>
    report === undefined
      ? `这次没有切换；排除原因后再运行 ${retry}，它只做${STEPS[index]}和后面的步骤`
      : `升级已经切换到发布 ${report.release}，${STEPS[index]}失败。要回滚：运行 circle-hub rollback，回到发布 ${report.previous ?? '上一版'}，恢复部署前备份 ${backupPath(context.layout, report.backup)}（备份之后写入的数据不保留）；排除原因后也可以再运行 ${retry}，它跳过切换，只做${STEPS[index]}和后面的步骤`;
  let index = 5;
  try {
    // 6. the shapes of the records
    const kit = await session.records();
    const shapes = await verifyShapes(kit.store, { recompute: (run, result) => summarizeStored(kit.store, run, result) });
    if (shapes.refused > 0) {
      say(5, `错误：${shapes.refused} 条记录读不成现行形状`);
      for (const line of shapeReportLines(shapes)) session.out(`  ${line}`);
      throw new StepFailed(`内容无效：${shapes.refused} 条记录读不成现行形状`, '按上面的记录编号逐条检查：从备份恢复，或把摘要告诉维护者，请他补换算规则');
    }
    const total = (key: 'read' | 'converted' | 'current'): number => shapes.counts.reduce((sum, row) => sum + row[key], 0);
    say(5, `正确：读取 ${total('read')} 条，换算 ${total('converted')} 条，已是现行 ${total('current')} 条，拒绝 0 条`);
    // 7. the packs whose versions changed
    index = 6;
    await session.admin();
    const loading = await packsOf(session, target.appRoot, createPackRegistry({ records: kit, extractDir: join(session.config().dataDir, 'packs') }));
    if (loading.problems.length > 0) {
      say(6, `错误：${loading.problems.join('；')}`);
      throw new StepFailed('内容无效：载入包的检查发现问题', '检查发布包里的包，或换一个发布包');
    }
    say(6, packText(loading));
    if (loading.ordered.length > 0) await loadPacks(session, loading);
    // 8. the last health check
    index = 7;
    const health = overrides.health === undefined
      ? await waitForHealth(settings.port, { totalMs: 15_000, host: settings.listenHost, authority: settings.allowedHosts?.[0], release }).catch((error: unknown): HealthResult => ({ ok: false, error: (error as Error).message }))
      : await overrides.health(release);
    if (!health.ok) {
      say(7, `错误：服务没有应答发布 ${release}：${health.error ?? (health.status === undefined ? '没有应答' : `HTTP ${health.status}`)}`);
      throw new StepFailed('暂时不可用：切换之后服务没有应答', '看服务的日志，等服务恢复后重试');
    }
    say(7, `正常（发布 ${health.release ?? release}）`);
  } catch (error) {
    const hint = error instanceof CliError ? error.hint : typeof (error as { hint?: unknown })?.hint === 'string' ? (error as { hint: string }).hint : null;
    if (!(error instanceof StepFailed)) say(index, '失败');
    throw new CliError(error instanceof Error ? error.message : String(error), [hint, wayBack(index)].filter((part) => part !== null && part !== '').join('；'));
  }
  session.out(report === undefined
    ? `升级完成：发布 ${release} 本来就是当前发布，已检查记录形状、载入包并确认服务正常`
    : `升级完成：发布 ${report.release}（上一版 ${report.previous ?? '没有'}）；部署前备份 ${backupPath(context.layout, report.backup)}；要回滚运行 circle-hub rollback；日志 ${deployLogPath(context)}`);
  return 0;
}
