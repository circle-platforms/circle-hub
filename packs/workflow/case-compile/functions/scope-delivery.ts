// The pure parts of the final step of a compile that was cut into scopes (tools/assemble-scopes.ts). A scope is a complete compile of one slice of
// the selected cases (the member's words call it 编译范围); each scope was delivered into its own delivery directory by assemble-delivery.ts. The final
// step turns those deliveries into ONE delivery. This module holds everything in it that is decided from data, in the order the tool calls it:
//
//   1. readScopeReceipt, readScopeInput   read what a scope delivered (delivery.json, delivery-input.json); the tool reads the bytes and compares
//                                         their digests with the index first.
//   2. partProblems, refusePart           an executed workbook against the Hub's own record of its test execution: the Hub is the only witness.
//   3. choosePassVolume, planMergedVolume the pass volume: nothing, the one executed workbook as it ran, or one case.xlsx merged from the executed
//                                         workbooks, each generated again from the Hub's plan run and compared with the digest of what ran.
//   4. planUnsuccessfulVolume             unsuccessful_cases.xlsx over all scopes.
//   5. mergeReportInputs, unwrittenNote   the one report input over all scopes; compositionOf, compositionLines  the lines that say how case.xlsx was made.
//   6. passVolumeRecord, unsuccessfulVolumeRecord, finalDispatches, sumProgress, mergedPassAudit, finalCases   the fields of delivery.json that come from the scopes.
//   7. selectionWords, finalSummary       the scope the report names, and the delivery.json of the final delivery made of those fields.
//
// Nothing here reads a file, calls the Hub or writes anything. A refusal is a CallFailure whose path is the position of what was refused.
// The final directory holds case.xlsx, unsuccessful_cases.xlsx and the report files, and no copy of the workbook of a scope: the report says where each executed workbook stays.
// The merged case.xlsx is not executed again. Nothing here handles executed workbooks that cannot be put together or a plan larger than the template, and no row limit is
// checked: what the generator or satisfiedRecipes refuses is not caught and surfaces as the CallFailure it raises, as in the delivery of one scope. These are the owner's
// answers of 2026-12-20 17:33: the merged file is not executed again, nothing is built for what cannot be put together, no limit is set now, and no copies are made.
// Decision 260: nothing here is a cap, a window or a count of its own. The checks that a file of a scope has the fields the final step reads (readScopeReceipt, readScopeInput,
// workbookOf) compare nothing: they name the file instead of letting a TypeError stop the step. Every other refusal and must-be-equal has beside it what goes wrong without it;
// none of those errors is recorded from a real compile, because the final step has not run on one.
import { isLegacyRoute } from './partition-route.ts';
import { volumeOrder, type MovedCase } from './channels.ts';
import {
  CLOSING, judgeLine, programTexts, REPORT_FILES, STATUS, assemblyVerdictSummary, caseAnomalyClassification, caseDisposition, caseRecord, caseVerdict,
  type Assembly, type CaseNote, type CaseOutcome, type ClarificationBatch, type ClarificationQuestion, type Dispatch, type JudgeMode, type Original, type OutOfScopeCase,
  type ReportInput, type ScopeSummary, type Status,
} from './delivery.ts';
import { GENERATOR, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import type { LeftOut } from './stop-words.ts';
import { stopCause } from './root-cause.ts';
import { failCall, isRecord } from './text.ts';

/** The workbook names the delivery of a scope holds: case.xlsx, and where there are several case-1.xlsx and so on beside it (put-together.ts names them). */
const WORKBOOK_NAME = /^case(?:-[1-9][0-9]*)?\.xlsx$/;
export const relativePath = (...parts: string[]): string => parts.filter((part) => part !== '').join('/');

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 1. What a scope delivered
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** Where a delivered scope is: its number in the compile (from 1), its folder in the work folder ('' for the first, compile-scopes/<n> for the others) and its delivery directory. */
export interface ScopeRef { scope: number; directory: string; delivery: string }
/** One executed workbook as a delivery records it: the file, its digest, and the test execution (verification run and job) that ran exactly those bytes. */
export interface ExecutedWorkbook { file: string; sha256: string; job: string; run: string; plan_run: string; items: string[] }
/** An executed workbook of a delivered scope; delivery and path are both relative to the work folder. */
export interface ExecutedPart extends ExecutedWorkbook { scope: number; delivery: string; path: string }
export interface ReceiptDispatch { run: string; job: string; plan_run: string; sha256: string; items: string[] }
export type ReceiptCase = Record<string, unknown> & { autoid: string; status: Status };
export type Progress = Record<'original' | 'compiled' | 'executed' | 'runner_passed' | 'confirmed' | 'delivered', number>;
export interface PassAuditRecord { markers: number | null; read: number; downgraded: Array<Record<string, unknown>>; wordless: number }
export interface UnsuccessfulReceipt { file?: string; sha256?: string; items: Array<{ autoid: string; plan_run: string; run: string | null }>; moved_tail?: MovedCase[] }
/** The delivery.json of a delivered scope (case-delivery@1) as the final step uses it; the cases are verbatim. */
export interface ScopeReceipt {
  ref: ScopeRef;
  totals: Assembly['totals'];
  cases: ReceiptCase[];
  dispatches: ReceiptDispatch[];
  parts: ExecutedPart[];
  /** The cases placed last in the one workbook of a delivery of one workbook (pass_volume.moved_tail); a delivery of several does not record them. */
  passMoved: MovedCase[];
  unsuccessful: UnsuccessfulReceipt | null;
  /** The report input the delivery kept (delivery-input.json) and its digest, which the delivery wrote into delivery.json; null for a delivery that did not keep it. */
  input: { file: string; sha256: string } | null;
  progress: Progress;
  passAudit: PassAuditRecord;
  addedRuns: string[];
  unsentRuns: unknown[];
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
const isStatus = (value: unknown): value is Status => typeof value === 'string' && Object.hasOwn(STATUS, value);
const natural = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const PROGRESS = ['original', 'compiled', 'executed', 'runner_passed', 'confirmed', 'delivered'] as const;

function workbookOf(value: unknown, bad: (what: string) => never): ExecutedWorkbook {
  if (!isRecord(value) || typeof value.file !== 'string' || typeof value.sha256 !== 'string' || typeof value.run !== 'string' || typeof value.job !== 'string' || typeof value.plan_run !== 'string' || !strings(value.items)) return bad('里的 pass_volume 缺少自动化用例 Excel 的文件名、摘要、测试执行或测试用例');
  // Catches: a recorded name that leaves the delivery directory when it is joined to it (the final step reads and copies the file by this name).
  if (!WORKBOOK_NAME.test(value.file)) return bad('里的 pass_volume 写了不是 case.xlsx 或 case-<序号>.xlsx 的文件名');
  return { file: value.file, sha256: value.sha256, job: value.job, run: value.run, plan_run: value.plan_run, items: [...value.items] };
}

/**
 * The delivery.json of a delivered scope. Only the fields the final step decides on are checked; the rest is carried as the scope wrote it.
 * The tool has compared the digest of the bytes with the index before it parses them.
 */
export function readScopeReceipt(value: unknown, ref: ScopeRef): ScopeReceipt {
  const file = relativePath(ref.directory, ref.delivery, REPORT_FILES.summary);
  const bad = (what: string): never => failCall('invalid_parameters', `编译范围 ${ref.scope} 的 ${file} ${what}`, '重新交付这个编译范围，或把这份文件恢复成交付时的样子', { path: file });
  if (!isRecord(value) || value.schema !== 'case-delivery@1') return bad('不是交付记录（没有 schema case-delivery@1）');
  // Catches: a delivery that still had hints taken for the delivery of its scope. Same criterion as finishedDeliveriesBefore in assemble-delivery.ts:
  // a delivery that still had hints was not a result handed over.
  if (value.incomplete !== false) return bad('是一份还有 hints 的交付，不是这个编译范围的最终交付');
  const counted = isRecord(value.totals) && (['cases', 'accepted', 'failed', 'unsettled', 'unrun'] as const).every((key) => natural((value.totals as Record<string, unknown>)[key]));
  if (!counted) return bad('里的 totals 不完整');
  if (!Array.isArray(value.cases) || value.cases.some((one) => !isRecord(one) || typeof one.autoid !== 'string' || !isStatus(one.status))) return bad('里的 cases 缺少测试用例编号或结论');
  const cases = value.cases as ReceiptCase[];
  if (!Array.isArray(value.dispatches) || value.dispatches.some((one) => !isRecord(one) || typeof one.run !== 'string' || typeof one.job !== 'string' || typeof one.plan_run !== 'string' || typeof one.sha256 !== 'string' || !strings(one.items))) return bad('里的 dispatches 不完整');
  const volume = value.pass_volume;
  const workbooks: ExecutedWorkbook[] = volume === null || volume === undefined ? [] : !isRecord(volume) ? bad('里的 pass_volume 不是记录')
    : Array.isArray(volume.workbooks) ? volume.workbooks.map((one) => workbookOf(one, bad)) : [workbookOf(volume, bad)];
  const parts = workbooks.map((one): ExecutedPart => ({ ...one, scope: ref.scope, delivery: relativePath(ref.directory, ref.delivery), path: relativePath(ref.directory, ref.delivery, one.file) }));
  // Catches: a case reported as delivered that no executed workbook holds (case.xlsx would miss it), or a workbook that holds a case the report does not
  // deliver. This is the delivery's one promise, and the same kind of refusal assemble() makes for one delivery (items outside the population).
  const accepted = cases.filter((one) => one.status === 'accepted').map((one) => one.autoid);
  const held = parts.flatMap((part) => part.items);
  if (held.length !== accepted.length || new Set(held).size !== held.length || held.some((id) => !accepted.includes(id))) return bad('里交付的测试用例与 pass_volume 的自动化用例 Excel 对不上');
  let unsuccessful: UnsuccessfulReceipt | null = null;
  const lost = value.unsuccessful_volume;
  if (isRecord(lost)) {
    if (!Array.isArray(lost.items) || lost.items.some((one) => !isRecord(one) || typeof one.autoid !== 'string' || typeof one.plan_run !== 'string' || !(typeof one.run === 'string' || one.run === null))) return bad('里的 unsuccessful_volume 不完整');
    unsuccessful = {
      items: lost.items.map((one: Record<string, unknown>) => ({ autoid: one.autoid as string, plan_run: one.plan_run as string, run: one.run as string | null })),
      ...(typeof lost.file === 'string' && typeof lost.sha256 === 'string' ? { file: lost.file, sha256: lost.sha256 } : {}),
      ...(Array.isArray(lost.moved_tail) ? { moved_tail: lost.moved_tail as MovedCase[] } : {}),
    };
  }
  const kept = value.input;
  if (kept !== undefined && (!isRecord(kept) || kept.file !== REPORT_FILES.input || typeof kept.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(kept.sha256))) return bad('里的 input 不是报告输入的文件名和摘要');
  const progress = Object.fromEntries(PROGRESS.map((key) => [key, isRecord(value.progress) && natural(value.progress[key]) ? value.progress[key] : 0])) as Progress;
  const audit = isRecord(value.pass_audit) ? value.pass_audit : {};
  const passAudit: PassAuditRecord = { markers: natural(audit.markers) ? audit.markers : null, read: natural(audit.read) ? audit.read : 0, downgraded: Array.isArray(audit.downgraded) ? audit.downgraded.filter(isRecord) : [], wordless: natural(audit.wordless) ? audit.wordless : 0 };
  return {
    ref, totals: value.totals as unknown as Assembly['totals'], cases, dispatches: value.dispatches as ReceiptDispatch[], parts, passMoved: isRecord(volume) && Array.isArray(volume.moved_tail) ? volume.moved_tail as MovedCase[] : [], unsuccessful, input: kept === undefined ? null : { file: REPORT_FILES.input, sha256: (kept as { sha256: string }).sha256 }, progress, passAudit,
    addedRuns: strings(value.added_runs) ? [...value.added_runs] : [], unsentRuns: Array.isArray(value.unsent_runs) ? [...value.unsent_runs] : [],
  };
}

/** The delivery-input.json of a delivered scope: the report input that scope's delivery was made from. */
export function readScopeInput(value: unknown, ref: ScopeRef, name: string = REPORT_FILES.input): ReportInput {
  const file = relativePath(ref.directory, ref.delivery, name);
  const bad = (what: string): never => failCall('invalid_parameters', `编译范围 ${ref.scope} 的 ${file} ${what}`, '重新交付这个编译范围，或把这份文件恢复成交付时的样子', { path: file });
  // Catches: a file that is not a report input, which would stop the final step with a TypeError instead of naming the scope.
  if (!isRecord(value) || typeof value.name !== 'string' || typeof value.generatedAt !== 'string') return bad('不是这个编译范围交付时的报告输入');
  if (!isRecord(value.assembly) || !Array.isArray(value.assembly.cases) || value.assembly.cases.some((one) => !isRecord(one) || typeof one.autoid !== 'string' || !isStatus(one.status) || !Array.isArray(one.history))) return bad('里的 assembly 缺少测试用例的结论');
  if (!isRecord(value.notes) || !isRecord(value.notes.cases) || !isRecord(value.originals) || !isRecord(value.logs) || !isRecord(value.files) || !strings(value.excluded)) return bad('里缺少 notes、originals、logs、files 或 excluded');
  return value as unknown as ReportInput;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 2. The Hub's word on an executed workbook
// ---------------------------------------------------------------------------------------------------------------------------------------------

export type PartProblem =
  | { kind: 'binding' }
  | { kind: 'sha256' }
  | { kind: 'items'; extra: string[]; missing: string[] }
  | { kind: 'not_passed'; items: string[] };
/** An executed workbook of a delivered scope with the Hub's settled test execution of it. The records of the final delivery come from the dispatch. */
export interface VerifiedPart { part: ExecutedPart; dispatch: Dispatch }
/**
 * What is wrong with a part, judged by the Hub's settled job (settledDispatch) and the digest of the delivered file, and by nothing the scope's own files say.
 * Empty means the delivered file is the one that job ran, the job ran the cases the delivery says, and all of them passed.
 */
export function partProblems(part: ExecutedPart, job: Dispatch, deliveredSha256: string): PartProblem[] {
  const problems: PartProblem[] = [];
  // A verification may have more than one job. Its scope report and the final delivery must name the same test execution and plan.
  if (part.run !== job.run || part.job !== job.job || part.plan_run !== job.plan_run) problems.push({ kind: 'binding' });
  // Catches: a delivered file that is not the one the test execution ran, delivered or merged as if it were.
  if (deliveredSha256 !== job.sha256 || part.sha256 !== job.sha256) problems.push({ kind: 'sha256' });
  // Catches: a case the delivery reports as delivered that the executed workbook does not hold (or one it holds and the delivery does not report).
  const extra = part.items.filter((id) => !job.items.includes(id)), missing = job.items.filter((id) => !part.items.includes(id));
  if (extra.length || missing.length) problems.push({ kind: 'items', extra, missing });
  // Catches: a workbook delivered as passed in full in which the Hub's rows show a case that did not pass or did not run (the predicate of assemble(): passedWhole).
  const notPassed = job.rows.filter((row) => row.not_executed !== undefined || row.verdict !== 'pass').map((row) => row.item);
  if (notPassed.length) problems.push({ kind: 'not_passed', items: notPassed });
  return problems;
}

export function refusePart(part: ExecutedPart, problems: readonly PartProblem[]): never {
  const said = problems.map((problem) => problem.kind === 'binding' ? '这份文件对应的脚本编写或测试执行记录不同' : problem.kind === 'sha256' ? '这份文件不是测试执行用的那一份（摘要不同）'
    : problem.kind === 'items' ? `这份文件的测试用例与测试执行的不一致${problem.extra.length ? `，交付记录多写了 ${problem.extra.join('、')}` : ''}${problem.missing.length ? `，交付记录少写了 ${problem.missing.join('、')}` : ''}`
      : `测试执行里这些测试用例没有通过：${problem.items.join('、')}`);
  return failCall('invalid_parameters', `编译范围 ${part.scope} 的 ${part.path} 与 Hub 的测试执行记录对不上：${said.join('；')}`, '重新交付这个编译范围，或检查这份文件有没有被改动', { path: part.path });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3. The pass volume: nothing, the one executed workbook as it ran, or one merged file
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** Whether the recipe belongs to a managed execution: its workbook is checked step by step by the executor. The unsuccessful volume of a delivery has no file for one (assemble-delivery.ts). */
export const isManaged = (recipe: Pick<GenerationInput, 'profile' | 'fields'>): boolean => Boolean(recipe.profile.certification) || (Boolean(recipe.fields.execution_context) && !isLegacyRoute(recipe.fields.execution_context));

/** An executed workbook of a delivered scope with the recipes of the plan run that the Hub's job names (satisfiedRecipes of that plan run, under the installed pack). */
export interface PartRecipes { verified: VerifiedPart; recipes: readonly GenerationInput[] }
export interface MergedVolume { bytes: Uint8Array; sha256: string; items: string[]; moved: MovedCase[] }

/**
 * The merged case.xlsx of executed workbooks (two or more; one workbook is delivered as it ran): the recipes of the parts in the order of the selection, written as one
 * workbook by the generator. Each part is first generated again from its recipes and compared with the digest of its executed workbook, so the merged file is made of what ran.
 * Nothing else is checked and nothing is caught: what satisfiedRecipes refused before this (a plan run made under another version of the pack) and what the generator refuses
 * (a case in two parts, execution identities that differ, more rows than the template holds) surface as the CallFailure they raise, as in the delivery of one scope. The
 * merged file is not read back (the client has no xlsx parser) and not executed. recipes come from the Hub's plan run (dispatch.plan_run), not from the one the delivery.json
 * of the scope names: the final step trusts only the Hub.
 */
export function planMergedVolume(parts: readonly PartRecipes[], selection: readonly string[]): MergedVolume {
  for (const { verified: { part, dispatch }, recipes } of parts) {
    // Catches: a part whose plan run, read from the Hub, does not give the workbook that was executed, merged into case.xlsx as if it did. The delivery of one scope refuses the same way.
    if (sha256(generateWorkbookSet([...recipes])) !== dispatch.sha256) failCall('invalid_parameters', `编译范围 ${part.scope} 的 ${part.path}：重新生成的自动化用例 Excel 与测试执行用的文件不一致`, '请维护者检查这次测试执行对应的脚本编写运行', { path: part.path });
    // As in assemble-delivery's workbook bindings check, the actual workbook and its result must cover the same cases.
    const items = recipes.map((recipe) => recipe.fields.autoid);
    const problems = partProblems({ ...part, items }, dispatch, dispatch.sha256);
    if (problems.length) refusePart(part, problems);
  }
  const place = new Map(selection.map((id, at) => [id, at] as const));
  // A case that is not in the selection goes last: mergeReportInputs refuses a delivered case that is not in it, with the position of its scope, and that is the one check.
  const ordered = parts.flatMap(({ recipes }) => [...recipes]).sort((a, b) => (place.get(a.fields.autoid) ?? selection.length) - (place.get(b.fields.autoid) ?? selection.length));
  const bytes = generateWorkbookSet(ordered, { merged: true });
  return { bytes, sha256: sha256(bytes), items: ordered.map((recipe) => recipe.fields.autoid), moved: volumeOrder(ordered).moved };
}

export type PassVolumeChoice =
  | { kind: 'none' }
  | { kind: 'single'; part: VerifiedPart }
  | { kind: 'merged'; parts: VerifiedPart[]; merged: MergedVolume };
/**
 * What the pass volume of the final delivery is. No part: none. One part: that workbook, byte for byte as it was executed (it ran as a whole, nothing is generated again).
 * Several: the merged file. planMerge is called only for several parts, because it needs the plan runs of the parts from the Hub.
 */
export function choosePassVolume(parts: readonly VerifiedPart[], planMerge: () => MergedVolume): PassVolumeChoice {
  if (parts.length === 0) return { kind: 'none' };
  if (parts.length === 1) return { kind: 'single', part: parts[0] };
  return { kind: 'merged', parts: [...parts], merged: planMerge() };
}

/** unsuccessful_cases.xlsx as written: its bytes, its digest and the cases the generator placed last. */
export interface UnsuccessfulFile { bytes: Uint8Array; sha256: string; moved: MovedCase[] }
/**
 * unsuccessful_cases.xlsx over all scopes: each case with the last automation case written for it, put together as one file that is never executed. recipesOf holds the
 * recipes of every plan run a case comes from (satisfiedRecipes of the Hub's plan run). null: a managed execution has no such file, as in the delivery of one scope. What
 * satisfiedRecipes or the generator refuses surfaces, as there. The caller asks for it when a case did not pass: the generator refuses an empty set.
 */
export function planUnsuccessfulVolume(sources: ReadonlyArray<{ autoid: string; plan_run: string }>, recipesOf: ReadonlyMap<string, readonly GenerationInput[]>): UnsuccessfulFile | null {
  const selected: GenerationInput[] = [];
  for (const { autoid, plan_run } of sources) {
    const recipes = recipesOf.get(plan_run);
    // Catches: a case put into the unsuccessful volume from a plan run nobody read.
    if (!recipes) return failCall('invalid_parameters', `测试用例 ${autoid} 的脚本编写运行没有重新生成自动化用例`, '检查最终交付的步骤', { path: `/cases/${autoid}` });
    const matching = recipes.filter((recipe) => recipe.fields.autoid === autoid);
    // The refusal of the unsuccessful volume of one delivery: the case has exactly one recipe in the plan run its entry names.
    if (matching.length !== 1) return failCall('invalid_parameters', `测试用例 ${autoid} 的最近一次自动化用例缺少唯一可生成的内容`, '请检查原脚本编写结果中的排除、跳过和自动化用例绑定，再重新交付', { path: `/cases/${autoid}` });
    selected.push(matching[0]);
  }
  if (selected.some(isManaged)) return null;
  const bytes = generateWorkbookSet(selected, { merged: true });
  return { bytes, sha256: sha256(bytes), moved: volumeOrder(selected).moved };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 4. The one report input
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** A scope that was delivered: its report input, and how many test executions its own numbering counted (the length of the dispatches of its delivery.json). */
export interface DeliveredScope { scope: number; input: ReportInput; dispatches: number }
/** A scope whose cases all ended without a written plan (it has no delivery): the index records a reason for each case, in the order of cases. */
export interface UnwrittenScope { scope: number; cases: readonly string[]; reasons: readonly string[]; excluded?: readonly LeftOut[] }
export interface MergeArguments {
  name: string; generatedAt: string; build: string | null; judge?: JudgeMode;
  /** The compile's whole selection, in mind-map order, with the words of the member's scope file. */
  selection: { words: string; cases: readonly string[] };
  /** Every scope of the compile, in scope order. */
  scopes: ReadonlyArray<DeliveredScope | UnwrittenScope>;
  /** The Hub's settled dispatch of every executed workbook that is delivered, in scope order. */
  parts: readonly Dispatch[];
  files: ReportInput['files'];
  artifacts?: string[];
  /**
   * The cases placed last in the files this delivery writes. unsuccessful is always the final step's own (it writes one unsuccessful volume over all scopes, or none).
   * pass is given for a merged file; absent (one workbook, or none), the cases placed last are those the scope recorded for the workbook it delivered.
   */
  placed: { pass?: readonly MovedCase[]; unsuccessful: readonly MovedCase[] };
  composedHead?: string[];
}
type Field = keyof ReportInput;

const isDelivered = (scope: DeliveredScope | UnwrittenScope): scope is DeliveredScope => 'input' in scope;
const tally = (cases: readonly CaseOutcome[], status: Status): number => cases.filter((outcome) => outcome.status === status).length;

/** A case of a later scope in the numbering of the whole compile: the n-th test execution of its scope is the (n + those of the scopes before it)-th of the compile. */
function shifted(outcome: CaseOutcome, by: number): CaseOutcome {
  const copy = structuredClone(outcome);
  if (by === 0) return copy;
  return { ...copy, history: copy.history.map((row) => ({ ...row, ordinal: row.ordinal + by })), ...(copy.not_executed ? { not_executed: copy.not_executed.map((row) => ({ ...row, ordinal: row.ordinal + by })) } : {}) };
}
const REFERENCES = /(?:run|usr|exe)_[a-z0-9]{26}\b|(?:src|rec):[a-f0-9]{64}|tree:[a-f0-9]{64}(?:\/[^\s，；。]+)?/gu;
/** A text of the machine as one line that a person can read: no record numbers (the reports of a delivery carry none), the same scrub as plainWords in assemble-delivery.ts. */
const plain = (text: string): string => text.replace(REFERENCES, '（对应记录见机器资料）').replace(/\s+/g, ' ').trim();
/** The note of a case whose scope ended without a written plan: what the pipeline recorded, and that nothing ran (the sentences of neverRanNote in assemble-delivery.ts). */
export function unwrittenNote(reason: string, stop?: LeftOut): CaseNote {
  const said = plain(reason) || '没有记下原因';
  return {
    judged: `没有得出结论：这条测试用例的自动化用例没有写成，没有测试执行。停下的原因（取自编译流水线的记录）：${said}`,
    cause: `没有写成，没有测试执行：${said}`,
    root_cause: stop?.cause ?? stopCause(stop?.kind, stop?.said),
    remedy: `由用户决定：重新编译这一条，或这次不再编译它。${stop?.said === undefined ? '' : '停下时的原话在 delivery.json 里。'}`,
  };
}
function unionPer<T>(inputs: readonly ReportInput[], pick: (input: ReportInput) => Record<string, T> | undefined): Record<string, T> | undefined {
  const merged: Record<string, T> = {};
  for (const input of inputs) Object.assign(merged, pick(input));
  return Object.keys(merged).length ? merged : undefined;
}

interface Context {
  args: MergeArguments;
  inputs: ReportInput[];
  notes: Record<string, CaseNote>;
  originals: Record<string, Original>;
  excluded: string[];
  scope: ScopeSummary;
  assembly: Assembly;
}
/**
 * One rule for each field of the report input. It is a record over the keys of the type, so a field added to ReportInput does not compile until it is decided
 * here how the values of the scopes become one: a field that was forgotten would be dropped from the final report without a word.
 */
const RULES: { [K in Field]-?: (context: Context) => ReportInput[K] } = {
  name: (c) => c.args.name,
  generatedAt: (c) => c.args.generatedAt,
  build: (c) => c.args.build,
  judge: (c) => c.args.judge,
  fidelityJudges: (c) => unionPer(c.inputs, (input) => input.fidelityJudges),
  assembly: (c) => c.assembly,
  notes: (c) => ({ cases: c.notes }),
  originals: (c) => c.originals,
  excluded: (c) => c.excluded,
  artifacts: (c) => c.args.artifacts,
  files: (c) => c.args.files,
  logs: (c) => unionPer(c.inputs, (input) => input.logs) ?? {},
  passAudit: (c) => {
    const audits = c.inputs.flatMap((input) => (input.passAudit ? [input.passAudit] : []));
    if (!audits.length) return undefined;
    const markers = audits.flatMap((audit) => (audit.markers === null ? [] : [audit.markers]));
    return { markers: markers.length ? Math.max(...markers) : null, read: audits.reduce((n, a) => n + a.read, 0), downgraded: audits.reduce((n, a) => n + a.downgraded, 0), wordless: audits.reduce((n, a) => n + a.wordless, 0) };
  },
  placedLast: (c) => ({ pass: [...(c.args.placed.pass ?? c.inputs.flatMap((input) => input.placedLast?.pass ?? []))], unsuccessful: [...c.args.placed.unsuccessful] }),
  scope: (c) => c.scope,
  userRulings: (c) => unionPer(c.inputs, (input) => input.userRulings),
  unsent: (c) => c.inputs.flatMap((input) => input.unsent ?? []),
  checkpoints: (c) => unionPer(c.inputs, (input) => input.checkpoints),
  rewrites: (c) => unionPer(c.inputs, (input) => input.rewrites),
  suspected: (c) => unionPer(c.inputs, (input) => input.suspected),
  replacements: (c) => unionPer(c.inputs, (input) => input.replacements),
  claims: (c) => unionPer(c.inputs, (input) => input.claims),
  logins: (c) => unionPer(c.inputs, (input) => input.logins),
  unmet: (c) => unionPer(c.inputs, (input) => input.unmet),
  clarificationBatch: (c) => {
    const place = new Map(c.args.selection.cases.map((id, at) => [id, at] as const));
    const questions: ClarificationQuestion[] = c.inputs.flatMap((input) => input.clarificationBatch?.questions ?? []).sort((a, b) => (place.get(a.autoid) ?? 0) - (place.get(b.autoid) ?? 0));
    return questions.length ? ({ schema: 'clarification-batch@1', count: questions.length, questions } satisfies ClarificationBatch) : undefined;
  },
  // A delivery that repeats the device result of an earlier delivery of its own directory says so in its own report. The final delivery is no device run and has no such earlier delivery.
  repeats: () => undefined,
  composedHead: (c) => c.args.composedHead,
  composed: (c) => (c.args.composedHead ? ['case.xlsx'] : undefined),
  // Every scope is opened on the same mind map and counts these in the whole of it.
  unnumbered: (c) => c.inputs.reduce<number | undefined>((most, { unnumbered = 0 }) => Math.max(most ?? 0, unnumbered) || undefined, undefined),
};
/** The fields of the report input, as the rules decide them. */
export const MERGED_FIELDS = Object.keys(RULES) as Field[];

/**
 * The report input of the whole compile from those of its scopes: the cases in the order of the selection, the maps of the cases joined, the totals counted
 * again, the ordinals of the test executions continued from one scope to the next, and a scope that was never written as cases that did not run, with the
 * reason the index recorded. The inputs of the scopes are not changed.
 */
export function mergeReportInputs(args: MergeArguments): ReportInput {
  const selected = new Set(args.selection.cases);
  const outcomes = new Map<string, CaseOutcome>();
  const notes: Record<string, CaseNote> = {};
  const originals: Record<string, Original> = {};
  const excluded = new Set<string>();
  const known = new Map<string, string>();
  const inputs: ReportInput[] = [];
  const place = (autoid: string, scope: number, outcome: CaseOutcome): void => {
    // Catches: a case that two scopes both deliver (the report would count it twice) or that is not in the selection (the totals and the selection would disagree).
    if (outcomes.has(autoid) || !selected.has(autoid)) failCall('invalid_parameters', `测试用例 ${autoid} ${outcomes.has(autoid) ? '在不止一个编译范围的交付里' : '不在这次编译选定的测试用例里'}（编译范围 ${scope}）`, '检查各编译范围的交付是否属于这次编译', { path: `/scopes/${scope}/cases/${autoid}` });
    outcomes.set(autoid, outcome);
  };
  let earlier = 0;
  for (const entry of args.scopes) {
    if (!isDelivered(entry)) {
      for (const [at, autoid] of entry.cases.entries()) {
        const stop = entry.excluded?.find((row) => row.autoid === autoid), note = unwrittenNote(entry.reasons[at] ?? '', stop);
        place(autoid, entry.scope, { autoid, status: 'unrun', history: [], unwritten: true, claims_by_program: programTexts(note), ended: { by: 'program', ...(stop?.compile_fault ? { compile_fault: true as const } : {}) } });
        notes[autoid] = note;
        excluded.add(autoid);
      }
      continue;
    }
    inputs.push(entry.input);
    for (const outcome of entry.input.assembly.cases) place(outcome.autoid, entry.scope, shifted(outcome, earlier));
    Object.assign(notes, structuredClone(entry.input.notes.cases));
    Object.assign(originals, structuredClone(entry.input.originals));
    for (const autoid of entry.input.excluded) excluded.add(autoid);
    for (const autoid of entry.input.scope?.cases ?? []) known.set(autoid, known.get(autoid) ?? '');
    for (const row of entry.input.scope?.outOfScope ?? []) known.set(row.autoid, row.title);
    earlier += entry.dispatches;
  }
  // Catches: a selected case that no scope reports. It cannot be placed, and a delivery report must not leave a case out.
  const cases = args.selection.cases.map((autoid) => outcomes.get(autoid) ?? failCall('invalid_parameters', `测试用例 ${autoid} 没有出现在任何编译范围的交付里`, '检查各编译范围的交付是否齐全', { path: `/cases/${autoid}` }));
  for (const [autoid, title] of known) if (!originals[autoid] && title) originals[autoid] = { title, lines: [] };
  const outOfScope: OutOfScopeCase[] = [...known].filter(([autoid]) => !selected.has(autoid)).map(([autoid, title]) => ({ autoid, title }));
  const sources: Record<string, { plan_run: string; run: string | null }> = {};
  for (const input of inputs) Object.assign(sources, input.assembly.unsuccessful?.sources);
  const lost = args.selection.cases.filter((autoid) => inputs.some((input) => input.assembly.unsuccessful?.items.includes(autoid)));
  const assembly: Assembly = {
    cases,
    pass: args.parts.at(-1) ?? null,
    ...(args.parts.length > 1 ? { passRuns: [...args.parts] } : {}),
    unsuccessful: lost.length ? { items: lost, sources: Object.fromEntries(lost.map((autoid) => [autoid, sources[autoid]])) } : null,
    totals: { cases: cases.length, accepted: tally(cases, 'accepted'), failed: tally(cases, 'failed'), unsettled: tally(cases, 'unsettled'), unrun: tally(cases, 'unrun') },
  };
  const scope: ScopeSummary = { words: args.selection.words, cases: [...args.selection.cases], outOfScope, totalCases: selected.size + outOfScope.length };
  const context: Context = { args, inputs, notes, originals, excluded: [...excluded], scope, assembly };
  const merged: Record<string, unknown> = {};
  for (const field of MERGED_FIELDS) {
    const value = RULES[field](context);
    if (value !== undefined) merged[field] = value;
  }
  return merged as unknown as ReportInput;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 5. What the head of the report says, and the fields of delivery.json that come from the scopes
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** The executed workbooks a merged case.xlsx is put together from: the scope, the cases, and where the workbook stays (a path in the work folder). */
export interface CompositionInput { parts: ReadonlyArray<{ scope: number; items: readonly string[]; path: string }> }
/**
 * The lines on case.xlsx in the list of files when it is merged from several executed workbooks, in place of the line of a workbook that ran as a whole. None for fewer
 * than two parts: then the report says, as for any delivery, that the one Excel is the one that ran. The lines carry no run number and no digest. They name where each
 * executed workbook stays, because the final directory holds no copy of it, and say that the merged file has not run as a whole and has another order.
 */
export function compositionLines(input: CompositionInput): string[] {
  if (input.parts.length < 2) return [];
  const total = input.parts.reduce((n, part) => n + part.items.length, 0);
  return [
    `- case.xlsx：通过的 ${total} 条用例，由 ${input.parts.length} 份分别执行通过的 Excel 合成。合成后没有再执行，用例的顺序也变了，整份执行的结果可能不同。`,
    ...input.parts.map((part) => `- 工作目录里的 ${part.path}：其中 ${part.items.length} 条执行时用的原件。`),
  ];
}

/** The input of compositionLines for the pass volume the final step made: the parts of the merged file. One workbook, or none, needs no such lines: null. */
export function compositionOf(choice: PassVolumeChoice): CompositionInput | null {
  if (choice.kind !== 'merged') return null;
  return { parts: choice.parts.map((verified) => ({ scope: verified.part.scope, items: verified.dispatch.items, path: verified.part.path })) };
}

const originOf = (part: ExecutedPart) => ({ scope: part.scope, delivery: part.delivery });
/**
 * pass_volume of the final delivery.json. One part keeps the form of a delivery of one workbook and says it ran as a whole. The merged file lists the executed workbooks it
 * is put together from, each with the scope and the delivery directory where it stays, and says it did not run as a whole. Every run, job and digest is the Hub's. moved
 * is the cases placed last in the one workbook that ran as it was (the scope recorded them).
 */
export function passVolumeRecord(choice: PassVolumeChoice, moved: readonly MovedCase[] = []): Record<string, unknown> | null {
  const from = (verified: VerifiedPart) => ({ ...originOf(verified.part), file: verified.part.file, sha256: verified.dispatch.sha256, run: verified.dispatch.run, job: verified.dispatch.job, plan_run: verified.dispatch.plan_run, items: [...verified.dispatch.items] });
  switch (choice.kind) {
    case 'none': return null;
    case 'single': {
      const { dispatch, part } = choice.part;
      return { file: 'case.xlsx', sha256: dispatch.sha256, run: dispatch.run, job: dispatch.job, plan_run: dispatch.plan_run, items: [...dispatch.items], executed_as_whole: true, source: { ...originOf(part), file: part.file }, ...(moved.length ? { moved_tail: [...moved] } : {}) };
    }
    case 'merged': return { file: 'case.xlsx', sha256: choice.merged.sha256, items: [...choice.merged.items], executed_as_whole: false, composed_of: choice.parts.map(from), ...(choice.merged.moved.length ? { moved_tail: [...choice.merged.moved] } : {}) };
  }
}

/** unsuccessful_volume of the final delivery.json: every case of the unsuccessful volume with the plan run and the test execution it comes from and the scope it belongs to. */
export function unsuccessfulVolumeRecord(input: ReportInput, scopeOf: ReadonlyMap<string, number>, written: UnsuccessfulFile | null): Record<string, unknown> | null {
  const volume = input.assembly.unsuccessful;
  if (!volume) return null;
  return {
    ...(written ? { file: 'unsuccessful_cases.xlsx', sha256: written.sha256 } : {}),
    items: volume.items.map((autoid) => ({ autoid, plan_run: volume.sources[autoid].plan_run, run: volume.sources[autoid].run, scope: scopeOf.get(autoid) ?? null })),
    dispatched: false,
    ...(written?.moved.length ? { moved_tail: written.moved } : {}),
  };
}
/** The dispatches of all scopes, one after the other in scope order: the n-th of them is the test execution the histories of the cases call the n-th. */
export const finalDispatches = (receipts: readonly ScopeReceipt[]): ReceiptDispatch[] => receipts.flatMap((receipt) => receipt.dispatches);
/** The counts of progress of all scopes added up (they count cases, and no case is in two scopes); the cases of scopes that were never written count as cases only. */
export function sumProgress(receipts: readonly ScopeReceipt[], unwrittenCases = 0): Progress {
  const sum = Object.fromEntries(PROGRESS.map((key) => [key, receipts.reduce((n, receipt) => n + receipt.progress[key], 0)])) as Progress;
  return { ...sum, original: sum.original + unwrittenCases };
}
/** pass_audit of all scopes: the counts added up, the downgraded rows one after the other, the markers as the contract declares them (the same in every scope). */
export function mergedPassAudit(receipts: readonly ScopeReceipt[]): PassAuditRecord {
  const markers = receipts.flatMap((receipt) => (receipt.passAudit.markers === null ? [] : [receipt.passAudit.markers]));
  return { markers: markers.length ? Math.max(...markers) : null, read: receipts.reduce((n, r) => n + r.passAudit.read, 0), downgraded: receipts.flatMap((r) => r.passAudit.downgraded), wordless: receipts.reduce((n, r) => n + r.passAudit.wordless, 0) };
}
/**
 * The cases of delivery.json: those the scopes delivered as they wrote them, except for the number of a test execution that did not run (not_executed is the only field
 * of a delivered case that carries one), which is the number the report gives it across the scopes; those of scopes that were never written, built as a delivery builds
 * a case that did not run.
 */
export function finalCases(input: ReportInput, receipts: readonly ScopeReceipt[], unwritten: readonly LeftOut[] = []): Array<Record<string, unknown>> {
  const stopped = new Map(unwritten.flatMap(({ autoid, kind, said }) => (said === undefined ? [] : [[autoid, { ...(kind ? { kind } : {}), said }] as const])));
  const delivered = new Map(receipts.flatMap((receipt) => receipt.cases.map((one) => [one.autoid, one as Record<string, unknown>] as const)));
  return input.assembly.cases.map((outcome) => {
    const own = delivered.get(outcome.autoid);
    if (!own) return {
      autoid: outcome.autoid, title: input.originals[outcome.autoid]?.title ?? null, status: outcome.status, label: STATUS[outcome.status], verdict: caseVerdict(outcome), disposition: caseDisposition(outcome),
      anomaly_classification: caseAnomalyClassification(outcome, input.notes),
      ...caseRecord(input, outcome), ...(input.notes.cases[outcome.autoid] ? { model_claims: { ...input.notes.cases[outcome.autoid] } } : {}), ...(outcome.claims_by_program ? { claims_by_program: outcome.claims_by_program } : {}), ...(stopped.has(outcome.autoid) ? { stopped: stopped.get(outcome.autoid) } : {}), dispatches: [],
    };
    // Catches: one test execution with two numbers. A delivered case carries the number its scope gave it, and the report numbers the same execution across the scopes
    // (mergeReportInputs): the report would say the 2nd where delivery.json says 1.
    return outcome.not_executed?.length ? { ...own, not_executed: outcome.not_executed } : own;
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 7. The scope the final report names, and the delivery.json of the final delivery
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** The scope the final report names: the words of the member's scope file, or, without one, the whole selection said plainly. */
export const selectionWords = (index: { words?: string; cases: readonly string[]; scopes: readonly unknown[] }): string =>
  index.words ?? `所选的 ${index.cases.length} 条测试用例，按脑图顺序分成 ${index.scopes.length} 个编译范围`;

/** One scope as the final delivery.json lists it: where its delivery is and the digests of the two files read from it. No delivery: every case of the scope ended without a written plan. */
export interface ScopeListing { scope: number; cases: readonly string[]; delivery: string | null; sha256: string | null; input_sha256: string | null; reasons?: readonly string[]; excluded?: readonly LeftOut[] }

/**
 * The delivery.json of the final delivery (case-delivery@1, with the fields `scopes`, `pass_volume.composed_of` and `executed_as_whole` that a delivery of one scope does
 * not have). Totals, progress, dispatches and cases come from the scopes' own receipts and the one report input, not from anything counted here: a case is in the
 * totals once, with the status the report gives it. hints is empty and incomplete false because the final step is made only from deliveries that were finished.
 */
export function finalSummary(args: { input: ReportInput; judge: JudgeMode; generatedAt: string; receipts: readonly ScopeReceipt[]; scopes: readonly ScopeListing[]; choice: PassVolumeChoice; written: UnsuccessfulFile | null }): Record<string, unknown> {
  const { input, receipts, scopes, choice, written } = args;
  // mergeReportInputs always gives the report input its scope: the whole selection.
  const scope = input.scope!;
  const scopeOf = new Map(scopes.flatMap((row) => row.cases.map((autoid) => [autoid, row.scope] as const)));
  const moved = choice.kind === 'single' ? receipts.find((receipt) => receipt.ref.scope === choice.part.part.scope)?.passMoved ?? [] : [];
  return {
    schema: 'case-delivery@1', generator: GENERATOR, name: input.name, generated_at: args.generatedAt, build: input.build, judge: args.judge, judge_line: judgeLine(args.judge, input.fidelityJudges),
    totals: input.assembly.totals,
    progress: sumProgress(receipts, scopes.filter((row) => row.delivery === null).reduce((n, row) => n + row.cases.length, 0)),
    verdict_summary: assemblyVerdictSummary(input.assembly.cases, input),
    scope: { source: 'compile_scopes', words: scope.words, cases: scope.cases },
    in_scope_total: scope.cases.length,
    out_of_scope_total: scope.outOfScope.length,
    out_of_scope: scope.outOfScope,
    scopes: scopes.map((row) => ({
      scope: row.scope, cases: [...row.cases], delivery: row.delivery, sha256: row.sha256,
      ...(row.input_sha256 === null ? {} : { input_sha256: row.input_sha256 }),
      ...(row.delivery === null ? { unwritten: true, reasons: [...(row.reasons ?? [])] } : {}),
    })),
    dispatches: finalDispatches(receipts).map((d) => ({ run: d.run, job: d.job, plan_run: d.plan_run, sha256: d.sha256, items: d.items })),
    added_runs: receipts.flatMap((receipt) => receipt.addedRuns),
    unsent_runs: receipts.flatMap((receipt) => receipt.unsentRuns),
    pass_audit: mergedPassAudit(receipts),
    pass_volume: passVolumeRecord(choice, moved),
    unsuccessful_volume: unsuccessfulVolumeRecord(input, scopeOf, written),
    ...(input.clarificationBatch ? { clarification_batch: input.clarificationBatch } : {}),
    hints: [],
    incomplete: false,
    closings: Object.fromEntries((Object.keys(CLOSING) as Array<keyof typeof CLOSING>).map((closing) => [closing, input.assembly.cases.filter((c) => c.closing === closing).length])),
    artifacts: input.artifacts,
    cases: finalCases(input, receipts, scopes.flatMap((row) => row.excluded ?? [])),
  };
}
