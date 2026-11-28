// Hub PostgreSQL, LeaseService, DispatchService, and Bearer-token authentication adapter for automation-platform.
import type { CallErrorCategory } from '../../../contracts/generated/vocabulary.ts';
import { isId, newId, sha256Hex, type Page, type RecordsKit, type StoredRecord, type User } from '../../../hub/records/api.ts';
import type { LeaseService } from '../../../hub/leases/api.ts';
import type { DispatchService } from '../../../hub/dispatch/api.ts';
import type { AutomationPlatformBacking, BedAuditEntry, CallerIdentity, OnboardingProgressRecord, StoredBedRecord } from './types.ts';

const BED_STATE_INDEX_KEY = 'automation.bed_state';
const ONBOARDING_INDEX_KEY = 'automation.onboarding';

/** The index value of one member's progress for one environment name: the pair, so that two members' records never share a value. */
const onboardingIndexValue = (ownerId: string, bedId: string): string => JSON.stringify([ownerId, bedId]);

/** Authenticates Hub Bearer tokens into server-verified CallerIdentity records (no args.caller trust). */
export function createHubTokenCallerResolver(
  records: Pick<RecordsKit, 'principals' | 'teams' | 'authorizations'>,
): (token: string) => Promise<CallerIdentity | null> {
  return async (token: string): Promise<CallerIdentity | null> => {
    const auth = await records.principals.authenticate(`Bearer ${token}`);
    if (!auth) return null;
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
 * Shared Hub persistence backing using Hub PG `records`, `lease_registrations`, `leases` (`bed/<bed_id>`),
 * and optional `DispatchService` active-job guards so `test-bed` and `automation-platform` share one source of truth.
 */
export function createHubAutomationBacking(deps: {
  records: Pick<RecordsKit, 'store'> & Partial<Pick<RecordsKit, 'principals'>>;
  leases: Pick<LeaseService, 'register' | 'acquire' | 'release' | 'forceRelease' | 'registrations' | 'view'>;
  dispatch?: Pick<DispatchService, 'activeLeaseJobs'>;
  now?: () => Date;
}): AutomationPlatformBacking {
  const nowIso = () => (deps.now?.() ?? new Date()).toISOString();
  const bookingRunIds = new Map<string, string>();
  const deviceKeysOf = (bed: StoredBedRecord): string[] =>
    bed.inventory.devices.map((d) => `bed/${bed.inventory.bed_id}/${d.name}`);
  const activeBedEntries = async (bedId: string) => {
    const view = await deps.leases.view('bed/', true).catch(() => ({ entries: [] }));
    const prefix = `bed/${bedId}/`;
    const legacy = `bed/${bedId}`;
    return view.entries.filter((entry) => entry.key === legacy || entry.key.startsWith(prefix));
  };

  const toRunId = (bookingId: string): string => {
    if (isId('run', bookingId)) return bookingId;
    const cached = bookingRunIds.get(bookingId);
    if (cached) return cached;
    const minted = newId('run');
    bookingRunIds.set(bookingId, minted);
    return minted;
  };

  const appendDispatchRecord = async (actionKey: string, value: string, detail: Record<string, unknown>, run: string | null = null): Promise<void> => {
    const time = nowIso();
    await deps.records.store.put({
      kind: 'action',
      schema: 'action@1',
      provenance: 'observed',
      created_at: time,
      body: {
        action: 'dispatch',
        run,
        item: null,
        inputs: [value],
        component: 'dispatch@1',
        lease: null,
        started_at: time,
        ended_at: time,
        result: 'completed',
        error_code: null,
        acceptance: null,
        codes: [],
        detail: { phase: actionKey, ...detail },
      },
      index: [
        { key: 'action.kind', value: 'dispatch' },
        { key: actionKey, value },
      ],
    });
  };

  return {
    async loadBeds(): Promise<StoredBedRecord[]> {
      const latest = new Map<string, StoredBedRecord>();
      let cursor: string | null = null;
      do {
        const page: Page<StoredRecord<{ detail?: { bed?: StoredBedRecord; bed_id?: string } }>> = await deps.records.store.find({
          kind: 'action',
          key: 'action.kind',
          value: 'dispatch',
          limit: 200,
          cursor,
        });
        for (const rec of page.items) {
          const detail = rec.body?.detail;
          if (detail?.bed && detail.bed_id) latest.set(detail.bed_id, detail.bed);
        }
        cursor = page.next;
      } while (cursor !== null);

      const registrations = await deps.leases.registrations('bed/').catch(() => [] as Array<{ prefix: string; owner: string }>);
      const leased = await deps.leases.view('bed/', true).catch(() => ({ entries: [] }));
      const out: StoredBedRecord[] = [];
      for (const bed of latest.values()) {
        const clone = structuredClone(bed);
        const bedId = clone.inventory.bed_id;
        const prefix = `bed/${bedId}/`;
        const reg = registrations.find((r) => r.prefix === prefix);
        if (reg) clone.owner.user_id = reg.owner;
        const activeLease = leased.entries.find((entry) => entry.key === `bed/${bedId}` || entry.key.startsWith(prefix));
        if (activeLease) {
          const holderUser = activeLease.user && deps.records.principals
            ? await deps.records.principals.get(activeLease.user).catch(() => null)
            : null;
          clone.occupancy = {
            holder_id: activeLease.user ?? clone.occupancy?.holder_id ?? 'usr_unknown',
            holder_display: holderUser?.name ?? clone.occupancy?.holder_display ?? activeLease.user ?? '占用成员',
            since: activeLease.since,
            booking_id: activeLease.run,
          };
        } else {
          clone.occupancy = null;
        }
        out.push(clone);
      }
      return out;
    },

    async syncBed(bed: StoredBedRecord): Promise<void> {
      const digestHint = sha256Hex(JSON.stringify(bed));
      await appendDispatchRecord(BED_STATE_INDEX_KEY, bed.inventory.bed_id, {
        bed_id: bed.inventory.bed_id,
        state_sha256: digestHint,
        bed: structuredClone(bed),
      });
    },

    async onRegister({ bed, owner }): Promise<{ ok: true } | { ok: false; message: string }> {
      if (!isId('usr', owner.user_id)) return { ok: true };
      const prefix = `bed/${bed.inventory.bed_id}/`;
      const existing = await deps.leases.registrations(prefix);
      if (existing.some((r) => r.prefix === prefix && r.owner === owner.user_id)) return { ok: true };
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
        return {
          ok: false,
          code: 'occupied',
          message: `已被占用：环境 ${bed.inventory.bed_id} 存在有效租约 ${first.key}${first.user ? `（持有者 ${first.user}，自 ${first.since} 起）` : ''}`,
        };
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      const run = toRunId(bookingId);
      const keys = deviceKeysOf(bed);
      const outcome = await deps.leases.acquire({
        keys: keys.length > 0 ? keys : [`bed/${bed.inventory.bed_id}`],
        prefix: 'bed/',
        holder: { user: caller.user_id, run },
      });
      if (!outcome.ok) {
        return {
          ok: false,
          code: 'occupied',
          message: `已被占用：${outcome.message}${outcome.holder ? `（持有者 ${outcome.holder.user}，自 ${outcome.holder.acquired_at} 起）` : ''}`,
        };
      }
      return { ok: true };
    },

    async onRelease({ bed, caller, bookingId }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const active = await activeBedEntries(bed.inventory.bed_id);
      const keys = [...new Set([...deviceKeysOf(bed), ...active.map((e) => e.key)])];
      if (deps.dispatch) {
        const activeJobs = await deps.dispatch.activeLeaseJobs(keys);
        if (activeJobs.length > 0) {
          return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 仍有未终态远端作业（${activeJobs.map((a) => a.job).join('、')}）` };
        }
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      const run = toRunId(bookingId);
      const releaseKeys = active.length > 0 ? active.map((e) => e.key) : deviceKeysOf(bed);
      const res = await deps.leases.release({ keys: releaseKeys, holder: { user: caller.user_id, run } });
      if (!res.ok && res.code !== 'LEASE_NO_ROW') {
        return { ok: false, code: 'permission_denied', message: res.message };
      }
      return { ok: true };
    },

    async onForceRelease({ bed, caller, reason }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }> {
      const active = await activeBedEntries(bed.inventory.bed_id);
      const keys = [...new Set([...deviceKeysOf(bed), ...active.map((e) => e.key)])];
      if (deps.dispatch) {
        const activeJobs = await deps.dispatch.activeLeaseJobs(keys);
        if (activeJobs.length > 0) {
          return { ok: false, code: 'occupied', message: `已被占用：环境 ${bed.inventory.bed_id} 尚有未终态远端作业（${activeJobs.map((a) => a.job).join('、')}），禁止强制释放` };
        }
      }
      if (!isId('usr', caller.user_id)) return { ok: true };
      const forceKeys = active.length > 0 ? active.map((e) => e.key) : deviceKeysOf(bed);
      const res = await deps.leases.forceRelease({ keys: forceKeys, by: caller.user_id, reason });
      if (!res.ok && res.code !== 'LEASE_NO_ROW') {
        return { ok: false, code: 'occupied', message: res.message };
      }
      return { ok: true };
    },

    async onAudit(entry: BedAuditEntry): Promise<void> {
      await appendDispatchRecord('automation.audit', entry.bed_id, { audit: entry });
    },

    async loadOnboarding(ownerId: string, bedId: string): Promise<OnboardingProgressRecord | null> {
      let cursor: string | null = null;
      do {
        const page: Page<StoredRecord<{ detail?: { progress?: OnboardingProgressRecord } }>> = await deps.records.store.find({
          kind: 'action',
          key: ONBOARDING_INDEX_KEY,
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
      await appendDispatchRecord(ONBOARDING_INDEX_KEY, onboardingIndexValue(progress.owner_id, progress.bed_id), { progress: structuredClone(progress) });
    },
  };
}
