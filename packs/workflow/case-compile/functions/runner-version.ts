import { createHash } from 'node:crypto';
import { isRecord } from './text.ts';
import { bindArguments } from './binding.ts';
import { runtimeMethod, type RuntimeContract } from './runtime-contract.ts';
import type { RuntimeProfile } from './profile.ts';
import type { PlanSlots, PlanStep } from './slots.ts';
import { canonicalJson } from './canonical-json.ts';

export const PROTOCOL = 'ist.excel.runtime@2';
export interface ObservationRule {
  id: string;
  minimum: string;
  resource?: string;
  equals: Record<string, number | boolean | string>;
  ranges?: Record<string,{minimum:number;maximum:number;valid_minimum:number;valid_maximum:number}>;
  reject_when?: Record<string,boolean>;
}
interface Method {
  object: string;
  method: string;
  minimum: string;
  parameters: Record<string, string>;
  contexts: Record<string, string>;
  observations: ObservationRule[];
}
export interface Certification {
  protocol: typeof PROTOCOL;
  interface_sha256: string;
  runners: Record<string,string>;
  minimum: string;
  recovery: string;
  initialization?: string;
  initialization_sha256?: string;
  cleanup?: string;
  registers?: string;
  checkpoint?: string;
  methods: Method[];
}
export interface Requirement { after: number; expectation: string; criterion: string }
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_@.-]{0,127}$/.test(value);
const version = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{7}-[1-9]\d{0,8}$/.test(v) &&
  new Date(Date.UTC(+v.slice(0,4), +v.slice(4,6)-1, +v.slice(6,8))).toISOString().slice(0,10).replaceAll('-', '') === v.slice(0,8);
export function compareVersions(a: string, b: string): number {
  return Number(a.slice(0,8)) - Number(b.slice(0,8)) || Number(a.slice(9)) - Number(b.slice(9));
}
const dictionary = (v: unknown, test: (value: unknown) => boolean) => isRecord(v) && Object.entries(v).every(([key,value]) => id(key) && test(value));
const only = (v: object, names: string[]) => Object.keys(v).every(key => names.includes(key));
export function validCertification(v: unknown, contract: RuntimeContract): v is Certification {
  if (!isRecord(v) || !only(v, ['protocol','interface_sha256','runners','minimum','recovery','initialization','initialization_sha256','cleanup','registers','checkpoint','methods']) ||
      v.protocol !== PROTOCOL || v.interface_sha256 !== contract.pinned.identity || !version(v.minimum) || !version(v.recovery) ||
      ![v.initialization,v.cleanup,v.registers,v.checkpoint].every(n => n === undefined || version(n)) ||
      !Array.isArray(v.methods) || v.methods.length === 0) return false;
  if (v.initialization_sha256 !== undefined && (!v.initialization || typeof v.initialization_sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(v.initialization_sha256))) return false;
  if (!isRecord(v.runners) || !Object.keys(v.runners).length ||
      Object.entries(v.runners).some(([release,sha]) => !version(release) || typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha))) return false;
  const seen = new Set<string>();
  for (const m of v.methods) {
    if (!isRecord(m) || !only(m, ['object','method','minimum','parameters','contexts','observations']) || !id(m.object) || !id(m.method) ||
        !version(m.minimum) || !dictionary(m.parameters, version) || !dictionary(m.contexts, version) || !Array.isArray(m.observations)) return false;
    const entry = runtimeMethod(contract, m.object, m.method), key = JSON.stringify([m.object,m.method]);
    if (!entry || seen.has(key) || !Object.keys(m.parameters as object).every(name => entry.parameters.some(p => p.name === name && !p.redacted))) return false;
    seen.add(key);
    const criteria = new Set<string>();
    for (const rule of m.observations) {
      if (!isRecord(rule) || !only(rule,['id','minimum','resource','equals','ranges','reject_when']) || !id(rule.id) || criteria.has(rule.id) ||
          !version(rule.minimum) || (rule.resource !== undefined && !id(rule.resource)) ||
          !dictionary(rule.equals, x => typeof x === 'boolean' || Number.isSafeInteger(x) || (typeof x === 'string' && /^[a-f0-9]{64}$/.test(x))) ||
          !Object.keys(rule.equals as object).length) return false;
      const bounds = ['minimum','maximum','valid_minimum','valid_maximum'];
      if (rule.ranges !== undefined && !dictionary(rule.ranges, r => isRecord(r) && only(r,bounds) &&
          bounds.every(k=>Number.isSafeInteger(r[k])) && Number(r.valid_minimum) <= Number(r.minimum) &&
          Number(r.minimum) <= Number(r.maximum) && Number(r.maximum) <= Number(r.valid_maximum))) return false;
      if (rule.reject_when !== undefined && !dictionary(rule.reject_when, value => typeof value === 'boolean')) return false;
      const names = [rule.equals,rule.reject_when,rule.ranges].flatMap(set => Object.keys(set ?? {}));
      if (names.length !== new Set(names).size) return false;
      criteria.add(rule.id);
    }
  }
  return true;
}

