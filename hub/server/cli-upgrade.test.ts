// circle-hub upgrade: the arguments, the target, the migrations and the packs it finds, and the whole command in-process on a
// temporary socket-only PostgreSQL (hub/server/assemble/test-cli.ts) with the platform's deploy driven against an in-memory host
// that stands for the service, the releases and the backups. The real pieces are the ones the command is made of: the release
// plan on a directory, the schema journal of the database, the shape check of the records and the pack publication. Synthetic
// data only.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { ensureLayout, layoutAt, newSettingsFile, planRelease, readCurrentRelease, writeSettingsFile, type ActiveCompile, type DeployHost, type DeploymentEntry, type HealthResult, type Layout, type OperationProgress, type ReleaseRef } from '../platform/api.ts';
import { freePort, socketPort } from '../platform/test-support.ts';
import { canonicalize, currentRecordMigrations, newId, recordDigest, type RecordsSchemaCompatibility } from '../records/api.ts';
import { osIsolationAvailable } from '../rules/api.ts';
import { writePack } from '../runs/packs/testing/builder.ts';
import type { AssemblyModule } from './api.ts';
import { createAssembly } from './assemble/hub.ts';
import { memoryOperatorTokens } from './assemble/operator-token.ts';
import { openCliHarness, type CliHarness, type Deployment, type RunResult } from './assemble/test-cli.ts';
import { reviewPack } from './assemble/test-packs.ts';
import { adminCommands, type AdminCommandOptions } from './cli-admin.ts';
import { migrationFacts, parseUpgradeArguments, planPackLoad, resolveTarget, type UpgradeOverrides } from './cli-upgrade.ts';
import { UsageError } from './errors.ts';
import type { DiscoveredBundle, DiscoveredPack, PublishedPackRef } from './pack-bundle.ts';

let harness: CliHarness;
let requireOsIsolation: boolean;
const scratchDirs: string[] = [];
async function scratch(prefix = 'cu-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  scratchDirs.push(dir);
  return dir;
}

