import { confirmedAddresses, executableParameterTexts, parameterConfirms, positionalSlot, replacementApplied, sameAddress } from './address-position.ts';
import { clip, isRecord, failCall, inEnglish, localMinute } from './text.ts';
import { absentOnly, type AbsentOnly } from './absent-only.ts';
import { adviceHeads } from './fidelity.ts';
import type { Disagreement } from './open-issues.ts';
import { confirmedUnsupported, shownUnsupported, statedUnsupported } from './unsupported.ts';
import type { MovedCase } from './channels.ts';
import type { DeviceDefect, FailedBefore } from './device-defect.ts';
import type { PassedToo } from './same-plan.ts';
import { readSlots } from './slots.ts';
import { STOPS } from './stop-words.ts';
import { placeIn, type QuotePlace } from './specification-quote.ts';
import { numberCheck, type NumberCheck } from './number-check.ts';
import type { LaterRead } from './repeat-log.ts';
import { ATTRIBUTION_CAUSE, CLOSED_CAUSE, namesNone, plainSentence, readableSentence, RECORDED_CAUSE, UNKNOWN_CAUSE, UNSHOWN } from './root-cause.ts';
import { lineSaid, printedLines } from './failure-packet.ts';
import type { DeliveryDisposition, EffectOutcome } from '../../../../contracts/generated/vocabulary.ts';
import { labelOf, isAttribution, isVerdict, type Attribution, type Verdict } from './generated/vocabulary.ts';
import {
  anomalyCodeForAttribution,
  AttributionCallError,
  authorConflictProblems as authorConflictProblemsBase, deviceOutputs as deviceOutputsBase,
  evidenceProblems, executionRefusals, failureLine, LEADING_PROMPT,
  lockedStatements as lockedStatementsBase, LOG_STAMP, longNames, MAX_ROUNDS, ranJob, ranRows,
  deviceQuoteMatches, quotesSpecification, readNotes as readNotesBase, runnerAbort, syntaxRejections,
  type AuthorConflict, type CaseNote, type ConflictGround, type DefectCandidate, type ExecutionRefusal,
  type Ieee1044AnomalyCode, type LongName, type Notes, type RowAudit, type RunnerAbort, type SyntaxRejection,
} from './generated/skills/failure-attribution/attribution/index.ts';

export {
  anomalyCodeForAttribution,
  AttributionCallError,
  evidenceProblems, executionRefusals, failureLine, LEADING_PROMPT,
  LOG_STAMP, longNames, MAX_ROUNDS, ranJob, ranRows, runnerAbort, syntaxRejections,
  type AuthorConflict, type CaseNote, type ConflictGround, type DefectCandidate, type ExecutionRefusal,
  type Ieee1044AnomalyCode, type LongName, type Notes, type RowAudit, type RunnerAbort, type SyntaxRejection,
};

function rethrowAttr<T>(fn: () => T): T {
  try { return fn(); } catch (e) { if (e instanceof AttributionCallError) failCall(e.category, e.fact, e.next_action); throw e; }
}

export const deviceOutputs = (returnsDir: string, autoid: string): Promise<string[]> =>
  deviceOutputsBase(returnsDir, autoid).catch((e) => { if (e instanceof AttributionCallError) failCall(e.category, e.fact, e.next_action); throw e; });

export const readNotes = (value: unknown, undelivered: string[]): Notes =>
  rethrowAttr(() => readNotesBase(value, undelivered, { guideHint: '交付工具说明', nextHint: '请按交付说明提供模型说明文件并保留原句' }));

/** The same reading of the notes of a failure analysis for the analysing model: a refusal stays an AttributionCallError, whose words are English. */
export const readNotesForModel = (value: unknown, undelivered: string[]): Notes => readNotesBase(value, undelivered, { audience: 'model' });

export const lockedStatements = (bytes: Uint8Array, run: string, wanted: ReadonlySet<string>): { root: string; statements: Map<string, string> } =>
  rethrowAttr(() => lockedStatementsBase(bytes, run, wanted, '本次脚本编写'));

export const authorConflictProblems = (autoid: string, conflict: AuthorConflict, ground: ConflictGround | undefined): string[] =>
  authorConflictProblemsBase(autoid, conflict, ground, { sourceHint: '用例重组或脚本编写时的测试用例', manualHint: '脚本编写时使用的手册和命令树' });

/** What a delivery holds the quotes of its notes against. `documents`: the file names of the specifications among the statements. */
export type DeliveryGround = ConflictGround & { documents?: ReadonlyMap<string, string> };
/** The conflict a case is closed by. `specification`: where the quoted line stands, when it is one of a specification. */
export type ClosedConflict = AuthorConflict & { specification?: QuotePlace & { document?: string } };
/** A conflict whose quotes hold. Whoever rules on it finds the line of the specification by its place. */
function closedConflict(conflict: AuthorConflict, ground: DeliveryGround): ClosedConflict {
  const place = quotesSpecification(conflict.reference) ? placeIn(ground.statements.get(conflict.reference)!.replace(/\r/g, ''), conflict.manual.replace(/\r/g, '')) : null, document = ground.documents?.get(conflict.reference);
  return place === null ? conflict : { ...conflict, specification: { ...place, ...(document === undefined ? {} : { document }) } };
}

export const STATUS = { accepted: '交付', failed: '测试执行未通过', unsettled: labelOf('verdict', 'inconc'), unrun: '未执行测试' } as const;
export type Status = keyof typeof STATUS;

export interface NotExecuted { by: { item: string; step: number | null }; reason: string; next_action: string }
type ContextCheck = {
  checked: boolean; observed?: string; source: string;
  progress?: Array<{ item:string; row:number; command_sha256:string; started_sha256:string;
    sent_sha256?:string; executed_sha256?:string; restored_sha256?:string }>;
};
export interface JobRow { execution_contexts?: ContextCheck; report_check?: { mapped_verdict?: string; [key: string]: unknown }; reported_verdict?: string | null; qualifier?: { epistemic: string; marks: string[] }; accepted_as_fact?: boolean; missing_facts?: string[]; missing_fact?: string; next_action?: string; item: string; verdict: string; evidence?: { log?: string; sessions?: Record<string, string> }; audit?: RowAudit; not_executed?: NotExecuted }
/** Why nothing went to a device, and what to do: in Chinese for people, with the English for a model beside it. A Hub of before 2026-12-25 has no English. */
export interface UnsentFact { fact: string; next_action: string; english?: { fact?: string; next_action?: string } }
/** The same as a model is told it. */
export const factForModel = ({ english, ...fact }: UnsentFact): UnsentFact => ({ ...fact, ...english });
/** Whether the runner had reported a verdict that the Hub does not take for one, as a fact is missing for it. The Hub names a fact as missing in each row without a verdict, also where the runner itself had none to report. */
export const notProven = (row: Pick<JobRow, 'verdict' | 'reported_verdict' | 'missing_facts'>): boolean => {
  const said = row.reported_verdict;
  return row.verdict === 'inconc' && isVerdict(said) && (said === 'pass' || said === 'fail') && Boolean(row.missing_facts?.length);
};
export interface ExportedJob { job: string; verification_run: string; plan_run: string; items: string[]; sha256: string; ended: 'done' | 'unknown' | null; outcome: string; frozen: boolean; result: string | null; device_return: string | null; rows: JobRow[] | null;
  missing_facts?: UnsentFact[]; member_missing_facts?: UnsentFact[]; next_action?: string }
/**
 * The outcomes of a job that put nothing on a device: the Hub did not send it, or the executor did not take the workbook, or is known not to have run it. The Hub tries each of them again when the same plans are handed
 * in once more, so the workflow does the same after any of them.
 */
const NOT_ON_A_DEVICE: Partial<Record<EffectOutcome, true>> = { not_dispatched: true, target_rejected: true, proven_not_executed: true };
export const reachedNoDevice = (outcome: unknown): boolean => Object.hasOwn(NOT_ON_A_DEVICE, String(outcome));
export function neverReachedBed(run: string, jobs: readonly ExportedJob[]): boolean {
  const own = jobs.filter((job) => job.verification_run === run);
  return own.length > 0 && own.every((job) => job.ended === 'done' && reachedNoDevice(job.outcome));
}
/** `job`: absent where the Hub made none. `by_executor`: the executor did not take the workbook or did not run it. Else the Hub did not send it. */
export interface Unsent { run: string; job?: string; plan_run: string; sha256: string; items: string[]; missing_facts: UnsentFact[]; member_missing_facts?: UnsentFact[]; next_action?: string; by_executor?: true }
export function unsentOf(run: string, jobs: readonly ExportedJob[]): Unsent {
  const last = jobs.filter((job) => job.verification_run === run).at(-1)!;
  return { run, job: last.job, plan_run: last.plan_run, sha256: last.sha256, items: [...last.items], missing_facts: structuredClone(last.missing_facts ?? []), ...(last.member_missing_facts !== undefined ? { member_missing_facts: structuredClone(last.member_missing_facts) } : {}), ...(last.next_action ? { next_action: last.next_action } : {}), ...(last.outcome === 'not_dispatched' ? {} : { by_executor: true as const }) };
}
const reportFacts = (u: Unsent) => u.member_missing_facts ?? u.missing_facts;
export interface Dispatch { run: string; job: string; plan_run: string; sha256: string; items: string[]; rows: JobRow[] }
export interface Original { title: string; lines: Array<{ text: string; expected: string[] }> }

const SHA = /^[0-9a-f]{64}$/;
const RUN = /^run_[0-9a-z]{26}$/;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string' && v.length > 0);

const CHECK_JOBS = 'The maintainer checks the export of the jobs on the Hub; then read it again';
/** What people are told of a workbook that the executor turned down as a whole, where the Hub names no fact: only the record of the job has the reason. */
const TURNED_DOWN: Partial<Record<EffectOutcome, { fact: string; next_action: string }>> = {
  target_rejected: { fact: '执行器没有接收这份自动化用例 Excel', next_action: '请管理员在 Hub 上查看执行器拒绝的原因，并处理执行器' },
  proven_not_executed: { fact: '执行器没有执行这份自动化用例 Excel', next_action: '请管理员在 Hub 上查看执行器没有执行的原因，并处理执行器' },
};
/** What people are told of a case in a job whose outcome stayed unknown until an administrator settled it. */
const SETTLED_WITHOUT_ROWS = '测试执行的结果未知，管理员已经处置，没有逐条结果';
/**
 * A job that is over, with what the export of the Hub leaves open. One that an administrator has settled without a result will have none: each of its cases came to no conclusion in it, as after a report that lacks them.
 * Read as a job without rows, it ended every later launch at the same place.
 */
function overWith(job: ExportedJob): ExportedJob {
  if (job.ended !== 'done' || job.frozen || job.rows !== null) return job;
  if (job.outcome === 'unknown') return { ...job, rows: job.items.map((item) => ({ item, verdict: 'none', missing_fact: SETTLED_WITHOUT_ROWS })) };
  const told = Object.hasOwn(TURNED_DOWN, job.outcome) && !job.missing_facts?.length && !job.member_missing_facts?.length ? TURNED_DOWN[job.outcome as EffectOutcome]! : null;
  return told === null ? job : { ...job, missing_facts: [{ ...told }], next_action: told.next_action };
}
/** The writer of a plan is told why an earlier test execution is not there: download-run.ts keeps the English of a refusal for its brief. */
export function parseRunJobs(value: unknown, run: string): ExportedJob[] {
  if (!isRecord(value) || value.schema !== 'run-jobs@1' || value.run !== run || !Array.isArray(value.jobs)) failCall('temporarily_unavailable', `Hub 返回的测试执行信息不完整或不属于本次测试执行`, '请维护者检查 Hub 作业导出的结构和运行绑定后重试', inEnglish('What the Hub returned about the test executions is not complete, or it belongs to another run', CHECK_JOBS));
  return value.jobs.map((job) => {
    if (!isRecord(job) || typeof job.job !== 'string' || !RUN.test(String(job.verification_run)) || !RUN.test(String(job.plan_run)) || !strings(job.items) || !SHA.test(String(job.sha256)) || typeof job.frozen !== 'boolean' || typeof job.outcome !== 'string') failCall('temporarily_unavailable', `Hub 返回的测试执行信息不完整`, '请维护者检查 Hub 作业导出的结构和运行绑定后重试', inEnglish('What the Hub returned about a test execution is not complete', CHECK_JOBS));
    if (job.rows !== null && (!Array.isArray(job.rows) || job.rows.some((row) => !isRecord(row) || typeof row.item !== 'string' || typeof row.verdict !== 'string'))) failCall('temporarily_unavailable', `Hub 返回的测试用例结论不完整`, '请维护者检查 Hub 作业导出的结构和运行绑定后重试', inEnglish('What the Hub returned about the verdicts of the test cases is not complete', CHECK_JOBS));
    return overWith(job as unknown as ExportedJob);
  });
}

export function parseSuccessors(value: unknown, run: string): Array<{ run: string; pack: string; started_at: string; parameters: Record<string, unknown>; sources: unknown }> {
  if (!isRecord(value) || value.schema !== 'run-successors@1' || value.run !== run || !Array.isArray(value.successors)) {
    failCall('temporarily_unavailable', 'Hub 返回的后续脚本编写和测试执行信息不完整', '请维护者检查原运行导出协议与完整性后重试');
  }
  return value.successors.map((r) => {
    if (!isRecord(r) || typeof r.run !== 'string' || !RUN.test(r.run) || typeof r.pack !== 'string' || typeof r.started_at !== 'string' || !isRecord(r.parameters) || !Array.isArray(r.sources)) {
      failCall('temporarily_unavailable', 'Hub 返回的后续脚本编写和测试执行信息不完整', '请维护者检查原运行导出协议与完整性后重试');
    }
    return { run: r.run, pack: r.pack, started_at: r.started_at, parameters: r.parameters, sources: r.sources };
  });
}

export function settledDispatch(run: string, jobs: ExportedJob[]): Dispatch {
  const own = jobs.filter((job) => job.verification_run === run);
  const settled = own.filter((job) => job.ended === 'done' && !job.frozen && job.rows !== null);
  const job = settled.at(-1);
  if (!job) {
    const open = own.find((j) => j.ended === null);
    if (open) failCall('temporarily_unavailable', `测试执行还没有结束，请等结束后生成交付报告`, '请读取原作业的进展，取得完整且未冻结的逐条结果后重试');
    const frozen = own.find((j) => j.frozen || j.ended === 'unknown');
    if (frozen) failCall('temporarily_unavailable', '测试执行的结果未知', '请管理员在 Hub 上处置这次测试执行，处置后再生成交付报告');
    failCall('temporarily_unavailable', `尚未执行测试，或设备输出缺少逐条结论；--runs 请只选择已结束的测试执行`, '请读取原作业的进展，取得完整且未冻结的逐条结果后重试');
  }
  const rows = job.rows!;
  if (rows.length !== job.items.length || new Set(rows.map((r) => r.item)).size !== rows.length || rows.some((r) => !job.items.includes(r.item))) failCall('temporarily_unavailable', `设备输出中的结论没有覆盖本次测试执行的全部测试用例`, '请读取原作业的进展，取得完整且未冻结的逐条结果后重试');
  return { run, job: job.job, plan_run: job.plan_run, sha256: job.sha256, items: [...job.items], rows };
}

