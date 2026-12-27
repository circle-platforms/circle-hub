import {extractScopeUserRulings} from '../functions/scope.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSEXITS, clientErrorExitCode, failExit } from '../functions/sysexits.ts';
import { isRecord, failCall, CallFailure, localMinute } from '../functions/text.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { answerLine } from '../functions/answer.ts';
import { authoredWords, citedSpecifications, citedStatements, planOriginal, SPECIFICATION_UNREAD } from '../functions/rework-conflicts.ts';
import { checkReturnsFormat } from '../functions/returns-format.ts';
import { isManaged } from '../functions/scope-delivery.ts';
import { generateWorkbookSet, GENERATOR } from '../functions/generate.ts';
import { hostDevices, sessionSyntaxRejected } from '../functions/session-rejections.ts';
import { volumeOrder, type MovedCase } from '../functions/channels.ts';
import { deliveryEvidence, didNotPass, everRan, lastExecuted, passedTogether, type ExecutedWorkbook, priorRemovalsOf, undosOf, asCounted, defectWritten, leftAsDefect, leftAsUnsupported, leftForConflict, leftUnsolved, MAX_ROUNDS, totalsOf, assemblyVerdictSummary, caseAnomalyClassification, caseDisposition, caseVerdict, concludes, deviceOutputs, JUDGE_LINE, junitXmlReport, repeatsLine, openedJudge, auditSaidOf, openRecordBelongs, closingHints, modelCheckpointsOf, authorRewritesOf, loginsOfEnvironment, planDisclosuresOf, caseRecord, countsOf, listLines, unpassedRows, neverSent, toReview, neverReachedBed, parseSuccessors, unsentOf, type Unsent, type DefectRuling, assemble, auditKey, auditPasses, closeFailed, closeUnrun, caseBasisOf, REPORT_FILES, WRITTEN_REPORT_FILES, keptInputBytes, CLOSING, resultLine, deliveryReport, evidenceProblems, failureLine, parseRunJobs, programTexts, readNotes, reworked, settledDispatch, STATUS, terminalLabel, trailingUnreached, unexecutedAfter, unsuccessfulReport, type CaseNote, type CaseOutcome, type ClarificationBatch, type ClarificationQuestion, type ModelCheckpoint, type AuthorRewrite, type DeliveryGround, type Dispatch, type Ended, type JobRow, type MissingFact, type NoteText, type Original, type OutOfScopeCase, type RecordedEnds, type Repeats, type ReportInput, type RowAudit, type Runs, type ScopeSummary } from '../functions/delivery.ts';
import { disagreementsOf } from '../functions/open-issues.ts';
import { DELIVERY_PREFIX, NOTES_DIRECTORY, deliveredRoundDirectories, roundDirectories, roundReturns, roundRows, rowsOfRound, ofMap, rulingGone, runsWithoutJob, sentWorkbooks, usedRounds, type CaseView, type StateView } from '../functions/round-position.ts';
import { asTheyRan, passVolumeOf } from '../functions/put-together.ts';
import { whyDelivered } from '../functions/whole-run.ts';
import { plainWords } from '../functions/plan-defaults.ts';
import { COMPILE_FAULTS, notAgainWords, stopWords, WAITS, type StopKind } from '../functions/stop-words.ts';
import { RECORDED_CAUSE, stopCause, stopJudged } from '../functions/root-cause.ts';
import { canonicalJson } from '../functions/canonical-json.ts';
import { deviceQuoteMatches, quotesSpecification } from '../functions/generated/skills/failure-attribution/attribution/index.ts';
import { HubReplyError, RUN_ID, sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { getRetrying, downloadRetryControl, readSubmittedFileBytes, readTokenFromStdin, requireBearerToken, type RetryControl } from '../functions/hub-retry.ts';
import { fetchRunInputs, getRunExport, type RunInputs } from '../functions/fetch-run.ts';
import { fetchLate } from '../functions/refresh-late.ts';
import { recompositionRecordOf, type RunLate } from '../functions/late.ts';
import { readBatchRuns } from '../functions/batch-runs.ts';
import { keptBooks, passShowsNothing } from '../functions/device-runs.ts';
import { analysisOf, blindFinding, countOf, failedBefore as failedBeforeOf, nextOf as comesNext } from '../functions/device-defect.ts';
import { openAtEnd } from '../functions/open-settings.ts';
import { faultNote, faultSaid } from '../functions/plan-fault.ts';
import { repliesOfOthers, runnerSaid } from '../functions/runner-said.ts';
import { isPlanIr } from '../functions/plan-ir.ts';
import { laterReads, type LaterRead } from '../functions/repeat-log.ts';
import { passesOfFailedPlans, type PassedToo } from '../functions/same-plan.ts';
import { misreadChecks } from '../functions/host-reply.ts';
import { passReviewInputs, satisfiedRecipes } from '../functions/generate-workbook.ts';
import { parsedPlanFile } from './submit-plans.ts';
import { givenBookingOf, hubTools, NotReady, openedBooking, refusalWords, releaseBooking, type GivenBooking } from './open-compile.ts';
import { bookingJson, bookingLines, bookingsToSettle, carryOut, decide, inventoryOrDefault, nextOf, recordReleased, releasedBookings, requireInventories, withPrevious } from '../functions/booking.ts';
import { previousCompiles } from '../functions/previous-compiles.ts';

const OPTIONS = { hub: true, runs: true, notes: false, state: false, returns: false, out: true, open: true, recompose: false, name: false, 'keep-input': false, 'keep-booking': false, 'release-booking': false, booking: false, 'booking-acquired': false } as const;
export const BOOKING_OPTIONS = '；预订另有可选的 --keep-booking yes（保留）和 --release-booking yes（释放），不能一起写；--booking 写这次启动给的预订，--booking-acquired yes 说它是这次启动自己预订的：它不是 --open 的创建运行记录里的那份时，记录里的那份（编译实际测试执行用的）和它都要处理，各按谁预订的来释放，保留和释放的要求对两份都算';
const OPTION_NOTES = `${BOOKING_OPTIONS}；--keep-input yes（可选）在交付目录里另存这次交付用的报告输入 delivery-input.json`;
function options(argv: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.startsWith('--') ? argv[i].slice(2) : '';
    if (!Object.hasOwn(OPTIONS, key) || !argv[i + 1] || Object.hasOwn(values, key)) failExit('invalid_parameters', `参数写法：--hub --runs --notes --out --open 必填，--recompose --name 可选，每个只写一次${OPTION_NOTES}`, '请使用 --hub、--runs、--notes、--out 和 --open 的合法写法重试', { exitCode: SYSEXITS.EX_USAGE });
    values[key] = argv[i + 1];
  }
  const missing = Object.entries(OPTIONS).filter(([key, required]) => required && !values[key]).map(([key]) => '--' + key);
  if (!values.notes && !values.state) missing.push('--notes');
  if (missing.length) {
    failExit('invalid_parameters', `缺少参数：${missing.join('、')}${missing.includes('--notes') ? '（--notes 为模型手写的说明 JSON 文件路径）' : ''}${missing.includes('--open') ? '（--open 为这一轮用的创建运行记录，pipeline.json 的 open）' : ''}。参数写法：--hub --runs --notes --out --open 必填，--recompose --name 可选，每个只写一次${OPTION_NOTES}`, '请使用 --hub、--runs、--notes、--out 和 --open 的合法写法重试', { exitCode: SYSEXITS.EX_USAGE });
  }
  if (values['keep-booking'] !== undefined && values['release-booking'] !== undefined) failExit('invalid_parameters', '--keep-booking 和 --release-booking 不能一起写：一个要保留预订，一个要释放它', '只写其中一个后重试', { exitCode: SYSEXITS.EX_USAGE });
  for (const key of ['keep-booking', 'release-booking']) if (values[key] !== undefined && values[key] !== 'yes') failExit('invalid_parameters', `--${key} 只能写 yes`, `要${key === 'keep-booking' ? '保留' : '释放'}预订就写 --${key} yes，不要就不写这个选项`, { exitCode: SYSEXITS.EX_USAGE });
  if (values['keep-input'] !== undefined && values['keep-input'] !== 'yes') failExit('invalid_parameters', `--keep-input 收到 ${JSON.stringify(values['keep-input']).slice(0, 40)}，只能写 yes`, '要在交付目录里留下报告输入（delivery-input.json）就写 --keep-input yes，不要就不写这个选项', { exitCode: SYSEXITS.EX_USAGE });
  givenBooking(values);
  return values;
}
/** The booking this launch was given, as the options name it: refused before anything is read when they do not say one coherently. */
function givenBooking(values: Record<string, string>): GivenBooking | null {
  const read = givenBookingOf(values);
  if ('problem' in read) failExit('invalid_parameters', read.problem, read.fix, { exitCode: SYSEXITS.EX_USAGE });
  return read.given;
}

const REASON_CHARS = 600, EVIDENCE_CHARS = 300, NOTE_CHARS = 3000;
const clipText = (text: string, chars: number): string => (text.length > chars ? `${text.slice(0, chars - 1)}…` : text);
const readJsonOrNull = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const lastOwnLine = (texts: readonly string[]): string | undefined => {
  for (const text of texts) {
    const line = text.split(/\r?\n/).map((row) => row.slice(row.lastIndexOf('\r') + 1).trim()).filter((row) => row !== '' && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(row) && row.length <= EVIDENCE_CHARS).at(-1);
    if (line !== undefined) return line;
  }
  return undefined;
};
/** Why a case ended without a result, for the people who read the report. A state of an earlier pack left a case out with what a tool had said; that stands in delivery.json. */
const stopReason = (c: CaseView): string => clipText(plainWords(c.excluded !== undefined && c.excluded !== c.stopped ? c.excluded : stopWords(c.stop_kind, c.stopped)), REASON_CHARS);
/** A note whose cause is what ended the case (Ended of delivery.ts), or that of an analysis, which has no `ended`. */
interface NotedEnd { note: CaseNote; ended?: Ended }
/** What stopped a case, as the cause of its note. */
function endOf(c: CaseView): { root_cause: string; ended: Ended } {
  // Nothing stopped a case that is left out without the words of a stop before it ran: its workbook was written and did not get to the device.
  if (c.excluded !== undefined && c.stopped === undefined) return { root_cause: RECORDED_CAUSE.no_environment, ended: { by: 'program' } };
  return { root_cause: stopCause(c.stop_kind, c.stopped, c.writer_said, c.lacks), ended: { by: stopJudged(c.stop_kind, c.stopped, c.writer_said) ? 'model' : 'program', ...(COMPILE_FAULTS.has(c.stop_kind) ? { compile_fault: true as const } : {}) } };
}
/** How a case that is out is compiled after all: a decision under its heading brings it back (decidedSince), as long as the compile has delivery runs. */
const AGAIN = '还需要它时，请在 scope.md 里写下您的决定，再启动一次编译。', ALONE = '还需要它时，请换一个工作目录单独编译这一条。';
/** A case without device output: `sent` is how many of its runs a round's returns list, whatever the runner did with them. `over`: the compile has used up its delivery runs, and no launch takes a case up again. */
function noOutputNote(c: CaseView, sent: number, over: boolean): NotedEnd {
  const reason = stopReason(c);
  if (sent > 0) return { ended: { by: 'program', compile_fault: true }, note: {
    judged: `没有得出结论：这条测试用例写好了并交付测试执行 ${sent} 次，都没有交回设备输出。最后停下的原因（取自编译流水线的记录）：${reason}`,
    cause: `测试执行 ${sent} 次，都没有交回设备输出：${reason}`,
    root_cause: RECORDED_CAUSE.no_output,
    remedy: '由测试环境管理员检查执行器为什么没有交回设备输出，处理后重新测试执行这一条。',
  } };
  const { root_cause, ended } = endOf(c);
  if (WAITS.has(c.stop_kind) || c.stop_kind === 'workbook_refused') return { ended, note: {
    judged: `没有得出结论：${reason}。没有测试执行。`,
    cause: `没有测试执行：${reason}`,
    root_cause,
    remedy: c.stop_kind === 'workbook_refused' ? '自动化用例写好了，问题在编译工作流：编译工作流更新以后，在同一个工作目录里再启动一次编译，这一条接着做。' : over ? `这次编译的交付用测试执行次数已经用完，再启动也不会接着做这一条。${ALONE}` : '做完的内容都留着：原因消除后，在同一个工作目录里再启动一次编译，这一条从停下的地方接着做。',
  } };
  return { ended, note: {
    judged: `没有得出结论：这条测试用例的自动化用例没有写成，没有测试执行。停下的原因（取自编译流水线的记录）：${reason}`,
    cause: `没有写成，没有测试执行：${reason}`,
    root_cause,
    remedy: c.stop_kind === 'check_lacking' ? '执行器有了这项检查以后再编译这一条。' : c.stop_kind === 'expectation_missing' ? '作者照上面的原因改好脑图以后，再编译这一条。' : `${over ? ALONE : AGAIN}${c.stopped === undefined ? '' : '停下时的原话在 delivery.json 里。'}`,
  } };
}
/**
 * Why a case that ran ends without a pass, where a check or a missing answer kept its next plan from running: what the analysis of its last run found, and where that settled nothing
 * or is of a version without the sentence, what stopped it. A check that the executor lacks is why the case has no plan, whatever the run before came to. Nothing for a case that no stop has ended.
 */
