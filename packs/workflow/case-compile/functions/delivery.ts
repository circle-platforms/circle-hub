import { confirmedAddresses, executableParameterTexts, parameterConfirms, positionalSlot, replacementApplied, sameAddress } from './address-position.ts';
import { isRecord, failCall, inEnglish, localMinute, reportStatement } from './text.ts';
import { confirmedUnsupported, shownUnsupported, statedUnsupported } from './unsupported.ts';
import { movedText, type MovedCase } from './channels.ts';
import type { DeviceDefect } from './device-defect.ts';
import { STOPS } from './stop-words.ts';
import { placeIn, type QuotePlace } from './specification-quote.ts';
import { numberCheck, numberSaid, type NumberCheck } from './number-check.ts';
import type { DeliveryDisposition } from '../../../../contracts/generated/vocabulary.ts';
import { labelOf, isAttribution, isExitAction, isVerdict, type Attribution, type Verdict } from './generated/vocabulary.ts';
import { FIDELITY_MAX_EST_TOKENS } from './generated/skills/case-fidelity/fidelity-audit/render.ts';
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
/** What people call the source of the second quote of a conflict. */
const conflictSource = (conflict: AuthorConflict | undefined): '手册' | '规格书' => (conflict !== undefined && quotesSpecification(conflict.reference) ? '规格书' : '手册');

export const STATUS = { accepted: '交付', failed: '测试执行未通过', unsettled: labelOf('verdict', 'inconc'), unrun: '未执行测试' } as const;
export type Status = keyof typeof STATUS;

export interface NotExecuted { by: { item: string; step: number | null }; reason: string; next_action: string }
type ContextCheck = {
  checked: boolean; observed?: string; source: string;
  progress?: Array<{ item:string; row:number; command_sha256:string; started_sha256:string;
    sent_sha256?:string; executed_sha256?:string; restored_sha256?:string }>;
};
export interface JobRow { execution_contexts?: ContextCheck; report_check?: { mapped_verdict?: string; [key: string]: unknown }; reported_verdict?: string | null; qualifier?: { epistemic: string; marks: string[] }; accepted_as_fact?: boolean; missing_facts?: string[]; missing_fact?: string; next_action?: string; item: string; verdict: string; evidence?: { log?: string; sessions?: Record<string, string> }; audit?: RowAudit; not_executed?: NotExecuted }
export interface ExportedJob { job: string; verification_run: string; plan_run: string; items: string[]; sha256: string; ended: 'done' | 'unknown' | null; outcome: string; frozen: boolean; result: string | null; device_return: string | null; rows: JobRow[] | null;
  missing_facts?: Array<{ fact: string; next_action: string }>; member_missing_facts?: Array<{ fact: string; next_action: string }>; next_action?: string }
export function neverReachedBed(run: string, jobs: readonly ExportedJob[]): boolean {
  const own = jobs.filter((job) => job.verification_run === run);
  return own.length > 0 && own.every((job) => job.ended === 'done' && job.outcome === 'not_dispatched');
}
export interface Unsent { run: string; job: string; plan_run: string; sha256: string; items: string[]; missing_facts: Array<{ fact: string; next_action: string }>; member_missing_facts?: Array<{ fact: string; next_action: string }>; next_action?: string }
export function unsentOf(run: string, jobs: readonly ExportedJob[]): Unsent {
  const last = jobs.filter((job) => job.verification_run === run).at(-1)!;
  return { run, job: last.job, plan_run: last.plan_run, sha256: last.sha256, items: [...last.items], missing_facts: structuredClone(last.missing_facts ?? []), ...(last.member_missing_facts !== undefined ? { member_missing_facts: structuredClone(last.member_missing_facts) } : {}), ...(last.next_action ? { next_action: last.next_action } : {}) };
}
const reportFacts = (u: Unsent) => u.member_missing_facts ?? u.missing_facts;
export interface Dispatch { run: string; job: string; plan_run: string; sha256: string; items: string[]; rows: JobRow[] }
export interface Original { title: string; lines: Array<{ text: string; expected: string[] }> }

const SHA = /^[0-9a-f]{64}$/;
const RUN = /^run_[0-9a-z]{26}$/;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string' && v.length > 0);

const CHECK_JOBS = 'The maintainer checks the export of the jobs on the Hub; then read it again';
/** The writer of a plan is told why an earlier test execution is not there: download-run.ts keeps the English of a refusal for its brief. */
export function parseRunJobs(value: unknown, run: string): ExportedJob[] {
  if (!isRecord(value) || value.schema !== 'run-jobs@1' || value.run !== run || !Array.isArray(value.jobs)) failCall('temporarily_unavailable', `Hub 返回的测试执行信息不完整或不属于本次测试执行`, '请维护者检查 Hub 作业导出的结构和运行绑定后重试', inEnglish('What the Hub returned about the test executions is not complete, or it belongs to another run', CHECK_JOBS));
  return value.jobs.map((job) => {
    if (!isRecord(job) || typeof job.job !== 'string' || !RUN.test(String(job.verification_run)) || !RUN.test(String(job.plan_run)) || !strings(job.items) || !SHA.test(String(job.sha256)) || typeof job.frozen !== 'boolean' || typeof job.outcome !== 'string') failCall('temporarily_unavailable', `Hub 返回的测试执行信息不完整`, '请维护者检查 Hub 作业导出的结构和运行绑定后重试', inEnglish('What the Hub returned about a test execution is not complete', CHECK_JOBS));
    if (job.rows !== null && (!Array.isArray(job.rows) || job.rows.some((row) => !isRecord(row) || typeof row.item !== 'string' || typeof row.verdict !== 'string'))) failCall('temporarily_unavailable', `Hub 返回的测试用例结论不完整`, '请维护者检查 Hub 作业导出的结构和运行绑定后重试', inEnglish('What the Hub returned about the verdicts of the test cases is not complete', CHECK_JOBS));
    return job as unknown as ExportedJob;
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
    if (frozen) failCall('temporarily_unavailable', `测试执行状态未知，原因还没查清；下一步由用户联系管理员处理，再生成交付报告`, '请读取原作业的进展，取得完整且未冻结的逐条结果后重试');
    failCall('temporarily_unavailable', `尚未执行测试，或设备输出缺少逐条结论；--runs 请只选择已结束的测试执行`, '请读取原作业的进展，取得完整且未冻结的逐条结果后重试');
  }
  const rows = job.rows!;
  if (rows.length !== job.items.length || new Set(rows.map((r) => r.item)).size !== rows.length || rows.some((r) => !job.items.includes(r.item))) failCall('temporarily_unavailable', `设备输出中的结论没有覆盖本次测试执行的全部测试用例`, '请读取原作业的进展，取得完整且未冻结的逐条结果后重试');
  return { run, job: job.job, plan_run: job.plan_run, sha256: job.sha256, items: [...job.items], rows };
}

/** The texts of the note of a case that the report gives as its reason and its next step. */
const NOTE_TEXTS = ['judged', 'cause', 'remedy'] as const;
export type NoteText = (typeof NOTE_TEXTS)[number];
/** Those of them that the program wrote, from the records of the compile: the ones that are not the words of the analysis the note was made from. */
export const programTexts = (note: CaseNote, analysis?: CaseNote | null): NoteText[] => NOTE_TEXTS.filter((text) => note[text] !== undefined && note[text] !== analysis?.[text]);

export interface CaseOutcome { autoid: string; status: Status; history: Array<{ execution_contexts?: ContextCheck; report_check?: JobRow['report_check']; qualifier?: JobRow['qualifier']; accepted_as_fact?: boolean; missing_facts?: string[]; missing_fact?: string; next_action?: string; ordinal: number; run: string; job: string; verdict: string; reported_verdict?: string | null; log?: string; sessions?: Record<string, string>; audit?: RowAudit }>; not_executed?: Array<NotExecuted & { ordinal: number; run: string; job: string; plan_run: string }>; rounds?: number; /** Rounds of the case that ended without a run: an audit had sent its plans back, or no writer had left a new one. */ audit_rounds?: number; unwritten_rounds?: number; pending?: string[]; evidence_unverified?: true; unwritten?: true; /** Device runs under an earlier version of the pack, of a case that has not run since. */ ran_before?: number; /** The texts of its note that the program wrote. The others are a model's. */ claims_by_program?: NoteText[]; basis?: CaseBasis; closing?: Closing; missing?: MissingFact; conflict?: ClosedConflict; unsupported?: { statement: string }; /** What two runs of one plan have established against the device (device-defect.ts). */ defect?: DeviceDefect; ruling?: DefectRuling; /** What the device said in the last run of a case that has not run since the compile went on under a newer pack: a delivery does not hold that run. */ said_before?: string }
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

/** A workbook as it was executed, with those of its cases that did not pass there and have not run again since. */
export interface ExecutedWorkbook { file: string; sha256: string; run: string; job: string; plan_run: string; items: string[] }
/** For each of these cases the workbook it was executed in last. A case that never ran has none. `dispatches` is in the order of time. */
export function lastExecuted(items: readonly string[], dispatches: readonly Dispatch[]): ExecutedWorkbook[] {
  const found = new Map<string, ExecutedWorkbook>();
  for (const autoid of items) {
    const ran = dispatches.findLast((d) => d.rows.some((row) => row.item === autoid && row.not_executed === undefined)), held = ran && found.get(ran.run);
    if (held) held.items.push(autoid);
    else if (ran) found.set(ran.run, { file: `unsuccessful-${found.size + 1}.xlsx`, sha256: ran.sha256, run: ran.run, job: ran.job, plan_run: ran.plan_run, items: [autoid] });
  }
  return [...found.values()];
}

export function assemble(population: string[], dispatches: Dispatch[], options?: { combineDisjointPasses?: boolean }): Assembly {
  if (!population.length || new Set(population).size !== population.length) failCall('invalid_parameters', '测试用例清单为空或用例 ID 重复', '请提供同一文档范围内、互不重复的测试执行记录');
  if (new Set(dispatches.map((d) => d.run)).size !== dispatches.length) failCall('invalid_parameters', '--runs 中重复选择了同一次测试执行', '请提供同一文档范围内、互不重复的测试执行记录');
  for (const d of dispatches) for (const item of d.items) if (!population.includes(item)) failCall('invalid_parameters', `测试执行包含不在这份测试用例清单里的测试用例 ${item}`, '请提供同一文档范围内、互不重复的测试执行记录');
  const passedWhole = (d: Dispatch) => d.items.length > 0 && d.items.length === d.rows.length &&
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
    return { autoid, status: latest.verdict === 'fail' ? 'failed' as const : 'unsettled' as const, history, ...unexecuted, ...(latest.verdict === 'pass' ? { pending: ['最近一次正确的观察不在已执行测试的自动化用例 Excel 里，交付资格尚未验证；保留该观察，下一步把这些用例合成一份自动化用例 Excel 并做测试执行'] } : latest.missing_facts?.length ? { pending: ['设备输出的完整性前提尚未验证'] } : latest.missing_fact ? { pending: [latest.missing_fact] } : {}) };
  });
  const unpassed = cases.filter((c) => c.status === 'failed' || c.status === 'unsettled').map((c) => c.autoid);
  let unsuccessful: Assembly['unsuccessful'] = null;
  if (unpassed.length) {
    const sources: Record<string, { plan_run: string; run: string | null }> = {};
    for (const item of unpassed) sources[item] = dispatches.find((d) => d.run === cases.find((c) => c.autoid === item)!.history.at(-1)!.run)!;
    unsuccessful = { items: unpassed, sources };
  }
  const totals = { cases: cases.length, accepted: 0, failed: 0, unsettled: 0, unrun: 0 } as Assembly['totals'];
  for (const c of cases) totals[c.status]++;
  return { cases, pass, ...(passRuns ? { passRuns } : {}), unsuccessful, totals };
}

