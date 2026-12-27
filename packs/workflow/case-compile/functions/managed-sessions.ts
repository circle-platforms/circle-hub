import { createHash } from 'node:crypto';
import { bindArguments } from './binding.ts';
import { actorFromPlan, citesContext, contextName, sameContext, sameScope, unnamedSegment, validContext, validParts, type ExecutionContext, type ExecutionPart } from './execution-context.ts';
import { addressKey } from './manifest.ts';
import type { AllowedCall, RuntimeProfile } from './profile.ts';
import { listedEnglish, shownEnglish, listed, shownValue } from './refusal-form.ts';
import { runtimeMethod, type RuntimeContract } from './runtime-contract.ts';
import type { PlanStep } from './slots.ts';
import { isRecord } from './text.ts';
import { isLegacyGlobalRoute, isLegacyRoute, isPartitionRoute, isRouteParts, legacyGlobalGaps, legacyGlobalSelected, legacyKinds, legacyPartitionGaps, legacyPartitionSelected, legacyPartsGaps, type VerifiedScope, type VerifiedContext } from './partition-route.ts';
import type { AuthorityGap } from './typed-authority.ts';
import type { ReadExecution } from './workbook.ts';

export interface ManagedSession extends ExecutionContext { id: string; object: string; method: string; channel?: string }

export function managedSession(profile: { execution_contexts?: readonly ManagedSession[] }, object: string, method: string, context: unknown): ManagedSession | undefined {
  return profile.execution_contexts?.find(row => row.object === object && row.method === method && row.id === context);
}

export function matchesClaim(claim: Record<string, unknown>, session: ManagedSession): boolean {
  return (unnamedSegment(claim.segment) ? session.segment !== null : claim.segment === session.segment)
    && (actorFromPlan(claim.identity) || claim.identity === session.identity);
}

export interface UnmatchedClaimDetail {
  pointer: string;
  segment: unknown;
  identity: unknown;
  allowed: Array<{ segment: string | null; identity: string }>;
}

// The writer cannot fix a role that is already frozen in the accepted source.
export function unmatchedClaimDetail(record: unknown, sessions?: readonly ManagedSession[]): UnmatchedClaimDetail | undefined {
  if (!isRecord(record) || !sessions?.length) return;
  const parts = Array.isArray(record.execution_parts) ? record.execution_parts : [record.execution_context];
  for (const [index, part] of parts.entries()) {
    if (!isRecord(part) || part.identity === undefined || sessions.some(session => matchesClaim(part, session))) continue;
    const allowed: Array<{ segment: string | null; identity: string }> = [];
    for (const session of sessions) {
      if (!allowed.some(a => a.segment === session.segment && a.identity === session.identity)) {
        allowed.push({ segment: session.segment, identity: session.identity });
      }
    }
    return {
      pointer: Array.isArray(record.execution_parts) ? '/execution_parts/' + index : '/execution_context',
      segment: part.segment,
      identity: part.identity,
      allowed,
    };
  }
}

/** Whether the environment has no call at all for a scope that the record gives: no managed session of it, and no method of the executor for its kind. No plan of the case can pass then, whatever its writer does. */
export function scopeWithoutCall(record: unknown, contract: RuntimeContract, profile: RuntimeProfile): boolean {
  if (!isRecord(record)) return false;
  if (profile.execution_contexts?.length) return unmatchedClaimDetail(record, profile.execution_contexts) !== undefined;
  const kinds = legacyKinds(contract, profile);
  return (Array.isArray(record.execution_parts) ? record.execution_parts : [record.execution_context]).some(part =>
    isRecord(part) && (part.segment !== null && !unnamedSegment(part.segment) || !actorFromPlan(part.identity) || !kinds.has(part.segment !== null)));
}

export function unmatchedClaim(record: unknown, sessions?: readonly ManagedSession[]): string | undefined {
  return unmatchedClaimDetail(record, sessions)?.pointer;
}

export function formatUnmatchedClaim(detail: UnmatchedClaimDetail): string {
  const allowed = listedEnglish(detail.allowed.map(s => `segment=${shownEnglish(s.segment)}, identity=${shownEnglish(s.identity)}`));
  return `${detail.pointer}: received segment=${shownEnglish(detail.segment)}, identity=${shownEnglish(detail.identity)}, which matches none of the managed sessions registered in the test environment configuration (${allowed}). Write in identity only the identity word the quote names (without descriptive words such as “权限”). Keep an unregistered identity only when the original text explicitly names a separate one, and record the gap in open_issues.`;
}

