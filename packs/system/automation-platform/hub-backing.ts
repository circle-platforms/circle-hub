// What keeps the automation-platform component in the Hub and nowhere else: the Hub's records (what was registered, shared, done and
// reached in onboarding), its leases (who holds an environment and whose it is: read when asked, never copied), its dispatch service
// (whether a job still runs on a lease) and its access tokens (who is calling). Beside it the test-bed workflow books the same
// devices under the same keys (bed/<bed>/<device>), so a lease taken there is a lease here.
import type { CallErrorCategory } from '../../../contracts/generated/vocabulary.ts';
import { isId, newId, sha256Hex, type Page, type Principal, type RecordInput, type RecordsKit, type StoredRecord, type User } from '../../../hub/records/api.ts';
import type { LeaseService } from '../../../hub/leases/api.ts';
import type { DispatchService } from '../../../hub/dispatch/api.ts';
import type { AutomationPlatformBacking, BedAuditEntry, BedLeaseState, CallerIdentity, OnboardingProgressRecord, StoredBedRecord } from './types.ts';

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
 * What an environment's name and its devices' names must be for the Hub's leases to hold keys under them: the key is
 * bed/<bed>/<device> and a lease key is lowercase (hub/leases), with no slash inside a name. An environment that the leases would
 * refuse to book is not registered, so that nobody is told a booking is impossible only when he asks for one.
 */
const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const MAX_KEY = 200;