/** Counts are by original id. A plan with no dispatch, a runner pass and a confirmed observation are separate facts. */
export function deliveryEvidence(assembly: Assembly, compiled: Iterable<string>, workbooks: readonly Dispatch[]) {
  const originals = new Set(assembly.cases.map(c => c.autoid));
  const generated = new Set([...compiled].filter(id => originals.has(id)));
  const matching = new Map<string, Dispatch>();
  for (const book of workbooks) for (const item of book.items) {
    if (!originals.has(item) || matching.has(item)) failCall('invalid_parameters', '交付工作簿的原始编号重复或超出范围', '逐份核对测试执行的工作簿');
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
export const CLOSING = { authoring_failure: '所记录的验证尚未通过', device_defect: '声明与设备行为冲突（待仲裁）', missing_fact: '缺少 Hub 点名的事实（待补齐）', author_conflict: '测试用例与手册或规格书冲突（待作者或用户裁定）', unsupported: '设备不支持，手册或规格书也这样写明', ruled_defect: STOPS.defect_ruled } as const;
export type Closing = keyof typeof CLOSING;
/** The closing of a conflict as 3.40 and the versions before it wrote it into the state of a compile, when only the manual could be quoted. */
export const CONFLICT_CLOSING_BEFORE = '测试步骤与手册冲突（待作者或用户裁定）';
/** The closing of an unsupported case as the versions before 3.42.1 wrote it, when only the recomposition could mark one. */
export const UNSUPPORTED_CLOSING_BEFORE = '规格书写明不支持，设备输出与此一致（待用户裁定）';
/** Whether a case is left out because it is not supported, by the words of its state. */
export const leftAsUnsupported = (excluded: string | undefined): boolean => excluded === CLOSING.unsupported || excluded === UNSUPPORTED_CLOSING_BEFORE;
/** Whether a case is left out for a conflict, by the words of its state. */
export const leftForConflict = (excluded: string | undefined): boolean => excluded === CLOSING.author_conflict || excluded === CONFLICT_CLOSING_BEFORE;

export const droppedPass = (outcome: CaseOutcome): RowAudit | undefined => (outcome.status === 'unsettled' ? outcome.history.at(-1)?.audit : undefined);
export const reworked = (outcome: CaseOutcome): boolean => outcome.status === 'failed' || droppedPass(outcome) !== undefined;

/** What the user has ruled of the failure of a case: it is a defect of the device (CLOSING.ruled_defect). `words` are the user's own, as scope.md had them when the case was left out. */
export interface DefectRuling { words: string[] }
/** The defects the pipeline has established, by case, for the cases it left out for one. */
export type Defects = Readonly<Record<string, DeviceDefect>>;
/** What of such a defect is not in the words of its sources as this delivery has read them. `deviceTexts`: the output of the last run; absent for a run that this delivery does not hold. */
function defectProblems(autoid: string, { answer, source }: DeviceDefect, ground: DeliveryGround | undefined, deviceTexts?: readonly string[]): string[] {
  const unread = source.reference !== undefined && !ground?.statements.has(source.reference), said = source.from === 'author' ? ground?.authored[autoid] ?? [] : source.from === 'host' ? deviceTexts ?? [source.words] : [ground?.statements.get(source.reference ?? '') ?? ''];
  const wrong = [...(deviceTexts === undefined || deviceTexts.some((text) => deviceQuoteMatches(text, answer)) ? [] : ['设备输出引文与最近一次测试执行记录不一致']), ...(said.some((text) => deviceQuoteMatches(text, source.words)) ? [] : [unread ? '没有读到预期的出处，引文尚未检查' : '预期的出处引文与原文不一致'])];
  return wrong.length ? [`用例 ${autoid} 拟判设备的问题，但${wrong.join('、')}，该缺陷候选未经确认`] : [];
}

/**
 * `records` holds, by case, the recomposition record of the plan run that wrote the case last: the registered mark of a case the specification says
 * is unsupported is read from it (unsupported.ts), and the device confirms it only through the registered data named there.
 * `left` holds the cases the compile has left out, each with its rounds that ended without a run: they use up its rounds as the versions that ran do, and nobody goes on
 * writing it. So does a round in which a plan ran once more as it was, which is no further version: `device_rounds` counts them all.
 */
export function closeFailed(cases: CaseOutcome[], notes: Notes, rounds: Record<string, number>, authored: Record<string, string[]>, deviceTexts: Record<string, string[]>, ground?: DeliveryGround, records?: ReadonlyMap<string, unknown>, syntaxRejected?: ReadonlyMap<string, boolean>, left: ReadonlyMap<string, Pick<CaseOutcome, 'audit_rounds' | 'unwritten_rounds'> & { device_rounds?: number }> = new Map(), defects: Defects = {}, rulings: Readonly<Record<string, DefectRuling>> = {}): { cases: CaseOutcome[]; problems: string[] } {
  const plain = (text: string) => text.replace(/\r/g, '');
  const closed = cases.map((outcome): CaseOutcome => {
    const problems: string[] = [];
    const evaluate = (): CaseOutcome => {
      const ruling = outcome.status === 'failed' || outcome.status === 'unsettled' ? rulings[outcome.autoid] : undefined;
      if (ruling) { const { pending: _pending, ...known } = outcome; return { ...known, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'ruled_defect' as const, ruling }; }
      const note = notes.cases[outcome.autoid];
      // The manual or a specification and the device say so, each in its own words.
      if (outcome.status === 'failed' && shownUnsupported(note) && !authorConflictProblems(outcome.autoid, note.author_conflict, ground).length && (deviceTexts[outcome.autoid] ?? []).some((text) => deviceQuoteMatches(text, note.evidence))) {
        return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'unsupported' as const, unsupported: { statement: note.author_conflict.manual }, conflict: closedConflict(note.author_conflict, ground!) };
      }
      const cause = notes.cases[outcome.autoid]?.attribution, conflict = cause === undefined || cause === 'author_input' ? notes.cases[outcome.autoid]?.author_conflict : undefined; // beside another cause, or one that is not settled, it is not why the case failed
      if (conflict && (outcome.status === 'failed' || outcome.status === 'unsettled')) {
        const wrong = authorConflictProblems(outcome.autoid, conflict, ground);
        if (wrong.length) { problems.push(...wrong); return outcome; }
        return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'author_conflict' as const, conflict: closedConflict(conflict, ground!) };
      }
      const defect = outcome.status === 'failed' ? defects[outcome.autoid] : undefined, unproved = defect ? defectProblems(outcome.autoid, defect, ground, deviceTexts[outcome.autoid] ?? []) : [];
      if (unproved.length) { problems.push(...unproved); return outcome; }
      if (defect) return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'device_defect' as const, defect };
      const record = records?.get(outcome.autoid), last = outcome.history.at(-1);
      if (record !== undefined && outcome.status === 'failed' && last && confirmedUnsupported({ record, verdict: last.verdict, ran: true, note: notes.cases[outcome.autoid], deviceTexts: deviceTexts[outcome.autoid] ?? [], syntaxRejected: syntaxRejected?.get(outcome.autoid) })) {
        return { ...outcome, ...(rounds[outcome.autoid] === undefined ? {} : { rounds: rounds[outcome.autoid] }), closing: 'unsupported' as const, unsupported: { statement: statedUnsupported(record) } };
      }
      if (!reworked(outcome)) return outcome;
      const used = rounds[outcome.autoid] ?? 0, isOut = left.has(outcome.autoid), { device_rounds: ran = 0, ...without } = left.get(outcome.autoid) ?? {};
      const candidate = notes.cases[outcome.autoid]?.defect_candidate;
      if (candidate) {
        const wrong: string[] = [];
        if (!(authored[outcome.autoid] ?? []).some((text) => plain(text).includes(plain(candidate.expected)))) wrong.push('预期结果引文与测试用例原句不一致');
        if (!(deviceTexts[outcome.autoid] ?? []).some((text) => deviceQuoteMatches(text, candidate.actual))) wrong.push('设备输出引文与最近一次测试执行记录不一致');
        if (!wrong.length) return { ...outcome, rounds: used, closing: 'device_defect' as const };
        problems.push(`用例 ${outcome.autoid} 拟判设备的问题，但模型提交的${wrong.join('、')}，该缺陷候选未经确认`);
        return outcome;
      }
      if (Math.max(used, ran) + (without.audit_rounds ?? 0) + (without.unwritten_rounds ?? 0) >= MAX_ROUNDS) return { ...outcome, rounds: used, ...without, closing: 'authoring_failure' as const };
      const dropped = droppedPass(outcome);
      if (dropped) {
        problems.push(`用例 ${outcome.autoid} 最近一次测试执行状态未知，设备输出有执行失败原话“${dropped.line.length > 160 ? `${dropped.line.slice(0, 160)}…` : dropped.line}”，自动化用例没有检查这一行。下一步由编写模型检查这行设备输出，或改用不会执行失败的观察，改好自动化用例再一起做测试执行。已验证 ${used} 份不同自动化用例，最多 ${MAX_ROUNDS} 份；同一份自动化用例重新验证不增加内容份数`)
        return outcome;
      }
      problems.push(`已记录 ${used} 份不同内容的验证尚未通过，缺少可验证的原因归属${isOut ? '' : `；该条仍可在最多 ${MAX_ROUNDS} 份内容的既有预算内继续编写`}。模型自报的测试环境缺口或预置条件保持未确认，不以重复提交充当新证据`);
      return outcome;
    };
    const evaluated = evaluate();
    return problems.length ? { ...evaluated, closing: undefined, pending: [...(evaluated.pending ?? []), ...problems] } : evaluated;
  });
  return { cases: closed, problems: [] };
}

