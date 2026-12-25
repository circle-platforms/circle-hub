// With ACCEPTANCE_SHARD=<index>/<total> (CI: six slices) it runs one of `total` slices, balanced by the durations below (test-shards.ts).
// With JUNIT_REPORT=<file> (CI) the run also writes Node's junit report there (test-report.ts).
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { globSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TemporaryPostgres } from '../hub/testing/postgres.ts';
import { exitOf, ownFolder, sharedEnv, startSharedPostgres } from './run-unit-tests.ts';
import { LOCAL_ACCEPTANCE_SECONDS } from './local-test-timings.ts';
import { orderedArguments, slowestFirst, usesCoverage } from './ordered-test-runner.ts';
import { junitArguments } from './test-report.ts';
import { parseShard, shardFiles } from './test-shards.ts';
import type { Shard } from './test-shards.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const ACCEPTANCE_PATTERNS = ['tests/acceptance/*.test.ts', 'tests/acceptance/oracle/*.test.ts', 'tests/story/*.test.ts'];

/** What a file not listed below is expected to take: most acceptance files start their own PostgreSQL and Hub. */
export const DEFAULT_SECONDS = 50;

/**
 * Seconds a file took on the Ubuntu CI runner (Hub checks run 47170483064, the merge queue's run of pull request 405), for
 * files more than ten seconds away from DEFAULT_SECONDS. Files near zero skip there because they need the pack sandbox and
 * run in the Linux isolation jobs. Only the balance of the slices depends on these numbers; a stale entry makes a slice
 * slower, never drops a file. A file that is added and takes minutes needs its entry here: the story tests came in without
 * one, each counted as DEFAULT_SECONDS, and one of four slices then ran into its time limit.
 */
