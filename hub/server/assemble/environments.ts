// What the Hub does for a member's environment that only the Hub may do (D06 R[8], decisions 1 and 2): it writes the named documents and
// the executor an environment's runs need. It is the Hub's own act, recorded as an administrator's the way the dispatch service starts a
// job for an accepted run (the first enabled administrator) with the member named in the note, so that nobody reading the record is led
// to think the member did it: a member cannot (`doc put` and `executor add` are the administrators'), and no request of a member reaches
// this module except through a hosted component's port, with what it writes fixed here: the environment's inventory, its copies of the
// documents of a program an administrator registered, and an executor derived from that program. No credential goes to an address a
// member names: the executor has the credential and the address of the program and nobody else's.
import { ExecutorRegistry, deriveExecutor, isProgram, programOf, registrationMissing, sameAddress } from '../../dispatch/api.ts';
import type { LeaseService } from '../../leases/api.ts';
import { canonicalBytes, isAdmin, sha256Hex, type Principal, type RecordsKit } from '../../records/api.ts';
import type { HostedEnvironments, KnownEnvironment } from '../../ports.ts';
import { DOC_NAME, DocsError, type Docs } from '../docs.ts';

/** A content digest as an executor's definition writes it. */
const DIGEST = /^[0-9a-f]{64}$/;

/** The name of the inventory document of an environment: the Hub's own prefix, so that no administrator's document is overwritten by accident. */
export const inventoryDocumentName = (environment: string): string => `member-bed-${environment}`;
/** The name of an environment's copy of one of its program's documents. */
export const documentCopyName = (slot: string, environment: string): string => `member-${slot.replaceAll('_', '-').slice(0, 12)}-${environment}`;

export interface HostedEnvironmentsDeps {
  records: Pick<RecordsKit, 'principals' | 'objects' | 'authorizations'>;
  docs: Pick<Docs, 'put' | 'show' | 'list'>;
  /** Who registered each environment's lease prefix. */
  leases: Pick<LeaseService, 'registrations'>;
  /** The executors: what the registry holds, and the one place that registers them. */
  executors: Pick<ExecutorRegistry, 'sources' | 'readSource' | 'get' | 'add' | 'update'>;
}

/** Whether the bytes are the manifest this module published for the environment: one bed, named for it. */
export function isInventoryOf(bytes: Uint8Array, environment: string): boolean {
  try {
    const value = JSON.parse(Buffer.from(bytes).toString('utf8')) as { beds?: Array<{ name?: unknown }> };
    return Array.isArray(value.beds) && value.beds.length === 1 && value.beds[0]?.name === environment;
  } catch {
    return false;
  }
}

const NO_ADMIN = '现在没有在职的管理员，Hub 做不了这件事；请等管理员开通账号后再试';

