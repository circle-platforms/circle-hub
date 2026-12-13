import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveCwdRoots, resolveExistingFileInsideCwd } from '../tools/workspace-path.ts';
import type { OversizedPlan } from './compile-capacity.ts';
import { RUN_ID } from './generated/skills/run-tools/hub-client/index.ts';
import { failCall, isRecord } from './text.ts';

export const SCOPES = 'compile-scopes';
export const INDEX = join(SCOPES, 'index.json');
type Row = Record<string, unknown>;
type OriginalScope = { words: string; cases: string[] };
export type Selection = { source: string; words: string; cases: string[]; excluded: string[]; request: string; groups: string[][] };
export type RetainedPlan = OversizedPlan & { plan_run: string; sha256: string; file: string };
export type ExclusionSource = { state: string; sha256: string; plan_run: string; recompose_run: string };
type Entry = {
  exclusions?: ExclusionSource; oversized?: RetainedPlan[];
  slot: number; cases: string[]; plan_run?: string; recompose_run?: string;
  delivery?: string | null; sha256?: string | null; unwritten?: true; reasons?: string[];
};
export type Schedule = {
  schema: 'compile-scopes@1'; subject: string; source: string; product: string; build: string; booking: string;
  first: string; request: string; words: string; cases: string[]; excluded: string[]; scopes: Entry[]; complete: boolean;
};
export const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const requestKey = (input: { subject: string; scope?: OriginalScope; exclude?: string[]; spec?: unknown; card: string }) =>
  digest(JSON.stringify([input.subject, input.scope?.words, input.scope?.cases, input.exclude, input.spec, input.card]));
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const mismatch = (file: string): never => failCall('invalid_parameters', file + ' 与本次编译的范围或原件不一致', '核对本次编译的原件、范围和交付记录');

export function initialSchedule(open: Row, selection: Selection): Schedule {
  return {
    schema: 'compile-scopes@1', subject: String(open.subject), source: selection.source, product: String(open.product),
    build: String(open.build), booking: String(open.booking), request: selection.request, first: String(open.plan_run),
    words: selection.words, cases: selection.cases, excluded: selection.excluded,
    scopes: selection.groups.map((cases, slot) => ({ slot, cases })), complete: false,
  };
}

export function validateSchedule(index: Schedule, root: Row): void {
  const frozen = root.selection;
  if (!isRecord(frozen) || index.schema !== 'compile-scopes@1' || index.first !== root.plan_run ||
      index.subject !== root.subject || index.product !== root.product || index.build !== root.build || index.booking !== root.booking ||
      index.request !== frozen.request || index.source !== frozen.source || index.words !== frozen.words ||
      !equal(index.cases, frozen.cases) || !equal(index.excluded, frozen.excluded) || !Array.isArray(index.scopes) ||
      !index.scopes.length || !equal(index.scopes.flatMap(row => row.cases), index.cases)) return mismatch(INDEX);
  const members = new Set(index.cases);
  if (members.size !== index.cases.length || index.excluded.some(id => members.has(id))) mismatch(INDEX);
  if (!Array.isArray(frozen.groups) || !equal(frozen.groups.flat(), index.cases)) return mismatch(INDEX);
  const slots = new Set<number>(), folders = new Set<string>();
  const original = new Map<string, number>();
  for (const [i, group] of frozen.groups.entries()) {
    if (!Array.isArray(group) || !group.length) mismatch(INDEX);
    for (const id of group) original.set(id, i);
  }
  let pending = false;
  for (const row of index.scopes) {
    if (!Number.isSafeInteger(row.slot) || row.slot < 0 || slots.has(row.slot) || !Array.isArray(row.cases) || !row.cases.length) mismatch(INDEX);
    const group = original.get(row.cases[0]);
    if (group === undefined || row.cases.some(id => original.get(id) !== group) ||
        !Number.isSafeInteger(row.slot * index.cases.length + row.cases.length) ||
        (row.slot < frozen.groups.length ? row.slot !== group || !equal(row.cases, frozen.groups[group]) :
          row.cases.length >= frozen.groups[group].length)) mismatch(INDEX);
    if (row.exclusions && (row.slot < frozen.groups.length || !RUN_ID.test(row.exclusions.plan_run) ||
        !RUN_ID.test(row.exclusions.recompose_run) || !/^[a-f0-9]{64}$/.test(row.exclusions.sha256))) mismatch(INDEX);
    if (row.oversized && (row.delivery !== null || !Array.isArray(row.oversized) ||
        row.oversized.some(plan => !row.cases.includes(plan.autoid)))) mismatch(INDEX);
    slots.add(row.slot);
    if (typeof row.delivery === 'string') {
      if (folders.has(row.delivery) || row.unwritten || !/^[a-f0-9]{64}$/.test(row.sha256 ?? '')) mismatch(INDEX);
      folders.add(row.delivery);
    }
    if (row.delivery === null && (row.sha256 !== null || !Array.isArray(row.reasons) ||
        row.reasons.length !== row.cases.length || row.reasons.some(reason => typeof reason !== 'string' || !reason))) mismatch(INDEX);
    if (row.delivery === undefined) pending = true;
    else if (pending || !row.plan_run || !row.recompose_run || (row.delivery === null ? !row.unwritten : !/^delivery-[1-9][0-9]*$/.test(row.delivery) || !row.sha256)) mismatch(INDEX);
  }
  if (index.complete !== !pending) mismatch(INDEX);
}

