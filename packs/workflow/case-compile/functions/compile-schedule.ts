// The index of a compile cut into scopes (编译范围): compile-scopes/index.json. Each scope is a complete compile of one slice of the selected cases
// (functions/compile-scopes.ts cuts them), and the index says which scope is next, where each scope's files are, and which deliveries are made.
// Where the files are, relative to the work folder:
//   open-compile.json, pipeline.json, plan-run/, recompose-run/, delivery-N/   scope 1, at the paths of a plain compile, so a set-aside, a renew and
//                                                                              a folder opened before the cut work as they did
//   compile-scopes/index.json                                                  this index
//   compile-scopes/<n>/open-compile.json, pipeline.json, plan-run/, ...        scope n, n >= 2, the same names in a folder of its own
//   delivery-final/                                                            the delivery over all scopes (the final step; its answer is kept in the index)
// The index is written whole, through a temporary file and a rename, so a launch killed on the way leaves the old one or the new one.
import { randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, normalize } from 'node:path';
import { refuse, scopeWords, type Cut, type Scope, type ScopeFile, type Skipped } from './compile-scopes.ts';
import { REPORT_FILES, STATUS, type Status } from './delivery.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { leftOut, type LeftOut, type StopKind } from './stop-words.ts';
import { failCall, isRecord } from './text.ts';

export const SCOPES = 'compile-scopes';
export const INDEX = join(SCOPES, 'index.json');
/** The directory of the delivery over all scopes. It does not match delivery-N, so the numbering of a scope's deliveries never counts it. */
export const FINAL_DELIVERY = 'delivery-final';
const SCHEMA = 'compile-scopes@1';
const DELIVERY = /^delivery-[1-9][0-9]*$/, DIGEST = /^[0-9a-f]{64}$/;

/**
 * What the first open freezes in the compile's record (open-compile.json, `selection`). The record carries more beside it that this module does not read.
 * `asked` is what the first launch named (its scope file, its exclusions), as namedCases of functions/round-position.ts gives it: the record's own `scope` is
 * the first slice, so a later launch is compared with this (decision 244) and not with the slice.
 */
export type Selection = { source: string; words?: string; cases: string[]; excluded: string[]; groups: string[][]; skipped: Skipped; asked?: string };
type ScopeNotes = {
  reviewed: Array<{ autoid: string; notes: string[] }>;
  excluded: LeftOut[];
};
export type Entry = Partial<ScopeNotes> & {
  slot: number; cases: string[];
  /** The scope's two runs, taken from its state when its delivery is recorded. */
  plan_run?: string; recompose_run?: string;
  /** The delivery directory, relative to the work folder, and the digest of its delivery.json. null when no delivery was made because every case of the scope ended excluded. */
  delivery?: string | null; sha256?: string | null;
  unwritten?: true; reasons?: string[];
};
/** The delivery over all scopes: its directory, the digest of its delivery.json and the answer the final step gave, which a later launch returns. */
export type Final = { delivery: typeof FINAL_DELIVERY; sha256: string; answer: Record<string, unknown> };
export type Schedule = {
  schema: typeof SCHEMA; subject: string;
  /** `src:` of the mind map's bytes as read at the first open; every scope is opened on it. */
  source: string; product: string; build: string; booking: string;
  /** The plan run of scope 1: the first run of the compile, which the recomposition runs of the later scopes follow (decision 258). */
  first: string;
  /** The words of the member's scope file, when there is one. */
  words?: string;
  cases: string[]; excluded: string[]; skipped: Skipped; scopes: Entry[]; complete: boolean; final?: Final;
};
export type Paths = { open: string; state: string; planDir: string; recomposeDir: string };
/** The part of a pipeline state that a delivery is recorded from. */
export type StateView = { plan_run: string; recompose_run: string; cases: Array<{ autoid: string; stage: string; title?: string; excluded?: string; stopped?: string; stop_kind?: StopKind; review?: string[] }> };
/** A case as its scope's delivery.json lists it. */
export type ReceiptCase = { autoid: string; title: string | null; status: Status; label: string };
export type ActiveScope = { slot: number; dir: string; number: number; total: number; complete: boolean; offset: number; scope: Scope };
export type ScheduleSummary = ScopeNotes & { totals: { cases: number } & Record<Status, number>; reply: string; delivery: string; files: string[]; cases: ReceiptCase[] };

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one, n) => one === b[n]);

