// The pure parts of the final step of a compile that was cut into scopes (tools/assemble-scopes.ts). A scope is a complete compile of one slice of
// the selected cases (the member's words call it 编译范围); each scope was delivered into its own delivery directory by assemble-delivery.ts. The final
// step turns those deliveries into ONE delivery. This module holds everything in it that is decided from data, in the order the tool calls it:
//
//   1. readScopeReceipt, readScopeInput   read what a scope delivered (delivery.json, delivery-input.json); the tool reads the bytes and compares
//                                         their digests with the index first.
//   2. executedWorkbooks                  executed workbooks handed over as they ran: their names, files and records (the function the delivery of one
//                                         scope uses for several workbooks, and the final delivery when the workbooks are not put together).
//   3. partProblems, refusePart           an executed workbook against the Hub's own record of its test execution: the Hub is the only witness.
//
// Nothing here reads a file, calls the Hub or writes anything. A refusal is a CallFailure whose path is the position of what was refused.
// Decision 260: a refusal or a must-be-equal written here has beside it the real error it catches.
import type { MovedCase } from './channels.ts';
import { REPORT_FILES, STATUS, type Assembly, type Dispatch, type ReportInput, type Status } from './delivery.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { failCall, isRecord } from './text.ts';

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
// 2. The executed workbooks, as the delivery of one scope and the final delivery both hand them over
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** The name of the workbook at index of count in a delivery directory: case-1.xlsx, case-2.xlsx and so on, and the last one case.xlsx (one workbook is case.xlsx). */
export const executedFileName = (index: number, count: number): string => (index === count - 1 ? 'case.xlsx' : `case-${index + 1}.xlsx`);

export type ExecutedWorkbooks = { ok: true; files: Array<{ name: string; bytes: Uint8Array }>; workbooks: ExecutedWorkbook[] } | { ok: false; at: number };
/**
 * Workbooks delivered as they were executed: their files and their records. The delivery of one scope uses this for a delivery of several workbooks (the
 * bytes it generated again) and the final delivery for workbooks it does not put together (the delivered files); the records are those of the Hub's settled
 * job. at is the first workbook whose bytes are not the ones that job ran.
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