function causeAtEnd(c: CaseView, last: CaseNote | null): { root_cause?: string; ended?: Ended } {
  const root_cause = last?.attribution === 'unattributed' || c.stop_kind === 'check_lacking' ? undefined : last?.root_cause;
  return root_cause !== undefined ? { root_cause } : c.stopped !== undefined ? endOf(c) : {};
}
/** A case that has not run since the compile went on under a newer pack: its runs before that, and what the last analysis of them said. */
function ranBeforeNote(c: CaseView, ran: number, last: CaseNote | null, over: boolean): NotedEnd {
  // An analysis of its runs before says nothing of a workbook that was not sent.
  const reason = stopReason(c), { ended, ...cause } = c.excluded?.startsWith(notAgainWords('not_sent')) ? endOf(c) : causeAtEnd(c, last);
  return { ...(ended ? { ended } : {}), note: {
    judged: clipText(`没有得出结论：这条测试用例在升级编译工作流以前测试执行过 ${ran} 次，升级以后没有再测试执行。停下的原因（取自编译流水线的记录）：${reason}${last ? `。当时模型的失败分析：${last.judged}` : ''}`, NOTE_CHARS),
    cause: `升级编译工作流以后没有再测试执行：${reason}`,
    ...cause,
    remedy: last?.remedy ?? (over ? ALONE : AGAIN),
    ...(last?.attribution ? { attribution: last.attribution } : {}),
  } };
}
/**
 * A case that three runs ended of which none says anything of it. That is a fault of the compile and none of the case, whatever an analysis had said of a run before them: a report gave the cause of that analysis, and called the case one that had
 * not passed. `unsent`: the last run in which the executor carried commands of the plan out no further, with what it wrote of that itself and what the analysis of that very run found. The report had told people that nothing had been sent, and
 * to look for a fault of the executor, where four commands had been and the plan had imported a certificate before its key. Undefined where its rounds were used up or something else has ended it.
 */
function endedBySilence(c: CaseView, unsent?: { said: string; note: CaseNote | null }): (NotedEnd & { analysis?: CaseNote }) | undefined {
  if (c.stage !== 'excluded' || c.gave_up === undefined || c.excluded !== c.gave_up || usedRounds(c) >= MAX_ROUNDS) return undefined;
  const kind = (c.unsent_rounds ?? 0) >= MAX_ROUNDS ? 'not_sent' : (c.misread_rounds ?? 0) >= MAX_ROUNDS ? 'misread' : undefined, reason = stopReason(c);
  if (kind === undefined) return undefined;
  const { said, note } = kind === 'not_sent' && unsent ? unsent : { said: '', note: null }, found = note?.attribution === 'unattributed' ? undefined : note?.root_cause, cause = clipText(`${reason}${said ? `。执行器写的原因：${said}` : ''}`, NOTE_CHARS);
  return { ended: { by: found === undefined ? 'program' : 'model', compile_fault: true }, ...(found === undefined ? {} : { analysis: note! }),
    note: { judged: `没有得出结论：${cause}。`, cause, root_cause: found ?? RECORDED_CAUSE[kind], remedy: kind === 'misread' ? '由测试环境管理员检查执行器，处理后再编译这一条。' : found !== undefined && note?.remedy ? note.remedy : '照执行器写的原因处理以后，再编译这一条。' } };
}
/** An analysis of an earlier round, as the words of a report whose last round came to no conclusion: its quote belongs to the output of its own round. */
const earlierWords = (round: number | undefined, judged: string): string => `${round === undefined ? '较早一轮' : `第 ${round} 轮`}测试执行未通过，当时的失败分析：${judged}`;

export async function finalNotes(input: { state: string; returns?: string; add?: string[]; drop?: string[] }): Promise<{ notes: { cases: Record<string, CaseNote> }; accepted: string[]; undelivered: Array<{ autoid: string; source: string }>; suspected: NonNullable<ReportInput['suspected']>; failed_before: NonNullable<ReportInput['failed_before']>; ran_before: Record<string, number>; ended: Record<string, Ended>; passed_too: Record<string, PassedToo>; claims_by_program: Record<string, NoteText[]>; stopped: Record<string, { kind?: StopKind; said: string }>; rulings: Record<string, DefectRuling>; said_before: Record<string, string>; unsupported: ReadonlySet<string>; ends: RecordedEnds; runs: Record<string, Runs>; silent: ReadonlySet<string> }> {
  const raw = await readJsonOrNull(input.state);
  if (!isRecord(raw) || raw.schema !== 'compile-pipeline@1' || !Array.isArray(raw.cases)) failCall('invalid_parameters', `--state ${input.state} 不是流水线的状态文件`, '写 pipeline.json');
  const state = raw as unknown as StateView;
  const record = typeof state.open === 'string' ? await readJsonOrNull(state.open) : null;
  const left = isRecord(record) && Array.isArray(record.exclude) ? record.exclude.filter((value): value is string => typeof value === 'string') : [];
  const index = input.returns === undefined ? null : await readJsonOrNull(join(input.returns, 'index.json'));
  if (input.returns !== undefined) checkReturnsFormat(index, join(input.returns, 'index.json'));
  // The directory given is the one of the round's first batch: the rows of the round are those of every batch beside it.
  const ran = input.returns === undefined ? null : await rowsOfRound(input.returns);
  const rows = ran === null ? null : [...ran.values()].map((found) => found.row);
  const byCase = new Map((rows ?? []).map((row) => [String(row.item), row]));
  const members = state.cases.filter((c) => c.stage === 'ready');
  const whole = rows !== null && members.length > 0 && members.every((c) => c.whole === true || byCase.get(c.autoid)?.verdict === 'pass');
  const accepted = whole ? members.map((c) => c.autoid) : [];
  const dropped = new Set(input.drop ?? []);
  const wanted = [...new Set([...state.cases.map((c) => c.autoid), ...left, ...(input.add ?? [])])].filter((autoid) => !accepted.includes(autoid) && !dropped.has(autoid));
  const rounds = deliveredRoundDirectories(state).reverse();
  const roundRowCache = new Map<string, Promise<Map<string, { dir: string; row: Record<string, unknown> }>>>();
  const rowsInRound = (round: string) => {
    let hit = roundRowCache.get(round);
    if (!hit) {
      hit = roundReturns(round).then((loaded) => roundRows(loaded));
      roundRowCache.set(round, hit);
    }
    return hit;
  };
  const noteOf = async (round: string, c: CaseView): Promise<CaseNote | null> => {
    const kept = await readJsonOrNull(join(round, NOTES_DIRECTORY, `${c.plan.index}.json`));
    const note = isRecord(kept) && isRecord(kept.cases) && isRecord(kept.cases[c.autoid]) ? kept.cases[c.autoid] : null;
    try { return note ? readNotes({ cases: { [c.autoid]: note } }, [c.autoid]).cases[c.autoid]! : null; } catch { return null; }
  };
  const noVerdict = (row: Record<string, unknown>): boolean => !concludes(row.verdict);
  // Runs under an earlier version of the pack, of a case that has not run since: they are not this delivery's, and they are how the case ended.
  const whole_compile = roundDirectories(state).reverse(), before = whole_compile.filter((round) => !rounds.includes(round)), ranBefore: Record<string, number> = {};
  const runsIn = async (among: string[], autoid: string): Promise<Runs> => {
    const runs: Runs = { ran: 0, failed: 0 }, c = state.cases.find((row) => row.autoid === autoid), misread = (c?.misread_rounds ?? 0) > 0 || c?.prior?.some((one) => one.misread === true);
    for (const round of among) { const found = await rowsInRound(round).then((rows) => rows.get(autoid), () => undefined), row = found?.row; if (row === undefined || row.not_executed !== undefined) continue; if (row.verdict !== 'pass' && (!didNotPass(row) || misread && (await repliesOfOthers(found!)).length > 0)) runs.open = (runs.open ?? 0) + 1; else { runs.ran++; if (row.verdict !== 'pass') runs.failed++; } }
    return runs;
  }, ranIn = async (among: string[], autoid: string): Promise<number> => { const { ran, open = 0 } = await runsIn(among, autoid); return ran + open; };
  // `analysis`: what a model said of the case, where the note was made from it. The other texts of the note are the program's.
  const candidates: Array<{ autoid: string; source: string; note: CaseNote; analysis?: CaseNote | null; ended?: Ended }> = [], passedToo: Record<string, PassedToo> = {}, passedElsewhere = passesOfFailedPlans(state), rulings: Record<string, DefectRuling> = {}, saidBefore: Record<string, string> = {}, card = await readFile('scope.md', 'utf8').catch(() => '');
  /** What the device said in the newest of these rounds that ran the case: the quote of its analysis, where that is in the output word for word, else its last line. */
  const lastSaid = async (among: string[], autoid: string, quote: string | undefined): Promise<string | undefined> => {
    for (const round of among) {
      const ran = (await rowsInRound(round)).get(autoid);
      if (!ran || ran.row.not_executed !== undefined) continue;
      const texts = await deviceOutputs(ran.dir, autoid);
      return quote !== undefined && texts.some((text) => deviceQuoteMatches(text, quote)) ? quote : lastOwnLine(texts);
    }
    return undefined;
  };
  /** The newest run of the case, where the executor carried commands of its plan out no further. */
  const lastUnsent = async (c: CaseView, among: string[]): Promise<{ said: string; note: CaseNote | null } | undefined> => {
    for (const round of among) { const ran = (await rowsInRound(round)).get(c.autoid); if (ran && ran.row.not_executed === undefined) return neverSent(ran.row) ? { said: await runnerSaid(ran), note: await noteOf(round, c) } : undefined; }
    return undefined;
  };
  const ends: Record<string, RecordedEnds[string]> = {}, runs: Record<string, Runs> = {}, silent = new Set<string>();
  for (const autoid of wanted) {
    const c = state.cases.find((row) => row.autoid === autoid), passes = c ? await passedElsewhere(c) : null;
    if (passes) passedToo[autoid] = passes;
    // The analysis of the last round that came to a verdict stands. Rounds after it that ran the case and came to none (open) do not take its place; a newer verdict does.
    let latest: CaseNote | null = null, earlier: CaseNote | null = null, open = false;
    // A case that stayed out through a renewal was run and analysed before it: its rounds are those of the whole compile.
    const earlierRuns = c && before.length && !(await ranIn(rounds, autoid)) ? await ranIn(before, autoid) : 0, own = earlierRuns ? whole_compile : rounds;
    if (earlierRuns) ranBefore[autoid] = earlierRuns;
    if (c) runs[autoid] = await runsIn(whole_compile, autoid);
    // How the state says that it ended. A defect of the device and a ruling of the user are read apart from these.
    if (c?.stage === 'excluded') {
      if (leftForConflict(c.excluded)) ends[autoid] = 'author_conflict';
      else if (leftAsUnsupported(c.excluded)) ends[autoid] = 'unsupported';
      else if (!leftAsDefect(c.excluded) && c.excluded !== CLOSING.ruled_defect && (leftUnsolved(c.excluded) || usedRounds(c) >= MAX_ROUNDS)) ends[autoid] = 'authoring_failure';
    }
    // What a case ended with as a defect of the device was found in one run, which need not be its last one: a device can do it only sometimes. The quote and the number of its round are left to the defect itself.
    const found = c?.stage === 'excluded' && leftAsDefect(c.excluded) && c.device_defect ? await analysisOf(state, c, { returns: c.device_defect.returns, round: dirname(c.device_defect.returns) }) : undefined;
    // Where the last question on its plan found that at fault, that is why the case has no solution, and not what the analyses of its runs had said.
    const count = c?.stage === 'excluded' && leftUnsolved(c.excluded) ? await countOf(state, c) : undefined, fault = count && await faultSaid(c!, count.work), said = fault?.step === undefined ? found : faultNote(fault);
    if (said) { const { evidence: _quote, round: _round, ...kept } = said; candidates.push({ autoid, source: 'analysis', analysis: said, note: kept }); continue; }
    const nothing = c && endedBySilence(c, (c.unsent_rounds ?? 0) >= MAX_ROUNDS ? await lastUnsent(c, own) : undefined);
    if (nothing) { silent.add(autoid); candidates.push({ autoid, source: 'pipeline', ...nothing }); continue; }
    if (c) for (const round of own) {
      const note = await noteOf(round, c), row = (await rowsInRound(round)).get(autoid)?.row;
      if (row !== undefined && noVerdict(row)) { if (row.not_executed === undefined) open = true; latest ??= note; continue; }
      if (note) { if (open) earlier = note; else latest = note; }
      if (note || row) break;
    }
    const note: CaseNote | null = latest === null && earlier === null ? null : earlier === null ? latest! : {
      judged: clipText(`${latest?.judged ?? '没有得出结论：最近一次测试执行没有得到可用的结果。'}${earlierWords(earlier.round, earlier.judged)}`, NOTE_CHARS),
      cause: latest?.cause ?? `最近一次测试执行没有得到可用的结果；${earlier.cause ?? '较早一轮未通过'}`,
      ...(latest?.root_cause ?? earlier.root_cause ? { root_cause: latest?.root_cause ?? earlier.root_cause } : {}),
      remedy: latest?.remedy ?? earlier.remedy,
      ...(latest?.evidence === undefined ? {} : { evidence: latest.evidence }),
      ...(latest?.attribution ?? earlier.attribution ? { attribution: latest?.attribution ?? earlier.attribution } : {}),
      ...(latest?.defect_candidate ? { defect_candidate: latest.defect_candidate } : latest?.author_conflict ?? earlier.author_conflict ? { author_conflict: latest?.author_conflict ?? earlier.author_conflict } : {}),
    };
    // A ruling the user has taken back is none, also where the case could not be taken up again.
    if (c?.stage === 'excluded' && c.excluded === CLOSING.ruled_defect && c.defect_ruled?.length && !rulingGone(c, card)) rulings[autoid] = { words: c.defect_ruled };
    const output = earlierRuns && note ? await lastSaid(whole_compile, autoid, note.evidence) : undefined;
    if (output !== undefined) saidBefore[autoid] = output;
    // A check that sent the plan of a rework back is why the case ends here; what the analysis said of the round before comes after it.
    const halted = c?.stage === 'excluded' && c.stopped !== undefined ? `没有得出结论：重新编写时停在编写和检查，没有再次测试执行。停下的原因（取自编译流水线的记录）：${stopReason(c)}` : null;
    if (earlierRuns && halted === null) {
      // The quote and the number of its round belong to output this delivery does not hold.
      const { evidence: _quote, round: _round, ...said } = note ?? { judged: '', remedy: '' }, { author_conflict: _open, ...found } = said, kept = ends[autoid] === 'authoring_failure' ? found : said;
      candidates.push({ autoid, source: note ? 'analysis' : 'pipeline', analysis: note, ...(note && (ends[autoid] || leftAsDefect(c!.excluded) || c!.excluded === CLOSING.ruled_defect) ? { note: kept } : ranBeforeNote(c!, earlierRuns, note, state.volume?.result === 'failed')) });
      continue;
    }
    if (note) {
      // A case that has not run since the renewal: the round, the quotes and what they were to prove belong to runs this delivery does not hold, and a round without a run holds the delivery back.
      const { evidence: _quote, round: _round, author_conflict: _conflict, defect_candidate: _defect, ...words } = note, told = earlierRuns ? words : note, { ended, ...cause } = halted === null ? {} : causeAtEnd(c!, note);
      candidates.push({ autoid, source: 'analysis', analysis: note, ...(ended ? { ended } : {}), note: halted === null ? told : { ...told, judged: clipText(`${halted}。模型对上一轮测试执行的失败分析：${note.judged}`, NOTE_CHARS), cause: `${WAITS.has(c!.stop_kind) ? '重新编写后没有再次测试执行' : '重新编写的自动化用例没有写成'}：${stopReason(c!)}`, ...cause } });
      continue;
    }
    if (!c) { candidates.push({ autoid, source: 'excluded', note: { judged: '没有得出结论：用户要求这次先不编译这条测试用例，没有测试执行。', root_cause: RECORDED_CAUSE.left_out, remedy: '由用户决定什么时候补编。' } }); continue; }
    let texts: string[] = [], sent = 0, last: Record<string, unknown> | undefined;
    for (const round of rounds) {
      const ran = (await rowsInRound(round)).get(autoid);
      if (!ran) continue;
      sent++; if (ran.row.not_executed === undefined) last ??= ran.row;
      if (!texts.length) texts = await deviceOutputs(ran.dir, autoid);
    }
    if (!texts.length) { candidates.push({ autoid, source: 'pipeline', ...noOutputNote(c, sent, state.volume?.result === 'failed') }); continue; }
    // A case that passed and left the compile afterwards says why it left, and not that its workbook did not pass.
    const passed = last?.verdict === 'pass', leftOut = passed && c.stage === 'excluded' ? stopReason(c) : undefined;
    const evidence = lastOwnLine(texts), { ended, ...cause }: { root_cause?: string; ended?: Ended } = halted !== null || leftOut !== undefined ? causeAtEnd(c, null) : passed ? { root_cause: RECORDED_CAUSE.together }
      : last !== undefined && neverSent(last) ? { root_cause: RECORDED_CAUSE.not_sent, ended: { by: 'program', compile_fault: true } } : {};
    candidates.push({
      autoid, source: 'pipeline', ...(ended ? { ended } : {}),
      note: {
        judged: halted !== null ? halted : leftOut !== undefined ? `没有得出结论：这条在最近一次测试执行里通过，之后没有放进交付。原因（取自编译流水线的记录）：${leftOut}` : passed ? '没有得出结论：这条在最近一次测试执行里通过，但交付用的自动化用例 Excel 没有整份测试执行正确，尚不能交付。' : '没有得出结论：这条在最近一次测试执行里没有通过，失败分析没有交回可采用的结论。',
        cause: leftOut !== undefined ? `最近一次测试执行通过，之后没有放进交付：${leftOut}` : passed ? '最近一次测试执行通过，但交付用的自动化用例 Excel 没有整份测试执行正确，没有检查正确的交付用自动化用例 Excel。' : '最近一次测试执行没有通过，失败分析没有交回可采用的结论。',
        ...cause,
        remedy: '由用户检查设备输出后决定下一步。',
        ...(evidence === undefined ? {} : { evidence }),
      },
    });
  }
  // A case that is delivered although an earlier round laid its failure on the device: the way round it is the author's to know. A round under an earlier pack counts too.
  const suspected: NonNullable<ReportInput['suspected']> = {}, failedBefore: NonNullable<ReportInput['failed_before']> = {};
  for (const c of state.cases) {
    if (!dropped.has(c.autoid) && !accepted.includes(c.autoid)) continue;
    for (const round of roundDirectories(state)) {
      const note = await noteOf(round, c);
      if (note && (note.defect_candidate || note.attribution === 'target_side')) (suspected[c.autoid] ??= []).push({ ...(note.round === undefined ? {} : { round: note.round }), judged: note.judged });
    }
    const there = suspected[c.autoid] ? await failedBeforeOf(state, c) : undefined;
    if (there) failedBefore[c.autoid] = there;
  }
  return { notes: { cases: Object.fromEntries(candidates.map((row) => [row.autoid, row.note])) }, accepted, undelivered: candidates.map((row) => ({ autoid: row.autoid, source: row.source })), suspected, failed_before: failedBefore, rulings, said_before: saidBefore, ends, runs, silent, unsupported: new Set(state.cases.flatMap((c) => (leftAsUnsupported(c.excluded) ? [c.autoid] : []))), ran_before: ranBefore, ended: Object.fromEntries(candidates.flatMap((row) => (row.ended ? [[row.autoid, row.ended]] : []))), passed_too: passedToo, claims_by_program: Object.fromEntries(candidates.map((row) => [row.autoid, programTexts(row.note, row.analysis).filter((text) => text !== 'root_cause' || row.ended?.by !== 'model')] as const).filter(([, texts]) => texts.length)), stopped: Object.fromEntries(state.cases.filter((c) => c.stopped !== undefined && wanted.includes(c.autoid)).map((c) => [c.autoid, { ...(c.stop_kind ? { kind: c.stop_kind } : {}), said: c.stopped! }])) };
}
/** What the writers of the plans could not settle, by case, from the plan as its writer handed it in: what goes to the Hub has that field no more (submit-plans.ts), and the audit puts the converted plan in the place of a draft that it accepts. The draft is in source/ then (draftFile of pipeline.ts). */
export async function unsettledOf(cases: ReadonlyArray<Pick<CaseView, 'k' | 'autoid' | 'plan'>>): Promise<Record<string, string[]>> {
  return Object.fromEntries((await Promise.all(cases.map(async ({ k, autoid, plan }) => {
    const file = (folder: string): Promise<unknown> => readJsonOrNull(join('cases', k, folder, `${plan.index}.json`)), sent = await file('plan');
    const written = isRecord(sent) && sent.unsettled === undefined && !isPlanIr(sent) ? await file('source') : sent;
    return [autoid, isRecord(written) && Array.isArray(written.unsettled) ? written.unsettled.filter((one): one is string => typeof one === 'string' && one.trim() !== '') : []] as const;
  }))).filter(([, said]) => said.length));
}
const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
export function hubDocument(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { failCall('temporarily_unavailable', 'Hub 元数据不是完整的 UTF-8 JSON，尚未据此生成结论', '请维护者恢复原运行完整的元数据后重试'); }
}
const autoidOf = (item: unknown): string | null => isRecord(item) && isRecord(item.fields) && typeof item.fields.autoid === 'string' ? item.fields.autoid : null;
function excludedOf(run: Record<string, unknown>): string[] { const p = run.parameters; return isRecord(p) && Array.isArray(p.exclude) ? p.exclude.filter((v): v is string => typeof v === 'string') : []; }
interface FrozenScope { words: string; cases: string[] }
function frozenScopeOf(run: Record<string, unknown>, label: string): FrozenScope | null {
  const p = run.parameters;
  if (!isRecord(p) || p.scope === undefined) return null;
  const raw = p.scope;
  if (!isRecord(raw) || Object.keys(raw).some((k) => k !== 'words' && k !== 'cases') || typeof raw.words !== 'string' || !raw.words.trim() || !Array.isArray(raw.cases) || !raw.cases.length || raw.cases.some((v) => typeof v !== 'string' || !v) || new Set(raw.cases).size !== raw.cases.length) {
    failCall('invalid_parameters', `Hub 运行记录 ${label} 中的 parameters.scope 不完整或格式无效。请重新用 start_run 按规范传入 parameters.scope 并完成测试执行后重试`, '请重新创建运行并传入一致的冻结范围后重试');
  }
  return { words: raw.words.trim(), cases: [...(raw.cases as string[])] };
}
const canonicalScopeKey = (scope: FrozenScope | null): string => (scope === null ? 'null' : JSON.stringify({ words: scope.words, cases: [...scope.cases].sort() }));
function atomOriginal(item: Record<string, unknown>): { autoid: string; original: Original } | null {
  const f = item.fields;
  if (!isRecord(f) || typeof f.case_id !== 'string' || !Array.isArray(f.atoms)) return null;
  let title = ''; const lines: Array<{ id: string; text: string; expected: string[] }> = [];
  for (const atom of f.atoms.filter(isRecord)) {
    const content = String(atom.content ?? '');
    if (atom.kind === 'intent' && !title) title = content;
    else if (atom.kind === 'action') lines.push({ id: String(atom.id), text: content, expected: [] });
    else if (atom.kind === 'expectation') {
      const after = Array.isArray(atom.after) ? atom.after.map(String) : [];
      const owner = [...lines].reverse().find((line) => after.includes(line.id)) ?? lines.at(-1);
      if (owner) owner.expected.push(content); else lines.push({ id: String(atom.id), text: '', expected: [content] });
    }
  }
  // A case whose own node holds its steps has no intent. Its title is the text of that node, the last of its path, as in a plan run.
  if (!title && Array.isArray(f.path)) title = String(f.path.at(-1) ?? '');
  return { autoid: f.case_id, original: { title, lines: lines.map(({ text, expected }) => ({ text, expected })) } };
}
async function emptyOrAbsent(directory: string): Promise<void> {
  const entries = await readdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return [] as string[]; throw error; });
  if (entries.length) failCall('occupied', `--out 目录里已有 ${entries.slice(0, 3).join('、')}${entries.length > 3 ? ' 等' : ''}，不覆盖；另选一个新目录`, '请检查目录读取权限并选择新的空输出目录');
}

