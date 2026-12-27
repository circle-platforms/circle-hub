// Legacy methods select their own route and unnamed actor. A typed method route
// is evidence of the planned call, never an observation or an execution-context receipt.
import { actorFromPlan, contextName, unnamedSegment, type ExecutionScope } from './execution-context.ts';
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
/** An action of a case whose actions run in different scopes, with the one it runs in, on the same executors. */
export interface RoutePart { atom_id: string; segment: null | { named: false }; identity: { from_plan: true } }
export type VerifiedScope = ExecutionScope | PartitionRoute | LegacyGlobalRoute | RoutePart[];
export interface VerifiedContext { execution_context?: VerifiedScope | null }

export function isPartitionRoute(value: unknown): value is PartitionRoute {
  return isRecord(value) && Object.keys(value).length === 2 && unnamedSegment(value.segment) && actorFromPlan(value.identity);
}
export function isLegacyGlobalRoute(value: unknown): value is LegacyGlobalRoute {
  return isRecord(value) && Object.keys(value).length === 2 && value.segment === null && actorFromPlan(value.identity);
}
export function isRouteParts(value: unknown): value is RoutePart[] {
  return Array.isArray(value) && value.length > 1 && value.every(part => isRecord(part) && Object.keys(part).length === 3 && contextName(part.atom_id) && (part.segment === null || unnamedSegment(part.segment)) && actorFromPlan(part.identity)) &&
    new Set(value.map(part => JSON.stringify([part.atom_id, part.segment === null]))).size === value.length;
}
export function isLegacyRoute(value: unknown): value is PartitionRoute | LegacyGlobalRoute | RoutePart[] {
  return isPartitionRoute(value) || isLegacyGlobalRoute(value) || isRouteParts(value);
}

interface LegacyCall { partition: boolean; device: string }
interface DeclaredRoute extends LegacyCall { method: RuntimeEntry; call: AllowedCall; line: string }

const partitionMethods = ['cmd_seg_config', 'cmd_seg_enable'];
const globalMethods = ['cmd_config', 'cmd_enable', 'cmd_eng'];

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
    partitionMethods.includes(step.method) || globalMethods.includes(step.method) ||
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

/** Which of the two kinds of methods the environment registers: those of the global session (false) and those of a partition (true). */
export const legacyKinds = (contract: RuntimeContract, profile: RuntimeProfile): Set<boolean> =>
  new Set(profile.allowed.flatMap(({ object, method }) => { const route = declaredRoute(contract, profile, object, method); return route ? [route.partition] : []; }));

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

/** Whether a real global call carries out an action of the frozen author case. */
export function legacyGlobalSelected(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown): boolean {
  const atoms = Array.isArray(sourceAtoms) ? sourceAtoms : [];
  const actions = new Set(atoms.flatMap(atom =>
    isRecord(atom) && atom.kind === 'action' && typeof atom.id === 'string' && atom.id ? [atom.id] : []));
  return steps.some(step => !step.cleanup && !!step.author_step_refs?.length && step.author_step_refs.every(id => actions.has(id)) && legacyCall(contract, profile, step)?.partition === false);
}

/**
 * Hold every device call against the registered global methods of its own device. The global session is a scope and no choice of a device or of a level: until 3.47.0 a case with this scope was kept to the device of its first global
 * call, and its commands of the engineer level to those that read. On 2026-12-26 no plan on two devices could pass, and none that configures at that level. What a command may do is checked for its own step, whatever the scope.
 */
export function legacyGlobalGaps(contract: RuntimeContract | undefined, profile: RuntimeProfile, steps: readonly PlanStep[], sourceAtoms: unknown): AuthorityGap[] {
  if (!contract || !legacyGlobalSelected(contract, profile, steps, sourceAtoms)) return [{
    document: 'profile', pointer: '/execution_contexts', verdict: 'inconc',
    message: '测试用例没有写明用哪个身份操作全局配置，要有一个登记过的全局调用对应作者的动作，而且不能走受管会话；自动化用例里没有这样的调用',
    english: 'An unnamed global actor requires a registered legacy global call bound to an author action, with no managed-session authorization or certification.',
  }];
  const gaps: AuthorityGap[] = [];
  for (const [index, step] of steps.entries()) {
    // The method alone is asked for here: a fault in the arguments of a call has a refusal of its own.
    if (!deviceCall(contract, profile, step) || declaredRoute(contract, profile, step.object, step.method)?.partition === false) continue;
    const allowed = profile.allowed.filter(({ object, method }) => object === step.object && declaredRoute(contract, profile, object, method)?.partition === false).map(({ object, method }) => ({ object, method }));
    const names = allowed.map(call => `${call.object}.${call.method}`), received = `${step.object}.${step.method}`;
    gaps.push({
      document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail',
      requested: { object: step.object, method: step.method }, allowed_calls: allowed,
      message: `收到 ${received}；${step.object} 登记过的全局方法是 ${listed(names)}`,
      english: `Received ${received}. The registered global methods of ${step.object} are ${listedEnglish(names)}.`,
    });
  }
  return gaps;
}