/** The texts of the note of a case that say why it did not pass and what comes next. */
const NOTE_TEXTS = ['judged', 'cause', 'root_cause', 'remedy'] as const;
export type NoteText = (typeof NOTE_TEXTS)[number];
/** Those of them that the program wrote, from the records of the compile: the ones that are not the words of the analysis the note was made from. */
export const programTexts = (note: CaseNote, analysis?: CaseNote | null): NoteText[] => NOTE_TEXTS.filter((text) => note[text] !== undefined && note[text] !== analysis?.[text]);

export interface Runs { ran: number; failed: number; /** Those that came to no verdict. They say nothing of the case and are none of the others. */ open?: number }
/** Whether a case ever ran, whatever came of it. */
export const everRan = (runs: Runs | undefined): runs is Runs => runs !== undefined && runs.ran + (runs.open ?? 0) > 0;
export interface CaseOutcome { autoid: string; status: Status; history: Array<{ execution_contexts?: ContextCheck; report_check?: JobRow['report_check']; qualifier?: JobRow['qualifier']; accepted_as_fact?: boolean; missing_facts?: string[]; missing_fact?: string; next_action?: string; ordinal: number; run: string; job: string; verdict: string; reported_verdict?: string | null; log?: string; sessions?: Record<string, string>; audit?: RowAudit }>; not_executed?: Array<NotExecuted & { ordinal: number; run: string; job: string; plan_run: string }>; rounds?: number; /** What its runs showed of the device (closing device_defect). */ defect?: DeviceDefect; /** The words of somebody who wrote that closing into the state of the compile himself. */ written?: string; /** Rounds of the case that ended without a run: an audit had sent its plans back, or no writer had left a new one. */ audit_rounds?: number; unwritten_rounds?: number; pending?: string[]; evidence_unverified?: true; unwritten?: true; /** Device runs under an earlier version of the pack, of a case that has not run since. */ ran_before?: number; /** How often the case ran in the whole compile, and in how many of these runs it did not pass. */ runs?: Runs; /** The texts of its note that the program wrote. The others are a model's. */ claims_by_program?: NoteText[]; basis?: CaseBasis; /** What ended the case is the cause its note gives, and not what an analysis found. */ ended?: Ended; /** The plan that it failed with last passed as it is in another run. */ passed_too?: PassedToo; closing?: Closing; missing?: MissingFact; conflict?: ClosedConflict; unsupported?: { statement: string }; ruling?: DefectRuling; /** What the device said in the last run of a case that has not run since the compile went on under a newer pack: a delivery does not hold that run. */ said_before?: string }
/** Whose word it is that ended a case: the program's, or that of the model that audited its plan or was to write it. `compile_fault`: a step of the compile itself was not done (COMPILE_FAULTS of stop-words.ts). */
export interface Ended { by: 'program' | 'model'; compile_fault?: true }
export interface MissingFact { kind: 'data_gap' | 'repair_exhausted'; request_kind?: string; plan_run: string; requirement: string; missing: string; attributions?: Attribution[]; gaps?: Array<{ reason?: string; missing: string; exit?: unknown }>; exit?: unknown }
export interface ClarificationQuestion { autoid: string; title: string; plan_run: string; requirement: string; missing: string; audience?: unknown; exit?: unknown }
export interface ClarificationBatch { schema: 'clarification-batch@1'; count: number; questions: ClarificationQuestion[] }
export interface CaseBasis {
  plan_run: string;
  attributions: Attribution[];
  gaps: Array<{ requirement: string; reason?: string; attribution?: Attribution; missing?: string; exit?: unknown }>;
}
export function caseBasisOf(exported: unknown, run: string, id: string): CaseBasis | null {
  if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || exported.run.run !== run || !isRecord(exported.result) || exported.result.run !== run || !isRecord(exported.result.partitions)) return null;
  const entries = Object.values(exported.result.partitions).flatMap(value => Array.isArray(value) ? value : []).filter(entry => isRecord(entry) && entry.item === id);
  if (entries.length !== 1 || !Array.isArray(entries[0].requirements)) return null;
  const gaps: CaseBasis['gaps'] = [];
  for (const requirement of entries[0].requirements) {
    if (!isRecord(requirement) || typeof requirement.requirement !== 'string' || !Array.isArray(requirement.layers)) continue;
    for (const layer of requirement.layers.filter(isRecord)) {
      for (const cause of [layer, ...(Array.isArray(layer.gaps) ? layer.gaps.filter(isRecord) : [])]) {
        if (cause.reason === undefined && cause.attribution === undefined && cause.missing === undefined && cause.exit === undefined) continue;
        gaps.push({ requirement: requirement.requirement, ...(typeof cause.reason === 'string' ? { reason: cause.reason } : {}), ...(isAttribution(cause.attribution) ? { attribution: cause.attribution } : {}), ...(typeof cause.missing === 'string' && cause.missing.trim() ? { missing: cause.missing } : {}), ...(cause.exit !== undefined ? { exit: structuredClone(cause.exit) } : {}) });
      }
    }
  }
  return { plan_run: run, attributions: [...new Set(gaps.flatMap(gap => gap.attribution ? [gap.attribution] : []))], gaps };
}

export interface Assembly {
  cases: CaseOutcome[];
  pass: Dispatch | null;
  passRuns?: Dispatch[];
  unsuccessful: { items: string[]; sources: Record<string, { plan_run: string; run: string | null }> } | null;
  totals: Record<Status, number> & { cases: number };
}

/** A workbook as it was executed, with those of its cases that did not pass there and have not failed again since. */
export interface ExecutedWorkbook { file: string; sha256: string; run: string; job: string; plan_run: string; items: string[] }
/**
 * For each of these cases the workbook of the last run in which it did not pass. A later one that it passed in holds another plan than the one that failed: of the files that a delivery of 2026-12-25 called those of the failed cases three held
 * such plans. So can one whose run came to no verdict: the job of one was lost, and its plan had passed seven times. A case that failed in no run has none. `dispatches` is in the order of time.
 */
export function lastExecuted(items: readonly string[], dispatches: readonly Dispatch[]): ExecutedWorkbook[] {
  const found = new Map<string, ExecutedWorkbook>();
  for (const autoid of items) {
    const ran = dispatches.findLast((d) => d.rows.some((row) => row.item === autoid && row.not_executed === undefined && (row.audit !== undefined || didNotPass(row)))), held = ran && found.get(ran.run);
    if (held) held.items.push(autoid);
    else if (ran) found.set(ran.run, { file: `unsuccessful-${found.size + 1}.xlsx`, sha256: ran.sha256, run: ran.run, job: ran.job, plan_run: ran.plan_run, items: [autoid] });
  }
  return [...found.values()];
}

/** `ended`: the cases that the compile ended otherwise than with a pass. No workbook that holds one of them is delivered, and one that passed in its last run has not passed for that. */
export function assemble(population: string[], dispatches: Dispatch[], options?: { combineDisjointPasses?: boolean; ended?: ReadonlySet<string> }): Assembly {
  if (!population.length || new Set(population).size !== population.length) failCall('invalid_parameters', '测试用例清单为空或用例 ID 重复', '请提供同一文档范围内、互不重复的测试执行记录');
  if (new Set(dispatches.map((d) => d.run)).size !== dispatches.length) failCall('invalid_parameters', '--runs 中重复选择了同一次测试执行', '请提供同一文档范围内、互不重复的测试执行记录');
  for (const d of dispatches) for (const item of d.items) if (!population.includes(item)) failCall('invalid_parameters', `测试执行包含不在这份测试用例清单里的测试用例 ${item}`, '请提供同一文档范围内、互不重复的测试执行记录');
  const passedWhole = (d: Dispatch) => d.items.length > 0 && !d.items.some((item) => options?.ended?.has(item)) && d.items.length === d.rows.length &&
    new Set(d.rows.map(row => row.item)).size === d.items.length &&
    d.rows.every(row => d.items.includes(row.item) && !row.not_executed && row.verdict === 'pass');
  const holds = (k: number) => dispatches.slice(k + 1).every((later) => later.rows.every((r) => r.not_executed !== undefined || !dispatches[k].items.includes(r.item) || r.verdict === 'pass'));
  const at = dispatches.findLastIndex((d, k) => passedWhole(d) && holds(k));
  let passRuns: Dispatch[] | undefined;
  let pass: Dispatch | null = at < 0 ? null : dispatches[at]!;
  let accepted = new Set(pass?.items ?? []);
  if (options?.combineDisjointPasses) {
    // The volumes of this compile ran apart (a batch each, or a case compiled again by itself): a case is delivered from the latest volume that ran it,
    // passed as a whole and still holds. A volume that did not pass as a whole delivers none of its cases, and takes nothing from the others.
    const sound = dispatches.map((d, k) => passedWhole(d) && holds(k));
    const from = new Map<string, number>();
    for (const autoid of population) {
      const k = dispatches.findLastIndex((d, n) => sound[n] && d.rows.some((r) => r.item === autoid && r.not_executed === undefined && r.verdict === 'pass'));
      if (k >= 0) from.set(autoid, k);
    }
    // An older volume superseded for just one item cannot be trimmed without changing the verified bytes.
    const used = dispatches.filter((d,k) => sound[k] && d.items.every(id => from.get(id) === k));
    passRuns = used.length > 1 ? used : undefined;
    pass = used.at(-1) ?? null;
    accepted = new Set(used.flatMap(d => d.items));
  }
  const cases: CaseOutcome[] = population.map((autoid) => {
    const skipped: NonNullable<CaseOutcome['not_executed']> = [];
    const history = dispatches.flatMap((d, k) => d.rows.filter((r) => r.item === autoid).flatMap((r) => {
      if (r.not_executed) { skipped.push({ ordinal: k + 1, run: d.run, job: d.job, plan_run: d.plan_run, ...structuredClone(r.not_executed) }); return []; }
      return [{ ordinal: k + 1, run: d.run, job: d.job, verdict: r.verdict, ...(r.execution_contexts ? {execution_contexts:r.execution_contexts} : {}), ...(r.report_check ? { report_check: structuredClone(r.report_check) } : {}), ...(r.reported_verdict !== undefined ? { reported_verdict: r.reported_verdict } : {}), ...(r.qualifier ? { qualifier: r.qualifier } : {}), ...(r.accepted_as_fact === undefined ? {} : { accepted_as_fact: r.accepted_as_fact }), ...(r.missing_facts ? { missing_facts: r.missing_facts } : {}), ...(r.missing_fact ? { missing_fact: r.missing_fact } : {}), ...(r.next_action ? { next_action: r.next_action } : {}), ...(r.evidence?.log ? { log: r.evidence.log } : {}), ...(r.evidence?.sessions ? { sessions: r.evidence.sessions } : {}), ...(r.audit ? { audit: r.audit } : {}) }];
    }));
    const unexecuted = skipped.length ? { not_executed: skipped } : {};
    if (accepted.has(autoid)) return { autoid, status: 'accepted' as const, history, ...unexecuted };
    const latest = history.at(-1);
    if (!latest) return { autoid, status: 'unrun' as const, history, ...unexecuted };
    if (options?.ended?.has(autoid)) return { autoid, status: 'failed' as const, history, ...unexecuted };
    return { autoid, status: latest.verdict === 'fail' ? 'failed' as const : 'unsettled' as const, history, ...unexecuted, ...(latest.verdict === 'pass' ? { pending: ['最近一次执行通过了，但所在的 Excel 不能整份交付'] } : notProven(latest) ? { pending: ['没能证实这次测试执行的结果'] } : latest.missing_facts?.length ? { pending: ['设备输出是否完整还没有核实'] } : latest.missing_fact ? { pending: [latest.missing_fact] } : {}) };
  });
  const unpassed = cases.filter((c) => c.status === 'failed' || c.status === 'unsettled').map((c) => c.autoid);
  let unsuccessful: Assembly['unsuccessful'] = null;
  if (unpassed.length) {
    const sources: Record<string, { plan_run: string; run: string | null }> = {};
    for (const item of unpassed) sources[item] = dispatches.find((d) => d.run === cases.find((c) => c.autoid === item)!.history.at(-1)!.run)!;
    unsuccessful = { items: unpassed, sources };
  }
  return { cases, pass, ...(passRuns ? { passRuns } : {}), unsuccessful, totals: totalsOf(cases) };
}

/** Counts are by original id. A plan with no dispatch, a runner pass and a confirmed observation are separate facts. */
export function deliveryEvidence(assembly: Assembly, compiled: Iterable<string>, workbooks: readonly Dispatch[]) {
  const originals = new Set(assembly.cases.map(c => c.autoid));
  const generated = new Set([...compiled].filter(id => originals.has(id)));
  const matching = new Map<string, Dispatch>();
  for (const book of workbooks) for (const item of book.items) {
    if (!originals.has(item) || matching.has(item)) failCall('invalid_parameters', '交付工作簿的原始编号重复或超出范围', '逐份检查测试执行的工作簿');
    matching.set(item, book);
  }
  let executed = 0, runnerPassed = 0, confirmed = 0, delivered = 0;
  for (const c of assembly.cases) {
    const last = c.history.at(-1);
    if (c.history.some(row => row.execution_contexts?.progress !== undefined
        ? row.execution_contexts.progress.some(step => step.sent_sha256)
        : row.log || Object.keys(row.sessions ?? {}).length)) executed++;
    if ((last?.reported_verdict ?? last?.verdict) === 'pass') runnerPassed++;
    if (last?.verdict === 'pass' && last.accepted_as_fact === true && last.qualifier?.epistemic === 'verified' &&
        (last.log || Object.keys(last.sessions ?? {}).length)) confirmed++;
    if (c.status === 'accepted' && matching.has(c.autoid)) delivered++;
  }
  return { original: originals.size, compiled: generated.size, executed, runner_passed: runnerPassed, confirmed, delivered };
}

export function auditPasses(dispatches: readonly Dispatch[], hits: ReadonlyMap<string, RowAudit>): Dispatch[] {
  return dispatches.map((d) => ({ ...d, rows: d.rows.map((r) => { const hit = r.verdict === 'pass' ? hits.get(auditKey(d.run, r.item)) : undefined; return hit ? { ...r, reported_verdict: r.verdict, verdict: 'inconc', audit: hit } : r; }) }));
}
export const auditKey = (run: string, item: string): string => `${run}\u0000${item}`;