export interface RequiredContextOptions {
  contract?: RuntimeContract;
  profile?: RuntimeProfile;
  path?: unknown;
  sourceAtoms?: unknown;
  bedServices?: unknown;
  executionRequirements?: ReadonlyArray<{ criterion: string; after: number }>;
}

function collectPlannedContexts(
  claim: Record<string, unknown>,
  sessions: readonly ManagedSession[],
  steps: readonly PlanStep[],
  excludedDevices?: ReadonlySet<string>,
  seatDeviceOf?: (object: string) => string | undefined,
): ExecutionContext[] {
  const selected: ExecutionContext[] = [];
  for (const step of steps) {
    if (step.cleanup || (claim.atom_id !== undefined &&
        (typeof claim.atom_id !== 'string' || !step.author_step_refs?.includes(claim.atom_id)))) continue;
    if (excludedDevices?.size && seatDeviceOf) {
      const device = seatDeviceOf(step.object);
      if (device && excludedDevices.has(device)) continue;
    }
    const session = managedSession({execution_contexts:sessions}, step.object, step.method, step.keywords.context);
    if (!session || !matchesClaim(claim, session)) continue;
    if (selected.some(s => s.segment !== session.segment)) return [];
    if (!selected.some(s => sameContext(s,session))) selected.push({segment:session.segment,identity:session.identity});
  }
  return selected;
}

// One action of the author may take several levels: a service is set up at the configuration level and the request is sent at the
// enable level. When the author names no level, each action keeps the levels of the registered calls the plan makes for it.
function partsPerAction(claim: Record<string, unknown>, sessions: readonly ManagedSession[], steps: readonly PlanStep[], selected: readonly ExecutionContext[]): VerifiedScope | null {
  const parts: ExecutionPart[] = [];
  for (const step of steps) {
    const session = step.cleanup ? undefined : managedSession({ execution_contexts: sessions }, step.object, step.method, step.keywords.context);
    if (!session || !matchesClaim(claim, session) || !selected.some(context => sameContext(context, session))) continue;
    for (const atom_id of step.author_step_refs ?? []) {
      if (!parts.some(part => part.atom_id === atom_id && sameContext(part, session))) parts.push({ atom_id, segment: session.segment, identity: session.identity });
    }
  }
  return validParts(parts) && selected.every(context => parts.some(part => sameContext(part, context))) ? parts : null;
}

// A cited but unnamed role can only be resolved by an explicit registered call in the original action.
function plannedContexts(claim: Record<string, unknown>, sessions: readonly ManagedSession[], steps: readonly PlanStep[], options?: RequiredContextOptions): ExecutionContext[] {
  if (!Number.isSafeInteger(claim.depth) || Number(claim.depth) < 0 || !contextName(claim.quote) ||
      (actorFromPlan(claim.identity) && (claim.identity_quote !== undefined || claim.identity_depth !== undefined))) return [];
  if (options?.profile) {
    const responderHostDevices = activeResponderHostDevices(options.profile, steps, options);
    if (responderHostDevices.size > 0) {
      const seatDeviceOf = (object: string): string | undefined => options.profile!.seats.find(seat => seat.object === object)?.device;
      const nonResponder = collectPlannedContexts(claim, sessions, steps, responderHostDevices, seatDeviceOf);
      if (nonResponder.length > 0) return nonResponder;
      // When a multi-part action delegates responder service provisioning to a pure responder host
      // (whose sessions are global) while another action runs in a segment on the DUT, resolve that
      // atom's part to the responder's managed session without allowing the DUT action to downgrade.
      if (typeof claim.atom_id === 'string' && claim.atom_id) {
        const hasDutSegmentStep = steps.some((step) => {
          if (step.cleanup) return false;
          const dev = seatDeviceOf(step.object);
          if (dev && responderHostDevices.has(dev)) return false;
          const sess = managedSession({ execution_contexts: sessions }, step.object, step.method, step.keywords.context);
          return Boolean(sess && sess.segment !== null);
        });
        if (hasDutSegmentStep) {
          const responderSelected: ExecutionContext[] = [];
          let hasNonResponderForAtom = false;
          for (const step of steps) {
            if (step.cleanup || !step.author_step_refs?.includes(claim.atom_id)) continue;
            const dev = seatDeviceOf(step.object);
            if (!dev || !responderHostDevices.has(dev)) { hasNonResponderForAtom = true; continue; }
            const sess = managedSession({ execution_contexts: sessions }, step.object, step.method, step.keywords.context);
            if (!sess || !(actorFromPlan(claim.identity) || claim.identity === sess.identity)) continue;
            if (!responderSelected.some(s => sameContext(s, sess))) responderSelected.push({ segment: sess.segment, identity: sess.identity });
          }
          if (!hasNonResponderForAtom && responderSelected.length > 0) return responderSelected;
        }
      }
    }
  }
  return collectPlannedContexts(claim, sessions, steps);
}