/** The folder of a scope, relative to the work folder: scope 1 stays in the work folder itself. */
export const scopeDirectory = (slot: number): string => (slot === 0 ? '' : join(SCOPES, String(slot + 1)));
/** Whether `path` is delivery-N in the folder of scope `slot`, written the one way: the final step reads each delivery from the path recorded in the index. */
const isOwnDelivery = (slot: number, path: unknown): path is string => typeof path === 'string' && path === join(scopeDirectory(slot), basename(path)) && DELIVERY.test(basename(path));
/** The files of a scope that has a folder of its own (scope 2 and on), by the names every compile uses. */
export function scopeFiles(slot: number): Paths {
  const dir = scopeDirectory(slot);
  return { open: join(dir, 'open-compile.json'), state: join(dir, 'pipeline.json'), planDir: join(dir, 'plan-run'), recomposeDir: join(dir, 'recompose-run') };
}

function broken(path: string, what: string): never {
  return failCall('invalid_parameters', `${INDEX} 的 ${path} ${what}`, `${INDEX} 由流水线写，不手改`, { path });
}

/**
 * The mind map a run of the compile is opened on. A compile cut into scopes freezes the bytes of the mind map at its first open (its records name them as
 * `source`), so that every later run of every scope reads the same version, whatever is uploaded again meanwhile; any other compile opens its runs on the subject
 * the launch gave.
 */
export const subjectOf = (open: Record<string, unknown>): string => (typeof open.source === 'string' && open.source !== '' ? open.source : String(open.subject));

/** The cut as the compile's record freezes it. The member's exclude list is kept as the member gave it. */
export function selectionOf(cut: Cut, input: { scope?: ScopeFile; exclude?: readonly string[]; asked?: string }): Selection {
  return { source: cut.source, ...(input.scope === undefined ? {} : { words: input.scope.words }), cases: cut.cases, excluded: [...(input.exclude ?? [])], groups: cut.scopes.map((one) => one.cases), skipped: cut.skipped, ...(input.asked === undefined ? {} : { asked: input.asked }) };
}

/** The index of a compile that was just opened: every scope waits. `open` is the compile's record as open-compile.ts wrote it, `selection` the cut it froze there. */
export function initialSchedule(open: Record<string, unknown>, selection: Selection): Schedule {
  const text = (key: string): string => {
    const value = open[key];
    // A record without these was not written by open-compile.ts, and the index would carry the word 'undefined' for them.
    if (typeof value !== 'string' || !value) failCall('invalid_parameters', `open-compile.json 里的 ${key} 不是文字`, 'open-compile.json 由 open-compile.ts 写，不手改', { path: key });
    return value;
  };
  return {
    schema: SCHEMA, subject: text('subject'), source: selection.source, product: text('product'), build: text('build'), booking: text('booking'), first: text('plan_run'),
    ...(selection.words === undefined ? {} : { words: selection.words }),
    cases: [...selection.cases], excluded: [...selection.excluded], skipped: structuredClone(selection.skipped),
    scopes: selection.groups.map((cases, slot) => ({ slot, cases: [...cases] })), complete: false,
  };
}

/**
 * The index is whole and consistent with itself. These are the states that would make a launch go on wrongly: scopes that do not add up to the
 * cases (a case compiled twice or never), deliveries recorded out of order (the flow would skip the scope in between), a delivery that names no
 * file or digest to read it by, and a flag that says the compile is over when a scope still waits. Nothing is compared with the compile's record:
 * the two are written together at the first open and set aside together.
 */
