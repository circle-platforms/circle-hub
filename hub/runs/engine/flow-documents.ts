import type { KnowledgeFlowDefinition } from '../../../contracts/src/knowledge.ts';
import { flowSourceReferences } from '../../knowledge/api.ts';
import type { Artifacts, Principal } from '../../records/api.ts';

/**
 * The records of the uploads a member's own base rests on: every upload of his, with the bytes a `src:` reference of the
 * definition names, that administrators may read today. Registering the base makes them private to him (the same
 * private_member_artifacts the run's bound inputs go into), so that an administrator reads none of them unless he shares.
 * Another person's upload of the same bytes and a personal-space original (already closed to administrators) are not his
 * base's to mark.
 */
export async function ownUploadsNamedBy(artifacts: Pick<Artifacts, 'records'>, owner: Principal, flow: KnowledgeFlowDefinition): Promise<string[]> {
  const digests = new Set<string>();
  for (const reference of flowSourceReferences(flow)) {
    const sha = /^src:([0-9a-f]{64})(?:$|[/#])/.exec(reference)?.[1];
    if (sha === undefined) continue;
    for (const record of await artifacts.records(sha)) {
      if ('upload' in record.body.origin && record.body.author.user === owner.id && record.body.visibility.admins) digests.add(record.digest);
    }
  }
  return [...digests];
}
