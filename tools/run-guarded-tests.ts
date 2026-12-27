// Runner for the test files whose tests skip in the ordinary Ubuntu jobs of the Hub checks, because those runners lack what
// the tests need. Each host has its own selection, computed from the sources and never kept by hand: a test file is selected
// when it names one of the host's skip guards, or when it imports a local helper that itself skips on one of them
// (tests/acceptance/support/operation-acceptance.ts, for example).
// - macos (the `macOS-only paths` workflow, macos.yml): sandbox-exec isolation of pack functions, plutil and launchd, and
//   pg_dump/pg_restore of the embedded PostgreSQL's major version (MACOS_GUARD). The keychain is not among them: the Hub keeps
//   its keys in files on every platform (decision 137), so those tests run on Ubuntu like any other.
// - linux (the `Linux isolation` jobs of checks.yml): bubblewrap and AppArmor isolation of pack functions, which those jobs
//   install and load before they run this (ISOLATION_GUARD). The other Ubuntu jobs have no isolation and keep skipping them.
// A run refuses to start where the host's isolation is unavailable, since every guarded test would only skip. With
// GUARDED_SHARD=<index>/<total> it runs one of `total` slices, balanced by GUARDED_MEASURED_SECONDS (tools/test-shards.ts). With
// JUNIT_REPORT=<file> the run also writes Node's junit report there (tools/test-report.ts).
// Usage: node tools/run-guarded-tests.ts macos|linux unit|acceptance|list
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { osIsolationAvailable, osIsolationFailure } from '../hub/rules/sandbox/isolation.ts';
import { takeTurn } from './heavy-turn.ts';
import { acceptanceFiles, DEFAULT_SECONDS } from './run-acceptance-tests.ts';
import { ownFolder, UNIT_DEFAULT_SECONDS, unitFiles } from './run-unit-tests.ts';
import { junitArguments } from './test-report.ts';
import { parseShard, shardFiles } from './test-shards.ts';
import type { Shard } from './test-shards.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export type Host = 'macos' | 'linux';
export type Kind = 'unit' | 'acceptance';

/** The skip guards of the operating-system isolation of pack functions (sandbox-exec on macOS, bubblewrap and AppArmor on Linux). */
export const ISOLATION_GUARD = /\b(?:sandboxSkip|osIsolationAvailable|COMPILE_SKIP)\b/;

/** The isolation guards plus the macOS host tools and libpq guards a test checks for before it runs. */
export const MACOS_GUARD =
  /\b(?:sandboxSkip|osIsolationAvailable|COMPILE_SKIP|libpqAvailable|LIBPQ_MISSING)\b|\/usr\/bin\/sandbox-exec\b|\bplutil\b|\blaunchctl\b|platform\s*[!=]==?\s*'darwin'/;

const GUARDS: Readonly<Record<Host, RegExp>> = { macos: MACOS_GUARD, linux: ISOLATION_GUARD };
const PLATFORMS: Readonly<Record<Host, NodeJS.Platform>> = { macos: 'darwin', linux: 'linux' };

/** A helper skips by itself when it calls a skip and names a guard (harness.ts only defines sandboxSkip, it does not skip). */
const SELF_SKIP = /\.skip\(|\bskip\s*:/;

const LOCAL_IMPORT = /\bfrom\s+'(\.{1,2}\/[^']+\.ts)'/g;

/** Whether one test file belongs to the host's run, given its source and a reader for the sources it imports. */
export function needsHost(host: Host, file: string, source: string, read: (file: string) => string | undefined): boolean {
  const guard = GUARDS[host];
  if (guard.test(source)) return true;
  for (const match of source.matchAll(LOCAL_IMPORT)) {
    const imported = relative(ROOT, join(ROOT, dirname(file), match[1]));
    if (imported.endsWith('.test.ts')) continue;
    const helper = read(imported);
    if (helper !== undefined && guard.test(helper) && SELF_SKIP.test(helper)) return true;
  }
  return false;
}

function readSource(file: string): string | undefined {
  try {
    return readFileSync(resolve(ROOT, file), 'utf8');
  } catch {
    return undefined;
  }
}

export function guardedFiles(host: Host, files: readonly string[], read: (file: string) => string | undefined = readSource): string[] {
  return files.filter((file) => needsHost(host, file, read(file) ?? '', read));
}

