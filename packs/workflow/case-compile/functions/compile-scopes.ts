// The cut of a compile into scopes (编译范围): the selected test cases of a mind map, taken in mind-map order and filled into slices of at most
// `size` cases. Each slice is a complete compile of its own (its runs, test execution, rework and delivery) and functions/compile-schedule.ts keeps
// them in compile-scopes/index.json. A selection that fits one slice is a plain compile and has no index.
//
// `size` is the number of subagents that Circle runs at once for a workflow. This pack has no number of its own for it: nothing in this file has a default
// for it or reads Circle's setting. The calling tool passes it in, taken from Circle where the tool runs (agentsAtOnce, decision 265: Circle's setting
// CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS in the environment Circle starts the tool in, else Circle's own default). A workflow script cannot read it,
// which is why the tool that cuts reads it.
//
// What is cut is the caller's selection, never the mind map's bytes: the slices name cases, and every run of every slice is opened on the same frozen
// `src:` reference of the original bytes (`source`), so a mind map uploaded again while the compile goes on cannot mix two versions.
import { failCall, isRecord } from './text.ts';

/** The member's scope file (open-compile.ts --scope): the words and the cases the member named. */
export type ScopeFile = { words: string; cases: string[] };
/** What a Hub run of one slice is frozen to (the `scope` parameter of start_run). */
export type Scope = { words: string; cases: string[] };
/** What the reader found in the mind map and left out of the selection because no run can be opened for it. Kept as data in the index. */
export type Skipped = { duplicates: string[]; unnumbered: number };
export type Cut = { source: string; cases: string[]; skipped: Skipped; scopes: Scope[] };

// A refusal echoes the value it received so the reader can recognise it. Without a clip, an exclude list of a thousand ids would bury the refusal.
const SHOWN_CHARS = 100;
const shown = (value: unknown): string => (typeof value === 'number' ? String(value) : JSON.stringify(value)?.slice(0, SHOWN_CHARS) ?? '未指定');
/** A refused parameter is answered with its position, the value received and the allowed values. */
export function refuse(path: string, received: unknown, allowed: string): never {
  return failCall('invalid_parameters', `${path} 收到 ${shown(received)}`, `${path} 只能是${allowed}`, { path });
}

/**
 * The size of a scope as the caller passes it: a positive whole number, with no default and no upper bound (above what one test execution holds,
 * policies/dispatch.json, a scope is several batches, which the batch code of one compile cuts, functions/project.ts). It comes from Circle through the
 * calling program and not from a person, so a wrong one is a fault of the program, thrown as one and not refused as a parameter. It is checked because
 * 0 and a negative size never end (slices without end), a fractional size cuts slices of uneven length, and NaN or no size cuts one empty slice, which selects nothing.
 */
function sizeOf(size: unknown): number {
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1) throw new Error(`The size of a scope is the number of subagents Circle runs at once, a positive whole number; this call gave ${String(size)}`);
  return size;
}

/** Fill the items in order, `size` to a slice, the last slice taking what is left: 75 items at 6 are twelve slices of 6 and one of 3. */
export function cutScopes<T>(items: readonly T[], size: number): T[][] {
  const each = sizeOf(size);
  const slices: T[][] = [];
  for (let at = 0; at < items.length; at += each) slices.push(items.slice(at, at + each));
  return slices;
}

/**
 * The words a slice is opened with. The member's scope-file words stand for every slice. Without a scope file there are none, and the words say
 * which slice it is, by position in the selection and not by id: the Hub keeps them in the run and the delivery report prints them as the scope.
 * scope.md is never used: the Hub takes 4,000 characters of words at most, and scope.md grows by appending.
 */
export function scopeWords(input: { words?: string; number: number; total: number; offset: number; count: number }): string {
  if (input.words !== undefined) return input.words;
  const { number, total, offset, count } = input;
  return `第 ${number} 个编译范围（共 ${total} 个）：所选测试用例按脑图顺序的${count === 1 ? `第 ${offset + 1} 条` : `第 ${offset + 1} 至 ${offset + count} 条`}`;
}

/**
 * Whether the cut has to read the mind map. It does when more than one slice can result. A scope file that names no more cases than a slice
 * holds is one slice whatever the mind map holds, so the compile stays plain and the reader (a run of its own, which the member needs
 * source-read for) is not started. A compile of one case (autoid) or of a reused recomposition never reaches the cut.
 */
export function readerNeeded(input: { scope?: ScopeFile; size: number }): boolean {
  const size = sizeOf(input.size);
  return input.scope === undefined || input.scope.cases.length > size;
}

/** The digest of the original bytes as the Hub holds them: the mind map before the reader's declared normalization, when the reader normalized it. */
function sourceOf(report: Record<string, unknown>): string {
  const normalization = isRecord(report.normalization) ? report.normalization : undefined;
  const path = normalization === undefined ? 'report.source_sha256' : 'report.normalization.before_sha256';
  const original = normalization === undefined ? report.source_sha256 : normalization.before_sha256;
  // Every later slice opens its runs on this reference. The Hub would refuse a malformed one only when slice 2 opens, hours into the compile.
  if (typeof original !== 'string' || !/^[0-9a-f]{64}$/.test(original)) refuse(path, original, '脑图原件的 64 位十六进制 SHA-256');
  return 'src:' + original;
}