// The accepted recomposition supplies a cited interpretation only for a case without an explicit declaration.
export function requiredContext(authored: unknown, recomposition: unknown, sessions: readonly ManagedSession[] = [], steps: readonly PlanStep[] = [], options?: RequiredContextOptions): VerifiedScope | null | undefined {
  const record = isRecord(recomposition) ? recomposition.record : undefined;
  const claim = isRecord(record) ? record.execution_context : undefined;
  if (isRecord(record) && record.execution_parts !== undefined) {
    if (authored !== undefined || claim !== undefined || !Array.isArray(record.execution_parts)) return null;
    const parts: unknown[] = [];
    // Without managed sessions each action goes the way that a case of one scope goes: by the methods that the executor has for the global session and for a partition.
    if (sessions.length === 0 && options?.contract && options.profile) {
      const routes = record.execution_parts.flatMap(part => (isRecord(part) && Object.keys(part).every(key => ['atom_id', 'segment', 'identity', 'depth', 'quote'].includes(key)) && contextName(part.quote) && Number.isSafeInteger(part.depth) && actorFromPlan(part.identity) &&
        citesContext(options.path, { segment: part.segment as null, identity: part.identity, depth: Number(part.depth), quote: part.quote }) ? [{ atom_id: part.atom_id, segment: part.segment, identity: part.identity }] : []));
      if (routes.length === record.execution_parts.length && isRouteParts(routes) && legacyKinds(options.contract, options.profile).size > 0) return routes;
    }
    for (const part of record.execution_parts) {
      if (!isRecord(part) || !Number.isSafeInteger(part.depth) || Number(part.depth) < 0 || !contextName(part.quote)) return null;
      const selected = unnamedSegment(part.segment) || actorFromPlan(part.identity)
        ? plannedContexts(part, sessions, steps, options) : [{ segment: part.segment, identity: part.identity }];
      if (!selected.length) return null;
      for (const context of selected) parts.push({atom_id:part.atom_id, ...context});
    }
    return validParts(parts) ? parts : null;
  }
  if (validParts(authored) && claim === undefined) return authored;
  if (authored !== undefined) return claim === undefined && validContext(authored) ? authored : null;
  if (claim === undefined) return undefined;
  if (!isRecord(claim) || !Number.isSafeInteger(claim.depth) || Number(claim.depth) < 0 || typeof claim.quote !== 'string' || !claim.quote) return null;
  if (unnamedSegment(claim.segment) || actorFromPlan(claim.identity)) {
    const selected = plannedContexts(claim, sessions, steps, options);
    if (selected.length === 1) return selected[0]!;
    if (selected.length > 1) return partsPerAction(claim, sessions, steps, selected);
    // Historical partition methods are an explicit plan route, but give neither a named partition nor a named actor.
    // Keep the verified anonymous intent separate from concrete execution contexts and re-check the route at merge.
    if (sessions.length === 0 && options?.contract && options.profile &&
        Object.keys(claim).every(key => ['segment', 'identity', 'depth', 'quote'].includes(key)) &&
        unnamedSegment(claim.segment) && actorFromPlan(claim.identity) && contextName(claim.quote) &&
        legacyPartitionSelected(options.contract, options.profile, steps)) {
      return { segment: claim.segment, identity: claim.identity };
    }
    if (sessions.length === 0 && options?.contract && options.profile &&
        Object.keys(claim).length === 4 && Object.keys(claim).every(key => ['segment', 'identity', 'depth', 'quote'].includes(key)) &&
        claim.segment === null && actorFromPlan(claim.identity) && contextName(claim.quote) &&
        citesContext(options.path, { segment: null, identity: claim.identity, depth: Number(claim.depth), quote: claim.quote }) &&
        legacyGlobalSelected(options.contract, options.profile, steps, options.sourceAtoms)) {
      return { segment: null, identity: claim.identity };
    }
    return null;
  }
  // A cited scope alone may have exactly one authorized actor. Do not let the submitted call break a tie.
  if (claim.identity === undefined && (claim.segment === null || contextName(claim.segment))) {
    const identities = new Set(sessions.filter(s => s.segment === claim.segment).map(s => s.identity));
    if (identities.size === 1) return {segment: claim.segment, identity: [...identities][0]};
  }
  const selected = { segment: claim.segment, identity: claim.identity };
  return validContext(selected) ? selected : null;
}

