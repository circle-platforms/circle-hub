// What the Hub does for a member's environment that only the Hub may do (D06 R[8], decisions 1 and 2): it writes the named documents and
// the executor an environment's runs need. It is the Hub's own act, recorded as an administrator's the way the dispatch service starts a
// job for an accepted run (the first enabled administrator) with the member named in the note, so that nobody reading the record is led
// to think the member did it: a member cannot (`doc put` and `executor add` are the administrators'), and no request of a member reaches
// this module except through a hosted component's port, with what it writes fixed here: the environment's inventory, its copies of the
// documents of a registered program, and an executor derived from that program. A program is one an administrator registered or,
// where an administrator placed an installation kit, one the member installed on the jump host of his own environment and the Hub
// checked there (D06 R[9] as amended, decision 214). No credential an administrator registered goes to an address a member names;
// the key of an installed program is made by the Hub for that one program and goes only to the jump host the environment is
// registered with, to the machine that fetched the installation, once its certificate matches the receipt.
import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { ExecutorRegistry, deriveExecutor, isProgram, packWarrant, programOf, programReach, registrationMissing, sameAddress, type ProgramReach } from '../../dispatch/api.ts';
import type { LeaseService } from '../../leases/api.ts';
import { ConflictError, canonicalBytes, isAdmin, sha256Hex, type Principal, type RecordsKit } from '../../records/api.ts';
import type { HostedEnvironments, KnownEnvironment } from '../../ports.ts';
import { DOC_NAME, DocsError, type Docs } from '../docs.ts';
import { alteredFile, loadProgramKits, programCommand, proofKey, type ProgramDownloads, type ProgramKit } from './program-kits.ts';

/** A content digest as an executor's definition writes it. */
const DIGEST = /^[0-9a-f]{64}$/;

/** The name of the inventory document of an environment: the Hub's own prefix, so that no administrator's document is overwritten by accident. */
export const inventoryDocumentName = (environment: string): string => `member-bed-${environment}`;
/** The environment a document name is the inventory name of; null for any other name. */
export const inventoriedEnvironment = (name: string): string | null => (name.startsWith('member-bed-') && name.length > 'member-bed-'.length ? name.slice('member-bed-'.length) : null);
/** The name of an environment's copy of one of its program's documents. */
export const documentCopyName = (slot: string, environment: string): string => `member-${slot.replaceAll('_', '-').slice(0, 12)}-${environment}`;

export interface HostedEnvironmentsDeps {
  records: Pick<RecordsKit, 'principals' | 'objects' | 'authorizations'>;
  docs: Pick<Docs, 'put' | 'show' | 'list'>;
  /** Who registered each environment's lease prefix. */
  leases: Pick<LeaseService, 'registrations'>;
  /** The executors: what the registry holds, and the one place that registers them. */
  executors: Pick<ExecutorRegistry, 'sources' | 'readSource' | 'get' | 'add' | 'update' | 'disable'>;
  /**
   * Installable verification programs (D06 R[9]): where an administrator placed the kits, the download grants of this process, the
   * named secrets of the vault, and how a program is reached before it is registered (replaced in tests). Without it no member is
   * offered an installation, and a program is what an administrator registered, as before.
   */
  programs?: {
    directory: string;
    downloads: ProgramDownloads;
    secrets: Pick<RecordsKit['variables'], 'setSecrets' | 'readSecrets'>;
    /** Whether the vault holds a secret of this name: asked before one is read, so that a vault that cannot be read is not taken for a name that is not there. */
    hasSecret: (name: string) => Promise<boolean>;
    reach?: ProgramReach;
    /** The version in use of a workflow, or null when none is published: a kit's definition is registered at it (proofInUse). */
    workflowVersion?: (pack: string) => Promise<string | null>;
    log?: (line: string) => void;
  };
}

/**
 * The proof of a kit's definition, with its verification function at the version of the workflow that is in use now. A kit
 * names the version it was made with, and a version that is no longer in use cannot be registered; afterwards the program
 * follows each publication like any executor (publication-follow.ts). Anything that is not `<workflow>.<check>@<version>`,
 * and a workflow the Hub has not published, is left as the kit wrote it: the registration then says what is wrong with it.
 */
