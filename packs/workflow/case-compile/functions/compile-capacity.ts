import { join } from 'node:path';
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import PROFILE from '../tables/runtime-profile-format.json' with { type: 'json' };
import WORKFLOW from '../workflow.json' with { type: 'json' };
import { downloadedTree } from '../tools/check-plan.ts';
import { planItems } from '../tools/submit-plans.ts';
import { bindArguments } from './binding.ts';
import { readTemplate, type TemplateBook } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { parseSubmittedJson, readSubmittedFileBytes } from './hub-retry.ts';
import { readLateFile } from './late.ts';
import { expandValue } from './length-literals.ts';
import { isPlanIr, loadRunLoweringInputs, lowerPlanIrRecord, resolveGroupInputs } from './plan-ir.ts';
import { allowedCall, type RuntimeProfile } from './profile.ts';
import { runtimeMethod, type RuntimeContract } from './runtime-contract.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { planDataOf } from './subject.ts';
import { failCall, isRecord, objectRefSha256 } from './text.ts';

const scopeSchema = WORKFLOW.parameters.find(p => p.name === 'scope')!.schema.properties!;
const scopeSize = Math.min(DISPATCH.max_items, scopeSchema.cases.maxItems);
type Scope = { words: string; cases: string[] };
type Limits = { maxItems?: number; together?: readonly (readonly string[])[] };

function invalid(path: string, actual: unknown, allowed: string): never {
  failCall('invalid_parameters', `${path} 收到 ${JSON.stringify(actual)?.slice(0, 100) ?? '未指定'}`, allowed, { path });
}

function capacity(maxItems: number | undefined): number {
  if (maxItems === undefined) return scopeSize;
  if (!Number.isSafeInteger(maxItems) || maxItems < 1) invalid('maxItems', maxItems, '每批用例数上限应为正整数');
  return Math.min(scopeSize, maxItems);
}

// Keep an explicitly linked interval intact, including any intervening cases. Overlapping intervals coalesce.
function groups(cases: readonly string[], together: Limits['together']): string[][] {
  const positions = new Map(cases.map((id, i) => [id, i]));
  const through = cases.map((_, i) => i);
  for (const [index, group] of (together ?? []).entries()) {
    const selected = group.flatMap(id => positions.has(id) ? [positions.get(id)!] : []);
    if (!selected.length) continue;
    if (selected.length !== group.length) invalid(`together[${index}]`, group, '同一组用例须全部纳入本次范围或全部留在范围外');
    const first = Math.min(...selected);
    through[first] = Math.max(through[first], ...selected);
  }
  const result: string[][] = [];
  for (let start = 0; start < cases.length;) {
    let end = through[start];
    for (let i = start + 1; i <= end; i++) end = Math.max(end, through[i]);
    result.push(cases.slice(start, end + 1));
    start = end + 1;
  }
  return result;
}

type Size = { rows: number; wait: number };
export type OversizedPlan = { autoid: string; required_rows: number; available_rows: number };
export type ScopeAssessment = { groups: string[][]; oversized: OversizedPlan[] };
type Budget = Size & { sizes: ReadonlyMap<string, Size>; tentative?: boolean; oversized?: OversizedPlan[] };

function partition(cases: string[], limits: Limits, budget?: Budget): string[][] {
  const max = capacity(limits.maxItems), parts: string[][] = [];
  let rows = 0, wait = 0;
  for (const group of groups(cases, limits.together)) {
    if (group.length > max) invalid('together', group.length, `按原始顺序同一组最多 ${max} 条用例`);
    let needed = 0, seconds = 0;
    if (budget) {
      for (const id of group) {
        const size = budget.sizes.get(id)!;
        needed += size.rows;
        seconds += size.wait;
      }
      if (seconds > budget.wait) invalid(`用例 ${group[0]} 所在组的等待秒数`, seconds, `每批声明的等待最多 ${budget.wait} 秒`);
      if (!budget.tentative && needed > budget.rows) {
        // A linked group that exceeds the limit is not evidence against any one of its cases.
        if (!budget.oversized || group.length !== 1) invalid(`用例 ${group[0]} 所在组的行数`, needed, `模板扣除准备和首尾行后最多容纳 ${budget.rows} 行`);
        budget.oversized.push({ autoid: group[0], required_rows: needed, available_rows: budget.rows });
      }
    }
    if (!parts.length || parts.at(-1)!.length + group.length > max || (budget && (rows + needed > budget.rows || wait + seconds > budget.wait))) {
      parts.push([]);
      rows = wait = 0;
    }
    parts.at(-1)!.push(...group);
    rows += needed;
    wait += seconds;
  }
  return parts;
}