// Both the generator and the independent merge use the context verified by commands_known, including late recompositions.
export function verifiedContext(authored: unknown, approved: unknown): VerifiedContext {
  if (isLegacyRoute(approved)) return { execution_context: authored === undefined ? approved : null };
  if (authored === undefined && approved === undefined) return {};
  if (validParts(approved)) return authored === undefined || (validParts(authored) && sameScope(authored, approved))
    ? { execution_context: approved } : { execution_context: null };
  if (!validContext(approved) || (authored !== undefined && (!validContext(authored) || !sameContext(authored, approved)))) return { execution_context: null };
  return { execution_context: approved };
}

export interface ExecutionContextGapOptions {
  contract?: RuntimeContract;
  sourceAtoms?: unknown;
  bedServices?: unknown;
  executionRequirements?: ReadonlyArray<{ criterion: string; after: number }>;
  /** The steps that read what the product shows in the global session alone; for a partition of no name every step that reads there. */
  globalOnlyStepIndexes?: ReadonlySet<number>;
  /** The steps that change something with a command that the product runs in the global session alone. */
  globalOnlyChangeIndexes?: ReadonlySet<number>;
}

function stepAddressKeys(steps: readonly PlanStep[]): { keys: Set<string>; texts: string[] } {
  const keys = new Set<string>();
  const texts: string[] = [];
  const add = (candidate: string): void => {
    const key = addressKey(candidate);
    if (key !== null) keys.add(key);
  };
  for (const step of steps) {
    for (const value of [...step.args, ...Object.values(step.keywords)]) {
      if (typeof value !== 'string' || !value) continue;
      texts.push(value);
      for (const m of value.matchAll(/(?<![0-9.])\d{1,3}(?:\.\d{1,3}){3}(?![0-9.])/g)) add(m[0]);
      for (const m of value.matchAll(/\[([0-9a-fA-F:.]+)\]/g)) add(m[1]!);
      for (const m of value.matchAll(/(?<![0-9a-fA-F:.])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F:.]*(?![0-9a-fA-F:.])/g)) add(m[0]);
    }
  }
  return { keys, texts };
}