export function createHostedEnvironments(deps: HostedEnvironmentsDeps): HostedEnvironments {
  /** The enabled administrator the Hub acts as, the first one the accounts list. */
  const administrator = async (): Promise<Principal | null> => {
    const found = (await deps.records.principals.list()).find((candidate) => isAdmin(candidate) && !candidate.disabled);
    return found === undefined ? null : { id: found.id, name: found.name, role: found.role };
  };

  return {
    async publishInventory({ owner, environment, manifest }) {
      const document = inventoryDocumentName(environment);
      if (!DOC_NAME.test(document)) return { ok: false, message: `环境编号 ${environment.slice(0, 40)} 做不成文档名（小写字母、数字和连字符，至多 40 个字符）` };
      const admin = await administrator();
      if (admin === null) return { ok: false, message: NO_ADMIN };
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

    async known(prefix) {
      const admin = await administrator();
      if (admin === null) return [];
      const sources = await deps.executors.sources(admin);
      const named = new Map<string, typeof sources>();
      for (const entry of sources) {
        for (const resource of entry.source.resources) {
          if (!resource.startsWith(prefix)) continue;
          const environment = resource.slice(prefix.length).split('/')[0] ?? '';
          if (environment === '') continue;
          const list = named.get(environment) ?? [];
          if (!list.includes(entry)) list.push(entry);
          named.set(environment, list);
        }
      }
      if (named.size === 0) return [];
      const registrations = await deps.leases.registrations(prefix);
      const published = await deps.docs.list();
      const givenTo = new Map<string, { users: Set<string>; teams: Set<string>; everyone: boolean }>();
      const assignmentsOf = async (executor: string) => {
        const found = givenTo.get(executor);
        if (found !== undefined) return found;
        const seen = new Set<string>();
        const given = { users: new Set<string>(), teams: new Set<string>(), everyone: false };
        let cursor: string | null = null;
        do {
          const page = await deps.records.authorizations.history({ permission: 'resource_assign', object: executor, limit: 200, cursor });
          for (const record of page.items) {
            // Newest first: the first record of a subject is the decision that stands.
            if (seen.has(record.body.subject)) continue;
            seen.add(record.body.subject);
            if (record.body.revoked || (record.body.expires_at !== null && Date.parse(record.body.expires_at) <= Date.now())) continue;
            if (record.body.subject === '*') given.everyone = true;
            else if (record.body.subject.startsWith('tm_')) given.teams.add(record.body.subject);
            else given.users.add(record.body.subject);
          }
          cursor = page.next;
        } while (cursor !== null);
        givenTo.set(executor, given);
        return given;
      };
      const out: KnownEnvironment[] = [];
      for (const [environment, covering] of [...named].sort(([a], [b]) => a.localeCompare(b))) {
        const registration = registrations.find((row) => row.prefix === `${prefix}${environment}/`);
        const owner = registration === undefined ? null : await deps.records.principals.get(registration.owner);
        // The inventory an executor names is a digest, or an ordinary variable that holds one (`${var:…}`): the registered source has
        // the reference, the resolved definition the digest. A reference that does not resolve leaves the environment without a
        // document, as an executor that names none does.
        const digests = await Promise.all(covering.map(async (entry): Promise<string | null> => {
          const written = entry.source.manifest_sha256;
          if (typeof written !== 'string' || written === '') return null;
          if (DIGEST.test(written)) return written;
          const resolved = (await deps.executors.get(entry.id).catch(() => null))?.definition.manifest_sha256;
          return typeof resolved === 'string' && DIGEST.test(resolved) ? resolved : null;
        }));
        const bound = digests.find((sha): sha is string => sha !== null);
        const document = bound === undefined ? null : (published.find((info) => info.sha256 === bound)?.name ?? null);
        let devices: KnownEnvironment['devices'] = [];
        const bytes = bound === undefined || document === null ? null : await deps.records.objects.get(bound);
        if (bytes !== null) {
          try {
            const bed = (JSON.parse(Buffer.from(bytes).toString('utf8')) as { beds?: Array<{ name?: unknown; devices?: unknown }> }).beds?.find((one) => one.name === environment);
            if (Array.isArray(bed?.devices)) {
              devices = (bed.devices as Array<{ name?: unknown; type?: unknown; ipv4?: unknown; ipv6?: unknown; installed?: { build?: unknown } | null }>).flatMap((device) =>
                typeof device.name === 'string'
                  ? [{
                      name: device.name,
                      type: typeof device.type === 'string' ? device.type : null,
                      addresses: [...(Array.isArray(device.ipv4) ? device.ipv4 : []), ...(Array.isArray(device.ipv6) ? device.ipv6 : [])].filter((address): address is string => typeof address === 'string'),
                      build: typeof device.installed?.build === 'string' ? device.installed.build : null,
                    }]
                  : []);
            }
          } catch {
            devices = [];
          }
        }
        if (devices.length === 0) {
          const keys = [...new Set(covering.flatMap((entry) => entry.source.resources.filter((resource) => resource.startsWith(`${prefix}${environment}/`))))];
          devices = keys.map((key) => ({ name: key.slice(`${prefix}${environment}/`.length), type: null, addresses: [], build: null }));
        }
        const assigned = { users: new Set<string>(), teams: new Set<string>(), everyone: false };
        for (const entry of covering) {
          const given = await assignmentsOf(entry.id);
          for (const user of given.users) assigned.users.add(user);
          for (const team of given.teams) assigned.teams.add(team);
          assigned.everyone ||= given.everyone;
        }
        out.push({
          environment,
          executors: covering.map((entry) => ({ id: entry.id, enabled: entry.source.enabled })),
          owner: owner === null || owner.deleted_at ? null : { id: owner.id, name: owner.name },
          document,
          devices,
          assigned: { users: [...assigned.users].sort(), teams: [...assigned.teams].sort(), everyone: assigned.everyone },
        });
      }
      return out;
    },

    async program({ endpoint, environment }) {
      const admin = await administrator();
      if (admin === null) return { ok: false, said: `现在还不能上机验证：${NO_ADMIN}。` };
      const sources = await deps.executors.sources(admin);
      const named = sources.filter((entry) => isProgram(entry.source) && sameAddress(entry.source.endpoint, endpoint));
      if (named.length === 0) {
        return { ok: false, said: `现在还不能上机验证：Hub 里没有登记地址是 ${endpoint} 的验证程序。缺的是这个验证程序的登记，要管理员来做（登记成停用、不带设备的执行器）。登记好以后重新登记这套环境，Hub 会把它绑上。` };
      }
      if (named.length > 1) return { ok: false, said: `现在还不能上机验证：Hub 里有 ${named.length} 个验证程序登记在地址 ${endpoint}，不能确定绑哪一个。缺的是管理员只留一个。` };
      const program = named[0]!;
      const taken = sources.find((entry) => entry.source.enabled && entry.source.resources.length > 0 && programOf(entry.source) === program.id && entry.source.target !== environment);
      if (taken !== undefined) {
        return { ok: false, said: '现在还不能上机验证：这个验证程序已经绑给了另一套环境，一个验证程序只绑一套环境。缺的是另一个验证程序，或让那套环境先解除绑定（管理员来做）。' };
      }
      const documents: Record<string, Uint8Array> = {};
      for (const [slot, name] of Object.entries(program.source.input_documents ?? {})) {
        const info = await deps.docs.show(name);
        const bytes = info === null ? null : await deps.records.objects.get(info.sha256);
        if (bytes === null) return { ok: false, said: `现在还不能上机验证：验证程序登记的文档 ${name}（${slot}）在 Hub 里读不到。缺的是管理员把它发布出来。` };
        documents[slot] = bytes;
      }
      return { ok: true, program: { id: program.id, documents } };
    },

    async bind({ owner, environment, program, inventory, devices, resources, documents }) {
      const admin = await administrator();
      if (admin === null) return { ok: false, said: `现在还不能上机验证：${NO_ADMIN}。` };
      const current = await deps.executors.readSource(program);
      if (current === null || !isProgram(current.source)) return { ok: false, said: '现在还不能上机验证：这个验证程序的登记刚刚变了，不再是可绑的验证程序。请重新登记这套环境。' };
      // What the executor of the environment would still lack to dispatch, said before anything is written.
      const resolved = await deps.executors.get(program);
      const lacking = resolved === null ? ['credential'] : registrationMissing({ ...resolved.definition, manifest_sha256: inventory.sha256, resources: [...resources] });
      if (lacking.length > 0) return { ok: false, said: `现在还不能上机验证：验证程序的登记还缺 ${lacking.join('、')}，绑上也派发不了。缺的是管理员补齐这个验证程序的登记。` };
      const note = `成员 ${owner.name} 的环境 ${environment}，由 Hub 代为绑定验证程序`;
      const names: Record<string, string> = {};
      for (const [slot, bytes] of Object.entries(documents)) {
        const name = documentCopyName(slot, environment);
        if (!DOC_NAME.test(name)) return { ok: false, said: `现在还不能上机验证：文档 ${slot} 的副本做不成文档名；请换一个更短的环境编号` };
        try {
          await deps.docs.put(admin, name, bytes, { fileName: `${name}.json`, note });
        } catch (error) {
          if (error instanceof DocsError) return { ok: false, said: `现在还不能上机验证：${error.message}` };
          throw error;
        }
        names[slot] = name;
      }
      const derived = deriveExecutor(current.source, program, { name: environment, devices, resources, manifestSha256: inventory.sha256, documents: names });
      if (!derived.ok) {
        return { ok: false, said: `现在还不能上机验证：验证程序要核的设备里，环境 ${environment} 没有：${derived.missing.join('、')}。缺的是这些设备登记在环境里，或管理员核对验证程序的配置。` };
      }
      const existing = (await deps.executors.sources(admin)).find((entry) => entry.source.resources.length > 0 && programOf(entry.source) === program && entry.source.target === environment);
      const executor = existing === undefined
        ? await deps.executors.add(admin, derived.source, undefined, note)
        : await deps.executors.update(admin, existing.id, derived.source, note);
      // The environment is the owner's: he is given its executor as anybody he shares it with will be, by an assignment.
      if (!(await deps.records.authorizations.isActive('resource_assign', owner.id, executor.id))) {
        const user = await deps.records.principals.get(owner.id);
        if (user !== null && !user.disabled) await deps.records.authorizations.assignResource({ id: user.id, name: user.name, role: user.role }, executor.id, owner.id);
      }
      return { ok: true, executor: executor.id, check: null };
    },
  };
}