// Split the caller's selection, never the source bytes. Every part is a complete scope for both workflow packs.
export function compileScopes(input: Limits & { report: unknown; words: string; scope?: Scope; exclude?: string[]; autoid?: string }): {
  source: string; cases: string[]; scopes: Scope[];
} {
  const { report, scope, autoid, exclude } = input;
  if (!isRecord(report) || report.schema !== 'mindmap-read@1' || !Array.isArray(report.cases)) invalid('report', null, '提供完整的 mindmap-read@1 脑图读取结果');
  const original = isRecord(report.normalization) ? report.normalization.before_sha256 : report.source_sha256;
  if (typeof original !== 'string' || !/^[0-9a-f]{64}$/.test(original) ||
      (isRecord(report.normalization) && report.normalization.after_sha256 !== report.source_sha256)) invalid('report.source_sha256', report.source_sha256, '保留原件及规整后的完整 SHA-256 摘要');
  if (Array.isArray(report.imprecise_autoids) && report.imprecise_autoids.length) invalid('report.imprecise_autoids', report.imprecise_autoids.length, '用例编号必须能从原件精确读取');
  if (autoid !== undefined && (scope || exclude?.length)) invalid('autoid', autoid, '单条编译不能同时指定范围或排除列表');
  const words = scope?.words ?? input.words;
  if (!words?.trim() || words.length > scopeSchema.words.maxLength) invalid('scope.words', words?.length, `范围原话应为 1 至 ${scopeSchema.words.maxLength} 个字符`);
  const available = new Set<string>();
  const duplicates = new Set(Array.isArray(report.duplicate_autoids) ? report.duplicate_autoids : []);
  for (const row of report.cases) {
    if (!isRecord(row) || !Array.isArray(row.excluded)) invalid('report.cases', null, '每条用例应保留脑图读取结果中的排除依据');
    if (row.excluded.length || row.autoid === null) continue;
    const id = row.autoid;
    if (typeof id !== 'string' || !id || id.length > scopeSchema.cases.items.maxLength || row.malformed_autoid) invalid('report.cases.autoid', id, '提供原件中符合运行环境配置的文字编号');
    if (available.has(id)) duplicates.add(id);
    available.add(id);
  }
  for (const id of duplicates) available.delete(id);
  function selection(ids: string[], path: string, from: ReadonlySet<string>): Set<string> {
    if (!Array.isArray(ids) || !ids.length) invalid(path, ids, '提供非空用例编号列表');
    const selected = new Set<string>();
    for (const [i, id] of ids.entries()) {
      if (selected.has(id) || !from.has(id)) invalid(`${path}[${i}]`, id, '提供本次范围内唯一且可编译的原始用例编号');
      selected.add(id);
    }
    return selected;
  }
  const wanted = autoid !== undefined ? selection([autoid], 'autoid', available) : scope ? selection(scope.cases, 'scope.cases', available) : available;
  const omitted = exclude?.length ? selection(exclude, 'exclude', wanted) : new Set<string>();
  const cases = [...available].filter(id => wanted.has(id) && !omitted.has(id));
  if (!cases.length) invalid('scope.cases', 0, '范围内须至少保留一个有唯一原始编号的用例');
  return { source: 'src:' + original, cases, scopes: partition(cases, input).map(cases => ({ words, cases })) };
}

type PlanLimits = Limits & { maxWaitSeconds?: number };
type WorkbookInput = PlanLimits & { ready: Array<{ autoid: string; slots: unknown }>; contract: RuntimeContract; profile: RuntimeProfile };
type PlanInput = PlanLimits & { planDir: string; plans: string; cases: string[]; planRun?: string };

function caseRows(book: TemplateBook, preparation: number): number {
  const template = readTemplate(book);
  return Math.min(FORMAT.max_rows, template.lastRow - template.headerRow) - 2 - preparation;
}

