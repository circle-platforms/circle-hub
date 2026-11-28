// What the Hub does for a member's environment that only the Hub may do (D06 R[8], decision 2): it writes the named documents the
// environment's runs read. It is the Hub's own act, recorded as an administrator's the way the dispatch service starts a job for an
// accepted run (the first enabled administrator) with the member named in the note, so that nobody reading the record is led to
// think the member published a document: a member cannot (`doc put` is the administrators'), and no request of a member reaches
// this module except through a hosted component's port, with the documents it writes fixed here.
import { canonicalBytes, isAdmin, sha256Hex, type RecordsKit } from '../../records/api.ts';
import type { HostedEnvironments } from '../../ports.ts';
import { DOC_NAME, DocsError, type Docs } from '../docs.ts';

/** The name of the inventory document of an environment: the Hub's own prefix, so that no administrator's document is overwritten by accident. */
export const inventoryDocumentName = (environment: string): string => `member-bed-${environment}`;

export interface HostedEnvironmentsDeps {
  records: Pick<RecordsKit, 'principals' | 'objects'>;
  docs: Pick<Docs, 'put' | 'show'>;
}

/** Whether the bytes are the manifest this module published for the environment: one bed, named for it. */
function isInventoryOf(bytes: Uint8Array, environment: string): boolean {
  try {
    const value = JSON.parse(Buffer.from(bytes).toString('utf8')) as { beds?: Array<{ name?: unknown }> };
    return Array.isArray(value.beds) && value.beds.length === 1 && value.beds[0]?.name === environment;
  } catch {
    return false;
  }
}

export function createHostedEnvironments(deps: HostedEnvironmentsDeps): HostedEnvironments {
  return {
    async publishInventory({ owner, environment, manifest }) {
      const document = inventoryDocumentName(environment);
      if (!DOC_NAME.test(document)) return { ok: false, message: `环境编号 ${environment.slice(0, 40)} 做不成文档名（至多 53 个字符，小写字母、数字和连字符）` };
      const admin = (await deps.records.principals.list()).find((candidate) => isAdmin(candidate) && !candidate.disabled);
      if (admin === undefined) return { ok: false, message: '现在没有在职的管理员，Hub 发布不了环境清单；请等管理员开通账号后再试' };
      const bytes = canonicalBytes(manifest);
      const current = await deps.docs.show(document);
      if (current !== null && current.sha256 !== sha256Hex(bytes)) {
        // A different document under this name: ours (an earlier inventory of this environment) is replaced, anybody else's is not.
        const earlier = await deps.records.objects.get(current.sha256);
        if (earlier === null || !isInventoryOf(earlier, environment)) {
          return { ok: false, message: `文档名 ${document} 已被别的文档占用，不是 Hub 为环境 ${environment} 做的；请换一个环境编号，或请管理员核对这份文档` };
        }
      }
      try {
        const put = await deps.docs.put(admin, document, bytes, { fileName: `${document}.json`, note: `成员 ${owner.name} 的环境 ${environment} 的清单，由 Hub 代为发布` });
        return { ok: true, document, sha256: put.sha256 };
      } catch (error) {
        if (error instanceof DocsError) return { ok: false, message: error.message };
        throw error;
      }
    },
  };
}
