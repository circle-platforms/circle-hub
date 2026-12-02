// What the Hub does for a member's environment that only the Hub may do (D06 R[8], decisions 1 and 2): it writes the named documents and
// the executor an environment's runs need. It is the Hub's own act, recorded as an administrator's the way the dispatch service starts a
// job for an accepted run (the first enabled administrator) with the member named in the note, so that nobody reading the record is led
// to think the member did it: a member cannot (`doc put` and `executor add` are the administrators'), and no request of a member reaches
// this module except through a hosted component's port, with what it writes fixed here: the environment's inventory, its copies of the
// documents of a program an administrator registered, and an executor derived from that program. No credential goes to an address a
// member names: the executor has the credential and the address of the program and nobody else's.
import { createHash, randomBytes } from 'node:crypto';
import { ExecutorRegistry, deriveExecutor, isProgram, programOf, programReach, registrationMissing, sameAddress, type ProgramReach } from '../../dispatch/api.ts';
import type { LeaseService } from '../../leases/api.ts';
import { canonicalBytes, isAdmin, sha256Hex, type Principal, type RecordsKit } from '../../records/api.ts';
import type { HostedEnvironments, KnownEnvironment } from '../../ports.ts';
import { DOC_NAME, DocsError, type Docs } from '../docs.ts';
import { alteredFile, loadProgramKits, programCommand, type ProgramDownloads, type ProgramKit } from './program-kits.ts';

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
  /**
   * Installable verification programs (D06 R[9]): where an administrator placed the kits, the download grants of this process, the
   * named secrets of the vault, and how a program is reached before it is registered (replaced in tests). Without it no member is
   * offered an installation, and a program is what an administrator registered, as before.
   */
  programs?: {
    directory: string;
    downloads: ProgramDownloads;
    secrets: Pick<RecordsKit['variables'], 'setSecrets' | 'readSecrets'>;
    reach?: ProgramReach;
    log?: (line: string) => void;
  };
}