// The profile first becomes readable with the first plan run. Keep that run's exact scope. For later cases
// reserve an action and its cleanup, a wait, observation and assertion per expectation, and a separator.
// This is only a scheduling budget. Even an oversized group gets a turn so its actual plan can be measured.
export function pendingScopes(original: string[][], report: unknown, digest: string, bytes: Uint8Array, together?: Limits['together']): string[][] {
  if (original.length < 2 || !isRecord(report) || !Array.isArray(report.cases) || sha256(bytes) !== digest) return original;
  let rows: number;
  try {
    const profile = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (profile?.schema !== PROFILE.profile_schema || (profile.preparation !== undefined && !Array.isArray(profile.preparation))) return original;
    rows = caseRows(profile.workbook, profile.preparation?.length ?? 0);
  } catch { return original; }
  if (rows <= 0) return original;
  const sizes = new Map<string, Size>();
  for (const item of report.cases) {
    if (!isRecord(item) || typeof item.autoid !== 'string' || !Array.isArray(item.atoms)) continue;
    let actions = 0, expectations = 0;
    for (const atom of item.atoms) {
      if (!isRecord(atom)) return original;
      if (atom.kind === 'action') actions++;
      if (atom.kind === 'expectation') expectations++;
    }
    sizes.set(item.autoid, { rows: 2 * Math.max(1, actions) + 3 * Math.max(1, expectations) + 1, wait: 0 });
  }
  const pending = original.slice(1).flat();
  if (pending.some(id => !sizes.has(id))) return original;
  const maxItems = original.reduce((max, group) => Math.max(max, group.length), 0);
  return [original[0], ...partition(pending, { maxItems, together }, { rows, sizes, wait: Infinity, tentative: true })];
}

// Only explicit waits count against this budget. These are not a prediction of device or model time.
function waitSeconds(slots: PlanSlots, contract: RuntimeContract, profile: RuntimeProfile): number {
  let seconds = 0;
  for (const step of slots.steps) {
    const call = allowedCall(profile, step.object, step.method);
    if (!call || !Object.values(call.parameters).includes('wait')) continue;
    const method = runtimeMethod(contract, step.object, step.method);
    if (!method) invalid('method', step.method, '使用冻结合约中声明的等待方法');
    for (const arg of bindArguments(method, step, '/steps').values) {
      if (call.parameters[arg.name] !== 'wait') continue;
      const n = Number(arg.value);
      if (!Number.isSafeInteger(n) || n < 1 || profile.max_wait_seconds === null || n > profile.max_wait_seconds) invalid(arg.pointer, arg.value, '等待应为运行环境配置上限内的正整数秒');
      seconds += n;
    }
  }
  return seconds;
}

// renderWorkbookXlsx writes a description and a closing row per volume and one separator per case.
function measure(input: WorkbookInput, oversized?: OversizedPlan[]): string[][] {
  const { contract, profile, ready, maxWaitSeconds } = input;
  if (maxWaitSeconds !== undefined && (!Number.isSafeInteger(maxWaitSeconds) || maxWaitSeconds < 0)) invalid('maxWaitSeconds', maxWaitSeconds, '每批等待秒数应为非负整数');
  const template = profile.workbook.template;
  if (!template || sha256(Buffer.from(template.xlsx_base64, 'base64')) !== template.sha256 ||
      profile.digest !== contract.pinned.identity || profile.runtimeVersion !== contract.runtimeVersion) {
    invalid('run.groups', null, '使用本次编写运行冻结的合约、清单和运行环境配置');
  }
  const rows = caseRows(profile.workbook, profile.preparation?.length ?? 0);
  if (!Number.isSafeInteger(rows) || rows <= 0) invalid('run.groups', rows, '使用本次编写运行冻结的合约、清单和运行环境配置');
  const sizes = new Map<string, Size>();
  for (const [index, { autoid, slots }] of ready.entries()) {
    if (!autoid || sizes.has(autoid)) invalid('autoid', autoid, '每条就绪计划应有唯一的原始用例编号');
    const read = readSlots(slots);
    if (!read.ok) invalid(`--plans[${index}]`, autoid, read.problems[0].message);
    const plan = read.slots;
    if (plan.bucket !== profile.bed || !plan.expects.length || plan.expects.some(e => e.after < 1 || e.after > plan.steps.length)) {
      invalid(`--plans[${index}]`, autoid, '提供本次运行的完整计划');
    }
    sizes.set(autoid, { rows: plan.steps.length + plan.expects.length + 1, wait: maxWaitSeconds === undefined ? 0 : waitSeconds(plan, contract, profile) });
  }
  return partition([...sizes.keys()], input, { rows, wait: maxWaitSeconds ?? Infinity, sizes, oversized });
}