function nameProblem(bed: StoredBedRecord): string | null {
  const bedId = bed.inventory.bed_id;
  const clip = (text: string): string => (text.length > 40 ? text.slice(0, 40) + '…' : text);
  const wrong: string[] = [];
  if (!NAME.test(bedId)) wrong.push(`环境编号「${clip(bedId)}」`);
  const seen = new Set<string>();
  for (const device of bed.inventory.devices) {
    if (!NAME.test(device.name)) wrong.push(`设备名「${clip(device.name)}」`);
    else if (seen.has(device.name)) wrong.push(`设备名「${clip(device.name)}」写了两次`);
    else if (`bed/${bedId}/${device.name}`.length > MAX_KEY) wrong.push(`设备名「${clip(device.name)}」（加上环境编号太长）`);
    seen.add(device.name);
  }
  return wrong.length === 0
    ? null
    : `参数无效：${wrong.join('、')}不能用作租约的键（只用小写字母、数字、点、下划线和连字符，以字母或数字开头，不含斜杠，设备名不重复）。请改名后重新登记环境 ${clip(bedId)}。`;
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
  records: Pick<RecordsKit, 'store'> & Partial<Pick<RecordsKit, 'principals'>>;
  leases: Pick<LeaseService, 'register' | 'acquire' | 'release' | 'forceRelease' | 'registrations' | 'view'>;
  dispatch?: Pick<DispatchService, 'activeLeaseJobs'>;
  now?: () => Date;
}): AutomationPlatformBacking {
  const nowIso = () => (deps.now?.() ?? new Date()).toISOString();
  const deviceKeysOf = (bed: StoredBedRecord): string[] => bed.inventory.devices.map((d) => `bed/${bed.inventory.bed_id}/${d.name}`);
  const heldUnder = <T extends { key: string }>(entries: readonly T[], bedId: string): T[] => entries.filter((entry) => entry.key === `bed/${bedId}` || entry.key.startsWith(`bed/${bedId}/`));
  const activeBedEntries = async (bedId: string) => heldUnder((await deps.leases.view('bed/', true)).entries, bedId);

  /** The name of an account as the people who use the environment know it; the one given when the account cannot be read. */
  const nameOf = async (userId: string | undefined, fallback: string, cache?: Map<string, string>): Promise<string> => {
    if (userId === undefined) return fallback;
    const known = cache?.get(userId);
    if (known !== undefined) return known;
    const user = deps.records.principals ? await deps.records.principals.get(userId).catch(() => null) : null;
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

  const leaseStates = async (beds: ReadonlyArray<{ bed_id: string; owner_id?: string }>): Promise<BedLeaseState[]> => {
    // Neither read is allowed to fail quietly: an environment whose holder was not read is not shown as free.
    const [registrations, view] = await Promise.all([deps.leases.registrations('bed/'), deps.leases.view('bed/', true)]);
    const names = new Map<string, string>();
    const out: BedLeaseState[] = [];
    for (const { bed_id: bedId, owner_id: knownOwner } of beds) {
      const registered = registrations.find((row) => row.prefix === `bed/${bedId}/`);
      const held = heldUnder(view.entries, bedId).sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
      const first = held[0];
      out.push({
        bed_id: bedId,
        owner: registered === undefined || registered.owner === knownOwner ? null : { user_id: registered.owner, display_name: await nameOf(registered.owner, registered.owner, names) },
        occupancy: first === undefined ? null : {
          holder_id: first.user ?? 'usr_unknown',
          holder_display: await nameOf(first.user, '占用成员', names),
          since: first.since,
          booking_id: first.run,
        },
      });
    }
    return out;
  };

  return {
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
      // Who holds an environment and whose it is are the leases', whatever the last saved state says.
      for (const state of await leaseStates(beds.map((bed) => ({ bed_id: bed.inventory.bed_id, owner_id: bed.owner.user_id })))) {
        const bed = beds.find((one) => one.inventory.bed_id === state.bed_id)!;
        bed.occupancy = state.occupancy;
        if (state.owner !== null) bed.owner = state.owner;
      }
      return beds;
    },

    async syncBed(bed: StoredBedRecord): Promise<void> {
      // The state is what was registered and shared; who holds the environment and which jobs run on it are asked of the leases and
      // of dispatch when needed, so they are not written down here.
      const saved = structuredClone(bed);
      saved.occupancy = null;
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

    newBookingId: () => newId('run'),

    bookingIdProblem,

    async onRegister({ bed, owner }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const problem = nameProblem(bed);
      if (problem !== null) return { ok: false, code: 'invalid_parameters', message: problem };
      if (!isId('usr', owner.user_id)) return { ok: true };
      const prefix = `bed/${bed.inventory.bed_id}/`;
      const existing = await deps.leases.registrations(prefix);
      if (existing.some((r) => r.prefix === prefix && r.owner === owner.user_id)) return { ok: true };
      // An environment somebody else registered stops here, saying whose it is (an administrator's takeover is the lease service's).
      const taken = existing.find((r) => r.prefix === prefix);
      if (taken !== undefined && !owner.is_admin) {
        const who = await nameOf(taken.owner, '另一位成员');
        return { ok: false, message: `环境 ${bed.inventory.bed_id} 已经登记在 ${who} 名下，不是你的：请联系他分享，或请管理员核对归属` };
      }
      const res = await deps.leases.register({
        prefix,
        declaredPrefix: 'bed/',
        owner: owner.user_id,
        by: owner.user_id,
        admin: owner.is_admin,
        reason: `自动化平台登记环境 ${bed.inventory.bed_id}`,
      });
      return res.ok ? { ok: true } : { ok: false, message: res.message };
    },

    async onAcquire({ bed, caller, bookingId }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const existing = await activeBedEntries(bed.inventory.bed_id);
      if (existing.length > 0) {
        const first = existing[0]!;
        const holder = await nameOf(first.user, '另一位成员');
        return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 已由 ${holder} 自 ${first.since} 起占用，未设排队。请等待其释放，或经使用者确认后用 bed/force_release。` };
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      // The booking is the lease: its number is the run the lease is held under, so it is the same after a restart.
      if (!isId('run', bookingId)) return { ok: false, code: 'invalid_parameters', message: bookingIdProblem(bookingId) };
      const keys = deviceKeysOf(bed);
      const outcome = await deps.leases.acquire({
        keys: keys.length > 0 ? keys : [`bed/${bed.inventory.bed_id}`],
        prefix: 'bed/',
        holder: { user: caller.user_id, run: bookingId },
      });
      if (!outcome.ok) {
        const holder = outcome.holder === undefined ? null : await nameOf(outcome.holder.user, '另一位成员');
        return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 刚被别人占用${holder === null ? '' : `（${holder} 自 ${outcome.holder!.acquired_at} 起）`}，没有预订成功。请重新查看谁占着，不排队。` };
      }
      return { ok: true };
    },

    async onRelease({ bed, caller, bookingId }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const active = await activeBedEntries(bed.inventory.bed_id);
      const keys = [...new Set([...deviceKeysOf(bed), ...active.map((e) => e.key)])];
      if (deps.dispatch) {
        const activeJobs = await deps.dispatch.activeLeaseJobs(keys);
        if (activeJobs.length > 0) {
          return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 仍有未终态远端作业（${activeJobs.map((a) => a.job).join('、')}），本地释放停不了设备上的作业。请先等作业结束，或查清作业状态后再释放。` };
        }
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      const others = active.filter((entry) => entry.user !== undefined && entry.user !== caller.user_id);
      if (others.length > 0) {
        const holder = await nameOf(others[0]!.user, '另一位成员');
        return { ok: false, code: 'permission_denied', message: `无权限：环境 ${bed.inventory.bed_id} 的预订由 ${holder} 持有，释放只能由持有人做。确要接管，请用 bed/force_release：先向使用者说明谁占着、占了多久，取得确认后再释放。` };
      }
      const releaseKeys = active.filter((entry) => entry.run === bookingId).map((entry) => entry.key);
      if (releaseKeys.length === 0) return { ok: true };
      const res = await deps.leases.release({ keys: releaseKeys, holder: { user: caller.user_id, run: bookingId } });
      if (!res.ok && res.code !== 'LEASE_NO_ROW') {
        return { ok: false, code: 'permission_denied', message: `无权限：环境 ${bed.inventory.bed_id} 的租约释放没有成功（${res.message}）。请重新查看谁占着。` };
      }
      return { ok: true };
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
      const res = await deps.leases.forceRelease({ keys: active.map((entry) => entry.key), by: caller.user_id, reason });
      if (!res.ok && res.code !== 'LEASE_NO_ROW') {
        return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 的强制释放没有成功（${res.message}）。请重新查看谁占着。` };
      }
      return { ok: true };
    },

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