export function lineageKeyOf(sources: unknown): string | null {
  const bound = (slot: string) => { const found = Array.isArray(sources) ? sources.find((s) => isRecord(s) && s.slot === slot && typeof s.reference === 'string') : undefined; return isRecord(found) ? found.reference as string : undefined; };
  return bound('recomposition_run') ?? bound('recomposition_result') ?? bound('subject') ?? null;
}
const lineageKey = (run: Record<string, unknown>) => lineageKeyOf(run.sources);
export function replyText(out: string, files: string[], cases: CaseOutcome[], input: ReportInput): string {
  const at = (name: string): string => join(out, name), passed = files.filter((name) => /^case(?:-[0-9]+)?\.xlsx$/.test(name));
  const review = toReview(input).all.length;
  return [
    resultLine(input),
    ...(input.repeats ? [repeatsLine(input.name, input.repeats)] : []),
    ...(passed.length ? passed.map((name) => `自动化用例 Excel：${at(name)}`) : ['没有用例通过，所以没有自动化用例 Excel。']),
    ...(passed.length ? [`${passedTogether(input.assembly.totals.accepted, passed.length)}。${input.whole ?? ''}`] : []),
    ...listLines(unpassedRows(input, cases)),
    ...(review ? [`通过的用例里有 ${review} 条请您复核，理由在交付报告里。`] : []),
    ...(files.includes('unsuccessful_cases.xlsx') ? [`没有通过的用例的 Excel：${at('unsuccessful_cases.xlsx')}`] : []),
    ...files.filter((name) => /^unsuccessful-[0-9]+\.xlsx$/.test(name)).map((name) => `没有通过的用例最后一次没有通过时用的 Excel：${at(name)}`),
    `交付报告：${at(REPORT_FILES.report)}`,
  ].join('\n');
}

export function missingFactOf(exported: unknown, run: string, id: string): MissingFact | null {
  if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || exported.run.run !== run || !isRecord(exported.result) || exported.result.run !== run || !isRecord(exported.result.partitions)) return null;
  for (const entries of Object.values(exported.result.partitions)) for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isRecord(entry) || entry.item !== id || !Array.isArray(entry.requirements)) continue;
    const basis = caseBasisOf(exported, run, id);
    const clarifications = basis?.gaps.filter(gap => gap.requirement !== 'workbook_verified' && gap.reason === 'declared_skip' && isRecord(gap.exit) && gap.exit.action === 'request' && gap.exit.request_kind === 'clarification') ?? [];
    if (clarifications.length) {
      const fallback = typeof entry.skip_reason === 'string' && entry.skip_reason.trim() ? entry.skip_reason.trim() : '测试用例有歧义，等待澄清';
      const items = clarifications.map(gap => ({ missing: typeof gap.missing === 'string' && gap.missing.trim() ? gap.missing : fallback, ...(gap.reason ? { reason: gap.reason } : {}), exit: gap.exit }));
      const texts = [...new Set(items.map(g => g.missing))];
      return { kind: 'data_gap', request_kind: 'clarification', plan_run: run, requirement: clarifications[0].requirement, missing: texts.join('；'), gaps: items, exit: clarifications[0].exit, attributions: [...new Set(['data_gap' as const, ...(basis?.attributions ?? [])])] };
    }
    const dataGaps = basis?.gaps.filter(gap => gap.requirement !== 'workbook_verified' && (gap.attribution === 'data_gap' || gap.reason === 'missing_input') && typeof gap.missing === 'string' && isRecord(gap.exit) && gap.exit.action === 'request') ?? [];
    if (dataGaps.length) return { kind: 'data_gap', plan_run: run, requirement: dataGaps[0].requirement, missing: dataGaps.map(gap => gap.missing).join('；'), gaps: dataGaps.map(gap => ({ missing: gap.missing!, ...(gap.reason ? { reason: gap.reason } : {}), exit: gap.exit })), exit: dataGaps[0].exit, attributions: [...new Set(['data_gap' as const, ...(basis?.attributions ?? [])])] };
    const rounds = isRecord(exported.result.rounds) ? exported.result.rounds : null;
    const spent = !!rounds && Number.isSafeInteger(rounds.used) && Number.isSafeInteger(rounds.max) && (rounds.used as number) >= (rounds.max as number);
    const skipped = entry.skip_reason !== undefined || entry.requirements.some((r) => isRecord(r) && Array.isArray(r.layers) && r.layers.some((l) => isRecord(l) && l.reason === 'declared_skip'));
    for (const requirement of spent && !skipped ? entry.requirements : []) {
      if (!isRecord(requirement) || typeof requirement.requirement !== 'string' || requirement.requirement === 'workbook_verified' || requirement.status === 'satisfied' || !Array.isArray(requirement.layers)) continue;
      const layer = requirement.layers.find((l) => isRecord(l) && l.reason === 'repair_exhausted');
      if (isRecord(layer)) return { kind: 'repair_exhausted', plan_run: run, requirement: requirement.requirement, missing: typeof layer.missing === 'string' ? layer.missing.trim() : '' };
    }
  }
  return null;
}
function withoutAudit(slots: unknown): unknown {
  if (!isRecord(slots)) return slots;
  const strip = (entry: unknown) => (isRecord(entry) && isRecord(entry.data) && Object.hasOwn(entry.data, 'fidelity') ? { ...entry, data: Object.fromEntries(Object.entries(entry.data).filter(([key]) => key !== 'fidelity')) } : entry);
  return { ...slots, ...(slots.plan !== undefined ? { plan: Array.isArray(slots.plan) ? slots.plan.map(strip) : strip(slots.plan) } : {}) };
}
export function planDigest(plan: RunInputs, autoid: string): string | null {
  const item = (plan.run.items as unknown[] ?? []).find((i) => autoidOf(i) === autoid);
  const id = isRecord(item) ? item.id : undefined;
  const entry = Array.isArray(plan.submission.items) ? plan.submission.items.find((s) => isRecord(s) && s.item === id) : undefined;
  return isRecord(entry) && id !== undefined && isRecord(entry.slots) && entry.slots.plan !== undefined ? sha256(canonicalJson(withoutAudit(entry.slots))) : null;
}

