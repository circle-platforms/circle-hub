import { isAdmin, type Principal, type RecordsKit } from '../records/api.ts';
import type { LeaseService } from '../leases/api.ts';
import type { ExecutorRegistry } from './executors.ts';

export type EnvironmentPermission = (actor: Principal, executor: string) => Promise<boolean>;
export interface MemberEnvironment {
  name: string;
  enabled: boolean;
  assigned: boolean;
  can_use: boolean;
  occupancy: Array<{ name: string; since: string; until: string | null; mine: boolean }> | null;
  missing: string[];
}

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
    const registered = await this.leases.registrations('').catch(() => [] as Array<{ prefix: string; owner: string }>);
    const out: MemberEnvironment[] = [];
    for (const id of await this.ids()) {
      const entry = await this.registry.readSource(id);
      if (!entry) continue;
      // The registered source may write the name or the keys through ordinary variables (`${var:…}`): the member is shown the values.
      // A variable that cannot be read now leaves the source's own text, and the row says so.
      const resolved = await this.registry.get(id).then(found => found?.definition ?? null, () => null);
      const resources = resolved?.resources ?? entry.source.resources;
      const ownsAll = resources.length > 0 && resources.every(key => registered.some(registration => registration.owner === viewer.id && key.startsWith(registration.prefix)));
      const assigned = await this.permission(actor, id);
      if (!ownsAll && !assigned) continue;
      const row: MemberEnvironment = { name: resolved?.target ?? entry.source.target, enabled: entry.source.enabled, assigned: true, can_use: entry.source.enabled, occupancy: null, missing: [] };
      if (resolved === null) row.missing.push('运行环境的登记里有现在读不出的变量，名字按登记的原文显示；请管理员核对变量后重读');
      try {
        const keys = new Set(resources);
        const entries = (await this.leases.view('', true)).entries.filter(lease => keys.has(lease.key));
        const occupants = new Map<string, NonNullable<MemberEnvironment['occupancy']>[number]>();
        for (const lease of entries) {
          const visible = lease.user === viewer.id || isAdmin(viewer) || ownsAll || assigned || registered.some(registration => registration.owner === viewer.id && lease.key.startsWith(registration.prefix));
          const account = visible ? await this.records.principals.get(lease.user) : null;
          occupants.set([lease.user, lease.run, lease.since, lease.until].join('\0'), {
            name: account && !account.deleted_at ? account.name : '其他成员',
            since: lease.since, until: lease.until, mine: lease.user === actor.id,
          });
        }
        row.occupancy = [...occupants.values()];
      } catch {
        row.missing.push('当前租约占用未能读取，请稍后重读');
      }
      row.missing.push('租约记录不等于远端作业或物理环境状态；没有租约不代表环境空闲');
      if (!entry.source.enabled) row.missing.push('运行环境已停用，请管理员核对后启用');
      out.push(row);
    }
    return out;
  }
}