export async function proofInUse(proof: unknown, versionOf: ((pack: string) => Promise<string | null>) | undefined): Promise<unknown> {
  if (versionOf === undefined || proof === null || typeof proof !== 'object' || Array.isArray(proof)) return proof;
  const named = packWarrant((proof as Record<string, unknown>).warrant_id);
  if (named === null) return proof;
  const inUse = await versionOf(named.pack);
  return inUse === null || inUse === named.version ? proof : { ...proof, warrant_id: `${named.pack}.${named.check}@${inUse}` };
}

/** The key under which the executor of a program installed from a kit names the kit. */
export const INSTALLED_KIT = 'installed_kit';
/** And the key of the digest of that kit's files when the program was registered (ProgramKit.content): a kit keeps its id when its files change. */
export const INSTALLED_KIT_FILES = 'installed_kit_files';
/** The name of the secret that holds the key the Hub calls the installed program of one environment with. */
export const programKeyName = (environment: string): string => `PROGRAM_KEY_${environment.toUpperCase().replaceAll('-', '_')}`;
/** The target the program installed for one environment is registered under: by it the environment's own program is found again, and it names no environment an executor covers. */
export const installedProgramTarget = (environment: string): string => `program-${environment}`;
/** A host as it is compared: lower case, no brackets around an IPv6 address, no dot at the end of a name. A jump host is an IP address. */
const hostOf = (text: string): string => text.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
/** An address only this machine, or only its own link, answers at: the Hub neither installs to it nor calls it for a member. */
const isLocal = (host: string): boolean => {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const family = isIP(host);
  if (family === 4) return /^(127\.|0\.|169\.254\.)/.test(host) || /^(22[4-9]|2[3-5][0-9])\./.test(host);
  if (family === 6) {
    // An IPv4 address written as IPv6 is local when the IPv4 address is. A URL parser writes it in hexadecimal (::ffff:7f00:1), which is how
    // the host of an address in a receipt or of the Hub's own address arrives here.
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (mapped !== null) {
      const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
      return isLocal([high >> 8, high & 255, low >> 8, low & 255].join('.'));
    }
    return host === '::1' || host === '::' || /^fe[89ab][0-9a-f]:/.test(host) || host.startsWith('ff') || /^::ffff:(127\.|0\.|169\.254\.)/.test(host);
  }
  return false;
};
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

  /** One registration of a program at a time for an environment: two receipts handed in at once must not make two programs. */
  const turns = new Map<string, Promise<unknown>>();
  const serialized = <T>(environment: string, work: () => Promise<T>): Promise<T> => {
    const turn = (turns.get(environment) ?? Promise.resolve()).then(work, work);
    const kept = turn.catch(() => undefined).finally(() => { if (turns.get(environment) === kept) turns.delete(environment); });
    turns.set(environment, kept);
    return turn;
  };

  /** Whom an executor is given to now: the newest decision for each subject, when it is a grant that has not expired. */
  const assignmentsNow = async (executor: string): Promise<{ users: Set<string>; teams: Set<string>; everyone: boolean }> => {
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
    return given;
  };

  type Sources = Awaited<ReturnType<HostedEnvironmentsDeps['executors']['sources']>>;
  /**
   * The registered verification programs an environment means by an address: those an administrator registered there and those a
   * member installed for this very environment, never one installed for another. When none is at the address, the ones installed for
   * this environment wherever they are: a mistyped address must not take its verification away.
   */
  const programsAt = (sources: Sources, endpoint: string, environment: string): Sources => {
    const installedFor = (entry: Sources[number]): string | null => (typeof entry.source.precheck_context[INSTALLED_KIT] === 'string' ? entry.source.target : null);
    const named = sources.filter((entry) => isProgram(entry.source) && sameAddress(entry.source.endpoint, endpoint) && (installedFor(entry) === null || installedFor(entry) === installedProgramTarget(environment)));
    return named.length > 0 ? named : sources.filter((entry) => isProgram(entry.source) && installedFor(entry) === installedProgramTarget(environment));
  };

  /**
   * Whether the programs a member installed for an environment were registered from other files of the kit than the ones the Hub
   * holds now ('another'), or before the Hub kept which ('unrecorded'): the one case in which the installation is offered again.
   * Nothing when the programs are an administrator's, or the Hub holds no kit, or more than one.
   */
  const reinstallOf = async (named: Sources): Promise<{ reinstall?: 'another' | 'unrecorded' }> => {
    const installed = named.filter((entry) => typeof entry.source.precheck_context[INSTALLED_KIT] === 'string');
    if (deps.programs === undefined || installed.length === 0) return {};
    const { kits } = await loadProgramKits(deps.programs.directory);
    if (kits.length !== 1) return {};
    const from = installed.map((entry) => entry.source.precheck_context[INSTALLED_KIT_FILES]);
    if (from.every((content) => content === kits[0]!.content)) return {};
    return { reinstall: from.some((content) => typeof content === 'string' && content !== kits[0]!.content) ? 'another' : 'unrecorded' };
  };

  /** One definition of a kit as the program installed from it is registered: at its address, with its certificate and the reference of its key. */
  const installedSource = async (kit: { id: string; content?: string }, definition: Record<string, unknown>, at: { target: string; endpoint: string; ca: unknown; credential: unknown }): Promise<Record<string, unknown>> => ({
    ...definition,
    // At the version of the workflow in use now, whichever the kit was made with.
    ...(definition.proof === undefined ? {} : { proof: await proofInUse(definition.proof, deps.programs?.workflowVersion) }),
    enabled: false,
    resources: [],
    manifest_sha256: null,
    target: at.target,
    endpoint: at.endpoint,
    ca: at.ca,
    credential: at.credential,
    precheck_context: { ...((definition.precheck_context ?? {}) as Record<string, unknown>), [INSTALLED_KIT]: kit.id, ...(kit.content === undefined ? {} : { [INSTALLED_KIT_FILES]: kit.content }) },
  });

  /**
   * The further definitions of the kit a program was installed from, registered for an environment whose program was installed before
   * the kit carried them (decision 223): each at the address, with the certificate and the key of the program that is there. Nothing new
   * is trusted by this: it is the same program, reached the same way. What cannot be registered is the operator's to see, and the
   * environment is bound to what is registered.
   */
  const registerFurther = async (admin: Principal, environment: string, installed: { source: Sources[number]['source'] }, note: string): Promise<void> => {
    const programs = deps.programs;
    const kitId = installed.source.precheck_context[INSTALLED_KIT];
    if (programs === undefined || typeof kitId !== 'string') return;
    try {
      const { kits, problems } = await loadProgramKits(programs.directory);
      for (const problem of problems) programs.log?.('验证程序安装包不可用：' + problem);
      const kit = kits.find((one) => one.id === kitId);
      if (kit === undefined || kit.also === undefined || kit.also.length === 0) return;
      const have = new Set((await deps.executors.sources(admin)).filter((entry) => isProgram(entry.source) && entry.source.target === installed.source.target && entry.source.precheck_context[INSTALLED_KIT] === kitId).map((entry) => proofKey(entry.source)));
      for (const definition of kit.also) {
        if (have.has(proofKey(definition))) continue;
        // The program is the one that was installed: a further definition names the files it was installed from, not the ones the Hub holds now.
        const from = installed.source.precheck_context[INSTALLED_KIT_FILES];
        await deps.executors.add(admin, await installedSource({ id: kit.id, ...(typeof from === 'string' ? { content: from } : {}) }, definition, { target: installed.source.target, endpoint: installed.source.endpoint, ca: installed.source.ca, credential: installed.source.credential }), undefined, note);
      }
    } catch (error) {
      programs.log?.('为环境 ' + environment + ' 补登记安装包 ' + kitId + ' 的其余定义时出错：' + (error instanceof Error ? error.name + '：' + error.message.slice(0, 300) : 'Error'));
    }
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
        // A binding that was dissolved: the executor the Hub made for a member's environment, disabled since.
        if (!entry.source.enabled && programOf(entry.source) !== null) continue;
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
        const given = await assignmentsNow(executor);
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
      const named = programsAt(sources, endpoint, environment);
      if (named.length === 0) {
        return { ok: false, unregistered: true, said: `现在还不能上机验证：Hub 里没有登记地址是 ${endpoint} 的验证程序。缺的是这个验证程序的登记，要管理员来做（登记成停用、不带设备的执行器）。登记好以后重新登记这套环境，Hub 会把它绑上。` };
      }
      // One address may hold several programs when each proves something else (decision 223): the environment is bound to all of them,
      // and the first stands for them. Two that prove the same thing, or that name different documents for one slot, cannot be told apart.
      const slots = new Map<string, string>();
      let apart = new Set(named.map((entry) => proofKey(entry.source))).size === named.length;
      for (const entry of named) {
        for (const [slot, name] of Object.entries(entry.source.input_documents ?? {})) {
          if (slots.has(slot) && slots.get(slot) !== name) apart = false;
          slots.set(slot, name);
        }
      }
      if (!apart) return { ok: false, said: `现在还不能上机验证：Hub 里有 ${named.length} 个验证程序登记在地址 ${endpoint}，不能确定绑哪一个。缺的是管理员只留一个。` };
      const program = named[0]!;
      const taken = sources.find((entry) => entry.source.enabled && entry.source.resources.length > 0 && named.some((one) => programOf(entry.source) === one.id) && entry.source.target !== environment);
      if (taken !== undefined) {
        return { ok: false, said: '现在还不能上机验证：这个验证程序已经绑给了另一套环境，一个验证程序只绑一套环境。缺的是另一个验证程序，或让那套环境先解除绑定（管理员来做）。' };
      }
      const documents: Record<string, Uint8Array> = {};
      for (const [slot, name] of slots) {
        const info = await deps.docs.show(name);
        const bytes = info === null ? null : await deps.records.objects.get(info.sha256);
        if (bytes === null) return { ok: false, said: `现在还不能上机验证：验证程序登记的文档 ${name}（${slot}）在 Hub 里读不到。缺的是管理员把它发布出来。` };
        documents[slot] = bytes;
      }
      return { ok: true, program: { id: program.id, documents, ...(await reinstallOf(named)) } };
    },

    async prepareProgram({ owner, environment, host, devices, origin }) {
      const programs = deps.programs;
      if (programs === undefined) return { ok: false, said: '这个 Hub 没有可以由成员安装的验证程序。缺的是验证程序的登记，要管理员来做。' };
      // One at a time for an environment: two registrations at once get one key and one command.
      return serialized(environment, async () => {
      try {
        const admin = await administrator();
        if (admin === null) return { ok: false, said: `${NO_ADMIN}。` };
        const { kits, problems } = await loadProgramKits(programs.directory);
        for (const problem of problems) programs.log?.('验证程序安装包不可用：' + problem);
        if (kits.length === 0) return { ok: false, said: 'Hub 上没有验证程序的安装包。缺的是管理员把安装包放到 Hub 上（数据目录的 program-kits 下），或者直接登记一个验证程序。' };
        if (kits.length > 1) return { ok: false, said: 'Hub 上有 ' + kits.length + ' 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。' };
        const kit = kits[0]!;
        const jump = hostOf(host);
        // The Hub knows which machine ran the installation by the address its script was fetched from, which is an IP address: a jump
        // host written as a name could never be matched with it.
        if (isIP(jump) === 0) return { ok: false, said: '这套环境登记的跳板机不是一个 IP 地址（不带端口）。Hub 按取走安装脚本的来源地址核对安装是在哪台机器上做的，所以这里要写 IP 地址，不写主机名。请把跳板机改成它的 IP 地址后重新登记。' };
        if (isLocal(jump)) return { ok: false, said: '这套环境登记的跳板机是本机或链路本地地址，Hub 不向这类地址安装和调用验证程序。请把跳板机改成它在网络上的地址后重新登记。' };
        // The jump host fetches from the address the member's client reached the Hub by: one that only this machine answers at is of no use to it.
        let reached: string;
        try { reached = hostOf(new URL(origin).hostname); } catch { reached = ''; }
        if (reached === '' || isLocal(reached)) return { ok: false, said: '成员的客户端是经本机地址连到 Hub 的，跳板机用这个地址够不到 Hub。请让客户端改用 Hub 在网络上的地址连接后重新登记，或请管理员登记验证程序。' };
        const altered = await alteredFile(kit);
        if (altered !== null) {
          programs.log?.('验证程序安装包 ' + kit.id + ' 的文件 ' + altered + ' 与清单里的摘要不符，没有交给任何人');
          return { ok: false, said: 'Hub 上的验证程序安装包不完整（有文件与清单不符）。缺的是管理员重新放一份。' };
        }
        // The key of this one program is made once and kept in the vault. Asking for the command again never changes it: a program
        // that runs with its digest must not be locked out because its environment was registered again. The jump host gets the
        // digest, which opens nothing.
        const name = programKeyName(environment);
        let key: string;
        if (await programs.hasSecret(name)) key = (await programs.secrets.readSecrets([{ name }]))[0]!.value;
        else {
          key = randomBytes(32).toString('hex');
          await programs.secrets.setSecrets(admin, [{ name, value: key }], '成员 ' + owner.name + ' 的环境 ' + environment + ' 的验证程序：Hub 调用它用的密钥，由 Hub 生成');
        }
        const facts = {
          PROGRAM_ENVIRONMENT: environment,
          PROGRAM_HOST: jump,
          PROGRAM_KEY_SHA256: createHash('sha256').update(key, 'utf8').digest('hex'),
          PROGRAM_DEVICES: JSON.stringify(devices.map((device) => ({ name: device.name, type: device.type, addresses: [...device.addresses], build: device.build }))),
        };
        // The command an environment already has stays while it is valid and still says the same: the same owner, kit, Hub address
        // and facts. Anything else (another jump host, other devices) is a new command.
        const held = programs.downloads.of(environment);
        const same = held !== null && held.owner === owner.id && held.kit.id === kit.id && held.origin === origin && JSON.stringify(held.facts) === JSON.stringify(facts);
        const grant = same ? held : programs.downloads.open({ kit, environment, owner: owner.id, origin, facts });
        return { ok: true, command: programCommand(grant), expires_at: new Date(grant.expiresAt).toISOString(), title: kit.title };
      } catch (error) {
        // Whatever stops the preparation is the operator's to see, and the member's registration stands without a command.
        programs.log?.('为环境 ' + environment + ' 准备验证程序安装命令时出错：' + (error instanceof Error ? error.name + '：' + error.message.slice(0, 300) : 'Error'));
        return { ok: false, said: 'Hub 准备安装命令时出错，原因已记在运行日志里。请管理员查看后，重新登记这套环境再试。' };
      }
      });
    },

    async attachProgram({ owner, environment, host, endpoint, certificateSha256 }) {
      const programs = deps.programs;
      if (programs === undefined) return { ok: false, kind: 'setup', said: '这个 Hub 没有可以由成员安装的验证程序，登记不了。' };
      let url: URL;
      try { url = new URL(endpoint); } catch { return { ok: false, kind: 'receipt', said: '安装回执里的地址不是一个网址。请把安装命令输出的最后一行 RECEIPT 原样填进 receipt。' }; }
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return { ok: false, kind: 'receipt', said: '安装回执里的地址不是 https 地址，或带了不该有的部分。请把安装命令输出的最后一行 RECEIPT 原样填进 receipt。' };
      if (!/^[0-9a-f]{64}$/.test(certificateSha256)) return { ok: false, kind: 'receipt', said: '安装回执里的证书摘要不是 64 位十六进制。请把安装命令输出的最后一行 RECEIPT 原样填进 receipt。' };
      const jump = hostOf(host);
      const at = hostOf(url.hostname);
      // The key goes to the jump host the environment is registered with and to no other address a member writes.
      if (isIP(jump) === 0 || isLocal(jump) || at !== jump) return { ok: false, kind: 'receipt', said: '安装回执里的地址不在这套环境登记的跳板机上，Hub 不向别的地址发送密钥。请在登记的那台跳板机上执行安装命令，或先把环境的跳板机改对后重新登记。' };
      // And only to a machine that fetched this environment's installation from the Hub: the receipt of an installation the Hub
      // handed out, not an address somebody would like the Hub to call.
      const grant = programs.downloads.of(environment);
      if (grant === null || grant.owner !== owner.id || grant.fetchedFrom.length === 0) return { ok: false, kind: 'receipt', said: 'Hub 没有这套环境近一小时内取过安装脚本的记录（安装命令已过期、Hub 重启过，或命令还没有在跳板机上执行）。请重新登记这套环境取得安装命令，在跳板机上执行后，把新的 RECEIPT 填进 receipt。' };
      if (!grant.fetchedFrom.some((from) => hostOf(from) === at)) return { ok: false, kind: 'receipt', said: '安装脚本是从另一个地址取走的，不是回执里写的这台跳板机：Hub 不向没有执行过安装的地址发送密钥。请在这套环境登记的跳板机上执行安装命令（跳板机访问 Hub 时要用它登记的这个地址出网）。' };
      return serialized(environment, async () => {
        try {
          const admin = await administrator();
          if (admin === null) return { ok: false, kind: 'setup', said: `${NO_ADMIN}。` };
          const { kits, problems } = await loadProgramKits(programs.directory);
          for (const problem of problems) programs.log?.('验证程序安装包不可用：' + problem);
          if (kits.length !== 1) return { ok: false, kind: 'setup', said: kits.length === 0 ? 'Hub 上没有验证程序的安装包，登记不了。缺的是管理员把安装包放到 Hub 上。' : 'Hub 上有 ' + kits.length + ' 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。' };
          const kit: ProgramKit = kits[0]!;
          const name = programKeyName(environment);
          if (!(await programs.hasSecret(name))) return { ok: false, kind: 'receipt', said: 'Hub 没有为这套环境的验证程序生成过密钥。请重新登记这套环境取得安装命令，在跳板机上执行后，把 RECEIPT 填进 receipt。' };
          const key = (await programs.secrets.readSecrets([{ name }]))[0]!.value;
          // The installation that is handed in is the one this command made: its key is the one in the vault.
          if (createHash('sha256').update(key, 'utf8').digest('hex') !== grant.facts.PROGRAM_KEY_SHA256) return { ok: false, kind: 'receipt', said: '这套环境的安装命令是按另一把密钥发出的，不是现在这一把。请重新登记这套环境取得现在的安装命令，在跳板机上再执行一次。' };
          const sources = await deps.executors.sources(admin);
          const target = installedProgramTarget(environment);
          const elsewhere = sources.find((entry) => isProgram(entry.source) && sameAddress(entry.source.endpoint, url.href) && entry.source.target !== target);
          if (elsewhere !== undefined) return { ok: false, kind: 'receipt', said: '这个地址上已经登记着另一个验证程序，一个地址只登记一个。请管理员核对那一个登记，或让这套环境的程序监听另一个端口。' };
          const reach = programs.reach ?? programReach;
          const port = url.port === '' ? 443 : Number(url.port);
          const certificate = await reach.certificate(at, port);
          if (certificate === null) return { ok: false, kind: 'unreachable', said: 'Hub 连不上跳板机上的验证程序（' + url.host + ' 没有应答）。请确认安装命令执行到了最后一行 RECEIPT、程序在运行，并且 Hub 所在的机器能连到这个地址和端口。' };
          if (createHash('sha256').update(certificate).digest('hex') !== certificateSha256) return { ok: false, kind: 'receipt', said: '这个地址上的程序出示的证书不是安装回执里的那一张，Hub 没有向它发送密钥。请重新执行安装命令，把新的 RECEIPT 填进 receipt。' };
          const pem = pemOf(certificate);
          const status = await reach.ping(url.href, pem, key);
          if (status === null) return { ok: false, kind: 'unreachable', said: 'Hub 读到了这个程序的证书，但用只信任这张证书的连接调用它没有成功。常见的原因是证书不是自签名的，或证书里没有写这台跳板机的地址：这是安装包的问题，请管理员核对；也可能是程序刚好停了，可以再试一次。' };
          if (status === 401 || status === 403) return { ok: false, kind: 'receipt', said: '跳板机上的验证程序拒绝了 Hub 为它生成的密钥（答 ' + status + '）：它多半是用一条旧的安装命令装的。请重新登记这套环境取得现在的安装命令，在跳板机上再执行一次。' };
          if (status < 200 || status >= 300) return { ok: false, kind: 'unreachable', said: '跳板机上的验证程序答了 ' + status + '，不是正常应答。请查看安装命令的输出和程序的日志，修正后再把 RECEIPT 填进 receipt。' };
          const note = '成员 ' + owner.name + ' 的环境 ' + environment + ' 的验证程序，由成员在跳板机上安装、Hub 核对后代为登记';
          // The kit's first definition and its further ones (decision 223), each a program of its own at this address. The program
          // installed for this environment before, if any, is the one that changes: one environment has one for each thing proved.
          const register = async (definition: Record<string, unknown>): Promise<void> => {
            const source = await installedSource(kit, definition, { target, endpoint: url.href, ca: pem, credential: `${'$'}{secret:${name}}` });
            const earlier = sources.find((entry) => isProgram(entry.source) && entry.source.target === target && typeof entry.source.precheck_context[INSTALLED_KIT] === 'string' && proofKey(entry.source) === proofKey(source));
            if (earlier === undefined) await deps.executors.add(admin, source, undefined, note);
            else await deps.executors.update(admin, earlier.id, source, note);
          };
          await register(kit.executor);
          // A further definition that cannot be registered leaves the program registered by its first: the installation stands, the
          // ones after it wait for the next registration of the environment (registerFurther), and the operator's log says why.
          try {
            for (const definition of kit.also ?? []) await register(definition);
          } catch (error) {
            programs.log?.('登记环境 ' + environment + ' 的验证程序时，安装包 ' + kit.id + ' 的一份其余定义没有登记上：' + (error instanceof Error ? error.name + '：' + error.message.slice(0, 300) : 'Error'));
          }
          return { ok: true, endpoint: url.href };
        } catch (error) {
          // The definition a kit carries is checked when it is registered, and so are the vault and the registry: what fails here is
          // the operator's to see.
          programs.log?.('登记环境 ' + environment + ' 的验证程序时出错：' + (error instanceof Error ? error.name + '：' + error.message.slice(0, 300) : 'Error'));
          return { ok: false, kind: 'setup', said: 'Hub 登记这个验证程序时出错，原因已记在运行日志里（多半是安装包里的执行器定义不合要求，或密钥库读不了）。请管理员查看后再试。' };
        }
      });
    },

    async bind({ owner, environment, program, inventory, devices, resources, documents }) {
      // One at a time for an environment: a registration repeated at once must not add its executor twice.
      return serialized(environment, async () => {
      const admin = await administrator();
      if (admin === null) return { ok: false, said: `现在还不能上机验证：${NO_ADMIN}。` };
      const current = await deps.executors.readSource(program);
      if (current === null || !isProgram(current.source)) return { ok: false, said: '现在还不能上机验证：这个验证程序的登记刚刚变了，不再是可绑的验证程序。请重新登记这套环境。' };
      // What the executor of the environment would still lack to dispatch, said before anything is written.
      const resolved = await deps.executors.get(program);
      const lacking = resolved === null ? ['credential'] : registrationMissing({ ...resolved.definition, manifest_sha256: inventory.sha256, resources: [...resources] });
      if (lacking.length > 0) return { ok: false, said: `现在还不能上机验证：验证程序的登记还缺 ${lacking.join('、')}，绑上也派发不了。缺的是管理员补齐这个验证程序的登记。` };
      const note = `成员 ${owner.name} 的环境 ${environment}，由 Hub 代为绑定验证程序`;
      await registerFurther(admin, environment, current, note);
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
      /** The environment's copies of the documents one program names: a program is handed its own slots and no other's. */
      const copiesFor = (source: { input_documents?: Record<string, string> }): Record<string, string> => Object.fromEntries(Object.entries(names).filter(([slot]) => Object.hasOwn(source.input_documents ?? {}, slot)));
      const derived = deriveExecutor(current.source, program, { name: environment, devices, resources, manifestSha256: inventory.sha256, documents: copiesFor(current.source) });
      if (!derived.ok) {
        return { ok: false, said: `现在还不能上机验证：验证程序要核的设备里，环境 ${environment} 没有：${derived.missing.join('、')}。缺的是这些设备登记在环境里，或管理员核对验证程序的配置。` };
      }
      const sources = await deps.executors.sources(admin);
      /** Registers the executor derived from one program for this environment, or changes the one that is there, and gives it to the owner. */
      const keep = async (programId: string, source: Record<string, unknown>) => {
        const existing = sources.find((entry) => entry.source.resources.length > 0 && programOf(entry.source) === programId && entry.source.target === environment);
        const executor = existing === undefined
          ? await deps.executors.add(admin, source, undefined, note)
          : await deps.executors.update(admin, existing.id, source, note);
        // The environment is the owner's: he is given its executor as anybody he shares it with will be, by an assignment.
        if (!(await deps.records.authorizations.isActive('resource_assign', owner.id, executor.id))) {
          const user = await deps.records.principals.get(owner.id);
          if (user !== null && !user.disabled) await deps.records.authorizations.assignResource({ id: user.id, name: user.name, role: user.role }, executor.id, owner.id);
        }
        return executor;
      };
      const executor = await keep(program, derived.source);
      // Every other program at the address is bound too (decision 223): what the same program does for another workflow. One that cannot
      // be bound leaves the environment verified by the first; why is the operator's to see.
      for (const further of programsAt(sources, current.source.endpoint, environment)) {
        if (further.id === program) continue;
        try {
          const definition = await deps.executors.get(further.id);
          const missing = definition === null ? ['credential'] : registrationMissing({ ...definition.definition, manifest_sha256: inventory.sha256, resources: [...resources] });
          const made = missing.length > 0 ? null : deriveExecutor(further.source, further.id, { name: environment, devices, resources, manifestSha256: inventory.sha256, documents: copiesFor(further.source) });
          if (made === null || !made.ok) {
            deps.programs?.log?.('环境 ' + environment + ' 没有绑上验证程序 ' + further.id + '：' + (made === null ? '登记还缺 ' + missing.join('、') : '环境里没有它要核的设备 ' + made.missing.join('、')));
            continue;
          }
          await keep(further.id, made.source);
        } catch (error) {
          deps.programs?.log?.('环境 ' + environment + ' 绑定验证程序 ' + further.id + ' 时出错：' + (error instanceof Error ? error.name + '：' + error.message.slice(0, 300) : 'Error'));
        }
      }
      return { ok: true, executor: executor.id, check: null };
      });
    },

    async unbind({ owner, environment }) {
      // In the turn of the environment, like a binding: an unregistration and a registration of one name do not cross.
      return serialized(environment, async () => {
        const admin = await administrator();
        if (admin === null) return { ok: false, said: `${NO_ADMIN}。` };
        const made = (await deps.executors.sources(admin)).filter((entry) => programOf(entry.source) !== null && entry.source.target === environment && entry.source.resources.length > 0);
        const note = `成员 ${owner.name} 的环境 ${environment} 已注销，由 Hub 代为解除验证程序的绑定`;
        let revoked = 0;
        for (const entry of made) {
          // Disabled first: should a revocation below fail, what is left is a disabled executor with some of its shares, not an
          // enabled one without them.
          if (entry.source.enabled) await deps.executors.disable(admin, entry.id);
          const given = await assignmentsNow(entry.id);
          // Whoever it was shared with loses it. Its owner keeps it: the name stays his to register again, and nobody else's.
          for (const subject of [...[...given.users].filter((id) => id !== owner.id), ...given.teams, ...(given.everyone ? ['*'] : [])]) {
            try {
              await deps.records.authorizations.unassignResource(admin, entry.id, subject, note);
              revoked += 1;
            } catch (error) {
              // An account or a team that is gone is taken nothing from (the records refuse a decision about it) and uses nothing.
              if (!(error instanceof ConflictError)) throw error;
            }
          }
        }
        return { ok: true, executors: made.map((entry) => entry.id), revoked };
      });
    },
  };
}