export function closeUnrun(cases: CaseOutcome[], facts: Record<string, MissingFact>, notes?: Notes, ground?: DeliveryGround, unwritten?: ReadonlySet<string>, defects: Defects = {}, rulings: Readonly<Record<string, DefectRuling>> = {}, unsupported: ReadonlySet<string> = new Set()): { cases: CaseOutcome[]; problems: string[] } {
  const closed = cases.map((outcome): CaseOutcome => {
    if (outcome.status !== 'unrun') return outcome;
    const ruling = rulings[outcome.autoid];
    if (ruling) return { ...outcome, closing: 'ruled_defect', ruling };
    const fact = facts[outcome.autoid];
    if (fact) return { ...outcome, closing: fact.kind === 'data_gap' ? 'missing_fact' : 'authoring_failure', missing: fact };
    const conflict = notes?.cases[outcome.autoid]?.author_conflict;
    if (conflict) {
      const wrong = authorConflictProblems(outcome.autoid, conflict, ground);
      if (!wrong.length) return { ...outcome, ...(unsupported.has(outcome.autoid) ? { closing: 'unsupported' as const, unsupported: { statement: conflict.manual } } : { closing: 'author_conflict' as const }), conflict: closedConflict(conflict, ground!) };
      // A case the pipeline left out has nothing more to hand in: a claim that no longer holds takes the closing from it and does not hold the delivery back.
      if (!unwritten?.has(outcome.autoid)) return { ...outcome, pending: wrong };
    }
    const defect = defects[outcome.autoid];
    if (defect && !defectProblems(outcome.autoid, defect, ground).length) return { ...outcome, closing: 'device_defect', defect };
    const unexecuted = outcome.not_executed?.at(-1);
    if (unexecuted) return { ...outcome, pending: [`${unexecuted.reason}；${unexecuted.next_action}`] };
    // A case the pipeline stopped and left out before a plan of it was accepted has nothing at the Hub to close it with. It is delivered as
    // not written, with the pipeline's own record of the reason, and does not hold the delivery back (decision 237: the first real compile
    // that ended with such a case, 2026-12-11, wrote its two verified cases and then stopped as incomplete, its booking kept).
    if (unwritten?.has(outcome.autoid)) return { ...outcome, unwritten: true };
    return { ...outcome, pending: ['没有取得可核验的计划结论或具名缺失事实出口'] };
  });
  return { cases: closed, problems: [] };
}

const MISSING_SHOWN = 240;
export function closingLine(outcome: CaseOutcome): string | null {
  if (outcome.closing === 'authoring_failure' && outcome.missing?.kind === 'repair_exhausted') {
    const readable = publicWords(outcome.missing.missing);
    const said = readable.length > MISSING_SHOWN ? `${readable.slice(0, MISSING_SHOWN)}…` : readable;
    return `${CLOSING.authoring_failure}：它的计划已交给 Hub，修正轮次用完也没有被脚本合并接受${said ? `（Hub 检查结果摘要：${said}）` : ''}，未执行测试；结论仅限本运行记录的内容和验证次数，不能据此确认原因在编写模型。下面“怎么判断的”是模型自述，不是定下结论的依据。`;
  }
  if (outcome.closing === 'authoring_failure') {
    const dropped = outcome.history.filter((h) => h.audit).length;
    return `${CLOSING.authoring_failure}：已验证 ${outcome.rounds} 份不同内容，所记录的验证均未通过${dropped ? `（其中 ${dropped} 次测试执行执行器报通过，通过复核改记无判定，按规则算未通过）` : ''}，未取得已验证的缺陷候选；结论仅限这些尝试，原因仍待归属；下面“怎么判断的”是模型自述，不是定下结论的依据。`;
  }
  if (outcome.closing === 'device_defect' && outcome.defect) return `${CLOSING.device_defect}：同一份自动化用例测试执行两次得到同样的回答，和有出处的预期不符。预期的出处和设备的回答已逐字检查（见下），是不是产品缺陷由用户裁定，裁定前不再为它测试执行。`;
  if (outcome.closing === 'device_defect') return `${CLOSING.device_defect}：作者预期结果原文和设备原话已逐字检查，只形成待仲裁的缺陷候选，不是已确认的产品缺陷。`;
  if (outcome.closing === 'author_conflict') {
    const ran = outcome.history.length ? `它已测试执行 ${outcome.history.length} 次${outcome.rounds === undefined ? '' : `（已验证 ${outcome.rounds} 份不同内容）`}` : outcome.ran_before ? `它在换编译包以前测试执行过 ${outcome.ran_before} 次，换包以后没有再测试执行` : '它未执行测试';
    const source = conflictSource(outcome.conflict);
    return `${CLOSING.author_conflict}：模型判断${source === '规格书' ? '测试用例的要求和这次编译绑定的规格书不一致' : '作者的步骤要的取值或写法，在产品自己的手册说明里被排除了'}。作者原句和${source}原句已逐字检查（见下），工具只检查了这两段原文确实存在，没有检查它们是否真的对不上，也没有判谁对：是按${source}改${source === '规格书' ? '测试用例' : '作者的步骤'}，还是作者就要照原样测，由作者或用户裁定。${ran}，${source === '规格书' ? '这次' : '裁定前'}不再为它测试执行，也不为凑满 ${MAX_ROUNDS} 轮再测试执行一次。下面“怎么判断的”是模型自述，不是裁定。`;
  }
  if (outcome.closing === 'unsupported') return `${CLOSING.unsupported}：重组时记下规格书写明这项功能不支持，这条测试用例照常写好并测试执行了 ${outcome.history.length} 次，失败分析判断设备明确拒绝，设备原话已逐字检查（见下）。不再为它返工，也不为凑满 ${MAX_ROUNDS} 轮再测试执行一次。这是模型的判断，不是裁定。`;
  if (outcome.closing === 'missing_fact' && outcome.missing) {
    const readable = publicWords(outcome.missing.missing);
    const said = readable.length > MISSING_SHOWN ? `${readable.slice(0, MISSING_SHOWN)}…` : readable;
    return `${CLOSING.missing_fact}：它的计划已交给 Hub，Hub 判它缺少事实并点名了补证请求${said ? `（Hub 检查结果摘要：${said}）` : ''}；补齐前不生成自动化用例 Excel、不做测试执行。下面“怎么判断的”是模型自述。`;
  }
  return null;
}

