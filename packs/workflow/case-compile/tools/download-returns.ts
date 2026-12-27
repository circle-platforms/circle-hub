import { realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { culprits, executionRefusals, factForModel, failed, failureLine, parseRunJobs, ranJob, reachedNoDevice, settledDispatch, neverReachedBed, notProven, unexecutedRows, isUnproven, unjudged, workbookAbort, type ExecutionRefusal, type ReachRow, type RowAudit, type SyntaxRejection } from '../functions/delivery.ts';
import { HubReplyError, RUN_ID, sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import {
  DEFAULT_TIMING,
  getOnce,
  getRetrying,
  isConnectionRefused,
  parseRetryAfterMs,
  READ_RETRY_BUDGET_MS,
  READ_TIMEOUT_MS,
  readTokenFromStdin,
  requireBearerToken,
  RetryExhaustedError,
  TransientHubReplyError,
  type FetchLike,
  type RetryControl,
  type RetryTiming,
} from '../functions/hub-retry.ts';
import { ExitFailure, SYSEXITS, clientErrorExitCode, failExit, type SysExitCode } from '../functions/sysexits.ts';
import { CallFailure, failCall, inEnglish, isRecord, parseCliOptions } from '../functions/text.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { launchOf, ownLaunch } from '../functions/launch.ts';
import { fetchRunInputs } from '../functions/fetch-run.ts';
import { passShowsNothing } from '../functions/device-runs.ts';
import { contractFailureMarkers, passReviewInputs } from '../functions/generate-workbook.ts';
import { misreadChecks } from '../functions/host-reply.ts';
import { hostDevices, sessionRejections } from '../functions/session-rejections.ts';

function roundStatus(round: { unsent: number; ended: boolean; rows: readonly Record<string, unknown>[] }): string | null {
  if (!round.rows.length) return round.unsent ? `Jobs that did not reach a device: ${round.unsent}. This is no round of test execution, and no plan is written again for it. The reasons and the next steps are in missing_facts` : null;
  if (!round.ended) return null;
  const blamed = culprits(round.rows), total = round.rows.length;
  const wrong = round.rows.filter((row) => failed(row, blamed)).length, open = round.rows.filter((row) => row.verdict !== 'pass').length - wrong;
  if (wrong) return `Test cases of this round that failed: ${wrong} of ${total}`;
  const lacking = round.rows.filter(isUnproven).length;
  if (open) return `Test cases of this round without a conclusion, because ${lacking === open ? 'the Hub could not prove their results' : 'their report is incomplete'}: ${open} of ${total}${open < total ? `. Passed: ${total - open}` : ''}`;
  return `All ${total} test cases of this round passed`;
}

const SOURCE = /^src:([0-9a-f]{64})$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const NO_HOSTS: ReadonlySet<string> = new Set();
const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const OPTIONS: Record<string, boolean> = { hub: true, run: true, out: true, wait: false, beside: false };
export const WAIT_MAX_SECONDS = 86_400, POLL_MS = 20_000, FIRST_POLL_MS = 1_000, UNDISPATCHED_MS = 300_000;
/**
 * How long to wait before reading the job list again when the Hub names no interval: a second, then twice the wait before, up to
 * POLL_MS. A run that ends soon is read soon. With a flat POLL_MS each of the four waits of the story's whole flow took 20 s for a
 * run that had ended within seven: 82 of the 264 s of that story (measured 2026-12-19). A run of minutes is read four more times
 * in its first half minute and every POLL_MS after that, as before.
 */
export const pollPauseMs = (asked: number): number => Math.min(POLL_MS, FIRST_POLL_MS * 2 ** asked);
/**
 * The mark of how an index.json is written, beside its schema. Returns are kept on disk (the history of earlier device runs) and a later
 * download reuses them; a directory whose index lacks this mark or holds another was written by an earlier version of this tool, whose rows
 * differ (version 2 lists the commands a device refused whatever the pack version of the run), and is downloaded again. Raise it whenever
 * the rows an index holds change in what they say.
 */
export { RETURNS_FORMAT } from '../functions/returns-format.ts';
import { RETURNS_FORMAT } from '../functions/returns-format.ts';
export interface Timing { now: () => number; pause: (ms: number) => Promise<void> }
const REAL_TIME: Timing = { now: () => Date.now(), pause: (ms) => new Promise((done) => setTimeout(done, ms)) };

async function assertEmptyOutput(out: string): Promise<void> {
  const taken = await readdir(out).catch((error) => { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [] as string[]; throw error; });
  if (taken.length) failCall('occupied', '输出目录里已有文件', '另选新的空目录下载，不覆盖已有资料', { path: out, legal_form: '--out <新的空目录>' });
}

export class OperationTimeoutError extends ExitFailure {
  readonly operation: Record<string, unknown>;
  constructor(fact: string, nextAction: string, operation: Record<string, unknown>, exitCode: SysExitCode = SYSEXITS.EX_TEMPFAIL) {
    // The time for a wait is used up. Where the Hub was not to be reached at its end, that is what people are told; else the state of the job in the operation says it.
    super('temporarily_unavailable', fact, nextAction, { exitCode, ...(exitCode === SYSEXITS.EX_UNAVAILABLE ? { failure: { kind: 'hub_silent' } } : {}) });
    this.operation = operation;
  }
}

async function fetchWithRetryMeta(
  timing: Timing,
  fetcher: FetchLike | undefined,
  run: (wrapped: FetchLike) => Promise<Uint8Array>,
): Promise<{ bytes: Uint8Array; retryAfterMs: number | null }> {
  let retryAfterMs: number | null = null;
  const baseFetch = fetcher ?? fetch;
  const bytes = await run(async (input, init) => {
    const reply = await baseFetch(input, init);
    if (reply.ok) retryAfterMs = parseRetryAfterMs(reply.headers.get('retry-after'), timing.now());
    return reply;
  });
  return { bytes, retryAfterMs };
}

const getOnceWithMeta = (url: string, bearer: string, options: { fetch?: FetchLike; timeoutMs?: number; timing: RetryTiming }) =>
  fetchWithRetryMeta(options.timing, options.fetch, (wrapped) => getOnce(url, bearer, { ...options, fetch: wrapped }));

const getRetryingWithMeta = (url: string, bearer: string, control: RetryControl) =>
  fetchWithRetryMeta(control.timing ?? REAL_TIME, control.fetch, (wrapped) => getRetrying(url, bearer, { ...control, fetch: wrapped }));

const pollHintMs = (listed: unknown, retryAfterMs: number | null): number | null => {
  if (retryAfterMs !== null) return retryAfterMs;
  if (isRecord(listed) && typeof listed.poll_interval_seconds === 'number' && Number.isFinite(listed.poll_interval_seconds) && listed.poll_interval_seconds >= 0) {
    return Math.ceil(listed.poll_interval_seconds * 1000);
  }
  return null;
};

export async function downloadReturns(input: { origin: string; bearer: string; run: string; out: string; wait?: number; /** The jobs an earlier attempt of the same run has shown: a list of these alone holds no job of the hand-in that is waited for. */ known?: ReadonlySet<string> }, timing: Timing = REAL_TIME, retry?: Omit<RetryControl, 'timing'>): Promise<Record<string, unknown>> {
    const args = { run: input.run, out: input.out }, origin = input.origin, bearer = input.bearer, wait = input.wait ?? 0;
    const opName = `operations/device-run/${args.run}`;
    await assertEmptyOutput(args.out);
    const readRetry: RetryControl = { ...retry, timing };
    const jobsUrl = `${origin}/run-export/${args.run}/jobs`;
    const started = timing.now(), deadline = started + wait * 1000;
    const initialBudget = wait ? Math.min(retry?.maxWaitMs ?? READ_RETRY_BUDGET_MS, wait * 1000) : retry?.maxWaitMs;
    const parsed = (bytes: Uint8Array) => { let answer: unknown; try { answer = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { failCall('temporarily_unavailable', '测试执行作业列表不是完整的 UTF-8 JSON', '请维护者恢复符合声明协议的完整作业列表，再按同一请求读取', inEnglish('The list of the test executions is not complete UTF-8 JSON', 'The maintainer restores the list on the Hub; then read it again')); } return { answer, own: parseRunJobs(answer, args.run).filter((job) => job.verification_run === args.run) }; };
    const initial = await getRetryingWithMeta(jobsUrl, bearer, { ...readRetry, ...(initialBudget !== undefined ? { maxWaitMs: initialBudget } : {}) });
    let { answer: listed, own: jobs } = parsed(initial.bytes);
    const none = () => !jobs.some((job) => !input.known?.has(job.job));
    let pendingRetryAfterMs: number | null = pollHintMs(listed, initial.retryAfterMs);
    let pollIntervalSeconds: number | undefined = pendingRetryAfterMs !== null ? Math.ceil(pendingRetryAfterMs / 1000) : undefined;
    if (wait) {
      let zeroRetryAfterCount = 0;
      // the reads so far that the Hub named no interval for
      let unhinted = 0;
      let pollAttempts = 1;
      let lastPollFailure: { reason: string; status?: number; code?: string } | null = null;
      // Jobs of which the Hub does not know what they came to on the devices. It asks the executor for a while, and what it cannot find out waits for an administrator, however long this tool waits.
      const outcomeUnknown = (): string[] => (jobs.some((job) => job.ended === null) ? [] : jobs.filter((job) => job.ended === 'unknown' || job.frozen).map((job) => job.job));
      const inProgressMeta = (elapsedMs: number) => ({
        schema: 'device-returns-operation@1',
        run: args.run,
        waited_seconds: Math.round(elapsedMs / 1000),
        ended: jobs.filter((job) => !input.known?.has(job.job)).map((job) => job.ended ?? 'running'),
        ...(outcomeUnknown().length ? { outcome_unknown: outcomeUnknown() } : {}),
        ...(pollIntervalSeconds !== undefined ? { poll_interval_seconds: pollIntervalSeconds } : {}),
      });
      // Marked as waiting, as open-compile.ts marks its lines: the client puts it before the answer, and without the mark every stop at a failed wait gave it as the reason.
      process.stderr.write(`等待：正在等待测试执行结束，最多 ${wait} 秒；结束后保存设备输出\n`);
      // A frozen receipt can still be reconciled by the Hub. Poll this run without creating another attempt directory.
      while (
        none() ||
        jobs.some((job) => job.ended !== 'done' || job.frozen) ||
        (pendingRetryAfterMs !== null && jobs.every((job) => reachedNoDevice(job.outcome)))
      ) {
        const now = timing.now();
        // No job of what was handed in: the Hub may still be at its checks, or have sent nothing. Whoever waits asks it (functions/sending.ts). The jobs of attempts before are no answer.
        if (none() && now - started >= Math.min(UNDISPATCHED_MS, wait * 1000)) {
          const fact = '尚未开始测试执行，设备输出尚未保存';
          throw new OperationTimeoutError(fact, '原样再做一次脚本合并，查看 Hub 的测试执行说明', {
            name: opName, done: false, metadata: inProgressMeta(now - started), error: { code: SYSEXITS.EX_TEMPFAIL, message: fact },
          }, SYSEXITS.EX_TEMPFAIL);
        }
        if (now >= deadline) {
          if (lastPollFailure) {
            const fact = `${lastPollFailure.reason}，已等待 ${Math.round((now - started) / 1000)} 秒并尝试 ${pollAttempts} 次仍未恢复`;
            throw new OperationTimeoutError(fact, '请待 Hub 恢复后用同一命令继续等待', {
              name: opName, done: false, metadata: inProgressMeta(now - started), error: { code: SYSEXITS.EX_UNAVAILABLE, message: fact },
            }, SYSEXITS.EX_UNAVAILABLE);
          }
          const unknown = outcomeUnknown().length > 0, fact = unknown ? '测试执行的结果未知，设备输出没有取回' : `等了 ${wait} 秒，测试执行还没有结束，设备输出尚未保存`;
          throw new OperationTimeoutError(fact, unknown ? '请管理员在 Hub 上处置这次测试执行，处置后用同一命令读取' : '用同一命令继续等待', {
            name: opName, done: false, metadata: inProgressMeta(now - started), error: { code: SYSEXITS.EX_TEMPFAIL, message: fact },
          }, SYSEXITS.EX_TEMPFAIL);
        }
        const remainingWait = deadline - now;
        if (pendingRetryAfterMs !== null && pendingRetryAfterMs > remainingWait) {
          const fact = `${lastPollFailure?.reason ?? 'Hub 答复 503'}，已等待 ${Math.round((now - started) / 1000)} 秒并尝试 ${pollAttempts} 次，Hub 要求等待 ${Math.ceil(pendingRetryAfterMs / 1000)} 秒超过剩余等待时间`;
          throw new RetryExhaustedError(
            new ExitFailure('temporarily_unavailable', fact, '请待 Hub 恢复后用同一命令继续等待', { exitCode: SYSEXITS.EX_UNAVAILABLE }),
            { status: 503, waitedMs: now - started, attempts: pollAttempts },
          );
        }
        let nextPause: number;
        if (pendingRetryAfterMs !== null) {
          if (pendingRetryAfterMs === 0 && zeroRetryAfterCount >= 3) nextPause = Math.min(POLL_MS, remainingWait);
          else {
            zeroRetryAfterCount = pendingRetryAfterMs === 0 ? zeroRetryAfterCount + 1 : 0;
            nextPause = pendingRetryAfterMs;
          }
        } else {
          zeroRetryAfterCount = 0;
          // a run that shows no job is given up at its own limit, so the pause ends there
          const untilGivenUp = !none() ? remainingWait : Math.min(UNDISPATCHED_MS, wait * 1000) - (now - started);
          nextPause = Math.min(pollPauseMs(unhinted++), remainingWait, untilGivenUp);
        }
        await timing.pause(nextPause);
        pendingRetryAfterMs = null;
        let pollResult: { bytes: Uint8Array; retryAfterMs: number | null } | null = null;
        pollAttempts++;
        try {
          pollResult = await getOnceWithMeta(jobsUrl, bearer, { fetch: retry?.fetch, timeoutMs: retry?.timeoutMs ?? READ_TIMEOUT_MS, timing });
          lastPollFailure = null;
        } catch (error) {
          if (error instanceof HubReplyError && error.status < 500) throw error;
          if (error instanceof TransientHubReplyError) {
            pendingRetryAfterMs = error.retryAfterMs;
            if (error.retryAfterMs !== null) pollIntervalSeconds = Math.ceil(error.retryAfterMs / 1000);
            lastPollFailure = { reason: error.summary, status: 503 };
          } else if (isConnectionRefused(error)) {
            lastPollFailure = { reason: 'Hub 不可达（ECONNREFUSED）', code: 'ECONNREFUSED' };
          } else if (error instanceof HubReplyError) {
            lastPollFailure = { reason: error.message, status: error.status };
          } else {
            lastPollFailure = { reason: error instanceof CallFailure ? error.fact : '读取测试执行状态失败' };
          }
        }
        if (pollResult) {
          ({ answer: listed, own: jobs } = parsed(pollResult.bytes));
          const hint = pollHintMs(listed, pollResult.retryAfterMs);
          if (hint !== null) {
            pendingRetryAfterMs = hint;
            pollIntervalSeconds = Math.ceil(hint / 1000);
          }
        }
      }
    }
    if (!jobs.length) failExit('temporarily_unavailable', '尚未开始测试执行', '--run 使用已开始测试执行的编号后重试', { exitCode: SYSEXITS.EX_TEMPFAIL, ...inEnglish('No test execution of this run has begun', 'Give --run the id of a run whose test execution has begun') });
    if (wait && !ranJob(jobs) && !neverReachedBed(args.run, jobs)) settledDispatch(args.run, jobs);
    const outputs: Array<{ name: string; bytes: Uint8Array }> = [{ name: 'jobs.json', bytes: json(listed) }];
    // The task files of the next round hand these on to a model (withheldNotes of rework-history.ts).
    const withheld: string[] = [];
    const piece = async (reference: string | null | undefined, name: string): Promise<string | null> => {
      const sha = SOURCE.exec(String(reference ?? ''))?.[1];
      if (!sha) return null;
      let bytes: Uint8Array;
      try { bytes = await getRetrying(`${origin}/run-export/${args.run}/sources/${sha}`, bearer, readRetry); }
      catch (error) { if (error instanceof HubReplyError && error.status === 403) { withheld.push(`${name}: the Hub does not let this account read this device output`); return null; } throw error; }
      if (sha256(bytes) !== sha) failCall('invalid_parameters', `${name} 与 Hub 保存的设备输出摘要不一致，设备输出尚未保存`, '重新读取并检查该设备输出原件后重试', inEnglish(`${name} does not have the digest of the device output that the Hub keeps; no device output was saved`, 'Read this device output again'));
      outputs.push({ name, bytes });
      return name;
    };
    const index: Array<Record<string, unknown>> = [];
    let refused = 0, unexecuted = 0, unreached = 0, aborted = 0;
    // What the returns of one plan run are read with: the failure markers of its own contract, and, when its recipes can be computed,
    // the assertions of its cases for re-reading a pass. A string is the reason nothing could be read.
    type PlanReview = ReturnType<typeof passReviewInputs> | { markers: string[]; assertions: null; recipesFact: string; blocks: Set<string> };
    const reviews = new Map<string, PlanReview | string>();
    const titles = new Map<string, Map<string, string>>();
    // The host shells the plan run's frozen profile registers: their sessions are not read for the commands a device refused with a caret.
    const hostsOf = new Map<string, ReadonlySet<string>>();
    const reviewOf = async (planRun: string): Promise<PlanReview | string> => {
      if (!reviews.has(planRun)) {
        let plan: Awaited<ReturnType<typeof fetchRunInputs>> | undefined;
        try {
          plan = await fetchRunInputs(origin, bearer, planRun, readRetry);
          hostsOf.set(planRun, hostDevices(plan.originals.profile));
          titles.set(planRun, new Map((Array.isArray(plan.run.items) ? plan.run.items : []).flatMap((item) => isRecord(item) && isRecord(item.fields) && typeof item.fields.autoid === 'string' && typeof item.fields.title === 'string' ? [[item.fields.autoid, item.fields.title] as const] : [])));
          reviews.set(planRun, passReviewInputs({ run: plan.run, result: plan.result, submission: plan.submission, contract: plan.originals.contract, profile: plan.originals.profile, inventory: plan.originals.inventory }));
        }
        catch (error) {
          const fact = error instanceof Error ? error.message : '读取失败';
          // Which commands the device refused needs only the markers of this run's own contract, a source the run bound and the Hub checked
          // by digest, and the device sessions. Only re-reading a pass needs the recipes, which another version of this tool cannot compute.
          const markers = plan === undefined ? [] : contractFailureMarkers(plan.originals.contract);
          const blocks = new Set<string>();
          if (Array.isArray(plan?.submission.items) && Array.isArray(plan?.run.items)) {
            const ids = new Set(plan.submission.items.filter(row => Array.isArray(row.slots?.plan?.[0]?.data?.blocks) &&
              row.slots.plan[0].data.blocks.length).map(row => row.item));
            for (const item of plan.run.items) if (ids.has(item.id)) blocks.add(item.fields.autoid);
          }
          reviews.set(planRun, markers.length || blocks.size ? { markers, assertions: null, recipesFact: fact, blocks } : fact);
        }
      }
      return reviews.get(planRun)!;
    };
    const verdicts: Record<string, number> = {};
    const passReview = { markers: null as number | null, read: 0, downgraded: 0, wordless: 0, unread: [] as string[] };
    const passesUnread = new Set<string>();
    for (const job of jobs) {
      const folder = job.job.slice(0, 12);
      const deviceReturn = await piece(job.device_return, join(folder, 'device-return.txt'));
      const rows: Array<Record<string, unknown>> = [];
      const built: Array<{ entry: Record<string, unknown>; reach: ReachRow }> = [];
      const review = (job.rows ?? []).length ? await reviewOf(job.plan_run) : null;
      if (typeof review === 'string') passReview.unread.push(`缺少执行器规则或自动化用例，尚未检查设备输出，也未列出被设备拒绝执行的命令`);
      else if (review?.markers.length) {
        passReview.markers = Math.max(passReview.markers ?? 0, review.markers.length);
        if (review.assertions === null && !passesUnread.has(job.plan_run)) {
          passesUnread.add(job.plan_run);
          passReview.unread.push(`没有重读脚本编写运行 ${job.plan_run} 的通过结论：${review.recipesFact.replace(/[。.]+$/u, '')}；被设备拒绝执行的命令已照这个运行自己的执行器规则列出`);
        }
      }
      for (const row of job.rows ?? []) {
        if (!/^[0-9A-Za-z_-]{1,64}$/.test(row.item)) failCall('invalid_parameters', '测试用例的编号不能作为设备输出的目录名', '检查测试用例编号格式并重新导出后重试', inEnglish('The id of a test case cannot be the name of the directory of its device output', 'Check the ids of the test cases and export them again'));
        const log = await piece(row.evidence?.log, join(folder, 'cases', row.item, 'log.txt'));
        let dropped: RowAudit | null = null;
        const passed = row.verdict === 'pass' && log ? outputs.find((output) => output.name === log)?.bytes : undefined;
        const misread = passed ? [...new Set(misreadChecks(new TextDecoder().decode(passed), 'passed').map((check) => check.command))] : [];
        if (row.verdict === 'pass' && review && typeof review !== 'string' && review.markers.length && review.assertions !== null) {
          const bytes = log === null ? undefined : outputs.find((output) => output.name === log)?.bytes;
          if (!bytes) passReview.wordless++;
          else { passReview.read++; dropped = failureLine({ 运行日志: new TextDecoder().decode(bytes) }, review.markers, review.assertions.get(row.item) ?? []); if (dropped) passReview.downgraded++; }
        }
        if (misread.length && !dropped) passReview.downgraded++;
        const unverified = row.verdict === 'pass' && review && typeof review !== 'string' &&
          (review.blocks.has(row.item) && (!log || !review.assertions) ||
           review.assertions !== null && (!review.assertions.has(row.item) || review.unverified.has(row.item) ||
             passed !== undefined && passShowsNothing(new TextDecoder().decode(passed), review.absences.get(row.item) ?? [])));
        if (unverified && !dropped && !misread.length) passReview.downgraded++;
        // A check that passed on the reply of another command has not seen its own.
        const verdict = dropped || unverified || misread.length ? 'inconc' : row.verdict;
        const sessions: Record<string, string | null> = {};
        for (const [k, [name, reference]] of Object.entries(row.evidence?.sessions ?? {}).entries()) {
          const file = SAFE_NAME.test(name) && name !== 'log.txt' ? name : `session-${k + 1}.txt`;
          sessions[name] = await piece(reference, join(folder, 'cases', row.item, file));
        }
        const read: Array<{ name: string; text: string }> = [];
        for (const [name, file] of Object.entries(sessions)) {
          const bytes = file === null ? undefined : outputs.find((output) => output.name === file)?.bytes;
          if (bytes) read.push({ name, text: new TextDecoder().decode(bytes) });
        }
        const rejected: Array<SyntaxRejection & { session: string }> = sessionRejections(read, hostsOf.get(job.plan_run) ?? NO_HOSTS);
        refused += rejected.length;
        const markers = review && typeof review !== 'string' ? review.markers : null;
        const failed: Array<ExecutionRefusal & { session: string }> = [];
        if (markers?.length) for (const [name, file] of Object.entries(sessions)) {
          const bytes = file === null ? undefined : outputs.find((output) => output.name === file)?.bytes;
          if (bytes) for (const refusal of executionRefusals(new TextDecoder().decode(bytes), markers)) failed.push({ session: name, ...refusal });
        }
        unexecuted += failed.length;
        const logBytes = log === null ? undefined : outputs.find((output) => output.name === log)?.bytes;
        built.push({
          entry: { item: row.item, verdict, ...(row.report_check ? { report_check: row.report_check } : {}), ...(row.execution_contexts ? { execution_contexts:row.execution_contexts } : {}),
            ...(row.reported_verdict !== undefined && (row.execution_contexts || row.reported_verdict !== verdict) ? {runner_verdict:row.reported_verdict} :
              dropped || unverified || misread.length ? {runner_verdict:row.verdict} : {}), ...(notProven(row) ? { unproven: row.missing_facts } : {}), ...(dropped ? { pass_review: dropped } : {}), ...(misread.length ? { misread } : {}), ...(unverified ? { missing_fact: '原始期望尚未核实' } : {}), log, sessions, ...(Object.keys(sessions).length ? { syntax_rejected: rejected, ...(markers?.length ? { execution_refused: failed } : {}) } : {}) },
          reach: { item: row.item, reached: Boolean(row.evidence?.log) || Object.keys(row.evidence?.sessions ?? {}).length > 0, log: logBytes ? new TextDecoder().decode(logBytes) : null },
        });
      }
      const titleOf = (item: string) => titles.get(job.plan_run)?.get(item);
      const stopped = job.rows?.some(row => row.execution_contexts?.progress !== undefined)
        ? new Map<string, import('../functions/delivery.ts').NotExecuted>() : unexecutedRows(job.items, built.map(({ reach }) => reach), titleOf);
      const abort = workbookAbort(stopped, titleOf);
      if (abort) aborted++;
      for (const { entry } of built) {
        const found = stopped.get(String(entry.item));
        if (found) { unreached++; const { item, verdict: _hub, ...rest } = entry; rows.push({ item, verdict: 'none', not_executed: { reason: found.reason, next_action: found.next_action, aborted_by: found.by }, ...rest }); }
        else rows.push(entry);
        const verdict = String(rows.at(-1)!.verdict);
        verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
      }
      index.push({ outcome: job.outcome, missing_facts: job.missing_facts ?? [], ...(job.member_missing_facts ? { member_missing_facts: job.member_missing_facts } : {}), next_action: job.next_action ?? null, job: job.job, plan_run: job.plan_run, workbook_sha256: job.sha256, ended: job.ended, device_return: deviceReturn, ...(abort ? { aborted: abort } : {}), rows });
    }
    // The logs of some environments have no clock. The Hub says when the run was opened to hand its workbook in, and when each of its jobs ended; the one that ran began after those before it. What a Hub does not say is left out.
    const theRan = ranJob(jobs), said = async (path: string): Promise<unknown> => { try { return JSON.parse(new TextDecoder().decode(await getRetrying(`${origin}/run-export/${args.run}/${path}`, bearer, { ...readRetry, maxWaitMs: 0 }))); } catch { return null; } };
    const [record, timed] = theRan === undefined ? [null, null] : [await said('run'), await said('jobs?version=2')];
    const ends = isRecord(timed) && Array.isArray(timed.jobs) ? timed.jobs.filter(isRecord).flatMap((job) => (typeof job.ended_at === 'string' ? [{ job: job.job, at: job.ended_at }] : [])) : [], to = ends.find((one) => one.job === theRan?.job)?.at;
    const opened = isRecord(record) && isRecord(record.run) && typeof record.run.started_at === 'string' ? record.run.started_at : undefined, from = to === undefined || opened === undefined ? undefined : [opened, ...ends.map(({ at }) => at).filter((at) => at < to)].sort().at(-1);
    outputs.push({ name: 'index.json', bytes: json({ schema: 'device-returns@1', format: RETURNS_FORMAT, run: args.run, jobs: index, ...(from === undefined ? {} : { ran: { from, to } }), withheld, pass_review: passReview }) });
    await ownLaunch();
    for (const { name } of outputs) await mkdir(join(args.out, name, '..'), { recursive: true, mode: 0o700 });
    for (const { name, bytes } of outputs) await writeFile(join(args.out, name), bytes, { flag: 'wx', mode: 0o600 });
    const ended = jobs.map((job) => job.ended ?? 'running');
    const outcomes: Record<string, number> = {};
    for (const job of jobs) outcomes[job.outcome] = (outcomes[job.outcome] ?? 0) + 1;
    const unsent = jobs.filter(job => reachedNoDevice(job.outcome));
    const missing = unsent.flatMap(job => job.missing_facts ?? []);
    const ran = ranJob(index);
    const next = roundStatus({ unsent: unsent.length, ended: jobs.every((job) => job.ended === 'done'), rows: (ran?.rows ?? []) as Array<Record<string, unknown>> });
    return {
      name: opName,
      done: true,
      metadata: {
        schema: 'device-returns-operation@1',
        run: args.run,
        out: resolve(args.out),
        jobs: jobs.length,
        ended,
        outcomes,
        ...(pollIntervalSeconds !== undefined ? { poll_interval_seconds: pollIntervalSeconds } : {}),
      },
      response: {
        outcomes, ...(unsent.length ? { unsent: unsent.length } : {}), missing_facts: missing.map(factForModel), ...(next ? { message: next } : {}), run: args.run, out: resolve(args.out),
        jobs: jobs.length, ended, verdicts, files: outputs.length, withheld, syntax_rejected: refused, execution_refused: unexecuted,
        ...(unreached ? { not_executed: unreached } : {}), ...(aborted ? { aborted } : {}), pass_review: passReview,
      },
    };
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, timing: Timing = REAL_TIME, retry?: Omit<RetryControl, 'timing'>): Promise<number> {
  try {
    const args = parseCliOptions(launchOf(argv), OPTIONS, 'download-returns.ts --hub <MCP地址> --run <运行编号> --out <新的空目录> [--wait <秒数>] [--beside <这个运行上一次下载的回传目录>]') as Record<string, string>;
    if (!RUN_ID.test(args.run)) failExit('invalid_parameters', '--run 不是声明格式的运行编号', '使用本次测试执行的编号后重试', { exitCode: SYSEXITS.EX_USAGE });
    const wait = args.wait === undefined ? 0 : Number(args.wait);
    if (args.wait !== undefined && !(/^[1-9][0-9]{0,4}$/.test(args.wait) && wait <= WAIT_MAX_SECONDS)) failExit('invalid_parameters', '--wait 不在允许范围内', `填写 1 到 ${WAIT_MAX_SECONDS} 的整数秒数后重试`, { exitCode: SYSEXITS.EX_USAGE });
    const origin = parseHubOrigin(args.hub);
    await assertEmptyOutput(args.out);
    const bearer = await requireBearerToken(readToken);
    const before: unknown = args.beside === undefined ? null : await readFile(join(args.beside, 'jobs.json'), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null);
    const known = new Set(isRecord(before) && Array.isArray(before.jobs) ? before.jobs.filter(isRecord).map((job) => String(job.job)) : []);
    process.stdout.write(JSON.stringify(await downloadReturns({ origin, bearer, run: args.run, out: args.out, wait, known }, timing, retry)) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    const code = clientErrorExitCode(error);
    process.stderr.write(formatClientCallError(error) + '\n');
    // What a wait that is not over waits for is in the operation. It is no failure.
    if (!(error instanceof OperationTimeoutError) || error.failure) process.stdout.write(kindLine(failureOf(error)));
    if (error instanceof OperationTimeoutError) process.stdout.write(JSON.stringify(error.operation) + '\n');
    return code;
  }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