function activeResponderHostDevices(profile: RuntimeProfile, steps: readonly PlanStep[], options?: ExecutionContextGapOptions): Set<string> {
  const hosts = new Set<string>();
  const bedList = Array.isArray(options?.bedServices) ? options.bedServices.filter(isRecord) : [];
  const profileResponders = Array.isArray(profile.responder_services) ? profile.responder_services : [];
  if (!bedList.length && !profileResponders.length) return hosts;
  const requirements = Array.isArray(options?.executionRequirements) ? options.executionRequirements : [];
  const { keys, texts } = stepAddressKeys(steps);
  const referencesTarget = (target: string): boolean => {
    const trimmed = target.trim();
    if (!trimmed) return false;
    const key = addressKey(trimmed);
    if (key !== null) return keys.has(key);
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![A-Za-z0-9._:-])${escaped}(?![A-Za-z0-9._:-])`);
    return texts.some((text) => pattern.test(text));
  };
  const checkCandidate = (svc: { name?: unknown; host?: unknown; ip?: unknown; target_addresses?: unknown }): void => {
    if (typeof svc.host !== 'string' || !svc.host) return;
    const byRequirement = typeof svc.name === 'string' && svc.name.length > 0 &&
      requirements.some((req) => req.criterion === svc.name || req.criterion.startsWith(svc.name + '@'));
    const byIp = typeof svc.ip === 'string' && svc.ip.length > 0 && referencesTarget(svc.ip);
    const byTargets = Array.isArray(svc.target_addresses) &&
      svc.target_addresses.some((addr) => typeof addr === 'string' && referencesTarget(addr));
    if (byRequirement || byIp || byTargets) hosts.add(svc.host);
  };
  for (const svc of bedList) {
    if (svc.provisioned_in_task !== true && svc.temporary_tls_endpoint !== true) continue;
    checkCandidate(svc);
  }
  for (const svc of profileResponders) {
    const matchedBed = svc.ip === undefined ? bedList.find((row) => row.name === svc.name) : undefined;
    checkCandidate({
      name: svc.name,
      host: svc.host,
      ip: svc.ip ?? (typeof matchedBed?.ip === 'string' ? matchedBed.ip : undefined),
      target_addresses: svc.target_addresses ?? (Array.isArray(matchedBed?.target_addresses) ? matchedBed.target_addresses : undefined),
    });
  }
  return hosts;
}

function responderMaterialSplitGaps(
  profile: RuntimeProfile,
  steps: readonly PlanStep[],
  responderHostDevices: ReadonlySet<string>,
  dutDevices: ReadonlySet<string>,
  seatDeviceOf: (object: string) => string | undefined,
): AuthorityGap[] {
  if (!responderHostDevices.size) return [];
  const gaps: AuthorityGap[] = [];
  for (const [index, step] of steps.entries()) {
    if (step.cleanup) continue;
    const call = profile.allowed.find(row => row.object === step.object && row.method === step.method);
    if (!call || Object.values(call.parameters).includes('device_cli')) continue;
    const stepDevice = seatDeviceOf(step.object);
    if (!stepDevice || !responderHostDevices.has(stepDevice) || dutDevices.has(stepDevice)) continue;
    const responderCliSteps = steps.filter((other) => {
      if (other.cleanup) return false;
      const otherCall = profile.allowed.find(row => row.object === other.object && row.method === other.method);
      return Boolean(otherCall && Object.values(otherCall.parameters).includes('device_cli') && seatDeviceOf(other.object) === stepDevice);
    });
    const hostArg = typeof step.args[0] === 'string' ? step.args[0].trim().replace(/^"|"$/g, '') : '';
    const tokenIn = (list: readonly PlanStep[], token: string): boolean => {
      if (!token) return false;
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![A-Za-z0-9_.-])${escaped}(?![A-Za-z0-9_.-])`);
      return list.some(s => s.args.some(a => typeof a === 'string' && re.test(a)));
    };
    const dutCliSteps = steps.filter((other) => {
      if (other.cleanup) return false;
      const otherCall = profile.allowed.find(row => row.object === other.object && row.method === other.method);
      const dev = seatDeviceOf(other.object);
      return Boolean(otherCall && Object.values(otherCall.parameters).includes('device_cli') && dev && dutDevices.has(dev));
    });
    const missingResponderCli = responderCliSteps.length === 0;
    const hostSplitToDut = Boolean(hostArg) && !tokenIn(responderCliSteps, hostArg) && tokenIn(dutCliSteps, hostArg);
    if (missingResponderCli || hostSplitToDut) {
      const allowedResponder = (profile.execution_contexts ?? [])
        .filter(s => seatDeviceOf(s.object) === stepDevice)
        .map(s => `${s.object}.${s.method} context=${s.id}`);
      const onSeat = allowedResponder.length ? allowedResponder : [step.object];
      gaps.push({
        document: 'profile',
        pointer: `/steps/${index}`,
        verdict: 'fail',
        message: `第 ${index + 1} 步 ${step.object}.${step.method}${hostArg ? `（${hostArg}）` : ''} 在应答一侧的设备 ${stepDevice} 上执行，和它配套的配置步骤不在这台设备上；这台设备上可以用：${listed(onSeat)}`,
        english: `received the responder-seat call ${step.object}.${step.method}${hostArg ? `(${hostArg})` : ''}, but the matching configuration step is not on the same responder seat ${stepDevice}; allowed on that seat: ${listedEnglish(onSeat)}`,
      });
    }
  }
  return gaps;
}