const SETTLED_VERDICT = { none: false, pass: true, inconc: false, fail: true, error: false } as const satisfies Record<Verdict, boolean>;
export const terminalLabel = (verdict: string): string => labelOf('verdict', isVerdict(verdict) ? verdict : 'inconc');
function observation(h: CaseOutcome['history'][number]): string {
  const verdict = h.report_check?.mapped_verdict ?? h.reported_verdict ?? h.verdict;
  if (h.execution_contexts?.progress) {
    const last = h.execution_contexts.progress.at(-1);
    if (!last) return '没有这条用例的受管步骤记录，没有得出结论';
    const stage = last.sent_sha256
      ? (last.restored_sha256 ? '命令已发出，已核对会话恢复' : '命令已发出，缺会话恢复记录')
      : (last.restored_sha256 ? '已核对会话恢复，是否发出命令尚未核实' : '已开始，是否发出命令尚未核实');
    return '工作簿第 ' + last.row + ' 行' + stage + '，缺完整回执，没有得出结论';
  }
  if (isVerdict(h.verdict) && SETTLED_VERDICT[h.verdict]) return h.verdict === verdict ? terminalLabel(verdict)
    : '执行器报' + terminalLabel(verdict) + '，独立验证' + terminalLabel(h.verdict);
  return verdict === 'pass' ? '执行器报通过，这次结果没有被采用' : verdict === 'fail' ? '执行器报未通过，这次结果没有被采用' : h.verdict === 'error' ? '检查过程出错，没有得出结论' : h.verdict === 'none' ? '未执行，没有得出结论' : '没有得出结论';
}
export function timeline(outcome: CaseOutcome): string {
  const events = [
    ...outcome.history.map(h => ({ ordinal: h.ordinal, text: `第 ${h.ordinal} 次测试执行：${observation(h)}${h.audit ? `（设备输出有执行失败原话“${h.audit.line}”，自动化用例没有检查这一行）` : ''}` })),
    ...(outcome.not_executed ?? []).map(n => ({ ordinal: n.ordinal, text: `第 ${n.ordinal} 次未执行：${publicWords(n.reason)}` })),
  ].sort((a, b) => a.ordinal - b.ordinal);
  if (!events.length) return outcome.ran_before ? `换编译包以前测试执行过 ${outcome.ran_before} 次，换包以后没有再测试执行。` : '未做测试执行。';
  return events.map(event => event.text).join('；') + '。';
}

export interface OutOfScopeCase { autoid: string; title: string }
export interface ScopeSummary { words: string; cases: string[]; outOfScope: OutOfScopeCase[]; totalCases: number }

