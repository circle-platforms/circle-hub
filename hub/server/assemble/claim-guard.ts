// Who may claim a lease prefix for himself (the claim guard of the lease service). A registration makes a member the owner of a
// prefix, and the owner of every resource prefix of an executor may assign that executor to anybody and books, force-releases and
// sees the holders of its environment without an assignment (hub/records/authorizations.ts, hub/runs/engine/environments.ts,
// hub/dispatch/member-environments.ts). So a prefix that an executor covers is not free for anybody to claim: a non-administrator
// may claim it only when he may use every executor that covers it, that is, when each is given to him, to a team of his or to
// everyone. That holds whether or not an administrator ever gave the executor to anybody, and whether or not it is enabled: an
// executor nobody was given yet is not an environment waiting for its first claimant (a member's environment gets its executor from
// the Hub, which derives it from a verification program and gives it to the member who registered the environment, see
// hub/dispatch/environment-binding.ts), and an executor whose assignments were all taken back is not free either, because taking
// access away must open nothing. The administrator hands such a name over himself (`lease register --owner`, or an assignment). A name
// no executor covers is claimed as before, by whoever registers it first, and an administrator is never stopped. The registrations
// made before this rule, whose owner was never given the executor that covers them, are reported by `lease list` (unassignedOwners).
import type { ExecutorBinding } from '../../dispatch/api.ts';
import type { ClaimGuard, Reason } from '../../leases/api.ts';
import { canUseEnvironment, isAdmin, type RecordsKit } from '../../records/api.ts';

/**
 * The executors that cover a prefix: one of its resources lies under the prefix, or its target is the environment the prefix names
 * (the first segment under the declared prefix, as the run engine reads it).
 */
export function coveringExecutors(bindings: readonly ExecutorBinding[], prefix: string, declaredPrefix: string): ExecutorBinding[] {
  const name = environmentName(prefix, declaredPrefix);
  return bindings.filter((binding) => binding.resources.some((resource) => resource.startsWith(prefix)) || (name !== '' && binding.target === name));
}

const environmentName = (prefix: string, declaredPrefix: string): string => (prefix.startsWith(declaredPrefix) ? (prefix.slice(declaredPrefix.length).split('/')[0] ?? '') : '');

type Sources = Pick<RecordsKit, 'principals' | 'artifacts'>;

export interface ClaimGuardSources {
  records: Sources;
  executors: { bindings(): Promise<ExecutorBinding[]> };
}

/** What a member is told when the environment he names is covered by an executor that is not given to him. */
export const notGiven = (name: string): Reason => ({
  message: `测试环境 ${name === '' ? '这个前缀' : name} 是管理员登记的，没有分配给你，不能登记到你名下。请管理员把它分配给你；要登记你自己的环境，请换一个环境名`,
  english: { message: `${name === '' ? 'This prefix' : `The test environment ${name}`} was registered by an administrator and is not assigned to you, so it cannot be registered in your name. Ask an administrator to assign it. To register an environment of your own, choose another name` },
});

export function createClaimGuard(sources: ClaimGuardSources): ClaimGuard {
  return async ({ prefix, declaredPrefix, by }) => {
    const user = await sources.records.principals.get(by);
    if (user === null || user.disabled || user.deleted_at) return { message: '这个账号现在不能登记环境', english: { message: 'This account may not register an environment now' } };
    // An administrator is never stopped by what he administers (the lease service does not ask for him either).
    if (isAdmin(user)) return null;
    for (const executor of coveringExecutors(await sources.executors.bindings(), prefix, declaredPrefix)) {
      if (!(await canUseEnvironment(sources.records, user, executor.id))) return notGiven(environmentName(prefix, declaredPrefix));
    }
    return null;
  };
}

/**
 * The registrations whose owner was never given an executor that covers them (administrator's report): with the registration he can
 * assign that executor to others and book it, so somebody should confirm it is his. Read-only; one row for each registration and
 * the covering executors the owner may not use.
 */
export async function unassignedOwners(
  records: Pick<RecordsKit, 'principals' | 'artifacts'>,
  bindings: readonly ExecutorBinding[],
  registrations: ReadonlyArray<{ prefix: string; owner: string }>,
): Promise<Array<{ prefix: string; owner: string; executors: string[] }>> {
  const rows: Array<{ prefix: string; owner: string; executors: string[] }> = [];
  for (const registration of registrations) {
    const owner = await records.principals.get(registration.owner);
    // A disabled or deleted owner is not a member who could use anything: that is the handover's to settle, not this report's.
    if (owner === null || owner.disabled || owner.deleted_at || isAdmin(owner)) continue;
    const declaredPrefix = registration.prefix.slice(0, registration.prefix.indexOf('/') + 1);
    const unassigned: string[] = [];
    for (const executor of coveringExecutors(bindings, registration.prefix, declaredPrefix)) {
      if (!(await canUseEnvironment(records, owner, executor.id))) unassigned.push(executor.id);
    }
    if (unassigned.length > 0) rows.push({ prefix: registration.prefix, owner: registration.owner, executors: unassigned });
  }
  return rows;
}