export function executionContextGaps(profile: RuntimeProfile, steps: readonly PlanStep[], required: VerifiedScope | null | undefined, options?: ExecutionContextGapOptions): AuthorityGap[] {
  if (isPartitionRoute(required)) return legacyPartitionGaps(options?.contract, profile, steps, options?.globalOnlyStepIndexes, options?.globalOnlyChangeIndexes);
  if (isLegacyGlobalRoute(required)) return legacyGlobalGaps(options?.contract, profile, steps, options?.sourceAtoms);
  if (isRouteParts(required)) return legacyPartsGaps(options?.contract, profile, steps, required, options?.sourceAtoms, options?.globalOnlyStepIndexes, options?.globalOnlyChangeIndexes);
  const missing = (message: string, english: string): AuthorityGap[] => [{ document: 'profile', pointer: '/execution_contexts', message, english, verdict: 'inconc' }];
  const unbound = (index: number): AuthorityGap[] => [{ document: 'profile', pointer: '/steps/' + index, message: '这一步设备调用没有对应到作者原动作的执行身份', english: 'the device call is not bound to the execution identity of the original action', verdict: 'fail' }];
  const seatDeviceOf = (object: string): string | undefined => profile.seats.find(seat => seat.object === object)?.device;
  if (Array.isArray(required)) {
    if (!validParts(required)) return missing('有一处执行身份不完整：缺身份，或者没有写明是作者的哪个动作', 'the identity or the action reference of an execution part is incomplete');
    const dutParts = required.some(part => part.segment !== null)
      ? required.filter(part => part.segment !== null)
      : required;
    const dutDevices = new Set(
      (profile.execution_contexts ?? [])
        .filter(row => dutParts.some(part => sameContext(part, row)))
        .map(row => seatDeviceOf(row.object))
        .filter((d): d is string => Boolean(d)),
    );
    const responderHostDevices = activeResponderHostDevices(profile, steps, options);
    const splitGaps = responderMaterialSplitGaps(profile, steps, responderHostDevices, dutDevices, seatDeviceOf);
    if (splitGaps.length) return splitGaps;
    // All parts in one partition: the program made them out of one execution context whose plan uses two levels of it, or the record has them so. As in a case of one scope, the record then names no place for a command that no session of the
    // partition takes. A global part names one.
    const onePartition = required.every(part => part.segment !== null && part.segment === required[0]!.segment);
    const covered = new Set<number>();
    const partDevices = new Map<number, Set<string>>();
    let dutCovered = false;
    for (const [index, step] of steps.entries()) {
      const call = profile.allowed.find(row => row.object === step.object && row.method === step.method);
      if (!call || !Object.values(call.parameters).includes('device_cli')) continue;
      const session = call.parameters.context === 'execution_context' &&
        managedSession(profile, step.object, step.method, step.keywords.context);
      const stepDevice = seatDeviceOf(step.object);
      if (session && required.some(part => sameContext(part, session) && (step.cleanup || step.author_step_refs?.includes(part.atom_id)))) {
        if (!step.cleanup) for (const [i, part] of required.entries()) {
          if (sameContext(part, session) && step.author_step_refs?.includes(part.atom_id)) {
            covered.add(i);
            if (!stepDevice || dutDevices.has(stepDevice)) dutCovered = true;
            if (stepDevice && responderHostDevices.size > 0 && dutDevices.size > 0) {
              let seen = partDevices.get(i);
              if (!seen) { seen = new Set<string>(); partDevices.set(i, seen); }
              seen.add(stepDevice);
              const hasPureResponder = [...seen].some(d => responderHostDevices.has(d) && !dutDevices.has(d));
              const hasDut = [...seen].some(d => dutDevices.has(d));
              if (hasPureResponder && hasDut) {
                return unbound(index);
              }
            }
          }
        }
        continue;
      }
      if (
        required.some(part => part.segment !== null) &&
        session &&
        session.segment === null &&
        stepDevice &&
        dutDevices.has(stepDevice) &&
        (options?.globalOnlyStepIndexes?.has(index) === true || onePartition && options?.globalOnlyChangeIndexes?.has(index) === true)
      ) {
        continue;
      }
      if (session && stepDevice && responderHostDevices.has(stepDevice) && !dutDevices.has(stepDevice)) {
        if (!step.cleanup) for (const [i, part] of required.entries()) {
          if (step.author_step_refs?.includes(part.atom_id) && (part.identity === session.identity || actorFromPlan(part.identity))) {
            covered.add(i);
            let seen = partDevices.get(i);
            if (!seen) { seen = new Set<string>(); partDevices.set(i, seen); }
            seen.add(stepDevice);
            const hasDut = [...seen].some(d => dutDevices.has(d));
            if (hasDut) {
              return unbound(index);
            }
          }
        }
        continue;
      }
      return unbound(index);
    }
    return covered.size === required.length && (!dutDevices.size || dutCovered) ? [] : missing('作者的动作分在几个执行身份下，有的身份没有对应的设备调用', 'the execution parts of the original action are not each bound to a device call');
  }
  if (required !== undefined && !validContext(required)) return missing('测试用例的执行身份不完整，或者互相冲突', 'the execution context of the test case is incomplete or in conflict');
  const choices = required && profile.execution_contexts?.filter(row => sameContext(row, required));
  if (required && !choices?.length) return missing('测试环境配置里没有分区和身份都与测试用例一致的受管会话', 'the test environment configuration declares no managed session whose segment and identity match the test case');
  const dutDevices = new Set((choices ?? []).map(c => seatDeviceOf(c.object)).filter((d): d is string => Boolean(d)));
  const responderHostDevices = required ? activeResponderHostDevices(profile, steps, options) : new Set<string>();
  const gaps: AuthorityGap[] = responderMaterialSplitGaps(profile, steps, responderHostDevices, dutDevices, seatDeviceOf);
  let dutExecution = false;
  for (const [i, step] of steps.entries()) {
    const call = profile.allowed.find(row => row.object === step.object && row.method === step.method);
    if (!call || !Object.values(call.parameters).includes('device_cli')) continue;
    const managed = call.parameters.context === 'execution_context';
    if (!required && !managed && !profile.execution_contexts?.length) continue;
    if (!required) return missing('自动化用例用了受管会话，测试用例没有写明执行身份，用例重组记录里也没有检查过的依据', 'a managed session is used, but the test case has no execution-context declaration and no checked recomposition basis for one');
    const context = managed ? step.keywords.context : undefined;
    const session = managed && managedSession(profile, step.object, step.method, context);
    const stepDevice = seatDeviceOf(step.object);
    const refuse = (allowed: readonly string[]): void => {
      const call = `${step.object}.${step.method}`;
      gaps.push({ document: 'profile', pointer: `/steps/${i}/${managed ? 'keywords/context' : 'method'}`, verdict: 'fail',
        message: `执行身份不一致：收到 ${call}${!managed ? '' : context === undefined ? '，没有写 context' : ' context=' + shownValue(context)}；可以用：${listed(allowed)}`,
        english: `the execution context does not match: received ${call}${!managed ? '' : context === undefined ? ' without context' : ' context=' + shownValue(context)}, allowed ${listedEnglish(allowed)}` });
    };
    if (session && sameContext(session, required)) {
      if (!step.cleanup && (!stepDevice || dutDevices.has(stepDevice))) dutExecution = true;
      continue;
    }
    // The partition is the one scope of the case, and by the rule of the product no session of it takes these commands. Until 3.44.1 one that configures was refused in the global session as well, so on 2026-12-25 no plan of a case with an
    // address translation of its partition could pass. They carry out nothing in the partition: a call that does is asked for below.
    if (
      required.segment !== null &&
      session &&
      session.segment === null &&
      stepDevice &&
      dutDevices.has(stepDevice) &&
      (options?.globalOnlyStepIndexes?.has(i) === true || options?.globalOnlyChangeIndexes?.has(i) === true)
    ) {
      continue;
    }
    if (stepDevice && responderHostDevices.has(stepDevice) && !dutDevices.has(stepDevice)) {
      if (session) continue;
      const allowedResponder = (profile.execution_contexts ?? [])
        .filter(s => seatDeviceOf(s.object) === stepDevice)
        .map(s => `${s.object}.${s.method} context=${s.id}`);
      const allowed = allowedResponder.length
        ? allowedResponder
        : (choices ?? []).map(s => `${s.object}.${s.method} context=${s.id}`);
      refuse(allowed);
      continue;
    }
    refuse((choices ?? []).map(s => `${s.object}.${s.method} context=${s.id}`));
  }
  if (required && !dutExecution) return gaps.length ? gaps : missing('自动化用例里没有一条设备命令在这个执行身份下执行', 'the plan has no device command that runs under that execution context');
  return gaps;
}