export interface ModelCheckpoint { expectation: string; literal?: string; count?: number; number?: NumberCheck; rationale: string }
export function modelCheckpointsOf(result: unknown, id: string): ModelCheckpoint[] {
  if (!isRecord(result) || !isRecord(result.partitions)) return [];
  const found = new Map<string, ModelCheckpoint>();
  for (const entries of Object.values(result.partitions)) for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isRecord(entry) || entry.item !== id || !Array.isArray(entry.requirements)) continue;
    for (const requirement of entry.requirements) {
      if (!isRecord(requirement) || requirement.requirement !== 'expected_grounded' || !Array.isArray(requirement.claims)) continue;
      for (const claim of requirement.claims) {
        const data = isRecord(claim) && isRecord(claim.statement) && claim.statement.verdict === 'pass' && isRecord(claim.statement.data) ? claim.statement.data : null;
        if (!data) continue;
        for (const row of [...(Array.isArray(data.model_criteria) ? data.model_criteria : []), ...(Array.isArray(data.model_expectations) ? data.model_expectations : [])]) {
          if (!isRecord(row) || row.op === 'not_found' || !isRecord(row.quote) || typeof row.quote.text !== 'string' || typeof row.rationale !== 'string') continue;
          const literal = typeof row.literal === 'string' ? row.literal : typeof row.text === 'string' ? row.text : undefined;
          const number = numberCheck({ op: String(row.operator ?? row.op), min: Number(row.min), max: Number(row.max) });
          const checkpoint: ModelCheckpoint = { expectation: row.quote.text, ...(literal !== undefined ? { literal } : {}), ...(typeof row.count === 'number' && Number.isSafeInteger(row.count) ? { count: row.count } : {}), ...(number ? { number } : {}), rationale: row.rationale };
          found.set(JSON.stringify(checkpoint), checkpoint);
        }
      }
    }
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
export interface PlanDisclosures { unmet: string[]; replacements: Array<{ case: string; bed: string }>; claims: Array<{ case: string; bed: string }> }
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
  return { unmet, replacements, claims };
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
/** Who judged the command checks and the scenario audits of the compile: what its open record says (no field means Plumb). */
export type JudgeMode = 'plumb' | 'jev' | 'model';
export const JUDGE_LINES: Record<JudgeMode, string> = {
  plumb: '判断方式：Plumb',
  jev: '判断方式：Jev（TypeSafe 的线上判断服务；测试用例的步骤、写出的命令和手册片段发给了 TypeSafe；结论是模型的判断，未经确认，逐条进复核）',
  model: '判断方式：通用大模型（不经 Plumb；命令验证只做命令树的程序检查，场景保真由独立盲审判断）',
};
/** Who judged whether a plan keeps what its author asked for: the judge the compile was opened with, or the independent blind audit. A step the judge decided carries its record in the plan. */
export type FidelityJudges = Record<string, 'judge' | 'blind'>;
export function fidelityJudgeOf(submission: unknown, id: string): 'judge' | 'blind' | null {
  const entry = isRecord(submission) && Array.isArray(submission.items) ? submission.items.find((row) => isRecord(row) && row.item === id) : undefined;
  const plan = isRecord(entry) && isRecord(entry.slots) && Array.isArray(entry.slots.plan) ? entry.slots.plan[0] : undefined;
  const steps = isRecord(plan) && isRecord(plan.data) && isRecord(plan.data.fidelity) && Array.isArray(plan.data.fidelity.steps) ? plan.data.fidelity.steps.filter(isRecord) : [];
  return steps.length === 0 ? null : steps.every((step) => isRecord(step.model_judgment)) ? 'judge' : 'blind';
}
/** The line of a report that says who judged. A compile opened with a judge gives it only the cases it can take, so how many it did judge is counted from the plans and not taken from how the compile was opened. */
export function judgeLine(mode: JudgeMode, judges: FidelityJudges = {}): string {
  const by = Object.values(judges), blind = by.filter((who) => who === 'blind').length;
  if (mode === 'model' || blind === 0) return JUDGE_LINES[mode];
  const name = mode === 'plumb' ? 'Plumb' : 'Jev', own = by.length - blind;
  const share = `场景保真（自动化用例测的是不是作者要测的）：${own ? `${own} 条由 ${name} 判断，${blind} 条` : `${blind} 条全部`}由独立盲审（通用大模型）判断${mode === 'plumb' ? `。Plumb 只收题面不超过 ${FIDELITY_MAX_EST_TOKENS} token 的用例，超过的和它拿不准的都交盲审` : ''}`;
  return mode === 'plumb' ? `判断方式：命令验证由 Plumb 判断。${share}` : `${JUDGE_LINES[mode]}。${share}`;
}
export function openedJudge(record: unknown): JudgeMode {
  if (!isRecord(record) || record.schema !== 'open-compile@1') failCall('invalid_parameters', '--open 不是 open-compile.ts 写的创建运行记录（没有 schema open-compile@1）', '--open 写这一轮用的 open-compile.json（pipeline.json 的 open），不手改');
  if (record.judge === undefined) return 'plumb';
  if (record.judge === 'jev' || record.judge === 'model') return record.judge;
  return failCall('invalid_parameters', `--open 里的判断方式 ${JSON.stringify(record.judge).slice(0, 40)} 不认识（应当是 jev 或 model，没有这一项就是 plumb）`, '--open 写 open-compile.ts 写的文件，不手改');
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
  fidelityJudges?: FidelityJudges;
  assembly: Assembly; notes: Notes; originals: Record<string, Original>; excluded: string[];
  artifacts?: string[];
  /** executed: in place of one workbook of all cases that did not pass, those they were executed in last. A managed workbook is never put together from parts. */
  files: { pass: { sha256: string } | null; unsuccessful: { sha256: string } | null; executed?: ExecutedWorkbook[] };
  logs: Record<string, { reference: string; job: string; text: string | null; withheld?: string }>;
  passAudit?: { markers: number | null; read: number; downgraded: number; wordless: number };
  placedLast?: { pass: MovedCase[]; unsuccessful: MovedCase[] };
  scope?: ScopeSummary;
  userRulings?:Record<string,Array<{source:string;target:string;ruling:string}>>;
  unsent?: Unsent[];
  checkpoints?: Record<string, ModelCheckpoint[]>;
  rewrites?: Record<string, AuthorRewrite[]>;
  replacements?: Record<string, Array<{ case: string; bed: string }>>;
  claims?: Record<string, Array<{ case: string; bed: string }>>;
  /** The accounts of the author whose password the executor put in (loginsOfEnvironment). */
  logins?: Record<string, string[]>;
  /** For a delivered case: the analyses of earlier rounds that laid a failure on the device. */
  suspected?: Record<string, Array<{ round?: number; judged: string }>>;
  unmet?: Record<string, string[]>;
  clarificationBatch?: ClarificationBatch;
  repeats?: Repeats;
  /**
   * The lines of the head that say how case.xlsx was made when it is put together from several executed workbooks (the final step of a compile cut into
   * scopes, compositionLines of scope-delivery.ts). They stand in place of the line of a workbook that ran as a whole, which would be untrue of the merged file.
   */
  composedHead?: string[];
}
const title = (input: ReportInput, autoid: string) => input.originals[autoid]?.title || '标题未知';
export function closingCounts(cases: CaseOutcome[]): string {
  return cases.filter((outcome) => outcome.closing).map((outcome) => `测试用例 ${outcome.autoid}，原因${reasonOf(outcome)}。`).join('');
}
const reasonOf = (outcome: CaseOutcome): string => {
  if(outcome.closing==='author_conflict')return labelOf('attribution','author_input');
  if(outcome.closing==='unsupported')return outcome.conflict?'设备不支持':'规格书写明不支持';
  if(outcome.defect||outcome.closing==='ruled_defect')return labelOf('attribution','target_side');
  const codes: unknown[] = [...(outcome.basis?.attributions ?? []), ...(outcome.missing?.attributions ?? [])];
  if (!codes.length) codes.push('unattributed');
  return [...new Set(codes)].filter(isAttribution).map(code => labelOf('attribution', code)).join('、');
};
function recordedNext(outcome: CaseOutcome): string[] {
  const exits = [...(outcome.basis?.gaps ?? []).map(gap => gap.exit), outcome.missing?.exit, ...(outcome.missing?.gaps ?? []).map(gap => gap.exit)];
  const texts = exits.flatMap(exit => {
    if (!isRecord(exit) || !isExitAction(exit.action) || typeof exit.due !== 'string' || !Number.isFinite(Date.parse(exit.due)) || !isRecord(exit.audience)) return [];
    if (exit.action === 'request' ? typeof exit.request_kind !== 'string' || !exit.request_kind.trim() || exit.audience.hub === true : exit.audience.hub !== true || exit.request_kind !== undefined) return [];
    const who = exit.audience.hub === true ? 'Hub' : typeof exit.audience.user === 'string' && exit.audience.user.trim() ? exit.request_kind === 'disposition' ? '测试环境管理员' : '用户' : isRecord(exit.audience.external) && typeof exit.audience.external.identity === 'string' && typeof exit.audience.external.mapping === 'string' ? '指定的外部负责人' : null;
    return who ? [`由${who}${exit.action === 'request' ? '处理具名请求' : labelOf('exit_action', exit.action)}，期限 ${localMinute(new Date(exit.due))}`] : [];
  });
  return [...new Set(texts)];
}
const checkpointNote = (input: ReportInput, outcome: CaseOutcome): string => {
  const count = input.checkpoints?.[outcome.autoid]?.length ?? 0;
  return count ? `其中 ${count} 项预期结果在测试用例中没有给出具体取值，检查点由模型拟定，未经独立复核；测试执行的结果只说明这些检查点是否命中（逐项见交付报告）。` : '';
};
export function caseConclusion(input: ReportInput, outcome: CaseOutcome, detail: 'full' | 'cause' = 'full'): string {
  const { what, why, next } = caseParts(input, outcome);
  const said = `测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}：${what}。${why ? `${why}。` : ''}`;
  return detail === 'cause' ? said : `${said}${next ? `下一步：${next}。` : ''}${checkpointNote(input, outcome)}`;
}
const shown = ({ literal, count, number }: ModelCheckpoint): string => {
  if (literal === undefined) return '两次捕获的设备输出相互比较';
  const text = `“${publicWords(literal)}”`;
  return number ? numberSaid(number, text) : `${text}${count === undefined ? '' : `出现 ${count} 次`}`;
};
const CHECKPOINT_HEAD = '模型拟定的检查点：测试用例的这些预期结果没有给出具体取值，检查点由模型拟定，是模型的判断，未经独立复核；测试执行的结果只说明这些检查点是否命中，不说明预期结果已被确认。';
const checkpointItems = (input: ReportInput, outcome: CaseOutcome): string[] => (input.checkpoints?.[outcome.autoid] ?? []).map((checkpoint) => `- 预期结果“${publicWords(checkpoint.expectation)}”：检查点${shown(checkpoint)}。模型的理由：${publicWords(checkpoint.rationale)}`);
const REWRITE_HEAD = '模型改写的步骤：测试用例的这些步骤，自动化用例没有照原句写，用例重组或脚本编写时由模型改了取值或写法，是模型的决定，未经作者确认；测试执行的结果只说明改写后的步骤，不说明原句的要求已被验证。';
const SUSPECTED_HEAD = '这些测试用例最后测试执行通过，但较早的测试执行没有通过，当时的失败分析怀疑设备有问题（模型的判断，未经确认）。请作者确认：最后的自动化用例是否仍测到原来要测的内容，怀疑的设备问题是否另外处理。';
const UNMET_HEAD = '这些预置条件在测试环境里找不到来源核实，编写时没有因此挡住用例；这些用例测试执行的结果，都是在没有核实这些预置条件的情况下得到的。';
const bareSentence = (sentence: string): string => publicWords(sentence).replace(/[。.]+$/u, '');
const rewriteItems = (input: ReportInput, outcome: CaseOutcome): string[] => [
  ...(input.rewrites?.[outcome.autoid] ?? []).map((rewrite) => `- 原句“${bareSentence(rewrite.original)}”${rewrite.rewritten ? `改写为“${bareSentence(rewrite.rewritten)}”` : '被改写'}。模型的理由：${publicWords(rewrite.reason)}`),
  ...(input.replacements?.[outcome.autoid] ?? []).map((row) => `- 作者写的地址 ${row.case} 换成测试环境的 ${row.bed}`),
  ...(input.logins?.[outcome.autoid] ?? []).map((account) => `- 作者写的账号 ${publicWords(account)} 的口令没有写入自动化用例：测试环境登记过账号的服务，由执行器登录`),
  ...(input.claims?.[outcome.autoid] ?? []).map((row) => `- 声明把作者地址 ${row.case} 换成 ${row.bed}，未核实该位置的实际换址`),
];
function rewriteLines(input: ReportInput, outcome: CaseOutcome): string[] {
  const items = rewriteItems(input, outcome);
  return items.length ? ['', REWRITE_HEAD, ...items] : [];
}
/** How many cases carry a step the model rewrote, and how many such steps there are in all. */
export function rewriteCounts(input: ReportInput): { cases: number; steps: number } {
  const counts = input.assembly.cases.map((outcome) => (input.rewrites?.[outcome.autoid]?.length ?? 0) + (input.replacements?.[outcome.autoid]?.length ?? 0) + (input.logins?.[outcome.autoid]?.length ?? 0)).filter((count) => count > 0);
  return { cases: counts.length, steps: counts.reduce((sum, count) => sum + count, 0) };
}
function checkpointLines(input: ReportInput, outcome: CaseOutcome): string[] {
  const items = checkpointItems(input, outcome);
  return items.length ? ['', CHECKPOINT_HEAD, ...items] : [];
}
const QUOTE_SHOWN = 120, CAUSE_SHOWN = 160;
const clip = (text: string, max: number): string => { const flat = text.replace(/\s+/gu, ' ').trim(); return flat.length > max ? `${flat.slice(0, max)}…` : flat; };
const UNATTRIBUTED = labelOf('attribution', 'unattributed');
/** Who gave a reason, as the report names it: the program, with what it recorded or checked, or a model, with its analysis. */
const PROGRAM_CHECK = '程序检查', MODEL_ANALYSIS = '模型的分析';
const byProgram = (outcome: CaseOutcome, text: NoteText): boolean => outcome.claims_by_program?.includes(text) === true;
/** What people call the source of an expected value. */
const defectSource = ({ source }: DeviceDefect): string => source.from === 'author' ? '测试用例' : source.from === 'manual' ? '手册' : source.from === 'host' ? `测试主机上“${publicWords(source.command ?? '')}”的输出` : `规格书${source.document === undefined ? '' : `“${source.document}”`}第 ${source.line} 行`;
const missingWords = ({ expected }: DeviceDefect): string => expected.map((word) => `“${publicWords(word)}”`).join('、');
function whyOf(input: ReportInput, outcome: CaseOutcome, missing: string[]): string {
  const label = reasonOf(outcome), named = label !== UNATTRIBUTED;
  const lacking = missing.length ? missing.map(publicWords).join('；') : '';
  const note = input.notes?.cases?.[outcome.autoid];
  const conflict = outcome.conflict ?? note?.author_conflict, candidate = note?.defect_candidate;
  const quoted = outcome.closing === 'author_conflict' && conflict ? `作者写“${clip(publicWords(conflict.author), QUOTE_SHOWN)}”，${conflictSource(conflict)}写“${clip(publicWords(conflict.manual), QUOTE_SHOWN)}”`
    : outcome.defect ? `${defectSource(outcome.defect)}写“${clip(publicWords(outcome.defect.source.words), QUOTE_SHOWN)}”，两次测试执行里命令“${clip(publicWords(outcome.defect.command), QUOTE_SHOWN)}”的回答都没有${missingWords(outcome.defect)}`
    : outcome.closing === 'device_defect' && candidate ? `预期结果“${clip(publicWords(candidate.expected), QUOTE_SHOWN)}”，设备实际输出“${clip(publicWords(candidate.actual), QUOTE_SHOWN)}”` : null;
  const output = outcome.said_before ?? (outcome.evidence_unverified ? undefined : note?.evidence), quote = (text: string): string => `“${clip(publicWords(text), QUOTE_SHOWN)}”`;
  if (outcome.closing === 'unsupported' && outcome.conflict) return [`原因：设备不支持。${conflictSource(outcome.conflict)}写${quote(outcome.conflict.manual)}`, ...(output ? [`设备输出${quote(output)}`] : [])].join('。');
  if (outcome.closing === 'unsupported') return `原因：重组时记下规格书写明这项功能不支持，失败分析判断设备明确拒绝${note?.evidence ? `，设备输出“${clip(publicWords(note.evidence), QUOTE_SHOWN)}”` : ''}${lacking ? `。缺少：${lacking}` : ''}`;
  if (quoted) return `原因${named ? `（${label}）` : ''}：${quoted}${lacking ? `。缺少：${lacking}` : ''}`;
  const said = !note || note.absent ? null : note.cause ? clip(publicWords(note.cause), CAUSE_SHOWN) : reportableProse(note.judged) ? clip(reportStatement(note.judged), CAUSE_SHOWN) : null;
  // The sentence is closed by what follows it: a full stop the model ended its analysis with is not kept, or two would stand there.
  const reason = said?.replace(/[。\s]+$/u, ''), by = note && byProgram(outcome, note.cause ? 'cause' : 'judged') ? PROGRAM_CHECK : MODEL_ANALYSIS;
  if (outcome.ruling) {
    return [`原因：${reason ?? label}`, ...(output ? [`设备输出${quote(output)}`] : []), `没有再重新编写，是照您说的：${outcome.ruling.words.map(quote).join('、')}`].join('。');
  }
  if (!reason) return `原因：${label}${lacking ? `，缺少：${lacking}` : ''}`;
  return named ? `原因：${label}${lacking ? `，缺少：${lacking}` : ''}。${by}：${reason}` : `原因（${by}）：${reason}${lacking ? `。缺少：${lacking}` : ''}`;
}
function caseParts(input: ReportInput, outcome: CaseOutcome): { what: string; why?: string; next?: string } {
  if (outcome.closing === 'ruled_defect' || outcome.closing === 'unsupported' && outcome.conflict) return { what: '没有通过', why: whyOf(input, outcome, []) };
  const exits = recordedNext(outcome);
  const observed = outcome.history.at(-1);
  const unsentFacts = (input.unsent ?? []).filter(u => u.items.includes(outcome.autoid)).flatMap(u => reportFacts(u));
  if (!outcome.closing && !outcome.history.length && unsentFacts.length) return { what: '没有发到设备，没有得出结论', why: `原因（${PROGRAM_CHECK}）：${[...new Set(unsentFacts.map(f => publicWords(f.fact)))].join('；')}`, next: [...new Set(unsentFacts.map(f => publicWords(f.next_action)))].join('；') };
  const unexecuted = outcome.not_executed?.at(-1);
  if (!outcome.closing && !outcome.history.length && unexecuted) return { what: '没有在设备上执行，没有得出结论', why: `原因（${PROGRAM_CHECK}）：${publicWords(unexecuted.reason)}`, next: publicWords(unexecuted.next_action) };
  if (outcome.unwritten && !outcome.closing && !outcome.history.length) return { what: outcome.ran_before ? `换编译包以前测试执行过 ${outcome.ran_before} 次，换包以后没有再测试执行` : '未执行测试', why: whyOf(input, outcome, []) };

  const sourceMissing = [...new Set([...(outcome.basis?.gaps ?? []).flatMap(gap => gap.missing ? [gap.missing] : []), ...(observed?.missing_facts?.length ? ['设备输出的完整性前提尚未验证'] : observed?.missing_fact ? [observed.missing_fact] : [])])];
  if (outcome.pending?.length) return { what: `${observed ? `测试执行 ${outcome.history.length} 次，最后一次${observation(observed)}` : '未执行测试'}，尚不能交付`, why: whyOf(input, outcome, [...new Set([...sourceMissing, ...outcome.pending])]), next: `${exits.length ? exits.join('；') : observed?.missing_facts?.length ? '由测试环境管理员补齐设备输出完整性所需事实后重评' : (observed?.next_action ? publicWords(observed.next_action) : undefined) ?? '由模型将本条计划交给 Hub 取得具名缺失事实；若测试用例与手册或规格书冲突，补齐两段逐字引文交用户裁定'}；可重入，不表示必须停止编写` };
  if (outcome.status === 'accepted') return { what: '测试执行通过' };
  const model = outcome.closing === 'author_conflict' || outcome.closing === 'device_defect' || outcome.closing === 'unsupported';
  const without = `${outcome.audit_rounds ? `；另有 ${outcome.audit_rounds} 轮写好的自动化用例没有通过独立审核，没有测试执行` : ''}${outcome.unwritten_rounds ? `；另有 ${outcome.unwritten_rounds} 轮没有写出新的自动化用例，没有测试执行` : ''}`;
  const versions = outcome.rounds === undefined || without ? '' : `、写过 ${outcome.rounds} 版自动化用例`;
  const attempts = !outcome.history.length ? `自动化用例没有通过脚本合并的检查${versions ? `（${versions.slice(1)}）` : ''}，未执行测试`
    : `测试执行 ${outcome.history.length} 次${versions}，${outcome.history.every((h) => h.verdict === 'fail') ? '都未通过' : '没有得到可采用的通过结论'}${without}`;
  const status = model || (outcome.closing === 'authoring_failure' && observed?.verdict === 'fail') ? '未确认' : outcome.closing === 'missing_fact' || outcome.status === 'unsettled' || outcome.status === 'unrun' ? '未知' : '未确认';
  const conclusion = outcome.closing === 'author_conflict' ? `测试用例与${conflictSource(outcome.conflict)}冲突` : outcome.closing === 'device_defect' ? '测试用例的预期结果与设备输出不一致' : outcome.closing === 'unsupported' ? '规格书写明这项功能不支持，设备输出与此一致' : outcome.closing === 'authoring_failure' ? attempts : outcome.closing === 'missing_fact' ? '缺少脚本编写所需的资料' : outcome.status === 'failed' ? '测试执行未通过' : '测试执行没有得出结论';
  const qualified = model ? '（模型的判断，未经确认）' : status === '未知' && outcome.closing && outcome.closing !== 'authoring_failure' ? (outcome.history.length ? '，没有得出结论' : '，未执行测试') : '';
  const ran = model && outcome.history.length ? `测试执行 ${outcome.history.length} 次，` : '';
  const next = outcome.closing==='author_conflict'&&input.userRulings?.[outcome.autoid]?.length ? '等作者裁定测试用例' : exits.length ? exits.join('；') : observed?.missing_facts?.length ? '由测试环境管理员补齐设备输出完整性所需事实后重评' : (observed?.next_action ? publicWords(observed.next_action) : undefined) ?? (model ? !outcome.history.length ? `由作者或用户根据已检查的测试用例与${conflictSource(outcome.conflict)}原句裁定` : outcome.closing === 'unsupported' ? '由用户对照规格书和设备输出裁定这条测试用例是否保留' : `由用户检查测试用例、${conflictSource(outcome.conflict)}和设备输出后裁定` : '尚缺具名出口材料，检查原运行的请求记录后重评；模型建议单列为未确认');
  return { what: `${ran}${conclusion}${qualified}`, why: whyOf(input, outcome, sourceMissing), next };
}