/**
 * Whether a global query may follow the commands of a partition. Switching a partition on moves the addresses of the device into it, and the session
 * of the administrator ends with them. An executor that takes this for its own doing says so in its rule; an older one fails the case for it.
 */
export const keepsGlobalSession = (contract: RuntimeContract): boolean => { const runtime = sourceDocument(contract)?.runtime; return isRecord(runtime) && runtime.global_session_after_partition === true; };

/** A call in the global session behind the first command of the partition, on an executor that loses that session there. */
function sessionLost(steps: readonly PlanStep[], index: number, first: number): AuthorityGap {
  const step = steps[index]!, call = `${step.object}.${step.method}`, place = steps[first]!.origin ?? '/steps/' + first;
  return {
    document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail', requested: { object: step.object, method: step.method },
    // The writer of a plan does not count the steps the program put in, so it is given the pointer of that command.
    message: `${call} 用全局会话，排在分区的第一条命令（第 ${first + 1} 步）后面。这个执行器切换到分区时会断开全局会话，再登录一次，并把用例记成失败，所以它的全局会话只接受第 ${first + 1} 步前面的命令`,
    english: `${call} uses the global session after the first command of the partition (${place}). This executor loses the global session when it switches the partition on, logs in again and records the case as failed: it takes commands in the global session only in front of ${place}.`,
  };
}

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
      if (!keeps && index >= first) gaps.push(sessionLost(steps, index, first));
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

/** Which kind of method this is on the device of the object: one of a partition (true) or of the global session (false). Undefined for any other. */
export const legacyKindOf = (contract: RuntimeContract, profile: RuntimeProfile, object: string, method: string): boolean | undefined => declaredRoute(contract, profile, object, method)?.partition;

/** What a call is on a device that has command lines, where it is none itself: work on it, a look at it, or a cell taken from an earlier output, which is sent to no device. */
function otherDeviceCalls(contract: RuntimeContract, profile: RuntimeProfile): (step: PlanStep) => 'work' | 'look' | 'cell' | undefined {
  const devices = new Set(profile.allowed.flatMap(call => declaredRoute(contract, profile, call.object, call.method)?.device ?? []));
  return step => {
    if (!devices.has(profile.seats.find(seat => seat.object === step.object)?.device ?? '')) return;
    const roles = Object.values(profile.allowed.find(call => call.object === step.object && call.method === step.method)?.parameters ?? {});
    return roles.includes('cell_source') ? 'cell' : roles.includes('device_readonly_shell') ? 'look' : 'work';
  };
}

/** The actions of the partition that no call on a device names, in a plan without a command there. Whether a client carries them out, or nothing does, the plan does not say. */
export function clientOnlyActions(contract: RuntimeContract, profile: RuntimeProfile, steps: readonly PlanStep[], parts: readonly RoutePart[]): string[] {
  const other = otherDeviceCalls(contract, profile), calls = steps.filter(step => !step.cleanup).flatMap(step => {
    const route = declaredRoute(contract, profile, step.object, step.method), kind = route ? 'line' : other(step);
    return kind && kind !== 'cell' ? [{ partition: route?.partition === true, refs: step.author_step_refs ?? [] }] : [];
  });
  return calls.some(({ partition }) => partition) ? [] : [...new Set(parts.filter(part => part.segment !== null).map(part => part.atom_id))].filter(id => !calls.some(({ refs }) => refs.includes(id)));
}

/**
 * The same for a case whose actions run in different scopes, such as one that sets up a partition in the global session and works in it from then on. Each device call is held to the scope of the actions that it carries out, and one that names
 * none to the scopes of the case. Until 3.48.0 such a record was read for managed sessions alone, and where the environment has none every plan of the case was refused, with a word that named neither the action nor what was missing.
 */