export interface ReachRow { item: string; reached: boolean; log?: string | null }
export const NOT_EXECUTED_NEXT = '修正前一条后重新测试执行；本次不算本条的一次测试执行';
export function notExecutedReason(by: NotExecuted['by'], title: string | undefined): string {
  return `同一份自动化用例 Excel 中排在前面的测试用例 ${by.item} ${title || '标题未知'} ${by.step === null ? '' : `在第 ${by.step} 步`}出现异常，执行器中止了整本，本条没有在设备上执行`;
}
/** The same for a model, which gets no sentence that is written for people. */
export const notExecutedForModel = (by: NotExecuted['by']): { reason: string; next_action: string } => ({
  reason: `the executor ended the workbook at test case ${by.item}${by.step === null ? '' : `, step ${by.step}`}, which stands before this one`,
  next_action: 'execute this test case again when that one is corrected',
});
export function trailingUnreached(items: readonly string[], rows: readonly ReachRow[]): { last: string; later: string[] } | null {
  const ordered = items.flatMap((item) => rows.filter((row) => row.item === item));
  const last = ordered.findLastIndex((row) => row.reached);
  return last < 0 || last === ordered.length - 1 ? null : { last: ordered[last].item, later: ordered.slice(last + 1).map((row) => row.item) };
}
export function unexecutedAfter(tail: { last: string; later: readonly string[] }, log: string | null, titleOf: (item: string) => string | undefined = () => undefined): Map<string, NotExecuted> {
  const found = new Map<string, NotExecuted>();
  const abort = log === null ? null : runnerAbort(log);
  if (!abort) return found;
  const by = { item: tail.last, step: abort.step }, reason = notExecutedReason(by, titleOf(tail.last));
  for (const item of tail.later) found.set(item, { by: { ...by }, reason, next_action: NOT_EXECUTED_NEXT });
  return found;
}
export function unexecutedRows(items: readonly string[], rows: readonly ReachRow[], titleOf?: (item: string) => string | undefined): Map<string, NotExecuted> {
  const tail = trailingUnreached(items, rows);
  return tail === null ? new Map() : unexecutedAfter(tail, rows.find((row) => row.item === tail.last)?.log ?? null, titleOf);
}
export interface WorkbookAbort { by: NotExecuted['by']; reason: string; next_action: string }
export function workbookAbort(stopped: ReadonlyMap<string, NotExecuted>, titleOf?: (item: string) => string | undefined): WorkbookAbort | null {
  const [first] = stopped.values();
  if (!first) return null;
  const { by } = first;
  return {
    by: { ...by },
    reason: `同一份自动化用例 Excel 中的测试用例 ${by.item} ${titleOf?.(by.item) || '标题未知'} ${by.step === null ? '' : `在第 ${by.step} 步`}出现异常，执行器中止了整本：其后 ${stopped.size} 条没有在设备上执行，整份报告因此不完整`,
    next_action: `修正测试用例 ${by.item} 后重新测试执行，异常报告在它的设备输出里；等待和 job resume 都补不出缺的报告，也不重新提交这次测试执行`,
  };
}

/**
 * How many delivery volumes (one verified workbook of the cases that passed) the pipeline opens before it stops verifying on a device.
 * The record is the rerun of an 18-case compile on 2026-12-19 (acceptance evidence, outside Git): its first volume passed five cases and its
 * second, the same five verified together again, failed two of them. A cap of two ends the device runs there with no verified workbook although
 * the other three passed twice; a third volume without the two verifies those three. A 75-case compile on 2026-12-23 lost 3 of 29 cases in its
 * first volume and one more in its second, each with a plan that had passed before: of 153 such plans of that compile 6 did not pass when they ran
 * again. So a volume runs only the workbooks that have not passed as a whole yet, and a case leaves its workbook at the second volume it does not pass.
 * A workbook of 24 passes as a whole in 4 of 10 volumes at that rate, and one that has not when the volumes are used up is lost with all its cases. By a
 * simulation of that compile (batches of 24, 24, 24 and 3, 14 cases written anew) eight volumes lose a workbook in 6 to 10 compiles of 100. With the two
 * limits below and fourteen volumes it is 1 of 1,000, 69.5 cases are delivered on average instead of 68, and the time on the devices stays the same.
 */
export const MAX_VOLUMES = 14;
/** Up to this volume a case that fails for the second time is written again while it has a round left. Its workbook cannot pass before the new plan is there. */
export const VOLUMES_WRITTEN_AGAIN = 4;
/** From this volume on a case leaves at its first failure, so that the others of its workbook pass as a whole before the volumes are used up. */
export const VOLUMES_CLOSING = 7;
/** Why a case ended, in the words of the owner's flow (2026-09-09, and 2026-12-25). Nobody is asked to decide on any of them. */
export const CLOSING = { authoring_failure: '模型未找到解决方案', device_defect: '设备缺陷', missing_fact: '缺少 Hub 点名的事实（待补齐）', author_conflict: '用例和手册或规格书不一致，放弃', unsupported: '设备不支持，手册或规格书也这样写明', ruled_defect: STOPS.defect_ruled } as const;
export type Closing = keyof typeof CLOSING;
/** The closing of a conflict as earlier versions wrote it into the state of a compile: 3.40 and those before it, when only the manual could be quoted, 3.41.0 to 3.42.0, and those up to 3.44.1. */
export const CONFLICT_CLOSINGS_BEFORE: readonly string[] = ['测试步骤与手册冲突（待作者或用户裁定）', '测试用例与手册或规格书冲突（待作者或用户裁定）', '测试用例与手册或规格书不一致（等作者或用户决定）'];
/** Whether a case is left out as a defect of the device that its runs showed (functions/device-defect.ts). One that somebody wrote into the state himself, with his own words behind these, is one as well. */
export const leftAsDefect = (excluded: string | undefined): boolean => excluded === CLOSING.device_defect || excluded?.startsWith(`${CLOSING.device_defect}：`) === true;
/** What somebody wrote behind it. */
export const defectWritten = (excluded: string | undefined): string | undefined => (excluded !== CLOSING.device_defect && leftAsDefect(excluded) ? excluded!.slice(CLOSING.device_defect.length + 1).trim() || undefined : undefined);
/** Whether a case is left out because its rounds are used up and none of its plans passed. The versions up to 3.44.1 wrote the rounds alone. */
export const leftUnsolved = (excluded: string | undefined): boolean => excluded?.startsWith(CLOSING.authoring_failure) === true || /^(?:测试执行|上机) \d+ 轮仍未通过/.test(excluded ?? '');
/** The closing of an unsupported case as the versions before 3.42.1 wrote it, when only the recomposition could mark one. */
export const UNSUPPORTED_CLOSING_BEFORE = '规格书写明不支持，设备输出与此一致（待用户裁定）';
/** Whether a case is left out because it is not supported, by the words of its state. */
export const leftAsUnsupported = (excluded: string | undefined): boolean => excluded === CLOSING.unsupported || excluded === UNSUPPORTED_CLOSING_BEFORE;
/** Whether a case is left out for a conflict, by the words of its state. */
export const leftForConflict = (excluded: string | undefined): boolean => excluded === CLOSING.author_conflict || (excluded !== undefined && CONFLICT_CLOSINGS_BEFORE.includes(excluded));
/** The closings of a case that its runs settled. A case with one did not pass, also where it has not run since the compile went on under a newer pack. */
const BY_ITS_RUNS: ReadonlySet<Closing | undefined> = new Set<Closing>(['device_defect', 'ruled_defect', 'author_conflict', 'unsupported', 'authoring_failure']);
/** The cases as they are counted: one that ran before a renewal and that its runs settled there has failed. */
export const asCounted = (cases: readonly CaseOutcome[]): CaseOutcome[] => cases.map((outcome) => (outcome.status === 'unrun' && outcome.ran_before && BY_ITS_RUNS.has(outcome.closing) ? { ...outcome, status: 'failed' } : outcome));
export const totalsOf = (cases: readonly CaseOutcome[]): Assembly['totals'] => { const totals = { cases: cases.length, accepted: 0, failed: 0, unsettled: 0, unrun: 0 }; for (const c of cases) totals[c.status]++; return totals; };
/** Whether a case is counted as a defect of the device: its runs showed it (functions/device-defect.ts), or the user has ruled so. */
export const isDefect = (outcome: Pick<CaseOutcome, 'closing'>): boolean => outcome.closing === 'device_defect' || outcome.closing === 'ruled_defect';

export const droppedPass = (outcome: CaseOutcome): RowAudit | undefined => (outcome.status === 'unsettled' ? outcome.history.at(-1)?.audit : undefined);
export const reworked = (outcome: CaseOutcome): boolean => outcome.status === 'failed' || droppedPass(outcome) !== undefined;

/** What the user has ruled of the failure of a case: it is a defect of the device (CLOSING.ruled_defect). `words` are the user's own, as scope.md had them when the case was left out. */
export interface DefectRuling { words: string[] }
/**
 * How the state of the compile says that a case ended: for a conflict, as not supported, or without a solution. That decides, also where a quote cannot be read any more or the rounds were counted anew since. On 2026-12-25 a delivery had 20 cases
 * without a closing that had run before the compile went on under a newer pack, and one that had run once more under it stood there as one that had not ended.
 */
export type RecordedEnds = Readonly<Record<string, Closing>>;
/**
 * `records` holds, by case, the recomposition record of the plan run that wrote the case last: the registered mark of a case the specification says
 * is unsupported is read from it (unsupported.ts), and the device confirms it only through the registered data named there.
 * `defects` holds the cases that the compile ended as a defect of the device, each with what its runs showed; null where the state has the closing alone. A finding of an analysis that ended no case closes none here either.
 * `left` holds the cases the compile has left out, each with its rounds that ended without a run: they use up its rounds as the versions that ran do, and nobody goes on
 * writing it. So does a round in which a plan ran once more as it was, which is no further version: `device_rounds` counts them all.
 * `silent` holds the cases that three runs ended of which none says anything of them: such a case has no closing, and is none that a model found no solution for.
 */
export function closeFailed(cases: CaseOutcome[], notes: Notes, rounds: Record<string, number>, deviceTexts: Record<string, string[]>, ground?: DeliveryGround, records?: ReadonlyMap<string, unknown>, syntaxRejected?: ReadonlyMap<string, boolean>, left: ReadonlyMap<string, Pick<CaseOutcome, 'audit_rounds' | 'unwritten_rounds'> & { device_rounds?: number }> = new Map(), rulings: Readonly<Record<string, DefectRuling>> = {}, defects: Readonly<Record<string, DeviceDefect | null>> = {}, ends: RecordedEnds = {}, silent: ReadonlySet<string> = new Set()): { cases: CaseOutcome[]; problems: string[] } {
  const closed = cases.map((outcome): CaseOutcome => {
    if (silent.has(outcome.autoid)) return outcome;
    const problems: string[] = [];
    const evaluate = (): CaseOutcome => {
      const ruling = outcome.status === 'failed' || outcome.status === 'unsettled' ? rulings[outcome.autoid] : undefined;
      if (ruling) { const { pending: _pending, ...known } = outcome; return { ...known, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'ruled_defect' as const, ruling }; }
      const defect = outcome.status === 'accepted' ? undefined : defects[outcome.autoid];
      if (defect !== undefined && outcome.status !== 'unrun') { const { pending: _pending, ...known } = outcome; return { ...known, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'device_defect' as const, ...(defect === null ? {} : { defect }) }; }
      const note = notes.cases[outcome.autoid], end = outcome.status === 'failed' || outcome.status === 'unsettled' ? ends[outcome.autoid] : undefined, times = rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] };
      if (end === 'authoring_failure') { const { device_rounds: _ran, ...without } = left.get(outcome.autoid) ?? {}; return { ...outcome, ...times, ...without, closing: end }; }
      // The manual or a specification and the device say so, each in its own words.
      if (outcome.status === 'failed' && shownUnsupported(note) && !authorConflictProblems(outcome.autoid, note.author_conflict, ground).length && (deviceTexts[outcome.autoid] ?? []).some((text) => deviceQuoteMatches(text, note.evidence))) {
        return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'unsupported' as const, unsupported: { statement: note.author_conflict.manual }, conflict: closedConflict(note.author_conflict, ground!) };
      }
      const cause = notes.cases[outcome.autoid]?.attribution, conflict = cause === undefined || cause === 'author_input' ? notes.cases[outcome.autoid]?.author_conflict : undefined; // beside another cause, or one that is not settled, it is not why the case failed
      if (conflict && (outcome.status === 'failed' || outcome.status === 'unsettled')) {
        const wrong = authorConflictProblems(outcome.autoid, conflict, ground);
        // The quotes held when the state closed the case.
        if (wrong.length && end === 'author_conflict') return { ...outcome, ...times, closing: end, conflict };
        if (wrong.length) { problems.push(...wrong); return outcome; }
        return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'author_conflict' as const, conflict: closedConflict(conflict, ground!) };
      }
      const record = records?.get(outcome.autoid), last = outcome.history.at(-1);
      if (record !== undefined && outcome.status === 'failed' && last && confirmedUnsupported({ record, verdict: last.verdict, ran: true, note: notes.cases[outcome.autoid], deviceTexts: deviceTexts[outcome.autoid] ?? [], syntaxRejected: syntaxRejected?.get(outcome.autoid) })) {
        return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'unsupported' as const, unsupported: { statement: statedUnsupported(record) } };
      }
      if (end !== undefined) return { ...outcome, ...times, closing: end };
      if (!reworked(outcome)) return outcome;
      const used = rounds[outcome.autoid] ?? 0, isOut = left.has(outcome.autoid), { device_rounds: ran = 0, ...without } = left.get(outcome.autoid) ?? {};
      if (Math.max(used, ran) + (without.audit_rounds ?? 0) + (without.unwritten_rounds ?? 0) >= MAX_ROUNDS) return { ...outcome, rounds: used, ...without, closing: 'authoring_failure' as const };
      const dropped = droppedPass(outcome);
      if (dropped) {
        problems.push(`用例 ${outcome.autoid} 最近一次执行没有得出结论：设备输出里有执行失败的提示“${dropped.line.length > 160 ? `${dropped.line.slice(0, 160)}…` : dropped.line}”，自动化用例没有检查到`);
        return outcome;
      }
      problems.push(`执行过 ${used} 版自动化用例，都没有通过，原因还没有查明${isOut ? '' : `；一条用例最多写 ${MAX_ROUNDS} 版，还可以再写`}`);
      return outcome;
    };
    const evaluated = evaluate();
    return problems.length ? { ...evaluated, closing: undefined, pending: [...(evaluated.pending ?? []), ...problems] } : evaluated;
  });
  return { cases: closed, problems: [] };
}