export function validateSchedule(value: unknown): asserts value is Schedule {
  if (!isRecord(value) || value.schema !== SCHEMA) broken('schema', `不是 ${SCHEMA}`);
  for (const key of ['subject', 'source', 'product', 'build', 'booking', 'first']) if (typeof value[key] !== 'string' || !value[key]) broken(key, '不是文字');
  if (value.words !== undefined && typeof value.words !== 'string') broken('words', '不是文字');
  if (!isStrings(value.cases) || !value.cases.length || new Set(value.cases).size !== value.cases.length) broken('cases', '不是互不重复的测试用例编号列表');
  if (!isStrings(value.excluded)) broken('excluded', '不是测试用例编号列表');
  if (!isRecord(value.skipped) || !isStrings(value.skipped.duplicates) || !Number.isSafeInteger(value.skipped.unnumbered)) broken('skipped', '缺 duplicates 或 unnumbered');
  if (!Array.isArray(value.scopes) || !value.scopes.length) broken('scopes', '不是编译范围的列表');
  const flat: string[] = [];
  let waiting = false;
  for (const [i, row] of value.scopes.entries()) {
    const at = `scopes[${i}]`;
    if (!isRecord(row) || row.slot !== i || !isStrings(row.cases) || !row.cases.length) broken(at, `不是第 ${i + 1} 个编译范围的登记`);
    flat.push(...row.cases);
    if (row.delivery === undefined) { waiting = true; continue; }
    if (waiting) broken(`${at}.delivery`, '前面还有编译范围没有交付，这一个已经登记了交付');
    if (typeof row.plan_run !== 'string' || !row.plan_run || typeof row.recompose_run !== 'string' || !row.recompose_run) broken(at, '缺 plan_run 或 recompose_run');
    if (row.delivery === null) {
      if (row.unwritten !== true || row.sha256 !== null || !isStrings(row.reasons) || row.reasons.length !== row.cases.length || row.reasons.some((reason) => !reason)) broken(at, '没有交付，却缺每条测试用例的原因');
    } else {
      // The final step reads each delivery from the path recorded here, so the path has to be this scope's own.
      if (!isOwnDelivery(i, row.delivery) || typeof row.sha256 !== 'string' || !DIGEST.test(row.sha256) || row.unwritten !== undefined) broken(`${at}.delivery`, '不是这个编译范围自己的交付目录和摘要');
    }
  }
  if (!same(flat, value.cases)) broken('scopes', '各编译范围的测试用例合起来不是 cases');
  if (value.complete !== !waiting) broken('complete', '与各编译范围的交付登记不符');
  if (value.final !== undefined && (value.complete !== true || !isRecord(value.final) || value.final.delivery !== FINAL_DELIVERY || typeof value.final.sha256 !== 'string' || !DIGEST.test(value.final.sha256) || !isRecord(value.final.answer))) broken('final', '只能在全部编译范围交付以后登记，并带交付目录、摘要和答复');
}

