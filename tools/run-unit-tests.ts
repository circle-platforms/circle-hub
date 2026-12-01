// Unit-test partitions. `regular` and `parser-bounds` are the public CI split (same files, concurrency 2 and 1).
// `all` is the local run: one shared PostgreSQL cluster, per-file CREATE DATABASE ... TEMPLATE, and a higher
// concurrency for files that do not start a postmaster. Files that need their own cluster stay at concurrency 2.
// Timing sentinels run in their own process so a crowded template clone does not share their millisecond budget.
// CI splits a public partition further with a shard (`UNIT_SHARD=<index>/<total>` or a second argument), balanced by the
// durations in UNIT_MEASURED_SECONDS (tools/test-shards.ts). With JUNIT_REPORT=<file> (CI) a public partition also writes Node's
// junit report there (tools/test-report.ts); `all` runs three processes at once and refuses it.
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, loadavg, platform, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, Database } from '../hub/records/db.ts';
import { migrate } from '../hub/records/migrations.ts';
import { startPostgres } from '../hub/testing/postgres.ts';
import type { TemporaryPostgres } from '../hub/testing/postgres.ts';
import { junitArguments, mergeJunitReports } from './test-report.ts';
import { LOCAL_UNIT_SECONDS } from './local-test-timings.ts';
import { orderedArguments, slowestFirst, usesCoverage } from './ordered-test-runner.ts';
import { parseShard, shardFiles } from './test-shards.ts';
import type { Shard } from './test-shards.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const UNIT_PATTERNS = [
  'contracts/**/*.test.ts',
  'hub/**/*.test.ts',
  'packs/**/*.test.ts',
  'scripts/real/circle-guard.test.ts',
  'scripts/real/circle-home.test.ts',
  'scripts/real/guard-preflight.test.ts',
  'scripts/real/guard-installation.test.ts',
  'scripts/real/guard-metadata.test.ts',
  'scripts/real/guard-process-proofs.test.ts',
  'scripts/real/guard-rulings.test.ts',
  'scripts/real/taught-commands.test.ts',
  'scripts/real/testing/remote-cli-probes.test.ts',
  'scripts/real/verify-case-compile-cli.test.ts',
  'scripts/real/verify-tool-cli.test.ts',

  'tools/console-smoke.test.ts',
  'tools/gen-contracts*.test.ts',
  'tools/prepare-packs.test.ts',
  'tools/run-acceptance-tests.test.ts',
  'tools/run-guarded-tests.test.ts',
  'tools/run-quick-tests.test.ts',
  'tools/run-unit-tests.test.ts',
  'tools/slot-schema.test.ts',
  'tests/fixtures/**/*.test.ts',
];

/** The public parser-boundary partition. Assertions stay in these files; only the schedule changes. */
export const PARSER_BOUNDS = [
  'hub/refs/adversarial.test.ts',
  'hub/refs/parsers/html.test.ts',
  'hub/refs/skill-lazy-locate-book.test.ts',
  'hub/refs/skill-lazy-locate-mind.test.ts',
  'hub/refs/skill-lazy-locate-xml.test.ts',
  'hub/refs/skill-lazy-locate.test.ts',
  'packs/skill/html-format/functions/html.test.ts',
  'packs/skill/mindmap-format/functions/kityminder.test.ts',
  'packs/skill/workbook-format/functions/xlsx.test.ts',
  'packs/skill/xml-format/functions/resource.test.ts',
  'packs/skill/xml-format/functions/xml.test.ts',
] as const;

const PARSER_BOUND_SET = new Set<string>(PARSER_BOUNDS);

/** Millisecond budgets that a busy shared run would invalidate. They get a process of their own. */
export const SENTINELS = [
  'hub/refs/adversarial.test.ts',
  'hub/refs/skill-lazy-locate-book.test.ts',
  'hub/refs/skill-lazy-locate-mind.test.ts',
  'hub/refs/skill-lazy-locate-xml.test.ts',
  'hub/server/submit-load.test.ts',
  'hub/knowledge/view-perf.test.ts',
] as const;

const SENTINEL_SET = new Set<string>(SENTINELS);

