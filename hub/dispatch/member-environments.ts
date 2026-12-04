import { isAdmin, type Principal, type RecordsKit } from '../records/api.ts';
import type { LeaseService } from '../leases/api.ts';
import type { ExecutorRegistry } from './executors.ts';
import { programOf } from './environment-binding.ts';

export type EnvironmentPermission = (actor: Principal, executor: string) => Promise<boolean>;
export interface MemberEnvironment {
  name: string;
  enabled: boolean;
  assigned: boolean;
  can_use: boolean;
  occupancy: Array<{ name: string; since: string; until: string | null; mine: boolean }> | null;
  missing: string[];
}

type Occupant = NonNullable<MemberEnvironment['occupancy']>[number];
const DISABLED_NOTE = '运行环境已停用，请管理员核对后启用';

export class MemberEnvironments {
  readonly records: Pick<RecordsKit, 'authorizations' | 'principals' | 'artifacts'>;
  readonly registry: Pick<ExecutorRegistry, 'readSource' | 'get'>;
  readonly leases: Pick<LeaseService, 'view' | 'registrations'>;
  readonly permission: EnvironmentPermission;
  constructor(
    records: Pick<RecordsKit, 'authorizations' | 'principals' | 'artifacts'>,
    registry: Pick<ExecutorRegistry, 'readSource' | 'get'>,
    leases: Pick<LeaseService, 'view' | 'registrations'>,
    permission: EnvironmentPermission,
  ) {
    this.records = records; this.registry = registry; this.leases = leases; this.permission = permission;
  }

  private async ids(): Promise<string[]> {
    const ids = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = await this.records.authorizations.history({ permission: 'resource_config', limit: 500, cursor });
      for (const row of page.items) if (row.body.object.startsWith('executor.')) ids.add(row.body.object.slice('executor.'.length));
      cursor = page.next;
    } while (cursor !== null);
    return [...ids].sort();
  }

  async list(actor: Principal): Promise<MemberEnvironment[]> {
    const viewer = (await this.records.artifacts.capturePermissionSnapshot?.(actor))?.user;
    if (!viewer || viewer.disabled || viewer.deleted_at) return [];
    let registrationsRead = true;
    const registered = await this.leases.registrations('').catch(() => {
      registrationsRead = false;
      return [] as Array<{ prefix: string; owner: string }>;
    });
    // Two registrations can serve one environment (they carry one name): the member is shown the environment once. It is usable when
    // any of them is enabled, its occupancy is theirs together, and the note of a disabled registration stays only when none is enabled.
    const listed = new Map<string, { row: MemberEnvironment; occupants: Map<string, Occupant> | null }>();
    for (const id of await this.ids()) {
      const entry = await this.registry.readSource(id);
      if (!entry) continue;
      // The registered source may write the name or the keys through ordinary variables (`${var:…}`): the member is shown the values.
      // A variable that cannot be read now leaves the source's own text, and the row says so.
      const resolved = await this.registry.get(id).then(found => found?.definition ?? null, () => null);
      const resources = resolved?.resources ?? entry.source.resources;
      // The executor the Hub made for a member's environment, disabled since, under a name nobody has registered: the environment was
      // unregistered. Its former owner keeps the executor so that the name stays his to register again; he is not shown it as an environment.
      // Only when the registrations were read: an unknown is not "unregistered", and the row then stays with its note.
      if (registrationsRead && !entry.source.enabled && programOf(entry.source) !== null && !registered.some(registration => resources.some(key => key.startsWith(registration.prefix)))) continue;
      const ownsAll = resources.length > 0 && resources.every(key => registered.some(registration => registration.owner === viewer.id && key.startsWith(registration.prefix)));
      const assigned = await this.permission(actor, id);
      if (!ownsAll && !assigned) continue;
      const row: MemberEnvironment = { name: resolved?.target ?? entry.source.target, enabled: entry.source.enabled, assigned: true, can_use: entry.source.enabled, occupancy: null, missing: [] };
      if (resolved === null) row.missing.push('运行环境的登记里有现在读不出的变量，名字按登记的原文显示；请管理员核对变量后重读');
      let occupants: Map<string, Occupant> | null = null;
      try {
        const keys = new Set(resources);
        const entries = (await this.leases.view('', true)).entries.filter(lease => keys.has(lease.key));
        const found = new Map<string, Occupant>();
        for (const lease of entries) {
          const visible = lease.user === viewer.id || isAdmin(viewer) || ownsAll || assigned || registered.some(registration => registration.owner === viewer.id && lease.key.startsWith(registration.prefix));
          const account = visible ? await this.records.principals.get(lease.user) : null;
          found.set([lease.user, lease.run, lease.since, lease.until].join('\0'), {
            name: account && !account.deleted_at ? account.name : '其他成员',
            since: lease.since, until: lease.until, mine: lease.user === actor.id,
          });
        }
        occupants = found;
      } catch {
        row.missing.push('当前租约占用未能读取，请稍后重读');
      }
      row.missing.push('租约记录不等于远端作业或物理环境状态；没有租约不代表环境空闲');
      if (!entry.source.enabled) row.missing.push(DISABLED_NOTE);
      const held = listed.get(row.name);
      if (!held) { listed.set(row.name, { row, occupants }); continue; }
      held.row.enabled ||= row.enabled; held.row.can_use ||= row.can_use;
      held.row.missing = [...new Set([...held.row.missing, ...row.missing])];
      if (occupants !== null) held.occupants = new Map([...(held.occupants ?? []), ...occupants]);
    }
    return [...listed.values()].map(({ row, occupants }) => ({ ...row, occupancy: occupants === null ? null : [...occupants.values()], missing: row.missing.filter(note => !(row.enabled && note === DISABLED_NOTE)) }));
  }
}