export function resultLine(input: ReportInput): string {
  const cases = input.assembly.totals?.cases ?? input.assembly.cases.length, succeeded = input.assembly.totals?.accepted ?? 0;
  const counts = `生成成功 ${succeeded} 条，失败 ${cases - succeeded} 条`;
  return input.scope
    ? `测试脑图共 ${input.scope.totalCases} 条测试用例，本次范围 ${cases} 条：${counts}；其余 ${input.scope.outOfScope.length} 条不在本次范围内。`
    : `测试脑图共 ${cases} 条测试用例：${counts}。`;
}
/** The line on the workbooks in which the cases that did not pass were executed last, where the delivery has them. */
function executedLine(input: ReportInput): string | null {
  const books = input.files.executed ?? [], never = (input.assembly.unsuccessful?.items.length ?? 0) - books.reduce((sum, book) => sum + book.items.length, 0);
  return books.length ? `未通过或没有得出结论的测试用例，各附最后一次测试执行用的自动化用例 Excel，内容和执行时一样：${books.map((book) => `${book.file}（测试用例 ${book.items.join('、')}）`).join('、')}。${never > 0 ? `另有 ${never} 条没有执行过，没有 Excel。` : ''}` : null;
}
function head(input: ReportInput): string[] {
  const { pass, passRuns, unsuccessful } = input.assembly;
  const passCount = passRuns ? new Set(passRuns.flatMap((d) => d.items)).size : (pass?.items.length ?? 0);
  const lines = [
    resultLine(input),
    ...(input.scope ? [`本次范围：${input.scope.words}`] : []),
    ...(input.judge ? [judgeLine(input.judge, input.fidelityJudges)] : []),
    ...(input.repeats ? [repeatsLine(input.name, input.repeats)] : []),
    ...(pass && input.files.pass ? input.composedHead ?? [passRuns && passRuns.length > 1 ? `共 ${passCount} 条测试用例。交付的 ${passRuns.length} 份工作簿逐份与测试执行的文件摘要一致。` : `自动化用例 Excel case.xlsx：${passCount} 条测试用例，这份 Excel 已测试执行，全部通过。`] : ['没有测试执行通过的自动化用例 Excel。']),
    unsuccessful && input.files.unsuccessful ? `自动化用例 Excel unsuccessful_cases.xlsx：${unsuccessful.items.length} 条未通过或没有得出结论的测试用例，各用最后一次写好的自动化用例；这些写法是否执行过见逐条记录，这份 Excel 未经测试执行。` : executedLine(input) ?? '没有其他自动化用例 Excel。',
  ];
  if (input.build) lines.push(`构建 ${input.build}。`);
  if (input.assembly.totals.accepted === 0 && input.assembly.totals.failed > 0) {
    const failedCases = input.assembly.cases.filter((c) => c.status === 'failed');
    const attrs = failedCases.map((c) => input.notes.cases[c.autoid]?.attribution).filter((a): a is Attribution => a !== undefined && isAttribution(a));
    const causes = [...new Set(failedCases.map((c) => input.notes.cases[c.autoid]?.cause?.trim() ?? '').filter(Boolean))];
    const sameAttr = attrs.length === failedCases.length && new Set(attrs).size === 1 ? attrs[0] : undefined;
    if (sameAttr) {
      const causeText = causes.length === 1 ? `（${clip(publicWords(causes[0]), CAUSE_SHOWN)}）` : '';
      lines.push(`本次 ${failedCases.length} 条失败的共同原因：${labelOf('attribution', sameAttr)}${causeText}。`);
    } else if (causes.length === 1) {
      lines.push(`本次 ${failedCases.length} 条失败的共同原因：${clip(publicWords(causes[0]), CAUSE_SHOWN)}。`);
    }
  }
  for (const u of input.unsent ?? []) lines.push(`另有一次测试执行没有发到设备，不算一次测试执行（涉及 ${u.items.length} 条测试用例）：${reportFacts(u).length ? [...new Set(reportFacts(u).map((m) => publicWords(m.fact)))].join('；') : '原因缺少可读取的记录'}。下一步：${reportFacts(u).length ? [...new Set(reportFacts(u).map((m) => publicWords(m.next_action)))].join('；') : publicWords(u.next_action ?? '联系测试环境管理员检查未发出的原因')}。`);
  for (const moved of [input.placedLast?.pass, input.placedLast?.unsuccessful]) if (moved?.length) lines.push(movedText(moved, new Map(moved.map((row) => [row.autoid, input.originals[row.autoid]?.title ?? ''] as const))).replace(/决定者程序。$/u, ''));
  const audit = input.passAudit;
  if (audit?.markers === null && input.assembly.cases.some(c => c.history.length)) lines.push('设备输出尚未复核，没有得出结论：执行器规则没有说明哪些设备输出表示执行失败。下一步由用户补齐执行器规则，再检查设备输出。');
  else if (audit?.downgraded || audit?.wordless) lines.push(`检查设备输出后，${audit.downgraded} 条测试用例的设备输出有执行失败原话、自动化用例没有检查到，没有得出结论；${audit.wordless} 条缺少设备输出，没有得出结论。下一步由编写模型补齐检查或由用户补齐设备输出。`);
  return lines;
}
/** Where the second quote of a conflict stands: the build of the manual, or the line of the specification with its heading, which is known of a quote that was checked. */
const sourcePlace = (input: ReportInput, conflict: ClosedConflict): string => {
  const at = conflict.specification;
  return at !== undefined ? `${at.document === undefined ? '' : `文件“${at.document}”`}第 ${at.line} 行，${at.heading === undefined ? '' : `在“${at.heading}”一节，`}` : quotesSpecification(conflict.reference) ? '' : `构建 ${input.build ?? '未知'}，`;
};
/** A finding against the device that two runs have confirmed, written so that it can be sent on: the command, what was expected and who says so, the answer, and what the program has compared. */
const defectLines = (defect: DeviceDefect, fence: (text: string) => string[]): string[] => ['', '**设备问题说明**，由程序检查两次测试执行的记录得出，可以转交；是不是产品缺陷由用户裁定。',
  '', `命令“${publicWords(defect.command)}”（发到 ${defect.on}）的回答里应有“${publicWords(defect.text)}”，实际没有${defect.expected.join() === defect.text ? '' : missingWords(defect)}。预期的出处，${defectSource(defect)}：`, ...fence(publicWords(defect.source.words)),
  '', '得到的回答，最近一次测试执行的记录原文：', ...fence(defect.answer),
  '', `检查过的事实：同一份自动化用例测试执行两次，这项检查都没有通过，回答除时间、端口、编号和计数以外相同；这次编译里有 ${defect.runs} 次测试执行${defect.host ? '留有测试主机的输出' : '读过这条命令的回答'}，都没有${missingWords(defect)}。`];