export function closeUnrun(cases: CaseOutcome[], facts: Record<string, MissingFact>, notes?: Notes, ground?: DeliveryGround, unwritten?: ReadonlySet<string>, rulings: Readonly<Record<string, DefectRuling>> = {}, unsupported: ReadonlySet<string> = new Set(), defects: Readonly<Record<string, DeviceDefect | null>> = {}, ends: RecordedEnds = {}): { cases: CaseOutcome[]; problems: string[] } {
  const closed = cases.map((outcome): CaseOutcome => {
    if (outcome.status !== 'unrun') return outcome;
    const ruling = rulings[outcome.autoid];
    if (ruling) return { ...outcome, closing: 'ruled_defect', ruling };
    const defect = defects[outcome.autoid];
    if (defect !== undefined) return { ...outcome, closing: 'device_defect', ...(defect === null ? {} : { defect }) };
    const fact = facts[outcome.autoid];
    if (fact) return { ...outcome, closing: fact.kind === 'data_gap' ? 'missing_fact' : 'authoring_failure', missing: fact };
    const conflict = notes?.cases[outcome.autoid]?.author_conflict, end = ends[outcome.autoid];
    if (conflict && end !== 'authoring_failure') {
      const wrong = authorConflictProblems(outcome.autoid, conflict, ground);
      if (!wrong.length) return { ...outcome, ...(unsupported.has(outcome.autoid) ? { closing: 'unsupported' as const, unsupported: { statement: conflict.manual } } : { closing: 'author_conflict' as const }), conflict: closedConflict(conflict, ground!) };
      // A case the pipeline left out has nothing more to hand in: a claim that no longer holds takes the closing from it and does not hold the delivery back.
      if (end === undefined && !unwritten?.has(outcome.autoid)) return { ...outcome, pending: wrong };
    }
    if (end !== undefined) return { ...outcome, closing: end, ...(end === 'author_conflict' && conflict ? { conflict } : {}), ...(unwritten?.has(outcome.autoid) ? { unwritten: true as const } : {}) };
    const unexecuted = outcome.not_executed?.at(-1);
    if (unexecuted) return { ...outcome, pending: [`${unexecuted.reason}；${unexecuted.next_action}`] };
    // A case the pipeline stopped and left out before a plan of it was accepted has nothing at the Hub to close it with. It is delivered as
    // not written, with the pipeline's own record of the reason, and does not hold the delivery back (decision 237: the first real compile
    // that ended with such a case, 2026-12-11, wrote its two verified cases and then stopped as incomplete, its booking kept).
    if (unwritten?.has(outcome.autoid)) return { ...outcome, unwritten: true };
    return { ...outcome, pending: ['没有这条用例的编写结果，也没有记下原因'] };
  });
  return { cases: closed, problems: [] };
}

export const terminalLabel = (verdict: string): string => labelOf('verdict', isVerdict(verdict) ? verdict : 'inconc');
export interface OutOfScopeCase { autoid: string; title: string }
export interface ScopeSummary { words: string; cases: string[]; outOfScope: OutOfScopeCase[]; totalCases: number }

export interface ModelCheckpoint { expectation: string; literal?: string; count?: number; number?: NumberCheck; rationale: string }
/** What the checks that passed recorded of one plan, with the requirement each of them is for. */
function passedDataOf(result: unknown, id: string): Array<{ requirement: unknown; data: Record<string, unknown> }> {
  if (!isRecord(result) || !isRecord(result.partitions)) return [];
  return Object.values(result.partitions).flatMap((entries) => (Array.isArray(entries) ? entries : []))
    .flatMap((entry) => (isRecord(entry) && entry.item === id && Array.isArray(entry.requirements) ? entry.requirements : []))
    .flatMap((one) => (isRecord(one) && Array.isArray(one.claims) ? one.claims.flatMap((claim: unknown) =>
      (isRecord(claim) && isRecord(claim.statement) && claim.statement.verdict === 'pass' && isRecord(claim.statement.data) ? [{ requirement: one.requirement, data: claim.statement.data }] : [])) : []));
}
export function modelCheckpointsOf(result: unknown, id: string): ModelCheckpoint[] {
  const found = new Map<string, ModelCheckpoint>();
  for (const { requirement, data } of passedDataOf(result, id)) {
    if (requirement !== 'expected_grounded') continue;
    for (const row of [...(Array.isArray(data.model_criteria) ? data.model_criteria : []), ...(Array.isArray(data.model_expectations) ? data.model_expectations : [])]) {
      if (!isRecord(row) || row.op === 'not_found' || !isRecord(row.quote) || typeof row.quote.text !== 'string' || typeof row.rationale !== 'string') continue;
      const literal = typeof row.literal === 'string' ? row.literal : typeof row.text === 'string' ? row.text : undefined;
      const number = numberCheck({ op: String(row.operator ?? row.op), min: Number(row.min), max: Number(row.max) });
      const checkpoint: ModelCheckpoint = { expectation: row.quote.text, ...(literal !== undefined ? { literal } : {}), ...(typeof row.count === 'number' && Number.isSafeInteger(row.count) ? { count: row.count } : {}), ...(number ? { number } : {}), rationale: row.rationale };
      found.set(JSON.stringify(checkpoint), checkpoint);
    }
  }
  return [...found.values()];
}
export function priorRemovalsOf(result: unknown, id: string): string[] {
  return [...new Set(passedDataOf(result, id).flatMap(({ data }) =>
    Array.isArray(data.prior_removals) ? data.prior_removals.filter((p): p is string => typeof p === 'string') : []))];
}
/** A command that the product gives no undo for, and the one that the plan gives itself. */
export interface UndoUnchecked { pointer: string; object: string; line: string; undo: string }
/** The commands of a plan whose undo the plan gives itself (`undos_of_plan` of the check): nobody has checked that it undoes the command. */
export function undosOf(result: unknown, id: string): UndoUnchecked[] {
  const found = new Map<string, UndoUnchecked>();
  for (const { data } of passedDataOf(result, id)) for (const row of Array.isArray(data.undos_of_plan) ? data.undos_of_plan : []) {
    if (!isRecord(row) || typeof row.line !== 'string' || typeof row.undo !== 'string') continue;
    const one = { pointer: String(row.pointer ?? ''), object: String(row.object ?? ''), line: row.line, undo: row.undo };
    found.set(JSON.stringify(one), one);
  }
  return [...found.values()];
}
/**
 * The steps of an original case that its recomposition record registers as changed in a value or in the way they are written (an action
 * whose adaptation is "parameter_change"): the author's sentence word for word, the step as the model rewrote it, and the model's reason.
 * The automation case implements the rewritten step, so a verification on the devices says nothing about the sentence as the author wrote it.
 */
export interface AuthorRewrite { original: string; rewritten: string; reason: string }
export function authorRewritesOf(record: unknown): AuthorRewrite[] {
  const actions = isRecord(record) && isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions : [];
  return actions.flatMap((action): AuthorRewrite[] => {
    const adaptation = isRecord(action) && isRecord(action.adaptation) ? action.adaptation : null;
    if (!isRecord(action) || !adaptation || adaptation.action !== 'parameter_change' || typeof action.text !== 'string') return [];
    return [{ original: action.text, rewritten: typeof adaptation.adapted_text === 'string' ? adaptation.adapted_text : '', reason: typeof adaptation.equivalence_reason === 'string' ? adaptation.equivalence_reason : '' }];
  });
}
/**
 * What the plan of a case discloses beside its result (decision 228): the preconditions it declared unmet, which the environment gave nothing
 * to prove and which therefore did not hold the case back, the author's addresses a confirmed position actually replaced, and replacement rows the commands do not show.
 */
/** `absent`: the checks that a text is absent, where nothing in the plan shows that the output could have had it (absent-only.ts). */
export interface PlanDisclosures { absent: AbsentOnly[]; unmet: string[]; replacements: Array<{ case: string; bed: string }>; claims: Array<{ case: string; bed: string }> }
export function planDisclosuresOf(submission: unknown, id: string): PlanDisclosures {
  const entry = isRecord(submission) && Array.isArray(submission.items) ? submission.items.find((row) => isRecord(row) && row.item === id) : undefined;
  const plans = isRecord(entry) && isRecord(entry.slots) && Array.isArray(entry.slots.plan) ? entry.slots.plan : [];
  const data = isRecord(plans[0]) && isRecord(plans[0].data) ? plans[0].data : null;
  const preconditions = data && isRecord(data.block_context) && Array.isArray(data.block_context.preconditions) ? data.block_context.preconditions : [];
  const named = (row: Record<string, unknown>): string => [row.missing, isRecord(row.quote) ? row.quote.text : undefined, row.id].find((value): value is string => typeof value === 'string' && value.trim() !== '')?.trim() ?? '';
  const unmet = [...new Set(preconditions.flatMap((row): string[] => (isRecord(row) && row.state === 'unmet' ? [named(row)].filter(Boolean) : [])))];
  const declared = (data && Array.isArray(data.replacements) ? data.replacements : []).flatMap((row): Array<{ case: string; bed: string }> => (isRecord(row) && typeof row.case === 'string' && typeof row.bed === 'string' && row.case !== row.bed ? [{ case: row.case, bed: row.bed }] : []));
  const texts = data ? executableParameterTexts(data) : [];
  const replacements: Array<{ case: string; bed: string }> = [], claims: Array<{ case: string; bed: string }> = [];
  const rebindings = data && isRecord(data.recomposition) && Array.isArray(data.recomposition.rebindings) ? data.recomposition.rebindings : [];
  const pointed = (from: string, to: string): Array<Record<string, unknown>> => rebindings.filter((row): row is Record<string, unknown> => isRecord(row) && typeof row.slot === 'string' && positionalSlot(row.slot) && typeof row.from === 'string' && typeof row.to === 'string' && sameAddress(row.from, from) && sameAddress(row.to, to));
  for (const row of declared) {
    const rows = data ? pointed(row.case, row.bed) : [];
    // A recorded parameter that does not hold this address is not applied, even when the address occurs somewhere else.
    if (rows.length > 0 && !rows.every((rebinding) => parameterConfirms(data!, String(rebinding.slot), row.bed))) { claims.push(row); continue; }
    (texts.length > 0 && replacementApplied(texts, row.case, row.bed) ? replacements : claims).push(row);
  }
  const positions = texts.flatMap(confirmedAddresses);
  const listed = (from: string, to: string) => replacements.some((row) => sameAddress(row.case, from) && sameAddress(row.bed, to));
  for (const row of rebindings) {
    if (!data || !isRecord(row)) continue;
    const slot = row.slot, from = row.from, to = row.to;
    if (typeof slot !== 'string' || typeof from !== 'string' || typeof to !== 'string' || sameAddress(from, to)) continue;
    if (positions.some((value) => sameAddress(value, from))) continue;
    if (!parameterConfirms(data, slot, to)) continue;
    if (listed(from, to)) continue;
    replacements.push({ case: from, bed: to });
  }
  const read = data === null ? null : readSlots(data);
  return { absent: read?.ok ? absentOnly(read.slots) : [], unmet, replacements, claims };
}
/**
 * The accounts of the author that the plan logs in with, and whose password it leaves to the executor: the author wrote `scheme://account:password@`, and no command of the plan has a password for that account
 * any more. The executor puts in what the test environment has registered.
 */
