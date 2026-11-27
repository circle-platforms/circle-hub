// Environment authorization and registration/holder helpers for workflows declaring leases.
// Strictly verifies caller permissions from DB snapshots and executor resource bindings, never trusted from claims.
import { ExecutorRegistry, type ExecutorBinding } from '../../dispatch/api.ts';
import type { LoadedWorkflow } from '../../ports.ts';
import { canUseEnvironment, isAdmin, type Principal, type RecordsKit } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { Refusal, protocolError } from './errors.ts';
import type { BoundSource } from './inputs.ts';
import { isObject } from './util.ts';

export interface EnvironmentAccess {
  actor: Principal | null;
  activeAdmin: boolean;
  registrations: ReadonlyArray<{ prefix: string; owner: string }>;
  /** Whether the verified caller may see or use a named environment bed under `prefix`. */
  canUseBed(bedName: string): Promise<boolean>;
  /** Whether the verified caller may force-release `bedName` (DB admin, registered owner, or executor assignment; never empty covering). */
  canForceReleaseBed(bedName: string): Promise<boolean>;
  /** Whether the verified caller may view holder identities or force-release `key` via DB admin, ownership, or assignment. */
  canActOnKey(key: string): Promise<boolean>;
  /** Whether the verified caller holds an executor `resource_assign` grant covering `key` (beyond registration ownership). */
  canUseExecutorForKey(key: string): Promise<boolean>;
  /** Username of the active registered owner for `exactPrefix` when distinct from caller, else null. */
  ownerName(exactPrefix: string): Promise<string | null>;
}

/** Resolves the verified DB principal and executor bindings covering `prefix` for one start_run call. */
export async function loadEnvironmentAccess(ctx: EngineContext, user: Principal, prefix: string): Promise<EnvironmentAccess> {
  const records = ctx.deps.records as Partial<RecordsKit> | undefined;
  const snapshot = records?.artifacts ? await records.artifacts.capturePermissionSnapshot?.(user) : undefined;
  const dbUser = snapshot?.user ?? (records?.principals ? await records.principals.get(user.id) : user);
  const actor = dbUser && (!('disabled' in dbUser) || !dbUser.disabled) && (!('deleted_at' in dbUser) || !dbUser.deleted_at) ? dbUser : null;
  const activeAdmin = actor !== null && isAdmin(actor);
  const registrations = ctx.deps.leases ? await ctx.deps.leases.registrations(prefix) : [];
  const authz = records?.authorizations;
  const bindings: ExecutorBinding[] = authz && typeof authz.history === 'function' && typeof authz.resourceConfig === 'function'
    ? await new ExecutorRegistry(records as RecordsKit).bindings()
    : [];

  const assignedCache = new Map<string, boolean>();
  const canUseExecutor = async (id: string): Promise<boolean> => {
    if (actor === null || !records?.artifacts) return false;
    const hit = assignedCache.get(id);
    if (hit !== undefined) return hit;
    const allowed = await canUseEnvironment(records as Pick<RecordsKit, 'artifacts'>, actor, id);
    assignedCache.set(id, allowed);
    return allowed;
  };

  const coveringForBed = (bedName: string): ExecutorBinding[] => {
    const bedPrefix = `${prefix}${bedName}/`;
    return bindings.filter((b) => b.target === bedName || b.resources.some((r) => r.startsWith(bedPrefix)));
  };

  const coveringForKey = (key: string): ExecutorBinding[] => {
    const bedName = prefix && key.startsWith(prefix) ? (key.slice(prefix.length).split('/')[0] ?? null) : null;
    return bindings.filter((b) =>
      b.resources.includes(key) ||
      (bedName !== null && bedName.length > 0 && (b.target === bedName || b.resources.some((r) => r.startsWith(`${prefix}${bedName}/`)))));
  };

  const canUseBed = async (bedName: string): Promise<boolean> => {
    const bedPrefix = `${prefix}${bedName}/`;
    const covering = coveringForBed(bedName);
    if (activeAdmin) return true;
    if (actor !== null && registrations.some((r) => r.prefix === bedPrefix && r.owner === actor.id)) return true;
    for (const exe of covering) {
      if (await canUseExecutor(exe.id)) return true;
    }
    return covering.length === 0;
  };

  const canForceReleaseBed = async (bedName: string): Promise<boolean> => {
    const bedPrefix = `${prefix}${bedName}/`;
    if (activeAdmin) return true;
    if (actor !== null && registrations.some((r) => r.prefix === bedPrefix && r.owner === actor.id)) return true;
    for (const exe of coveringForBed(bedName)) {
      if (await canUseExecutor(exe.id)) return true;
    }
    return false;
  };

  const canUseExecutorForKey = async (key: string): Promise<boolean> => {
    for (const exe of coveringForKey(key)) {
      if (await canUseExecutor(exe.id)) return true;
    }
    return false;
  };

  const canActOnKey = async (key: string): Promise<boolean> => {
    if (activeAdmin) return true;
    if (actor !== null && registrations.some((r) => r.owner === actor.id && key.startsWith(r.prefix))) return true;
    return canUseExecutorForKey(key);
  };

  const ownerName = async (exactPrefix: string): Promise<string | null> => {
    const registration = registrations.find((r) => r.prefix === exactPrefix);
    if (!registration || registration.owner === actor?.id || !records?.principals) return null;
    const account = await records.principals.get(registration.owner);
    return account && !account.deleted_at ? account.name : null;
  };

  return { actor, activeAdmin, registrations, canUseBed, canForceReleaseBed, canActOnKey, canUseExecutorForKey, ownerName };
}