function section(input: ReportInput, outcome: CaseOutcome, level = '##'): string[] {
  const note = input.notes.cases[outcome.autoid];
  const prose = (text: string): string => (reportableProse(text) ? reportStatement(text) : '模型说明含内部引用，尚未形成供用户阅读的说明');
  const fence = (text: string) => ['```', text.replace(/```/g, '`​``'), '```'];
  const source = input.assembly.unsuccessful?.sources[outcome.autoid];
  const executed = source?.run ? outcome.history.find(h => h.run === source.run) : undefined;
  const unexecuted = source?.run ? outcome.not_executed?.find(n => n.run === source.run) : undefined;
  const candidate = note.defect_candidate;
  const conflict = outcome.conflict ?? note.author_conflict;
  const rulings=outcome.closing==='author_conflict'?input.userRulings?.[outcome.autoid]??[]:[];
  return [
    `${level} 测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}`,
    caseConclusion(input, outcome),
    ...checkpointLines(input, outcome),
    ...rewriteLines(input, outcome),
    '', `**发生了什么**：${timeline(outcome)}`,
    ...rulings.flatMap(row=>['','**用户已记录的决定（卡片原文）**',...(reportableProse(row.ruling)?fence(row.ruling):['决定原文含内部引用，完整内容见机器资料'])]),
    ...(input.files.unsuccessful && input.assembly.unsuccessful?.sources[outcome.autoid] ? ['', executed ? `这份 Excel 里这条的写法已在第 ${executed.ordinal} 次测试执行中执行。` : unexecuted ? `这份 Excel 采用的这份写法在第 ${unexecuted.ordinal} 次测试执行中没有在设备上执行${outcome.history.length ? '；上面的记录来自较早一次实际到设备的测试执行' : '，还没有设备输出'}。` : '这份 Excel 采用最后一次写好的自动化用例；这份写法尚未发到设备，上面的记录来自较早一次实际到设备的测试执行。'] : []),
    ...(input.unsent ?? []).filter((u) => outcome.history.length > 0 && u.items.includes(outcome.autoid)).flatMap((u) => ['', `另有一次测试执行没有发到设备，不算一次测试执行：${reportFacts(u).length ? [...new Set(reportFacts(u).map((m) => publicWords(m.fact)))].join('；') : '原因缺少可读取的记录'}。下一步：${reportFacts(u).length ? [...new Set(reportFacts(u).map((m) => publicWords(m.next_action)))].join('；') : publicWords(u.next_action ?? '联系测试环境管理员检查未发出的原因')}。`]),
    ...(note.judged ? ['', note.absent ? '尚未提供模型说明。' : `**怎么判断的**（${byProgram(outcome, 'judged') ? PROGRAM_CHECK : '模型的失败分析，未经确认'}）：${prose(note.judged)}`] : []),
    ...(outcome.missing?.missing ? ['', `**检查结果摘要**：${publicWords(outcome.missing.missing)}`] : []),
    ...(note.evidence && !outcome.history.length ? ['', '**模型给出的依据（没有设备输出，未检查）**。出处保留在机器资料中。'] : note.evidence ? ['', outcome.evidence_unverified ? '**模型提出的设备输出**，逐字检查未通过，不能作验证依据。' : '**证据，设备输出**，已按照规则检查设备输出。', ...fence(note.evidence)] : []),
    ...(outcome.said_before ? ['', '**证据，设备输出**，取自工作流更新以前最后一次测试执行的记录。', ...fence(outcome.said_before)] : []),
    ...(note.attribution ? ['', `模型给出的原因（未经确认）：${labelOf('attribution', note.attribution)}。`] : []),
    ...(outcome.defect ? defectLines(outcome.defect, fence) : []),
    ...(candidate ? ['', `模型提出的复现步骤（未确认） ${candidate.repro}`] : []),
    ...(candidate && !outcome.defect ? ['', outcome.closing === 'device_defect' ? '测试用例原句，已逐字检查' : '模型提出的测试用例原句，检查未通过', ...fence(candidate.expected), '', outcome.closing === 'device_defect' ? '设备输出，已逐字检查' : '模型提出的设备输出，检查未通过', ...fence(candidate.actual)] : []),
    ...(conflict ? ['', outcome.conflict ? '**证据，测试用例原句**，已按照规则检查原文。' : '**模型提出的测试用例原句**，未取得完整的逐字检查依据。', ...fence(conflict.author), '', outcome.conflict ? `**证据，${conflictSource(conflict)}原话**，${sourcePlace(input, conflict)}已按照规则检查原文。` : `**模型提出的${conflictSource(conflict)}原话**，${sourcePlace(input, conflict)}未取得完整的逐字检查依据。`, ...fence(conflict.manual)] : []),
    ...(outcome.unsupported && !outcome.conflict ? ['', '**重组时记下的规格书说明**（模型转述，未经检查）', ...(outcome.unsupported.statement ? fence(publicWords(outcome.unsupported.statement)) : ['没有写出原话'])] : []),
    ...(note.remedy && !note.absent ? ['', `**${byProgram(outcome, 'remedy') ? '' : '模型建议的'}下一步**：${prose(note.remedy)}`] : []),
  ];
}
const publicWords = (text: string): string => reportStatement(text).replace(/(?:run|usr|exe)_[a-z0-9]{26}\b|(?:src|rec):[a-f0-9]{64}|tree:[a-f0-9]{64}(?:\/[^\s，；。]+)?/gu, '（对应记录见机器资料）');
export const reportableProse = (text: string): boolean => !/(?:run|usr|exe)_[a-z0-9]{26}\b|(?:src|rec):[a-f0-9]{64}|tree:[a-f0-9]{64}/u.test(text);

export function closingHints(cases: CaseOutcome[], notes: Notes, unsent: readonly Unsent[] = []): Array<{ autoid: string; missing: string; next_action: string; legal_form: string }> {
  return cases.flatMap(outcome => {
    const note = notes.cases[outcome.autoid];
    const hints: Array<{ autoid: string; missing: string; next_action: string; legal_form: string }> = [];
    if (outcome.status === 'unrun' && !outcome.closing && !outcome.unwritten && !outcome.not_executed?.length && !unsent.some(u => u.items.includes(outcome.autoid) && reportFacts(u).length)) hints.push({ autoid: outcome.autoid, missing: '本条没有可验证的计划结论或 Hub 具名缺失事实，也没有通过逐字检查的作者冲突', next_action: '先将本条计划交 Hub 取得具名请求；若测试用例与手册或规格书冲突，按示例填写 author_conflict 后重跑', legal_form: JSON.stringify({ cases: { [outcome.autoid]: { judged: '供用户阅读的说明', remedy: '由谁补什么', author_conflict: { author: '<本条测试用例连续原句>', manual: '<同构建手册或规格书连续原句>', reference: '<锁定手册引用或规格书引用>' } } } }) });
    if (!outcome.history.length && note?.round !== undefined) hints.push({ autoid: outcome.autoid, missing: '本条没有到过设备，不能声明测试执行轮次', next_action: '删除本条的 round；保留作者冲突或先向 Hub 提交本条计划取得具名出口', legal_form: JSON.stringify({ judged: '未执行测试，说明已检查的事实', remedy: '由谁补什么' }) });
    // A conflict or a defect candidate that the model added and whose quotations are not word for word does not hold the
    // delivery back (decision 218; both real compiles that used up their three rounds, 2026-12-03, were stopped here and kept their
    // environment booked until somebody corrected a quotation). The case is not closed by that claim, and the report shows the claim as the
    // model's, not verified, which it did already. The same holds for a passage of the device output.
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
  const lines = [`# 交付报告 — ${input.name}`, `> 生成 ${input.generatedAt}`, '', ...head(input)];
  const succeeded = input.assembly.cases.filter((outcome) => outcome.status === 'accepted'), others = input.assembly.cases.filter((outcome) => outcome.status !== 'accepted');
  if (others.length) {
    lines.push('', `## 失败的用例（${others.length} 条）`);
    for (const outcome of others) lines.push('', ...section(input, outcome, '###'));
  }
  if (succeeded.length) {
    lines.push('', `## 生成成功的用例（${succeeded.length} 条）`, '');
    for (const outcome of succeeded) {
      const drafted = input.checkpoints?.[outcome.autoid]?.length ?? 0, rewritten = (input.rewrites?.[outcome.autoid]?.length ?? 0) + (input.replacements?.[outcome.autoid]?.length ?? 0) + (input.logins?.[outcome.autoid]?.length ?? 0);
      const marks = [...(drafted ? [`${drafted} 处模型拟定的检查点`] : []), ...(rewritten ? [`${rewritten} 处模型改写的步骤`] : [])];
      lines.push(`- 测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}${marks.length ? `（含 ${marks.join('、')}）` : ''}`);
    }
    const drafted = succeeded.filter((outcome) => input.checkpoints?.[outcome.autoid]?.length);
    if (drafted.length) {
      lines.push('', '## 需要复核的检查点', '', CHECKPOINT_HEAD);
      for (const outcome of drafted) lines.push('', `测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}`, ...checkpointItems(input, outcome));
    }
    const rewritten = succeeded.filter((outcome) => rewriteItems(input, outcome).length);
    if (rewritten.length) {
      lines.push('', '## 需要复核的改写', '', REWRITE_HEAD);
      for (const outcome of rewritten) lines.push('', `测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}`, ...rewriteItems(input, outcome));
    }
  }
  const suspectedCases = succeeded.filter((outcome) => input.suspected?.[outcome.autoid]?.length);
  if (suspectedCases.length) {
    lines.push('', `## 曾怀疑设备有问题、最后通过的用例（${suspectedCases.length} 条）`, '', SUSPECTED_HEAD);
    for (const outcome of suspectedCases) lines.push('', `测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}`, ...input.suspected![outcome.autoid]!.map((row) => `- ${row.round === undefined ? '较早一轮' : `第 ${row.round} 轮`}：${publicWords(row.judged)}`));
  }
  const unmetCases = input.assembly.cases.filter((outcome) => outcome.history.length && input.unmet?.[outcome.autoid]?.length);
  if (unmetCases.length) {
    lines.push('', '## 测试执行前没有核实的预置条件', '', UNMET_HEAD);
    for (const outcome of unmetCases) lines.push('', `测试用例 ${outcome.autoid} ${title(input, outcome.autoid)}`, ...input.unmet![outcome.autoid]!.map((missing) => `- ${publicWords(missing)}`));
  }
  if (input.clarificationBatch && input.clarificationBatch.questions.length > 0) {
    lines.push('', `## 待澄清问题汇总（${input.clarificationBatch.count} 条）`, '');
    for (const q of input.clarificationBatch.questions) {
      lines.push(`- 测试用例 ${q.autoid} ${q.title || '标题未知'}（${q.requirement}）：${publicWords(q.missing)}`);
    }
  }
  if (input.scope && input.scope.outOfScope.length > 0) {
    lines.push('', `## 未纳入本次范围的测试用例（${input.scope.outOfScope.length} 条）`, '', '以下测试用例在创建运行时未纳入本次范围，本次未做脚本编写与测试执行。', '');
    for (const omitted of input.scope.outOfScope) {
      lines.push(`- 测试用例 ${omitted.autoid} ${omitted.title || '标题未知'}`);
    }
  }
  const names = input.artifacts ?? [...(input.files.pass ? ['case.xlsx'] : []), ...(input.files.unsuccessful ? ['unsuccessful_cases.xlsx'] : []), ...WRITTEN_REPORT_FILES];
  lines.push('', '---', `交付物：${names.join('、')}。`);
  return lines.join('\n') + '\n';
}

const LOG_TAIL = 1500;
export function unsuccessfulReport(input: ReportInput): string {
  const others = input.assembly.cases.filter((c) => c.status !== 'accepted');
  const lines = [`# 测试用例的错误和未知 — ${input.name}`, `> 生成 ${input.generatedAt}`];
  for (const outcome of others) {
    lines.push('', ...section(input, outcome));
    const original = input.originals[outcome.autoid];
    if (original?.lines.length) {
      lines.push('', '**测试用例原句**');
      for (const line of original.lines) lines.push(`- ${line.text}${line.expected.length ? ` → 预期结果 ${line.expected.join('；')}` : ''}`);
    }
    const log = input.logs[outcome.autoid];
    if (log) {
      if (log.text === null) lines.push('', `**第 ${outcome.history.at(-1)?.ordinal ?? '未知'} 次测试执行的设备输出**。没有得出结论，缺少资料：${log.withheld ?? '没有取得设备输出'}；下一步由用户补齐设备输出。`);
      else {
        const tail = log.text.length > LOG_TAIL ? log.text.slice(-LOG_TAIL) : log.text;
        lines.push('', `**第 ${outcome.history.at(-1)?.ordinal ?? '未知'} 次测试执行的设备输出**${log.text.length > LOG_TAIL ? `，末尾 ${LOG_TAIL} 字` : ''}`, '```', tail.replace(/```/g, '`​``'), '```');
      }
    }
  }
  return lines.join('\n') + '\n';
}

type ReturnRowRaw = Record<string, unknown>;
export function culprits(rows: Iterable<ReturnRowRaw>): Set<string> {
  const named = new Set<string>();
  for (const row of rows) {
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
  return named;
}
/** The runner sent the device nothing of this case: the return holds the runner's own diagnoses (diag-<row>.txt) and no session with a device or a host. */
export const neverSent = (row: ReturnRowRaw): boolean => {
  const kept = row.verdict === 'inconc' && isRecord(row.sessions) ? Object.keys(row.sessions) : [];
  return kept.length > 0 && kept.every((name) => name.startsWith('diag-'));
};
export const unjudged = (row: ReturnRowRaw): boolean => row.verdict === 'none' ||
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
    const conclusion = caseConclusion(input, outcome);
    const detailLines = [conclusion];
    const log = input.logs[outcome.autoid];
    if (log?.text) detailLines.push('', log.text.slice(-1500));
    else if (log?.withheld) detailLines.push('', log.withheld);
    const detailBody = detailLines.join('\n');
    lines.push(`    <testcase classname="${escXmlAttr(suiteName, secrets)}" name="${escXmlAttr(displayName, secrets)}" id="${escXmlAttr(outcome.autoid, secrets)}" time="0.000">`);
    lines.push('      <properties>');
    lines.push(`        <property name="ttcn3_verdict" value="${verdict}"/>`);
    lines.push(`        <property name="delivery_disposition" value="${disposition}"/>`);
    lines.push(`        <property name="epistemic_status" value="${epistemic}"/>`);
    lines.push(`        <property name="confirmation_status" value="${confirmed ? '已确认' : '未确认'}"/>`);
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
      lines.push(`      <skipped type="${verdict}" message="${escXmlAttr(`[${verdict}] ${conclusion}`, secrets)}"/>`);
      if (detailBody.trim()) lines.push(`      <system-out>${cdataXml(detailBody, secrets)}</system-out>`);
    }
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>', '</testsuites>', '');
  return lines.join('\n');
}
export const failed = (row: ReturnRowRaw, blamed: ReadonlySet<string>): boolean => row.verdict !== 'pass' && (blamed.has(String(row.item)) || !unjudged(row));
