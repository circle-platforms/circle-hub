// Who may read a named document that belongs to a member's environment (D06 R[8]). A named document is published for workflows, and a
// run of a workflow that declares the named-document input reads it for its runner (docs.ts): any member who has such a workflow. The Hub
// also publishes documents for ONE member's environment (environments.ts): its inventory, with the names and addresses of its devices,
// and its own copies of the documents of its verification program. Those are the environment's, and an environment is used by its owner
// and by those it was given to: so are its documents. This module answers, for a document and an account, why the account may not read
// it, or null when nothing here restricts it. It goes by what the Hub holds, never by a name alone:
//   - a document that an executor made from a program (hub/dispatch/environment-binding.ts) names for a slot, or whose content is that
//     executor's inventory, is read by whoever may use that executor: it was assigned to him, to a team of his, or to everyone (the owner
//     is assigned it when the environment is bound, and sharing is the assignment);
//   - the inventory the Hub published for a registered environment that no such executor covers is read by the owner of the registration;
//   - the inventory the Hub published for an environment that nobody has registered any more (it was unregistered) and that no such
//     executor covers is nobody's to use, so nobody reads the names and addresses of its devices (decision 222).
// Every other named document is as it was. Administrators are not asked: the reader lets them through before it asks.
// The refusal says whose the environment is and who holds it now, as every refusal about somebody else's environment does (the page's
// step 11: 不在他名下，或者有人正占着，都先停下来，说明是谁的、谁占着), so that he knows whom to turn to; it says nothing of what the document holds.
import type { ExecutorBinding } from '../../dispatch/api.ts';
import type { Principal } from '../../records/api.ts';
import { inventoriedEnvironment, inventoryDocumentName, isInventoryOf } from './environments.ts';

export interface EnvironmentDocumentSources {
  executors: { bindings(): Promise<ExecutorBinding[]> };
  /** The current revision of a named document; null when there is none of that name. */
  current(name: string): Promise<{ sha256: string } | null>;
  /** The bytes of a revision. */
  bytes(sha256: string): Promise<Uint8Array | null>;
  /** Every registration of a lease prefix with its owner. */
  registrations(): Promise<ReadonlyArray<{ prefix: string; owner: string }>>;
  /** Whether the account may use the environment an executor verifies on. */
  mayUse(reader: Principal, executor: string): Promise<boolean>;
  /** The name of an account as people read it; null when it is gone. */
  nameOf(account: string): Promise<string | null>;
  /** The accounts that hold a lease under a prefix now. */
  holding(prefix: string): Promise<readonly string[]>;
}

/** The environment a registered prefix names: the segment after the declared prefix ("<kind>/<environment>/"). */
const environmentOf = (prefix: string): string => prefix.split('/')[1] ?? '';

export type EnvironmentDocumentRule = (name: string, reader: Principal) => Promise<string | null>;

export function createEnvironmentDocumentRule(sources: EnvironmentDocumentSources): EnvironmentDocumentRule {
  /** Whose the environment registered under a prefix is and who holds it now, in words; empty when neither is known. */
  const whose = async (registration: { prefix: string; owner: string } | undefined): Promise<string> => {
    if (registration === undefined) return '';
    const names = async (accounts: readonly string[]): Promise<string[]> => (await Promise.all([...new Set(accounts)].map((account) => sources.nameOf(account)))).filter((one): one is string => one !== null);
    const [owner] = await names([registration.owner]);
    const holders = await names(await sources.holding(registration.prefix));
    const parts = [...(owner === undefined ? [] : [`这套环境由 ${owner} 登记`]), holders.length > 0 ? `现在被 ${holders.join('、')} 占用` : '现在没有人占着'];
    return `。${parts.join('，')}`;
  };
  return async (name, reader) => {
    const info = await sources.current(name);
    const made = (await sources.executors.bindings()).filter((binding) => binding.program !== null && (binding.documents.includes(name) || (info !== null && binding.manifest === info.sha256)));
    if (made.length > 0) {
      for (const binding of made) if (await sources.mayUse(reader, binding.id)) return null;
      const registration = (await sources.registrations()).find((row) => made.some((binding) => binding.resources.some((key) => key.startsWith(row.prefix))));
      return `这份文档是测试环境 ${made[0]!.target} 的，只有能用这套环境的账户可以读${await whose(registration)}`;
    }
    if (info === null) return null;
    for (const registration of await sources.registrations()) {
      const environment = environmentOf(registration.prefix);
      if (environment === '' || inventoryDocumentName(environment) !== name) continue;
      // The name alone does not make it the environment's: its content is the inventory the Hub made for that environment.
      const bytes = await sources.bytes(info.sha256);
      if (bytes === null || !isInventoryOf(bytes, environment)) continue;
      return registration.owner === reader.id ? null : `这份文档是测试环境 ${environment} 的清单，只有能用这套环境的账户可以读${await whose(registration)}`;
    }
    // The inventory of an environment that is registered to nobody: it was unregistered, and what the Hub made for it stays published.
    const unregistered = inventoriedEnvironment(name);
    if (unregistered !== null) {
      const bytes = await sources.bytes(info.sha256);
      if (bytes !== null && isInventoryOf(bytes, unregistered)) return `这份文档是测试环境 ${unregistered} 的清单，这套环境现在没有登记在任何人名下，只有管理员可以读`;
    }
    return null;
  };
}