export interface ContextProof extends ExecutionContext {
  row: number; object: string; method: string; context: string; command_sha256: string; input_register?: string;
  channel?: string; timeout?: number;
  runtime?: {initialization_sha256?: string; minimum: string; interface_sha256: string; runners: Record<string,string>};
  observations?: Omit<import('./runner-version.ts').ObservationRule,'minimum'>[];
  selection?: { source_row: number; selector_row: number; template: string; separator: string; columns: number; column: number; address_family?: 'ipv4'|'ipv6';
    header: boolean; key_value: boolean; row?: number; where?: {column: number; value: string}[] };
}

// Bind the decoded command bytes, never the G cell's quoting or a guessed expansion of a register. sentBy: the method of the step, which a row that reads again sends its command through.
export function executionContextProof(profile: RuntimeProfile, contract: RuntimeContract, row: ReadExecution, sentBy = row.method): ContextProof | null {
  const session = managedSession(profile, row.object, sentBy, row.keywords.context);
  const entry = runtimeMethod(contract, row.object, row.method);
  if (!session || !entry?.authority) return null;
  const commands = bindArguments(entry, row, '').values.filter(v => entry.authority?.parameters[v.name]?.role === 'device_cli');
  if (commands.length !== 1 || typeof commands[0].value !== 'string') return null;
  if (row.keywords.timeout !== undefined && (typeof row.keywords.timeout !== 'number' || !Number.isSafeInteger(row.keywords.timeout) || row.keywords.timeout <= 0)) return null;
  return {
    ...(session.channel ? { channel: session.channel } : {}),
    ...(typeof row.keywords.timeout === 'number' ? { timeout: row.keywords.timeout } : {}),
    row: row.row, object: row.object, method: row.method, context: session.id, segment: session.segment, identity: session.identity,
    command_sha256: createHash('sha256').update(commands[0].value).digest('hex'), ...(row.i ? { input_register: row.i } : {}),
  };
}

