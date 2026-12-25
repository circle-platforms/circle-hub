// Legacy methods select their own route and unnamed actor. A typed method route
// is evidence of the planned call, never an observation or an execution-context receipt.
import { actorFromPlan, unnamedSegment, type ExecutionScope } from './execution-context.ts';
import { isRecord } from './text.ts';
import { bindArguments } from './binding.ts';
import { listedEnglish, listed } from './refusal-form.ts';
import type { AllowedCall, RuntimeProfile } from './profile.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract, type RuntimeEntry } from './runtime-contract.ts';
import type { PlanStep } from './slots.ts';
import type { AuthorityGap } from './typed-authority.ts';

/** The unresolved names of a verified legacy partition route are never names of a managed session. */
export interface PartitionRoute { segment: { named: false }; identity: { from_plan: true } }
/** A verified global method route on a legacy executor, without a claimed managed actor. */
export interface LegacyGlobalRoute { segment: null; identity: { from_plan: true } }
export type VerifiedScope = ExecutionScope | PartitionRoute | LegacyGlobalRoute;
export interface VerifiedContext { execution_context?: VerifiedScope | null }

export function isPartitionRoute(value: unknown): value is PartitionRoute {
  return isRecord(value) && Object.keys(value).length === 2 && unnamedSegment(value.segment) && actorFromPlan(value.identity);
}
export function isLegacyGlobalRoute(value: unknown): value is LegacyGlobalRoute {
  return isRecord(value) && Object.keys(value).length === 2 && value.segment === null && actorFromPlan(value.identity);
}
export function isLegacyRoute(value: unknown): value is PartitionRoute | LegacyGlobalRoute {
  return isPartitionRoute(value) || isLegacyGlobalRoute(value);
}

interface LegacyCall { partition: boolean; device: string }
interface DeclaredRoute extends LegacyCall { method: RuntimeEntry; call: AllowedCall; line: string }

const partitionMethods = ['cmd_seg_config', 'cmd_seg_enable'];
const globalMethods = ['cmd_config', 'cmd_enable'];

function legacyProfile(profile: RuntimeProfile): boolean {
  return profile.certification === undefined &&
    (profile.execution_contexts === undefined || Array.isArray(profile.execution_contexts) && profile.execution_contexts.length === 0) &&
    !profile.allowed.some(call => Object.values(call.parameters).includes('execution_context'));
}

function deviceCall(contract: RuntimeContract, profile: RuntimeProfile, step: PlanStep): boolean {
  const call = profile.allowed.find(row => row.object === step.object && row.method === step.method);
  const method = runtimeMethod(contract, step.object, step.method);
  return Boolean(call && Object.values(call.parameters).includes('device_cli') ||
    method?.authority && Object.values(method.authority.parameters).some(parameter => parameter.role === 'device_cli') ||
    partitionMethods.includes(step.method) || globalMethods.includes(step.method) || step.method === 'cmd_eng' ||
    !call && !method && profile.seats.some(seat => seat.object === step.object));
}

function declaredRoute(contract: RuntimeContract, profile: RuntimeProfile, object: string, name: string, engineeringRead = false): DeclaredRoute | undefined {
  const partition = partitionMethods.includes(name);
  if (!legacyProfile(profile) || !partition && !globalMethods.includes(name) && !(engineeringRead && name === 'cmd_eng')) return;
  const seat = profile.seats.find(row => row.object === object);
  const call = profile.allowed.find(row => row.object === object && row.method === name);
  const method = runtimeMethod(contract, object, name);
  if (!seat || !call || !method?.authority || method.dispatch !== 'cmd_primitive') return;
  const authority = method.authority;
  if (Object.values(authority.parameters).some(parameter => parameter.role === 'execution_context')) return;
  const lines = Object.entries(call.parameters).filter(([, role]) => role === 'device_cli').map(([parameter]) => parameter);
  const typedLines = Object.entries(authority.parameters).filter(([, parameter]) => parameter.role === 'device_cli').map(([parameter]) => parameter);
  if (lines.length !== 1 || typedLines.length !== 1 || lines[0] !== typedLines[0]) return;
  return { partition, device: seat.device, method, call, line: lines[0]! };
}