const DELIVERY_NAME = new RegExp(`^${DELIVERY_PREFIX}([0-9]+)$`);
const jobKey = (run: unknown, job: unknown): string => `${String(run)}\u0000${String(job)}`;
/** The finished deliveries beside this one that were made before it (the summary of a delivery that still had hints says it was not finished), earliest first, with their summaries. */
async function finishedDeliveriesBefore(out: string): Promise<Array<{ name: string; summary: Record<string, unknown> }>> {
  const here = resolve(out), folder = dirname(here), own = DELIVERY_NAME.exec(basename(here))?.[1];
  const earlier = (await readdir(folder).catch(() => [] as string[])).flatMap((name) => { const n = DELIVERY_NAME.exec(name)?.[1]; return n !== undefined && join(folder, name) !== here && (own === undefined || Number(n) < Number(own)) ? [{ name, n: Number(n) }] : []; }).sort((a, b) => a.n - b.n);
  const finished: Array<{ name: string; summary: Record<string, unknown> }> = [];
  for (const { name } of earlier) {
    const summary = await readJsonOrNull(join(folder, name, REPORT_FILES.summary));
    if (isRecord(summary) && summary.schema === 'case-delivery@1' && summary.incomplete === false) finished.push({ name, summary });
  }
  return finished;
}
/** The failure of a delivery whose generator is not the one that checked the compile, with the finished delivery of this work folder named when there is one: it stays as it was made. */
async function withFinishedDelivery(error: unknown, out: string | undefined): Promise<unknown> {
  if (!(error instanceof CallFailure) || failureOf(error).kind !== 'pack_changed' || out === undefined) return error;
  const latest = (await finishedDeliveriesBefore(out)).at(-1);
  return latest === undefined ? error : new CallFailure(error.category, error.fact, `${error.next_action}；这个工作目录里已有完整的交付 ${latest.name}，它不受影响，可以直接用`, { path: error.path, legal_form: error.legal_form });
}
/**
 * The earliest finished delivery beside this one that holds every device run this one holds: then this delivery did not run on the devices again, it repeats the
 * device result that one delivered. A delivery that still had hints was not a result handed over, and one that cannot be read says nothing.
 */
async function repeatedDelivery(out: string, dispatches: readonly Dispatch[], started: ReadonlyMap<string, string>): Promise<Repeats | null> {
  if (!dispatches.length) return null;
  for (const { name, summary } of await finishedDeliveriesBefore(out)) {
    if (!Array.isArray(summary.dispatches)) continue;
    const held = new Set(summary.dispatches.flatMap((d) => (isRecord(d) ? [jobKey(d.run, d.job)] : [])));
    if (!dispatches.every((d) => held.has(jobKey(d.run, d.job)))) continue;
    const times = dispatches.map((d) => Date.parse(started.get(d.run) ?? '')).filter(Number.isFinite);
    return { delivery: name, startedAt: times.length ? new Date(Math.max(...times)).toISOString() : null };
  }
  return null;
}

