// What keeps the automation-platform component in the Hub and nowhere else: the Hub's records (what was registered, shared, done and
// reached in onboarding), its leases (who holds an environment and whose it is: read when asked, never copied), its dispatch service
// (whether a job still runs on a lease) and its access tokens (who is calling). Beside it the test-bed workflow books the same
// devices under the same keys (bed/<bed>/<device>), so a lease taken there is a lease here.
import { LeaseOpSchema, type CallErrorCategory } from '../../../contracts/generated/vocabulary.ts';
import { canonicalBytes, isId, newId, RecordsError, sha256Hex, type Page, type Principal, type RecordInput, type RecordsKit, type StoredRecord, type User } from '../../../hub/records/api.ts';
import { addressCandidates, compareBooking, type BedReadings } from './bed-readings.ts';
import type { LeaseService } from '../../../hub/leases/api.ts';
import type { DispatchService } from '../../../hub/dispatch/api.ts';
import type { HostedEnvironments, HostedRuns, KnownEnvironment, RunGrant } from '../../../hub/ports.ts';
import { bedDeviceKey } from '../../workflow/test-bed/functions/bed-key.ts';
import { adaptDocuments } from './environment-documents.ts';
import { bookingsOf, holdsDevice } from './lease-bookings.ts';
import { localMinute } from './occupancy-text.ts';
import { DEVICE_NAME, ENVIRONMENT_NAME, inventoryDocumentOf } from './inventory-document.ts';
import { isNamedService, rejectedProtocols } from './types.ts';
import type { AutomationPlatformBacking, BedAuditEntry, BedLeaseState, BedVerification, CallerIdentity, OnboardingProgressRecord, StoredBedRecord } from './types.ts';

/**
 * What the component starts on a member's behalf, and nothing else (D06 R[8]): the booking workflow's actions to take an environment, let
 * it go and force it free. The member need not have that workflow assigned; the Hub hands the component a run port that reaches no
 * further than this (hub/server/assemble/component-runs.ts).
 */
export const COMPONENT_RUN_GRANT: RunGrant = { pack: 'test-bed', parameter: 'action', values: LeaseOpSchema.extract(['acquire', 'release', 'force_release']).options };

/** One record for each environment name, written once: the list a start reads, so that it costs the number of environments and not of their changes. */
const BED_LISTED_KEY = 'automation.beds';
/** Every state of one environment as registered (value: its name); the newest is the one that counts. */
const BED_STATE_KEY = 'automation.bed_state';
/** What was done to one environment (value: its name). */
const AUDIT_KEY = 'automation.audit';
/** One member's onboarding progress for one environment name. */
const ONBOARDING_KEY = 'automation.onboarding';
const COMPONENT = 'automation-platform@1';

/** The index value of one member's progress for one environment name: the pair, so that two members' records never share a value. */
const onboardingIndexValue = (ownerId: string, bedId: string): string => JSON.stringify([ownerId, bedId]);

/**
 * What an environment's name and its devices' names must be for the Hub to book them: the lease key is bed/<bed>/<device>, the booking
 * workflow reads the environment from a document named for it, and that workflow's inventory takes names of this shape only
 * (inventory-document.ts). An environment that cannot be booked is not registered, so that nobody is told a booking is impossible only
 * when he asks for one.
 */
function nameProblem(bed: StoredBedRecord): string | null {
  const bedId = bed.inventory.bed_id;
  const clip = (text: string): string => (text.length > 40 ? text.slice(0, 40) + '…' : text);
  const wrong: string[] = [];
  if (!ENVIRONMENT_NAME.test(bedId)) wrong.push(`环境编号“${clip(bedId)}”`);
  const seen = new Set<string>();
  for (const device of bed.inventory.devices) {
    if (!DEVICE_NAME.test(device.name)) wrong.push(`设备名“${clip(device.name)}”`);
    else if (seen.has(device.name)) wrong.push(`设备名“${clip(device.name)}”写了两次`);
    seen.add(device.name);
  }
  return wrong.length === 0
    ? null
    : `参数无效：${wrong.join('、')}不合要求。环境编号只用小写字母、数字和连字符，最多 40 个字符；设备名以小写字母或数字开头，只用小写字母、数字、下划线和连字符，最多 64 个字符，不重复。请改名后重新登记环境 ${clip(bedId)}。`;
}

/** The identity of an authenticated principal as the component works with it: the account, its name, its teams and whether it administers. */
export function createHubCallerIdentity(
  records: Pick<RecordsKit, 'principals' | 'teams' | 'authorizations'>,
): (principal: Principal) => Promise<CallerIdentity | null> {
  return async (auth: Principal): Promise<CallerIdentity | null> => {
    const user: User | null = await records.principals.get(auth.id);
    if (!user || user.disabled || Boolean(user.deleted_at)) return null;
    const teamIds = new Set<string>();
    if (records.teams?.list) {
      const visibleTeams = await records.teams.list(auth).catch(() => []);
      if (user.role !== 'admin') {
        for (const team of visibleTeams) teamIds.add(team.id);
      } else if (records.authorizations?.history) {
        let cursor: string | null = null;
        do {
          const page = await records.authorizations.history({ permission: 'assign', subject: auth.id, limit: 200, cursor });
          for (const row of page.items) {
            if (!row.body.revoked && row.body.object.startsWith('tm_')) teamIds.add(row.body.object);
          }
          cursor = page.next;
        } while (cursor !== null);
      }
    }
    return {
      user_id: user.id,
      display_name: user.name,
      teams: [...teamIds].sort(),
      is_admin: user.role === 'admin',
    };
  };
}

/**
 * Authenticates a Hub Bearer token into the server-verified identity of its member (never an `args.caller`). Like /mcp it takes an
 * access token only: the token of a console session is not one and stands for nobody here.
 */
export function createHubTokenCallerResolver(
  records: Pick<RecordsKit, 'principals' | 'teams' | 'authorizations'>,
): (token: string) => Promise<CallerIdentity | null> {
  const identity = createHubCallerIdentity(records);
  return async (token: string): Promise<CallerIdentity | null> => {
    const header = `Bearer ${token}`;
    const principals = records.principals;
    const auth = principals.authenticateAccessToken === undefined
      ? await principals.authenticate(header)
      : ((await principals.authenticateAccessToken(header))?.principal ?? null);
    return auth === null ? null : identity(auth);
  };
}

/**
 * The persistence of the component in the Hub: its records (`records`), its leases (`bed/<bed_id>/<device>`, shared with the
 * test-bed workflow) and the dispatch service's word on whether a job still runs on them.
 */