export const MEASURED_SECONDS: Readonly<Record<string, number>> = {
  'tests/acceptance/02-quote-mismatch.test.ts': 77,
  'tests/acceptance/03-command-membership-contradicted.test.ts': 71,
  'tests/acceptance/05-cross-item-claims.test.ts': 70,
  'tests/acceptance/06-user-without-pack.test.ts': 65,
  'tests/acceptance/09-connectors.test.ts': 62,
  'tests/acceptance/11-no-judgment.test.ts': 39,
  'tests/acceptance/13-idempotence.test.ts': 113,
  'tests/acceptance/14-knowledge-sync.test.ts': 75,
  'tests/acceptance/15-aliasing-end-to-end.test.ts': 61,
  'tests/acceptance/16-agile-mindmap-review.test.ts': 62,
  'tests/acceptance/17-hub-restart.test.ts': 76,
  'tests/acceptance/18-crash-safety.test.ts': 68,
  'tests/acceptance/19-concurrency.test.ts': 116,
  'tests/acceptance/20-injected-defects.test.ts': 96,
  'tests/acceptance/21-model-violations.test.ts': 209,
  'tests/acceptance/25-test-bed.test.ts': 94,
  'tests/acceptance/26-review-report.test.ts': 257,
  'tests/acceptance/28-device-run.test.ts': 0,
  'tests/acceptance/28-jev-skill.test.ts': 0,
  'tests/acceptance/29-variables.test.ts': 115,
  'tests/acceptance/30-shared-results.test.ts': 0,
  'tests/acceptance/31-predecessor-default.test.ts': 98,
  'tests/acceptance/32-r5-dispatch-rules.test.ts': 2,
  'tests/acceptance/35-r5-t1t3-build-diff.test.ts': 66,
  'tests/acceptance/36-source-unreachable-exit.test.ts': 70,
  'tests/acceptance/37-operation-capture.test.ts': 0,
  'tests/acceptance/38-r5-t4-1-block-cases.test.ts': 0,
  'tests/acceptance/39-r5-t9-2-skill-packs.test.ts': 4,
  'tests/acceptance/40-r5-t9-3-process-restart.test.ts': 2,
  'tests/acceptance/41-r5-t1t3-acceptance.test.ts': 182,
  'tests/acceptance/42-r5-t4-2-operations.test.ts': 0,
  'tests/acceptance/42-r5-t4-4-reproduce.test.ts': 78,
  'tests/acceptance/43-r5-t4-3-change.test.ts': 0,
  'tests/acceptance/44-r5-t5-1-webui.test.ts': 0,
  'tests/acceptance/45-r5-capture-boundary.test.ts': 87,
  'tests/acceptance/46-knowledge-spaces.test.ts': 16,
  'tests/acceptance/47-knowledge-sharing.test.ts': 22,
  'tests/acceptance/48-knowledge-console-memory.test.ts': 0,
  'tests/acceptance/49-personal-sync.test.ts': 19,
  'tests/acceptance/50-upload-attribution.test.ts': 4,
  'tests/acceptance/51-source-archive.test.ts': 16,
  'tests/acceptance/52-member-freeze.test.ts': 6,
  'tests/acceptance/53-capacity.test.ts': 6,
  'tests/acceptance/54-member-deletion.test.ts': 6,
  'tests/acceptance/55-local-tools-disclosure.test.ts': 37,
  'tests/acceptance/56-fed-case-reprojection.test.ts': 8,
  'tests/acceptance/57-operation-distinct-intents.test.ts': 0,
  'tests/acceptance/58-bed-install.test.ts': 0,
  'tests/acceptance/59-request-supersede.test.ts': 88,
  'tests/acceptance/60-device-help.test.ts': 72,
  'tests/acceptance/61-console-remaining.test.ts': 39,
  'tests/acceptance/61-device-read.test.ts': 79,
  'tests/acceptance/62-late-binding.test.ts': 0,
  'tests/acceptance/63-run-history.test.ts': 68,
  'tests/acceptance/64-hosted-components.test.ts': 12,
  'tests/acceptance/65-member-environment.test.ts': 0,
  // Not measured on the runner yet: 39 s on macOS, and the story file on the same support takes 1.8 times its local time there.
  'tests/acceptance/66-environment-install.test.ts': 70,
  // Not measured on the runner yet: 12 s on macOS, taken at 1.8 times as the story files on the same support run there.
  'tests/acceptance/68-personal-settings.test.ts': 22,
  // Not measured on the runner yet: 18 s on macOS, taken at 1.8 times as the story files on the same support run there.
  'tests/acceptance/69-wecom-bind-code.test.ts': 32,
  // Not measured on the runner yet: 4 s on macOS, taken at about twice that.
  'tests/acceptance/70-held-root-new-pack.test.ts': 8,
  // Not measured on the runner yet: 14 s on macOS, taken at about twice that.
  'tests/acceptance/71-seeded-line-directory-moves.test.ts': 28,
  // Not measured on the runner yet: 6 s on macOS, taken at about twice that.
  'tests/acceptance/72-run-inputs-now.test.ts': 12,
  // Not measured on the runner yet: 38 s on macOS, taken at 1.8 times as the files on the same support run there.
  'tests/acceptance/73-recheck-documents.test.ts': 70,
  // Not measured on the runner yet: 20 s on macOS (under a load average near 40), taken at 1.8 times that.
  'tests/acceptance/75-publish-check-reads.test.ts': 36,
  // Not measured on the runner yet: 25 s on macOS (17 to 30 s on a shared machine), taken at 1.8 times as the files on the same support run there.
  'tests/acceptance/76-booking-inventory-moved.test.ts': 45,
  // Not measured on the runner yet: 47 s on macOS, taken at 1.8 times as the files on the same support run there.
  'tests/acceptance/77-unread-result.test.ts': 85,
  // Needs the pack sandbox (the DOCX parse), so it skips on the Ubuntu runner and runs in the Linux isolation jobs: 11 s on macOS.
  'tests/acceptance/78-large-original.test.ts': 0,
  'tests/acceptance/T7-1-independent-review.test.ts': 78,
  'tests/acceptance/T7-4-publish-governance.test.ts': 75,
  'tests/acceptance/T7-6-unknown-census.test.ts': 62,
  'tests/acceptance/T8-1-second-product.test.ts': 97,
  'tests/acceptance/compile-delivery-report.test.ts': 0,
  'tests/acceptance/coverage-paths.test.ts': 0,
  'tests/acceptance/managed-execution.test.ts': 8,
  'tests/acceptance/oracle/differential.test.ts': 0,
  'tests/acceptance/oracle/oracle.test.ts': 0,
  'tests/story/step-01-version.test.ts': 5,
  'tests/story/step-02-install.test.ts': 6,
  'tests/story/step-02-rebuild.test.ts': 0,
  'tests/story/step-03-members.test.ts': 19,
  'tests/story/step-04-login.test.ts': 34,
  'tests/story/step-06-connect.test.ts': 87,
  'tests/story/step-08-own-knowledge.test.ts': 74,
  'tests/story/step-08-questions.test.ts': 281,
  'tests/story/step-10-build.test.ts': 5,
  'tests/story/step-11-12-environment.test.ts': 0,
  'tests/story/step-11-onboard.test.ts': 103,
  'tests/story/step-12-batches.test.ts': 0,
  'tests/story/step-12-compile.test.ts': 0,
  'tests/story/step-12-flow-analysis-width.test.ts': 0,
  'tests/story/step-12-flow-defects.test.ts': 0,
  'tests/story/step-12-flow-large.test.ts': 0,
  'tests/story/step-12-flow-new-booking.test.ts': 0,
  'tests/story/step-12-flow-new-commands.test.ts': 0,
  'tests/story/step-12-flow-new-rules.test.ts': 0,
  'tests/story/step-12-flow-on-devices.test.ts': 0,
  'tests/story/step-12-flow-passed-stay.test.ts': 0,
  'tests/story/step-12-flow-relaunch.test.ts': 0,
  'tests/story/step-12-flow-reopen-lease.test.ts': 0,
  'tests/story/step-12-flow-republish-delivered.test.ts': 0,
  'tests/story/step-12-flow-republish.test.ts': 0,
  'tests/story/step-12-flow-resume.test.ts': 0,
  'tests/story/step-12-flow-revision.test.ts': 0,
  'tests/story/step-12-flow-rework.test.ts': 0,
  'tests/story/step-12-flow-roots.test.ts': 0,
  'tests/story/step-12-flow-skipped.test.ts': 0,
  'tests/story/step-12-flow-rulings.test.ts': 0,
  'tests/story/step-12-flow-unsupported.test.ts': 0,
  'tests/story/step-12-flow-whole.test.ts': 0,
  'tests/story/step-12-judge.test.ts': 50,
  'tests/story/step-12-legacy-partition.test.ts': 39,
  'tests/story/step-12-many-cases.test.ts': 0,
  // The compile stories require OS isolation. Their local run times are in local-test-timings.ts.
  'tests/story/step-12-scope-delivery.test.ts': 0,
  'tests/story/step-12-scopes-tools.test.ts': 0,
  'tests/story/step-12-rework.test.ts': 76,
  'tests/story/step-12-scopes.test.ts': 0,
  'tests/story/step-12-flow-no-retry.test.ts': 0,
  'tests/story/step-12-flow-redispatch.test.ts': 0,
  'tests/story/step-13-again.test.ts': 29,
  'tests/story/step-13-registration.test.ts': 48,
  'tests/story/step-13-recompile.test.ts': 0,
  'tests/story/step-14-handover.test.ts': 13,
  'tests/story/step-14-sharing.test.ts': 226,
  'tests/story/step-15-new-version.test.ts': 199,
  'tests/story/step-16-bot-enable.test.ts': 79,
  'tests/story/step-17-bot-work.test.ts': 249,
  'tests/story/step-18-sessions.test.ts': 71,
  'tests/story/step-19-wecom.test.ts': 78,
};