/** The key under which the executor of a program installed from a kit names the kit. */
export const INSTALLED_KIT = 'installed_kit';
/** The name of the secret that holds the key the Hub calls the installed program of one environment with. */
export const programKeyName = (environment: string): string => `PROGRAM_KEY_${environment.toUpperCase().replaceAll('-', '_')}`;
/** The target a program installed for one environment is registered under, until it is bound: it names no environment an executor covers. */
export const installedProgramTarget = (environment: string): string => `program-${environment}`;
/** The kits in the directory the Hub was given, or, when it cannot be read, what the member is told; the cause is for the operator's log. */
async function kitsIn(programs: { directory: string; log?: (line: string) => void }): Promise<{ ok: true; kits: ProgramKit[]; problems: string[] } | { ok: false; said: string }> {
  try {
    return { ok: true, ...(await loadProgramKits(programs.directory)) };
  } catch (error) {
    programs.log?.('验证程序安装包的目录读不了：' + ((error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : 'Error')));
    return { ok: false, said: 'Hub 读不了验证程序的安装包（数据目录的 program-kits）。缺的是管理员核对它的权限和内容。' };
  }
}
/** A jump host as it can be written into a command and compared with an address: a host name or an IP address, nothing else. */
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.:-]{0,253}[A-Za-z0-9])?$/;
const hostOf = (text: string): string => text.trim().toLowerCase().replace(/^\[|\]$/g, '');
const pemOf = (der: Uint8Array): string => `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64').replace(/(.{64})/g, '$1\n').trimEnd()}\n-----END CERTIFICATE-----\n`;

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

  const port: HostedEnvironments = {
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
      // A program a member installed is the program of the environment it was installed for and of no other: the address another
      // member writes does not bind his environment to it.
      const installedElsewhere = (source: { target: string; precheck_context: Record<string, unknown> }): boolean => typeof source.precheck_context[INSTALLED_KIT] === 'string' && source.target !== installedProgramTarget(environment);
      let named = sources.filter((entry) => isProgram(entry.source) && !installedElsewhere(entry.source) && sameAddress(entry.source.endpoint, endpoint));
      // The program the member installed for this very environment is the one meant, whatever address the registration writes: an
      // environment has one, and a mistyped address must not take its verification away.
      if (named.length === 0) named = sources.filter((entry) => isProgram(entry.source) && entry.source.target === installedProgramTarget(environment) && typeof entry.source.precheck_context[INSTALLED_KIT] === 'string');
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

    async prepareProgram({ owner, environment, host, devices, origin }) {
      const programs = deps.programs;
      if (programs === undefined) return { ok: false, said: '这个 Hub 没有可以交给成员安装的验证程序。缺的是验证程序的登记，要管理员来做。' };
      const admin = await administrator();
      if (admin === null) return { ok: false, said: `现在还不能上机验证：${NO_ADMIN}。` };
      const loaded = await kitsIn(programs);
      if (!loaded.ok) return loaded;
      const { kits, problems } = loaded;
      for (const problem of problems) programs.log?.('验证程序安装包不可用：' + problem);
      if (kits.length === 0) return { ok: false, said: 'Hub 上没有验证程序的安装包。缺的是管理员把安装包放到 Hub 上（数据目录的 program-kits 下），或者直接登记一个验证程序。' };
      if (kits.length > 1) return { ok: false, said: 'Hub 上有 ' + kits.length + ' 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。' };
      const kit = kits[0]!;
      if (!HOST.test(host.trim())) return { ok: false, said: '这套环境登记的跳转机地址不是主机名或 IP 地址，写不成安装命令。请把跳转机改成它的地址后重新登记。' };
      // What the command tells the jump host of the environment: its name, its host and its devices as they stand now.
      const named = {
        PROGRAM_ENVIRONMENT: environment,
        PROGRAM_HOST: host.trim(),
        PROGRAM_DEVICES: JSON.stringify(devices.map((device) => ({ name: device.name, type: device.type, addresses: [...device.addresses], build: device.build }))),
      };
      // An environment that already has its command keeps it while it is valid and still says what the environment is: asking again must not change the key under an installation that is running.
      const held = programs.downloads.of(environment);
      if (held !== null && held.owner === owner.id && held.kit.id === kit.id && held.origin === origin && Object.entries(named).every(([name, value]) => held.facts[name] === value)) {
        return { ok: true, command: programCommand(held), expires_at: new Date(held.expiresAt).toISOString(), title: kit.title };
      }
      const altered = await alteredFile(kit);
      if (altered !== null) {
        programs.log?.('验证程序安装包 ' + kit.id + ' 的文件 ' + altered + ' 与清单里的摘要不符，没有交给任何人');
        return { ok: false, said: 'Hub 上的验证程序安装包不完整（有文件与清单不符）。缺的是管理员重新放一份。' };
      }
      // The key of this one program: made here, kept in the vault, and never sent anywhere before the program is attached. The
      // jump host gets its digest, which opens nothing.
      const key = randomBytes(32).toString('hex');
      await programs.secrets.setSecrets(admin, [{ name: programKeyName(environment), value: key }], '成员 ' + owner.name + ' 的环境 ' + environment + ' 的验证程序：Hub 调用它用的密钥，由 Hub 生成');
      const grant = programs.downloads.open({
        kit,
        environment,
        owner: owner.id,
        origin,
        facts: {
          PROGRAM_ENVIRONMENT: named.PROGRAM_ENVIRONMENT,
          PROGRAM_HOST: named.PROGRAM_HOST,
          PROGRAM_KEY_SHA256: createHash('sha256').update(key, 'utf8').digest('hex'),
          PROGRAM_DEVICES: named.PROGRAM_DEVICES,
        },
      });
      return { ok: true, command: programCommand(grant), expires_at: new Date(grant.expiresAt).toISOString(), title: kit.title };
    },

    async attachProgram({ owner, environment, host, endpoint, certificateSha256 }) {
      const programs = deps.programs;
      if (programs === undefined) return { ok: false, said: '这个 Hub 没有可以交给成员安装的验证程序，登记不了。' };
      const admin = await administrator();
      if (admin === null) return { ok: false, said: `现在还不能上机验证：${NO_ADMIN}。` };
      let url: URL;
      try { url = new URL(endpoint); } catch { return { ok: false, said: '安装回执里的地址不是一个网址。请把安装命令最后一行 RECEIPT 原样交回。' }; }
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return { ok: false, said: '安装回执里的地址不是 https 地址，或带了不该有的部分。请把安装命令最后一行 RECEIPT 原样交回。' };
      // The key goes to the jump host the environment is registered with and to no other address a member writes.
      if (hostOf(url.hostname) !== hostOf(host)) return { ok: false, said: '安装回执里的地址不在这套环境登记的跳转机上，Hub 不向别的地址发送密钥。请在登记的那台跳转机上安装，或先把环境的跳转机改对。' };
      if (!/^[0-9a-f]{64}$/.test(certificateSha256)) return { ok: false, said: '安装回执里的证书摘要不是 64 位十六进制。请把安装命令最后一行 RECEIPT 原样交回。' };
      const loaded = await kitsIn(programs);
      if (!loaded.ok) return loaded;
      const { kits } = loaded;
      if (kits.length !== 1) return { ok: false, said: kits.length === 0 ? 'Hub 上没有验证程序的安装包，登记不了。缺的是管理员把安装包放到 Hub 上。' : 'Hub 上有 ' + kits.length + ' 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。' };
      const kit: ProgramKit = kits[0]!;
      const name = programKeyName(environment);
      let key: string;
      try {
        key = (await programs.secrets.readSecrets([{ name }]))[0]!.value;
      } catch {
        return { ok: false, said: 'Hub 没有为这套环境的验证程序生成过密钥。请重新登记这套环境，取得安装命令，在跳转机上执行后再交回执。' };
      }
      const reach = programs.reach ?? programReach;
      const port = url.port === '' ? 443 : Number(url.port);
      const certificate = await reach.certificate(hostOf(url.hostname), port);
      if (certificate === null) return { ok: false, said: 'Hub 连不上跳转机上的验证程序（' + url.host + ' 没有应答）。请确认安装命令执行到了最后一行 RECEIPT、程序在运行，并且 Hub 所在的机器能连到这个地址和端口。' };
      if (createHash('sha256').update(certificate).digest('hex') !== certificateSha256) return { ok: false, said: '这个地址上的程序出示的证书不是安装回执里的那一张，Hub 没有向它发送密钥。请重新执行安装命令，把新的 RECEIPT 交回。' };
      const pem = pemOf(certificate);
      const status = await reach.ping(url.href, pem, key);
      if (status === null) return { ok: false, said: 'Hub 用核对过的证书连不上这个验证程序。请确认程序在运行，再交一次回执。' };
      if (status === 401 || status === 403) return { ok: false, said: '跳转机上的验证程序不认 Hub 为它生成的密钥：它是用一条已经作废的安装命令装的。请重新登记这套环境取得现在的安装命令，在跳转机上再执行一次。' };
      if (status < 200 || status >= 300) return { ok: false, said: '跳转机上的验证程序答了 ' + status + '，不是正常应答。请查看安装命令的输出，修正后再交回执。' };
      const note = '成员 ' + owner.name + ' 的环境 ' + environment + ' 的验证程序，由成员在跳转机上安装、Hub 核对后代为登记';
      const source = {
        ...kit.executor,
        enabled: false,
        resources: [],
        manifest_sha256: null,
        target: installedProgramTarget(environment),
        endpoint: url.href,
        ca: pem,
        credential: `${'$'}{secret:${name}}`,
        precheck_context: { ...((kit.executor.precheck_context ?? {}) as Record<string, unknown>), [INSTALLED_KIT]: kit.id },
      };
      // The program installed for this environment before, if any, is the one that changes: one environment has one.
      const earlier = (await deps.executors.sources(admin)).find((entry) => isProgram(entry.source) && entry.source.target === installedProgramTarget(environment) && typeof entry.source.precheck_context[INSTALLED_KIT] === 'string');
      if (earlier === undefined) await deps.executors.add(admin, source, undefined, note);
      else await deps.executors.update(admin, earlier.id, source, note);
      return { ok: true, endpoint: url.href };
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

  // Calls that make or register something for one environment run one after another. Each looks for what an earlier one made before it
  // adds or changes anything, so two that ran together would both find nothing and make the same command with a key of its own, or
  // add the same program, or the same executor, twice: a client asks again when a call is slow, and the call that hands in a receipt
  // can be repeated.
  const queued = new Map<string, Promise<void>>();
  const oneAtATime = async <T>(environment: string, work: () => Promise<T>): Promise<T> => {
    const mine = (queued.get(environment) ?? Promise.resolve()).then(work);
    const finished = mine.then(() => undefined, () => undefined);
    queued.set(environment, finished);
    try {
      return await mine;
    } finally {
      if (queued.get(environment) === finished) queued.delete(environment);
    }
  };
  return {
    ...port,
    prepareProgram: (input) => oneAtATime(input.environment, () => port.prepareProgram!(input)),
    attachProgram: (input) => oneAtATime(input.environment, () => port.attachProgram!(input)),
    bind: (input) => oneAtATime(input.environment, () => port.bind(input)),
  };
}