const methodFor = (cert: Certification, step: PlanStep) => cert.methods.find(m => m.object === step.object && m.method === step.method);
export function observationFor(profile: RuntimeProfile, step: PlanStep, criterion: string) {
  return profile.certification && methodFor(profile.certification, step)?.observations.find(rule => rule.id === criterion);
}

/** What keeps the criteria a plan binds from standing for its expectations: where in the plan, and in words what is seen there and what is taken, for people and for the model that writes the plan. */
export interface Unbound { path: string; message: string; english: string }
// A structured observation may replace a checkpoint only when every frozen expectation has a distinct binding.
// Do not reinterpret an author's explicit check operator as a successful execution.
/** The first thing that does not hold, or null. Told only that something did not, one writer of 2026-12-23 handed the same fault in five times. */
export function unboundOriginals(plan: PlanSlots, profile: RuntimeProfile, nodes: unknown, services?: unknown): Unbound | null {
  const rules = plan.execution_requirements ?? [], at = '/execution_requirements';
  const unbound = (path: string, message: string, english: string): Unbound => ({ path, message, english });
  if (!rules.length) return unbound(at, '一条也没有写', 'it is empty');
  if (!profile.certification) return unbound(at, '这个执行器没有登记判据，预期要写成断言', 'the runner of this run has no registered criteria: delete it and write an assertion for every expectation');
  const frozen = Array.isArray(nodes) ? nodes.filter(isRecord).filter((node) => typeof node.reference === 'string' && typeof node.text === 'string' && node.text) : [], references = frozen.map((node) => String(node.reference));
  if (!frozen.length || frozen.length !== (nodes as unknown[]).length || new Set(references).size !== references.length) return unbound(at, '这条用例没有逐条冻结的原始预期', 'this case has no expectations frozen one by one: delete it and write an assertion for every expectation');
  const own = plan.obligations?.length ? 'obligations' : plan.criteria?.length ? 'criteria' : undefined;
  if (own) return unbound(`/${own}`, `自动化用例里另外写了 ${own}：预期由登记的判据检查时，不再写断言和它们的依据`, `the plan has ${own} as well. A plan whose expectations are bound to registered criteria has no assertions of its own and no ${own}: delete those, or delete execution_requirements and write an assertion for every expectation`);
  // A register can check a configuration read-back before the author's observation.
  // That extra check cannot replace, assert or discharge any of the structured criteria.
  for (const [i, check] of plan.expects.entries()) {
    const step = plan.steps[check.after - 1], selected = plan.steps.findIndex(s => s.block_kind === 'SELECT_CELL' && s.save_as === check.register && s.object === step?.object);
    const readBack = check.register && check.operator === 'abs_found' && !check.criterion && !check.actual_register &&
      step && step.block_kind === 'EXPECT_FROM' && !step.cleanup && step.output && check.output === step.id &&
      rules.some(rule => rule.expectation === check.expectation && rule.after > check.after) &&
      selected >= 0 && plan.steps.slice(selected + 1, check.after - 1).some(s => !s.cleanup && s.block_kind === 'CONFIG' &&
        s.object === step.object && s.input_register === check.register);
    if (!readBack) return unbound(check.origin ?? `/expects/${i}`, '自动化用例里另外写了断言：预期由登记的判据检查时，只能再写一种断言，就是在这次观察之前，用 EXPECT_FROM 读回配置进去的单格', 'the plan has an assertion as well. A plan whose expectations are bound to registered criteria has none, except an EXPECT_FROM that reads back a configured cell before the observation. Delete the assertion, or delete execution_requirements and write an assertion for every expectation');
  }
  const listed = references.join(', '), again = rules.findIndex((rule, i) => rules.findIndex((one) => one.expectation === rule.expectation) !== i), unknown = rules.findIndex((rule) => !references.includes(rule.expectation));
  if (again >= 0) return unbound(`${at}/${again}/expectation`, `同一条预期绑了两次：${rules[again]!.expectation}`, `${rules[again]!.expectation} is bound twice; each expectation takes one entry`);
  if (unknown >= 0) return unbound(`${at}/${unknown}/expectation`, `这条用例没有这条预期：收到 ${rules[unknown]!.expectation}，允许 ${listed}`, `got ${rules[unknown]!.expectation}, which is no expectation of this case; allowed: ${listed}`);
  const left = frozen.find((node) => !rules.some((rule) => rule.expectation === node.reference));
  if (left) return unbound(at, `这条预期没有绑定：${String(left.reference)}（${String(left.text)}）。判据和断言不能各管一部分`, `${String(left.reference)} (${String(left.text)}) is not bound. Bind every expectation, or delete execution_requirements and write an assertion for every one`);
  for (const [i, row] of rules.entries()) {
    const step = plan.steps[row.after - 1], node = frozen.find((one) => one.reference === row.expectation)!;
    if (!step) return unbound(`${at}/${i}/after`, `收到第 ${row.after} 步，自动化用例只有 ${plan.steps.length} 步`, `got step ${row.after}; the plan has ${plan.steps.length}`);
    const place = step.origin ?? `/steps/${row.after - 1}`, call = `${step.object}.${step.method}`;
    if (node.declaration !== undefined) return unbound(`${at}/${i}/expectation`, `作者给这条预期写明了检查方式，要写成断言：${String(node.text)}`, `the author says how this expectation is checked, so it takes an assertion: ${String(node.text)}`);
    if (step.cleanup) return unbound(`${at}/${i}/after`, `第 ${row.after} 步是清理，判据要绑在观察预期的那一步`, `step ${row.after} is an undo; bind the step whose result shows the expectation`);
    const rule = observationFor(profile, step, row.criterion), known = profile.certification.methods.find((one) => one.object === step.object && one.method === step.method)?.observations.map((one) => one.id).join(', ');
    if (!rule) return unbound(`${at}/${i}/criterion`, `收到 ${row.criterion}，${call} 登记的判据是：${known || '没有'}`, `got ${row.criterion}; the criteria registered for ${call}: ${known || 'none'}`);
    if (plan.blocks.length && step.output !== true) return unbound(place.replace(/\/call$/, '/output'), `这一块没有写 output，判据没有输出可读；output 写本块的 id（${step.id}）`, `this block has no output for the criterion to read; write its own id there: ${step.id}`);
    if (rule.resource) {
      const matches = Array.isArray(services) ? services.filter(s => isRecord(s) && s.name === rule.resource) : [], file = matches[0]?.file;
      if (matches.length !== 1 || file && (rule.equals.bytes !== file.bytes || rule.equals.sha256 !== file.sha256)) return unbound(`${at}/${i}/criterion`, `${row.criterion} 要用的资源 ${rule.resource} 在这套测试环境里${matches.length === 1 ? '登记的文件和判据的不一样' : `登记了 ${matches.length} 份，要正好一份`}`, `${row.criterion} is about the resource ${rule.resource}, and this test environment ${matches.length === 1 ? 'registers another file for it' : `registers ${matches.length} of it, not one`}: take another criterion, or an assertion`);
    }
    const contexts = (profile.execution_contexts ?? []).filter(s => s.object === step.object && s.method === step.method).map(s => s.id);
    if (!contexts.includes(String(step.keywords.context))) return unbound(`${place}/keywords/context`, `收到 ${String(step.keywords.context ?? '没有')}，${call} 的受管会话有：${contexts.join('、') || '没有'}`, `got ${String(step.keywords.context ?? 'nothing')}; the managed sessions of ${call}: ${contexts.join(', ') || 'none'}`);
  }
  return null;
}
export const coversOriginals = (plan: PlanSlots, profile: RuntimeProfile, nodes: unknown, services?: unknown): boolean => unboundOriginals(plan, profile, nodes, services) === null;

