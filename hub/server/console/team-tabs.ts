// The tabs of the team page: the members, their teams, and the knowledge bases members built, where an administrator decides who may use each.
import { segments } from './components.ts';
import type { PageContext } from './context.ts';
import { href, type Html } from './html.ts';
import { FLOWS_PATH } from './space-layout.ts';

export type TeamTab = 'members' | 'teams' | 'flows';

export async function teamTabs(ctx: PageContext, current: TeamTab): Promise<Html> {
  const [users, teams, flows] = await Promise.all([ctx.deps.records.principals.list(), ctx.deps.records.teams?.list(ctx.principal) ?? [], ctx.deps.knowledge?.flows?.listAll(ctx.principal) ?? []]);
  const tabs = [
    { key: 'members', label: '成员', href: href('/console/team', { tab: 'members' }), count: users.filter(({ deleted_at: deleted }) => !deleted).length },
    { key: 'teams', label: '团队', href: '/console/team', count: teams.filter(({ id, deleted_at: deleted }) => id !== 'team' && deleted === null).length },
    { key: 'flows', label: '成员建的知识库', href: FLOWS_PATH, count: flows.length },
  ];
  return segments('成员与团队', tabs.map(({ key, ...tab }) => ({ ...tab, current: key === current })), 'data-team-tabs');
}