export const RELEASE_TIMEOUT_MS = 60_000;

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, now: () => Date = () => new Date(), retry?: RetryControl): Promise<number> {
  let outDirectory: string | undefined;
  try {
    const args = options(argv);
    outDirectory = args.out;
    const runs = [...new Set(args.runs.split(',').map((v) => v.trim()).filter(Boolean))];
    if (!runs.length || runs.some((run) => !RUN_ID.test(run)) || (args.recompose !== undefined && !RUN_ID.test(args.recompose))) failCall('invalid_parameters', '--runs 请按测试执行的先后顺序填写编号，以逗号分隔；--recompose 请填写用例重组的编号', '请检查运行、范围、产物身份和原始输入，修正后重试');
    const notesValue = args.notes ? parsedPlanFile(`说明文件 ${basename(args.notes)}`, await readSubmittedFileBytes(args.notes, 'notes'), 'record') : null;
    if (args.state && !args.notes) await finalNotes({ state: args.state, ...(args.returns ? { returns: args.returns } : {}) });
    // The record that opened this compile says who judged its commands and scenarios (no field means Plumb); the report says it in a line the program writes.
    const openRecord = parsedPlanFile(`创建运行记录 ${basename(args.open)}`, await readSubmittedFileBytes(args.open, 'open'), 'record');
    const judge = openedJudge(openRecord);
    const bookings = withPrevious(bookingsToSettle(openedBooking(openRecord), givenBooking(args)), await previousCompiles(), true);
    if (args['release-booking'] !== undefined && !bookings.length) failCall('invalid_parameters', '--release-booking 没有预订可释放：--open 的创建运行记录里没有预订的运行编号（booking）', '--open 写这一轮用的 open-compile.json（pipeline.json 的 open），不手改');
    await emptyOrAbsent(args.out);
    const origin = parseHubOrigin(args.hub);
    const bearer = await requireBearerToken(readToken);
    const sourceRetry = downloadRetryControl(args.out, retry);

    const jobsOf = async (run: string) => parseRunJobs(hubDocument(await getRetrying(`${origin}/run-export/${run}/jobs`, bearer, retry)), run);
    const successorsOf = async (run: string) => parseSuccessors(hubDocument(await getRetrying(`${origin}/run-export/${run}/successors`, bearer, retry)), run);
    const plans = new Map<string, RunInputs>();
    const planOf = async (run: string) => { if (!plans.has(run)) plans.set(run, await fetchRunInputs(origin, bearer, run, sourceRetry)); return plans.get(run)!; };
    const given = new Map<string, Dispatch>();
    const unsent: Unsent[] = [];
    for (const run of runs) {
      const jobs = await jobsOf(run);
      if (neverReachedBed(run, jobs)) { unsent.push(unsentOf(run, jobs)); continue; }
      given.set(run, settledDispatch(run, jobs));
    }
    const pipelineState = args.state ? await readJsonOrNull(args.state) : null, state = isRecord(pipelineState) ? pipelineState as unknown as StateView : null;
    const inputsOf = (plan: RunInputs) => ({ run: plan.run, result: plan.result, submission: plan.submission, contract: plan.originals.contract, profile: plan.originals.profile, inventory: plan.originals.inventory });
    const recipesOf = (plan: RunInputs) => satisfiedRecipes(inputsOf(plan));
    // A workbook that the Hub never made a job of is in none of its exports. The plans of its cases were written all the same, and go into the file of those that did not pass. Newest first: where the cases of one were merged anew, the last one counts.
    for (const { run, plan_run, sha256, missing_facts } of state ? (await runsWithoutJob(state)).reverse() : []) {
      if (given.has(run) || unsent.some((one) => one.run === run)) continue;
      const items = recipesOf(await planOf(plan_run)).map((recipe) => String(recipe.fields.autoid)), sent = new Set([...given.values(), ...unsent].flatMap((one) => one.items));
      if (items.some((autoid) => !sent.has(autoid))) unsent.push({ run, plan_run, sha256, items, missing_facts });
    }

    const keys = new Set<string>(), roots = new Set<string>(), started = new Map<string, string>(), planRuns = new Map<string, string>();
    const runOf = async (run: string): Promise<Record<string, unknown>> => {
      const exported = hubDocument(await getRetrying(`${origin}/run-export/${run}/run`, bearer, retry));
      if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || exported.run.run !== run) failCall('temporarily_unavailable', 'Hub 元数据不属于所请求的运行', '请维护者检查导出的运行身份后重试');
      return exported.run;
    };
    const ours = (run: Record<string, unknown> | null, allowed: ReadonlySet<string>) => !!run && typeof run.pack === 'string' && run.pack.split('@')[0] === 'case-compile' && allowed.has(lineageKey(run) ?? '');
    const runEntries = [...given.values(), ...unsent];
    const planMetas: Array<{ d: Dispatch | Unsent; run: Record<string, unknown>; key: string | null }> = [];
    for (const d of runEntries) {
      const run = (await planOf(d.plan_run)).run as Record<string, unknown>;
      planMetas.push({ d, run, key: lineageKey(run) });
    }
    const slotRef = (run: Record<string, unknown>, slot: string) => {
      const found = Array.isArray(run.sources) ? run.sources.find((s) => isRecord(s) && s.slot === slot && typeof s.reference === 'string') : undefined;
      return isRecord(found) ? String(found.reference) : undefined;
    };
    const primaryMeta = planMetas.find((m) => isRecord(openRecord) && openRecord.plan_run === m.d.plan_run) ?? planMetas[0];
    const primaryKey = primaryMeta?.key ?? null;
    if (primaryKey) keys.add(primaryKey);
    const primaryPopulation = new Set(
      planMetas
        .filter((m) => m.key === primaryKey)
        .flatMap((m) => ((Array.isArray(m.run.items) ? m.run.items : []).map(autoidOf).filter((id): id is string => id !== null))),
    );
    // From its second batch on a compile has a recomposition run for each batch (functions/batch-runs.ts): the plan runs of such a
    // batch carry that run's record where the others carry the record of the run the compile was opened with. A run of all batches together carries that of the one run that has their records, and the state keeps the ones before it.
    const compileKeys = new Set<string>([...readBatchRuns(resolve(args.open)).values()].map((runs) => runs.recompose_record).concat(state?.recomposed_together?.before ?? []));
    if (compileKeys.size > 0 && isRecord(openRecord) && typeof openRecord.recompose_record === 'string') compileKeys.add(openRecord.recompose_record);
    for (const m of planMetas) {
      if (!m.key) continue;
      if (m.key === primaryKey) continue;
      const sameMeta =
        m.run.product === primaryMeta.run.product &&
        m.run.build === primaryMeta.run.build &&
        (['contract', 'inventory', 'profile'] as const).every((slot) => {
          const a = slotRef(m.run, slot), b = slotRef(primaryMeta.run, slot);
          return !a || !b || a === b;
        });
      const subsetOfPrimary = m.d.items.length > 0 && m.d.items.every((id) => primaryPopulation.has(id));
      if (!sameMeta || !(subsetOfPrimary || (primaryKey !== null && compileKeys.has(primaryKey) && compileKeys.has(m.key)))) {
        failCall('invalid_parameters', '--runs 中的自动化用例不是来自同一份重组后的用例或测试用例，请只选择这份测试用例的测试执行', '请检查运行、范围、产物身份和原始输入，修正后重试');
      }
      keys.add(m.key);
    }
    if (!keys.size) failCall('invalid_parameters', '--runs 中的自动化用例不是来自同一份重组后的用例或测试用例，请只选择这份测试用例的测试执行', '请检查运行、范围、产物身份和原始输入，修正后重试');
    const preRenewPlanRuns = new Set<string>(
      isRecord(pipelineState) && typeof pipelineState.renewed === 'number' && Array.isArray(pipelineState.plan_history)
        ? pipelineState.plan_history.slice(0, pipelineState.renewed).flatMap((row) => (isRecord(row) && typeof row.run === 'string' ? [row.run] : []))
        : [],
    );
    const primaryPack = typeof primaryMeta?.run.pack === 'string' && primaryMeta.run.pack.includes('@') ? primaryMeta.run.pack : null;
    for (const d of runEntries) {
      const pRun = plans.get(d.plan_run)!.run as Record<string, unknown>;
      if (!planRuns.has(d.plan_run)) planRuns.set(d.plan_run, typeof pRun.started_at === 'string' ? pRun.started_at : '');
      let current = pRun;
      for (let hops = 0; typeof current.predecessor === 'string' && hops < 200; hops++) {
        const up = await runOf(current.predecessor);
        if (!ours(up, keys)) { roots.add(current.predecessor); break; }
        current = up!;
      }
    }
    const queue = [...roots], visited = new Set<string>();
    while (queue.length) {
      const run = queue.shift()!; if (visited.has(run)) continue; visited.add(run);
      for (const next of await successorsOf(run)) {
        if (next.pack.split('@')[0] !== 'case-compile' || !keys.has(lineageKeyOf(next.sources) ?? '')) continue;
        if (preRenewPlanRuns.has(next.run) || (primaryPack !== null && next.pack.includes('@') && next.pack !== primaryPack)) continue;
        if (typeof next.parameters.plan_run === 'string') started.set(next.run, next.started_at); else planRuns.set(next.run, next.started_at);
        queue.push(next.run);
      }
    }
    for (const run of [...given.keys(), ...unsent.map(u => u.run)]) if (!started.has(run)) { const exported = hubDocument(await getRetrying(`${origin}/run-export/${run}/run`, bearer, retry)); started.set(run, isRecord(exported) && isRecord(exported.run) && typeof exported.run.started_at === 'string' ? exported.run.started_at : ''); }
    const dispatches: Dispatch[] = [], added: string[] = [];
    for (const run of [...started.keys()].sort((a, b) => (started.get(a)! < started.get(b)! ? -1 : started.get(a)! > started.get(b)! ? 1 : a < b ? -1 : 1))) {
      if (given.has(run)) { dispatches.push(given.get(run)!); continue; }
      const jobs = await jobsOf(run);
      if (neverReachedBed(run, jobs)) { if (!unsent.some((u) => u.run === run)) unsent.push(unsentOf(run, jobs)); continue; }
      if (!jobs.some((job) => job.verification_run === run)) continue;
      dispatches.push(settledDispatch(run, jobs)); added.push(run);
    }
    unsent.sort((a,b) => {
      const left = started.get(a.run) ?? '', right = started.get(b.run) ?? '';
      return left < right ? -1 : left > right ? 1 : a.run < b.run ? -1 : a.run > b.run ? 1 : 0;
    });
    for (const d of [...dispatches, ...unsent]) await planOf(d.plan_run);
    // The record says who judged this compile: it has to be this compile's own, not another one's (that would write another judge into this report).
    if (!openRecordBelongs(openRecord, [...planRuns.keys(), ...[...dispatches, ...unsent].map((d) => d.plan_run)], args.recompose)) {
      const named = isRecord(openRecord) ? `脚本编写运行 ${String(openRecord.plan_run ?? '没有写').slice(0, 40)}、用例重组运行 ${String(openRecord.recompose_run ?? '没有写').slice(0, 40)}` : '没有读出运行';
      failCall('invalid_parameters', `--open 的创建运行记录不是这次编译的（它写的${named}，都不在 --runs 这些测试执行所属的脚本编写运行里，也不是 --recompose）`, '--open 写这一轮用的 open-compile.json（pipeline.json 的 open），不用别的编译的');
    }

    const scopedRuns: Array<{ run: string; scope: FrozenScope | null; key: string }> = [];
    for (const d of [...dispatches, ...unsent]) {
      const planScope = frozenScopeOf(plans.get(d.plan_run)!.run, d.plan_run);
      scopedRuns.push({ run: d.plan_run, scope: planScope, key: canonicalScopeKey(planScope) });
      const verifRecord = await runOf(d.run);
      if (verifRecord) {
        const verifScope = frozenScopeOf(verifRecord, d.run);
        scopedRuns.push({ run: d.run, scope: verifScope, key: canonicalScopeKey(verifScope) });
      }
    }
    const distinctScopes = new Map<string, string>();
    for (const entry of scopedRuns) {
      if (!distinctScopes.has(entry.key)) distinctScopes.set(entry.key, entry.run);
    }
    if (distinctScopes.size > 1) {
      const summary = [...distinctScopes.entries()]
        .map(([encoded, run]) => {
          if (encoded === 'null') return `${run}（未设 parameters.scope）`;
          const parsed = JSON.parse(encoded) as { words: string; cases: string[] };
          return `${run}（scope="${parsed.words}"，[${parsed.cases.join('、')}]）`;
        })
        .join(' 与 ');
      failCall('invalid_parameters', `所选运行的冻结 parameters.scope 不一致（${summary}），不能合并交付。中途改范围须用 start_run 重新创建运行；请只选择相同 parameters.scope 的测试执行后重试`, '请检查运行、范围、产物身份和原始输入，修正后重试');
    }
    const activeScope = scopedRuns[0]?.scope ?? null;

    const originals: Record<string, Original> = {}; let population: string[] = [];
    if (args.recompose) {
      const exported = hubDocument(await getRetrying(`${origin}/run-export/${args.recompose}/run`, bearer, retry));
      if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || exported.run.run !== args.recompose || !Array.isArray(exported.run.items)) failCall('invalid_parameters', 'Hub 返回的重组后的用例不完整或与本次用例重组不符', '请检查运行、范围、产物身份和原始输入，修正后重试');
      for (const item of exported.run.items) { const read = isRecord(item) ? atomOriginal(item) : null; if (!read) failCall('invalid_parameters', '重组后的用例缺少测试用例 ID 或原句', '请检查运行、范围、产物身份和原始输入，修正后重试'); population.push(read.autoid); originals[read.autoid] = read.original; }
      if (activeScope) {
        const rGroups = Array.isArray(exported.run.groups) ? exported.run.groups : [];
        const rScope = rGroups.find((g): g is Record<string, unknown> => isRecord(g) && g.kind === 'recompose-scope@1' && isRecord(g.scope))?.scope as Record<string, unknown> | undefined;
        const rOut = rScope && Array.isArray(rScope.out_of_scope) ? rScope.out_of_scope : [];
        for (const entry of rOut) {
          if (!isRecord(entry) || typeof entry.autoid !== 'string' || !entry.autoid) continue;
          const titleText = typeof entry.title === 'string' ? entry.title : '';
          if (!originals[entry.autoid] && titleText) originals[entry.autoid] = { title: titleText, lines: [] };
          if (!population.includes(entry.autoid)) population.push(entry.autoid);
        }
      }
    }
    const compiledIds = new Set([...dispatches, ...unsent].flatMap((d) => d.items));
    const excluded = [...new Set([...plans.values()].flatMap((p) => excludedOf(p.run)))].filter((id) => !compiledIds.has(id));
    // The compile itself opens each later run without the cases that have left it. Those have a row in its state; a case that the user left out has none, and without a state nobody can tell them apart.
    const leftOutByUser = state ? excluded.filter((id) => !state.cases.some((c) => c.autoid === id)) : [];
    for (const d of [...dispatches, ...unsent]) for (const item of (plans.get(d.plan_run)!.run.items as unknown[]) ?? []) {
      const autoid = autoidOf(item); if (!autoid || !isRecord(item)) continue;
      const original = planOriginal(item); if (original) originals[autoid] = original;
      if (!args.recompose && !population.includes(autoid)) population.push(autoid);
    }
    if (activeScope) {
      for (const p of plans.values()) {
        const groups = Array.isArray(p.run.groups) ? p.run.groups : [];
        const gScope = groups.find((g): g is Record<string, unknown> => isRecord(g) && g.kind === 'case-compile' && isRecord(g.scope))?.scope as Record<string, unknown> | undefined;
        const groupOut = gScope && Array.isArray(gScope.out_of_scope) ? gScope.out_of_scope : [];
        for (const entry of groupOut) {
          if (!isRecord(entry) || typeof entry.autoid !== 'string' || !entry.autoid) continue;
          const titleText = typeof entry.title === 'string' ? entry.title : '';
          if (!originals[entry.autoid] && titleText) originals[entry.autoid] = { title: titleText, lines: [] };
          if (!population.includes(entry.autoid)) population.push(entry.autoid);
        }
      }
    }
    if (!args.recompose) for (const autoid of excluded) if (!population.includes(autoid)) population.push(autoid);
    population = population.filter((v, k, all) => all.indexOf(v) === k);

    if (activeScope) {
      const missingFromDoc = activeScope.cases.filter((autoid) => !population.includes(autoid));
      if (missingFromDoc.length) {
        failCall('invalid_parameters', `Hub 运行记录中的 parameters.scope 包含不在本次文档测试用例里的编号：${missingFromDoc.join('、')}。请检查运行参数与文档后重试`, '请检查运行、范围、产物身份和原始输入，修正后重试');
      }
      const allowed = new Set(activeScope.cases);
      for (const d of [...dispatches, ...unsent]) {
        const extra = d.items.filter((autoid) => !allowed.has(autoid));
        if (extra.length) {
          failCall('invalid_parameters', `测试执行 ${d.run} 包含未纳入本次 parameters.scope 的测试用例 ${extra.join('、')}。请检查运行范围并重新用 start_run 编写与测试执行后重试`, '请检查运行、范围、产物身份和原始输入，修正后重试');
        }
      }
    }
    const scopeSet = activeScope ? new Set(activeScope.cases) : null;
    const inScope = scopeSet ? population.filter((autoid) => scopeSet.has(autoid)) : population;
    const outOfScopeCases: OutOfScopeCase[] = scopeSet
      ? population.filter((autoid) => !scopeSet.has(autoid)).map((autoid) => ({ autoid, title: originals[autoid]?.title ?? '标题未知' }))
      : [];
    const scopeSummary: ScopeSummary | undefined = activeScope
      ? { words: activeScope.words, cases: activeScope.cases, outOfScope: outOfScopeCases, totalCases: population.length }
      : undefined;

    // Nothing is left to compile, and no run was opened under the version of the pack that is installed now (renew of pipeline.ts): the runs are those another version checked, whose workbooks this generator does not write.
    // What did not pass there is delivered as it ran, from the work folder and by its digest. A pass is read against its plan again, which only that version can do.
    const lockedPack = ({ result }: RunInputs): unknown => { const locks = isRecord(result.result) ? result.result.locks : result.locks; return isRecord(locks) ? locks.pack : undefined; };
    const asItRan = new Map<string, Uint8Array>();
    if (isRecord(pipelineState) && dispatches.length && !unsent.length && dispatches.every((d) => lockedPack(plans.get(d.plan_run)!) !== GENERATOR && d.rows.every((row) => row.verdict !== 'pass'))) {
      const sentAs = await sentWorkbooks(pipelineState as unknown as StateView), kept = await Promise.all(dispatches.map(async (d) => [d, await readFile(sentAs.get(d.run) ?? '').catch(() => null)] as const));
      if (kept.every(([d, bytes]) => bytes !== null && sha256(bytes) === d.sha256)) for (const [d, bytes] of kept) asItRan.set(d.run, bytes!);
    }
    const workbookBindings = new Map<string, { sha256: string; autoids: string[] }>();
    for (const dispatch of [...dispatches, ...unsent]) {
      let binding = workbookBindings.get(dispatch.plan_run);
      if (!binding && asItRan.has(dispatch.run)) workbookBindings.set(dispatch.plan_run, binding = { sha256: dispatch.sha256, autoids: [...dispatch.items].sort() });
      if (!binding) {
        const recipes = recipesOf(plans.get(dispatch.plan_run)!);
        binding = { sha256: sha256(generateWorkbookSet(recipes)), autoids: recipes.map(recipe => String(recipe.fields.autoid)).sort() };
        workbookBindings.set(dispatch.plan_run, binding);
      }
      if (canonicalJson(binding.autoids) !== canonicalJson([...dispatch.items].sort())) failCall('temporarily_unavailable', '测试执行用例清单与其实际自动化用例 Excel 的完整用例清单不一致，交付物尚未写入', '请维护者检查测试执行用的自动化用例 Excel、逐条结果和脚本编写运行绑定，恢复一致的原始记录后重试');
      if (dispatch.sha256 !== binding.sha256) failCall('temporarily_unavailable', '测试执行用的自动化用例 Excel 摘要与其脚本编写结果不一致，交付物尚未写入', '请维护者检查测试执行用的自动化用例 Excel 与原脚本编写结果，恢复对应的原始自动化用例 Excel 和记录后重试');
    }

    const texts = new Map<string, string | null>();
    const textOf = async (run: string, reference: string): Promise<string | null> => {
      const found = /^src:([0-9a-f]{64})$/.exec(reference); if (!found) return null;
      if (!texts.has(found[1])) { try { const bytes = await getRetrying(`${origin}/run-export/${run}/sources/${found[1]}`, bearer, sourceRetry); if (sha256(bytes) !== found[1]) failCall('temporarily_unavailable', '设备输出原件的字节与摘要不一致', '请维护者恢复与原摘要一致的字节后重试'); texts.set(found[1], new TextDecoder('utf-8').decode(bytes)); } catch (error) { if (error instanceof CallFailure) throw error; texts.set(found[1], null); } }
      return texts.get(found[1]) ?? null;
    };
    const hits = new Map<string, RowAudit>(), missingOutputs = new Set<string>(), later = new Map<string, LaterRead[]>(); let markerCount: number | null = null, read = 0, wordless = 0;
    for (const d of dispatches) {
      if (asItRan.has(d.run)) continue;
      const { markers, assertions: assertionsOf, unverified, blocks, absences } = passReviewInputs(inputsOf(plans.get(d.plan_run)!));
      if (markers.length) markerCount = Math.max(markerCount ?? 0, markers.length);
      for (const row of d.rows) {
        if (row.verdict !== 'pass') continue;
        if (unverified.has(row.item) || !assertionsOf.has(row.item)) { missingOutputs.add(auditKey(d.run, row.item)); continue; }
        const text = row.evidence?.log ? await textOf(d.run, row.evidence.log) : null, reads = text ? laterReads(text) : [];
        if (reads.length) later.set(auditKey(d.run, row.item), reads);
        // A check that passed on the reply of another command has not seen its own (host-reply.ts).
        if (text && misreadChecks(text, 'passed').length) { missingOutputs.add(auditKey(d.run, row.item)); continue; }
        // download-returns.ts calls such a pass no result, and the delivery says the same of it.
        if (text && passShowsNothing(text, absences.get(row.item) ?? [])) { missingOutputs.add(auditKey(d.run, row.item)); continue; }
        if (!markers.length && !blocks.has(row.item)) continue;
        if (!text) { wordless++; missingOutputs.add(auditKey(d.run,row.item)); continue; }
        read++;
        const hit = failureLine({ 运行日志: text }, markers, assertionsOf.get(row.item) ?? []);
        if (hit) hits.set(auditKey(d.run, row.item), hit);
      }
    }
    const audited = auditPasses(dispatches, hits).map(d => ({ ...d, rows: d.rows.map(row => missingOutputs.has(auditKey(d.run, row.item)) ? {
      ...row, reported_verdict: row.verdict, verdict: 'inconc',
      missing_fact: '设备输出没有核实，不能算通过',
    } : row) }));
    dispatches.splice(0, dispatches.length, ...audited);
    const reached = (row: JobRow) => Boolean(row.evidence?.log) || Object.keys(row.evidence?.sessions ?? {}).length > 0;
    for (const [k, d] of dispatches.entries()) {
      if (d.rows.some(row => row.execution_contexts?.progress !== undefined)) continue;
      const tail = trailingUnreached(d.items, d.rows.map((row) => ({ item: row.item, reached: reached(row) })));
      if (!tail) continue;
      const reference = d.rows.find((row) => row.item === tail.last)?.evidence?.log;
      const found = unexecutedAfter(tail, reference ? await textOf(d.run, reference) : null, (item) => originals[item]?.title);
      if (found.size) dispatches[k] = { ...d, rows: d.rows.map((row) => found.has(row.item) ? { ...row, verdict: 'none', not_executed: found.get(row.item)! } : row) };
    }
    // The volumes ran apart when a plan run of this compile is a batch of it, compiles one case by its number, or belongs to another lineage of the same mind map, and when the pipeline holds cases to the
    // workbook they passed in as a whole: one that waited for a judgement ran after the others, alone.
    const ownWorkbooks = isRecord(pipelineState) && Array.isArray(pipelineState.cases) && pipelineState.cases.some((c) => isRecord(c) && c.whole === true);
    const combineDisjointPasses = dispatches.length > 1 && (ownWorkbooks || planMetas.some((m) => m.key !== primaryKey || (isRecord(m.run.parameters) && (typeof m.run.parameters.autoid === 'string' || typeof m.run.parameters.batch === 'number'))));
    // Where no run of all cases in one workbook passed, the workbooks that had passed before are delivered: what failed when their cases ran together says nothing against them.
    const setAside = dispatches.filter((d) => state?.whole_aside?.includes(d.run));
    // Every plan that passes has passed by now. Of a case that ended without a solution though an analysis laid its failure on the device, the report says whether passed plans of its kind make settings that its own does not (functions/open-settings.ts).
    // Which ones is written into no file: the last reply has them (pipeline.ts left-open).
    const other: NonNullable<ReportInput['other_settings']> = {}, counted: NonNullable<ReportInput['counted']> = {}, notAgain: NonNullable<ReportInput['not_again']> = {}, unanswered: NonNullable<ReportInput['unanswered']> = {}, unsettled: string[] = [];
    for (const [c, open] of state ? await openAtEnd(state) : []) if (open?.length !== 0) other[c.autoid] = open === null ? null : true;
    for (const c of state?.cases ?? []) if (c.stage === 'excluded') {
      if (c.not_again !== undefined) notAgain[c.autoid] = notAgainWords(c.not_again);
      const shown = leftAsDefect(c.excluded) ? undefined : await countOf(state!, c), count = leftUnsolved(c.excluded) ? shown : undefined;
      // It is out for another reason, and the runs of its last plan have not settled what an analysis laid on the device: a single pass is no pass there either.
      if (leftUnsolved(c.excluded) || c.again !== undefined || shown && comesNext(shown) !== 'passed') unsettled.push(c.autoid);
      if (leftUnsolved(c.excluded) && await blindFinding(state!, c)) unanswered[c.autoid] = true;
      if (count) counted[c.autoid] = { runs: count.defect.runs, failed: count.defect.failed, ...(count.defect.runs_in_all === undefined ? {} : { runs_in_all: count.defect.runs_in_all }), complete: count.complete };
    }
    // What the compile ended as a defect of the device, with what its runs showed (functions/device-defect.ts).
    const defects = Object.fromEntries((state?.cases ?? []).flatMap((c) => (c.stage === 'excluded' && leftAsDefect(c.excluded) ? [[c.autoid, c.device_defect ?? null] as const] : [])));
    const assembly = assemble(inScope, dispatches.filter((d) => !setAside.includes(d)), { combineDisjointPasses, ended: new Set([...Object.keys(defects), ...unsettled]) });
    const undelivered = assembly.cases.filter((c) => c.status !== 'accepted').map((c) => c.autoid);
    const deliveredIds = assembly.cases.filter((c) => c.status === 'accepted').map((c) => c.autoid);
    const made = notesValue ? null : await finalNotes({
      state: args.state!,
      ...(args.returns ? { returns: args.returns } : {}),
      add: undelivered,
      drop: deliveredIds,
    });
    const notes = readNotes(notesValue ?? made!.notes, undelivered);
    const unissuedPlans = assembly.cases.filter(c => c.status === 'unrun' && (unsent.some(u => u.items.includes(c.autoid)) || c.not_executed?.length));
    if (unissuedPlans.length) {
      const volume = assembly.unsuccessful ?? { items: [], sources: {} };
      for (const outcome of unissuedPlans) {
        const source = outcome.not_executed?.at(-1) ?? unsent.filter(u => u.items.includes(outcome.autoid)).at(-1)!;
        if (!volume.items.includes(outcome.autoid)) volume.items.push(outcome.autoid);
        volume.sources[outcome.autoid] = { plan_run: source.plan_run, run: source.run };
      }
      volume.items.sort((a,b) => inScope.indexOf(a) - inScope.indexOf(b));
      assembly.unsuccessful = volume;
    }

    if (assembly.unsuccessful) {
      const latest = [...planRuns.keys()].sort((a,b) => (planRuns.get(a)! > planRuns.get(b)! ? -1 : planRuns.get(a)! < planRuns.get(b)! ? 1 : a > b ? -1 : 1));
      const selected = new Set<string>();
      for (const run of latest) {
        let plan: RunInputs;
        try { plan = await planOf(run); }
        catch (error) { if (error instanceof HubReplyError && (error.status === 409 || error.status === 404)) continue; throw error; }
        const ids = (plan.run.items as unknown[]).map(autoidOf);
        if (!assembly.unsuccessful.items.some(id => !selected.has(id) && ids.includes(id))) continue;
        if (canonicalScopeKey(frozenScopeOf(plan.run, run)) !== canonicalScopeKey(activeScope)) failCall('invalid_parameters', '最近受理的写法与本次冻结范围不一致，不能混入未通过的自动化用例 Excel', '请选择同一冻结范围的编译运行，范围变化后重新编写和检查，不用本地参数缩小范围');
        for (const autoid of assembly.unsuccessful.items) {
          if (selected.has(autoid) || !ids.includes(autoid)) continue;
          const source = dispatches.filter(d => d.plan_run === run && d.items.includes(autoid)).at(-1) ?? unsent.filter(d => d.plan_run === run && d.items.includes(autoid)).at(-1);
          assembly.unsuccessful.sources[autoid] = { plan_run: run, run: source?.run ?? null };
          selected.add(autoid);
        }
        if (selected.size === assembly.unsuccessful.items.length) break;
      }
    }


    const outputs: Array<{ name: string; bytes: Uint8Array }> = [];
    let passFile: { sha256: string } | null = null, unsuccessfulFile: { sha256: string } | null = null;
    let passLast: MovedCase[] = [], unsuccessfulLast: MovedCase[] = [], executed: ExecutedWorkbook[] = [];
    const volumes = assembly.passRuns ?? (assembly.pass ? [assembly.pass] : []);
    const passedWorkbooks = volumes.map((dispatch) => {
      const recipes = recipesOf(plans.get(dispatch.plan_run)!), bytes = generateWorkbookSet(recipes);
      if (sha256(bytes) !== dispatch.sha256) failCall('invalid_parameters', '重新生成的工作簿与测试执行使用的文件不一致', '检查原作业与自动化用例的绑定');
      return { dispatch, bytes, recipes };
    });
    const delivered = asTheyRan(passedWorkbooks), autoidOfCase = new Map((state?.cases ?? []).map((c) => [c.k, c.autoid] as const));
    const whole = state?.whole === undefined ? undefined : whyDelivered(state.whole, delivered.length, (k) => { const autoid = autoidOfCase.get(k) ?? k; return `${autoid} ${originals[autoid]?.title || '标题未知'}`; }, (k) => volumes.some(({ items }) => items.includes(autoidOfCase.get(k) ?? k)));
    for (const { file, bytes, moved } of delivered) { outputs.push({ name: file, bytes }); passLast.push(...moved); }
    if (delivered.length) passFile = { sha256: delivered[0]!.dispatch.sha256 };
    const progress = deliveryEvidence(assembly, [...workbookBindings.values()].flatMap(binding => binding.autoids), volumes);
    if (assembly.unsuccessful && asItRan.size) {
      executed = lastExecuted(assembly.unsuccessful.items, dispatches);
      for (const book of executed) outputs.push({ name: book.file, bytes: asItRan.get(book.run)! });
    } else if (assembly.unsuccessful) {
      const { items, sources } = assembly.unsuccessful;
      const recipes = new Map<string, ReturnType<typeof recipesOf>>();
      const selected = items.map((autoid) => {
        const planRun = sources[autoid].plan_run; const plan = plans.get(planRun)!;
        if (!recipes.has(planRun)) recipes.set(planRun, recipesOf(plan));
        const k = (plan.run.items as unknown[]).findIndex((item) => autoidOf(item) === autoid);
        if (k < 0) failCall('invalid_parameters', `测试用例 ${autoid} ${originals[autoid]?.title ?? '标题未知'} 的自动化用例不在脚本编写结果里，却在测试执行中出现`, '请检查运行、范围、产物身份和原始输入，修正后重试');
        const matching = recipes.get(planRun)!.filter(recipe => String(recipe.fields.autoid) === autoid);
        if (matching.length !== 1) failCall('invalid_parameters', `测试用例 ${autoid} 的最近一次自动化用例缺少唯一可生成的内容`, '请检查原脚本编写结果中的排除、跳过和自动化用例绑定，再重新检查');
        return matching[0];
      });
      // No managed workbook is put together that was never executed. Each of its cases that ran has the one it ran in, whose bytes were compared with the digest of the job above.
      if (selected.some(isManaged)) {
        executed = lastExecuted(items, dispatches);
        for (const book of executed) outputs.push({ name: book.file, bytes: generateWorkbookSet(recipesOf(plans.get(book.plan_run)!)) });
      } else {
        const bytes = generateWorkbookSet(selected, { merged: true });
        unsuccessfulLast = volumeOrder(selected).moved;
        outputs.push({ name: 'unsuccessful_cases.xlsx', bytes }); unsuccessfulFile = { sha256: sha256(bytes) };
      }
    }
    // Every case that ran has its workbook here. One that has not run since the compile went on under a newer pack ended in one of the pack before, which is delivered as it ran.
    const before = made && isRecord(pipelineState) ? await keptBooks(roundDirectories(pipelineState as unknown as StateView).reverse(), assembly.cases.filter((c) => c.status === 'unrun' && made.ran_before[c.autoid]).map((c) => c.autoid)) : [];
    for (const { autoid, bytes, ...book } of before) {
      const held = executed.find((one) => one.sha256 === book.sha256);
      if (held) { held.items.push(autoid); continue; }
      const name = `unsuccessful-${executed.length + 1}.xlsx`;
      executed.push({ file: name, ...book, items: [autoid] }); outputs.push({ name, bytes });
    }

    const logs: ReportInput['logs'] = {};
    for (const outcome of assembly.cases.filter((c) => c.status !== 'accepted')) {
      const last = outcome.history.at(-1); const found = last?.log ? /^src:([0-9a-f]{64})$/.exec(last.log) : null;
      if (!last || !found) continue;
      try { const bytes = await getRetrying(`${origin}/run-export/${last.run}/sources/${found[1]}`, bearer, sourceRetry); if (sha256(bytes) !== found[1]) failCall('temporarily_unavailable', '设备输出与保存的原件不一致', '请维护者恢复与原摘要一致的设备输出原件后重试'); logs[outcome.autoid] = { reference: last.log!, job: last.job, text: new TextDecoder('utf-8').decode(bytes) }; }
      catch (error) { if (error instanceof CallFailure) throw error; logs[outcome.autoid] = { reference: last.log!, job: last.job, text: null, withheld: error instanceof HubReplyError && error.status === 403 ? '没有读取这份设备输出的权限' : '没有取得设备输出的原件' }; }
    }
    const deviceTexts: Record<string, string[]> = {}, syntaxRejected = new Map<string, boolean>();
    for (const outcome of assembly.cases.filter((c) => c.status !== 'accepted')) {
      const last = outcome.history.at(-1); if (!last) continue;
      const texts: string[] = []; const logText = logs[outcome.autoid]?.text; if (logText) texts.push(logText);
      const sessions: Array<{ name: string; text: string | null }> = [];
      for (const [name, reference] of Object.entries(last.sessions ?? {})) {
        const session = { name, text: null as string | null };
        sessions.push(session);
        const found = /^src:([0-9a-f]{64})$/.exec(reference); if (!found) continue;
        try {
          const bytes = await getRetrying(`${origin}/run-export/${last.run}/sources/${found[1]}`, bearer, sourceRetry);
          if (sha256(bytes) !== found[1]) failCall('temporarily_unavailable', '设备会话原件的字节与摘要不一致', '请维护者恢复与原摘要一致的字节后重试');
          session.text = new TextDecoder('utf-8').decode(bytes); texts.push(session.text);
        } catch (error) { if (error instanceof CallFailure) throw error; }
      }
      const planRun = dispatches[last.ordinal - 1]?.plan_run;
      const profile = planRun === undefined ? undefined : plans.get(planRun)?.originals.profile;
      if (profile) {
        const rejected = sessionSyntaxRejected(sessions, hostDevices(profile));
        if (rejected !== undefined) syntaxRejected.set(outcome.autoid, rejected);
      }
      deviceTexts[outcome.autoid] = texts;
    }
    const rounds: Record<string, number> = {};
    for (const outcome of assembly.cases.filter(reworked)) rounds[outcome.autoid] = new Set(outcome.history.filter((h) => h.verdict === 'fail' || h.audit).map((h) => planDigest(plans.get(dispatches[h.ordinal - 1].plan_run)!, outcome.autoid)).filter((digest): digest is string => digest !== null)).size;
    // A conflict names the manuals its run read. After a renewal on other manuals only the plan runs from before it hold them.
    const cited = new Set(Object.values(notes.cases).flatMap((note) => (note.author_conflict ? [note.author_conflict.reference] : [])));
    const trees = new Map<string, unknown>([...dispatches, ...unsent].map((d) => [d.plan_run, plans.get(d.plan_run)?.run.root])), held = (reference: string): boolean => [...trees.values()].some((root) => typeof root === 'string' && reference.startsWith(`tree:${root}/`));
    if ([...cited].some((reference) => !held(reference))) for (const run of preRenewPlanRuns) if (!trees.has(run)) trees.set(run, (await runOf(run))?.root);
    const { statements, unavailable } = await citedStatements(origin, bearer, cited, [...trees.keys()], (run) => trees.get(run), sourceRetry), specifications = await citedSpecifications(origin, bearer, cited, args.recompose ?? (isRecord(openRecord) ? String(openRecord.recompose_run) : undefined), sourceRetry).catch(() => null);
    for (const [reference, { text }] of specifications ?? []) statements.set(reference, text);
    // As with the manual: a source that cannot be read leaves the quotes unchecked and does not hold the delivery back.
    if (specifications === null) for (const reference of cited) if (quotesSpecification(reference)) unavailable.set(reference, SPECIFICATION_UNREAD);
    const conflictGround: DeliveryGround = {
      authored: Object.fromEntries(Object.entries(originals).map(([autoid, original]) => [autoid, authoredWords(original)])),
      statements, unavailable, documents: new Map([...specifications ?? []].flatMap(([reference, { document }]) => (document === undefined ? [] : [[reference, document]]))),
    };
    // The recomposition record of the plan run that wrote each failed case last: the registered mark of a case the specification says is unsupported is read from it (functions/unsupported.ts).
    const lateOf = new Map<string, RunLate | null>(), recompositions = new Map<string, unknown>();
    for (const outcome of assembly.cases.filter((c) => c.status === 'failed')) {
      const planRun = assembly.unsuccessful?.sources[outcome.autoid]?.plan_run, plan = planRun === undefined ? undefined : plans.get(planRun);
      const item = plan && Array.isArray(plan.run.items) ? plan.run.items.find((entry) => autoidOf(entry) === outcome.autoid) : undefined;
      if (planRun === undefined || !isRecord(item)) continue;
      if (!lateOf.has(planRun)) lateOf.set(planRun, await fetchLate(origin, bearer, planRun, retry));
      const record = recompositionRecordOf(item, lateOf.get(planRun));
      if (record !== undefined) recompositions.set(outcome.autoid, record);
    }
    // The cases the compile has left out, by its state file, each with its rounds, on the devices and without a run.
    const left = new Map(isRecord(pipelineState) && Array.isArray(pipelineState.cases) ? pipelineState.cases.flatMap((c) => isRecord(c) && c.stage === 'excluded' && typeof c.autoid === 'string'
      ? [[c.autoid, { ...(typeof c.device_rounds === 'number' ? { device_rounds: c.device_rounds } : {}), ...(typeof c.audit_rounds === 'number' ? { audit_rounds: c.audit_rounds } : {}), ...(typeof c.unwritten_rounds === 'number' ? { unwritten_rounds: c.unwritten_rounds } : {}) }] as const] : []) : []);
    const closed = closeFailed(assembly.cases, notes, rounds, deviceTexts, conflictGround, recompositions, syntaxRejected, left, made?.rulings, defects, made?.ends, made?.silent);
    const facts: Record<string, MissingFact> = {};
    const unrun = closed.cases.filter((c) => c.status !== 'accepted').map((c) => c.autoid);
    const bases = new Map<string, NonNullable<ReturnType<typeof caseBasisOf>>>();
    if (unrun.length) {
      const latestFirst = [...planRuns.keys()].sort((a, b) => (planRuns.get(a)! > planRuns.get(b)! ? -1 : planRuns.get(a)! < planRuns.get(b)! ? 1 : a > b ? -1 : 1));
      const itemsOf = new Map<string, unknown[]>();
      for (const run of latestFirst) { try { const record = await runOf(run); itemsOf.set(run, Array.isArray(record?.items) ? record.items : []); } catch (error) { if (error instanceof CallFailure) throw error; itemsOf.set(run, []); } }
      const answered = new Map<string, unknown>();
      for (const autoid of unrun) {
        for (const holder of latestFirst.filter((run) => itemsOf.get(run)!.some((item) => autoidOf(item) === autoid))) {
          const item = itemsOf.get(holder)!.find((i) => autoidOf(i) === autoid);
          if (!isRecord(item) || typeof item.id !== 'string') continue;
          if (!answered.has(holder)) { let exported: unknown = null; try { exported = hubDocument(await getRunExport(origin, bearer, holder, retry)); } catch (error) { if (error instanceof CallFailure) throw error; } if (exported !== null && (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || exported.run.run !== holder || !isRecord(exported.result) || exported.result.run !== holder)) failCall('temporarily_unavailable', 'Hub 接受结果不属于所请求的脚本编写运行', '请维护者检查运行身份与接受结果绑定后重试'); answered.set(holder, exported); }
          const exported = answered.get(holder);
          if (!isRecord(exported) || !isRecord(exported.result)) continue;
          const basis = caseBasisOf(exported, holder, item.id); if (basis) bases.set(autoid, basis);
          const fact = missingFactOf(exported, holder, item.id); if (fact) facts[autoid] = fact;
          break;
        }
      }
    }
    const basisFor = (outcome: { autoid: string; history: unknown[]; not_executed?: unknown[] }) => {
      const found = bases.get(outcome.autoid); if (!found) return undefined;
      if (!outcome.history.length && !outcome.not_executed?.length && !unsent.some((u) => u.items.includes(outcome.autoid))) return found;
      const gaps = found.gaps.filter((gap) => gap.requirement !== 'workbook_verified');
      return gaps.length ? { ...found, gaps, attributions: [...new Set(gaps.flatMap((gap) => gap.attribution ? [gap.attribution] : []))] } : undefined;
    };
    // The cases the pipeline stopped and left out before a plan of theirs was accepted: its state file is the record. So it is of one whose workbooks the Hub made no job of, whatever it is out for: it can have left for something else since.
    const hadJob = new Set([...dispatches, ...unsent.filter((one) => one.job !== undefined)].flatMap((d) => d.items));
    const unwritten = new Set<string>([...[...left.keys()].filter((autoid) => !hadJob.has(autoid)), ...leftOutByUser]);
    const byHand = new Map((state?.cases ?? []).flatMap((c) => { const words = c.stage === 'excluded' ? defectWritten(c.excluded) : undefined; return words === undefined ? [] : [[c.autoid, words] as const]; }));
    const settled = closeUnrun(closed.cases.map(outcome => ({ ...outcome, ...(byHand.has(outcome.autoid) ? { written: byHand.get(outcome.autoid)! } : {}), ...(outcome.status !== 'accepted' && everRan(made?.runs[outcome.autoid]) ? { runs: made!.runs[outcome.autoid]! } : {}), ...(made?.ran_before[outcome.autoid] ? { ran_before: made.ran_before[outcome.autoid] } : {}), ...(made?.said_before[outcome.autoid] ? { said_before: made.said_before[outcome.autoid] } : {}), ...(made?.ended[outcome.autoid] ? { ended: made.ended[outcome.autoid] } : {}), ...(made?.passed_too[outcome.autoid] ? { passed_too: made.passed_too[outcome.autoid] } : {}), ...(made?.claims_by_program[outcome.autoid] ? { claims_by_program: made.claims_by_program[outcome.autoid] } : {}), ...(basisFor(outcome) ? { basis: basisFor(outcome) } : {}) })), facts, notes, conflictGround, unwritten, made?.rulings, made?.unsupported, defects, made?.ends);
    assembly.cases = asCounted(settled.cases).map(outcome => {
      const note = notes.cases[outcome.autoid];
      const problems = evidenceProblems({ ...notes, cases: note ? { [outcome.autoid]: note } : {} }, { [outcome.autoid]: deviceTexts[outcome.autoid] ?? [] });
      // A quote of the device output that does not hold is no evidence and is shown as such. It takes nothing from a conclusion that rests on other quotes, and it does not hold the delivery back (decision 218).
      return problems.length && note?.evidence !== undefined ? { ...outcome, evidence_unverified: true as const } : outcome;
    });
    assembly.totals = totalsOf(assembly.cases);
    const lastPlan = plans.get((assembly.pass ?? dispatches.at(-1) ?? unsent.at(-1)!).plan_run)!.run;
    const userRulings:NonNullable<ReportInput['userRulings']>={};
    if(assembly.cases.some(outcome=>outcome.closing==='author_conflict')){
      const card=await readFile(resolve('scope.md')).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error;});
      if(card!==null){
        let words:string;try{words=new TextDecoder('utf-8',{fatal:true}).decode(card);}catch{throw new CallFailure('invalid_parameters','工作卡片 scope.md 不是完整 UTF-8','从原件恢复完整卡片后重试，不从模型说明猜用户决定');}
        for(const outcome of assembly.cases.filter(value=>value.closing==='author_conflict')){
          const ids=new Set([outcome.autoid]);
          for(const plan of plans.values())for(const item of Array.isArray(plan.run.items)?plan.run.items:[])if(autoidOf(item)===outcome.autoid&&isRecord(item)&&typeof item.id==='string')ids.add(item.id);
          const rulings=extractScopeUserRulings(words,ids,outcome.autoid);
          if(rulings.length)userRulings[outcome.autoid]=rulings.map(row=>({source:'scope.md',...row}));
        }
      }
    }
    const checkpoints: Record<string, ModelCheckpoint[]> = {};
    const rewrites: Record<string, AuthorRewrite[]> = {}, disagreements: NonNullable<ReportInput['disagreements']> = {};
    const auditSaid: Record<string, string> = {}, absentIn: NonNullable<ReportInput['absent_only']> = {}, uncheckedIn: NonNullable<ReportInput['undo_unchecked']> = {};
    const unmet: Record<string, string[]> = {}, replaced: Record<string, Array<{ case: string; bed: string }>> = {}, claimed: Record<string, Array<{ case: string; bed: string }>> = {}, logins: Record<string, string[]> = {};
    const priorRemovals: NonNullable<ReportInput['prior_removals']> = {};
    const passPlanByItem = new Map<string, string>();
    for (const d of assembly.passRuns ?? (assembly.pass ? [assembly.pass] : [])) for (const item of d.items) passPlanByItem.set(item, d.plan_run);
    for (const outcome of assembly.cases) {
      const planRun = passPlanByItem.get(outcome.autoid) ?? assembly.unsuccessful?.sources[outcome.autoid]?.plan_run;
      const plan = planRun === undefined ? undefined : plans.get(planRun);
      const item = plan && Array.isArray(plan.run.items) ? plan.run.items.find((entry) => autoidOf(entry) === outcome.autoid) : undefined;
      const found = plan && isRecord(item) && typeof item.id === 'string' ? modelCheckpointsOf(plan.result, item.id) : [];
      if (found.length) checkpoints[outcome.autoid] = found;
      if (plan && isRecord(item) && typeof item.id === 'string') {
        const disclosed = planDisclosuresOf(plan.submission, item.id), said = auditSaidOf(plan.submission, item.id);
        if (said !== undefined) auditSaid[outcome.autoid] = said;
        const removed = priorRemovalsOf(plan.result, item.id);
        if (removed.length) priorRemovals[outcome.autoid] = removed;
        const undos = undosOf(plan.result, item.id);
        if (undos.length) uncheckedIn[outcome.autoid] = undos;
        if (disclosed.absent.length) absentIn[outcome.autoid] = disclosed.absent;
        if (disclosed.unmet.length) unmet[outcome.autoid] = disclosed.unmet;
        if (disclosed.replacements.length) replaced[outcome.autoid] = disclosed.replacements;
        if (disclosed.claims.length) claimed[outcome.autoid] = disclosed.claims;
      }
      if (planRun !== undefined && isRecord(item)) {
        if (!lateOf.has(planRun)) lateOf.set(planRun, await fetchLate(origin, bearer, planRun, retry));
        const record = recompositionRecordOf(item, lateOf.get(planRun)), changed = authorRewritesOf(record), apart = disagreementsOf(record), accounts = plan && typeof item.id === 'string' ? loginsOfEnvironment(record, plan.submission, item.id) : [];
        if (changed.length) rewrites[outcome.autoid] = changed;
        if (apart.length) disagreements[outcome.autoid] = apart;
        if (accounts.length) logins[outcome.autoid] = accounts;
      }
    }
    const hints = closingHints(assembly.cases, notes, unsent);
    const clarificationQuestions: ClarificationQuestion[] = assembly.cases
      .filter((c) => c.status !== 'accepted' && (c.missing?.request_kind === 'clarification' || (isRecord(c.missing?.exit) && c.missing.exit.request_kind === 'clarification')))
      .map((c) => ({
        autoid: c.autoid,
        title: originals[c.autoid]?.title ?? '标题未知',
        plan_run: c.missing!.plan_run,
        requirement: c.missing!.requirement,
        missing: c.missing!.missing,
        ...(isRecord(c.missing?.exit) ? { audience: c.missing.exit.audience, exit: c.missing.exit } : {}),
      }));
    const clarificationBatch: ClarificationBatch | undefined = clarificationQuestions.length
      ? { schema: 'clarification-batch@1', count: clarificationQuestions.length, questions: clarificationQuestions }
      : undefined;
    const repeats = await repeatedDelivery(args.out, dispatches, started);
    // Of the run in which the case passed last.
    const later_reads = Object.fromEntries(assembly.cases.flatMap((c): Array<[string, LaterRead[]]> => { const run = c.status === 'accepted' ? c.history.findLast((h) => h.verdict === 'pass')?.run : undefined, reads = run === undefined ? undefined : later.get(auditKey(run, c.autoid)); return reads ? [[c.autoid, reads]] : []; }));
    const advice = Object.fromEntries((state?.cases ?? []).flatMap((c) => (c.audit_advice === undefined ? [] : [[c.autoid, c.audit_advice] as const]))), wentBack = Object.fromEntries((state?.cases ?? []).flatMap((c) => (c.went_back === undefined ? [] : [[c.autoid, c.went_back] as const])));
    const leftOpen = await unsettledOf((state?.cases ?? []).filter((c) => inScope.includes(c.autoid)));
    const of_map = ofMap(primaryMeta?.run);
    const input: ReportInput = { judge, ...(of_map === undefined ? {} : { of_map }), ...(Object.keys(leftOpen).length ? { unsettled: leftOpen } : {}), ...(Object.keys(advice).length ? { audit_advice: advice } : {}), ...(Object.keys(wentBack).length ? { went_back: wentBack } : {}), ...(Object.keys(auditSaid).length ? { audit_said: auditSaid } : {}), ...(Object.keys(absentIn).length ? { absent_only: absentIn } : {}), ...(Object.keys(priorRemovals).length ? { prior_removals: priorRemovals } : {}), ...(Object.keys(uncheckedIn).length ? { undo_unchecked: uncheckedIn } : {}), ...(made && Object.keys(made.suspected).length ? { suspected: made.suspected } : {}), ...(made && Object.keys(made.failed_before).length ? { failed_before: made.failed_before } : {}), ...(Object.keys(other).length ? { other_settings: other } : {}), ...(Object.keys(unanswered).length ? { unanswered } : {}), ...(Object.keys(counted).length ? { counted } : {}), ...(Object.keys(notAgain).length ? { not_again: notAgain } : {}), ...(repeats ? { repeats } : {}), ...(Object.keys(later_reads).length ? { later_reads } : {}), ...(Object.keys(userRulings).length?{userRulings}:{}),...(Object.keys(checkpoints).length?{checkpoints}:{}),...(Object.keys(rewrites).length ? { rewrites } : {}),...(Object.keys(disagreements).length ? { disagreements } : {}),...(Object.keys(replaced).length ? { replacements: replaced } : {}),...(Object.keys(claimed).length ? { claims: claimed } : {}),...(Object.keys(logins).length ? { logins } : {}),...(Object.keys(unmet).length ? { unmet } : {}),...(clarificationBatch ? { clarificationBatch } : {}),unsent, name: args.name ?? basename(resolve(args.out)), generatedAt: localMinute(now()), build: typeof lastPlan.build === 'string' ? lastPlan.build : null, assembly, notes, originals, excluded: leftOutByUser, files: { pass: passFile, unsuccessful: unsuccessfulFile, ...(executed.length ? { executed } : {}) }, logs, passAudit: { markers: markerCount, read, downgraded: hits.size, wordless }, placedLast: { pass: passLast, unsuccessful: unsuccessfulLast }, ...(scopeSummary ? { scope: scopeSummary } : {}), ...(whole === undefined ? {} : { whole }) };
    // delivery-input.json is the report input as it is now, with the artifacts it will be listed with: a final step over several scopes reads it back (assemble-scopes.ts).
    input.artifacts = [...outputs.map(output => output.name), ...WRITTEN_REPORT_FILES, ...(args['keep-input'] === undefined ? [] : [REPORT_FILES.input])];
    const keptInput = args['keep-input'] === undefined ? null : keptInputBytes(input);
    outputs.push(
      { name: REPORT_FILES.report, bytes: Buffer.from(deliveryReport(input)) },
      { name: REPORT_FILES.unsuccessful, bytes: Buffer.from(unsuccessfulReport(input)) },
      { name: REPORT_FILES.junit, bytes: Buffer.from(junitXmlReport({ ...input, suiteName: input.name, secrets: bearer ? [bearer] : [] })) },
    );
    const acceptedItems = assembly.passRuns && assembly.passRuns.length > 1 ? inScope.filter((id) => assembly.cases.some((c) => c.autoid === id && c.status === 'accepted')) : (assembly.pass?.items ?? []);
    const summary = {
      schema: 'case-delivery@1', generator: GENERATOR, name: input.name, generated_at: now().toISOString(), build: input.build, judge, judge_line: JUDGE_LINE, totals: assembly.totals,
      progress,
      ...(of_map === undefined ? {} : { mind_map: of_map }),
      verdict_summary: assemblyVerdictSummary(assembly.cases, input),
      ...(scopeSummary ? {
        scope: { source: 'hub_run_parameters', words: scopeSummary.words, cases: scopeSummary.cases },
        in_scope_total: inScope.length,
        out_of_scope_total: scopeSummary.outOfScope.length,
        out_of_scope: scopeSummary.outOfScope,
      } : {}),
      dispatches: dispatches.map((d) => ({ run: d.run, job: d.job, plan_run: d.plan_run, sha256: d.sha256, items: d.items })),
      added_runs: added,
      ...(repeats ? { repeats: { delivery: repeats.delivery, device_run_started_at: repeats.startedAt } } : {}),
      ...(Object.keys(later_reads).length ? { later_reads: Object.entries(later_reads).flatMap(([autoid, reads]) => reads.map((read) => ({ autoid, ...read }))) } : {}),
      unsent_runs: unsent,
      pass_audit: { markers: markerCount, read, downgraded: [...hits.entries()].map(([key, hit]) => { const [run, item] = key.split('\u0000'); return { run, item, where: hit.where, line: hit.line }; }), wordless },
      pass_volume: passVolumeOf(delivered, acceptedItems),
      ...(state?.whole === undefined ? {} : { whole_run: { runs: (state.whole.not_passed ?? 0) + (state.whole.result === undefined ? 1 : 0), ...(state.whole.result === undefined ? {} : { result: state.whole.result }), ...(state.whole.why ? { why: state.whole.why } : {}), ...(state.whole.split ? { split: state.whole.split } : {}), missed: state.whole.missed.map((k) => autoidOfCase.get(k) ?? k), set_aside: setAside.map((d) => d.run) } }),
      unsuccessful_volume: assembly.unsuccessful || executed.length ? { ...(unsuccessfulFile ? {file:'unsuccessful_cases.xlsx',sha256:unsuccessfulFile.sha256} : {}), ...(executed.length ? { workbooks: executed } : {}), items: (assembly.unsuccessful?.items ?? []).map((autoid) => ({ autoid, plan_run: assembly.unsuccessful!.sources[autoid].plan_run, run: assembly.unsuccessful!.sources[autoid].run })), dispatched: unsuccessfulFile === null && executed.length > 0, ...(unsuccessfulLast.length ? { moved_tail: unsuccessfulLast } : {}) } : null,
      ...(clarificationBatch ? { clarification_batch: clarificationBatch } : {}),
      ...(keptInput === null ? {} : { input: { file: REPORT_FILES.input, sha256: sha256(keptInput) } }),
      hints,
      incomplete: hints.length > 0,
      closings: Object.fromEntries((Object.keys(CLOSING) as Array<keyof typeof CLOSING>).map((closing) => [closing, assembly.cases.filter((c) => c.closing === closing).length])),
      artifacts: input.artifacts,
      cases: assembly.cases.map((c) => ({ autoid: c.autoid, title: originals[c.autoid]?.title ?? null, status: c.status, label: STATUS[c.status], verdict: caseVerdict(c), disposition: caseDisposition(c), anomaly_classification: caseAnomalyClassification(c, notes), ...(c.closing ? { closing: c.closing, closing_label: CLOSING[c.closing], rounds: c.rounds, audit_rounds: c.audit_rounds, unwritten_rounds: c.unwritten_rounds } : {}), ...(c.missing ? { missing: c.missing } : {}), ...(c.basis ? { basis: c.basis } : {}), ...(c.ruling ? { ruling: c.ruling } : {}), ...(c.said_before ? { said_before: c.said_before } : {}), ...caseRecord(input, c), ...(notes.cases[c.autoid] ? { model_claims: { ...notes.cases[c.autoid], ...(!c.history.length ? { round: undefined } : {}) } } : {}), ...(c.claims_by_program ? { claims_by_program: c.claims_by_program } : {}), ...(made?.stopped[c.autoid] ? { stopped: made.stopped[c.autoid] } : {}), ...(c.pending?.length ? { pending: c.pending, reenter: true } : {}), ...(c.not_executed?.length ? { not_executed: c.not_executed } : {}), ...(c.conflict ? { conflict: c.conflict } : {}), ...(c.unsupported ? { unsupported: c.unsupported } : {}), ...(userRulings[c.autoid]?.length?{user_rulings:userRulings[c.autoid]}:{}),...(checkpoints[c.autoid]?.length?{model_checkpoints:checkpoints[c.autoid]}:{}), ...(rewrites[c.autoid]?.length ? { model_rewrites: rewrites[c.autoid] } : {}), ...(replaced[c.autoid]?.length ? { address_replacements: replaced[c.autoid] } : {}), ...(claimed[c.autoid]?.length ? { address_claims: claimed[c.autoid] } : {}), ...(logins[c.autoid]?.length ? { accounts_of_environment: logins[c.autoid] } : {}), ...(unmet[c.autoid]?.length ? { unmet_preconditions: unmet[c.autoid] } : {}), dispatches: c.history.map((h) => ({ run: h.run, job: h.job, verdict: h.verdict, reported_verdict: h.reported_verdict ?? h.verdict, label: terminalLabel(h.verdict), ...(h.log ? { log: h.log } : {}), ...(h.execution_contexts ? { execution_contexts: h.execution_contexts } : {}), ...(h.report_check ? { report_check: h.report_check } : {}), ...(h.audit ? { audit: h.audit } : {}), ...(h.qualifier ? { qualifier: h.qualifier } : {}), ...(h.accepted_as_fact === undefined ? {} : { accepted_as_fact: h.accepted_as_fact }), ...(h.missing_facts ? { missing_facts: h.missing_facts } : {}), ...(h.missing_fact ? { missing_fact: h.missing_fact } : {}), ...(h.next_action ? { next_action: h.next_action } : {}) })) })),
    };
    outputs.push({ name: REPORT_FILES.summary, bytes: json(summary) });
    if (keptInput !== null) outputs.push({ name: REPORT_FILES.input, bytes: keptInput });

    // What the flow state already records as released is not asked of the Hub again; what is still to be released needs its inventory before anything is written.
    const decisions = bookings.length && !hints.length ? decide(bookings, { keep: args['keep-booking'] !== undefined, release: args['release-booking'] !== undefined }, await releasedBookings(args.state)) : [];
    requireInventories(decisions);
    await emptyOrAbsent(args.out);
    await mkdir(args.out, { recursive: true, mode: 0o700 });
    const written: string[] = []; const files: Record<string, string> = {};
    try { for (const { name, bytes } of outputs) { const path = join(args.out, name); await writeFile(path, bytes, { flag: 'wx', mode: 0o600 }); written.push(path); files[name] = sha256(bytes); } if (canonicalJson(Object.keys(files).sort()) !== canonicalJson(input.artifacts.slice().sort())) failCall('invalid_parameters', '实际写出的文件与报告清单不一致，交付目录已撤回', '请检查运行、范围、产物身份和原始输入，修正后重试'); }
    catch (error) { await Promise.all(written.map((path) => rm(path, { force: true }))); throw error; }
    const out = resolve(args.out);
    const bookingOutcomes = await carryOut(decisions, (run, inventory) => releaseBooking(hubTools(origin, bearer, RELEASE_TIMEOUT_MS), run, inventory), inventoryOrDefault);
    // The flow state is told what was released, so that a later delivery from the same state does not release it again; the delivery stands whether or not this is written.
    if (args.state !== undefined) await recordReleased(args.state, bookingOutcomes.filter(({ settled }) => settled.state === 'released').map(({ settled }) => settled.run)).catch(() => undefined);
    process.stdout.write(await answerLine({
      out,
      totals: assembly.totals, progress,
      ...(scopeSummary ? { scope: { source: 'hub_run_parameters', words: scopeSummary.words, cases: scopeSummary.cases }, in_scope_total: inScope.length, out_of_scope_total: scopeSummary.outOfScope.length } : {}),
      files,
      runs: dispatches.map((d) => d.run),
      added_runs: added,
      cases: assembly.cases.map((c) => ({ autoid: c.autoid, title: originals[c.autoid]?.title ?? null, status: c.status, label: STATUS[c.status], ...(c.closing ? { closing: c.closing, closing_label: CLOSING[c.closing] } : {}) })),
      ...(clarificationBatch ? { clarification_batch: clarificationBatch } : {}),
      hints,
      ...(bookingOutcomes.length ? { booking: bookingJson(bookingOutcomes.at(-1)!.settled), bookings: bookingOutcomes.map(({ role, settled }) => ({ role, ...bookingJson(settled) })) } : {}),
      counts: countsOf(input),
      reply: [replyText(out, Object.keys(files), assembly.cases, input), ...bookingLines(bookingOutcomes)].join('\n'),
      message: hints.length ? `The delivery is not complete: the report lacks something of ${hints.length} cases (hints)` : 'The delivery is complete: the report and the workbooks are written',
      ...nextOf(bookingOutcomes),
    }, 'delivery') + '\n');
    return hints.length ? SYSEXITS.EX_DATAERR : SYSEXITS.EX_OK;
  } catch (error) { process.stderr.write(formatClientCallError(await withFinishedDelivery(error, outDirectory)) + '\n'); process.stdout.write(kindLine(failureOf(error))); return clientErrorExitCode(error); }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