export async function saveSchedule(index: Schedule): Promise<void> {
  validateSchedule(index);
  await mkdir(SCOPES, { recursive: true, mode: 0o700 });
  const temp = join(SCOPES, randomUUID() + '.tmp');
  try {
    await writeFile(temp, JSON.stringify(index, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temp, INDEX);
  } catch (error) { await rm(temp, { force: true }); throw error; }
}

/** The index of the compile whose record is `rootOpen`; null for a plain compile, which has one scope and no index. */
export async function readSchedule(rootOpen: string): Promise<Schedule | null> {
  if (!existsSync(rootOpen)) return null;
  const root: unknown = JSON.parse(await readFile(rootOpen, 'utf8'));
  const selection = isRecord(root) ? root.selection : undefined;
  if (!isRecord(root) || !isRecord(selection) || !Array.isArray(selection.groups) || selection.groups.length <= 1) return null;
  if (existsSync(INDEX)) {
    const index: unknown = JSON.parse(await readFile(INDEX, 'utf8'));
    validateSchedule(index);
    return index;
  }
  // The record is written first and the index second. A launch killed between the two leaves a record whose compile has no index, and without
  // this the compile would go on as a plain one and deliver its first scope as if it were all of it. The record holds everything the index has.
  const rebuilt = initialSchedule(root, selection as Selection);
  validateSchedule(rebuilt);
  return rebuilt;
}

/**
 * The scope that is next: the first without a delivery, or the last one when all are made. `offset` is the number of cases before it in the
 * selection, so a case's key in the work folder (cases/k, tasks/k, the labels of the agents) is its position in the selection, whichever scope it is in.
 */
export function activeScope(index: Schedule): ActiveScope {
  const at = index.complete ? index.scopes.length - 1 : index.scopes.findIndex((row) => row.delivery === undefined);
  const row = index.scopes[at]!, total = index.scopes.length;
  const offset = index.scopes.slice(0, at).reduce((n, earlier) => n + earlier.cases.length, 0);
  return {
    slot: row.slot, dir: scopeDirectory(row.slot), number: at + 1, total, complete: index.complete, offset,
    scope: { words: scopeWords({ words: index.words, number: at + 1, total, offset, count: row.cases.length }), cases: row.cases },
  };
}

/** The paths of the scope that is next. Scope 1 is at `root`, the paths the compile was launched with; the others are in their own folders. */
export function scopePaths(index: Schedule, root: Paths): Paths {
  const { slot } = activeScope(index);
  return slot === 0 ? root : scopeFiles(slot);
}

/**
 * Record the delivery of the scope that is next, from the state of that scope: its runs, and either the delivery directory with the digest of its
 * delivery.json, or no delivery at all for a scope whose every case ended excluded (the reasons are kept for the final report). Returns the
 * new index and leaves `index` as it was.
 */
export function recordDelivery(index: Schedule, state: StateView, delivery?: { path: string; sha256: string }): Schedule {
  const at = index.scopes.findIndex((row) => row.delivery === undefined);
  // Every scope has its delivery. Another record would be a delivery for no scope.
  if (at < 0) return failCall('invalid_parameters', `${INDEX} 里的编译范围都已经登记了交付`, '登记交付只用于还没有交付的编译范围', { path: 'scopes' });
  const next = structuredClone(index), row = next.scopes[at]!;
  // The state is the scope's own. Another scope's state would record this scope as delivered with the other scope's runs.
  if (!same(state.cases.map((c) => c.autoid), row.cases)) failCall('invalid_parameters', `--state 里的测试用例不是第 ${at + 1} 个编译范围的`, '--state 写这个编译范围自己的 pipeline.json', { path: '--state' });
  row.plan_run = state.plan_run;
  row.recompose_run = state.recompose_run;
  // The last scope's state alone cannot supply the review notes and exclusions for the whole selection on a restart.
  const reviewed = state.cases.flatMap(c => c.stage !== 'excluded' && c.review?.length ? [{ autoid: c.autoid, notes: [...c.review] }] : []);
  const excluded = state.cases.filter(c => c.stage === 'excluded').map(leftOut);
  if (reviewed.length) row.reviewed = reviewed;
  if (excluded.length) row.excluded = excluded;
  if (delivery === undefined) {
    // Without a delivery only a scope whose cases all ended excluded may be recorded. A case still in play would otherwise leave the compile without a word.
    const live = state.cases.filter((c) => c.stage !== 'excluded').length;
    if (live) failCall('invalid_parameters', `第 ${at + 1} 个编译范围还有 ${live} 条测试用例没有被排除，不能不交付就登记`, '这个编译范围先交付，再登记', { path: '--out' });
    row.delivery = null;
    row.sha256 = null;
    row.unwritten = true;
    row.reasons = state.cases.map((c) => c.excluded || '没有通过测试执行');
  } else {
    // These are the arguments --out and --result of the call. A wrong one is refused as that argument, and never reaches the index, where it would read as a file somebody edited.
    if (!isOwnDelivery(at, delivery.path)) refuse('--out', delivery.path, `第 ${at + 1} 个编译范围自己的交付目录，相对工作目录写成 ${join(scopeDirectory(at), 'delivery-N')}（N 是不带前导 0 的正整数）`);
    if (!DIGEST.test(delivery.sha256)) refuse('--result', delivery.sha256, `交付目录里 ${REPORT_FILES.summary} 的 64 位小写十六进制 SHA-256`);
    row.delivery = delivery.path;
    row.sha256 = delivery.sha256;
  }
  next.complete = next.scopes.every((one) => one.delivery !== undefined);
  validateSchedule(next);
  return next;
}

/** Record the delivery over all scopes: the final step has written it and the answer it gave is what a later launch returns. */
export function recordFinal(index: Schedule, final: Final): Schedule {
  const next = structuredClone(index);
  next.final = final;
  validateSchedule(next);
  return next;
}

/**
 * The cases of a scope as its delivery.json lists them. A finished delivery is one whose hints are all closed (assemble-delivery counts only such
 * deliveries, as finishedDeliveriesBefore): a delivery with a case still missing a fact means the flow stopped before it recorded it. The cases
 * have to be the scope's, in order: a delivery of other cases would make the final delivery miss or repeat cases without a word.
 */
export function receiptCases(cases: readonly string[], value: unknown, path: string): ReceiptCase[] {
  function wrong(what: string): never { return failCall('invalid_parameters', `${path} ${what}`, '用这个编译范围做完的交付目录重试', { path }); }
  if (!isRecord(value) || value.schema !== 'case-delivery@1' || !Array.isArray(value.cases)) wrong('不是 case-delivery@1');
  if (value.incomplete !== false) wrong('记着交付目录还缺项，不是做完的交付');
  const listed = value.cases.map((one: unknown) => {
    if (!isRecord(one) || typeof one.autoid !== 'string' || typeof one.status !== 'string' || !Object.hasOwn(STATUS, one.status)) wrong('里有认不出的测试用例记录');
    const status = one.status as Status;
    return { autoid: one.autoid as string, title: typeof one.title === 'string' ? one.title : null, status, label: STATUS[status] };
  });
  if (!same(listed.map((one) => one.autoid), cases)) wrong('里的测试用例不是这个编译范围的');
  return listed;
}

async function readReceipt(row: Entry): Promise<ReceiptCase[]> {
  const path = join(row.delivery!, REPORT_FILES.summary), bytes = await readFile(path);
  // The digest was noted when the delivery was made (finish-scope takes it from the answer of assemble-delivery). A delivery.json that differs now is not the one the scope's result was counted from.
  if (sha256(bytes) !== row.sha256) failCall('invalid_parameters', `${path} 的摘要与交付时记下的摘要不同`, '用这个编译范围做完的交付目录重试', { path });
  const value: unknown = JSON.parse(bytes.toString('utf8'));
  const cases = receiptCases(row.cases, value, path);
  // 56b580e921: a delivered workbook was changed and a repeat of position counted it as delivered. The file and dispatch it is
  // bound to are checked here, as in the old scope reader. The final tool independently verifies the same tuple against the Hub.
  const { readScopeReceipt } = await import('./scope-delivery.ts');
  const receipt = readScopeReceipt(value, { scope: row.slot + 1, directory: '', delivery: row.delivery! });
  for (const part of receipt.parts) {
    const dispatched = receipt.dispatches.some(d => d.run === part.run && d.job === part.job && d.plan_run === part.plan_run && d.sha256 === part.sha256 && same(d.items, part.items));
    if (!dispatched) failCall('invalid_parameters', `${path} 里的自动化用例 Excel 与执行记录对不上`, '用这个编译范围做完的交付目录重试', { path });
    const file = await open(part.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!(await file.stat()).isFile() || sha256(await file.readFile()) !== part.sha256)
        failCall('invalid_parameters', `${part.path} 的摘要与交付时记下的摘要不同`, '用这个编译范围做完的交付目录重试', { path: part.path });
    } finally { await file.close(); }
  }
  return cases;
}