// A method is eligible only when the original signature requires the keyword and the typed contract closes its domain.
export function readManagedSessions(input: unknown, contract: RuntimeContract, allowed: readonly AllowedCall[], issue: (pointer: string, message: string, english: string) => void): ManagedSession[] {
  const sessions: ManagedSession[] = [];
  if (input === undefined) return sessions;
  if (!Array.isArray(input)) { issue('/execution_contexts', '执行上下文须为列表', 'the execution contexts have to be a list'); return sessions; }
  for (const [index, raw] of input.entries()) {
    const at = `/execution_contexts/${index}`;
    const { id, object, method, channel, ...scope } = isRecord(raw) ? raw : {};
    if (!validContext(scope) || !contextName(id) || !contextName(object) || !contextName(method) || (channel !== undefined && !contextName(channel))) {
      issue(at, '执行上下文含 id、object、method、segment、identity 和可选的 channel，全局身份的 segment 为 null', 'an execution context has id, object, method, segment, identity and optionally channel; segment is null for a global identity'); continue;
    }
    const { segment, identity } = scope;
    const call = allowed.find(row => row.object === object && row.method === method);
    const entry = runtimeMethod(contract, object, method);
    const context = entry?.authority?.parameters.context;
    const commands = entry?.parameters.filter(p => entry.authority?.parameters[p.name]?.role === 'device_cli') ?? [];
    if (!call || !entry || !entry.parameters.some(p => p.name === 'context' && p.kind === 'keyword_only' && p.required && !p.redacted) ||
        context?.role !== 'execution_context' || call.parameters.context !== context.role || context.type.declaration.catalog_type !== 'enum' ||
        !context.type.values?.includes(id) || commands.length !== 1 || !commands[0].required || commands[0].redacted || call.parameters[commands[0].name] !== 'device_cli') {
      issue(at, '执行上下文需要启用的设备方法、唯一必填设备命令和枚举包含该 id 的必填关键字 context（角色 execution_context）', 'an execution context needs an enabled device method, one required device command and no second, and the required keyword context (role execution_context) whose enumeration has this id'); continue;
    }
    const row = { id, object, method, segment, identity, ...(channel ? { channel } : {}) };
    if (sessions.some(s => s.object === object && s.method === method && (s.id === id || sameContext(s, row)))) {
      issue(at, '同一对象方法的上下文标识与分区身份组合须一一对应', 'for one object and method, each context id belongs to one pair of segment and identity, and each pair to one id'); continue;
    }
    sessions.push(row);
  }
  return sessions;
}