export function acceptanceFiles(): string[] {
  return [...new Set(globSync(ACCEPTANCE_PATTERNS, { cwd: ROOT }))].sort();
}

export function expectedSeconds(file: string): number {
  return MEASURED_SECONDS[file] ?? DEFAULT_SECONDS;
}

/** How many files of tests/ run side by side on one shared PostgreSQL. */
export function sharedConcurrency(): number {
  return Math.max(2, Math.min(8, availableParallelism() - 1));
}

export function acceptanceArguments(files: readonly string[], report?: string, concurrency = 1): string[] {
  return ['--test', `--test-concurrency=${concurrency}`, ...junitArguments(report), ...files];
}

/** Resolves to the test runner's exit code; signals reach the runner, which stops its PostgreSQL clusters. */
export async function runAcceptanceTests(shard: Shard | undefined, report?: string): Promise<number> {
  const selected = shardFiles(acceptanceFiles(), shard, expectedSeconds);
  const ordered = shard === undefined && !usesCoverage();
  const files = ordered ? slowestFirst(selected, file => LOCAL_ACCEPTANCE_SECONDS[file] ?? expectedSeconds(file)) : selected;
  if (files.length === 0) throw new Error('验收分片没有文件，拒绝空运行；减少分片数或检查 tests/acceptance');
  if (shard !== undefined) process.stderr.write(`acceptance shard ${shard.index}/${shard.total}: ${files.length} files\n`);
  await ownFolder();
  let child: ChildProcess | undefined;
  let postgres: TemporaryPostgres | undefined;
  const forward = (signal: NodeJS.Signals): void => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  process.on('SIGINT', forward);
  process.on('SIGTERM', forward);
  try {
    const concurrency = shard === undefined ? sharedConcurrency() : 1;
    if (shard === undefined) {
      const began = performance.now();
      postgres = await startSharedPostgres();
      process.stderr.write(`acceptance shared files=${files.length} concurrency=${concurrency} postgres=${((performance.now() - began) / 1000).toFixed(3)}s\n`);
    }
    const runner = spawn(process.execPath, ordered ? orderedArguments(files, concurrency, report) : acceptanceArguments(files, report, concurrency), {
      cwd: ROOT,
      stdio: 'inherit',
      ...(postgres ? { env: sharedEnv(postgres) } : {}),
    });
    child = runner;
    return await exitOf(runner);
  } finally {
    process.off('SIGINT', forward);
    process.off('SIGTERM', forward);
    await postgres?.stop();
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  let shard: Shard | undefined;
  try {
    if (process.argv.length > 2) throw new Error('用法：node tools/run-acceptance-tests.ts（分片由环境变量 ACCEPTANCE_SHARD=<序号>/<总数> 指定）');
    shard = parseShard(process.env.ACCEPTANCE_SHARD);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
  if (process.exitCode !== 2) {
    runAcceptanceTests(shard, process.env.JUNIT_REPORT).then(
      (code) => {
        process.exitCode = code;
      },
      (error: unknown) => {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 2;
      },
    );
  }
}