/** Filters bed-manifest inputs to authorized beds before search/facts/acquire projection, and attaches force-release allowances. */
export async function filterManifestInputsForLeases(
  ctx: EngineContext,
  user: Principal,
  workflow: LoadedWorkflow,
  bound: BoundSource[],
  parameters: Record<string, unknown>,
): Promise<BoundSource[]> {
  const prefix = workflow.workflow.leases?.prefix;
  if (prefix === undefined || ctx.deps.leases === undefined) return bound;
  const action = typeof parameters.action === 'string' ? parameters.action : 'search';
  if (action !== 'search' && action !== 'facts' && action !== 'acquire' && action !== 'force_release') return bound;

  const manifestSlots = bound.filter((b) => isObject(b.input.model) && Array.isArray(b.input.model.beds));
  if (manifestSlots.length === 0) return bound;

  const bedNames: string[] = [];
  for (const slot of manifestSlots) {
    const rawBeds = (slot.input.model as { beds: unknown[] }).beds;
    const names = rawBeds.flatMap((entry) => (isObject(entry) && typeof entry.name === 'string' && entry.name.length > 0 ? [entry.name] : []));
    if (names.length === 0 || names.length !== rawBeds.length) return bound;
    for (const name of names) if (!bedNames.includes(name)) bedNames.push(name);
  }

  const access = await loadEnvironmentAccess(ctx, user, prefix);
  if (action === 'force_release') {
    const forceReleasePrefixes: string[] = [];
    for (const name of bedNames) {
      if (await access.canForceReleaseBed(name)) forceReleasePrefixes.push(`${prefix}${name}/`);
    }
    return bound.map((b) =>
      isObject(b.input.model) && Array.isArray(b.input.model.beds)
        ? { ...b, input: { ...b.input, meta: { ...(b.input.meta ?? {}), force_release_prefixes: forceReleasePrefixes } } }
        : b);
  }
  const authorized: string[] = [];
  for (const name of bedNames) {
    if (await access.canUseBed(name)) authorized.push(name);
  }

  if (action === 'acquire') {
    const bedParam = typeof parameters.bed === 'string' && parameters.bed !== '' ? parameters.bed : null;
    if (bedParam !== null) {
      if (bedNames.includes(bedParam) && !authorized.includes(bedParam)) {
        const owner = await access.ownerName(`${prefix}${bedParam}/`);
        const shareHint = owner ? `，或请 ${owner} 分享` : '';
        throw new Refusal([protocolError(
          'SOURCE_NOT_PERMITTED',
          `无权限：你没有权限使用测试环境 ${bedParam}，请管理员分配${shareHint}`,
          { path: '/parameters/bed', fix: `请管理员用 circle-hub executor assign 把 ${bedParam} 分配给你${owner ? `，或请 ${owner} 分享给你` : ''}` },
        )]);
      }
    } else if (authorized.length === 0) {
      throw new Refusal([protocolError(
        'SOURCE_NOT_PERMITTED',
        '无权限：没有可用的测试环境，请管理员分配',
        { path: '/parameters', fix: '请管理员分配测试环境后再预订' },
      )]);
    }
  } else if (authorized.length === 0) {
    throw new Refusal([protocolError(
      'SOURCE_NOT_PERMITTED',
      '无权限：没有可用的测试环境，请管理员分配',
      { path: '/parameters', fix: '请管理员分配测试环境后再查询' },
    )]);
  }

  if (authorized.length === bedNames.length) return bound;
  const authorizedPrefixes = authorized.map((name) => `${prefix}${name}/`);
  return bound.map((b) =>
    isObject(b.input.model) && Array.isArray(b.input.model.beds)
      ? { ...b, input: { ...b.input, meta: { ...(b.input.meta ?? {}), authorized_prefixes: authorizedPrefixes } } }
      : b);
}