export function createHubAutomationBacking(deps: {
  records: Pick<RecordsKit, 'store' | 'principals' | 'authorizations' | 'teams'>;
  leases: Pick<LeaseService, 'register' | 'unregister' | 'acquire' | 'release' | 'forceRelease' | 'registrations' | 'view'>;
  dispatch?: Pick<DispatchService, 'activeLeaseJobs'> & Partial<Pick<DispatchService, 'readTarget' | 'readTargetServices' | 'withBookingReadings'>>;
  /**
   * The runs the component may start on a member's behalf (COMPONENT_RUN_GRANT): taking, releasing and force-releasing an environment. A
   * component the Hub hosts is always handed it; an instance of its own, with no Hub to run anything, is not, and takes what it takes by lease rows.
   */
  runs?: HostedRuns;
  /** What the Hub writes and knows for the environment: its inventory document, the verification programs, the executors that cover it. */
  environments?: HostedEnvironments;
  now?: () => Date;
}): AutomationPlatformBacking {
  const nowIso = () => (deps.now?.() ?? new Date()).toISOString();
  const deviceKeysOf = (bed: StoredBedRecord): string[] => bed.inventory.devices.map((d) => bedDeviceKey(bed.inventory.bed_id, d.name));
  const heldUnder = <T extends { key: string }>(entries: readonly T[], bedId: string): T[] => entries.filter((entry) => entry.key === `bed/${bedId}` || entry.key.startsWith(`bed/${bedId}/`));
  /** Every row the leases hold under the environment: its devices and anything else taken under its name, such as an address of its segments. */
  const activeBedEntries = async (bedId: string) => heldUnder((await deps.leases.view('bed/', true)).entries, bedId);

  /** The name of an account as the people who use the environment know it; the one given when the account cannot be read. */
  const nameOf = async (userId: string | undefined, fallback: string, cache?: Map<string, string>): Promise<string> => {
    if (userId === undefined) return fallback;
    const known = cache?.get(userId);
    if (known !== undefined) return known;
    const user = await deps.records.principals.get(userId).catch(() => null);
    const name = user?.name ?? fallback;
    cache?.set(userId, name);
    return name;
  };
  const bookingIdProblem = (bookingId: string): string =>
    `参数无效：预订号（${bookingId.slice(0, 40)}）由组件给出，调用者不能指定。请不要写 booking_id，预订成功后用答复里的预订号。`;

  /** A record of the component: an action record under the component's own schema and index keys, never one the dispatch journal reads. */
  const recordOf = (schema: string, index: Array<{ key: string; value: string }>, inputs: string[], detail: Record<string, unknown>, uniqueKey?: string): RecordInput<unknown> => {
    const time = nowIso();
    return {
      kind: 'action',
      schema,
      provenance: 'observed',
      created_at: time,
      body: { action: 'dispatch', run: null, item: null, inputs, component: COMPONENT, lease: null, started_at: time, ended_at: time, result: 'completed', error_code: null, acceptance: null, codes: [], detail },
      index,
      ...(uniqueKey === undefined ? {} : { unique_key: uniqueKey }),
    };
  };

  /** The account a run is started for, or null when it is disabled or gone: the member is the runner, never anybody the component names. */
  const principalOf = async (userId: string): Promise<Principal | null> => {
    const user = await deps.records.principals.get(userId);
    return user === null || user.disabled || Boolean(user.deleted_at) ? null : { id: user.id, name: user.name, role: user.role };
  };

  /** The environments the Hub knows through the executors that cover them, read now. */
  const knownNow = (): Promise<KnownEnvironment[]> => deps.environments?.known('bed/') ?? Promise.resolve([]);
  const coveredBy = (known: readonly KnownEnvironment[], bedId: string): KnownEnvironment | null => known.find((one) => one.environment === bedId) ?? null;
  /** An environment is bound when an enabled executor covers it: what is given to him there is who may use it. */
  const isBound = (known: KnownEnvironment | null): boolean => known !== null && known.executors.some((executor) => executor.enabled);

  /** The inventory document of an environment, published (the same document again changes nothing), and what a booking of all of it asks for. */
  const inventoryOf = async (bed: StoredBedRecord): Promise<{ ok: true; document: string; sha256?: string; need: Array<{ type: string; count: number }> } | { ok: false; code: CallErrorCategory; message: string }> => {
    const built = inventoryDocumentOf(bed.inventory);
    if (!built.ok) return { ok: false, code: 'invalid_parameters', message: built.message };
    if (bed.known !== undefined) {
      // An environment an administrator registered is booked from the document its executors bind, which is not the Hub's to write.
      return bed.known.document === null
        ? { ok: false, code: 'temporarily_unavailable', message: `暂时不可用：环境 ${bed.inventory.bed_id} 的清单文档在 Hub 里找不到（执行器绑定的那一份没有发布，或已被换掉）。请管理员检查后再试。` }
        : { ok: true, document: bed.known.document, need: built.need };
    }
    if (deps.environments === undefined) return { ok: false, code: 'temporarily_unavailable', message: '暂时不可用：这里没有接到 Hub 的文档服务，做不出这套环境的清单文档。' };
    const published = await deps.environments.publishInventory({ owner: { id: bed.owner.user_id, name: bed.owner.display_name }, environment: bed.inventory.bed_id, manifest: built.manifest });
    return published.ok ? { ok: true, document: published.document, sha256: published.sha256, need: built.need } : { ok: false, code: 'invalid_parameters', message: published.message };
  };

  /** The devices of an environment as an installation command names them. */
  const installationDevices = (bed: StoredBedRecord): Array<{ name: string; type: string | null; addresses: string[]; build: string | null }> =>
    bed.inventory.devices.map((device) => ({ name: device.name, type: device.role, addresses: [...device.interfaces], build: device.installed_build ?? null }));

  /**
   * On-device verification for the environment: bound to the verification program an administrator registered at the address the
   * environment names, or not, and then what is missing. The registration of the environment stands either way.
   */
  const bindToProgram = async (bed: StoredBedRecord, owner: { id: string; name: string }, inventorySha256: string, origin?: string): Promise<BedVerification> => {
    const environment = bed.inventory.bed_id;
    if (deps.environments === undefined) return { bound: false, said: `环境 ${environment} 已登记。现在还不能测试执行：这里没有接到 Hub 的执行器登记。缺的是把组件接到 Hub 上（装好的 Hub 自带），要管理员来做。` };
    const registered = await deps.environments.program({ endpoint: bed.inventory.gateway_endpoint, environment });
    if (!registered.ok) {
      // Only when no program is registered for the environment at all is an installation offered: a program that is there and cannot
      // be bound (its documents are missing, it is bound elsewhere) is said as it is, and nobody is told to install over it.
      if (registered.unregistered !== true || origin === undefined || deps.environments.prepareProgram === undefined) return { bound: false, said: `环境 ${environment} 已登记。${registered.said}` };
      const offered = await deps.environments.prepareProgram({ owner, environment, host: bed.inventory.jump_host, devices: installationDevices(bed), origin });
      // What an administrator can do is said as before, and why the member cannot install it himself is said after it.
      if (!offered.ok) return { bound: false, said: `环境 ${environment} 已登记。${registered.said} 用户自己安装现在也做不了：${offered.said}` };
      return {
        bound: false,
        said: `环境 ${environment} 已登记。现在还不能测试执行：这套环境的跳板机上还没有 Hub 登记的验证程序。Hub 备有安装包（${offered.title}），不需要管理员：在跳板机 ${bed.inventory.jump_host} 上，以运行测试框架的那个账户执行下面这一条命令；它输出的最后一行以 RECEIPT 开头，把这一行原样填进 bed/program 的 receipt，Hub 验证后自己登记验证程序并绑定这套环境。命令停在 STOP 或“停止”时，按那一行写的原因改正后重新执行。命令在 ${localMinute(offered.expires_at)} 前有效：\n${offered.command}`,
        install: { command: offered.command, expires_at: offered.expires_at },
      };
    }
    const devices = bed.inventory.devices.map((device) => device.name);
    const adapted = adaptDocuments(registered.program.documents, { name: environment, devices });
    if (!adapted.ok) return { bound: false, said: `环境 ${environment} 已登记。${adapted.said}` };
    const bound = await deps.environments.bind({ owner, environment, program: registered.program.id, inventory: { sha256: inventorySha256 }, devices, resources: deviceKeysOf(bed), documents: adapted.documents });
    if (!bound.ok) return { bound: false, said: `环境 ${environment} 已登记。${bound.said}` };
    const said = `环境 ${environment} 已登记，并绑定了验证程序，测试执行可以做了${bound.check === null ? '' : `；${bound.check}`}。${await bookedBeforeBinding(environment)}`;
    const reinstall = registered.program.reinstall;
    if (reinstall === undefined || origin === undefined || deps.environments.prepareProgram === undefined) return { bound: true, said };
    // The program the member installed was registered from another content of the kit than the Hub holds now, or before the Hub kept
    // which: the installation is offered again, and the environment stays bound to the program that is there. Why no command can be
    // made is not the member's to act on here: he has a program that verifies.
    const offered = await deps.environments.prepareProgram({ owner, environment, host: bed.inventory.jump_host, devices: installationDevices(bed), origin });
    if (!offered.ok) return { bound: true, said };
    const which = reinstall === 'another'
      ? `Hub 现在备的验证程序安装包（${offered.title}）不是这套环境的验证程序登记时用的那一份。`
      : `这套环境的验证程序登记时，Hub 没有记下用的是哪一份安装包；Hub 现在备的是${offered.title}。`;
    return {
      bound: true,
      said: `${said} ${which}要换成现在这一份，在跳板机 ${bed.inventory.jump_host} 上以运行测试框架的那个账户执行下面这一条命令；它输出的最后一行以 RECEIPT 开头，把这一行原样填进 bed/program 的 receipt。命令在 ${localMinute(offered.expires_at)} 前有效：\n${offered.command}`,
      install: { command: offered.command, expires_at: offered.expires_at },
    };
  };

  /**
   * Binds again the executors the Hub derived for a member's environment, to the inventory it is booked from now: what stopped that, in
   * words, or null.
   */
  const followInventory = async (bed: StoredBedRecord, inventorySha256: string): Promise<string | null> => {
    if (deps.environments === undefined) return null;
    const environment = bed.inventory.bed_id;
    const registered = await deps.environments.program({ endpoint: bed.inventory.gateway_endpoint, environment });
    // No program registered for it: the executors that cover it are not the Hub's to bind again. A program that is there and cannot be
    // bound (two that cannot be told apart, a document that is gone, bound elsewhere) is said as it is.
    if (!registered.ok) return registered.unregistered === true ? null : registered.said;
    const devices = bed.inventory.devices.map((device) => device.name);
    const adapted = adaptDocuments(registered.program.documents, { name: environment, devices });
    if (!adapted.ok) return adapted.said;
    const bound = await deps.environments.bind({ owner: { id: bed.owner.user_id, name: bed.owner.display_name }, environment, program: registered.program.id, inventory: { sha256: inventorySha256 }, devices, resources: deviceKeysOf(bed), documents: adapted.documents });
    return bound.ok ? null : bound.said;
  };

  /**
   * What is added when an environment has just been bound while a booking taken before that still holds it: that booking is lease rows
   * under a number of its own and no run, so a compile cannot find the environment's executor and documents by it.
   */
  const bookedBeforeBinding = async (bedId: string): Promise<string> => {
    if (deps.runs === undefined) return '';
    const held = (await activeBedEntries(bedId))[0];
    if (held === undefined || held.user === undefined) return '';
    const holder = await principalOf(held.user);
    if (holder === null || await deps.runs.getRun(holder, held.run) !== null) return '';
    return ` 注意：这套环境现在的预订 ${held.run} 是绑定之前做的，它只占着设备，编译和测试执行用不了它；先用 bed/release 释放，再用 bed/acquire 重新预订。`;
  };

  // A workflow may already hold the leases while its run is being written. Only the component's completed acquire
  // under this number establishes a lease-only booking. Later registration and binding may have added more entries.
  const acquiredHere = async (bed: string, user: string, run: string, since: string): Promise<boolean> => {
    let cursor: string | null = null;
    do {
      const page: Page<StoredRecord<{ detail?: { audit?: BedAuditEntry } }>> = await deps.records.store.find({
        kind: 'action', key: AUDIT_KEY, value: bed, newestFirst: true, limit: 20, cursor,
      });
      for (const record of page.items) {
        if (record.created_at < since) return false;
        const entry = record.body.detail?.audit;
        if (entry?.action === 'acquire' && entry.bed_id === bed && entry.actor_id === user && entry.detail.booking_id === run) return true;
      }
      cursor = page.next;
    } while (cursor !== null);
    return false;
  };

  /**
   * What a run the engine refused says to the member, in the words of the category it belongs to. A refusal of a lease names who holds the
   * environment unless `namesHolder` is false: a run that lets go of the member's own rows stops for a lease it cannot end for the run it
   * names, and the first row under the environment can be his own, so no other holder is why it stopped.
   */
  const refusedByRun = async (bedId: string, errors: ReadonlyArray<{ code: string; message: string; fix?: string }> | undefined, what: string, namesHolder = true): Promise<{ ok: false; code: CallErrorCategory; message: string }> => {
    const first = errors?.[0];
    const said = first === undefined ? '没有说明原因' : `${first.message}${first.fix === undefined || first.fix === '' ? '' : `。${first.fix}`}`;
    switch (first?.code) {
      case 'LEASE_UNAVAILABLE': {
        if (!namesHolder) return { ok: false, code: 'occupied', message: `已被占用：环境 ${bedId} ${what}没有成功：${said}` };
        // The member is told who holds it, as the component always told him.
        const holding = (await activeBedEntries(bedId))[0];
        const holder = holding === undefined ? null : await nameOf(holding.user, '另一位用户');
        return { ok: false, code: 'occupied', message: `已被占用：环境 ${bedId} ${what}没有成功${holder === null ? '' : `：刚被 ${holder} 自 ${localMinute(holding!.since)} 起占用`}（${said}）。请重新查看谁占着，不排队。` };
      }
      case 'SOURCE_NOT_PERMITTED': return { ok: false, code: 'permission_denied', message: `无权限：${said}` };
      case 'SOURCE_ABSENT': return { ok: false, code: 'not_found', message: `不存在：${said}` };
      case 'SUBMISSION_SCHEMA_VIOLATION': return { ok: false, code: 'invalid_parameters', message: `参数无效：${said}` };
      default: return { ok: false, code: 'temporarily_unavailable', message: `暂时不可用：环境 ${bedId} ${what}没有成功：${said}` };
    }
  };

  /** What a release is told while a job still runs on a lease it would end: the lease stays held, since letting it go stops no job on a device. */
  const unfinishedJobs = (bedId: string, jobs: ReadonlyArray<{ job: string }>): { ok: false; code: CallErrorCategory; message: string } => ({
    ok: false,
    code: 'occupied',
    message: `已被占用：环境 ${bedId} 仍有未终态远端作业（${jobs.map((a) => a.job).join('、')}），本地释放停不了设备上的作业。请先等作业结束，或查清作业状态后再释放。`,
  });

  /**
   * The newest saved state of an environment that is not registered any more: one that holds no environment, so that a start reads
   * nothing back for the name until it is registered through the component again.
   */
  const forgetBed = async (bedId: string): Promise<void> => {
    await deps.records.store.put(recordOf('automation-bed-state@1', [{ key: BED_STATE_KEY, value: bedId }], [bedId], { bed_id: bedId, unregistered: true }));
  };

  const leaseStates = async (beds: ReadonlyArray<{ bed_id: string; owner_id?: string }>): Promise<BedLeaseState[]> => {
    // Neither read is allowed to fail quietly: an environment whose holder was not read is not shown as free.
    const [registrations, view, known] = await Promise.all([deps.leases.registrations('bed/'), deps.leases.view('bed/', true), knownNow()]);
    const names = new Map<string, string>();
    const out: BedLeaseState[] = [];
    for (const { bed_id: bedId, owner_id: knownOwner } of beds) {
      const registered = registrations.find((row) => row.prefix === `bed/${bedId}/`);
      // Who holds the environment is who holds its devices: each run that does is a booking of it, and the earliest booking is the holder.
      // A row of another kind under the prefix (an address of one of its segments) is nobody's booking, however old it is.
      const bookings: Array<NonNullable<BedLeaseState['occupancy']>> = [];
      for (const booking of bookingsOf(heldUnder(view.entries, bedId), bedId)) {
        bookings.push({ holder_id: booking.user ?? 'usr_unknown', holder_display: await nameOf(booking.user, '占用用户', names), since: booking.since, booking_id: booking.run });
      }
      const covering = coveredBy(known, bedId);
      const ownerId = registered?.owner ?? knownOwner;
      out.push({
        bed_id: bedId,
        // Where an enabled executor covers it, who it is shared with is whom the executor is given to.
        ...(isBound(covering) ? { assigned: { users: covering!.assigned.users.filter((id) => id !== ownerId), teams: [...covering!.assigned.teams], everyone: covering!.assigned.everyone } } : {}),
        owner: registered === undefined || registered.owner === knownOwner ? null : { user_id: registered.owner, display_name: await nameOf(registered.owner, registered.owner, names) },
        // The name of an environment a Hub account registered is in the leases for as long as it is registered: no registration, not registered.
        ...(registered === undefined && knownOwner !== undefined && isId('usr', knownOwner) ? { unregistered: true as const } : {}),
        occupancy: bookings[0] ?? null,
        bookings,
      });
    }
    return out;
  };

  return {
    withBookingReadings: deps.dispatch?.withBookingReadings?.bind(deps.dispatch),
    async loadBeds(): Promise<StoredBedRecord[]> {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page<StoredRecord<{ detail?: { bed_id?: string } }>> = await deps.records.store.find({ kind: 'action', key: BED_LISTED_KEY, value: 'all', limit: 200, cursor });
        for (const rec of page.items) if (typeof rec.body?.detail?.bed_id === 'string') ids.push(rec.body.detail.bed_id);
        cursor = page.next;
      } while (cursor !== null);
      const beds: StoredBedRecord[] = [];
      for (const id of ids) {
        const newest: Page<StoredRecord<{ detail?: { bed?: StoredBedRecord } }>> = await deps.records.store.find({ kind: 'action', key: BED_STATE_KEY, value: id, newestFirst: true, limit: 1 });
        const bed = newest.items[0]?.body?.detail?.bed;
        if (bed !== undefined && bed.inventory?.bed_id === id) beds.push(structuredClone(bed));
      }
      // Who holds an environment, whose it is and whether it is still registered are the leases', whatever the last saved state says.
      const unregistered = new Set<string>();
      for (const state of await leaseStates(beds.map((bed) => ({ bed_id: bed.inventory.bed_id, owner_id: bed.owner.user_id })))) {
        const bed = beds.find((one) => one.inventory.bed_id === state.bed_id)!;
        if (state.unregistered === true) unregistered.add(state.bed_id);
        bed.occupancy = state.occupancy;
        if (state.bookings === undefined) delete bed.bookings;
        else bed.bookings = state.bookings;
        if (state.owner !== null) bed.owner = state.owner;
      }
      // Unregistered while this Hub was not looking (an administrator's command, then a restart): written down now, so that a later
      // registration of the bare name does not bring the old inventory back.
      for (const bedId of unregistered) await forgetBed(bedId);
      return beds.filter((bed) => !unregistered.has(bed.inventory.bed_id));
    },

    async knownBeds(): Promise<StoredBedRecord[]> {
      return (await knownNow()).map((one): StoredBedRecord => {
        const shared = one.assigned.users.length > 0 || one.assigned.teams.length > 0 || one.assigned.everyone;
        return {
          inventory: {
            schema: 'automation-bed-inventory@1',
            bed_id: one.environment,
            jump_host: '',
            gateway_endpoint: '',
            devices: one.devices.map((device) => ({
              name: device.name,
              role: device.type ?? 'unknown',
              ...(device.build === null ? {} : { installed_build: device.build }),
              management_ip: device.addresses[0]?.split('/')[0] ?? '',
              interfaces: [...device.addresses],
              dispatch_target: device.type === 'load-balancer',
              health: 'unknown' as const,
            })),
            capabilities: { labels: {}, licenses: [] },
            services: [],
            reserved_ips: [],
          },
          owner: one.owner === null ? { user_id: '', display_name: '管理员' } : { user_id: one.owner.id, display_name: one.owner.name },
          visibility: shared ? 'shared' : 'owner_only',
          shared_users: [...one.assigned.users.filter((id) => id !== one.owner?.id), ...(one.assigned.everyone ? ['*'] : [])],
          shared_teams: [...one.assigned.teams],
          rules_identity_sha256: null,
          occupancy: null,
          active_remote_jobs: [],
          foreign_activity: [],
          residual_items: [],
          known: { document: one.document },
        };
      });
    },

    async resolveTarget({ caller, kind, text }) {
      const words = text.trim();
      if (words === '') return { ok: false, code: 'invalid_parameters', message: '参数无效：要分享给谁没有写。请写用户或团队的名字。' };
      const asker = await principalOf(caller.user_id);
      const users = kind === 'team' ? [] : (await deps.records.principals.list()).filter((user) => !user.disabled && !user.deleted_at && (user.id === words || user.name === words));
      const teamMatch = kind === 'user' || asker === null || deps.records.teams.findForShare === undefined ? ({ status: 'not_found' } as const) : await deps.records.teams.findForShare(asker, words);
      if (users.length > 1) return { ok: false, code: 'invalid_parameters', message: `参数无效：有 ${users.length} 位用户都叫 ${words.slice(0, 40)}，不能确定是哪一位。请写他的账号编号。` };
      if (users.length === 1 && teamMatch.status === 'found') {
        return { ok: false, code: 'invalid_parameters', message: `参数无效：${words.slice(0, 40)} 既是一位用户，又是一个团队。请写明是分享给用户还是分享给团队（target_kind 写 user 或 team）。` };
      }
      if (users.length === 1) return { ok: true, kind: 'user', id: users[0]!.id, name: users[0]!.name };
      if (teamMatch.status === 'found') return { ok: true, kind: 'team', id: teamMatch.team.id, name: teamMatch.team.name };
      if (teamMatch.status === 'ambiguous') return { ok: false, code: 'invalid_parameters', message: `参数无效：有 ${teamMatch.count} 个团队都叫 ${words.slice(0, 40)}，不能确定是哪一个。请写团队的编号。` };
      // Nothing of the kind asked for: say what there is of the other kind, and never answer as if it were granted.
      const other = kind === 'user' ? await (async () => (asker === null || deps.records.teams.findForShare === undefined ? 'not_found' : (await deps.records.teams.findForShare(asker, words)).status))() : (await deps.records.principals.list()).some((user) => !user.disabled && !user.deleted_at && (user.id === words || user.name === words)) ? 'found' : 'not_found';
      const hint = other === 'found' ? (kind === 'user' ? '有一个团队叫这个名字；要分享给团队，请把 target_kind 写成 team。' : '有一位用户叫这个名字；要分享给用户，请把 target_kind 写成 user。') : '请检查名字，或写账号编号、团队编号。';
      return { ok: false, code: 'not_found', message: `不存在：没有叫 ${words.slice(0, 40)} 的${kind === 'user' ? '用户' : kind === 'team' ? '团队' : '用户或团队'}，没有分享给任何人。${hint}` };
    },

    async onShare({ bed, caller, id, op }): Promise<{ ok: true; note?: string } | { ok: false; code?: CallErrorCategory; message: string }> {
      const covering = coveredBy(await knownNow(), bed.inventory.bed_id);
      if (!isBound(covering)) {
        return { ok: true, note: op === 'grant' ? '这套环境还没有绑定测试执行（没有管理员登记的验证程序覆盖它），所以这次分享只在本组件里生效：被分享的人可以经组件占用它，不能经测试环境工作流预订它，也不能用它编译。' : undefined };
      }
      const by = await principalOf(caller.user_id);
      if (by === null) return { ok: false, code: 'permission_denied', message: '无权限：你的账号现在不能分享环境' };
      try {
        for (const executor of covering!.executors.filter((one) => one.enabled)) {
          if (op === 'grant') await deps.records.authorizations.assignResource(by, executor.id, id);
          else await deps.records.authorizations.unassignResource(by, executor.id, id);
        }
      } catch (error) {
        return { ok: false, code: 'permission_denied', message: `无权限：这套环境的分配只有登记它的主人或管理员能改：${error instanceof Error ? error.message : '没有成功'}` };
      }
      return { ok: true };
    },

    async syncBed(bed: StoredBedRecord): Promise<void> {
      if (bed.known !== undefined) return;
      // The state is what was registered and shared; who holds the environment and which jobs run on it are asked of the leases and
      // of dispatch when needed, so they are not written down here.
      const saved = structuredClone(bed);
      saved.occupancy = null;
      delete saved.bookings;
      saved.active_remote_jobs = [];
      const bedId = bed.inventory.bed_id;
      await deps.records.store.withTransaction(async (tx) => {
        await deps.records.store.put(recordOf('automation-bed-listed@1', [{ key: BED_LISTED_KEY, value: 'all' }], [bedId], { bed_id: bedId }, `automation.bed:${bedId}`), tx);
        await deps.records.store.put(recordOf('automation-bed-state@1', [{ key: BED_STATE_KEY, value: bedId }], [bedId], { bed_id: bedId, state_sha256: sha256Hex(JSON.stringify(saved)), bed: saved }), tx);
      });
    },

    leaseStates,

    async activeJobs(bed: StoredBedRecord): Promise<string[]> {
      if (!deps.dispatch) return [];
      const keys = [...new Set([...deviceKeysOf(bed), ...(await activeBedEntries(bed.inventory.bed_id)).map((entry) => entry.key)])];
      return [...new Set((await deps.dispatch.activeLeaseJobs(keys)).map((row) => row.job))];
    },

    bookingIdProblem,

    async onRegister({ bed, owner, origin }): Promise<{ ok: true; verification?: BedVerification } | { ok: false; code?: CallErrorCategory; message: string }> {
      const problem = nameProblem(bed);
      if (problem !== null) return { ok: false, code: 'invalid_parameters', message: problem };
      // The environment must make an inventory the booking workflow reads, before anything is claimed or written.
      const document = inventoryDocumentOf(bed.inventory);
      if (!document.ok) return { ok: false, code: 'invalid_parameters', message: document.message };
      if (!isId('usr', owner.user_id)) return { ok: true };
      const prefix = `bed/${bed.inventory.bed_id}/`;
      const existing = await deps.leases.registrations(prefix);
      if (!existing.some((r) => r.prefix === prefix && r.owner === owner.user_id)) {
        // An environment somebody else registered stops here, saying whose it is (an administrator's takeover is the lease service's).
        const taken = existing.find((r) => r.prefix === prefix);
        if (taken !== undefined && !owner.is_admin) {
          const who = await nameOf(taken.owner, '另一位用户');
          return { ok: false, message: `环境 ${bed.inventory.bed_id} 已经登记在 ${who} 名下，不是你的：请联系他分享，或请管理员检查归属` };
        }
        const res = await deps.leases.register({
          prefix,
          declaredPrefix: 'bed/',
          owner: owner.user_id,
          by: owner.user_id,
          admin: owner.is_admin,
          reason: `自动化平台登记环境 ${bed.inventory.bed_id}`,
        });
        if (!res.ok) return { ok: false, message: res.message };
      }
      // The registered environment is his; the Hub writes the document its bookings read, naming him in the record of it.
      const named = { id: owner.user_id, name: owner.display_name };
      if (deps.environments === undefined) return { ok: true, verification: await bindToProgram(bed, named, '') };
      const published = await deps.environments.publishInventory({ owner: named, environment: bed.inventory.bed_id, manifest: document.manifest });
      if (!published.ok) return { ok: false, code: 'invalid_parameters', message: published.message };
      return { ok: true, verification: await bindToProgram(bed, named, published.sha256, origin) };
    },

    async onProgram({ bed, endpoint, certificateSha256 }) {
      const environment = bed.inventory.bed_id;
      if (deps.environments?.attachProgram === undefined) return { ok: false, code: 'temporarily_unavailable', message: '暂时不可用：这里没有接到 Hub 的执行器登记，登记不了验证程序。请管理员检查组件是否由 Hub 托管。' };
      // The environment's own owner is the member named, whoever hands the receipt in (an administrator may, for him).
      const named = { id: bed.owner.user_id, name: bed.owner.display_name };
      const attached = await deps.environments.attachProgram({ owner: named, environment, host: bed.inventory.jump_host, endpoint, certificateSha256 });
      if (!attached.ok) {
        return attached.kind === 'receipt'
          ? { ok: false, code: 'invalid_parameters', message: `参数无效：环境 ${environment} 的验证程序没有登记。${attached.said}` }
          : { ok: false, code: 'temporarily_unavailable', message: `暂时不可用：环境 ${environment} 的验证程序没有登记。${attached.said}` };
      }
      // The program is registered at that address: the environment is bound to it with the inventory it is registered with.
      const checked = `环境 ${environment} 的验证程序已登记（Hub 在登记的跳板机上读到的证书与回执一致，并用为它生成的密钥调用成功）`;
      const withProgram: StoredBedRecord = { ...bed, inventory: { ...bed.inventory, gateway_endpoint: attached.endpoint } };
      const document = inventoryDocumentOf(withProgram.inventory);
      if (!document.ok) return { ok: true, bound: false, endpoint: attached.endpoint, said: `${checked}，但环境还没有绑上：${document.message}` };
      const published = await deps.environments.publishInventory({ owner: named, environment, manifest: document.manifest });
      if (!published.ok) return { ok: true, bound: false, endpoint: attached.endpoint, said: `${checked}，但环境还没有绑上：${published.message}` };
      const verification = await bindToProgram(withProgram, named, published.sha256);
      return {
        ok: true,
        bound: verification.bound,
        endpoint: attached.endpoint,
        said: verification.bound ? `${checked}，环境已绑定它，测试执行可以做了。${await bookedBeforeBinding(environment)}` : `${checked}，但环境还没有绑上：${verification.said}`,
      };
    },

    async onAcquire({ bed, caller }): Promise<{ ok: true; bookingId?: string } | { ok: false; code?: CallErrorCategory; message: string }> {
      // The environment is taken when its devices are: an address of its segments that somebody holds is no reason to refuse the booking.
      const existing = (await activeBedEntries(bed.inventory.bed_id)).filter((entry) => holdsDevice(entry.key, bed.inventory.bed_id));
      if (existing.length > 0) {
        const first = existing[0]!;
        const holder = await nameOf(first.user, '另一位用户');
        return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 已由 ${holder} 自 ${localMinute(first.since)} 起占用，未设排队。请等待其释放，或经用户确认后用 bed/force_release。` };
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      if (bed.known === undefined && !isBound(coveredBy(await knownNow(), bed.inventory.bed_id))) {
        // No enabled executor covers it: there is no on-device verification for a compile to find the booking for, so it is taken by its
        // lease rows under a booking number of its own, as it always was, and shared by what the component keeps.
        const bookingId = newId('run');
        const keys = deviceKeysOf(bed);
        const outcome = await deps.leases.acquire({ keys: keys.length > 0 ? keys : [`bed/${bed.inventory.bed_id}`], prefix: 'bed/', holder: { user: caller.user_id, run: bookingId } });
        if (!outcome.ok) {
          const holder = outcome.holder === undefined ? null : await nameOf(outcome.holder.user, '另一位用户');
          return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 刚被别人占用${holder === null ? '' : `（${holder} 自 ${localMinute(outcome.holder!.acquired_at)} 起）`}，没有预订成功。请重新查看谁占着，不排队。` };
        }
        return { ok: true, bookingId };
      }
      const member = await principalOf(caller.user_id);
      if (member === null) return { ok: false, code: 'permission_denied', message: '无权限：你的账号现在不能预订环境' };
      if (deps.runs === undefined) return { ok: false, code: 'temporarily_unavailable', message: '暂时不可用：这里没有接到 Hub 的运行，开不了预订运行。' };
      const inventory = await inventoryOf(bed);
      if (!inventory.ok) return inventory;
      // The executors of a member's environment follow its inventory: a document that changed since they were bound (its devices were
      // read again, decision 223) is bound before the booking reads it, so that the booking, the executors and every run opened from
      // the booking name the same inventory.
      if (bed.known === undefined && inventory.sha256 !== undefined && coveredBy(await knownNow(), bed.inventory.bed_id)?.document !== inventory.document) {
        const stopped = await followInventory(bed, inventory.sha256);
        if (stopped !== null) return { ok: false, code: 'temporarily_unavailable', message: `暂时不可用：环境 ${bed.inventory.bed_id} 这次没有预订。${stopped}` };
      }
      // The booking is a run of the booking workflow with the member as its runner: its number is the booking number, and the lease rows
      // are held under it, so it is the same after a restart and the compile finds it (list_task_packs with the booking).
      const started = await deps.runs.startRun(member, {
        pack: COMPONENT_RUN_GRANT.pack,
        inputs: { inventory: { external: `doc:doc:${inventory.document}` } },
        parameters: { action: 'acquire', bed: bed.inventory.bed_id, need: { devices: inventory.need } },
      });
      if (started.call_result !== 'ok' || started.run === undefined) return refusedByRun(bed.inventory.bed_id, started.errors, '预订');
      return { ok: true, bookingId: started.run.run };
    },

    async readBed({ bed, caller }) {
      const readings = new Map<string,import('./precheck.ts').ServiceReading>();
      const read: BedReadings = { services: readings, probe: {} };
      const services = (bed.inventory.services ?? []).filter(isNamedService);
      const principal = await principalOf(caller.user_id);
      if (!principal || bed.known !== undefined || !deps.dispatch?.readTargetServices) return read;
      const inventory = inventoryDocumentOf(bed.inventory);
      if (!inventory.ok) return read;
      const id = bed.inventory.bed_id;
      const leases = await activeBedEntries(id);
      const resources = deviceKeysOf(bed);
      const holding = leases.find(row => row.user === principal.id && resources.includes(row.key));
      const held = holding && resources.every(key => leases.some(r => r.key === key && r.user === principal.id && r.run === holding.run));
      if (leases.length && !held) return { ...read, managed: true };
      const targets = bed.inventory.devices.flatMap((device, index) =>
        device.dispatch_target ? [{seat: device.name, device: '/beds/0/devices/' + index}] : []);
      const manifest = sha256Hex(canonicalBytes(inventory.manifest));
      if (held && holding) {
        read.managed = true;
        const booking = await deps.runs?.getRun(principal, holding.run);
        if (booking?.run.runner === principal.id && booking.run.run === holding.run)
          read.inventory = compareBooking(booking.run.sources, manifest);
        if (read.inventory && read.inventory.booked !== read.inventory.registered) read.probe.executor_rules_match = false;
      }
      const scope = read.inventory?.booked === 'src:' + manifest ? { manifest, targets, resources } : undefined;
      if (scope) read.probe.free_ip_pool = addressCandidates(inventory, targets.map(t => t.seat), leases);
      const result = await deps.dispatch.readTargetServices(principal,id,services.map(s => s.name),scope).catch(() => null);
      if (!result) return read;
      if (scope && 'coverage' in result && result.coverage === false) read.probe.executor_rules_match = false;
      if (!result.reference) return read;
      if (scope && 'check' in result) {
        read.probe.executor_rules_match = result.check ?? undefined;
        read.probe.expected_rules_identity_sha256 = bed.rules_identity_sha256 ?? result.pin;
        read.probe.observed_rules_identity_sha256 = result.observed;
        const scan = result.scan;
        if (scan) read.probe.residual_observations = async () => scan.map(row => ({ device: row.seat, foreign_items: row.leftovers }));
        read.references = { response: result.reference, residuals: (scan ?? []).map(({seat, references}) => ({seat, references})) };
      }
      for (const service of services) {
        const rows = result.rows.filter((value): value is Record<string,unknown> => value !== null && typeof value === 'object' &&
          'name' in value && value.name === service.name);
        if (rows.length !== 1) continue;
        const row = rows[0];
        const binding = [service.host,service.ip,service.port,service.application,service.auth_ref ?? null,service.file?.path ?? null];
        if (row.binding_sha256 !== sha256Hex(JSON.stringify(binding)) || row.registered === false) continue;
        if (row.client_rejection !== undefined) {
          const refused = rejectedProtocols(service, row);
          if (refused) readings.set(service.name, { reference: result.reference, available: false, ok: false, rejectedProtocols: refused });
          continue;
        }
        if (service.proto === 'local' && row.source_device === service.host && row.client_supports_protocol === false &&
            row.ok === false && row.available === null && Array.isArray(row.client_protocols) && row.client_protocols.length > 0 &&
            row.client_protocols.every(p => typeof p === 'string' && /^[a-z0-9]{1,32}$/.test(p)) && !row.client_protocols.includes(service.application)) {
          readings.set(service.name, { reference: result.reference, available: null, ok: false, clientProtocols: row.client_protocols });
          continue;
        }
        if (typeof row.available !== 'boolean' || typeof row.ok !== 'boolean') continue;
        const file = row.file as Record<string,unknown> | undefined;
        readings.set(service.name, {available:row.available,reference:result.reference,ok:row.ok,
          ...(typeof row.authenticated === 'boolean' ? {authenticated:row.authenticated} : {}),
          ...(row.status === 404 && service.file ? {absent:true} : {}),
          ...(file && typeof file.bytes === 'number' && typeof file.sha256 === 'string'
            ? {file:{bytes:file.bytes,sha256:file.sha256}} : {})});
      }
      return read;
    },

    async readDevices({ bed, caller }) {
      // An environment an administrator registered is booked from his document, which is not the Hub's to write: its devices are not read here.
      if (bed.known !== undefined || deps.dispatch?.readTarget === undefined) return null;
      const member = await principalOf(caller.user_id);
      if (member === null) return null;
      const seats = await deps.dispatch.readTarget(member, bed.inventory.bed_id);
      return seats === null ? null : seats.map((seat) => ({ name: seat.seat, build: seat.build, addresses: seat.addresses, references: seat.references }));
    },

    async heldBookingNote({ bed }): Promise<string> {
      // An environment no enabled executor covers is held by lease rows by design: there is nothing to say until it is bound.
      if (bed.known === undefined && !isBound(coveredBy(await knownNow(), bed.inventory.bed_id))) return '';
      return bookedBeforeBinding(bed.inventory.bed_id);
    },

    async leaseOnlyBookings(caller, bookings, forCases) {
      const found = new Set<string>();
      if (!deps.runs) return found;
      const indexed = await deps.records.store.firstDigests({ kind: 'run', key: 'runs.id', values: bookings.map((one) => one.booking_id) });
      const absent = bookings.filter((one) => !indexed.has(one.booking_id));
      if (!absent.length) return found;
      const known = await knownNow();
      const holder = await principalOf(caller.user_id);
      if (!holder) throw new RecordsError('当前账户不可用', { code: 'SOURCE_UNAVAILABLE' });
      for (const { bed_id, booking_id, since } of absent) {
        const bound = isBound(coveredBy(known, bed_id));
        if (!bound && !forCases) continue;
        const completed = await acquiredHere(bed_id, caller.user_id, booking_id, since);
        if (await deps.runs.getRun(holder, booking_id) !== null) continue;
        const live = await activeBedEntries(bed_id);
        if (!completed || !live.some((row) => row.user === caller.user_id && row.run === booking_id && row.since === since)) {
          throw new RecordsError('预订状态暂时无法检查', { code: 'SOURCE_UNAVAILABLE' });
        }
        found.add(booking_id);
      }
      return found;
    },

    async onRelease({ bed, caller, bookingId }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const active = await activeBedEntries(bed.inventory.bed_id);
      const keys = [...new Set([...deviceKeysOf(bed), ...active.map((e) => e.key)])];
      if (deps.dispatch) {
        const activeJobs = await deps.dispatch.activeLeaseJobs(keys);
        if (activeJobs.length > 0) return unfinishedJobs(bed.inventory.bed_id, activeJobs);
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      const others = active.filter((entry) => holdsDevice(entry.key, bed.inventory.bed_id) && entry.user !== undefined && entry.user !== caller.user_id);
      if (others.length > 0) {
        const holder = await nameOf(others[0]!.user, '另一位用户');
        return { ok: false, code: 'permission_denied', message: `无权限：环境 ${bed.inventory.bed_id} 的预订由 ${holder} 持有，释放只能由持有人做。确要接管，请用 bed/force_release：先向用户说明谁占着、占了多久，取得确认后再释放。` };
      }
      const releaseKeys = active.filter((entry) => entry.run === bookingId).map((entry) => entry.key);
      if (releaseKeys.length === 0) return { ok: true };
      const member = await principalOf(caller.user_id);
      if (member === null) return { ok: false, code: 'permission_denied', message: '无权限：你的账号现在不能释放环境' };
      const booked = deps.runs === undefined ? null : await deps.runs.getRun(member, bookingId);
      if (booked === null) {
        // A booking made before bookings were runs holds lease rows and nothing else: the rows are what there is to release.
        const res = await deps.leases.release({ keys: releaseKeys, holder: { user: caller.user_id, run: bookingId } });
        if (!res.ok && res.code !== 'LEASE_NO_ROW') {
          return { ok: false, code: 'permission_denied', message: `无权限：环境 ${bed.inventory.bed_id} 的租约释放没有成功（${res.message}）。请重新查看谁占着。` };
        }
        return { ok: true };
      }
      const inventory = await inventoryOf(bed);
      if (!inventory.ok) return inventory;
      // Let go through the booking's own lineage: the release run names the booking as its predecessor.
      const started = await deps.runs!.startRun(member, {
        pack: COMPONENT_RUN_GRANT.pack,
        inputs: { inventory: { external: `doc:doc:${inventory.document}` } },
        predecessor: bookingId,
        parameters: { action: 'release', booking: bookingId },
      });
      return started.call_result === 'ok' ? { ok: true } : refusedByRun(bed.inventory.bed_id, started.errors, '释放');
    },

    async onReleaseAddresses({ bed, caller, bookingId }): Promise<{ ok: true; addresses: string[] } | { ok: false; code?: CallErrorCategory; message: string; addresses?: string[] }> {
      // An identity that is no account of the Hub holds nothing in it.
      if (!isId('usr', caller.user_id)) return { ok: true, addresses: [] };
      const environment = bed.inventory.bed_id;
      const prefix = `bed/${environment}/ip/`;
      // His own rows of this kind, as the leases say now: an address that another member holds is not his to let go, and stays.
      const mine = async () => (await activeBedEntries(environment)).filter((row) => row.key.startsWith(prefix) && row.user === caller.user_id);
      const held = await mine();
      const wanted = held.filter((row) => bookingId === undefined || row.run === bookingId).sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
      if (wanted.length === 0) return { ok: true, addresses: [] };
      // As the release of a booking is (`onRelease`), it is refused while a job runs on any row it looks at: here all his addresses of the
      // environment, not only the named run's.
      if (deps.dispatch) {
        const activeJobs = await deps.dispatch.activeLeaseJobs(held.map((row) => row.key));
        if (activeJobs.length > 0) return unfinishedJobs(environment, activeJobs);
      }
      const member = await principalOf(caller.user_id);
      if (member === null) return { ok: false, code: 'permission_denied', message: '无权限：你的账号现在不能释放环境' };
      const runs = deps.runs;
      if (runs === undefined) return { ok: false, code: 'temporarily_unavailable', message: '暂时不可用：这里没有接到 Hub 的运行，开不了释放运行。' };
      const inventory = await inventoryOf(bed);
      if (!inventory.ok) return inventory;
      // What this call ended: the addresses that went when a release run of its own was over, read back from the leases. An address that
      // another call of his let go meanwhile (a retry that overlapped this one) is not this call's to claim.
      const ended: string[] = [];
      // One release for each run that holds an address of his, the earliest first.
      for (const run of [...new Set(wanted.map((row) => row.run))]) {
        const keys = (await mine()).filter((row) => row.run === run).map((row) => row.key);
        if (keys.length === 0) continue;
        // Let go through the lineage of the run that holds the address: the release run names it as its booking and its predecessor.
        const started = await runs.startRun(member, {
          pack: COMPONENT_RUN_GRANT.pack,
          inputs: { inventory: { external: `doc:doc:${inventory.document}` } },
          predecessor: run,
          parameters: { action: 'release', booking: run },
        });
        const left = new Set((await mine()).map((row) => row.key));
        const gone = keys.filter((key) => !left.has(key));
        if (started.call_result !== 'ok') {
          // Refused with every row of the run let go meanwhile: another call of his ended them first, so nothing is left to do and nothing failed.
          if (gone.length === keys.length) continue;
          return { ...(await refusedByRun(environment, started.errors, '释放', false)), addresses: ended };
        }
        ended.push(...gone.map((key) => key.slice(prefix.length)));
      }
      return { ok: true, addresses: ended };
    },

    async onForceRelease({ bed, caller, reason }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const active = await activeBedEntries(bed.inventory.bed_id);
      const keys = [...new Set([...deviceKeysOf(bed), ...active.map((e) => e.key)])];
      if (deps.dispatch) {
        const activeJobs = await deps.dispatch.activeLeaseJobs(keys);
        if (activeJobs.length > 0) {
          return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 尚有未终态远端作业（${activeJobs.map((a) => a.job).join('、')}），强制释放停不了设备上的作业，没有释放。请先查清作业状态，作业结束后再释放。` };
        }
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      if (active.length === 0) return { ok: true };
      if (bed.known === undefined && !isBound(coveredBy(await knownNow(), bed.inventory.bed_id))) {
        const res = await deps.leases.forceRelease({ keys: active.map((entry) => entry.key), by: caller.user_id, reason });
        if (!res.ok && res.code !== 'LEASE_NO_ROW') {
          return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 的强制释放没有成功（${res.message}）。请重新查看谁占着。` };
        }
        return { ok: true };
      }
      const member = await principalOf(caller.user_id);
      if (member === null) return { ok: false, code: 'permission_denied', message: '无权限：你的账号现在不能强制释放环境' };
      if (deps.runs === undefined) return { ok: false, code: 'temporarily_unavailable', message: '暂时不可用：这里没有接到 Hub 的运行，开不了预订运行。' };
      const inventory = await inventoryOf(bed);
      if (!inventory.ok) return inventory;
      const started = await deps.runs.startRun(member, {
        pack: COMPONENT_RUN_GRANT.pack,
        inputs: { inventory: { external: `doc:doc:${inventory.document}` } },
        parameters: { action: 'force_release', bed: bed.inventory.bed_id, reason },
      });
      return started.call_result === 'ok' ? { ok: true } : refusedByRun(bed.inventory.bed_id, started.errors, '强制释放');
    },

    async onUnregister({ bed, caller, reason }) {
      // An identity that is no account of the Hub registered nothing in it.
      if (!isId('usr', bed.owner.user_id) || !isId('usr', caller.user_id)) return { ok: true };
      const environment = bed.inventory.bed_id;
      const prefix = `bed/${environment}/`;
      const registered = async (): Promise<boolean> => (await deps.leases.registrations(prefix)).some((row) => row.prefix === prefix);
      /**
       * The row to name when something is held under the environment's name now: a device of it when one is held (a booking), else
       * whatever else was taken under its name, such as an address of one of its segments, which is nobody's booking and is not told as one.
       */
      const holding = async (): Promise<{ since: string; holder: string; booking: boolean } | undefined> => {
        const rows = await activeBedEntries(environment);
        const row = rows.find((entry) => holdsDevice(entry.key, environment)) ?? rows[0];
        return row === undefined ? undefined : { since: row.since, holder: await nameOf(row.user, '另一位用户'), booking: holdsDevice(row.key, environment) };
      };
      // The leases are asked now, before anything is changed: what the store read at the start of the call may be a moment old.
      const held = await holding();
      if (held !== undefined) {
        return {
          ok: false,
          code: 'occupied',
          message: held.booking
            ? `已被占用：环境 ${environment} 现在由 ${held.holder} 自 ${localMinute(held.since)} 起占用，没有注销。请等这份预订释放后再注销。`
            : `已被占用：环境 ${environment} 的网段里有一个地址现在由 ${held.holder} 自 ${localMinute(held.since)} 起占用，没有注销。`,
        };
      }
      // What the Hub made to verify on its devices goes first. Were the name let go first and this then failed, an enabled executor
      // would be left for a name nobody owns, and only an administrator could end that; this way round, a failure below leaves an
      // environment that is still its owner's, and he unregisters it once more.
      let note = '';
      let dissolved = false;
      if (deps.environments?.unbind !== undefined) {
        const unbound = await deps.environments.unbind({ owner: { id: bed.owner.user_id, name: bed.owner.display_name }, environment });
        if (!unbound.ok) return { ok: false, code: 'temporarily_unavailable', message: `暂时不可用：环境 ${environment} 没有注销：${unbound.said}` };
        if (unbound.executors.length > 0) {
          dissolved = true;
          note = `Hub 为它派生的执行器已停用${unbound.revoked > 0 ? `，分享出去的 ${unbound.revoked} 份使用权已收回` : ''}。`;
        }
      }
      /** A stop after the binding was dissolved says what was done, and the store is told (it keeps no share of the environment either). */
      const stopped = (code: CallErrorCategory, message: string) => ({ ok: false as const, code, message, ...(dissolved ? { dissolved: true as const } : {}) });
      try {
        if (await registered()) {
          // The leases look once more, at the moment the name is let go, whether somebody took the environment in between.
          const withdrawn = await deps.leases.unregister({ prefix, by: caller.user_id, admin: caller.is_admin, reason });
          // A refusal with the registration gone is no refusal: somebody else withdrew it a moment before, and it is withdrawn.
          if (!withdrawn.ok && (await registered())) {
            const taken = await holding();
            return taken !== undefined
              ? stopped('occupied', taken.booking
                ? `已被占用：环境 ${environment} 刚被 ${taken.holder} 占用，登记没有撤掉。${note}请等这份预订释放后再注销一次。`
                : `已被占用：环境 ${environment} 的网段里有一个地址刚被 ${taken.holder} 占用，登记没有撤掉。${note}`)
              : stopped('permission_denied', `无权限：环境 ${environment} 的登记没有撤掉（${withdrawn.message}）。${note}请用 bed/list 检查它现在登记在谁名下。`);
          }
        }
      } catch (error) {
        if (!dissolved) throw error;
        return stopped('temporarily_unavailable', `暂时不可用：环境 ${environment} 的注销没有做完（${error instanceof Error ? error.name : 'Error'}）。${note}环境名的登记可能还在，请再注销一次。`);
      }
      try {
        await forgetBed(environment);
      } catch {
        // The name is withdrawn, which is what unregistered it: a start filters the environment by the leases and writes this down then.
      }
      return note === '' ? { ok: true } : { ok: true, note };
    },

    forgetBed,

    async onAudit(entry: BedAuditEntry): Promise<void> {
      await deps.records.store.put(recordOf('automation-audit@1', [{ key: AUDIT_KEY, value: entry.bed_id }], [entry.bed_id], { audit: entry }));
    },

    async loadOnboarding(ownerId: string, bedId: string): Promise<OnboardingProgressRecord | null> {
      let cursor: string | null = null;
      do {
        const page: Page<StoredRecord<{ detail?: { progress?: OnboardingProgressRecord } }>> = await deps.records.store.find({
          kind: 'action',
          key: ONBOARDING_KEY,
          value: onboardingIndexValue(ownerId, bedId),
          limit: 20,
          newestFirst: true,
          cursor,
        });
        for (const rec of page.items) {
          const p = rec.body?.detail?.progress;
          if (p && p.owner_id === ownerId && p.bed_id === bedId) return p;
        }
        cursor = page.next;
      } while (cursor !== null);
      return null;
    },

    async saveOnboarding(progress: OnboardingProgressRecord): Promise<void> {
      await deps.records.store.put(recordOf('automation-onboarding@1', [{ key: ONBOARDING_KEY, value: onboardingIndexValue(progress.owner_id, progress.bed_id) }], [progress.bed_id], { progress: structuredClone(progress) }));
    },
  };
}