before(async () => {
  harness = await openCliHarness();
  requireOsIsolation = await osIsolationAvailable();
});
after(async () => {
  await harness?.close();
  for (const dir of scratchDirs) await rm(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the arguments and the target

describe('the arguments and the target', () => {
  test('--to is required, --wait is a count of seconds, and nothing else is accepted', () => {
    assert.deepEqual(parseUpgradeArguments(['--to', '/synthetic/release']), { to: '/synthetic/release', wait: 0, dryRun: false });
    assert.deepEqual(parseUpgradeArguments(['--to', 'x', '--wait', '30', '--node', '/synthetic/node', '--dry-run']), { to: 'x', wait: 30, node: '/synthetic/node', dryRun: true });
    for (const args of [[], ['--dry-run'], ['--to', '']]) assert.throws(() => parseUpgradeArguments(args), (error: unknown) => error instanceof UsageError && /^参数无效：--to 没有给出/.test(error.message), args.join(' '));
    for (const wait of ['1.5', 'abc', '99999']) assert.throws(() => parseUpgradeArguments(['--to', 'x', '--wait', wait]), (error: unknown) => error instanceof UsageError && /^参数无效：--wait 要是非负整数秒/.test(error.message), wait);
    assert.throws(() => parseUpgradeArguments(['--to', 'x', '--wait', '-1']), UsageError, 'a negative count is refused by the option parser');
    assert.throws(() => parseUpgradeArguments(['--to', 'x', '--commit', 'abc']), UsageError, 'a release is deployed as it stands: no commit to choose');
    assert.throws(() => parseUpgradeArguments(['--to', 'x', 'extra']), UsageError);
  });

  test('a directory with bundle.json is a bundle, one with release.json a built release, one with .git a work tree, any other a copy; a missing one is not found', async () => {
    const root = await scratch();
    const bundle = join(root, 'bundle');
    const built = join(root, 'built');
    const tree = join(root, 'tree');
    const plain = join(root, 'plain');
    for (const dir of [join(bundle, 'app'), built, join(tree, '.git'), plain]) await mkdir(dir, { recursive: true });
    await writeFile(join(bundle, 'bundle.json'), '{}');
    await writeFile(join(built, 'release.json'), '{}');
    assert.deepEqual(await resolveTarget('built', root), { path: built, kind: 'release', source: { path: built, release: true }, appRoot: built });
    assert.deepEqual(await resolveTarget('bundle', root), { path: bundle, kind: 'bundle', source: { path: bundle, bundle: true }, appRoot: join(bundle, 'app') });
    assert.deepEqual(await resolveTarget(tree, root), { path: tree, kind: 'git', source: { path: tree }, appRoot: tree });
    assert.deepEqual(await resolveTarget('plain', root), { path: plain, kind: 'copy', source: { path: plain, copy: true }, appRoot: plain });
    await assert.rejects(resolveTarget('missing', root), (error: unknown) => /^未找到：.*不是一个目录$/.test((error as Error).message));
    await writeFile(join(root, 'a-file'), 'x');
    await assert.rejects(resolveTarget('a-file', root), /未找到/);
  });
});

// ---------------------------------------------------------------- the migrations

describe('the migrations of the database', () => {
  const expected = [1, 2, 3, 4].map((version) => ({ version, name: `synthetic_${version}`, sha256: String(version).repeat(64) }));
  const diagnosis = (applied: RecordsSchemaCompatibility['applied'], status: RecordsSchemaCompatibility['status'] = 'incompatible'): RecordsSchemaCompatibility => ({
    status,
    compatible: status === 'unavailable' ? null : status === 'compatible',
    expected,
    applied,
    problems: [],
  });

  test('a journal that is a prefix of the target names what is pending; a complete one has nothing pending', () => {
    assert.deepEqual(migrationFacts(diagnosis(expected, 'compatible')), { state: 'current' });
    assert.deepEqual(migrationFacts(diagnosis(expected.slice(0, 2))), { state: 'pending', versions: [3, 4] });
    assert.deepEqual(migrationFacts(diagnosis(expected.slice(0, 3))), { state: 'pending', versions: [4] });
  });

  test('a database that cannot be read is unknown, never current', () => {
    assert.equal(migrationFacts(diagnosis(null, 'unavailable')).state, 'unknown');
  });

  test('a database newer than the target, a changed migration, a gap and a missing journal are refused with the reason', () => {
    const newer = migrationFacts(diagnosis([...expected, { version: 5, name: 'from_a_newer_hub', sha256: '5'.repeat(64) }]));
    assert.equal(newer.state, 'refused');
    assert.match((newer as { reason: string }).reason, /已应用的迁移 5 目标版本不认识：目标版本比数据库旧，这不是升级/);
    const changed = migrationFacts(diagnosis([expected[0]!, { ...expected[1]!, sha256: '0'.repeat(64) }]));
    assert.match((changed as { reason: string }).reason, /已应用的迁移 2（synthetic_2）与目标版本的不一致；已应用的迁移不能改/);
    const gap = migrationFacts(diagnosis([expected[0]!, expected[2]!]));
    assert.match((gap as { reason: string }).reason, /缺了版本 2，迁移只能向前/);
    const none = migrationFacts(diagnosis(null));
    assert.match((none as { reason: string }).reason, /没有迁移登记/);
  });
});

// ---------------------------------------------------------------- the packs

describe('the packs whose versions changed', () => {
  const pack = (id: string, version: string, dependencies: DiscoveredPack['dependencies'] = [], digest = `digest-${id}-${version}`): DiscoveredPack => ({
    dir: `/synthetic/${id}`, relativePath: `workflow/${id}`, id, version, kind: 'workflow', digest, dependencies,
  });
  const dependency = (name: string, version: string | null = null): DiscoveredPack['dependencies'][number] => ({ via: 'dependencies', pack: name, version, personalSpace: false });
  const bundle = (...packs: DiscoveredPack[]): DiscoveredBundle => ({ mode: 'bundle', packs });
  const published = (id: string, version: string, extra: Partial<PublishedPackRef> = {}): PublishedPackRef => ({ id, version, kind: 'workflow', digest: `digest-${id}-${version}`, ...extra });

  test('a pack the Hub has in another version moves to the release version; one it never had is left alone', () => {
    const plan = planPackLoad(bundle(pack('alpha', '1.1.0'), pack('beta', '2.0.0'), pack('gamma', '1.0.0')), [published('alpha', '1.0.0'), published('gamma', '1.0.0')]);
    assert.deepEqual(plan.ordered.map((item) => `${item.id}@${item.version}`), ['alpha@1.1.0']);
    assert.equal(plan.current, 1, 'gamma is in the Hub as it is');
    assert.deepEqual(plan.problems, []);
    assert.deepEqual(plan.newer, []);
  });

  test('a pack the Hub has in a higher version is not replaced by an older one', () => {
    const plan = planPackLoad(bundle(pack('alpha', '1.1.0')), [published('alpha', '1.2.0'), published('alpha', '1.0.0')]);
    assert.deepEqual(plan.ordered, []);
    assert.deepEqual(plan.newer, [{ id: 'alpha', published: '1.2.0', given: '1.1.0' }]);
  });

  test('a version the Hub has with other content is a refusal, and a withdrawn version counts for nothing', () => {
    const other = planPackLoad(bundle(pack('alpha', '1.0.0')), [published('alpha', '1.0.0', { digest: 'another-content' })]);
    assert.match(other.problems.join(), /alpha@1\.0\.0 已经发布，内容和发布包里的不同/);
    const withdrawn = planPackLoad(bundle(pack('alpha', '1.1.0')), [published('alpha', '1.0.0', { withdrawn: true })]);
    assert.deepEqual(withdrawn.ordered, [], 'a pack whose every version is withdrawn is a pack the Hub does not have');
  });

  test('what a changed pack depends on and the Hub lacks is loaded too, first', () => {
    const plan = planPackLoad(
      bundle(pack('alpha', '1.1.0', [dependency('skill-one'), dependency('skill-two', '2.0.0'), dependency('skill-known')]), pack('skill-one', '1.0.0'), pack('skill-two', '2.0.0', [dependency('skill-one')]), pack('skill-known', '3.0.0'), pack('unrelated', '9.9.9')),
      [published('alpha', '1.0.0'), published('skill-known', '3.0.0')],
    );
    assert.deepEqual(plan.ordered.map((item) => item.id), ['skill-one', 'skill-two', 'alpha']);
    assert.equal(plan.current, 1, 'skill-known is in the Hub as it is, and what depends on it is satisfied');
    assert.equal(plan.reasons.get('alpha@1.1.0'), 'changed');
    assert.equal(plan.reasons.get('skill-one@1.0.0'), 'needed');
    assert.equal(plan.reasons.get('skill-two@2.0.0'), 'needed');
    assert.deepEqual(plan.problems, []);
  });

  test('a dependency that is neither in the release nor in the Hub is named', () => {
    const plan = planPackLoad(bundle(pack('alpha', '1.1.0', [dependency('lost-skill')])), [published('alpha', '1.0.0')]);
    assert.match(plan.problems.join(), /lost-skill/);
    assert.deepEqual(plan.ordered, []);
  });

  test('no packs directory and no published packs plan nothing', () => {
    assert.deepEqual(planPackLoad(null, []).ordered, []);
    assert.deepEqual(planPackLoad(bundle(pack('alpha', '1.0.0')), []).ordered, []);
  });
});

// ---------------------------------------------------------------- the whole command

const ROOT_ADMIN = '根管理员';
const OLD: ReleaseRef = { id: 'aaaaaaaaaaaa', dir: '' };
const BACKUP = '20261130T120000Z-pre-deploy';

/** The service, the releases and the backups of a deployment, in memory: what the platform's deploy drives. */
class FakeHost implements DeployHost {
  readonly calls: string[] = [];
  readonly notes: string[] = [];
  current: ReleaseRef;
  loaded = true;
  /** The new release does not answer its health check. */
  unhealthy = false;
  /** What the migration of the new release does to the database. */
  onMigrate: () => Promise<void> = async () => {};
  progress: OperationProgress | undefined;
  readonly #history: DeploymentEntry[] = [];
  readonly #layout: Layout;
  readonly #old: ReleaseRef;
  readonly #next: ReleaseRef;

  constructor(layout: Layout, old: ReleaseRef, next: ReleaseRef) {
    this.#layout = layout;
    this.#old = old;
    this.#next = next;
    this.current = old;
  }

  async log(): Promise<void> {}
  note(message: string): void {
    this.notes.push(message);
  }
  async currentRelease(): Promise<ReleaseRef | undefined> {
    return this.current;
  }
  async findRelease(id: string): Promise<ReleaseRef | undefined> {
    return [this.#old, this.#next].find((release) => release.id === id);
  }
  async serviceLoaded(): Promise<boolean> {
    return this.loaded;
  }
  async stopService(): Promise<void> {
    this.calls.push('stopService');
    this.loaded = false;
  }
  async unloadService(): Promise<void> {
    this.calls.push('unloadService');
    this.loaded = false;
  }
  async startService(release: ReleaseRef): Promise<void> {
    this.calls.push(`startService:${release.id}`);
    this.loaded = true;
  }
  async portBusy(): Promise<boolean> {
    return false;
  }
  async startDatabase(release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`startDatabase:${release?.id ?? 'own'}`);
  }
  async stopDatabase(release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`stopDatabase:${release?.id ?? 'own'}`);
  }
  async backup(label: string): Promise<string> {
    this.calls.push(`backup:${label}`);
    return BACKUP;
  }
  async verifyBackup(): Promise<void> {}
  async prepareRelease(): Promise<ReleaseRef> {
    this.calls.push('prepareRelease');
    await mkdir(this.#next.dir, { recursive: true });
    await writeFile(join(this.#next.dir, 'release.json'), JSON.stringify({ schema: 'circle-hub-release@1', id: this.#next.id, created_at: '2026-11-30T12:00:00.000Z' }));
    return this.#next;
  }
  async checkRelease(release: ReleaseRef): Promise<void> {
    this.calls.push(`checkRelease:${release.id}`);
  }
  async switchCurrent(release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`switchCurrent:${release?.id ?? 'none'}`);
    await rm(this.#layout.current, { force: true });
    if (release !== undefined) await symlink(join('releases', release.id), this.#layout.current);
    this.current = release ?? this.#old;
  }
  async migrate(release: ReleaseRef): Promise<void> {
    this.calls.push(`migrate:${release.id}`);
    await this.onMigrate();
  }
  async waitHealthy(release: ReleaseRef): Promise<void> {
    this.calls.push(`waitHealthy:${release.id}`);
    if (this.unhealthy && release.id === this.#next.id) throw new Error('the new release does not answer its health check');
  }
  async setAside(reason: string): Promise<string | undefined> {
    this.calls.push(`setAside:${reason}`);
    return `/synthetic/set-aside/${reason}`;
  }
  async restore(name: string, release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`restore:${name}:${release?.id ?? 'own'}`);
  }
  async recordDeployment(entry: DeploymentEntry): Promise<void> {
    this.calls.push('record');
    this.#history.push(entry);
  }
  async lastDeployment(): Promise<DeploymentEntry | undefined> {
    return this.#history.at(-1);
  }
  async loadProgress(): Promise<OperationProgress | undefined> {
    return this.progress;
  }
  async saveProgress(progress: OperationProgress): Promise<void> {
    this.progress = progress;
  }
  async clearProgress(): Promise<void> {
    this.progress = undefined;
  }
  interrupted(): string | undefined {
    return undefined;
  }
}

interface Fixture {
  deployment: Deployment;
  tokens: ReturnType<typeof memoryOperatorTokens>;
  layout: Layout;
  /** The directory given to --to: a copy of a release, with the packs of its release. */
  target: string;
  next: ReleaseRef;
  host: FakeHost;
  run(args: string[], overrides?: UpgradeOverrides): Promise<RunResult>;
  /** Runs any command of the CLI against the deployment, with what the upgrade command is given. */
  cli(argv: string[], upgrade?: UpgradeOverrides): Promise<RunResult>;
  /** What the database holds, as its owner. */
  owner<T>(use: (client: pg.Client) => Promise<T>): Promise<T>;
}

/** Everything the command line shows of the steps: the lines that begin with [n/8]. */
const stepLines = (result: RunResult): string[] => result.out.filter((line) => /^\[\d\/8\] /.test(line));

async function openFixture(options: { migrate?: boolean } = {}): Promise<Fixture> {
  const deployment = await harness.deployment({ migrate: options.migrate });
  const tokens = memoryOperatorTokens(null, '测试令牌存储');
  const commandOptions = (upgrade: UpgradeOverrides = {}): AdminCommandOptions => ({ tokens: () => tokens, assembly: { requireOsIsolation, resourceCacheMs: 0 }, upgrade });
  const cli = (argv: string[], upgrade?: UpgradeOverrides): Promise<RunResult> => {
    const module: AssemblyModule = {
      assemble: createAssembly(commandOptions().assembly),
      registerCommands: (register) => {
        for (const command of adminCommands(commandOptions(upgrade))) register(command);
      },
    };
    return deployment.run(argv, { assembly: async () => module, operatorTokens: () => tokens });
  };
  assert.equal((await cli(['init-admin', ROOT_ADMIN])).code, 0);
  assert.equal((await cli(['pack', 'grant-publish', ROOT_ADMIN])).code, 0);
  const root = await scratch();
  // The pack of the Hub, one version behind the pack of the release.
  const published = await writePack(join(root, 'published', 'demo-check'), reviewPack('1.0.0'));
  const loaded = await cli(['pack', 'publish', published.dir]);
  assert.equal(loaded.code, 0, loaded.text);

  const layout = layoutAt(join(root, 'platform'));
  await ensureLayout(layout);
  await writeSettingsFile(layout, newSettingsFile({ environment: 'test', port: await freePort(), database: { port: socketPort() } }));
  const old: ReleaseRef = { id: OLD.id, dir: join(layout.releases, OLD.id) };
  await mkdir(old.dir, { recursive: true });
  await writeFile(join(old.dir, 'release.json'), JSON.stringify({ schema: 'circle-hub-release@1', id: old.id, created_at: '2026-11-01T00:00:00.000Z' }));
  await symlink(join('releases', old.id), layout.current);

  const target = join(root, 'target');
  await mkdir(join(target, 'bin'), { recursive: true });
  await mkdir(join(target, 'hub'), { recursive: true });
  await writeFile(join(target, 'bin', 'circle-hub'), '#!/usr/bin/env node\n');
  await writeFile(join(target, 'package.json'), '{"name":"synthetic-release","type":"module"}\n');
  await writeFile(join(target, 'package-lock.json'), '{"lockfileVersion":3}\n');
  await writeFile(join(target, 'hub', 'synthetic.ts'), 'export const value = 1;\n');
  await writePack(join(target, 'packs', 'workflow', 'demo-check'), reviewPack('1.0.1'));
  const plan = await planRelease({ path: target, copy: true }, { layout });
  const next: ReleaseRef = { id: plan.id, dir: plan.dir };
  const host = new FakeHost(layout, old, next);
  const platform = { layout, platform: 'darwin' as const, nodePath: process.execPath, codeRoot: target, launchAgentsDir: join(root, 'agents') };
  const healthy = async (release: string): Promise<HealthResult> => ({ ok: true, status: 200, release });
  return {
    deployment, tokens, layout, target, next, host,
    cli: (argv, upgrade) => cli(argv, upgrade),
    run: (args, overrides = {}) => cli(['upgrade', '--to', target, ...args], { environment: { CIRCLE_HUB_DATA_DIR: layout.root }, platform, deployHost: host, activeCompiles: async () => [], health: healthy, ...overrides }),
    async owner(use) {
      const client = new pg.Client({ host: harness.postgres.socketDir, port: harness.postgres.config.port, user: harness.postgres.config.user, database: deployment.env.CIRCLE_HUB_DATABASE_NAME });
      await client.connect();
      try {
        return await use(client);
      } finally {
        await client.end();
      }
    },
  };
}

/** The last migration of the code is not in the database's journal: it is pending, as it is in a database of an older release. */
async function forgetLastMigration(fixture: Fixture): Promise<number> {
  const last = currentRecordMigrations().at(-1)!;
  await fixture.owner((client) => client.query('DELETE FROM schema_migrations WHERE version = $1', [last.version]));
  fixture.host.onMigrate = () => fixture.owner(async (client) => {
    await client.query('INSERT INTO schema_migrations (version, name, sha256) VALUES ($1, $2, $3)', [last.version, last.name, last.sha256]);
  });
  return last.version;
}

const packVersions = async (fixture: Fixture): Promise<string[]> => (await fixture.cli(['pack', 'list'])).out.filter((line) => line.startsWith('demo-check@')).map((line) => line.split('\t')[0]!).sort();

describe('the whole command', () => {
  test('a dry run lists every step with what it would do and changes nothing', async () => {
    const fixture = await openFixture();
    const before = await readdir(fixture.layout.releases);
    const result = await fixture.run(['--dry-run']);
    assert.equal(result.code, 0, result.text);
    const lines = stepLines(result);
    assert.equal(lines.length, 8, result.text);
    assert.match(lines[0]!, new RegExp(`^\\[1/8\\] 目标版本：发布 ${fixture.next.id}（目录，将建立）；当前发布 ${OLD.id}$`));
    assert.match(lines[1]!, /^\[2\/8\] 编译和测试执行作业：没有进行中的$/);
    assert.match(lines[2]!, /^\[3\/8\] 数据库迁移：没有待应用的迁移$/);
    assert.match(lines[3]!, /^\[4\/8\] 备份：停服务之后、切换之前做一份完整备份/);
    assert.match(lines[4]!, /^\[5\/8\] 切换：停服务、切换 current、启动服务、等健康检查；任何一步失败都恢复备份并切回上一版$/);
    assert.match(lines[5]!, /^\[6\/8\] 记录形状：切换之后读出全部记录/);
    assert.match(lines[6]!, /^\[7\/8\] 载入包：载入 1 个包（版本有变化的 1 个）：demo-check@1\.0\.1$/);
    assert.match(lines[7]!, new RegExp(`^\\[8/8\\] 健康检查：最后确认一次服务应答，并且是发布 ${fixture.next.id}$`));
    assert.match(result.out.at(-1)!, /^试运行结束：没有改动任何东西$/);
    assert.deepEqual(fixture.host.calls, [], 'the deploy was not touched');
    assert.deepEqual(await readdir(fixture.layout.releases), before, 'no release was built');
    assert.deepEqual(await packVersions(fixture), ['demo-check@1.0.0'], 'no pack was loaded');
  });

  test('a dry run on a database that lacks a migration says which, and that the packs can be told only after the switch', async () => {
    const fixture = await openFixture();
    const version = await forgetLastMigration(fixture);
    const result = await fixture.run(['--dry-run']);
    assert.equal(result.code, 0, result.text);
    const lines = stepLines(result);
    assert.match(lines[2]!, new RegExp(`^\\[3/8\\] 数据库迁移：待应用 1 个（版本 ${version}）`));
    assert.match(lines[3]!, /（有待应用的迁移，这份备份必不可少）$/);
    assert.match(lines[4]!, /停服务、切换 current、应用迁移、启动服务/);
    assert.match(lines[6]!, /^\[7\/8\] 载入包：未知：数据库要切换之后才迁移到目标版本，已发布的包要到那时才读得到$/);
    assert.deepEqual(fixture.host.calls, []);
    const journal = await fixture.owner((client) => client.query('SELECT version FROM schema_migrations WHERE version = $1', [version]));
    assert.equal(journal.rowCount, 0, 'the dry run applied nothing');
  });

  test('a dry run lists what would be refused and says so in its exit code, with every step still listed', async () => {
    const fixture = await openFixture();
    const compile: ActiveCompile = { kind: 'lease', run: 'run_synthetic00000000000001', user: 'usr_synthetic0000000000001', userName: '合成成员甲' };
    const result = await fixture.run(['--dry-run'], { activeCompiles: async () => [compile] });
    assert.equal(result.code, 1, result.text);
    const lines = stepLines(result);
    assert.equal(lines.length, 8);
    assert.match(lines[1]!, /^\[2\/8\] 编译和测试执行作业：会被拒绝：已被占用：仍有 1 项进行中的编译或测试执行作业：合成成员甲（运行 run_synthetic00000000000001）。等它们结束后重跑/);
    assert.match(result.out.at(-1)!, /^试运行结束：有 1 处会被拒绝，没有改动任何东西$/);
    assert.deepEqual(fixture.host.calls, []);
  });

  test('an upgrade with a pending migration backs up, switches, applies the migration, checks the shapes, loads the changed pack and checks health: one line each, in order', async () => {
    const fixture = await openFixture();
    const version = await forgetLastMigration(fixture);
    const result = await fixture.run([]);
    assert.equal(result.code, 0, result.text);
    const lines = stepLines(result);
    assert.equal(lines.length, 8, result.text);
    assert.match(lines[0]!, new RegExp(`^\\[1/8\\] 目标版本：发布 ${fixture.next.id}（目录，将建立）；当前发布 ${OLD.id}$`));
    assert.match(lines[1]!, /^\[2\/8\] 编译和测试执行作业：没有进行中的$/);
    assert.match(lines[2]!, new RegExp(`^\\[3/8\\] 数据库迁移：待应用 1 个（版本 ${version}）$`));
    assert.equal(lines[3], `[4/8] 备份：已做：${BACKUP}`);
    assert.equal(lines[4], `[5/8] 切换：current 已指向发布 ${fixture.next.id}（上一版 ${OLD.id}）；迁移已应用（版本 ${version}）；服务已启动，健康检查正常`);
    assert.match(lines[5]!, /^\[6\/8\] 记录形状：正确：读取 \d+ 条，换算 \d+ 条，已是现行 \d+ 条，拒绝 0 条$/);
    assert.match(lines[6]!, /^\[7\/8\] 载入包：载入 1 个包（版本有变化的 1 个）：demo-check@1\.0\.1$/);
    assert.ok(result.out.some((line) => /^  已发布 demo-check@1\.0\.1（/.test(line)), 'what the publication says is printed under the step, two spaces in');
    assert.equal(lines[7], `[8/8] 健康检查：正常（发布 ${fixture.next.id}）`);
    assert.match(result.out.at(-1)!, new RegExp(`^升级完成：发布 ${fixture.next.id}（上一版 ${OLD.id}）；部署前备份 .*${BACKUP}；要回滚运行 circle-hub rollback；日志 `));
    const order = lines.map((line) => Number(line[1]));
    assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8]);
    // The deploy ran its steps in its own order around the one backup.
    const calls = fixture.host.calls;
    const at = (call: string): number => calls.indexOf(call);
    assert.ok(at('prepareRelease') < at('stopService') && at('stopService') < at('backup:pre-deploy') && at('backup:pre-deploy') < at(`switchCurrent:${fixture.next.id}`) && at(`switchCurrent:${fixture.next.id}`) < at(`migrate:${fixture.next.id}`) && at(`migrate:${fixture.next.id}`) < at(`startService:${fixture.next.id}`), calls.join(' → '));
    assert.equal((await readCurrentRelease(fixture.layout))?.id, fixture.next.id);
    assert.deepEqual(await packVersions(fixture), ['demo-check@1.0.1'], 'the pack of the release is the version in force');
    assert.ok(!fixture.tokens.value || !result.text.includes(fixture.tokens.value), 'the operator token is never printed');
  });
});

describe('what stops an upgrade, and where', () => {
  const compile: ActiveCompile = { kind: 'lease', run: 'run_synthetic00000000000001', user: 'usr_synthetic0000000000001', userName: '合成成员甲' };

  test('a compile that is running refuses the upgrade before anything is built, stopped or backed up', async () => {
    const fixture = await openFixture();
    const result = await fixture.run([], { activeCompiles: async () => [compile] });
    assert.equal(result.code, 1, result.text);
    assert.deepEqual(stepLines(result).map((line) => line.slice(0, 5)), ['[1/8]', '[2/8]'], 'it stops at the second step');
    assert.equal(stepLines(result)[1], '[2/8] 编译和测试执行作业：失败');
    assert.match(result.err.join('\n'), /错误：已被占用：仍有 1 项进行中的编译或测试执行作业：合成成员甲（运行 run_synthetic00000000000001）/);
    assert.match(result.err.join('\n'), /处理：等它们结束后重跑，或用 --wait <秒> 等它们/);
    assert.deepEqual(fixture.host.calls, [], 'nothing was prepared, stopped or backed up');
    assert.equal((await readCurrentRelease(fixture.layout))?.id, OLD.id);
  });

  test('--wait gives the compiles that long to end, and the upgrade goes on when they do', async () => {
    const fixture = await openFixture();
    let asked = 0;
    const result = await fixture.run(['--wait', '5'], { activeCompiles: async () => (asked++ === 0 ? [compile] : []) });
    assert.equal(result.code, 0, result.text);
    assert.ok(asked >= 2, 'it asked again after waiting');
    assert.equal(stepLines(result)[1], '[2/8] 编译和测试执行作业：没有进行中的');
    assert.equal((await readCurrentRelease(fixture.layout))?.id, fixture.next.id);
  });

  test('a command run by another release than the target is refused, naming the command of the target to run', async () => {
    const fixture = await openFixture();
    const elsewhere = await scratch();
    const result = await fixture.run([], { platform: { layout: fixture.layout, platform: 'darwin', nodePath: process.execPath, codeRoot: elsewhere } });
    assert.equal(result.code, 1, result.text);
    assert.match(result.err.join('\n'), /错误：冲突：运行这条命令的不是目标版本的代码/);
    assert.match(result.err.join('\n'), new RegExp(`处理：用目标版本自己的命令：node ${fixture.target.replaceAll('.', '\\.')}/bin/circle-hub upgrade --to ${fixture.target.replaceAll('.', '\\.')}`));
    assert.deepEqual(fixture.host.calls, []);
  });

  test('an unfinished deploy or rollback is finished first', async () => {
    const fixture = await openFixture();
    await writeFile(join(fixture.layout.releases, 'operation.json'), JSON.stringify({
      schema: 'circle-hub-operation@1', operation: 'deploy', started_at: '2026-11-30T11:00:00.000Z', step: 'migrate', release: 'bbbbbbbbbbbb', previous: OLD.id, backup: BACKUP, service_was_loaded: true, data_touched: true,
    }));
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.err.join('\n'), /错误：已被占用：上次部署（发布 bbbbbbbbbbbb）在“迁移”这一步没有完成/);
    assert.match(result.err.join('\n'), /处理：先运行 circle-hub deploy 完成它/);
    assert.deepEqual(fixture.host.calls, []);
  });

  test('a database that is newer than the target is refused: this is no upgrade', async () => {
    const fixture = await openFixture();
    await fixture.owner((client) => client.query(`INSERT INTO schema_migrations (version, name, sha256) VALUES (99, 'from_a_newer_hub', repeat('a', 64))`));
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    assert.equal(stepLines(result).at(-1), '[3/8] 数据库迁移：失败');
    assert.match(result.err.join('\n'), /错误：冲突：数据库已应用的迁移 99 目标版本不认识：目标版本比数据库旧，这不是升级/);
    assert.match(result.err.join('\n'), /处理：这条命令只往新版本升级；要回到旧版本用 circle-hub rollback/);
    assert.deepEqual(fixture.host.calls, []);
  });

  test('without an operator token the upgrade is refused before the switch, for what comes after the switch needs it', async () => {
    const fixture = await openFixture();
    fixture.tokens.value = null;
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    assert.equal(stepLines(result).at(-1), '[7/8] 载入包：失败');
    assert.match(result.err.join('\n'), /错误：无权限：没有找到操作令牌，记录形状和载入包要用它/);
    assert.deepEqual(fixture.host.calls, []);
    const dry = await fixture.run(['--dry-run']);
    assert.equal(dry.code, 1);
    assert.match(stepLines(dry)[6]!, /^\[7\/8\] 载入包：会被拒绝：无权限：没有找到操作令牌/);
  });

  test('a pack the Hub has with other content is found before the switch when the database can be read, and refuses the upgrade', async () => {
    const fixture = await openFixture();
    const other = await writePack(join(await scratch(), 'demo-check'), { ...reviewPack('1.0.1'), description: '同一个版本号的另一份内容' });
    assert.equal((await fixture.cli(['pack', 'publish', other.dir])).code, 0);
    const dry = await fixture.run(['--dry-run']);
    assert.equal(dry.code, 1, dry.text);
    assert.match(stepLines(dry)[6]!, /^\[7\/8\] 载入包：会被拒绝：内容无效：载入包的检查发现问题：demo-check@1\.0\.1 已经发布，内容和发布包里的不同；内容变了，版本号也要变/);
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    assert.equal(stepLines(result).at(-1), '[7/8] 载入包：失败');
    assert.deepEqual(fixture.host.calls, [], 'the switch was not made for a pack that could not be loaded');
  });
});

describe('what goes wrong after the upgrade began, and the way back it names', () => {
  test('a deploy that fails is recovered by the deploy, in its own words, and the upgrade goes no further', async () => {
    const fixture = await openFixture();
    fixture.host.unhealthy = true;
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    const lines = stepLines(result);
    assert.equal(lines[3], `[4/8] 备份：已做：${BACKUP}`);
    assert.equal(lines[4], '[5/8] 切换：失败');
    assert.equal(lines.length, 5, 'no step after the switch ran');
    assert.match(result.err.join('\n'), /错误：部署在“健康检查”这一步失败：the new release does not answer its health check/);
    assert.match(result.err.join('\n'), new RegExp(`已恢复部署前备份 ${BACKUP}`));
    assert.match(result.err.join('\n'), new RegExp(`current 已指回 ${OLD.id}`));
    assert.equal((await readCurrentRelease(fixture.layout))?.id, OLD.id, 'the previous release is current again');
    assert.deepEqual(await packVersions(fixture), ['demo-check@1.0.0'], 'no pack was loaded');
  });

  test('records that do not read in the current shape stop the upgrade after the switch, naming them, the rollback and the backup it restores', async () => {
    const fixture = await openFixture();
    const old = { statement: { text: '合成', verdict: 'support' }, qualifier: { nature: 'fact', provenance: 'projected', marks: [] }, grounds: [], warrant: { producer: 'function', id: 'rule@1' }, validity: { status: 'valid', bound: [], premises: [] } };
    // One record of the older vocabulary reads converted; one that holds both vocabularies cannot be read at all.
    const insert = (body: unknown) => fixture.owner(async (client) => {
      const created = '2026-10-23T00:00:00.000Z';
      const text = canonicalize(body);
      const digest = recordDigest({ kind: 'claim', schema: 'claim@1', provenance: 'observed', created_at: created, body } as never);
      await client.query('INSERT INTO records(id,digest,kind,schema,provenance,created_at,body,size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [newId('rcd'), digest, 'claim', 'claim@1', 'observed', created, text, Buffer.byteLength(text)]);
      return digest;
    });
    await insert(old);
    const mixed = await insert({ ...old, qualifier: { nature: 'fact', epistemic: 'verified', provenance: 'projected', marks: [] } });
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    const lines = stepLines(result);
    assert.equal(lines.length, 6, 'the steps after the shape check did not run');
    assert.equal(lines[5], '[6/8] 记录形状：错误：1 条记录读不成现行形状');
    assert.ok(result.out.some((line) => new RegExp(`^  拒绝：记录 rcd_[0-9a-z]{26}；摘要 ${mixed}；claim；`).test(line)), '拒绝 line names the record, indented under the step');
    assert.match(result.err.join('\n'), /错误：内容无效：1 条记录读不成现行形状/);
    const hint = result.err.find((line) => line.startsWith('处理：'))!;
    assert.match(hint, /按上面的记录编号逐条检查：从备份恢复，或把摘要告诉维护者，请他补换算规则/);
    assert.match(hint, new RegExp(`升级已经切换到发布 ${fixture.next.id}，记录形状失败。要回滚：运行 circle-hub rollback，回到发布 ${OLD.id}，恢复部署前备份 .*${BACKUP}（备份之后写入的数据不保留）`));
    assert.match(hint, /排除原因后也可以再运行 circle-hub upgrade --to .*，它跳过切换，只做记录形状和后面的步骤/);
    assert.equal((await readCurrentRelease(fixture.layout))?.id, fixture.next.id, 'the switch stands: the way back is the rollback, which the operator decides');
    assert.ok(!fixture.host.calls.some((call) => call.startsWith('restore:')), 'the data was not restored by the upgrade');
    assert.deepEqual(await packVersions(fixture), ['demo-check@1.0.0'], 'no pack was loaded');
  });

  test('a target that is the release in force only checks and loads, and a second run has nothing left to load', async () => {
    const fixture = await openFixture();
    // As after a deploy of the release alone: it runs, its packs are not loaded.
    await fixture.host.prepareRelease();
    await fixture.host.switchCurrent(fixture.next);
    fixture.host.calls.length = 0;
    const result = await fixture.run([]);
    assert.equal(result.code, 0, result.text);
    const lines = stepLines(result);
    assert.equal(lines[0], `[1/8] 目标版本：发布 ${fixture.next.id} 就是当前发布，不切换；只做记录形状、载入包和健康检查`);
    assert.deepEqual(lines.slice(1, 5), ['[2/8] 编译和测试执行作业：不切换，不用检查', '[3/8] 数据库迁移：不切换，不用检查', '[4/8] 备份：不切换，不需要', '[5/8] 切换：不需要']);
    assert.match(lines[5]!, /^\[6\/8\] 记录形状：正确：/);
    assert.match(lines[6]!, /^\[7\/8\] 载入包：载入 1 个包（版本有变化的 1 个）：demo-check@1\.0\.1$/);
    assert.equal(lines[7], `[8/8] 健康检查：正常（发布 ${fixture.next.id}）`);
    assert.match(result.out.at(-1)!, /^升级完成：发布 [0-9a-f]{12} 本来就是当前发布，已检查记录形状、载入包并确认服务正常$/);
    assert.deepEqual(fixture.host.calls, [], 'the deploy was not run: there is nothing to switch');
    assert.deepEqual(await packVersions(fixture), ['demo-check@1.0.1']);
    const again = await fixture.run([]);
    assert.equal(again.code, 0, again.text);
    assert.match(stepLines(again)[6]!, /^\[7\/8\] 载入包：没有要载入的：发布包里的 1 个包已是 Hub 里的版本$/);
    const dry = await fixture.run(['--dry-run']);
    assert.equal(dry.code, 0, dry.text);
    assert.match(dry.out.at(-1)!, /^试运行结束：没有改动任何东西；目标版本已经是当前发布，实际运行只做记录形状、载入包和健康检查$/);
  });

  test('the help lists the command', async () => {
    const fixture = await openFixture();
    const help = await fixture.cli(['help']);
    assert.match(help.text, /\n  upgrade\s+--to <目录> \[--wait <秒>\] \[--node <路径>\] \[--dry-run\]/);
  });
});

describe('a release that is built already', () => {
  test('the release in force is a target by its directory and by current: the upgrade checks and loads, and says what the target is', async () => {
    const fixture = await openFixture();
    await fixture.host.prepareRelease();
    await fixture.host.switchCurrent(fixture.next);
    fixture.host.calls.length = 0;
    const built = join(fixture.layout.releases, fixture.next.id);
    for (const to of [built, fixture.layout.current, 'current']) {
      const result = await fixture.cli(['upgrade', '--to', to, '--dry-run'], { environment: { CIRCLE_HUB_DATA_DIR: fixture.layout.root }, platform: { layout: fixture.layout, platform: 'darwin', nodePath: process.execPath, codeRoot: built, launchAgentsDir: join(fixture.layout.root, 'agents') }, deployHost: fixture.host, activeCompiles: async () => [] });
      assert.equal(result.code, 0, result.text);
      assert.match(result.out[0]!, /^升级试运行（不改动任何东西）：已建好的发布 /);
      assert.equal(stepLines(result)[0], `[1/8] 目标版本：发布 ${fixture.next.id} 就是当前发布，不切换；只做记录形状、载入包和健康检查`);
    }
    assert.deepEqual(fixture.host.calls, []);
  });

  test('a release of another data root, or a directory that is not a release, is refused as the target with what to give instead', async () => {
    const fixture = await openFixture();
    const elsewhere = join(await scratch(), 'copy');
    await mkdir(elsewhere, { recursive: true });
    await writeFile(join(elsewhere, 'release.json'), JSON.stringify({ schema: 'circle-hub-release@1', id: 'cccccccccccc', created_at: '2026-11-01T00:00:00.000Z' }));
    const result = await fixture.cli(['upgrade', '--to', elsewhere], { environment: { CIRCLE_HUB_DATA_DIR: fixture.layout.root }, platform: { layout: fixture.layout, platform: 'darwin', nodePath: process.execPath, codeRoot: elsewhere }, deployHost: fixture.host, activeCompiles: async () => [] });
    assert.equal(result.code, 1, result.text);
    assert.match(result.err.join('\n'), /错误：参数无效：.*不在这个数据根的 releases\/ 里/);
    assert.match(result.err.join('\n'), /处理：给这个数据根 releases\/<发布> 里的目录，或 current/);
  });

  test('an instance that was not deployed by the platform is refused, with the other way to upgrade it', async () => {
    const fixture = await openFixture();
    await rm(fixture.layout.current, { force: true });
    const result = await fixture.run([]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.err.join('\n'), /错误：未找到：这个数据根里没有部署过的发布（没有 current），不是平台命令部署的实例/);
    assert.match(result.err.join('\n'), /处理：这条命令只升级 circle-hub deploy 或安装脚本部署的实例；手写系统单元的实例按管理员手册的路线 B 升级/);
    assert.deepEqual(fixture.host.calls, []);
  });
});