const ISOLATED_MARK = /passwordless\s*:\s*true|CREATE ROLE\b|startPostgres\(\s*\{[^)]*socket\s*:\s*true|createPostgres\s*\(|postgresFor\s*\(|ensureDatabaseRunning\s*\(/;

export type UnitGroup = 'all' | 'regular' | 'parser-bounds';
export type UnitLane = 'shared' | 'isolated' | 'sentinel';

export function unitFiles(group: string = 'all'): string[] {
  const all = [...new Set(globSync(UNIT_PATTERNS, { cwd: ROOT }).map((file) => file.replaceAll('\\', '/')))].sort();
  if (group === 'all') return all;
  if (group === 'regular') return all.filter((file) => !PARSER_BOUND_SET.has(file));
  if (group === 'parser-bounds') return all.filter((file) => PARSER_BOUND_SET.has(file));
  throw new Error('未知的单元测试分组；使用 all、regular 或 parser-bounds');
}

/** Preserve the public partition argument interface for CI and its existing regression checks. */
export function unitArguments(group = 'all'): string[] {
  const files = unitFiles(group);
  if (files.length === 0) throw new Error('单元测试分组没有文件，拒绝空运行；检查测试文件声明');
  return ['--test', '--test-concurrency=' + (group === 'parser-bounds' ? 1 : 2), ...files];
}

export function unitLane(file: string, source: string): UnitLane {
  // Parser-boundary files carry millisecond budgets. They stay out of the wide shared pool.
  if (SENTINEL_SET.has(file) || PARSER_BOUND_SET.has(file)) return 'sentinel';
  if (ISOLATED_MARK.test(source)) return 'isolated';
  return 'shared';
}

export function classifyLanes(files: readonly string[]): Record<UnitLane, string[]> {
  const lanes: Record<UnitLane, string[]> = { shared: [], isolated: [], sentinel: [] };
  for (const file of files) lanes[unitLane(file, readFileSync(resolve(ROOT, file), 'utf8'))].push(file);
  return lanes;
}

/** Public `regular` stays at 2 and `parser-bounds` at 1. `all` uses most of this machine, leaving the postmaster a core. */
export function sharedConcurrency(group: UnitGroup): number {
  if (group === 'parser-bounds') return 1;
  if (group === 'regular') return 2;
  const fromEnv = Number(process.env.HUB_UNIT_CONCURRENCY);
  if (Number.isInteger(fromEnv) && fromEnv >= 1 && fromEnv <= 32) return fromEnv;
  return Math.max(2, Math.min(14, availableParallelism() - 1));
}

/**
 * Timing sentinels follow the group concurrency, so `parser-bounds` stays a single worker.
 * `all` does not inherit the shared lane's width. On this machine three consecutive runs of the
 * sentinel lane at concurrency 2 all passed (99–171s), including one that started at load 30,
 * and three at concurrency 1 also passed but took 166–315s. The local default is 2.
 */
export function sentinelConcurrency(group: UnitGroup): number {
  if (group === 'all') return 2;
  return sharedConcurrency(group);
}

export function stringEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (typeof value === 'string' && !key.startsWith('HUB_UNIT_PG_') && key !== 'NODE_TEST_CONTEXT') env[key] = value;
  for (const [key, value] of Object.entries(extra)) env[key] = value;
  return env;
}

/** What a unit file not listed in UNIT_MEASURED_SECONDS is expected to take, in worker seconds. */
export const UNIT_DEFAULT_SECONDS = 2;

/**
 * Worker seconds of the unit files that took 12 s or more on the Ubuntu CI runner (mean of Hub checks runs 40698639709
 * and 40728577809, the `regular` partition at concurrency 2). Only the balance of the shards depends on these numbers; a
 * stale entry makes a shard slower, never drops a file.
 */
export const UNIT_MEASURED_SECONDS: Readonly<Record<string, number>> = {
  'contracts/src/generator.test.ts': 26,
  'hub/connectors/login.test.ts': 22,
  'hub/connectors/processes.test.ts': 21,
  'hub/connectors/read.test.ts': 29,
  'hub/dispatch/bed-state.test.ts': 15,
  'hub/dispatch/results.test.ts': 15,
  'hub/dispatch/review-first.test.ts': 13,
  'hub/knowledge/feeding-bounds-identity.test.ts': 16,
  'hub/knowledge/feeding-bounds-package.test.ts': 13,
  'hub/knowledge/feeding-bounds.test.ts': 20,
  'hub/knowledge/links-performance.test.ts': 26,
  'hub/knowledge/links.test.ts': 19,
  'hub/knowledge/lists-sync.test.ts': 12,
  'hub/knowledge/lists.test.ts': 12,
  'hub/knowledge/placement.test.ts': 16,
  'hub/knowledge/review.test.ts': 59,
  'hub/knowledge/scale.test.ts': 14,
  'hub/knowledge/seed.test.ts': 67,
  'hub/knowledge/sync.test.ts': 21,
  'hub/knowledge/view-perf.test.ts': 47,
  'hub/knowledge/views-fields.test.ts': 40,
  'hub/knowledge/views.test.ts': 50,
  'hub/refs/skills.test.ts': 13,
  'hub/rules/sandbox/sandbox.test.ts': 16,
  'hub/runs/engine/contributions.test.ts': 38,
  'hub/runs/engine/criterion-freeze.test.ts': 17,
  'hub/runs/engine/leases-wiring.test.ts': 22,
  'hub/server/assemble/cli-admin.test.ts': 25,
  'hub/server/assemble/testing-real.test.ts': 58,
  'hub/server/mcp.test.ts': 40,
  'hub/server/submit-load.test.ts': 104,
  'hub/server/text.test.ts': 17,
  'packs/product/famx/functions/cases-integration.test.ts': 13,
  'packs/workflow/case-review-verify/end-to-end.test.ts': 121,
  'packs/workflow/case-review-verify/predecessor-view.test.ts': 35,
  'packs/workflow/case-review/packs.test.ts': 16,
  'scripts/real/circle-guard.test.ts': 23,
  'scripts/real/circle-home.test.ts': 24,
  'scripts/real/guard-preflight.test.ts': 40,
};

export function unitSeconds(file: string): number {
  return UNIT_MEASURED_SECONDS[file] ?? UNIT_DEFAULT_SECONDS;
}

export function localUnitSeconds(file: string): number {
  return LOCAL_UNIT_SECONDS[file] ?? unitSeconds(file);
}

/** The files of one shard of a public partition (all of them without a shard). */
export function unitShardFiles(group: UnitGroup, shard: Shard | undefined): string[] {
  return shardFiles(unitFiles(group), shard, unitSeconds);
}

export function laneArguments(files: readonly string[], concurrency: number, report?: string): string[] {
  return ['--test', '--test-isolation=process', `--test-concurrency=${concurrency}`, ...junitArguments(report), ...files];
}

export function testArguments(files: readonly string[], concurrency: number, report?: string, ordered = false): string[] {
  return ordered ? orderedArguments(files, concurrency, report) : laneArguments(files, concurrency, report);
}

export function testBatches(files: readonly string[], maxChars = 24_000): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [], chars = 0;
  for (const file of files) {
    if (batch.length && chars + file.length + 3 > maxChars) {
      batches.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(file);
    chars += file.length + 3;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

async function runLane(files: string[], concurrency: number, env: NodeJS.ProcessEnv, children: ChildProcess[], report?: string, ordered = false): Promise<number> {
  const batches = testBatches(files), parts: string[] = [];
  let failed = 0;
  try {
    for (const [index, batch] of batches.entries()) {
      const output = report === undefined ? undefined : batches.length === 1 ? report : `${report}.part-${index}.xml`;
      if (output !== undefined && output !== report) parts.push(output);
      const child = spawnLane(batch, concurrency, env, output, ordered);
      if (child) children.push(child);
      const code = await exitOf(child);
      if (failed === 0 && code !== 0) failed = code;
      if (child?.signalCode) break;
    }
    if (report !== undefined && parts.length) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(report, mergeJunitReports(parts.map((file) => readFileSync(file, 'utf8'))));
    }
    return failed;
  } finally {
    await Promise.all(parts.map((file) => rm(file, { force: true })));
  }
}

function spawnLane(files: string[], concurrency: number, env: NodeJS.ProcessEnv, report?: string, ordered = false): ChildProcess | undefined {
  if (files.length === 0) return undefined;
  return spawn(process.execPath, testArguments(files, concurrency, report, ordered), { cwd: ROOT, env, stdio: 'inherit' });
}

export function exitOf(child: ChildProcess | undefined): Promise<number> {
  if (child === undefined) return Promise.resolve(0);
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

interface Peaks {
  shm: number;
  rssKiB: number;
  cpu: number;
}

function samplePeaks(postmaster: number, into: Peaks): void {
  try {
    const text = execFileSync('ipcs', ['-m', '-o'], { encoding: 'utf8' });
    const shm = text.split('\n').filter((line) => line.startsWith('m ')).length;
    if (shm > into.shm) into.shm = shm;
  } catch {
    /* ipcs is informational */
  }
  if (postmaster <= 0 || platform() === 'win32') return;
  const listed = execFileSync('ps', ['-ax', '-o', 'pid=,ppid=,rss=,pcpu='], { encoding: 'utf8' });
  let rss = 0;
  let cpu = 0;
  for (const line of listed.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    if (pid !== postmaster && ppid !== postmaster) continue;
    rss += Number(parts[2]);
    cpu += Number(parts[3]);
  }
  if (rss > into.rssKiB) into.rssKiB = rss;
  if (cpu > into.cpu) into.cpu = cpu;
}

async function timeClone(postgres: TemporaryPostgres): Promise<number> {
  const name = `t_clone_${process.pid.toString(16)}`;
  const admin = new Database(createPool(postgres.config, 1));
  const began = performance.now();
  try {
    await admin.query(`CREATE DATABASE ${name} TEMPLATE hub_migrated`);
    return performance.now() - began;
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
    await admin.end();
  }
}

export async function prepareTemplate(postgres: TemporaryPostgres): Promise<void> {
  const database = await postgres.createDatabase('hub_migrated');
  const db = new Database(createPool(database, 1));
  try {
    await migrate(db);
  } finally {
    await db.end();
  }
  const admin = new Database(createPool(postgres.config, 1));
  try {
    await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'hub_migrated' AND pid <> pg_backend_pid()`);
  } finally {
    await admin.end();
  }
}

export async function startSharedPostgres(): Promise<TemporaryPostgres> {
  const postgres = await startPostgres({ maxConnections: 500, sharedBuffers: '512MB', autovacuum: false, private: true });
  try {
    await prepareTemplate(postgres);
  } catch (error) {
    await postgres.stop();
    throw error;
  }
  return postgres;
}

export async function compileCacheDirectory(prefix: string): Promise<string | undefined> {
  return process.env.NODE_DISABLE_COMPILE_CACHE === '1' || usesCoverage() ? undefined : mkdtemp(join(tmpdir(), prefix));
}

export function sharedEnv(postgres: TemporaryPostgres): NodeJS.ProcessEnv {
  return stringEnv({
    HUB_UNIT_PG_HOST: postgres.config.host,
    HUB_UNIT_PG_PORT: String(postgres.config.port),
    HUB_UNIT_PG_USER: postgres.config.user,
    HUB_UNIT_PG_PASSWORD: postgres.config.password ?? '',
    HUB_UNIT_PG_TEMPLATE: 'hub_migrated',
    HUB_UNIT_PG_EMPTY: 'template0',
    HUB_UNIT_PG_SOCKET_DIR: postgres.socketDir,
  });
}

/**
 * Runs one public partition (optionally one shard of it, with a junit report) or the whole local suite. Resolves to the test
 * runner's exit code.
 */
export async function runUnitTests(group: UnitGroup = 'all', shard?: Shard, report?: string): Promise<number> {
  const files = unitFiles(group);
  if (files.length === 0) throw new Error('单元测试分组没有文件，拒绝空运行；检查测试文件声明');
  if (shard !== undefined && group === 'all') throw new Error('分片只用于 regular 和 parser-bounds 分组');
  if (report !== undefined && report !== '' && group === 'all') throw new Error('JUNIT_REPORT 只用于 regular 和 parser-bounds 分组；all 同时运行三个进程');
  const sharded = unitShardFiles(group, shard);
  if (sharded.length === 0) throw new Error('单元测试分片没有文件，拒绝空运行；减少分片数');
  const children: ChildProcess[] = [];
  const stopChildren = (): void => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
  };
  // Installed before either path, so an interrupted CI partition also stops its runner and the clusters it started.
  process.once('SIGINT', stopChildren);
  process.once('SIGTERM', stopChildren);
  try {
    // Public CI partitions keep one process and a global worker cap; shared lanes are local-all only.
    if (group !== 'all') {
      if (shard !== undefined) process.stderr.write(`unit ${group} shard ${shard.index}/${shard.total}: ${sharded.length} files\n`);
      return await runLane(sharded, sharedConcurrency(group), stringEnv(), children, report);
    }
    return await runLocalLanes(files, children);
  } finally {
    process.off('SIGINT', stopChildren);
    process.off('SIGTERM', stopChildren);
  }
}

async function runLocalLanes(files: string[], children: ChildProcess[]): Promise<number> {
  const group: UnitGroup = 'all';
  const lanes = classifyLanes(files);
  const concurrency = sharedConcurrency(group);
  const sentinelLimit = sentinelConcurrency(group);
  const wallBegan = Date.now();
  process.stderr.write(
    `unit lanes shared=${lanes.shared.length} isolated=${lanes.isolated.length} sentinel=${lanes.sentinel.length} sharedConcurrency=${concurrency} sentinelConcurrency=${sentinelLimit} load=${loadavg().map((n) => n.toFixed(2)).join(' ')}\n`,
  );
  let postgres: TemporaryPostgres | undefined;
  let compileCache: string | undefined;
  const exits: Promise<number>[] = [];
  const launch = (files: string[], concurrency: number, env: NodeJS.ProcessEnv, ordered = false): Promise<number> => {
    const done = runLane(files, concurrency, { ...env, ...(compileCache ? { NODE_COMPILE_CACHE: compileCache } : {}) }, children, undefined, ordered);
    exits.push(done);
    return done;
  };
  try {
    compileCache = await compileCacheDirectory('circle-hub-unit-compile-');
    postgres = lanes.shared.length === 0 ? undefined : await startSharedPostgres();
    if (postgres) {
      process.stderr.write(`template clone ${(await timeClone(postgres)).toFixed(0)} ms\n`);
    } else {
      process.stderr.write('unit shared cluster not started\n');
    }
    const ordered = !usesCoverage();
    const sharedFiles = ordered ? slowestFirst(lanes.shared, localUnitSeconds) : lanes.shared;
    const shared = launch(sharedFiles, concurrency, postgres ? sharedEnv(postgres) : stringEnv(), ordered);
    // Own-cluster files stay at 2 so they do not add SysV segments while the shared lane is busy.
    const isolated = launch(lanes.isolated, 2, stringEnv());
    const sentinel = launch(lanes.sentinel, sentinelLimit, stringEnv());
    const peaks: Peaks = { shm: 0, rssKiB: 0, cpu: 0 };
    const postmaster = postgres?.pid ?? 0;
    const timer = setInterval(() => samplePeaks(postmaster, peaks), 2000);
    timer.unref();
    const laneDone = async (name: string, done: Promise<number>): Promise<number> => {
      const began = Date.now();
      const code = await done;
      process.stderr.write(`lane ${name} exit ${code} ${((Date.now() - began) / 1000).toFixed(1)}s\n`);
      return code;
    };
    let codes: number[];
    try {
      codes = await Promise.all([laneDone('shared', shared), laneDone('isolated', isolated), laneDone('sentinel', sentinel)]);
    } finally {
      clearInterval(timer);
      samplePeaks(postmaster, peaks);
    }
    const failed = codes.find((code) => code !== 0) ?? 0;
    process.stderr.write(
      `unit wall ${((Date.now() - wallBegan) / 1000).toFixed(1)}s exit ${failed} shm=${peaks.shm} rssKiB=${peaks.rssKiB} cpu=${peaks.cpu.toFixed(0)} load=${loadavg().map((n) => n.toFixed(2)).join(' ')}\n`,
    );
    return failed;
  } finally {
    try {
      await Promise.allSettled(exits);
      await postgres?.stop();
    } finally {
      if (compileCache) await rm(compileCache, { recursive: true, force: true });
    }
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const group = process.argv[2] ?? 'all';
  const fail = (message: string): void => {
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
  };
  if ((group !== 'all' && group !== 'regular' && group !== 'parser-bounds') || process.argv.length > 4) {
    fail('用法：node tools/run-unit-tests.ts [all|regular|parser-bounds] [<序号>/<总数>]（分片也可由 UNIT_SHARD 指定）');
  } else {
    Promise.resolve()
      .then(() => runUnitTests(group, parseShard(process.argv[3] ?? process.env.UNIT_SHARD), process.env.JUNIT_REPORT))
      .then(
        (code) => {
          process.exitCode = code;
        },
        (error: unknown) => fail(error instanceof Error ? error.message : String(error)),
      );
  }
}