export function legacyPartsGaps(contract: RuntimeContract | undefined, profile: RuntimeProfile, steps: readonly PlanStep[], parts: readonly RoutePart[], sourceAtoms: unknown, reads: ReadonlySet<number> = new Set(), changes: ReadonlySet<number> = new Set()): AuthorityGap[] {
  const inPartition = (part: RoutePart): boolean => part.segment !== null, atomsIn = (partition: boolean): string[] => [...new Set(parts.filter(part => inPartition(part) === partition).map(part => part.atom_id))];
  const words = (partition: boolean) => (partition ? { zh: '分区', scope: 'in a partition', methods: 'partition' } : { zh: '全局', scope: 'in the global session', methods: 'global' });
  const kinds = contract ? legacyKinds(contract, profile) : new Set<boolean>(), lacking = [false, true].filter(kind => atomsIn(kind).length > 0 && !kinds.has(kind));
  if (!contract || lacking.length) return (lacking.length ? lacking : [true]).map(kind => ({
    document: 'profile', pointer: '/execution_contexts', verdict: 'inconc',
    message: `作者的动作 ${listed(atomsIn(kind))} 在${words(kind).zh}里做，测试环境配置没有登记${words(kind).zh}方法（${listed(kind ? partitionMethods : globalMethods)}），也没有登记受管会话`,
    english: `The action(s) ${listedEnglish(atomsIn(kind))} of the author run ${words(kind).scope}, and the environment configuration registers none of the ${words(kind).methods} methods (${listedEnglish(kind ? partitionMethods : globalMethods)}) and no managed session.`,
  }));
  // Of a call the method alone is asked for here: a fault in its arguments has a refusal of its own.
  const routes = steps.map(step => (deviceCall(contract, profile, step) ? declaredRoute(contract, profile, step.object, step.method) ?? null : undefined)), keeps = keepsGlobalSession(contract);
  const entered = steps.findIndex((step, index) => !step.cleanup && routes[index]?.partition === true), device = selectedDevice(contract, profile, steps) ?? routes[entered]?.device;
  const first = steps.findIndex((step, index) => !step.cleanup && routes[index]?.partition === true && routes[index]!.device === device), gaps: AuthorityGap[] = [];
  const callsOf = (partition: boolean, object: string) => profile.allowed.flatMap(call => {
    const route = declaredRoute(contract, profile, call.object, call.method);
    // A partition without a name is on one device, whatever device the refused call is on.
    return route?.partition === partition && (partition && device !== undefined ? route.device === device : call.object === object) ? [{ object: call.object, method: call.method }] : [];
  });
  const refuse = (index: number, message: string, english: string, ...wanted: boolean[]): void => {
    const step = steps[index]!, received = `${step.object}.${step.method}`, allowed = wanted.map(kind => callsOf(kind, step.object)), names = allowed.map(calls => calls.map(call => `${call.object}.${call.method}`));
    gaps.push({
      document: 'profile', pointer: '/steps/' + index + '/method', verdict: 'fail', requested: { object: step.object, method: step.method }, allowed_calls: allowed.flat(),
      message: `收到 ${received}，${message}；登记过的${wanted.map((kind, i) => `${words(kind).zh}方法是 ${listed(names[i]!)}`).join('，')}`,
      english: `Received ${received}, ${english}. The registered ${words(wanted[0]!).methods} methods are ${listedEnglish(names[0]!)}${wanted.length > 1 ? `, and those of the partition are ${listedEnglish(names[1]!)}` : ''}.`,
    });
  };
  // What only reads may stand in the global session, and so may a command that the product runs there alone: of any device, for no method of the partition does it on another one.
  const outside = (index: number): boolean => routes[index]?.partition === false && (reads.has(index) || changes.has(index));
  for (const [index, step] of steps.entries()) {
    const route = routes[index];
    if (route === undefined) continue;
    const own = step.cleanup ? [] : parts.filter(part => step.author_step_refs?.includes(part.atom_id)), scopes = new Set((own.length ? own : parts).map(inPartition)), ids = [...new Set(own.map(part => part.atom_id))];
    if (route && (scopes.has(route.partition) || scopes.has(true) && outside(index))) {
      if (route.partition && route.device !== device) refuse(index, `没有名字的分区在第一条分区命令的设备 ${device} 上`, `and a partition without a name is the one on the device of its first command, ${device}`, true);
      else if (!route.partition && route.device === device && !keeps && first >= 0 && index > first) gaps.push(sessionLost(steps, index, first));
      continue;
    }
    if (scopes.size > 1) { refuse(index, '它不是登记过的全局方法，也不是分区方法', 'which is neither a registered global method nor one of a partition', false, true); continue; }
    const wanted = scopes.has(true);
    refuse(index, own.length ? `它对应作者的动作 ${listed(ids)}，在${words(wanted).zh}里做` : `这条用例的动作都在${words(wanted).zh}里做`,
      own.length ? `and it carries out the action(s) ${listedEnglish(ids)} of the author, which run ${words(wanted).scope}` : `and all actions of this case run ${words(wanted).scope}`, wanted);
  }
  if (gaps.length) return gaps;
  // An action may have no command of a device at all, as one that a client carries out. Where it has some, one of them is in its scope.
  const carries = (index: number, id: string): boolean => !steps[index]!.cleanup && steps[index]!.author_step_refs?.includes(id) === true;
  for (const part of parts) {
    const calls = steps.flatMap((_, index) => (routes[index] && carries(index, part.atom_id) ? [index] : [])), kind = inPartition(part);
    if (!calls.length || calls.some(index => routes[index]!.partition === kind || kind && outside(index))) continue;
    // No step is wrong for this: one of them may carry out an action of the other scope as well, and a writer who moved it there had a plan that did the work in the wrong session and passed.
    const allowed = callsOf(kind, steps[calls[0]!]!.object), names = allowed.map(call => `${call.object}.${call.method}`);
    gaps.push({
      document: 'profile', pointer: '/steps', verdict: 'fail', allowed_calls: allowed,
      message: `作者的动作 ${part.atom_id} 在${words(kind).zh}里做，对应它的设备命令没有一条用${words(kind).zh}方法（${listed(names)}）`,
      english: `The action ${part.atom_id} of the author runs ${words(kind).scope}, and none of the device commands that carry it out uses a ${words(kind).methods} method (${listedEnglish(names)}).`,
    });
  }
  // Where a client alone does what the author has in the partition, the plan needs no command there: with its first one the executor would make a partition of its own. What the plan then sets up on the device is work of the
  // global session, and says of which action. Where it did not have to, a case passed whose whole work had missed the partition.
  if (!gaps.length && first < 0) {
    const isGlobal = (index: number): boolean => atomsIn(false).some(id => carries(index, id)), calls = otherDeviceCalls(contract, profile);
    // A call on the device that is no command line, such as the import of a certificate, is work on it all the same. One that only reads is none.
    const astray = steps.flatMap((step, index) => (!step.cleanup && !isGlobal(index) && (routes[index] ? !outside(index) : calls(step) === 'work') ? [index] : []));
    if (astray.length) return [{
      document: 'profile', pointer: '/steps', verdict: 'fail', allowed_calls: callsOf(true, steps[astray[0]!]!.object),
      message: `作者的动作 ${listed(atomsIn(true))} 在分区里做，自动化用例里没有一条设备命令用分区方法。这时在全局里配置设备的每一步都要写明它做的是哪个全局动作，没有写的是${listed(astray.map(index => `第 ${index + 1} 步`))}`,
      english: `The action(s) ${listedEnglish(atomsIn(true))} of the author run in a partition, and no device command of the plan uses a partition method. Each step that sets something up on the device outside the partition then names the action that it carries out in the global session, and ${listedEnglish(astray.map(index => steps[index]!.origin ?? `/steps/${index}`))} ${astray.length > 1 ? 'name' : 'names'} no action of the global session.`,
    }];
  }
  // What the author does in the global session ahead of everything in the partition, such as setting the partition up, comes first in the plan too. What only prepares the case or looks at it names no action, and stands where it is.
  const atoms = Array.isArray(sourceAtoms) ? sourceAtoms.flatMap(atom => (isRecord(atom) && typeof atom.id === 'string' ? [atom.id] : [])) : [], order = [...new Set([...atoms, ...parts.map(part => part.atom_id)])];
  const begins = Math.min(...atomsIn(true).map(id => order.indexOf(id))), ids = (index: number): string[] => atomsIn(true).filter(id => carries(index, id)), work = steps.findIndex((_, index) => routes[index]?.partition === true && !reads.has(index) && ids(index).length > 0);
  for (const id of atomsIn(false).filter(id => order.indexOf(id) < begins)) {
    // A command that only reads sets nothing up, and neither does one on another device.
    const at = steps.findIndex((_, index) => routes[index]?.partition === false && routes[index]!.device === device && !reads.has(index) && carries(index, id));
    if (work >= 0 && at > work) gaps.push({
      document: 'profile', pointer: '/steps/' + work + '/method', verdict: 'fail', requested: { object: steps[work]!.object, method: steps[work]!.method },
      message: `${steps[work]!.object}.${steps[work]!.method} 对应分区里的动作 ${listed(ids(work))}，排在作者的动作 ${id} 前面；${id} 在全局里做，作者把它写在分区里的动作前面，自动化用例里它在 ${device} 上的第一条配置命令是第 ${at + 1} 步`,
      english: `${steps[work]!.object}.${steps[work]!.method} carries out the action(s) ${listedEnglish(ids(work))} in the partition and stands ahead of the action ${id} of the author, which runs in the global session and which the author has ahead of the actions in the partition. Its first configuring command on ${device} in the plan is ${steps[at]!.origin ?? '/steps/' + at}.`,
    });
  }
  return gaps;
}