/** Match only the methods already declared for the legacy device route, not a name that happens to contain "seg". */
export function legacyCall(contract: RuntimeContract, profile: RuntimeProfile, step: PlanStep, engineeringRead = false): LegacyCall | undefined {
  const route = declaredRoute(contract, profile, step.object, step.method, engineeringRead);
  if (!route || Object.hasOwn(step.keywords, 'context')) return;
  const executorProvided = new Set(Object.entries(route.call.parameters).filter(([, role]) => role === 'executor_return').map(([name]) => name));
  const bound = bindArguments(route.method, step, '', executorProvided);
  const line = bound.values.find(value => value.name === route.line);
  if (bound.problems.length || typeof line?.value !== 'string' || !line.value.trim()) return;
  return { partition: route.partition, device: route.device };
}

/** Find the first actual non-cleanup partition call; the rest of the plan is checked separately. */
function selectedDevice(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[]): string | undefined {
  for (const step of steps) {
    if (step.cleanup) continue;
    const route = legacyCall(contract, profile, step);
    if (route?.partition) return route.device;
  }
}

export function legacyPartitionSelected(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[]): boolean {
  return selectedDevice(contract, profile, steps) !== undefined;
}

function authorActions(sourceAtoms: unknown): ReadonlySet<string> {
  const atoms = Array.isArray(sourceAtoms) ? sourceAtoms : [];
  return new Set(atoms.flatMap(atom =>
    isRecord(atom) && atom.kind === 'action' && typeof atom.id === 'string' && atom.id ? [atom.id] : []));
}
function authorAction(step: PlanStep, actions: ReadonlySet<string>): boolean {
  const refs = step.author_step_refs;
  return !step.cleanup && !!refs?.length && refs.every(id => actions.has(id));
}
/** Select a real global DUT action linked to an action of the frozen author case. */
function selectedGlobalDevice(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[], actions: ReadonlySet<string>): string | undefined {
  for (const step of steps) {
    if (!authorAction(step, actions)) continue;
    const route = legacyCall(contract, profile, step);
    if (route && !route.partition) return route.device;
  }
}

export function legacyGlobalSelected(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown): boolean {
  return selectedGlobalDevice(contract, profile, steps, authorActions(sourceAtoms)) !== undefined;
}

/** Keep every device call on the selected global device, with only independently checked engineering reads supplementing its ordinary methods. */
export function legacyGlobalGaps(contract: RuntimeContract | undefined, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown, engineeringReads: ReadonlySet<number> = new Set()): AuthorityGap[] {
  const actions = authorActions(sourceAtoms);
  const device = contract && selectedGlobalDevice(contract, profile, steps, actions);
  if (!contract || device === undefined) return [{
    document: 'profile', pointer: '/execution_contexts', verdict: 'inconc',
    message: '测试用例没有写明用哪个身份操作全局配置，要有一个登记过的全局调用对应作者的动作，而且不能走受管会话；自动化用例里没有这样的调用',
    english: 'An unnamed global actor requires a registered legacy global call bound to an author action, with no managed-session authorization or certification.',
  }];
  const allowed = profile.allowed.flatMap(call => {
    const declared = declaredRoute(contract, profile, call.object, call.method);
    return declared?.device === device && !declared.partition ? [{ object: call.object, method: call.method }] : [];
  });
  const gaps: AuthorityGap[] = [];
  for (const [index, step] of steps.entries()) {
    if (!deviceCall(contract, profile, step)) continue;
    // Engineering reads can only supplement an already selected global route; they never select it.
    // One that the writer added carries out no action of the author and names none.
    const engineeringRead = engineeringReads.has(index) && step.method === 'cmd_eng' && !step.cleanup && (step.author_step_refs ?? []).every(id => actions.has(id));
    const route = legacyCall(contract, profile, step, engineeringRead);
    if (route?.device === device && !route.partition) continue;
    const names = allowed.map(call => `${call.object}.${call.method}`), received = `${step.object}.${step.method}`;
    gaps.push({
      document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail',
      requested: { object: step.object, method: step.method }, allowed_calls: allowed, allowed_seats: [device],
      message: `收到 ${received}；选定的设备 ${device} 上登记过的全局方法是 ${listed(names)}`,
      english: `Received ${received}. The registered global methods on selected device ${device} are ${listedEnglish(names)}.`,
    });
  }
  return gaps;
}