/**
 * The cases a run can be opened for, in mind-map order. The Hub takes the same ones (functions/project.ts): not excluded by the reader, numbered,
 * and numbered once. A case with no autoid has nothing to name it by, and a number used twice names no single case, so the Hub skips both
 * (with a warning) and a slice that listed them would be refused (autoid_not_found).
 */
function compilable(rows: readonly unknown[]): { cases: string[]; skipped: Skipped } {
  const times = new Map<string, number>();
  let unnumbered = 0;
  for (const [i, row] of rows.entries()) {
    // A row without the reader's exclusion list was not made by the reader: whether its case is excluded is unknown, and guessing selects the wrong cases.
    if (!isRecord(row) || !Array.isArray(row.excluded)) refuse(`report.cases[${i}]`, row, '带 excluded 列表的用例');
    if (row.excluded.length) continue;
    if (row.autoid === null) { unnumbered++; continue; }
    if (typeof row.autoid !== 'string' || !row.autoid) refuse(`report.cases[${i}].autoid`, row.autoid, '非空的文字编号，或 null');
    times.set(row.autoid, (times.get(row.autoid) ?? 0) + 1);
  }
  const order = [...times.keys()];
  return { cases: order.filter((id) => times.get(id) === 1), skipped: { duplicates: order.filter((id) => times.get(id)! > 1), unnumbered } };
}

/** How many cases of a mind map have no automation number, by the structure of it that every plan run keeps (projection_report of functions/project.ts). */
export const unnumberedIn = (report: unknown): number => (isRecord(report) && Array.isArray(report.cases) ? report.cases.filter((row) => isRecord(row) && row.autoid === null && !(Array.isArray(row.excluded) && row.excluded.length)).length : 0);

/**
 * A list of case ids the member named (scope.cases, exclude), checked against the cases a run can be opened for. An id that is not one of them
 * would drop out of the selection without a word (the member's case not compiled, or the member's exclusion not applied), and the Hub could
 * refuse it only for the slice that holds it, which for a late slice is hours into the compile. A repeated id is refused as a plain compile
 * refuses it (functions/project.ts).
 */
function named(ids: unknown, path: string, from: ReadonlySet<string>, allowed: string): Set<string> {
  if (!Array.isArray(ids) || !ids.length) refuse(path, ids, '非空的用例编号列表');
  const out = new Set<string>();
  for (const [i, id] of ids.entries()) {
    if (typeof id !== 'string' || out.has(id) || !from.has(id)) refuse(`${path}[${i}]`, id, allowed);
    out.add(id);
  }
  return out;
}

/**
 * Select the cases of a compile and cut them into slices. `report` is the mindmap-read@1 answer of the reader for the whole mind map. The
 * selection is every compilable case, or the cases of the member's scope file, less the member's exclude list, in mind-map order whatever the
 * order of the lists. The slices are filled in order, `size` cases to a slice, the last taking the rest.
 */
export function compileScopes(input: { report: unknown; scope?: ScopeFile; exclude?: readonly string[]; size: number }): Cut {
  const { report, scope, exclude } = input, size = sizeOf(input.size);
  // The reader's answer is the only source of the case list. Anything else (the output of a failed read) would select nothing, quietly.
  if (!isRecord(report) || report.schema !== 'mindmap-read@1' || !Array.isArray(report.cases)) refuse('report', isRecord(report) ? report.schema : report, '读取脑图得到的 mindmap-read@1 结果');
  const source = sourceOf(report), { cases: available, skipped } = compilable(report.cases);
  const every = new Set(available);
  const wanted = scope === undefined ? every : named(scope.cases, 'scope.cases', every, '这份脑图里可以编译的用例编号，每个只写一次');
  const omitted = exclude === undefined || !exclude.length ? new Set<string>() : named(exclude, 'exclude', wanted, '用例范围里可以编译的用例编号，每个只写一次');
  const cases = available.filter((id) => wanted.has(id) && !omitted.has(id));
  // Nothing to cut. The Hub refuses the same compile at the first open (no case it can take; an exclusion that leaves none), and the cut would have no first scope.
  if (!cases.length) return omitted.size ? refuse('exclude', exclude, '不把所选测试用例全部排除的列表') : refuse('report.cases', [], '含至少一条编号唯一、可以编译的测试用例的列表');
  const slices = cutScopes(cases, size);
  let offset = 0;
  const scopes = slices.map((slice, n) => {
    const part = { words: scopeWords({ words: scope?.words, number: n + 1, total: slices.length, offset, count: slice.length }), cases: slice };
    offset += slice.length;
    return part;
  });
  return { source, cases, skipped, scopes };
}
