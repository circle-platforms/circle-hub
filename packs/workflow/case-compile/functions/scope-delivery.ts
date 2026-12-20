// The pure parts of the final step of a compile that was cut into scopes (tools/assemble-scopes.ts). A scope is a complete compile of one slice of
// the selected cases (the member's words call it 编译范围); each scope was delivered into its own delivery directory by assemble-delivery.ts. The final
// step turns those deliveries into ONE delivery. This module holds everything in it that is decided from data, in the order the tool calls it:
//
//   1. readScopeReceipt, readScopeInput   read what a scope delivered (delivery.json, delivery-input.json); the tool reads the bytes and compares
//                                         their digests with the index first.
//   2. partProblems, refusePart           an executed workbook against the Hub's own record of its test execution: the Hub is the only witness.
//   3. regenerate, choosePassVolume,      the pass volume: one merged case.xlsx when the executed workbooks can be generated again under the installed
//      planMergedVolume, executedWorkbooks pack and put together; else the workbooks as they were executed (the function the delivery of one scope is to
//                                         use for several workbooks); or a stop, when the owner chooses it (WHEN_NOT_MERGEABLE).
//   4. planUnsuccessfulVolume             unsuccessful_cases.xlsx over all scopes.
//   5. mergeReportInputs, unwrittenNote  the one report input over all scopes; compositionOf, compositionLines, unsuccessfulSkipLine  the lines of its head that say how case.xlsx was made.
//   6. passVolumeRecord, unsuccessfulVolumeRecord, finalDispatches, sumProgress, mergedPassAudit, finalCases   the fields of delivery.json that come from the scopes.
//
// Nothing here reads a file, calls the Hub or writes anything. A refusal is a CallFailure whose path is the position of what was refused.
// Decision 260: nothing here is a cap, a window or a count of its own. The checks that a file of a scope has the fields the final step reads (readScopeReceipt, readScopeInput,
// workbookOf) compare nothing: they name the file instead of letting a TypeError stop the step. Every other refusal and must-be-equal has beside it what goes wrong without it;
// none of those errors is recorded from a real compile, because the final step has not run on one.
import { conflictText, volumeOrder, volumeProblems, type ConflictRow, type MovedCase } from './channels.ts';
import {
  REPORT_FILES, STATUS, caseAnomalyClassification, caseDisposition, caseVerdict,
  type Assembly, type CaseNote, type CaseOutcome, type ClarificationBatch, type ClarificationQuestion, type Dispatch, type JudgeMode, type Original, type OutOfScopeCase,
  type ReportInput, type ScopeSummary, type Status,
} from './delivery.ts';
import { executionVolumes, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { GENERATOR_MISMATCH } from './generate-workbook.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { readTemplate } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
import { CallFailure, failCall, isRecord } from './text.ts';

/** The name delivery-input.json will have as REPORT_FILES.input (assemble-delivery.ts --keep-input yes). */
const INPUT_NAME = 'delivery-input.json';
/** The workbook names a delivery directory holds: case.xlsx, or case-1.xlsx and so on for several workbooks (see executedFileName). */
const WORKBOOK_NAME = /^case(?:-[1-9][0-9]*)?\.xlsx$/;
export const relativePath = (...parts: string[]): string => parts.filter((part) => part !== '').join('/');

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 1. What a scope delivered
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** Where a delivered scope is: its number in the compile (from 1), its folder in the work folder ('' for the first, compile-scopes/<n> for the others) and its delivery directory. */
export interface ScopeRef { scope: number; directory: string; delivery: string }
/** One executed workbook as a delivery records it: the file, its digest, and the test execution (verification run and job) that ran exactly those bytes. */
export interface ExecutedWorkbook { file: string; sha256: string; job: string; run: string; plan_run: string; items: string[] }
/** An executed workbook of a delivered scope; path is where it is in the work folder. */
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
  const parts = workbooks.map((one): ExecutedPart => ({ ...one, scope: ref.scope, delivery: ref.delivery, path: relativePath(ref.directory, ref.delivery, one.file) }));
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
  const progress = Object.fromEntries(PROGRESS.map((key) => [key, isRecord(value.progress) && natural(value.progress[key]) ? value.progress[key] : 0])) as Progress;
  const audit = isRecord(value.pass_audit) ? value.pass_audit : {};
  const passAudit: PassAuditRecord = { markers: natural(audit.markers) ? audit.markers : null, read: natural(audit.read) ? audit.read : 0, downgraded: Array.isArray(audit.downgraded) ? audit.downgraded.filter(isRecord) : [], wordless: natural(audit.wordless) ? audit.wordless : 0 };
  return {
    ref, totals: value.totals as unknown as Assembly['totals'], cases, dispatches: value.dispatches as ReceiptDispatch[], parts, passMoved: isRecord(volume) && Array.isArray(volume.moved_tail) ? volume.moved_tail as MovedCase[] : [], unsuccessful, progress, passAudit,
    addedRuns: strings(value.added_runs) ? [...value.added_runs] : [], unsentRuns: Array.isArray(value.unsent_runs) ? [...value.unsent_runs] : [],
  };
}