/**
 * Whether a global query may follow the commands of a partition. Switching a partition on moves the addresses of the device into it, and the session
 * of the administrator ends with them. An executor that takes this for its own doing says so in its rule; an older one fails the case for it.
 */
export const keepsGlobalSession = (contract: RuntimeContract): boolean => { const runtime = sourceDocument(contract)?.runtime; return isRecord(runtime) && runtime.global_session_after_partition === true; };

/** Re-run all calls against the current plan and locked catalog, including workbook regeneration. */
export function legacyPartitionGaps(contract: RuntimeContract | undefined, profile: RuntimeProfile, steps: readonly PlanStep[], reads: ReadonlySet<number> = new Set(), changes: ReadonlySet<number> = new Set()): AuthorityGap[] {
  const device = contract && selectedDevice(contract, profile, steps);
  if (!contract || device === undefined) return [{
    document: 'profile', pointer: '/execution_contexts', verdict: 'inconc',
    message: '测试用例没有写明是哪个分区，要有一个登记过的分区调用，而且不能走受管会话；自动化用例里没有这样的调用',
    english: 'An unnamed partition requires a registered legacy partition call, with no managed-session authorization or certification.',
  }];
  const gaps: AuthorityGap[] = [], inPartition = (step: PlanStep): boolean => { const route = legacyCall(contract, profile, step); return route?.device === device && route.partition; };
  const first = steps.findIndex(inPartition), keeps = keepsGlobalSession(contract);
  for (const [index, step] of steps.entries()) {
    if (!deviceCall(contract, profile, step)) continue;
    const route = legacyCall(contract, profile, step);
    // What only reads may stand in the global session, and so may a command that the product runs there alone.
    const outside = reads.has(index) || changes.has(index);
    if (route?.device === device && route.partition) continue;
    if (route?.device === device && outside) {
      if (keeps || index < first) continue;
      const call = `${step.object}.${step.method}`, place = steps[first]!.origin ?? '/steps/' + first;
      gaps.push({
        document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail', requested: { object: step.object, method: step.method },
        // The writer of a plan does not count the steps the program put in, so it is given the pointer of that command.
        message: `${call} 用全局会话，排在分区的第一条命令（第 ${first + 1} 步）后面。这个执行器切换到分区时会断开全局会话，再登录一次，并把用例记成失败，所以它的全局会话只接受第 ${first + 1} 步前面的命令`,
        english: `${call} uses the global session after the first command of the partition (${place}). This executor loses the global session when it switches the partition on, logs in again and records the case as failed: it takes commands in the global session only in front of ${place}.`,
      });
      continue;
    }
    const allowed = profile.allowed.flatMap(call => {
      const declared = declaredRoute(contract, profile, call.object, call.method);
      return declared?.device === device && (outside ? !declared.partition : declared.partition) ? [{object: call.object, method: call.method}] : [];
    });
    const names = allowed.map(call => `${call.object}.${call.method}`), received = `${step.object}.${step.method}`;
    gaps.push({
      document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail',
      requested: { object: step.object, method: step.method }, allowed_calls: allowed, allowed_seats: [device],
      message: `收到 ${received}；选定的设备 ${device} 上，${outside ? '在全局会话里执行这条命令' : '在这个分区里操作'}，登记过的方法是 ${listed(names)}`,
      english: `Received ${received}. The registered methods for ${outside ? 'this command in the global session' : 'the unnamed partition'} on selected device ${device} are ${listedEnglish(names)}.`,
    });
  }
  return gaps;
}