/** The unit files and the acceptance files of the host's run, each sorted. */
export function guardedTestFiles(host: Host): Record<Kind, string[]> {
  return { unit: guardedFiles(host, unitFiles('all')), acceptance: guardedFiles(host, acceptanceFiles()) };
}

/**
 * Unit weights are worker seconds from Linux isolation run 40814823913. Both acceptance shards in run 50661376689
 * timed out before reaching all the new compile stories. Use the completed Linux file times from that run where
 * available, otherwise the larger of the last Linux run (50568476141) and the full macOS run of 1b2f66c84a.
 * The stories of steps 12 and 13 are these times scaled by what each file saved on macOS on 2026-12-26 (smaller batches, shared launches); they have not been measured on the runner since.
 * Times only affect placement. The source guards still select every file, including the ones that need a real sandbox.
 */
export const GUARDED_MEASURED_SECONDS: Readonly<Record<string, number>> = {
  'hub/knowledge/feeding-bounds.test.ts': 26,
  'hub/rules/sandbox/sandbox.test.ts': 21,
  'hub/runs/engine/leases-wiring.test.ts': 35,
  'hub/runs/engine/submit.test.ts': 45,
  'hub/runs/engine/verify.test.ts': 41,
  'packs/skill/xml-format/functions/resource.test.ts': 16,
  'packs/workflow/case-review/packs.test.ts': 24,
  'tests/acceptance/28-device-run.test.ts': 839,
  'tests/acceptance/28-jev-skill.test.ts': 204,
  'tests/acceptance/30-shared-results.test.ts': 74,
  'tests/acceptance/42-r5-t4-2-operations.test.ts': 139,
  'tests/acceptance/44-r5-t5-1-webui.test.ts': 169,
  'tests/acceptance/48-knowledge-console-memory.test.ts': 7,
  'tests/acceptance/58-bed-install.test.ts': 109,
  'tests/acceptance/62-late-binding.test.ts': 18,
  'tests/acceptance/65-member-environment.test.ts': 202,
  'tests/acceptance/78-large-original.test.ts': 9,
  'tests/acceptance/79-workbook-checks.test.ts': 148,
  'tests/acceptance/compile-delivery-report.test.ts': 144,
  'tests/acceptance/oracle/differential.test.ts': 179,
  'tests/story/step-12-batches.test.ts': 131,
  'tests/story/step-12-compile.test.ts': 714,
  'tests/story/step-12-flow-analysis-width.test.ts': 304,
  'tests/story/step-12-flow-anew.test.ts': 200,
  'tests/story/step-12-flow-defects.test.ts': 484,
  // Not measured on the runner yet: 12 s on an idle Mac mini, where the stories beside it take a quarter of their time here.
  'tests/story/step-12-flow-hub-restart.test.ts': 48,
  'tests/story/step-12-flow-large.test.ts': 218,
  'tests/story/step-12-flow-new-booking.test.ts': 221,
  'tests/story/step-12-flow-update.test.ts': 340,
  'tests/story/step-12-flow-new-rules.test.ts': 221,
  'tests/story/step-12-flow-new-commands.test.ts': 82,
  'tests/story/step-12-flow-on-devices.test.ts': 85,
  'tests/story/step-12-flow-no-retry.test.ts': 68,
  'tests/story/step-12-flow-passed-stay.test.ts': 433,
  'tests/story/step-12-flow-redispatch.test.ts': 1033,
  'tests/story/step-12-flow-relaunch.test.ts': 116,
  'tests/story/step-12-flow-reopen-lease.test.ts': 102,
  'tests/story/step-12-flow-republish-delivered.test.ts': 343,
  'tests/story/step-12-flow-republish.test.ts': 89,
  'tests/story/step-12-flow-resume.test.ts': 95,
  'tests/story/step-12-flow-revision.test.ts': 72,
  'tests/story/step-12-flow-rework.test.ts': 183,
  'tests/story/step-12-flow-rulings.test.ts': 191,
  'tests/story/step-12-flow-skipped.test.ts': 79,
  'tests/story/step-12-flow-unsupported.test.ts': 100,
  'tests/story/step-12-legacy-partition.test.ts': 23,
  'tests/story/step-12-flow-next-day.test.ts': 180,
  'tests/story/step-12-many-cases.test.ts': 40,
  'tests/story/step-12-scope-delivery.test.ts': 82,
  'tests/story/step-12-scopes-tools.test.ts': 45,
  'tests/story/step-12-scopes.test.ts': 589,
  'tests/story/step-13-recompile.test.ts': 129,
  'tests/story/step-13-registration.test.ts': 82,
};