export function loginsOfEnvironment(record: unknown, submission: unknown, id: string): string[] {
  const actions = isRecord(record) && isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions.filter(isRecord) : [];
  const entry = isRecord(submission) && Array.isArray(submission.items) ? submission.items.find((row) => isRecord(row) && row.item === id) : undefined, plans = isRecord(entry) && isRecord(entry.slots) && Array.isArray(entry.slots.plan) ? entry.slots.plan : [];
  const data = isRecord(plans[0]) && isRecord(plans[0].data) ? plans[0].data : null, planned = data ? executableParameterTexts(data) : [];
  const logins = (texts: readonly string[]): Array<{ scheme: string; account: string }> => texts.flatMap((text) => [...text.matchAll(/([a-z][a-z0-9+.-]*):\/\/([^\s:@/"']+):[^\s@/"']+@/gi)].map((found) => ({ scheme: found[1]!.toLowerCase(), account: found[2]! })));
  const kept = logins(planned), goes = (scheme: string): boolean => planned.some((text) => text.toLowerCase().includes(`${scheme}://`));
  return [...new Set(logins(actions.flatMap((action) => (typeof action.text === 'string' ? [action.text] : []))).filter(({ scheme, account }) => goes(scheme) && !kept.some((one) => one.scheme === scheme && one.account === account)).map(({ account }) => account))];
}
/** Who judged the command checks and the scenario audits of the compile: since 3.46.0 the model alone. */
export type JudgeMode = 'model';
/** The line of a report that says who judged. */
export const JUDGE_LINE = '判断方式：通用大模型（命令验证只做命令树的程序检查，场景保真由独立审核判断）';
function fidelityOf(submission: unknown, id: string): Record<string, unknown> | undefined {
  const entry = isRecord(submission) && Array.isArray(submission.items) ? submission.items.find((row) => isRecord(row) && row.item === id) : undefined;
  const plan = isRecord(entry) && isRecord(entry.slots) && Array.isArray(entry.slots.plan) ? entry.slots.plan[0] : undefined;
  return isRecord(plan) && isRecord(plan.data) && isRecord(plan.data.fidelity) ? plan.data.fidelity : undefined;
}
/**
 * What the auditor of the plan of a case wrote for people: what came of the audit, and what nothing in the plan checks. Every audit has it, and no field of it says whether something is left unchecked, so it is given whole. None where a judge of
 * an earlier version had the audit, which left its record in every step: then the program made it from the answers.
 */
export function auditSaidOf(submission: unknown, id: string): string | undefined {
  const fidelity = fidelityOf(submission, id), steps = Array.isArray(fidelity?.steps) ? fidelity.steps.filter(isRecord) : [], said = steps.some((step) => !isRecord(step.model_judgment)) ? fidelity!.disclosure : undefined;
  return typeof said === 'string' && said.trim() ? said.trim() : undefined;
}
export function openedJudge(record: unknown): JudgeMode {
  if (!isRecord(record) || record.schema !== 'open-compile@1') failCall('invalid_parameters', '--open 不是 open-compile.ts 写的创建运行记录（没有 schema open-compile@1）', '--open 写这一轮用的 open-compile.json（pipeline.json 的 open），不手改');
  // An earlier version opened the compile for Plumb (no field) or Jev. The model has audited its plans since.
  if (record.judge === undefined || record.judge === 'plumb' || record.judge === 'jev' || record.judge === 'model') return 'model';
  return failCall('invalid_parameters', `--open 里的判断方式 ${JSON.stringify(record.judge).slice(0, 40)} 不认识`, '--open 写 open-compile.ts 写的文件，不手改');
}
/**
 * Whether an open record is the one of the compile that is being delivered: its script-writing run is one of the compile's plan runs, or its
 * recomposition run is the one given. A record of another compile would put another compile's judge into this one's report.
 */
export function openRecordBelongs(record: unknown, planRuns: Iterable<string>, recompose: string | undefined): boolean {
  if (!isRecord(record)) return false;
  const own = new Set(planRuns);
  return (typeof record.plan_run === 'string' && own.has(record.plan_run)) || (recompose !== undefined && record.recompose_run === recompose);
}
/** A delivery that did not run on the devices again: the earlier delivery whose device result it repeats, and when the last of those device runs began (null when the Hub did not say). */
export interface Repeats { delivery: string; startedAt: string | null }
/** The one sentence that says so, in the reply and at the head of the report: nobody should read the later delivery as a second verification. */
export function repeatsLine(name: string, repeats: Repeats): string {
  const when = repeats.startedAt === null ? 'Hub 没有记下那次测试执行的开始时间' : `最近一次测试执行开始于 ${localMinute(new Date(repeats.startedAt))}`;
  return `这次没有再测试执行：${name} 沿用 ${repeats.delivery} 的测试执行结果，${when}。`;
}
export interface ReportInput {
  name: string; generatedAt: string; build: string | null;
  judge?: JudgeMode;
  /** By case, who judged the scenario fidelity of the plan that was used last. */
  assembly: Assembly; notes: Notes; originals: Record<string, Original>; /** Those that the user left out. */ excluded: string[];
  artifacts?: string[];
  /** executed: workbooks in which cases that did not pass were executed last: those of managed cases, for a managed workbook is never put together from parts, and those of cases that have not run since the pack changed. */
  files: { pass: { sha256: string } | null; unsuccessful: { sha256: string } | null; executed?: ExecutedWorkbook[] };
  logs: Record<string, { reference: string; job: string; text: string | null; withheld?: string }>;
  passAudit?: { markers: number | null; read: number; downgraded: number; wordless: number };
  placedLast?: { pass: MovedCase[]; unsuccessful: MovedCase[] };
  scope?: ScopeSummary;
  /** What the plan run says of the whole mind map (ofMap of round-position.ts). */
  of_map?: { cases?: number; unnumbered?: number; not_automated?: number; repeated?: { cases: number; autoids: string[] } };
  userRulings?:Record<string,Array<{source:string;target:string;ruling:string}>>;
  unsent?: Unsent[];
  checkpoints?: Record<string, ModelCheckpoint[]>;
  /** By case, the steps whose texts a later read showed in the run that passed (repeat-log.ts). */
  later_reads?: Record<string, LaterRead[]>;
  rewrites?: Record<string, AuthorRewrite[]>;
  /** By case, also one that passed: the sentences of its author that do not agree with each other or with a specification (open-issues.ts). */
  disagreements?: Record<string, Disagreement[]>;
  replacements?: Record<string, Array<{ case: string; bed: string }>>;
  claims?: Record<string, Array<{ case: string; bed: string }>>;
  /** The accounts of the author whose password the executor put in (loginsOfEnvironment). */
  logins?: Record<string, string[]>;
  /** For a delivered case: the analyses of earlier rounds that laid a failure on the device. */
  suspected?: Record<string, Array<{ round?: number; judged: string }>>;
  unmet?: Record<string, string[]>;
  clarificationBatch?: ClarificationBatch;
  repeats?: Repeats;
  /** What there is to say of a delivery of several workbooks: why their cases did not run in one (whyDelivered of whole-run.ts). */
  whole?: string;
  /** For a delivered case: analyses laid earlier failures on the device, of the very plan that passed (`same`), or of others (functions/device-defect.ts). */
  failed_before?: Record<string, FailedBefore>;
  /** For a case that ended without a solution: how often its last plan ran as it was on this build, and in how many of these runs the check of an analysis that had laid it on the device did not hold. `complete`: such an analysis quoted what shows the function at work. */
  counted?: Record<string, PlanRuns & { complete?: boolean }>;
  /** For a case that was closed before a renewal: what kept its plan from running again there, so that the closing stands (tools/pipeline.ts, renew). */
  not_again?: Record<string, string>;
  /** By case, what the writer of its plan could not settle, in his words (`unsettled` of the plan as he handed it in). */
  unsettled?: Record<string, string[]>;
  /** By case, the checks of its plan that a text is absent from an output that the plan never shows to have it (PlanDisclosures). */
  absent_only?: Record<string, AbsentOnly[]>;
  /** By case, the commands of its plan whose undo the plan gives itself, which nobody has checked (undosOf). */
  undo_unchecked?: Record<string, UndoUnchecked[]>;
  prior_removals?: Record<string, string[]>;
  /** By case, what the auditor of its plan wrote for people (auditSaidOf). */
  audit_said?: Record<string, string>;
  /** For a case whose plan went to the devices with what an audit had found against it, for no round was left to put it right (functions/fidelity.ts, isAdvice): that, in the words of the auditor. */
  audit_advice?: Record<string, string>;
  /** Why no plan that was written for that advice took the place of the one that had passed, for people. The case has that one again. */
  went_back?: Record<string, string>;
  /**
   * For a case that ended without a solution although an analysis laid its failure on the device: that passed plans of its kind make settings that its own does not (open-settings.ts), or null where no such plan was there to compare it with.
   * Which settings these are stands in the last reply alone: the files of a delivery lie in the folder in which subagents work, and no program tells a model what a plan lacks.
   */
  other_settings?: Record<string, true | null>;
  /** For a case that ended without a solution: the analysis of its last run laid the failure on the device, and the replies to the commands that configure it did not come back (blindFinding of device-defect.ts). */
  unanswered?: Record<string, true>;
}
const title = (input: ReportInput, autoid: string): string => input.originals[autoid]?.title || '标题未知';
const byProgram = (outcome: CaseOutcome, text: NoteText): boolean => outcome.claims_by_program?.includes(text) === true;

/** `by`: whose judgement the sentence is. The program says what it has recorded or compared itself. `compile_fault`: it is the compile itself that is at fault, and `apart`: the case passed; the reports have it in a class of its own. `elsewhere`: the rounds are used up, and the last analysis lays the failure on something else than the plan: the case is none that a model found no solution for. */
export interface RootCause { sentence: string; by: 'program' | 'model'; compile_fault?: true; apart?: true; elsewhere?: true }
/**
 * Why a case did not pass. What the Hub or the pipeline recorded comes first, where it is why the case did not run at all, then the sentence of the note, then what the closing,
 * the last run or the registered code of an analysis without the sentence says. An analysis that has not settled the cause gives none, whatever it wrote.
 *
 * Where the plan that failed passed in another run, the cause has to be something that was not there in both. An analysis that lays the failure on the plan says what: a moment or an order that is another one from run
 * to run. The device and the test case were the same, so a sentence against either is not shown. Nor is one of an analysis that calls it something that passes: of the first four that a real model made of such runs,
 * two laid it on the device all the same, and one said no more than that the other run had passed.
 */
export function rootCause(input: Pick<ReportInput, 'notes' | 'unsent'>, outcome: CaseOutcome): RootCause {
  const program = (sentence: string): RootCause => ({ sentence, by: 'program' }), model = (sentence: string): RootCause => ({ sentence, by: 'model' });
  const given = input.notes.cases[outcome.autoid], note = given?.absent ? undefined : given, last = outcome.history.at(-1);
  if (outcome.closing === 'missing_fact') return program(outcome.missing?.request_kind === 'clarification' ? RECORDED_CAUSE.unclear : RECORDED_CAUSE.lacking);
  if (outcome.missing?.kind === 'repair_exhausted') return program(RECORDED_CAUSE.unfit);
  // Where the state says why a case without a plan or a job at the Hub is out, that stands, and not a workbook that it had been in before.
  if (!last && !outcome.closing && !outcome.unwritten) {
    const unsent = input.unsent?.findLast((one) => one.items.includes(outcome.autoid));
    if (unsent) return unsent.by_executor ? { ...program(RECORDED_CAUSE.turned_down), compile_fault: true } : program(RECORDED_CAUSE.no_environment);
    if (outcome.not_executed?.length) return program(RECORDED_CAUSE.cut_short);
  }
  const said = (text: string | undefined): string | undefined => { const sentence = readableSentence(text); return sentence !== undefined && reportableProse(sentence) ? sentence : undefined; };
  // Whoever wrote the cause of an analysis without the sentence wrote it for the next plan.
  const earlier = byProgram(outcome, 'cause') ? undefined : said(plainSentence(note?.cause));
  // The user has said where the cause lies, or the runs of the case have shown it: a sentence of an analysis that lays it elsewhere is not repeated, and that the plan also passed says nothing against it.
  if (outcome.written !== undefined) return program(outcome.written);
  if (isDefect(outcome)) {
    const own = note?.attribution === undefined || note.attribution === 'target_side' ? said(note?.root_cause) ?? earlier : undefined;
    return own === undefined ? { sentence: CLOSED_CAUSE.device_defect, by: outcome.closing === 'ruled_defect' ? 'program' : 'model' } : model(own);
  }
  const root = said(note?.root_cause), { ended } = outcome;
  if (root !== undefined && ended?.compile_fault) return { ...program(root), compile_fault: true };
  if (outcome.passed_too && (root === undefined || ended || note?.attribution !== 'producer_error')) return program(RECORDED_CAUSE.varies);
  if (root !== undefined && ended) return { sentence: root, by: ended.by };
  if (root !== undefined && byProgram(outcome, 'root_cause')) return program(root);
  // That the rounds are used up shows nothing of the device, whatever the last analysis laid on it.
  if (note?.attribution === 'target_side' && outcome.closing === 'authoring_failure') return program(UNSHOWN);
  const open = note?.attribution === 'unattributed';
  if (open) return program(UNKNOWN_CAUSE);
  if (outcome.closing === 'authoring_failure' && (note?.attribution === 'transient' || note?.attribution === 'data_gap' || note?.attribution === 'author_input')) return { ...model(root ?? ATTRIBUTION_CAUSE[note.attribution]), elsewhere: true };
  if (root !== undefined) return model(root);
  if (outcome.closing === 'author_conflict') return model(outcome.conflict !== undefined && quotesSpecification(outcome.conflict.reference) ? CLOSED_CAUSE.conflict_specification : CLOSED_CAUSE.conflict_manual);
  if (outcome.closing === 'unsupported') return outcome.conflict ? program(CLOSED_CAUSE.unsupported) : model(CLOSED_CAUSE.unsupported);
  if (earlier !== undefined) return model(earlier);
  const code = note?.attribution ?? (note?.defect_candidate ? 'target_side' : outcome.basis?.attributions[0]);
  if (code !== undefined) return code === 'unattributed' ? program(UNKNOWN_CAUSE) : model(ATTRIBUTION_CAUSE[code]);
  if (outcome.unwritten) return program(RECORDED_CAUSE.unfit);
  if (last?.audit) return program(RECORDED_CAUSE.overlooked);
  if (last?.verdict === 'pass') return { ...program(RECORDED_CAUSE.together), apart: true };
  if (last !== undefined && notProven(last)) return { ...program(RECORDED_CAUSE.unproven), compile_fault: true };
  if (last?.missing_facts?.length || last?.missing_fact) return program(RECORDED_CAUSE.part_output);
  return program(UNKNOWN_CAUSE);
}
const unpassed = ({ assembly: { cases } }: { assembly: { cases: readonly CaseOutcome[] } }): CaseOutcome[] => cases.filter((outcome) => outcome.status !== 'accepted');
/** Said once for all the sentences of a table or a list, where one of them is a model's. */
export const CAUSE_BY_MODEL = '这些原因没有经过人工确认。';
/**
 * The classes in which a reader finds the cases that did not pass: how each ended, in the words of the owner's flow. A case that ran did run, whatever the delivery holds of it: on 2026-12-25 the first sentence of a report said "没有通过 0 条，这次没有
 * 执行 20 条" of 20 cases that had each failed on the device, 16 of them by a fault of it. Each class has what stands above its table, what stands above its lines in a reply, and what the first sentence calls its cases.
 * `apart`: a case that passed, in a workbook that cannot be delivered.
 */
export type End = 'device_defect' | 'unsolved' | 'conflict' | 'unsupported' | 'failed' | 'apart' | 'idle' | 'fault';
const ENDS: Readonly<Record<End, readonly [heading: string, said: string, counted: string]>> = {
  device_defect: [CLOSING.device_defect, CLOSING.device_defect, CLOSING.device_defect], unsolved: [CLOSING.authoring_failure, CLOSING.authoring_failure, CLOSING.authoring_failure],
  conflict: [CLOSING.author_conflict, CLOSING.author_conflict, '因用例和手册或规格书不一致放弃'], unsupported: ['设备不支持', '设备不支持', '设备不支持'],
  failed: ['没有通过的用例', '没有通过的', '没有通过'], apart: ['通过了但没有交付的用例', '通过了但没有交付的', '通过了但没有交付'], idle: ['没有执行的用例', '没有执行的', '没有执行'], fault: ['编译工作流的问题', '编译工作流的问题', '因为编译工作流的问题没有做完'],
};
/** What the fifth is called beside one of the first four, whose cases have not passed either. */
const OTHERS: (typeof ENDS)[End] = ['其他原因没有通过的用例', '其他原因没有通过的', '其他原因没有通过'];
const END_OF: Readonly<Partial<Record<Closing, End>>> = { device_defect: 'device_defect', ruled_defect: 'device_defect', authoring_failure: 'unsolved', author_conflict: 'conflict', unsupported: 'unsupported' };
/** A case that did not pass, as a list has it. `ruled`: the user has ruled himself that the device is at fault. `by_hand`: somebody wrote that into the state of the compile. */
export interface Unpassed { autoid: string; title: string; sentence: string; judged: boolean; end: End; ruled?: true; by_hand?: true; runs?: Runs }
export function unpassedRow(outcome: CaseOutcome, { sentence, by, compile_fault, apart, elsewhere }: RootCause, title: string): Unpassed {
  return { autoid: outcome.autoid, title, sentence, judged: by === 'model' && outcome.ruling === undefined, end: compile_fault ? 'fault' : apart ? 'apart' : elsewhere ? 'failed' : END_OF[outcome.closing!] ?? (outcome.status !== 'unrun' || outcome.ran_before || everRan(outcome.runs) ? 'failed' : 'idle'), ...(outcome.ruling ? { ruled: true as const } : {}), ...(outcome.written === undefined ? {} : { by_hand: true as const }), ...(everRan(outcome.runs) ? { runs: outcome.runs } : {}) };
}
export const unpassedRows = (input: ReportInput, cases: readonly CaseOutcome[] = input.assembly.cases): Unpassed[] => unpassed({ assembly: { cases } }).map((outcome) => unpassedRow(outcome, rootCause(input, outcome), title(input, outcome.autoid)));
/** Every class that has cases, in the order of the classes, with what makes of it. `all`: the cases of the report, where these are some of them: a class has one name in it. */
function byEnd<T>(rows: readonly Unpassed[], make: (rows: Unpassed[], of: (typeof ENDS)[End]) => T, all: readonly Unpassed[] = rows): T[] {
  const others = all.some(({ end }) => end === 'device_defect' || end === 'unsolved' || end === 'conflict' || end === 'unsupported');
  return (Object.keys(ENDS) as End[]).flatMap((end) => { const own = rows.filter((row) => row.end === end); return own.length ? [make(own, end === 'failed' && others ? OTHERS : ENDS[end])] : []; });
}
const endsSaid = (rows: readonly Unpassed[], all?: readonly Unpassed[]): string => byEnd(rows, (own, [, , counted]) => `${counted} ${own.length} 条`, all).join('，');
/** How many cases passed, and how the others ended. */
export const countsSaid = (passed: number, rows: readonly Unpassed[]): string => `通过 ${passed} 条，${endsSaid(rows) || '没有通过 0 条'}`;
/** The same of a delivery. */
/** Those of the report that the user left out. They are told apart, and are in no other count. */
const leftOut = (input: ReportInput): string[] => input.excluded.filter((id) => input.assembly.cases.some((one) => one.autoid === id));
export const countsOf = (input: ReportInput): string => { const left = leftOut(input); return countsSaid(input.assembly.totals?.accepted ?? 0, unpassedRows(input).filter((row) => !left.includes(row.autoid))); };
/** The cause of a case, and behind it whose word the end is where somebody gave it: the user ruled on the case himself, or it was written into the state of the compile by hand. */
const causeSaid = ({ sentence, ruled, by_hand }: Unpassed): string => `${sentence}${ruled ? '（由您认定是设备缺陷）' : by_hand ? '（这个结论是手工写入编译记录的）' : ''}`;
/** That nobody has confirmed the causes, once for all that are a model's. A reader of 2026-12-25 found a case of his own ruling under “这些原因没有经过人工确认。”. */
const unconfirmed = (rows: readonly Unpassed[]): string[] => (!rows.some((row) => row.judged) ? [] : [rows.some((row) => row.ruled || row.by_hand) ? '其他用例的原因没有经过人工确认。' : CAUSE_BY_MODEL]);
interface CauseList { end: End; heading: string; said: string; rows: Unpassed[] }
const causeLists = (rows: readonly Unpassed[]): CauseList[] => byEnd(rows, (own, [heading, said]) => ({ end: own[0]!.end, heading, said: `${said} ${own.length} 条`, rows: own }));
/** The lists as a reply has them: a line for each case, and once for all that nobody has confirmed the causes, behind the last list with one of a model. */
export function listLines(rows: readonly Unpassed[]): string[] {
  const lists = causeLists(rows), last = lists.findLastIndex((list) => unconfirmed(list.rows).length);
  return lists.flatMap(({ said, rows: own }, n) => ['', `${said}：`, ...own.map((row) => `- ${row.autoid} ${row.title}：${causeSaid(row)}`), ...(n === last ? ['', ...unconfirmed(rows)] : n === lists.length - 1 ? [''] : [])]);
}
const cell = (text: string): string => text.replace(/\s+/gu, ' ').trim().replace(/[\\|<]/gu, '\\$&');
/** Each run, and those apart that came to no verdict: a run whose outcome the Hub did not know had been counted as one that did not pass. */
function timesSaid(runs: Runs | undefined): string {
  if (!runs) return '没有执行过';
  const { ran, failed, open = 0 } = runs;
  if (!ran) return `${open} 次，${open > 1 ? '都' : ''}没有得出结论`;
  return open ? `${ran + open} 次，${failed ? `${failed} 次没有通过` : `${ran} 次通过`}，${open} 次没有得出结论` : `${ran} 次，${failed === 0 ? '都通过了' : failed < ran ? `${failed} 次没有通过` : ran > 1 ? '都没有通过' : '没有通过'}`;
}
/** How often a case ran is known where the compile has kept its rounds. */
function causeTable({ rows }: CauseList): string[] {
  const counted = rows.some((row) => row.runs);
  return [`| 编号 | 标题 | 原因 |${counted ? ' 执行次数 |' : ''}`, `| --- | --- | --- |${counted ? ' --- |' : ''}`, ...rows.map((row) => `| ${row.autoid} | ${cell(row.title)} | ${cell(causeSaid(row))} |${counted ? ` ${timesSaid(row.runs)} |` : ''}`)];
}

type PlanRuns = Pick<DeviceDefect, 'runs' | 'failed' | 'runs_in_all'>;
/** How often a plan ran as it was, and in how many of these runs the device failed at the same check. A run can say nothing of the device: it came to no verdict, or something that passes made it fail. */
const planRunsSaid = ({ runs, failed, runs_in_all: all = runs }: PlanRuns): string => `同一份自动化用例在这个构建上执行了 ${all} 次，${all > runs ? `得出结论的有 ${runs} 次，` : ''}其中 ${failed} 次在这一处没有通过`;
/** The same of a defect, as a sentence. */
export const defectRunsSaid = (defect: PlanRuns): string => `${planRunsSaid(defect)}${defect.failed < defect.runs ? '，设备不是每次都这样' : ''}。`;
/** Why the plan of a case that was closed before did not run again. */
const notAgainSaid = (input: ReportInput, autoid: string): string => (input.not_again?.[autoid] ? `继续编译时，这一条没能用原来的自动化用例再执行一次（${input.not_again[autoid]}），所以还是以前的结论。` : '');
/** What a device or a test host printed of a quote. An analysis names lines of an output file, and in the log of a run the lines of the executor stand between them: its steps, the commands and the results of the checks. */
function printedOf(quote: string): string {
  const printed = printedLines('log.txt', quote), lines = quote.split(/\r\n|\n|\r/).flatMap((line, n) => (printed[n] ? [lineSaid(line)] : []));
  return lines.some((line) => line.trim() !== '') ? lines.join('\n').replace(/^\n+|\n+$/g, '') : quote;
}
/**
 * Of the cases that ended without a solution although an analysis laid the failure on the device: what the author expects, what came back, how often, and what decided that it is called no defect (nextOf of device-defect.ts). That none is shown is
 * their cause in the table (UNSHOWN). Three failures of three stood here once beside a defect with the same count, and nothing said what the difference was.
 */
function unshownLines(input: ReportInput, rows: readonly Unpassed[]): string[] {
  const short = (text: string, chars: number): string => cell(clip(text.replace(/\s+/g, ' ').trim(), chars)), lines = rows.flatMap(({ autoid }) => {
    const finding = input.notes.cases[autoid]?.defect_candidate, count = input.counted?.[autoid], kept = notAgainSaid(input, autoid);
    const why = input.unanswered?.[autoid] ? '配置命令的设备输出没有完整取回，不知道设备有没有接受这些配置，所以这次执行不能说明是设备的问题。' : !(count?.complete ?? finding?.in_force) ? '没有在设备的输出里找到能证明这项功能起了作用的内容。' : input.other_settings?.[autoid] ? '已通过的同类用例还做了别的设置，这一条没有做。' : kept || '执行的结果还不足以认定是设备缺陷。';
    return finding === undefined ? [] : [`- ${autoid}：测试用例的预期结果是“${short(finding.expected, 200)}”，设备的输出是“${short(printedOf(finding.actual), 400)}”。${count && (count.runs_in_all ?? count.runs) > 1 ? `${planRunsSaid(count)}。` : ''}${why}`];
  });
  return lines.length ? ['', `${lines.length === rows.length ? '这些' : `其中 ${lines.length} 条`}用例，失败分析认为是设备的问题，但是没有算作设备缺陷：`, '', ...lines] : [];
}
/** Where the sentence stands that the words of the author are in conflict with. */
function placeOf({ reference, specification }: ClosedConflict): string {
  if (quotesSpecification(reference)) return `规格书${specification?.document ? ` ${specification.document}` : ''}${specification ? ` 第 ${specification.line} 行` : ''}${specification?.heading ? `（“${specification.heading}”一节）` : ''}`;
  const readable = (part: string): string => { try { return decodeURIComponent(part); } catch { return part; } }, [area, ...at] = (/^tree:[0-9a-f]+\/([^@]*)@/.exec(reference)?.[1] ?? '').split('/').map(readable);
  return !at.length ? '手册' : area === 'commands' ? `手册里命令 ${at.join(' ')} 的说明` : `手册“${at.join(' / ')}”一节`;
}
/** Of the cases that were given up for a conflict both sentences, word for word: nobody is asked about them any more, and the author finds here what to correct. The owner's decision of 2026-12-25. */
function conflictLines(input: ReportInput, rows: readonly Unpassed[]): string[] {
  const lines = rows.flatMap(({ autoid }) => { const conflict = input.assembly.cases.find((outcome) => outcome.autoid === autoid)?.conflict; return conflict ? [`- ${autoid}`, `  - 测试用例：${cell(conflict.author)}`, `  - ${placeOf(conflict)}：${cell(conflict.manual)}`] : []; });
  return lines.length ? ['', '两边的原句：', '', ...lines] : [];
}
/** Each defect of the device with what a reader needs to look at it: what the author expects, what came back, how often, how to see it again, and the workbook with its automated case. */
function defectLines(input: ReportInput, rows: readonly Unpassed[]): string[] {
  const quote = (text: string): string[] => ['', '  ```text', ...text.replace(/```/g, "'''").split(/\r?\n/).map((line) => `  ${line}`), '  ```'];
  return rows.flatMap((row, n) => {
    const { autoid, title: name, runs } = row, file = workbookOf(input, autoid);
    // Beside a closing that somebody wrote himself stands only what was noted with it: the last analysis can be of something else.
    const { defect, written } = input.assembly.cases.find((outcome) => outcome.autoid === autoid)!, finding = written === undefined ? input.notes.cases[autoid]?.defect_candidate : undefined, expected = defect?.expected ?? finding?.expected, actual = defect?.actual ?? finding?.actual, shown = defect?.in_force ?? finding?.in_force, repro = (defect?.repro ?? finding?.repro)?.replace(/\s+/g, ' ').trim(), kept = notAgainSaid(input, autoid);
    return [...(n ? [''] : []), `### ${autoid} ${name}`, '', `- 原因：${causeSaid(row)}${row.judged && !row.by_hand ? '（没有经过人工确认）' : ''}`,
      ...(expected ? [`- 测试用例的预期结果：${expected.replace(/\s+/g, ' ').trim()}`] : []),
      ...(actual ? ['- 设备的输出：', ...quote(printedOf(actual))] : []), ...(shown ? ['- 证明功能起了作用的输出：', ...quote(printedOf(shown))] : []),
      ...(defect ? [`- 执行次数：${defectRunsSaid(defect)}`] : runs ? [`- 执行次数：${timesSaid(runs)}。`] : []),
      ...(repro ? [`- 怎样重现：${repro}`] : []),
      `- 自动化用例：${file ? `在 ${file} 里` : '没有放进 Excel'}。`,
      ...(defect?.not_compared ? ['- 没有已通过的同类用例可以比较，所以没有查过自动化用例是不是少了设置。'] : []),
      ...(defect?.not_read ? ['- 结束以前请模型复核自动化用例本身有没有错，没有得到回答。'] : []),
      ...(defect?.named_fault && !namesNone(defect.named_fault) ? [`- 结束以前请模型复核自动化用例本身有没有错：它指出步骤 ${defect.named_fault} 有错，但是它引用的内容在自动化用例和设备输出里都找不到，没有采用。`] : []),
      ...(kept ? [`- ${kept}`] : [])];
  });
}
/** What stands under the heading of a class: the defects of the device one by one, the others in a table. */
const bodyOf = (input: ReportInput, list: CauseList): string[] => [...(list.end === 'device_defect' ? defectLines(input, list.rows) : [...causeTable(list), ...unconfirmed(list.rows).flatMap((line) => ['', line]), ...(list.end === 'unsolved' ? unshownLines(input, list.rows) : list.end === 'conflict' ? conflictLines(input, list.rows) : [])]), ...adviceOutLines(input, list.rows)];
export function resultLine(input: ReportInput): string {
  const cases = input.assembly.totals?.cases ?? input.assembly.cases.length, { unnumbered = 0, not_automated = 0, repeated, cases: inMap = 0 } = input.of_map ?? {}, out = leftOut(input).length, counts = countsOf(input) + '。';
  // Until 3.52.0 the cases without a number of their own were in no count, and the sum of the others stood for that of the mind map: 173 for 512.
  const whole = Math.max(inMap, (input.scope?.totalCases ?? cases) + unnumbered + not_automated + (repeated?.cases ?? 0)), without = `${unnumbered ? `，${unnumbered} 条没有用例编号` : ''}${repeated ? `，${repeated.cases} 条的用例编号重复` : ''}${not_automated ? `，${not_automated} 条写明不自动化` : ''}${out ? `，${out} 条您要求不编译` : ''}`;
  return whole === cases && !out ? `测试脑图共 ${cases} 条测试用例：${counts}` : `测试脑图共 ${whole} 条测试用例${without}，这次编译了其中 ${cases - out} 条：${counts}`;
}
/** The cases that passed and that a person should look at again, by what the reason is. The lists behind the counts are in delivery.json. */
export function toReview(input: ReportInput): { rewritten: string[]; unmet: string[]; all: string[] } {
  const passed = input.assembly.cases.filter((outcome) => outcome.status === 'accepted').map((outcome) => outcome.autoid), having = (...lists: Array<Record<string, readonly unknown[]> | undefined>): string[] => passed.filter((id) => lists.some((list) => list?.[id]?.length));
  const rewritten = having(input.rewrites, input.replacements, input.logins), unmet = having(input.unmet);
  return { rewritten, unmet, all: passed.filter((id) => [rewritten, unmet].some((list) => list.includes(id))) };
}
/** The cases that passed at a later read of a command and not at the first one: read once, they would have failed (repeat-read.ts). */
function laterReadLine(input: ReportInput): string[] {
  const cases = input.assembly.cases.filter((outcome) => outcome.status === 'accepted' && input.later_reads?.[outcome.autoid]?.length).map((outcome) => outcome.autoid);
  return cases.length ? [`有 ${cases.reduce((sum, id) => sum + input.later_reads![id]!.length, 0)} 个步骤，第一次读设备输出时要找的文字还没有出齐，隔几秒再读才出齐，用例编号：${cases.join('、')}。`] : [];
}
const acceptedOf = (input: ReportInput): CaseOutcome[] => input.assembly.cases.filter((outcome) => outcome.status === 'accepted');
/**
 * The delivered cases of which analyses had laid earlier failures on the device. A line for each whose very plan failed so, and one for all those that passed with another plan: nobody has looked at whether that put something right or went around what
 * the device had failed at.
 */
function failedBeforeLines(input: ReportInput): string[] {
  const before = acceptedOf(input).flatMap(({ autoid }) => { const one = input.failed_before?.[autoid]; return one ? [{ autoid, ...one }] : []; }), others = before.filter((one) => one.same === undefined).map(({ autoid, runs, failed }) => `${autoid}（执行 ${runs} 次，这样的有 ${failed} 次）`);
  return [...before.flatMap(({ autoid, same, ...runs }) => (same ? [`通过的用例 ${autoid}：${planRunsSaid(runs)}，当时的分析认为是设备的问题。${same.expected ? `预期结果：${same.expected.replace(/\s+/g, ' ').trim()}` : ''}`] : [])),
    ...(others.length ? [`${others.length} 条通过的用例以前没有通过，当时的分析认为是设备的问题，自动化用例改过以后才通过：${others.join('、')}。没有查过是改对了，还是绕开了原来没有通过的那一处。`] : [])];
}
/** What a reader has to know before relying on the result, one sentence for each thing that is so in this delivery. */
function trustLines(input: ReportInput): string[] {
  const { rewritten, unmet, all } = toReview(input);
  const removals = input.assembly.cases.filter(({ autoid }) => input.prior_removals?.[autoid]?.length).map(row => row.autoid);
  return [
    ...(input.judge ? ['自动化用例检查什么、有没有测到作者要测的内容，由模型决定，没有经过人工确认。'] : []),
    ...(input.passAudit?.markers === null && input.assembly.cases.some((outcome) => outcome.history.length) ? ['设备输出里可能有没被发现的执行失败提示：这套测试环境没有登记要检查哪些提示。'] : []),
    ...(rewritten.length ? [`${rewritten.length} 条通过的用例，步骤和作者写的不完全一样：模型改了写法或取值，或者换成了测试环境的地址和账号。`] : []),
    ...(unmet.length ? [`${unmet.length} 条通过的用例，有前提条件没有在测试环境里核实。`] : []),
    ...absentLine(input), ...undoLines(input),
    ...(removals.length ? [`用例 ${removals.join('、')} 先删除再建立同名配置，删除成功后，环境里原来若有同名的配置，已经没有了。`] : []),
    ...(all.length ? [`请您复核这些用例：${all.join('、')}。`] : []),
    ...laterReadLine(input), ...failedBeforeLines(input),
  ];
}
/** The delivered cases with a check that a text is absent from an output that the plan never shows to have it. */
function absentLine(input: ReportInput): string[] {
  const n = acceptedOf(input).filter(({ autoid }) => input.absent_only?.[autoid]?.length).length;
  return n ? [`${n} 条通过的用例，有检查只看输出里没有某段文字，而同一份自动化用例没有用这条命令查到过它：单看这份用例，证明不了这条命令本来看得到它。是哪几处，在 \`${REPORT_FILES.summary}\` 里每条用例的 \`absent_only\`。`] : [];
}
/** The cases with a command whose undo their own plan gives, and nobody has checked. */
function undoLines(input: ReportInput): string[] {
  const n = input.assembly.cases.filter(({ autoid }) => input.undo_unchecked?.[autoid]?.length).length;
  return n ? [`${n} 条用例有命令的撤销没有检查过：产品没有给出撤销命令，用的是自动化用例自己给出的。是哪几条命令，在 \`${REPORT_FILES.summary}\` 里每条用例的 \`undo_unchecked\`。`] : [];
}
/** How the delivered cases passed: in one test execution, or in as many as there are workbooks. */
export const passedTogether = (cases: number, workbooks: number): string => (workbooks > 1 ? `通过的 ${cases} 条用例分在 ${workbooks} 份里，每一份各执行一次` : `${cases} 条在同一次测试执行里全部通过`);
const filesOf = (input: ReportInput): string[] => input.artifacts ?? [...(input.files.pass ? ['case.xlsx'] : []), ...(input.files.unsuccessful ? ['unsuccessful_cases.xlsx'] : []), ...WRITTEN_REPORT_FILES];
/** The workbook of this delivery with the automated case of one that did not pass. */
const workbookOf = (input: ReportInput, autoid: string): string | undefined => input.files.executed?.find((book) => book.items.includes(autoid))?.file ?? (filesOf(input).includes('unsuccessful_cases.xlsx') && input.assembly.unsuccessful?.items.includes(autoid) ? 'unsuccessful_cases.xlsx' : undefined);
/** What each file of the delivery is for. */
function fileLines(input: ReportInput): string[] {
  const names = filesOf(input);
  const passed = names.filter((name) => /^case(?:-[0-9]+)?\.xlsx$/.test(name)), executed = names.filter((name) => /^unsuccessful-[0-9]+\.xlsx$/.test(name));
  const put = names.includes('unsuccessful_cases.xlsx') ? input.assembly.unsuccessful?.items ?? [] : [], ran = new Set((input.files.executed ?? []).flatMap((book) => book.items)), all = unpassedRows(input), out = all.filter(({ autoid }) => !put.includes(autoid) && !ran.has(autoid)), left = out.length ? `另外 ${out.length} 条没有放进 Excel（${endsSaid(out, all)}）。` : '';
  return [
    ...(passed.length ? [`- ${passed.join('、')}：${passedTogether(input.assembly.totals?.accepted ?? 0, passed.length)}，就是执行通过的文件。${input.whole ?? ''}`] : []),
    ...(names.includes('unsuccessful_cases.xlsx') ? [`- unsuccessful_cases.xlsx：没有通过的用例（${endsSaid(all.filter(({ autoid }) => put.includes(autoid)), all)}）。${left}`] : []),
    ...(executed.length ? [`- ${executed.join('、')}：没有通过的用例最后一次没有通过时用的文件（${endsSaid(all.filter(({ autoid }) => ran.has(autoid)), all)}）。${put.length ? '' : left}`] : []),
    ...(out.length && !executed.length && !names.includes('unsuccessful_cases.xlsx') ? [`- 没有放进 Excel 的用例：${endsSaid(out)}。`] : []),
    `- ${REPORT_FILES.summary}、${REPORT_FILES.junit}：给程序读的结果和证据。`,
  ];
}
export const reportableProse = (text: string): boolean => !/(?:run|usr|exe)_[a-z0-9]{26}\b|(?:src|rec):[a-f0-9]{64}|tree:[a-f0-9]{64}/u.test(text);

export function closingHints(cases: CaseOutcome[], notes: Notes, unsent: readonly Unsent[] = []): Array<{ autoid: string; missing: string; next_action: string; legal_form: string }> {
  return cases.flatMap(outcome => {
    const note = notes.cases[outcome.autoid];
    const hints: Array<{ autoid: string; missing: string; next_action: string; legal_form: string }> = [];
    if (outcome.status === 'unrun' && !outcome.closing && !outcome.unwritten && !outcome.not_executed?.length && !unsent.some(u => u.items.includes(outcome.autoid) && reportFacts(u).length)) hints.push({ autoid: outcome.autoid, missing: '没有这条用例的编写结果，也没有记下原因', next_action: '把这条用例的自动化用例提交给 Hub 检查后重新执行；测试用例和手册或规格书冲突时，按示例填写 author_conflict', legal_form: JSON.stringify({ cases: { [outcome.autoid]: { judged: '供用户阅读的说明', remedy: '由谁补什么', author_conflict: { author: '<本条测试用例连续原句>', manual: '<同构建手册或规格书连续原句>', reference: '<锁定手册引用或规格书引用>' } } } }) });
    if (!outcome.history.length && note?.round !== undefined) hints.push({ autoid: outcome.autoid, missing: '本条没有到过设备，不能声明测试执行轮次', next_action: '删除本条的 round', legal_form: JSON.stringify({ judged: '未执行测试，说明已检查的事实', remedy: '由谁补什么' }) });
    // A conflict or a defect candidate that the model added and whose quotations are not word for word does not hold the
    // delivery back (decision 218; both real compiles that used up their three rounds, 2026-12-03, were stopped here and kept their
    // environment booked until somebody corrected a quotation). The case is not closed by that claim, and delivery.json keeps the claim as the
    // model's with what was wrong about it. The same holds for a passage of the device output.
    return hints;
  });
}

export const REPORT_FILES = { report: 'delivery_report.md', unsuccessful: 'unsuccessful_cases.md', summary: 'delivery.json', junit: 'junit.xml', input: 'delivery-input.json' } as const;
/**
 * The report files every delivery writes. delivery-input.json, the report input the delivery was made from, is written only when the delivery is asked to keep it
 * (assemble-delivery.ts --keep-input yes): the final step of a compile cut into scopes reads it, and no other delivery has a use for it.
 */
export const WRITTEN_REPORT_FILES = [REPORT_FILES.report, REPORT_FILES.unsuccessful, REPORT_FILES.summary, REPORT_FILES.junit] as const;
/** The bytes of delivery-input.json: the report input as the delivery had it, written once so that the digest of what was written can stand beside it in delivery.json. */
export const keptInputBytes = (input: ReportInput): Uint8Array => Buffer.from(JSON.stringify(input) + '\n');

export function deliveryReport(input: ReportInput): string {
  const trust = trustLines(input);
  return [
    `# 交付报告 — ${input.name}`, `> 生成 ${input.generatedAt}${input.build ? `，构建 ${input.build}` : ''}`, '', resultLine(input), ...(input.repeats ? [repeatsLine(input.name, input.repeats)] : []),
    ...causeLists(unpassedRows(input)).flatMap((list) => ['', `## ${list.heading}`, '', ...bodyOf(input, list)]),
    ...disagreementLines(input), ...adviceLines(input),
    '', '## 交付的文件', '', ...fileLines(input),
    ...(trust.length ? ['', '## 使用结果前请注意', '', ...trust.map((line) => `- ${line}`)] : []),
    ...unsettledLine(input), ...auditSaidLines(input),
  ].join('\n') + '\n';
}

/** The cases with two sentences that do not agree, whatever became of them, each with both word for word. Those of a conflict that ended a case stand with its class (conflictLines). */
function disagreementLines(input: ReportInput): string[] {
  const words = (text: string): string => `“${cell(text)}”`, rows = input.assembly.cases.filter((outcome) => !(outcome.closing === 'author_conflict' && outcome.conflict) && input.disagreements?.[outcome.autoid]?.length);
  return rows.length ? ['', `## 有两句原话对不上的 ${rows.length} 条`, '', '原话都是照抄的；对不上是用例重组时模型的判断，没有经过人工确认。作者的两句互相排斥时，自动化用例只检查其中一句；和规格书对不上时，照作者的原话检查。', '',
    ...rows.flatMap(({ autoid, status }) => [`- ${autoid} ${cell(title(input, autoid))}${status === 'accepted' ? '（执行通过）' : ''}`, ...input.disagreements![autoid]!.map((one) =>
      'sentences' in one ? `  - 测试用例的${one.sentences.map(words).join('和')}互相排斥` : `  - 测试用例写${words(one.expected)}，规格书${one.unsupported ? '写明不支持这项功能：' : '写'}${words(one.specification)}`)])] : [];
}
/** The delivered cases of which an audit had found something that nobody put right, each with that. */
function adviceLines(input: ReportInput): string[] {
  const rows = acceptedOf(input).filter(({ autoid }) => input.audit_advice?.[autoid] !== undefined);
  return rows.length ? ['', `## 审核提了意见、没有改掉的 ${rows.length} 条`, '', '这些用例执行通过了，已经交付。它们的自动化用例，审核提过意见，到最后也没有改掉。意见是模型提的，没有经过人工确认，请您看一下这些用例有没有测到您要测的内容。意见的原话是写给编写子代理的，在 `' + REPORT_FILES.summary + '` 里每条用例的 `audit_advice`。', '',
    ...rows.map(({ autoid }) => `- ${autoid} ${cell(title(input, autoid))}：${adviceSaid(input, autoid)}`)] : [];
}
/** What the writers could not settle is said to the next one of them as much, with the numbers and the words of the compile: the report says for how many cases there is any, and where it stands. */
function unsettledLine(input: ReportInput): string[] {
  const n = input.assembly.cases.filter(({ autoid }) => input.unsettled?.[autoid]?.length).length;
  return n ? ['', `编写自动化用例时，${n} 条用例还有事情没有定下来，是模型写下的，没有经过人工确认。全文在 \`${REPORT_FILES.summary}\` 里每条用例的 \`unsettled\`。`] : [];
}
/** What the auditors wrote of the plans is long, and every case has it: the report says for how many, and where it stands. */
function auditSaidLines(input: ReportInput): string[] {
  const n = input.assembly.cases.filter(({ autoid }) => input.audit_said?.[autoid] !== undefined).length;
  return n ? ['', `审核给 ${n} 条用例写了说明，包括哪些内容没有检查，没有经过人工确认。全文在 \`${REPORT_FILES.summary}\` 里每条用例的 \`audit_said\`。`] : [];
}
/**
 * Which test steps an audit found something at in the plan of a case, and what became of the plans that were written for it where the case has the one again that had passed. The words of the auditor name the blocks of the plan and stand in
 * delivery.json. A reason that names one was left out where it was noted (backToPassed of pipeline.ts): which ids a plan has is known there.
 */
function adviceSaid(input: ReportInput, autoid: string): string {
  const back = input.went_back?.[autoid], why = (Object.values<string | undefined>(STOPS).includes(back) ? back : plainSentence(back))?.replace(/。$/, '');
  return (adviceHeads(input.audit_advice![autoid]!).join('、') || '有意见') + (back === undefined ? '' : `。按这条意见重新编写过，没有写出能通过的自动化用例${why === undefined ? '' : `（${cell(why)}）`}，所以用的还是以前通过的那一份`);
}
/** The same under the table of a class, for the cases of it that did not pass. */
function adviceOutLines(input: ReportInput, rows: readonly Unpassed[]): string[] {
  const lines = rows.filter(({ autoid }) => input.audit_advice?.[autoid] !== undefined).map(({ autoid }) => `- ${autoid} 的自动化用例，审核提过意见，没有改掉：${adviceSaid(input, autoid)}`);
  return lines.length ? ['', ...lines, '', `意见的原话在 \`${REPORT_FILES.summary}\` 里每条用例的 \`audit_advice\`。`] : [];
}

export function unsuccessfulReport(input: ReportInput): string {
  const lists = causeLists(unpassedRows(input)), [only] = lists.length === 1 ? lists : [];
  return [
    `# ${only?.heading ?? '没有通过的用例'} — ${input.name}`, `> 生成 ${input.generatedAt}`, '',
    ...(only ? bodyOf(input, only) : lists.length ? [resultLine(input), ...lists.flatMap((list) => ['', `## ${list.heading}`, '', ...bodyOf(input, list)])] : ['这次交付的用例全部通过。']),
  ].join('\n') + '\n';
}

/** The fields of a defect in delivery.json. Where its files lie in the work folder is no matter of the delivery. */
const defectRecord = ({ returns: _returns, plan: _plan, ...defect }: DeviceDefect): Record<string, unknown> => defect;
const LOG_TAIL = 1500;
/** The end of the device output of the last run of a case that did not pass, as delivery.json and junit.xml keep it. */
export const outputTail = (text: string): string => text.slice(-LOG_TAIL);
/**
 * What delivery.json keeps of a case beside its analysis: the sentence the reports show and whose it is, and what it can be checked against, the steps as the author wrote them and
 * the end of the device output. A case that passed keeps the analyses of earlier rounds that laid a failure on the device.
 */
export function caseRecord(input: ReportInput, outcome: CaseOutcome): Record<string, unknown> {
  const { autoid } = outcome, suspected = input.suspected?.[autoid];
  const before = input.failed_before?.[autoid], counted = input.counted?.[autoid], notAgain = input.not_again?.[autoid], advice = input.audit_advice?.[autoid] === undefined ? {} : { audit_advice: input.audit_advice[autoid], ...(input.went_back?.[autoid] === undefined ? {} : { went_back: input.went_back[autoid] }) };
  const apart = { ...(input.prior_removals?.[autoid]?.length ? { prior_removals: input.prior_removals[autoid] } : {}), ...(input.disagreements?.[autoid]?.length ? { disagreements: input.disagreements[autoid] } : {}), ...(input.unsettled?.[autoid]?.length ? { unsettled: input.unsettled[autoid] } : {}), ...(input.absent_only?.[autoid]?.length ? { absent_only: input.absent_only[autoid] } : {}), ...(input.undo_unchecked?.[autoid]?.length ? { undo_unchecked: input.undo_unchecked[autoid] } : {}), ...(input.audit_said?.[autoid] === undefined ? {} : { audit_said: input.audit_said[autoid] }) };
  if (outcome.status === 'accepted') return { ...apart, ...(suspected?.length ? { suspected_before: suspected } : {}), ...(before ? { failed_before: before } : {}), ...advice };
  const cause = rootCause(input, outcome), steps = input.originals[autoid]?.lines ?? [], log = input.logs[autoid];
  return {
    root_cause: cause.sentence, root_cause_by: cause.by, ...apart, ...(cause.compile_fault ? { compile_fault: true } : {}), ...(outcome.passed_too ? { passed_too: outcome.passed_too } : {}), ...(steps.length ? { author_steps: steps } : {}),
    ...(log ? { device_output: { reference: log.reference, job: log.job, ...(log.text === null ? { withheld: log.withheld ?? '没有取得设备输出' } : { end: outputTail(log.text) }) } } : {}),
    ...(outcome.ran_before ? { ran_before: outcome.ran_before } : {}), ...(outcome.evidence_unverified ? { evidence_unverified: true } : {}), ...(counted ? { runs_of_plan: counted } : {}), ...(notAgain === undefined ? {} : { not_run_again: notAgain }), ...(outcome.written === undefined ? {} : { closing_words: outcome.written }), ...(outcome.defect ? { device_defect: defectRecord(outcome.defect) } : {}), ...advice,
  };
}

type ReturnRowRaw = Record<string, unknown>;
/**
 * The runner reported that the case passed or failed, and the Hub gives no verdict, as a fact is missing for one (tools/download-returns.ts). On 2026-12-25 the 72 cases of a workbook had passed, and the Hub could not prove that the devices had
 * been held all the time. Such a row says nothing of its plan, whatever was reported: nobody analyses it, no writer is sent for it, and it is none of the rounds of its case.
 */
export const isUnproven = (row: ReturnRowRaw): boolean => Array.isArray(row.unproven) && row.unproven.length > 0;
/** An earlier case of the workbook made the executor end it, and this one never had its turn (tools/download-returns.ts). That is no run of its plan. */
export const hadNoTurn = (row: ReturnRowRaw): boolean => isRecord(row.not_executed) && isRecord(row.not_executed.aborted_by);
export function culprits(rows: Iterable<ReturnRowRaw>): Set<string> {
  const named = new Set<string>(), all = [...rows];
  for (const row of all) {
    if (isRecord(row.not_executed) && isRecord(row.not_executed.aborted_by)) named.add(String(row.not_executed.aborted_by.item));
    if (
      row.verdict === 'inconc' &&
      ((Array.isArray(row.syntax_rejected) && row.syntax_rejected.length > 0) ||
        (Array.isArray(row.execution_refused) && row.execution_refused.length > 0) ||
        (isRecord(row.sessions) && Object.keys(row.sessions).some((k) => k.startsWith('diag-'))))
    ) {
      named.add(String(row.item));
    }
  }
  for (const row of all) if (isUnproven(row)) named.delete(String(row.item));
  return named;
}
/** The runner did not carry out commands of this case: the return holds its own diagnoses (diag-<row>.txt) and no session with a device or a host. Whether a command before those was sent is in the progress of the row, where there is one. */
export const neverSent = (row: ReturnRowRaw): boolean => {
  const kept = row.verdict === 'inconc' && isRecord(row.sessions) ? Object.keys(row.sessions) : [];
  return kept.length > 0 && kept.every((name) => name.startsWith('diag-'));
};
export const unjudged = (row: ReturnRowRaw): boolean => row.verdict === 'none' || isUnproven(row) ||
  (row.verdict === 'inconc' && isRecord(row.execution_contexts) &&
   (row.execution_contexts.checked === false || row.execution_contexts.observed === 'inconc')) || (isRecord(row.report_check) && row.report_check.resolved === false);

export type { DeliveryDisposition };
export interface VerdictSummary {
  verdict: Verdict;
  counts: Record<Verdict, number>;
  confirmed: number;
  unconfirmed_judgments: number;
}
export interface CaseAnomalyClassification {
  attribution: Attribution;
  label: string;
  anomaly_code: Ieee1044AnomalyCode;
}

// The order in which a verdict takes the place of another (V01; TTCN-3): none < pass < inconc < fail < error. A delivery in
// which every case passed is pass; none is the verdict of a delivery in which no case has one.
const VERDICT_RANK: Record<Verdict, number> = { none: 0, pass: 1, inconc: 2, fail: 3, error: 4 };
/** Whether a verdict says how a run of the case ended. One that does not leaves standing what an earlier run said. */
const CONCLUDES: Record<Verdict, boolean> = { none: false, pass: true, inconc: false, fail: true, error: true };
export const concludes = (verdict: unknown): boolean => isVerdict(verdict) && CONCLUDES[verdict];
/** Whether a row of a run says that its case did not pass there. One that came to no verdict does not. */
export const didNotPass = (row: { verdict?: unknown; unproven?: unknown }): boolean => row.verdict !== 'pass' && concludes(row.verdict) && !isUnproven(row);
function normalizeVerdict(raw: string | undefined): Verdict {
  return isVerdict(raw) ? raw : 'inconc';
}

export function caseVerdict(outcome: CaseOutcome): Verdict {
  if (outcome.status === 'accepted') return 'pass';
  if (outcome.status === 'failed') return 'fail';
  if (outcome.status === 'unrun') return 'none';
  return normalizeVerdict(outcome.history.at(-1)?.verdict);
}

export function caseDisposition(outcome: CaseOutcome): DeliveryDisposition {
  if (outcome.status === 'accepted') return 'accepted';
  if (outcome.status === 'failed') return 'rejected';
  if (outcome.status === 'unsettled') return outcome.history.some((h) => Boolean(h.audit)) || Boolean(outcome.closing) ? 'quarantined' : 'pending';
  return outcome.unwritten || outcome.closing === 'missing_fact' || outcome.closing === 'authoring_failure' || outcome.closing === 'author_conflict' || outcome.closing === 'ruled_defect' ? 'quarantined' : 'pending';
}

export function caseAnomalyClassification(outcome: CaseOutcome, notes: Notes): CaseAnomalyClassification[] {
  if (outcome.status === 'accepted') return [];
  const raw = new Set<Attribution>();
  const note = notes.cases[outcome.autoid];
  for (const attr of outcome.basis?.attributions ?? []) if (isAttribution(attr)) raw.add(attr);
  for (const attr of outcome.missing?.attributions ?? []) if (isAttribution(attr)) raw.add(attr);
  if (outcome.missing?.kind === 'data_gap') raw.add('data_gap');
  if (outcome.missing?.kind === 'repair_exhausted') raw.add('producer_error');
  if (note && isAttribution(note.attribution)) raw.add(note.attribution);
  if (outcome.closing === 'author_conflict' || note?.author_conflict) raw.add('author_input');
  if (outcome.closing === 'device_defect' || outcome.closing === 'unsupported' || outcome.closing === 'ruled_defect' || note?.defect_candidate) raw.add('target_side');
  if (outcome.closing === 'missing_fact') raw.add('data_gap');
  if (raw.size === 0 && (outcome.status === 'failed' || outcome.status === 'unsettled' || Boolean(outcome.closing))) raw.add('unattributed');
  return [...raw].map((attribution) => ({ attribution, label: labelOf('attribution', attribution), anomaly_code: anomalyCodeForAttribution(attribution) }));
}

export function caseHasModelJudgment(outcome: CaseOutcome, input: Pick<ReportInput, 'notes' | 'checkpoints'>): boolean {
  const note = input.notes.cases[outcome.autoid];
  const checkpoints = input.checkpoints?.[outcome.autoid]?.length ?? 0;
  const audited = outcome.history.some((h) => h.qualifier?.epistemic === 'model_judgment' || h.accepted_as_fact === false);
  return checkpoints > 0 || audited || outcome.closing === 'author_conflict' || outcome.closing === 'device_defect' || outcome.closing === 'unsupported' || Boolean(note);
}

export function assemblyVerdictSummary(cases: readonly CaseOutcome[], input: Pick<ReportInput, 'notes' | 'checkpoints'>): VerdictSummary {
  const counts: Record<Verdict, number> = { none: 0, pass: 0, inconc: 0, fail: 0, error: 0 };
  let overall: Verdict = 'none';
  let confirmed = 0;
  let unconfirmed = 0;
  for (const outcome of cases) {
    const v = caseVerdict(outcome);
    counts[v] += 1;
    if (VERDICT_RANK[v] > VERDICT_RANK[overall]) overall = v;
    if (outcome.status === 'accepted' && !caseHasModelJudgment(outcome, input)) confirmed += 1;
    else unconfirmed += 1;
  }
  return { verdict: overall, counts, confirmed, unconfirmed_judgments: unconfirmed };
}

function stripXmlControlChars(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '');
}

function redactXmlText(text: string, secrets: readonly string[] = []): string {
  let out = stripXmlControlChars(text);
  for (const secret of secrets) {
    if (secret.length >= 4) out = out.split(secret).join('[REDACTED]');
  }
  return out.replace(/(Authorization:\s*Bearer\s+)[^\s"'<>]+/gi, '$1[REDACTED]');
}

function escXmlAttr(text: string, secrets: readonly string[] = []): string {
  return redactXmlText(text, secrets)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cdataXml(text: string, secrets: readonly string[] = []): string {
  return `<![CDATA[${redactXmlText(text, secrets).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

export function junitXmlReport(input: ReportInput & { suiteName?: string; secrets?: readonly string[]; timeSec?: number }): string {
  const secrets = input.secrets ?? [];
  const suiteName = input.suiteName ?? input.name;
  const summary = assemblyVerdictSummary(input.assembly.cases, input);
  const failures = summary.counts.fail;
  const errors = summary.counts.error;
  const skipped = summary.counts.inconc + summary.counts.none;
  const tests = input.assembly.cases.length;
  const timeAttr = typeof input.timeSec === 'number' && Number.isFinite(input.timeSec) ? input.timeSec.toFixed(3) : '0.000';
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${escXmlAttr(input.name, secrets)}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${timeAttr}">`,
    `  <testsuite name="${escXmlAttr(suiteName, secrets)}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}" timestamp="${escXmlAttr(input.generatedAt, secrets)}" time="${timeAttr}">`,
    '    <properties>',
    `      <property name="ttcn3_pass" value="${summary.counts.pass}"/>`,
    `      <property name="ttcn3_fail" value="${summary.counts.fail}"/>`,
    `      <property name="ttcn3_inconc" value="${summary.counts.inconc}"/>`,
    `      <property name="ttcn3_error" value="${summary.counts.error}"/>`,
    `      <property name="ttcn3_none" value="${summary.counts.none}"/>`,
    `      <property name="confirmed_count" value="${summary.confirmed}"/>`,
    `      <property name="unconfirmed_count" value="${summary.unconfirmed_judgments}"/>`,
    ...(input.build ? [`      <property name="build" value="${escXmlAttr(input.build, secrets)}"/>`] : []),
    '    </properties>',
  ];
  for (const outcome of input.assembly.cases) {
    const verdict = caseVerdict(outcome);
    const disposition = caseDisposition(outcome);
    const anomalies = caseAnomalyClassification(outcome, input.notes);
    const primaryAnomaly = anomalies[0];
    const checkpoints = input.checkpoints?.[outcome.autoid] ?? [];
    const confirmed = outcome.status === 'accepted' && !caseHasModelJudgment(outcome, input);
    const epistemic = checkpoints.length > 0 || outcome.history.some((h) => h.qualifier?.epistemic === 'model_judgment') || outcome.closing === 'author_conflict' || outcome.closing === 'device_defect' || outcome.closing === 'unsupported' ? 'model_judgment' : 'verified';
    const caseTitle = input.originals[outcome.autoid]?.title ?? '';
    const displayName = caseTitle ? `${outcome.autoid} ${caseTitle}` : outcome.autoid;
    const { sentence: conclusion, compile_fault: fault }: Partial<RootCause> & { sentence: string } = outcome.status === 'accepted' ? { sentence: '' } : rootCause(input, outcome);
    const detailLines = [conclusion];
    const log = input.logs[outcome.autoid];
    if (log?.text) detailLines.push('', outputTail(log.text));
    else if (log?.withheld) detailLines.push('', log.withheld);
    const detailBody = detailLines.join('\n');
    lines.push(`    <testcase classname="${escXmlAttr(suiteName, secrets)}" name="${escXmlAttr(displayName, secrets)}" id="${escXmlAttr(outcome.autoid, secrets)}" time="0.000">`);
    lines.push('      <properties>');
    lines.push(`        <property name="ttcn3_verdict" value="${verdict}"/>`);
    lines.push(`        <property name="delivery_disposition" value="${disposition}"/>`);
    lines.push(`        <property name="epistemic_status" value="${epistemic}"/>`);
    lines.push(`        <property name="confirmation_status" value="${confirmed ? '已确认' : '未确认'}"/>`);
    if (fault) lines.push('        <property name="compile_fault" value="true"/>');
    if (checkpoints.length > 0) lines.push(`        <property name="model_checkpoints" value="${escXmlAttr(checkpoints.map((c) => c.expectation).join('；'), secrets)}"/>`);
    if (primaryAnomaly) {
      lines.push(`        <property name="ieee1044_anomaly_code" value="${primaryAnomaly.anomaly_code}"/>`);
      lines.push(`        <property name="attribution" value="${primaryAnomaly.attribution}"/>`);
    }
    lines.push('      </properties>');
    if (verdict === 'fail') {
      const failureType = primaryAnomaly?.anomaly_code ?? 'fail';
      lines.push(`      <failure type="${escXmlAttr(failureType, secrets)}" message="${escXmlAttr(conclusion, secrets)}">${cdataXml(detailBody, secrets)}</failure>`);
    } else if (verdict === 'error') {
      const errorType = primaryAnomaly?.anomaly_code ?? 'error';
      lines.push(`      <error type="${escXmlAttr(errorType, secrets)}" message="${escXmlAttr(conclusion, secrets)}">${cdataXml(detailBody, secrets)}</error>`);
    } else if (verdict === 'inconc' || verdict === 'none') {
      lines.push(`      <skipped type="${verdict}" message="${escXmlAttr(conclusion, secrets)}"/>`);
      if (detailBody.trim()) lines.push(`      <system-out>${cdataXml(detailBody, secrets)}</system-out>`);
    }
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>', '</testsuites>', '');
  return lines.join('\n');
}
export const failed = (row: ReturnRowRaw, blamed: ReadonlySet<string>): boolean => row.verdict !== 'pass' && (blamed.has(String(row.item)) || !unjudged(row));