/** A check registered with the runner on the results of its calls: the calls it is certified for, and in words what it takes. */
export interface ExecutionCriterion { id: string; calls: string[]; takes: string }
/** What a check of the runner takes, in words. A digest is told from another by its first characters. */
export function criterionTakes(rule: Pick<ObservationRule, 'equals' | 'ranges' | 'reject_when'>): string {
  const sorted = <T>(set: Record<string, T> | undefined): Array<[string, T]> => Object.entries(set ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  const shown = (value: number | boolean | string): string => (typeof value === 'string' && value.length > 12 ? `${value.slice(0, 12)}...` : String(value));
  const wanted = [...sorted(rule.equals).map(([name, value]) => `${name} is ${shown(value)}`), ...sorted(rule.ranges).map(([name, { minimum, maximum }]) => `${name} is ${minimum === maximum ? minimum : `${minimum} to ${maximum}`}`)];
  const refused = sorted(rule.reject_when).map(([name, value]) => `${name} is ${value}`);
  return `it passes only when ${wanted.join(', ')}${refused.length ? `, and not when ${refused.join(' or ')}` : ''}`;
}
export function executionCriteria(profile: Pick<RuntimeProfile, 'certification'> | null | undefined): ExecutionCriterion[] {
  const rows = new Map<string, ExecutionCriterion>();
  for (const { object, method, observations } of profile?.certification?.methods ?? []) for (const rule of observations) {
    const takes = criterionTakes(rule), key = `${rule.id} ${takes}`;
    const row = rows.get(key) ?? { id: rule.id, calls: [], takes };
    row.calls.push(`${object}.${method}`); rows.set(key, row);
  }
  return [...rows.values()];
}

export function initializationDigest(calls: NonNullable<RuntimeProfile['preparation']>): string {
  return createHash('sha256').update(canonicalJson(calls.map(({object,method,args,keywords}) =>
    [object,method,args,keywords]))).digest('hex');
}

export interface UsedCall extends PlanStep {
  autoid: string;
  row: number;
  initialization?: boolean;
  checkpoint?: boolean;
  expectations: Array<{ reference: string; text: string; rule?: ObservationRule }>;
}
export const requirementHeader = ['自动化编号','执行行','对象','方法','执行身份引用','清理','期望来源','期望摘要','判据与资源'];
export function executionSheet(cert: Certification, contract: RuntimeContract, calls: UsedCall[]) {
  if (!validCertification(cert, contract)) return null;
  const versions: Array<string | undefined> = [cert.minimum,cert.recovery];
  const rows = [requirementHeader];
  if (cert.initialization_sha256) {
    const prep = calls.filter(c => c.initialization);
    if (!prep.length || !calls.some(c => c.keywords.context !== undefined) ||
        initializationDigest(prep) !== cert.initialization_sha256) return null;
  }
  for (const call of calls) {
    const method = methodFor(cert,call), entry = runtimeMethod(contract,call.object,call.method);
    if (!method || !entry) return null;
    versions.push(method.minimum);
    for (const {name} of bindArguments(entry, call, '').values) versions.push(method.parameters[name]);
    if (call.initialization) versions.push(cert.initialization);
    if (call.cleanup) versions.push(cert.cleanup);
    if (call.input_register || call.save_as) versions.push(cert.registers);
    if (call.checkpoint) versions.push(cert.checkpoint);
    const context = call.keywords.context;
    if (context !== undefined) versions.push(method.contexts[context]);
    if (call.initialization && cert.initialization_sha256) {
      if (context !== undefined || call.row !== 0) return null;
      rows.push(['工作簿初始化','0',call.object,call.method,'','0','',initializationDigest([call]),
        canonicalJson([call.args,call.keywords])]);
      continue;
    }
    const base = [call.autoid, String(call.row), call.object, call.method, String(context ?? ''), call.cleanup ? '1' : '0'];
    if (!call.expectations.length) rows.push([...base,'','','']);
    for (const expect of call.expectations) {
      if (expect.rule) versions.push(expect.rule.minimum);
      rows.push([...base, expect.reference, createHash('sha256').update(expect.text).digest('hex'),
        expect.rule ? canonicalJson(expect.rule) : '']);
    }
  }
  if (!versions.every(version)) return null;
  const minimum = versions.sort(compareVersions).at(-1)!;
  if (!Object.keys(cert.runners).some(v => compareVersions(v,minimum) >= 0)) return null;
  return { minimum, rows };
}

export function expectationsOf(plan: PlanSlots, index: number, profile: RuntimeProfile, nodes: unknown): UsedCall['expectations'] {
  if (!plan.execution_requirements) {
    const groups = new Map<string, string[]>();
    for (const expect of plan.expects) {
      if (expect.after !== index + 1) continue;
      const list = groups.get(expect.quote.reference) ?? [];
      list.push(expect.quote.text);
      groups.set(expect.quote.reference, list);
    }
    const nodeList = Array.isArray(nodes) ? nodes : [];
    const out: UsedCall['expectations'] = [];
    for (const [reference, texts] of groups) {
      const unique = [...new Set(texts)];
      if (unique.length === 1) {
        out.push({ reference, text: unique[0]! });
      } else {
        const node = nodeList.find(n => isRecord(n) && n.reference === reference && typeof n.text === 'string');
        out.push({ reference, text: node ? node.text : unique.sort().join('\n') });
      }
    }
    return out;
  }
  return plan.execution_requirements.filter(e => e.after === index + 1).map(e => {
    const node = Array.isArray(nodes) && nodes.find(n => n.reference === e.expectation);
    return { reference: e.expectation, text: node.text, rule: observationFor(profile, plan.steps[index], e.criterion) };
  });
}
