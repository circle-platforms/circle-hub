// Legacy methods select their own route and unnamed actor. A typed method route
// is evidence of the planned call, never an observation or an execution-context receipt.
import { actorFromPlan, unnamedSegment, type ExecutionScope } from './execution-context.ts';
import { isRecord } from './text.ts';
import { bindArguments } from './binding.ts';
import { listed } from './refusal-form.ts';
import type { AllowedCall, RuntimeProfile } from './profile.ts';
import { runtimeMethod, type RuntimeContract, type RuntimeEntry } from './runtime-contract.ts';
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

function declaredRoute(contract: RuntimeContract, profile: RuntimeProfile, object: string, name: string): DeclaredRoute | undefined {
  const partition = partitionMethods.includes(name);
  if (!legacyProfile(profile) || !partition && !globalMethods.includes(name)) return;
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
export function legacyCall(contract: RuntimeContract, profile: RuntimeProfile, step: PlanStep): LegacyCall | undefined {
  const route = declaredRoute(contract, profile, step.object, step.method);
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

/** Select a real global DUT action linked to an action of the frozen author case. */
function selectedGlobalDevice(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown): string | undefined {
  const atoms = Array.isArray(sourceAtoms) ? sourceAtoms : [];
  const actions = new Set(atoms.flatMap(atom =>
    isRecord(atom) && atom.kind === 'action' && typeof atom.id === 'string' && atom.id ? [atom.id] : []));
  for (const step of steps) {
    if (step.cleanup || !step.author_step_refs?.length || !step.author_step_refs.every(id => actions.has(id))) continue;
    const route = legacyCall(contract, profile, step);
    if (route && !route.partition) return route.device;
  }
}

export function legacyGlobalSelected(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown): boolean {
  return selectedGlobalDevice(contract, profile, steps, sourceAtoms) !== undefined;
}

/** Every device call, including cleanup, must use the declared global methods on that device. */
export function legacyGlobalGaps(contract: RuntimeContract | undefined, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown): AuthorityGap[] {
  const device = contract && selectedGlobalDevice(contract, profile, steps, sourceAtoms);
  if (!contract || device === undefined) return [{
    document: 'profile', pointer: '/execution_contexts', verdict: 'inconc',
    message: 'An unnamed global actor requires a registered legacy global call bound to an author action, with no managed-session authorization or certification.',
  }];
  const allowed = profile.allowed.flatMap(call => {
    const declared = declaredRoute(contract, profile, call.object, call.method);
    return declared?.device === device && !declared.partition ? [{ object: call.object, method: call.method }] : [];
  });
  const gaps: AuthorityGap[] = [];
  for (const [index, step] of steps.entries()) {
    if (!deviceCall(contract, profile, step)) continue;
    const route = legacyCall(contract, profile, step);
    if (route?.device === device && !route.partition) continue;
    gaps.push({
      document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail',
      requested: { object: step.object, method: step.method }, allowed_calls: allowed, allowed_seats: [device],
      message: `Received ${step.object}.${step.method}. The registered global methods on selected device ${device} are ${listed(allowed.map(call => `${call.object}.${call.method}`))}.`,
    });
  }
  return gaps;
}

/** Re-run all calls against the current plan and locked catalog, including workbook regeneration. */
export function legacyPartitionGaps(contract: RuntimeContract | undefined, profile: RuntimeProfile, steps: readonly PlanStep[], globalOnly: ReadonlySet<number> = new Set()): AuthorityGap[] {
  const device = contract && selectedDevice(contract, profile, steps);
  if (!contract || device === undefined) return [{
    document: 'profile', pointer: '/execution_contexts', verdict: 'inconc',
    message: 'An unnamed partition requires a registered legacy partition call, with no managed-session authorization or certification.',
  }];
  const gaps: AuthorityGap[] = [];
  for (const [index, step] of steps.entries()) {
    if (!deviceCall(contract, profile, step)) continue;
    const route = legacyCall(contract, profile, step);
    const readException = globalOnly.has(index);
    if (route?.device === device && (route.partition || readException)) continue;
    const allowed = profile.allowed.flatMap(call => {
      const declared = declaredRoute(contract, profile, call.object, call.method);
      return declared?.device === device && (readException ? !declared.partition : declared.partition) ? [{object: call.object, method: call.method}] : [];
    });
    gaps.push({
      document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail',
      requested: { object: step.object, method: step.method }, allowed_calls: allowed, allowed_seats: [device],
      message: `Received ${step.object}.${step.method}. The registered methods for ${readException ? 'this global-only read' : 'the unnamed partition'} on selected device ${device} are ${listed(allowed.map(call => `${call.object}.${call.method}`))}.`,
    });
  }
  return gaps;
}