async function directory(path: string) {
  const stat = await lstat(path).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'ENOENT') throw err; });
  if (stat && !stat.isDirectory()) mismatch(path);
}

async function readRegular(path: string) {
  if (!(await lstat(path)).isFile()) mismatch(path);
  return readFile(path);
}

export async function saveSchedule(index: Schedule): Promise<void> {
  await directory(SCOPES);
  await mkdir(SCOPES, { recursive: true, mode: 0o700 });
  const temp = join(SCOPES, randomUUID() + '.tmp');
  await writeFile(temp, JSON.stringify(index, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(temp, INDEX);
}

export async function readSchedule(rootOpen: string): Promise<Schedule | null> {
  if (!existsSync(rootOpen)) return null;
  const root: unknown = JSON.parse(await readFile(rootOpen, 'utf8'));
  if (!isRecord(root) || !isRecord(root.selection)) return null;
  const selection = root.selection as Selection;
  await directory(SCOPES);
  if (!existsSync(INDEX)) {
    if (selection.groups.length <= 1) return null;
    if (existsSync(SCOPES)) mismatch(INDEX);
    const fresh = initialSchedule(root, selection);
    validateSchedule(fresh, root);
    return fresh;
  }
  const index = JSON.parse((await readRegular(INDEX)).toString('utf8')) as Schedule;
  validateSchedule(index, root);
  const { dir } = activeScope(index);
  if (dir) await directory(dir);
  return index;
}

export function activeScope(index: Schedule) {
  const i = index.complete ? index.scopes.length - 1 : index.scopes.findIndex(row => row.delivery === undefined);
  const row = index.scopes[i]!;
  const dir = row.slot === 0 ? '' : join(SCOPES, String(row.slot + 1));
  return {
    dir, number: i + 1, total: index.scopes.length, complete: index.complete,
    offset: row.slot * index.cases.length,
    scope: { words: index.words, cases: row.cases }, exclusions: row.exclusions,
  };
}

/** Keep previously excluded items in the original scope order without assigning a plan to them. */
export function includeExclusions(cases: string[], groups: string[][], excluded: ReadonlySet<string>): string[][] {
  if ([...excluded].some(id => !cases.includes(id)) || groups.length < 2 || groups.some(group => !group.length) || !equal(groups.flat(), cases.filter(id => !excluded.has(id)))) return mismatch(INDEX);
  const starts = new Set(groups.slice(1).map(group => group[0]));
  const result: string[][] = [[]];
  for (const id of cases) {
    if (starts.has(id)) result.push([]);
    result.at(-1)!.push(id);
  }
  return result;
}

/** The saved parent state is the evidence for an exclusion. The schedule cannot add one itself. */
export async function previousExclusions(source: ExclusionSource, cases: string[]): Promise<Row[]> {
  const path = resolveExistingFileInsideCwd(resolveCwdRoots(), source.state, '--state').canonical;
  const bytes = await readRegular(path);
  if (digest(bytes) !== source.sha256) mismatch(source.state);
  const prior = JSON.parse(bytes.toString('utf8'));
  if (prior.schema !== 'compile-pipeline@1' || prior.plan_run !== source.plan_run || prior.recompose_run !== source.recompose_run || !Array.isArray(prior.cases)) mismatch(source.state);
  const subset = new Set(cases), matching = prior.cases.filter((row: Row) => subset.has(String(row.autoid)));
  if (!equal(matching.map((row: Row) => row.autoid), cases)) mismatch(source.state);
  const omitted: Row[] = matching.filter((row: Row) => row.stage === 'excluded');
  if (!omitted.length || omitted.length === cases.length || omitted.some((row: Row) => typeof row.excluded !== 'string' || !row.excluded || row.prior || row.device_rounds)) mismatch(source.state);
  // An old accepted record, action, or pending gate must never count for the new recomposition run.
  return omitted.map(({ k, autoid, title, recompose, plan, stage, attempts, excluded, oversized }) =>
    ({ k, autoid, title, recompose, plan, stage, attempts, excluded, ...(oversized ? { oversized } : {}) }));
}

export function splitScope(index: Schedule, groups: string[][], originalCount = index.scopes.length, occupied: ReadonlySet<string> = new Set(), retained?: { source: ExclusionSource; excluded: ReadonlySet<string> }): void {
  const i = index.scopes.findIndex(row => row.delivery === undefined);
  const current = index.scopes[i];
  if (current && retained) groups = includeExclusions(current.cases, groups, retained.excluded);
  if (!current || groups.length < 2 || groups.some(group => !group.length) || !equal(groups.flat(), current.cases)) mismatch(INDEX);
  let next = index.scopes.reduce((n, row) => Math.max(n, row.slot + 1), originalCount);
  const fresh = (cases: string[]): Entry => {
    while (occupied.has(String(next + 1))) next++;
    return { slot: next++, cases };
  };
  // Keep the measured partition. For equally sized original ranges yet to open, the largest part that fit
  // is only a planning limit. Each new range still goes through the template check with its own ready plans.
  const limit = Math.max(...groups.map(group => group.length));
  index.scopes = index.scopes.flatMap((row, n) => {
    if (n === i) return groups.map(cases => {
      const part = fresh(cases);
      if (retained && cases.some(id => retained.excluded.has(id))) part.exclusions = retained.source;
      return part;
    });
    if (retained || n < i || row.slot >= originalCount || row.cases.length !== current.cases.length ||
        occupied.has(String(row.slot + 1)) || Object.keys(row).some(key => key !== 'slot' && key !== 'cases')) return [row];
    const parts: Entry[] = [];
    let start = 0;
    for (let remaining = Math.ceil(row.cases.length / limit); remaining > 0; remaining--) {
      const end = start + Math.ceil((row.cases.length - start) / remaining);
      parts.push(fresh(row.cases.slice(start, end)));
      start = end;
    }
    return parts;
  });
}

export function verifyScopeSource(open: Row, run: unknown, recompose: unknown, cases: string[]): void {
  if (typeof open.scope_source !== 'string') return;
  const subject = (value: Row) => Array.isArray(value.sources) && value.sources.some(slot => isRecord(slot) && slot.slot === 'subject' && slot.reference === open.scope_source);
  if (!isRecord(run) || !isRecord(recompose) || run.run !== open.plan_run || recompose.run !== open.recompose_run ||
      !subject(run) || !subject(recompose) || !equal(open.scope_cases, cases)) mismatch('run.json');
}

export function verifyRunIdentity(first: unknown, current: unknown): void {
  // Only per-scope names, selected items and timestamps may change. Keep the same versions and the same original bytes.
  if (!isRecord(first) || !isRecord(current)) return mismatch('run.json');
  for (const key of ['product', 'version', 'build', 'root', 'pack_digest', 'product_pack_digest']) {
    if (first[key] !== current[key]) mismatch('run.json');
  }
  const refs = (run: Row) => Array.isArray(run.sources) && run.sources.filter(s => isRecord(s) && s.slot !== 'recomposition_run' && s.slot !== 'recomposition_result').map(s => [s.slot, s.reference]);
  if (!equal(refs(first), refs(current))) mismatch('run.json');
}

export function capacityReason(plan: OversizedPlan): string {
  return '计划需要 ' + plan.required_rows + ' 行，工作簿模板可用 ' + plan.available_rows + ' 行，未上机';
}

export async function verifyOversized(value: unknown, autoid: string): Promise<RetainedPlan> {
  if (!isRecord(value) || value.autoid !== autoid || typeof value.plan_run !== 'string' || !RUN_ID.test(value.plan_run) ||
      typeof value.file !== 'string' || !/^cases\/\d+\/ready\/\d+\.json$/.test(value.file) ||
      !Number.isSafeInteger(value.required_rows) || !Number.isSafeInteger(value.available_rows) ||
      Number(value.available_rows) < 0 || Number(value.required_rows) <= Number(value.available_rows)) return mismatch(INDEX);
  const path = resolveExistingFileInsideCwd(resolveCwdRoots(), value.file, 'ready').canonical;
  if (digest(await readRegular(path)) !== value.sha256) mismatch(path);
  return value as RetainedPlan;
}

export async function readScopeReceipt(index: Schedule, row: Entry) {
  if (row.delivery === undefined) return mismatch(INDEX);
  if (row.delivery === null) for (const plan of row.oversized ?? []) await verifyOversized(plan, plan.autoid);
  if (row.delivery === null) return row.cases.map((autoid, n) => ({ autoid, status: 'unrun', verdict: 'none', cause: row.reasons?.[n] }));
  const path = join(row.delivery, 'delivery.json');
  await directory(row.delivery);
  const bytes = await readRegular(path);
  if (digest(bytes) !== row.sha256) mismatch(path);
  const receipt = JSON.parse(bytes.toString('utf8'));
  if (receipt.schema !== 'case-delivery@1' || receipt.incomplete !== false || receipt.build !== index.build ||
      receipt.scope?.words !== index.words || !equal(receipt.scope?.cases, row.cases) || !Array.isArray(receipt.cases) ||
      !equal(receipt.cases.map((c: Row) => c.autoid), row.cases)) mismatch(path);
  for (const c of receipt.cases) if (c.oversized) {
    if (c.status !== 'unrun' || c.dispatches.length) mismatch(path);
    c.cause = capacityReason(await verifyOversized(c.oversized, c.autoid));
  }
  for (const c of receipt.cases) if (c.status !== 'accepted' && !c.oversized && typeof c.model_claims?.cause === 'string') {
    c.cause = '模型的分析（未经确认）：' + c.model_claims.cause;
  }
  const passed = new Set(receipt.cases.filter((c: Row) => c.status === 'accepted' && c.verdict === 'pass').map((c: Row) => c.autoid));
  if (passed.size !== receipt.cases.filter((c: Row) => c.status === 'accepted').length) mismatch(path);
  for (const volume of receipt.pass_volumes ?? (receipt.pass_volume ? [receipt.pass_volume] : [])) {
    if (!/^case(?:-[1-9][0-9]*)?\.xlsx$/.test(volume.file) || volume.dispatched === false ||
        !receipt.dispatches.some((d: Row) => d.run === volume.run && d.job === volume.job && d.plan_run === volume.plan_run &&
          d.sha256 === volume.sha256 && equal(d.items, volume.items)) ||
        digest(await readRegular(join(row.delivery, volume.file))) !== volume.sha256 ||
        !volume.items.every((id: string) => passed.delete(id))) mismatch(path);
  }
  if (passed.size) mismatch(path);
  return receipt.cases as Row[];
}

export async function scopeSummary(index: Schedule) {
  const results: Row[] = [];
  for (const row of index.scopes) if (row.delivery !== undefined) results.push(...await readScopeReceipt(index, row));
  const count = (status: string) => results.filter(c => c.status === status).length;
  const totals = { cases: index.cases.length, accepted: count('accepted'), failed: count('failed'), unsettled: count('unsettled'), unrun: count('unrun') };
  const reply = [
    '原始用例 ' + totals.cases + ' 条，上机验证通过并交付 ' + totals.accepted + ' 条，未通过 ' + totals.failed + ' 条，无结论 ' + totals.unsettled + ' 条，未上机 ' + totals.unrun + ' 条。',
    ...index.scopes.flatMap((row, n) => row.delivery ? ['第 ' + (n + 1) + ' 份交付目录：' + row.delivery] : []),
    ...results.filter(c => c.status !== 'accepted').map(c => '- ' + c.autoid + ' ' + String(c.title ?? '') + ' ' + String(c.cause ?? c.label ?? '未上机')),
    '各份工作簿和报告的索引：' + INDEX,
  ].join('\n');
  return { totals, reply, delivery: SCOPES, files: ['index.json'], cases: results.map(c => ({ autoid: c.autoid, status: c.status, verdict: c.verdict })) };
}

export function scopePaths(index: Schedule, root: { open: string; state: string; recomposeDir: string; planDir: string }) {
  const part = activeScope(index);
  return part.dir ? {
    state: join(part.dir, 'pipeline.json'), open: join(part.dir, 'open-compile.json'),
    planDir: join(part.dir, 'plan-run'), recomposeDir: join(part.dir, 'recompose-run'),
  } : root;
}

/** Store a reference to a complete individual delivery. Never join workbooks from two different frozen scopes. */
export async function finishScope(input: { open: string; state: string; delivery?: string; sha256?: string }) {
  const index = await readSchedule(input.open);
  if (!index || index.complete) return mismatch(INDEX);
  const { dir } = activeScope(index);
  if (dir && input.state !== join(dir, 'pipeline.json')) return mismatch(input.state);
  const row = index.scopes.find(r => r.delivery === undefined)!;
  const state = JSON.parse(await readFile(input.state, 'utf8'));
  const active = JSON.parse(await readFile(state.open, 'utf8'));
  if (active.plan_run !== state.plan_run || active.recompose_run !== state.recompose_run || active.booking !== index.booking || active.build !== index.build || active.product !== index.product || !equal(active.scope?.cases, row.cases)) mismatch(input.state);
  if (!Array.isArray(state.cases) || !equal(row.cases, state.cases.map((c: Row) => c.autoid))) mismatch(input.state);
  row.plan_run = state.plan_run;
  row.recompose_run = state.recompose_run;
  if (input.delivery === undefined) {
    if (state.cases.some((c: Row) => c.stage !== 'excluded')) mismatch(input.state);
    const retained: RetainedPlan[] = [];
    for (const c of state.cases) if (c.oversized) retained.push(await verifyOversized(c.oversized, c.autoid));
    if (retained.length) row.oversized = retained;
    row.unwritten = true;
    row.reasons = state.cases.map((c: Row) => String(c.excluded ?? '未上机'));
    row.delivery = null;
    row.sha256 = null;
  } else {
    if (!/^delivery-[1-9][0-9]*$/.test(input.delivery) || !input.sha256) mismatch(INDEX);
    row.delivery = input.delivery;
    row.sha256 = input.sha256;
  }
  await readScopeReceipt(index, row);
  index.complete = index.scopes.every(r => r.delivery !== undefined);
  const summary = index.complete ? await scopeSummary(index) : undefined;
  await saveSchedule(index);
  return { complete: index.complete, summary };
}