/**
 * Say where the compile stands from the deliveries made so far: how the cases of the finished scopes ended, which are not delivered and why, and
 * where each scope's delivery is. `receipts` holds the cases of every scope that has a delivery directory, by slot.
 */
export function summarize(index: Schedule, receipts: ReadonlyMap<number, readonly ReceiptCase[]>): ScheduleSummary {
  const results: Array<ReceiptCase & { cause?: string }> = [];
  for (const row of index.scopes) {
    if (row.delivery === undefined) continue;
    if (row.delivery === null) {
      results.push(...row.cases.map((autoid, n) => ({ autoid, title: null, status: 'unrun' as const, label: STATUS.unrun, cause: row.excluded?.find((one) => one.autoid === autoid)?.cause ?? row.reasons?.[n] })));
      continue;
    }
    const listed = receipts.get(row.slot);
    if (listed === undefined) throw new Error(`第 ${row.slot + 1} 个编译范围已有交付目录，调用者没有给出它的 ${REPORT_FILES.summary} 里的测试用例`);
    results.push(...listed);
  }
  const totals = { cases: index.cases.length, accepted: 0, failed: 0, unsettled: 0, unrun: 0 };
  for (const one of results) totals[one.status]++;
  const left = index.scopes.filter((row) => row.delivery === undefined), pending = left.reduce((n, row) => n + row.cases.length, 0);
  const counts = (Object.keys(STATUS) as Status[]).filter((status) => totals[status]).map((status) => `${STATUS[status]} ${totals[status]} 条`).join('，');
  const reply = [
    `共 ${totals.cases} 条测试用例，分成 ${index.scopes.length} 个编译范围，做完 ${index.scopes.length - left.length} 个${counts ? '：' + counts : ''}${pending ? `；另有 ${pending} 条在还没有做完的编译范围里` : ''}。`,
    ...index.scopes.flatMap((row) => row.delivery === undefined ? [] : [`第 ${row.slot + 1} 个编译范围：${row.cases.length} 条测试用例，${row.delivery === null ? '没有生成自动化用例 Excel' : `交付目录 ${row.delivery}`}`]),
    ...results.filter((one) => one.status !== 'accepted').map((one) => `- ${one.autoid}${one.title ? ' ' + one.title : ''}：${one.cause ?? `${one.label}。`}`),
    `各编译范围的交付记录：${INDEX}`,
  ].join('\n');
  return { totals, reply, delivery: SCOPES, files: ['index.json'], cases: results.map(({ autoid, title, status, label }) => ({ autoid, title, status, label })),
    reviewed: index.scopes.flatMap(row => row.reviewed ?? []),
    // A case that the later runs of its scope left out can be delivered all the same, with a workbook that had passed before.
    excluded: index.scopes.flatMap(row => row.excluded ?? []).filter(one => !results.some(made => made.autoid === one.autoid && made.status === 'accepted')) };
}

