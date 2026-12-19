import type { MemberCapabilities, MemberEnvironmentCapability } from '../../records/api.ts';
import { AccessError } from '../../records/api.ts';
import { isEnvironment, uiLabelOf, type PackKind } from '../../../contracts/generated/vocabulary.ts';
import { html, href, icon, page, pageLayout, type Html } from './html.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { packPath } from './pack-display.ts';
import { board, box, button, chip, count, rowList, when } from './ui.ts';
import { evidence, facts } from './presentation.ts';
import { mePath, settingsPath } from './routes.ts';

type OccupancyRow = NonNullable<MemberEnvironmentCapability['occupancy']>[number];

const occupancyLine = (row: OccupancyRow): Html => html`${row.mine ? '本人占用' : html`${row.name} 占用`} · 自 ${when(row.since)}${row.until ? html` 至 ${when(row.until)}` : ' · 不限时长'}`;
const occupancyFacts = (occupancy: MemberEnvironmentCapability['occupancy']): Html[] => occupancy === null ? [html`占用未知`] : occupancy.length === 0 ? [html`没有人预订`] : occupancy.map(occupancyLine);

/** What an account can use: the workflows and the skills, beside the business systems and the environments. */
export function renderMemberCapabilities(
  view: MemberCapabilities,
  options: { viewingOther?: boolean; fullName?: string } = {},
): Html {
  const packs = (title: string, items: MemberCapabilities['workflows'], kind: Extract<PackKind, 'workflow' | 'skill'>, none: string): Html => items.length === 0 ? box({ title }, html`<p>${none}</p>`)
    : box({ title, meta: `${count(items.length)} 个` }, rowList(items.map((item) => ({ lead: icon(kind === 'workflow' ? 'pack' : 'skill'), title: item.name, ...(item.owner === undefined ? { href: packPath({ id: item.ref.slice(0, item.ref.lastIndexOf('@')), kind }) } : { facts: [`${item.owner} 分享`] }) })), { label: title, lined: true, flush: true }), { flush: true });
  const { environmentAccess: access } = view;
  const account = box({ title: '账户' }, facts([['用户名', view.member.name], ...(options.fullName === undefined ? [] : [['姓名', evidence(options.fullName)] as const]), ['团队', view.teams.length === 0 ? '没有加入团队' : view.teams.join('、')], ...(view.member.enabled ? [] : [['状态', chip(uiLabelOf('account_status', 'disabled'), 'plain')] as const])]));
  const systems = view.connections.length === 0 ? '' : box({ title: '业务系统' }, rowList(view.connections.map((item) => ({ lead: icon('sys'), title: item.name, facts: [isEnvironment(item.environment) ? uiLabelOf('environment', item.environment) : item.environment] })), { label: '业务系统', lined: true, flush: true }), { flush: true });
  const environments = !access.ready ? box({ title: '运行环境' }, html`<p>未知。${access.missing ?? ''}${access.nextAction ? ` ${access.nextAction}` : ''}</p>`)
    : box({ title: '运行环境', hint: '谁能预订和测试执行由工作流的规则决定。' }, view.environments.length === 0 ? html`<p>还没有分配。</p>` : rowList(view.environments.map((item) => ({ title: item.name, facts: occupancyFacts(item.occupancy) })), { label: '运行环境', lined: true, flush: true }), { flush: view.environments.length > 0 });
  const denials = view.denials.length === 0 ? '' : box({ title: '现在不能做的' }, rowList(view.denials.map((row) => ({ title: row.reason, facts: [row.nextAction] })), { label: '现在不能做的', lined: true, flush: true }), { flush: true });
  return html`<div data-member-capabilities>${board(html`${packs(uiLabelOf('pack_kind', 'workflow'), view.workflows, 'workflow', '还没有分配工作流。')}${packs(uiLabelOf('pack_kind', 'skill'), view.skills, 'skill', '还没有可用的 skill。')}`, [account, systems, environments, denials])}</div>`;
}

export async function memberCapabilitiesPage(ctx: PageContext): Promise<PageResult> {
  const asked = ctx.url.searchParams.get('user');
  const targetId = asked && asked.length > 0 && asked !== ctx.principal.id ? asked : undefined;
  if (targetId !== undefined && !ctx.admin) return neutralPage(ctx);
  let view: MemberCapabilities;
  try {
    view = await ctx.deps.memberCapabilities(ctx.principal, targetId);
  } catch (error) {
    if (error instanceof AccessError) return neutralPage(ctx);
    throw error;
  }
  const viewingOther = targetId !== undefined;
  const memberId = targetId ?? ctx.principal.id;
  const fullName = (await ctx.deps.records?.principals.fullNames?.([memberId]).catch(() => null))?.get(memberId);
  const title = viewingOther ? `${view.member.name} 能做的事` : '我能做的事';
  return {
    status: 200,
    body: page(
      ctx.chrome(title, {
        active: 'team',
        crumbs: viewingOther ? [{ href: '/console/team', label: '团队' }, { href: `/console/team/${targetId}`, label: view.member.name }] : [{ href: '/console/team', label: '团队' }],
        ...(viewingOther ? {} : { actions: button(settingsPath(), '接入客户端', { params: { tab: 'clients' } }) }),
      }),
      pageLayout(renderMemberCapabilities(view, { viewingOther, ...(fullName === undefined ? {} : { fullName }) }), { inspector: null }),
    ),
  };
}

export function memberCapabilitiesHref(userId?: string): string {
  return userId === undefined ? mePath() : href(mePath(), { user: userId });
}
