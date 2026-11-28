// Who may claim a lease prefix for himself (the claim guard of the lease service). A registration makes a member the owner of a
// prefix, and the owner of every resource prefix of an executor may assign that executor to anybody and books, force-releases and
// sees the holders of its environment without an assignment (hub/records/authorizations.ts, hub/runs/engine/environments.ts,
// hub/dispatch/member-environments.ts). So a prefix that an executor covers is not free for anybody to claim once an administrator
// has given that executor to someone: a non-administrator may then claim it only when it is given to him. That holds from the first
// assignment on, whether or not it still stands: an executor whose assignments were all taken back (an environment an administrator
// withdrew or retired) is not free for anybody to claim, because taking access away must open nothing; the administrator hands such a
// name over himself (`lease register --owner`, or an assignment). An executor that was never given to anybody is an environment still
// being onboarded, and its first claimant is its owner (the page's step 11: the member who set the environment up registers it to his
// name; an administrator corrects a wrong claim with `lease register --owner`, and `lease list` reports such owners). A name no
// executor covers is claimed as before, by whoever registers it first.
import type { ExecutorBinding } from '../../dispatch/api.ts';
import type { ClaimGuard } from '../../leases/api.ts';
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

type Sources = Pick<RecordsKit, 'principals' | 'artifacts' | 'authorizations'>;

/** Whether an administrator gave the executor to somebody (a member, a team or everyone) and has not taken it back. */
export async function isGiven(records: Pick<RecordsKit, 'authorizations'>, executor: string, now: Date = new Date()): Promise<boolean> {
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await records.authorizations.history({ permission: 'resource_assign', object: executor, limit: 200, cursor });
    for (const record of page.items) {
      // Newest first: the first record of a subject is the decision that stands.
      if (seen.has(record.body.subject)) continue;
      seen.add(record.body.subject);
      if (!record.body.revoked && (record.body.expires_at === null || Date.parse(record.body.expires_at) > now.getTime())) return true;
    }
    cursor = page.next;
  } while (cursor !== null);
  return false;
}

/** Whether an administrator ever gave the executor to somebody (a member, a team or everyone), whether or not it was taken back since. */
export async function everGiven(records: Pick<RecordsKit, 'authorizations'>, executor: string): Promise<boolean> {
  return (await records.authorizations.history({ permission: 'resource_assign', object: executor, limit: 1, cursor: null })).items.length > 0;
}

export interface ClaimGuardSources {
  records: Sources;
  executors: { bindings(): Promise<ExecutorBinding[]> };
}

/** The sentence a member is told when the environment he names is an administrator's and was given to others, not to him. */
export const notGivenSentence = (name: string): string =>
  `测试环境 ${name === '' ? '这个前缀' : name} 是管理员登记的，没有分配给你，不能登记到你名下。请管理员把它分配给你；要登记你自己的环境，请换一个环境名`;

export function createClaimGuard(sources: ClaimGuardSources): ClaimGuard {
  return async ({ prefix, declaredPrefix, by }) => {
    const user = await sources.records.principals.get(by);
    if (user === null || user.disabled || user.deleted_at) return '这个账号现在不能登记环境';
    // An administrator is never stopped by what he administers (the lease service does not ask for him either).
    if (isAdmin(user)) return null;
    for (const executor of coveringExecutors(await sources.executors.bindings(), prefix, declaredPrefix)) {
      if (await canUseEnvironment(sources.records, user, executor.id)) continue;
      if (!(await everGiven(sources.records, executor.id))) continue;
      return notGivenSentence(environmentName(prefix, declaredPrefix));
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