export function workbookScopes(input: WorkbookInput): string[][] {
  return measure(input);
}

// Oversized cases stay in source order as singletons. They must not be submitted.
export function assessWorkbookScopes(input: WorkbookInput): ScopeAssessment {
  const oversized: OversizedPlan[] = [];
  return { groups: measure(input, oversized), oversized };
}

// Read the frozen run and all ready plans once, before the first submission. No workbook or remote action is produced here.
async function readPlans(input: PlanInput): Promise<WorkbookInput> {
  const { planDir, plans, cases } = input;
  const path = join(planDir, 'run.json');
  const run = parseSubmittedJson('run', path, await readSubmittedFileBytes(path, 'run'), '核对本次运行');
  if (!isRecord(run) || typeof run.run !== 'string' || (input.planRun !== undefined && run.run !== input.planRun) ||
      !Array.isArray(run.items) || !cases.length || run.items.length !== cases.length) invalid('run.items', cases.length, '就绪计划应完整覆盖本次运行的原始用例');
  const objects = await loadRunLoweringInputs(planDir, run);
  const inputs = resolveGroupInputs(run, objects);
  if (!inputs) invalid('run.groups', run.run, '使用本次编写运行冻结的合约、清单和运行环境配置');
  for (const slot of ['contract', 'inventory', 'profile']) {
    const digest = objectRefSha256(inputs.group[slot === 'inventory' ? 'manifest' : slot]);
    const sources = Array.isArray(run.sources) ? run.sources.filter(row => isRecord(row) && row.slot === slot) : [];
    if (!digest || sources.length !== 1 || sources[0].reference !== 'src:' + digest) invalid('run.groups', run.run, '使用本次编写运行冻结的合约、清单和运行环境配置');
  }
  const held = await planItems(plans);
  if (held.length !== cases.length) invalid('--plans', held.length, `本次运行应有 ${cases.length} 份就绪计划`);
  const byItem = new Map(held.map(record => [record.item, record]));
  const catalog = held.some(isPlanIr) ? await downloadedTree(planDir, run) : undefined;
  const late = readLateFile(planDir, run.run);
  const ready = run.items.map((item, index) => {
    const id = cases[index];
    if (!isRecord(item) || !isRecord(item.fields) || item.fields.autoid !== id) invalid(`run.items[${index}]`, id, '使用冻结运行中的原始用例顺序');
    const raw = byItem.get(item.id);
    if (raw?.handling !== 'handled') invalid(`--plans[${index}]`, id, '为本次运行的每条用例提供一份就绪计划');
    byItem.delete(item.id);
    const expanded = expandValue(raw).value;
    if (!isRecord(expanded)) invalid(`--plans[${index}]`, id, '提供本次运行的完整计划');
    const record = isPlanIr(expanded) ? lowerPlanIrRecord(expanded, { run, item, catalog, late, objects }) : { ok: true as const, value: expanded };
    if (!record.ok) invalid(`--plans[${index}]`, id, record.problems[0].message);
    const payload = { ...record.value };
    if (!isRecord(payload.slots) || !Array.isArray(payload.slots.plan) || payload.slots.plan.length !== 1) invalid(`--plans[${index}]`, id, '提供本次运行的完整计划');
    return { autoid: id, slots: planDataOf(payload) };
  });
  return { ...input, ready, contract: inputs.contract, profile: inputs.profile };
}

export async function plannedScopes(input: PlanInput): Promise<string[][]> {
  return workbookScopes(await readPlans(input));
}

export async function assessPlannedScopes(input: PlanInput): Promise<ScopeAssessment> {
  return assessWorkbookScopes(await readPlans(input));
}