export async function scopeSummary(index: Schedule): Promise<ScheduleSummary> {
  const receipts = new Map<number, ReceiptCase[]>();
  for (const row of index.scopes) if (typeof row.delivery === 'string') receipts.set(row.slot, await readReceipt(row));
  return summarize(index, receipts);
}

function isState(value: unknown): value is StateView {
  return isRecord(value) && typeof value.plan_run === 'string' && typeof value.recompose_run === 'string' && Array.isArray(value.cases) &&
    value.cases.every((one) => isRecord(one) && typeof one.autoid === 'string' && typeof one.stage === 'string');
}

/**
 * Record the delivery of the scope that is next and save the index. `open` is the compile's record, `state` the state of that scope. `delivery` is the
 * delivery directory the way assemble-delivery was given it (relative to the work folder) and `sha256` the digest of its delivery.json that it
 * answered; both, or neither for a scope that ended with every case excluded. The delivery has to be a finished one and to be what the digest says before it is recorded.
 */
export async function finishScope(input: { open: string; state: string; delivery?: string; sha256?: string }): Promise<{ complete: boolean; summary?: ScheduleSummary }> {
  const index = await readSchedule(input.open);
  // A plain compile has one scope and no index: there is nothing here to record a delivery in.
  if (index === null) return failCall('invalid_parameters', `${input.open} 记的编译没有分成几个编译范围`, '只有分了编译范围的编译才登记交付', { path: '--open' });
  // A directory without its digest cannot be checked against what was written, and a digest without a directory names nothing.
  if ((input.delivery === undefined) !== (input.sha256 === undefined)) failCall('invalid_parameters', '--out 和 --result 只写了一个', '--out 和 --result 一起写，或都不写', { path: input.delivery === undefined ? '--out' : '--result' });
  const state: unknown = JSON.parse(await readFile(input.state, 'utf8'));
  // Anything else would record a scope's runs from a file that is not its state.
  if (!isState(state)) return failCall('invalid_parameters', `${input.state} 不是 pipeline.ts 写的状态文件`, '--state 写这个编译范围的 pipeline.json', { path: '--state' });
  const path = input.delivery === undefined ? undefined : normalize(input.delivery).replace(/\/+$/, '');
  const next = recordDelivery(index, state, path === undefined ? undefined : { path, sha256: input.sha256! });
  if (path !== undefined) await readReceipt(next.scopes[index.scopes.findIndex((row) => row.delivery === undefined)]!);
  // The summary reads every earlier delivery again. It is made before the index is saved: a delivery that cannot be read leaves the index as it was, and the call can be made again.
  const summary = next.complete ? await scopeSummary(next) : undefined;
  await saveSchedule(next);
  return { complete: next.complete, ...(summary === undefined ? {} : { summary }) };
}