/** The delivery-input.json of a delivered scope: the report input that scope's delivery was made from. */
export function readScopeInput(value: unknown, ref: ScopeRef, name: string = INPUT_NAME): ReportInput {
  const file = relativePath(ref.directory, ref.delivery, name);
  const bad = (what: string): never => failCall('invalid_parameters', `编译范围 ${ref.scope} 的 ${file} ${what}`, '重新交付这个编译范围，或把这份文件恢复成交付时的样子', { path: file });
  // Catches: a file that is not a report input, which would stop the final step with a TypeError instead of naming the scope.
  if (!isRecord(value) || typeof value.name !== 'string' || typeof value.generatedAt !== 'string') return bad('不是这个编译范围交付时的报告输入');
  if (!isRecord(value.assembly) || !Array.isArray(value.assembly.cases) || value.assembly.cases.some((one) => !isRecord(one) || typeof one.autoid !== 'string' || !isStatus(one.status) || !Array.isArray(one.history))) return bad('里的 assembly 缺少测试用例的结论');
  if (!isRecord(value.notes) || !isRecord(value.notes.cases) || !isRecord(value.originals) || !isRecord(value.logs) || !isRecord(value.files) || !strings(value.excluded)) return bad('里缺少 notes、originals、logs、files 或 excluded');
  return value as unknown as ReportInput;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 2. The executed workbooks, as the final delivery hands them over (the delivery of one scope is to hand them over the same way)
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** The name of the workbook at index of count in a delivery directory: case-1.xlsx, case-2.xlsx and so on, and the last one case.xlsx (one workbook is case.xlsx). */
export const executedFileName = (index: number, count: number): string => (index === count - 1 ? 'case.xlsx' : `case-${index + 1}.xlsx`);

export type ExecutedWorkbooks = { ok: true; files: Array<{ name: string; bytes: Uint8Array }>; workbooks: ExecutedWorkbook[] } | { ok: false; at: number };
/**
 * Workbooks delivered as they were executed: their files and their records. The delivery of one scope is to use this for a delivery of several workbooks (the
 * bytes it generated again; assemble-delivery.ts names and records them itself for now) and the final delivery for workbooks it does not put together (the
 * delivered files); the records are those of the Hub's settled job. at is the first workbook whose bytes are not the ones that job ran.
 */
export function executedWorkbooks(volumes: ReadonlyArray<{ dispatch: Pick<Dispatch, 'run' | 'job' | 'plan_run' | 'sha256' | 'items'>; bytes: Uint8Array }>): ExecutedWorkbooks {
  const files: Array<{ name: string; bytes: Uint8Array }> = [], workbooks: ExecutedWorkbook[] = [];
  for (const [index, { dispatch, bytes }] of volumes.entries()) {
    // Catches: a workbook delivered as the executed one that is not the one the job ran (the delivery's promise: the delivered Excel is the tested one, by digest).
    if (sha256(bytes) !== dispatch.sha256) return { ok: false, at: index };
    const file = executedFileName(index, volumes.length);
    files.push({ name: file, bytes });
    workbooks.push({ file, sha256: dispatch.sha256, job: dispatch.job, run: dispatch.run, plan_run: dispatch.plan_run, items: [...dispatch.items] });
  }
  return { ok: true, files, workbooks };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 3. The Hub's word on an executed workbook
// ---------------------------------------------------------------------------------------------------------------------------------------------

export type PartProblem =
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
  // Catches: a delivered file that is not the one the test execution ran, delivered or merged as if it were.
  if (deliveredSha256 !== job.sha256) problems.push({ kind: 'sha256' });
  // Catches: a case the delivery reports as delivered that the executed workbook does not hold (or one it holds and the delivery does not report).
  const extra = part.items.filter((id) => !job.items.includes(id)), missing = job.items.filter((id) => !part.items.includes(id));
  if (extra.length || missing.length) problems.push({ kind: 'items', extra, missing });
  // Catches: a workbook delivered as passed in full in which the Hub's rows show a case that did not pass or did not run (the predicate of assemble(): passedWhole).
  const notPassed = job.rows.filter((row) => row.not_executed !== undefined || row.verdict !== 'pass').map((row) => row.item);
  if (notPassed.length) problems.push({ kind: 'not_passed', items: notPassed });
  return problems;
}

export function refusePart(part: ExecutedPart, problems: readonly PartProblem[]): never {
  const said = problems.map((problem) => problem.kind === 'sha256' ? '这份文件不是测试执行用的那一份（摘要不同）'
    : problem.kind === 'items' ? `这份文件的测试用例与测试执行的不一致${problem.extra.length ? `，交付记录多写了 ${problem.extra.join('、')}` : ''}${problem.missing.length ? `，交付记录少写了 ${problem.missing.join('、')}` : ''}`
      : `测试执行里这些测试用例没有通过：${problem.items.join('、')}`);
  return failCall('invalid_parameters', `编译范围 ${part.scope} 的 ${part.path} 与 Hub 的测试执行记录对不上：${said.join('；')}`, '重新交付这个编译范围，或检查这份文件有没有被改动', { path: part.path });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 4. The pass volume: one merged file, the workbooks as executed, or a stop
// ---------------------------------------------------------------------------------------------------------------------------------------------

/**
 * What the final step does when the executed workbooks cannot be put together in one file (a conflict, a refusal of the generator, different execution
 * identities, workbooks made under different versions of the pack). The design recommends delivering the workbooks as they were executed and saying why; 'stop'
 * refuses the delivery instead. That is question 3 put to the owner on 2026-12-20, still open: his answer changes this line only.
 */
export const WHEN_NOT_MERGEABLE: 'deliver_executed_parts' | 'stop' = 'deliver_executed_parts';

const REFERENCES = /(?:run|usr|exe)_[a-z0-9]{26}\b|(?:src|rec):[a-f0-9]{64}|tree:[a-f0-9]{64}(?:\/[^\s，；。]+)?/gu;
/** A text of the machine as one line that a person can read: no record numbers (the reports of a delivery carry none), the same scrub as plainWords in assemble-delivery.ts. */
const plain = (text: string): string => text.replace(REFERENCES, '（对应记录见机器资料）').replace(/\s+/g, ' ').trim();
/**
 * What the generator refused, as a report says it: its sentence without the position that opens it ('/rows：') and without the advice after its first '；', which is
 * meant for a mind map that is still in one piece (this one has been cut into scopes already).
 */
const refusedWhat = (fact: string): string => plain(fact.replace(/^\/[^\s：]*：/u, '').split('；')[0]) || '没有给出原因';

/** Whether the recipe belongs to a managed execution: its workbook is checked step by step by the executor and is never synthesized for another set of cases. */
export const isManaged = (recipe: Pick<GenerationInput, 'profile' | 'fields'>): boolean => Boolean(recipe.profile.certification) || Boolean(recipe.fields.execution_context);

/** executed: the bytes generated from the recipes were compared with the digest of the executed workbook and are the same; false when no digest was given. */
export type Regeneration = { ok: true; recipes: readonly GenerationInput[]; executed: boolean } | { ok: false; why: 'generator' | 'refused'; fact: string };
/**
 * Whether the plan run of an executed workbook can be generated again under the installed pack and, when its digest is given, gives the executed bytes (executed).
 * A plan run made under another version of the pack is refused by satisfiedRecipes (GENERATOR_MISMATCH): decision 261 lets a compile go on across a pack
 * publish, and real compiles did. That, and a generator that does not give the executed bytes, are 'generator'; any other refusal of the generator is 'refused'.
 * recipesOf reads the plan run of the Hub's settled test execution (dispatch.plan_run), not the one the delivery.json of the scope names: the final step trusts only the
 * Hub, and another plan run gives other bytes, which this tells as 'generator'.
 */
export function regenerate(recipesOf: () => readonly GenerationInput[], executedSha256?: string): Regeneration {
  try {
    const recipes = recipesOf();
    if (executedSha256 !== undefined && sha256(generateWorkbookSet([...recipes])) !== executedSha256) return { ok: false, why: 'generator', fact: '' };
    return { ok: true, recipes, executed: executedSha256 !== undefined };
  } catch (error) {
    if (!(error instanceof CallFailure)) throw error;
    return { ok: false, why: error.fact === GENERATOR_MISMATCH ? 'generator' : 'refused', fact: error.fact };
  }
}

/** Why the executed workbooks are not put together in one file. */
export type FallbackReason =
  | { reason: 'conflict'; conflicts: ConflictRow[] }
  | { reason: 'refused'; fact: string }
  | { reason: 'identity' }
  | { reason: 'generator' };
/**
 * checks: conflicts is the number of command pairs the product documents as forbidden in one workbook (none, or the file is not made); rows_available is the row capacity
 * of the profile's template, which the generator refuses a file over. The rows the file uses are not counted: only the generator's own row building knows them.
 */
export type MergedVolume =
  | { merge: true; bytes: Uint8Array; sha256: string; items: string[]; moved: MovedCase[]; checks: { conflicts: 0; rows_available: number } }
  | { merge: false; reasons: FallbackReason[] };

const failures = (parts: ReadonlyArray<Extract<Regeneration, { ok: false }>>): FallbackReason[] => {
  const reasons: FallbackReason[] = [];
  if (parts.some((part) => part.why === 'generator')) reasons.push({ reason: 'generator' });
  const refused = parts.find((part) => part.why === 'refused');
  if (refused) reasons.push({ reason: 'refused', fact: refused.fact });
  return reasons;
};

/**
 * The merged case.xlsx of executed workbooks (two or more; one workbook is delivered as it ran), or the reasons it cannot be made. Each part is the
 * regeneration of one executed workbook, in scope order; selection is the compile's cases in mind-map order, in which the cases are put together.
 * The merged file is not read back, and nothing says it was: the client has no xlsx parser. The checks are these: every part was generated again under the
 * installed pack and gave its executed bytes (regenerate), one execution identity, no command pair the product documents as forbidden in one workbook, and
 * the generator wrote the file (it refuses one over the rows of the template; rows_available is what the template holds, rows used are not counted:
 * only the generator's own row building knows them).
 */
export function planMergedVolume(parts: readonly Regeneration[], selection: readonly string[]): MergedVolume {
  // Catches: a part that regenerate did not compare with the digest of its executed workbook (called without one) taken as proof that the merged file is made of the
  // executed workbooks. That is a defect of the caller, not a state of a delivery, so it is no reason for the report and no CallFailure.
  if (parts.some((part) => part.ok && !part.executed)) throw new TypeError('planMergedVolume needs parts that regenerate compared with the digest of their executed workbook');
  const broken = parts.filter((part): part is Extract<Regeneration, { ok: false }> => !part.ok);
  if (broken.length) return { merge: false, reasons: failures(broken) };
  const place = new Map(selection.map((id, at) => [id, at] as const));
  const recipes = parts.flatMap((part) => (part.ok ? [...part.recipes] : []));
  // A case that is not in the selection goes last: mergeReportInputs refuses a delivered case that is not in it, with the position of its scope, and that is the one check.
  const ordered = recipes.sort((a, b) => (place.get(a.fields.autoid) ?? selection.length) - (place.get(b.fields.autoid) ?? selection.length));
  // A managed workbook is never synthesized for another set of cases (the rule the unsuccessful volume of one delivery already follows).
  if (ordered.some(isManaged)) return { merge: false, reasons: [{ reason: 'identity' }] };
  try {
    if (executionVolumes(ordered, false).length > 1) return { merge: false, reasons: [{ reason: 'identity' }] };
  } catch (error) {
    if (error instanceof CallFailure) return { merge: false, reasons: [{ reason: 'refused', fact: error.fact }] };
    throw error;
  }
  const conflicts = volumeProblems(ordered);
  if (conflicts.length) return { merge: false, reasons: [{ reason: 'conflict', conflicts }] };
  try {
    const bytes = generateWorkbookSet(ordered, { merged: true });
    const template = readTemplate(ordered[0].profile.workbook);
    return { merge: true, bytes, sha256: sha256(bytes), items: ordered.map((recipe) => recipe.fields.autoid), moved: volumeOrder(ordered).moved, checks: { conflicts: 0, rows_available: template.lastRow - template.headerRow } };
  } catch (error) {
    if (error instanceof CallFailure) return { merge: false, reasons: [{ reason: 'refused', fact: error.fact }] };
    throw error;
  }
}

export type PassVolumeChoice =
  | { kind: 'none' }
  | { kind: 'single'; part: VerifiedPart }
  | { kind: 'merged'; parts: VerifiedPart[]; merged: Extract<MergedVolume, { merge: true }> }
  | { kind: 'executed_parts'; parts: VerifiedPart[]; reasons: FallbackReason[] }
  | { kind: 'stop'; reasons: FallbackReason[] };
/**
 * What the pass volume of the final delivery is. No part: none. One part: that workbook, byte for byte as it was executed (it ran as a whole, nothing is
 * generated again). Several: the merged file when planMerge can make it, else what the policy says. planMerge is called only for several parts, because it
 * needs the plan runs of the parts from the Hub.
 */
export function choosePassVolume(parts: readonly VerifiedPart[], planMerge: () => MergedVolume, whenNotMergeable: typeof WHEN_NOT_MERGEABLE = WHEN_NOT_MERGEABLE): PassVolumeChoice {
  if (parts.length === 0) return { kind: 'none' };
  if (parts.length === 1) return { kind: 'single', part: parts[0] };
  const plan = planMerge();
  if (plan.merge) return { kind: 'merged', parts: [...parts], merged: plan };
  return whenNotMergeable === 'stop' ? { kind: 'stop', reasons: plan.reasons } : { kind: 'executed_parts', parts: [...parts], reasons: plan.reasons };
}

/** The sentence that says why the workbooks are not put together in one file; the program decides on the reason, never on this text. */
export function reasonText(reason: FallbackReason): string {
  switch (reason.reason) {
    case 'conflict': return `合在一起的话，${reason.conflicts.map(conflictText).join('；')}`;
    case 'refused': return `生成工具没有写出合在一起的自动化用例 Excel（${refusedWhat(reason.fact)}）`;
    case 'identity': return '这些测试用例的执行身份、资源要求、构建、执行器规则或测试环境配置不全相同，不能放进同一份自动化用例 Excel';
    case 'generator': return '这几份不是用同一版生成工具做的（编译进行中发布了新版本），较早的几份在现在的版本下不能重新生成，合在一起的内容对不上测试执行用的文件';
  }
}
/** The refusal for the policy 'stop'. */
export function refuseUnmergeable(reasons: readonly FallbackReason[]): never {
  return failCall('invalid_parameters', `各编译范围已测试执行的自动化用例 Excel 没有合成一份：${reasons.map(reasonText).join('；')}`, '请用户决定：分别交付各份已测试执行的 Excel，或修改测试用例');
}

export type UnsuccessfulVolume =
  | { file: true; bytes: Uint8Array; sha256: string; moved: MovedCase[] }
  | { file: false; why: 'managed' | 'generator' | 'refused'; fact: string };
/** An unsuccessful volume that was not written, and why. */
export type SkippedVolume = Extract<UnsuccessfulVolume, { file: false }>;
/**
 * unsuccessful_cases.xlsx over all scopes: each case with the last automation case written for it, put together as one volume that is never executed.
 * regenerations holds one regeneration per source plan run. A managed context gets no file (the rule of one delivery). A plan run that cannot be generated
 * again, or a refusal of the generator, gets none either and the reason is disclosed: the pass volume is verified by digest and is not held back by it.
 */
export function planUnsuccessfulVolume(sources: ReadonlyArray<{ autoid: string; plan_run: string }>, regenerations: ReadonlyMap<string, Regeneration>): UnsuccessfulVolume {
  const selected: GenerationInput[] = [];
  for (const { autoid, plan_run } of sources) {
    const read = regenerations.get(plan_run);
    // Catches: a case put into the unsuccessful volume from a plan run nobody generated again.
    if (!read) return failCall('invalid_parameters', `测试用例 ${autoid} 的脚本编写运行没有重新生成自动化用例`, '检查最终交付的步骤', { path: `/cases/${autoid}` });
    if (!read.ok) return { file: false, why: read.why, fact: read.fact };
    const matching = read.recipes.filter((recipe) => recipe.fields.autoid === autoid);
    // The refusal of the unsuccessful volume of one delivery: the case has exactly one recipe in the plan run its entry names.
    if (matching.length !== 1) return failCall('invalid_parameters', `测试用例 ${autoid} 的最近一次自动化用例缺少唯一可生成的内容`, '请检查原脚本编写结果中的排除、跳过和自动化用例绑定，再重新交付', { path: `/cases/${autoid}` });
    selected.push(matching[0]);
  }
  if (selected.some(isManaged)) return { file: false, why: 'managed', fact: '' };
  try {
    const bytes = generateWorkbookSet(selected, { merged: true });
    return { file: true, bytes, sha256: sha256(bytes), moved: volumeOrder(selected).moved };
  } catch (error) {
    if (error instanceof CallFailure) return { file: false, why: 'refused', fact: error.fact };
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// 5. The one report input
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** A scope that was delivered: its report input, and how many test executions its own numbering counted (the length of the dispatches of its delivery.json). */
export interface DeliveredScope { scope: number; input: ReportInput; dispatches: number }
/** A scope whose cases all ended without a written plan (it has no delivery): the index records a reason for each case, in the order of cases. */
export interface UnwrittenScope { scope: number; cases: readonly string[]; reasons: readonly string[] }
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
   * pass is given for a merged file; absent, the workbooks are those of the scopes as they were executed and so are their cases placed last, one scope after the other.
   */
  placed: { pass?: readonly MovedCase[]; unsuccessful: readonly MovedCase[] };
  composedHead?: string[];
}
type Claims = Record<string, Array<{ case: string; bed: string }>>;
/** The fields of ReportInput, and the ones that lines not merged yet add (claims: the address-claims line; composedHead: the lines of compositionLines). */
type PlannedInput = ReportInput & { claims?: Claims; composedHead?: string[] };
type Field = keyof PlannedInput;

const isDelivered = (scope: DeliveredScope | UnwrittenScope): scope is DeliveredScope => 'input' in scope;
const tally = (cases: readonly CaseOutcome[], status: Status): number => cases.filter((outcome) => outcome.status === status).length;

/** A case of a later scope in the numbering of the whole compile: the n-th test execution of its scope is the (n + those of the scopes before it)-th of the compile. */
function shifted(outcome: CaseOutcome, by: number): CaseOutcome {
  const copy = structuredClone(outcome);
  if (by === 0) return copy;
  return { ...copy, history: copy.history.map((row) => ({ ...row, ordinal: row.ordinal + by })), ...(copy.not_executed ? { not_executed: copy.not_executed.map((row) => ({ ...row, ordinal: row.ordinal + by })) } : {}) };
}
/** The note of a case whose scope ended without a written plan: what the pipeline recorded, and that nothing ran (the sentences of neverRanNote in assemble-delivery.ts). */
export function unwrittenNote(reason: string): CaseNote {
  const said = plain(reason) || '没有记下原因';
  return {
    judged: `没有得出结论：这条测试用例的自动化用例没有写成，没有测试执行。停下的原因（取自编译流水线的记录）：${said}`,
    cause: `没有写成，没有测试执行：${said}`,
    remedy: '由用户决定：补充停下原因里缺的资料后重新编译这一条，或这次不再编译它。',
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
const RULES: { [K in Field]-?: (context: Context) => PlannedInput[K] } = {
  name: (c) => c.args.name,
  generatedAt: (c) => c.args.generatedAt,
  build: (c) => c.args.build,
  judge: (c) => c.args.judge,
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
  replacements: (c) => unionPer(c.inputs, (input) => input.replacements),
  claims: (c) => unionPer(c.inputs, (input) => (input as PlannedInput).claims),
  unmet: (c) => unionPer(c.inputs, (input) => input.unmet),
  clarificationBatch: (c) => {
    const place = new Map(c.args.selection.cases.map((id, at) => [id, at] as const));
    const questions: ClarificationQuestion[] = c.inputs.flatMap((input) => input.clarificationBatch?.questions ?? []).sort((a, b) => (place.get(a.autoid) ?? 0) - (place.get(b.autoid) ?? 0));
    return questions.length ? ({ schema: 'clarification-batch@1', count: questions.length, questions } satisfies ClarificationBatch) : undefined;
  },
  // A delivery that repeats the device result of an earlier delivery of its own directory says so in its own report. The final delivery is no device run and has no such earlier delivery.
  repeats: () => undefined,
  composedHead: (c) => c.args.composedHead,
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
        place(autoid, entry.scope, { autoid, status: 'unrun', history: [], unwritten: true });
        notes[autoid] = unwrittenNote(entry.reasons[at] ?? '');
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
// 6. What the head of the report says, and the fields of delivery.json that come from the scopes
// ---------------------------------------------------------------------------------------------------------------------------------------------

export interface CompositionInput {
  mode: 'merged' | 'executed_parts';
  parts: ReadonlyArray<{ scope: number; items: readonly string[]; path: string; file: string }>;
  reasons?: readonly FallbackReason[];
  unsuccessful?: { count: number; skipped: SkippedVolume };
}
/**
 * The lines of the head of the report that say how case.xlsx was made when it comes from several executed workbooks, in place of the line of a workbook that
 * ran as a whole. None for fewer than two parts: then the report says, as for any delivery, that the one Excel was tested (and unsuccessfulSkipLine is what is
 * left to say). The lines carry no run number and no digest. The merged file is said not to have been executed as a whole, and its order and preparation are said to differ from those of the executed
 * files; it is not said to have been read back, because it was not.
 */
export function compositionLines(input: CompositionInput): string[] {
  if (input.parts.length < 2) return [];
  const total = input.parts.reduce((n, part) => n + part.items.length, 0);
  const merged = input.mode === 'merged';
  const names = input.parts.map((part) => part.file).join('、');
  const lines = [merged
    ? `自动化用例 Excel case.xlsx：${total} 条测试用例，由 ${input.parts.length} 份各自测试执行过的自动化用例 Excel 合在一起生成。这 ${input.parts.length} 份都已在测试环境上测试执行，全部通过；合在一起的这份本身没有整份测试执行。`
    : `自动化用例 Excel：${total} 条测试用例，没有合成一份，按测试执行过的 ${input.parts.length} 份分别交付（${names}），每份都已在测试环境上测试执行，全部通过。`];
  if (!merged) for (const reason of input.reasons ?? []) lines.push(`没有合成一份的原因：${reasonText(reason)}。`);
  for (const part of input.parts) lines.push(`- 编译范围 ${part.scope}：${part.items.length} 条，全部通过，测试执行用的 Excel 在工作目录里的 ${part.path}${merged ? '' : `，交付目录里是 ${part.file}`}。`);
  if (merged) lines.push(
    '合在一起的每条测试用例，用的是测试执行时的那份自动化用例：各份已重新生成，与测试执行用的文件一致；合在一起的这份已检查，没有产品文档声明不能一起使用的命令。',
    '合在一起的这份按脑图里的顺序排列测试用例，命令会留下用例结束后仍未清除的配置的测试用例排在最后。',
    '测试环境的准备步骤只在开头做一次，与测试执行用的各份不是逐行相同；前面的用例留下的状态，在合并后的顺序里对后面的用例的影响，可能与测试执行时不同。',
  );
  const note = unsuccessfulSkipLine(input.unsuccessful);
  if (note) lines.push(note);
  return lines;
}

/**
 * The line that says why unsuccessful_cases.xlsx was not written for the cases that did not pass: null when it was written, and when a managed execution has none by rule.
 * The lines of several workbooks end with it. For one workbook or none the head is the usual one, which says only that there is no other Excel; the tool prints this line
 * after it.
 */
export function unsuccessfulSkipLine(unsuccessful: CompositionInput['unsuccessful']): string | null {
  const skipped = unsuccessful?.skipped;
  if (!unsuccessful || !skipped || skipped.why === 'managed') return null;
  return `没有通过的 ${unsuccessful.count} 条测试用例没有生成自动化用例 Excel：${skipped.why === 'generator' ? '它们的脚本编写用的是另一版生成工具，现在的版本不能重新生成' : `生成工具没有写出（${refusedWhat(skipped.fact)}）`}。`;
}

/**
 * The input of compositionLines for what the pass volume turned out to be: the merged file, or the workbooks as executed (executed is what executedWorkbooks made,
 * whose file names are those of the final delivery). One workbook, none, or a stop need no such lines: null (the skipped unsuccessful volume of one workbook or none
 * is unsuccessfulSkipLine's: composedHead replaces the line of the pass volume, which is the usual one there).
 */
export function compositionOf(choice: PassVolumeChoice, executed?: Extract<ExecutedWorkbooks, { ok: true }>, unsuccessful?: CompositionInput['unsuccessful']): CompositionInput | null {
  const part = (verified: VerifiedPart, file: string) => ({ scope: verified.part.scope, items: verified.dispatch.items, path: verified.part.path, file });
  if (choice.kind === 'merged') return { mode: 'merged', parts: choice.parts.map((verified) => part(verified, verified.part.file)), ...(unsuccessful ? { unsuccessful } : {}) };
  if (choice.kind !== 'executed_parts') return null;
  if (!executed) throw new TypeError('executed_parts needs the workbooks that executedWorkbooks made');
  return { mode: 'executed_parts', parts: choice.parts.map((verified, at) => part(verified, executed.workbooks[at].file)), reasons: choice.reasons, ...(unsuccessful ? { unsuccessful } : {}) };
}

const originOf = (part: ExecutedPart) => ({ scope: part.scope, delivery: part.delivery });
/**
 * pass_volume of the final delivery.json. One part keeps the form of a delivery of one workbook and says it ran as a whole. The merged file lists what it is
 * put together from and says it did not run as a whole. Workbooks delivered as executed keep the form of a delivery of several (workbooks, runs, items) and
 * say why they are not put together. Every run, job and digest is the Hub's. executed is what executedWorkbooks made, for 'executed_parts'.
 */
export function passVolumeRecord(choice: PassVolumeChoice, executed?: Extract<ExecutedWorkbooks, { ok: true }>, moved: readonly MovedCase[] = []): Record<string, unknown> | null {
  const from = (verified: VerifiedPart) => ({ ...originOf(verified.part), file: verified.part.file, sha256: verified.dispatch.sha256, run: verified.dispatch.run, job: verified.dispatch.job, plan_run: verified.dispatch.plan_run, items: [...verified.dispatch.items] });
  switch (choice.kind) {
    case 'none': case 'stop': return null;
    case 'single': {
      const { dispatch, part } = choice.part;
      return { file: 'case.xlsx', sha256: dispatch.sha256, run: dispatch.run, job: dispatch.job, plan_run: dispatch.plan_run, items: [...dispatch.items], executed_as_whole: true, source: { ...originOf(part), file: part.file }, ...(moved.length ? { moved_tail: [...moved] } : {}) };
    }
    case 'merged': return { file: 'case.xlsx', sha256: choice.merged.sha256, items: [...choice.merged.items], executed_as_whole: false, composed_of: choice.parts.map(from), checks: choice.merged.checks, ...(choice.merged.moved.length ? { moved_tail: [...choice.merged.moved] } : {}) };
    case 'executed_parts': {
      if (!executed) throw new TypeError('executed_parts needs the workbooks that executedWorkbooks made');
      const workbooks = executed.workbooks.map((one, at) => ({ ...one, ...originOf(choice.parts[at].part) }));
      return { workbooks, runs: workbooks.map((one) => one.run), items: workbooks.flatMap((one) => one.items), not_merged: choice.reasons };
    }
  }
}

/** unsuccessful_volume of the final delivery.json: every case of the unsuccessful volume with the plan run and the test execution it comes from and the scope it belongs to. */
export function unsuccessfulVolumeRecord(input: ReportInput, scopeOf: ReadonlyMap<string, number>, written: Extract<UnsuccessfulVolume, { file: true }> | null): Record<string, unknown> | null {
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
export function finalCases(input: ReportInput, receipts: readonly ScopeReceipt[]): Array<Record<string, unknown>> {
  const delivered = new Map(receipts.flatMap((receipt) => receipt.cases.map((one) => [one.autoid, one as Record<string, unknown>] as const)));
  return input.assembly.cases.map((outcome) => {
    const own = delivered.get(outcome.autoid);
    if (!own) return {
      autoid: outcome.autoid, title: input.originals[outcome.autoid]?.title ?? null, status: outcome.status, label: STATUS[outcome.status], verdict: caseVerdict(outcome), disposition: caseDisposition(outcome),
      anomaly_classification: caseAnomalyClassification(outcome, input.notes),
      ...(input.notes.cases[outcome.autoid] ? { model_claims: { ...input.notes.cases[outcome.autoid] } } : {}), dispatches: [],
    };
    // Catches: one test execution with two numbers. A delivered case carries the number its scope gave it, and the report numbers the same execution across the scopes
    // (mergeReportInputs): the report would say the 2nd where delivery.json says 1.
    return outcome.not_executed?.length ? { ...own, not_executed: outcome.not_executed } : own;
  });
}