export function guardedSeconds(kind: Kind, file: string): number {
  return GUARDED_MEASURED_SECONDS[file] ?? (kind === 'unit' ? UNIT_DEFAULT_SECONDS : DEFAULT_SECONDS);
}

/** The files of one slice of the host's run (all of them without a shard). */
export function guardedShardFiles(host: Host, kind: Kind, shard: Shard | undefined): string[] {
  return shardFiles(guardedTestFiles(host)[kind], shard, (file) => guardedSeconds(kind, file));
}

/** Unit files run like the public `regular` partition (two workers); acceptance files run one at a time, like CI. */
export function guardedArguments(kind: Kind, files: readonly string[], report?: string): string[] {
  if (files.length === 0) throw new Error(`没有需要主机隔离的${kind === 'unit' ? '单元' : '验收'}测试文件，拒绝空运行`);
  const workers = kind === 'unit' ? ['--test-isolation=process', '--test-concurrency=2'] : ['--test-concurrency=1'];
  return ['--test', ...workers, ...junitArguments(report), ...files];
}

/** Why this machine cannot run the host's selection (every guarded test would skip), or undefined when it can. */
export async function hostUnavailable(
  host: Host,
  platform: NodeJS.Platform = process.platform,
  available: () => Promise<boolean> = osIsolationAvailable,
  failure: () => string | undefined = osIsolationFailure,
): Promise<string | undefined> {
  if (platform !== PLATFORMS[host]) return `${host} 的测试文件要在 ${PLATFORMS[host]} 上运行，这里是 ${platform}`;
  if (!(await available())) return `这台机器上没有任务包函数的操作系统隔离（${failure() ?? '原因未知'}），所选测试只会跳过，拒绝运行`;
  return undefined;
}

async function run(host: Host, kind: Kind, shard: Shard | undefined, report: string | undefined): Promise<number> {
  await takeTurn(`${host} ${kind} tests`);
  await ownFolder();
  const unavailable = await hostUnavailable(host);
  if (unavailable !== undefined) throw new Error(unavailable);
  const files = guardedShardFiles(host, kind, shard);
  const args = guardedArguments(kind, files, report);
  process.stderr.write(`${host} ${kind}${shard === undefined ? '' : ` shard ${shard.index}/${shard.total}`}: ${files.length} files\n${files.map((file) => `  ${file}\n`).join('')}`);
  // These runs are the evidence for the sandbox itself: every call of a pack function starts a child of it, and none is answered by hub/testing/quick-sandbox.ts.
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, HUB_TEST_REAL_SANDBOX: '1' } });
  const forward = (signal: NodeJS.Signals): void => {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  process.on('SIGINT', forward);
  process.on('SIGTERM', forward);
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => resolve(code ?? 1));
    });
  } finally {
    process.off('SIGINT', forward);
    process.off('SIGTERM', forward);
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const [host, kind] = process.argv.slice(2);
  const fail = (message: string, code: number): void => {
    process.stderr.write(`${message}\n`);
    process.exitCode = code;
  };
  if (process.argv.length !== 4 || (host !== 'macos' && host !== 'linux') || (kind !== 'unit' && kind !== 'acceptance' && kind !== 'list')) {
    fail('用法：node tools/run-guarded-tests.ts macos|linux unit|acceptance|list（分片由 GUARDED_SHARD=<序号>/<总数> 指定）', 2);
  } else if (kind === 'list') {
    const { unit, acceptance } = guardedTestFiles(host);
    for (const file of [...unit, ...acceptance]) process.stdout.write(`${file}\n`);
  } else {
    Promise.resolve()
      .then(() => run(host, kind, parseShard(process.env.GUARDED_SHARD), process.env.JUNIT_REPORT))
      .then(
        (code) => {
          process.exitCode = code;
        },
        (error: unknown) => fail(error instanceof Error ? error.message : String(error), 2),
      );
  }
}
