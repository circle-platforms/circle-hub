import { commandBlock } from './presentation.ts';
import type { MemberCapabilities, MemberEnvironmentCapability } from '../../records/api.ts';
import { AccessError } from '../../records/api.ts';
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { emptyBlock, definitions, html, href, link, page, pageLayout, table, type Html } from './html.ts';
import { circleEntry, componentEntriesNote, originOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { card, chip, when } from './ui.ts';
import { evidence } from './presentation.ts';
import { mePath } from './routes.ts';
import { BASE } from 'circle-design/base';

const EMPTY_TEAM = '请管理员把当前账户加入团队';

type OccupancyRow = NonNullable<MemberEnvironmentCapability['occupancy']>[number];

function occupancyUntil(until: string | null): Html {
  return until ? when(until) : html`不限时长`;
}

function occupancyLine(row: OccupancyRow): Html {
  const until = occupancyUntil(row.until);
  if (row.mine) return html`本人占用 · 自 ${when(row.since)} · ${until}`;
  return html`被${row.name}的运行占用 · 自 ${when(row.since)} · ${until}`;
}

function occupancyText(occupancy: MemberEnvironmentCapability['occupancy']): Html {
  if (occupancy === null) return html`未知（空租约不代表物理空闲）`;
  if (occupancy.length === 0) return html`本地无租约（不代表物理空闲）`;
  return html`${occupancy.map((row, index) => html`${index > 0 ? html`<br>` : ''}${occupancyLine(row)}`)}`;
}

function connectClientSection(ctx: PageContext): Html {
  const entry = circleEntry(originOf(ctx), false);
  return card(
    { title: '连接新的客户端', meta: 'MCP 标准连接确认', hint: '用下面三步把新客户端接到这个 Hub。' },
    html`<ol class="${BASE.meta}">
<li>把下面的条目写入客户端的 MCP 配置（名字与占位符须与 Circle 的 /hub 说明一致）。</li>
<li>在客户端发起连接；它会在浏览器中打开本 Hub。用设备码连接的客户端还会显示一串设备码，用授权码连接的客户端不显示。</li>
<li>浏览器尚未登录时先用用户名和密码登录控制台，再输入客户端显示的设备码并确认连接；客户端没有显示设备码时，登录后直接在确认页确认。</li>
</ol>
${commandBlock(entry)}${componentEntriesNote(ctx.deps, originOf(ctx))}
<p class="${BASE.meta}">忘记密码时由管理员在团队页重置。</p>`,
  );
}

function packRows(items: MemberCapabilities['workflows']): unknown[][] {
  return items.map((item) => [
    item.name,
    item.ref,
    item.owner === undefined ? '公共空间' : item.owner,
  ]);
}

function displayDenials(rows: MemberCapabilities['denials']): Html {
  if (rows.length === 0) return html`<p class="${BASE.meta}">暂无已披露的限制。</p>`;
  return table(['原因', '下一步'], rows.map((row) => [row.reason, row.nextAction]));
}

function environmentSection(view: MemberCapabilities): Html {
  const access = view.environmentAccess;
  if (!access.ready) {
    return card(
      { title: '测试环境', hint: '未就绪只表示尚未核对；缺什么和下一步写在下面。' },
      definitions([
        ['状态', '未知'],
        ['缺什么', access.missing ?? '未知'],
        ['下一步', access.nextAction ?? '未知'],
      ]),
    );
  }
  return card(
    { title: '测试环境', hint: '测试环境的分配只决定这里列出哪些测试环境；谁能预订和上机按工作流的分配和预订规则判断。' },
    table(
      ['名称', '占用'],
      view.environments.map((item) => [item.name, occupancyText(item.occupancy)]),
      { title: '当前没有已核对可占用的测试环境', text: '这只反映已核对的分配与本地租约，不证明物理空闲或无权。' },
    ),
  );
}

export function renderMemberCapabilities(
  view: MemberCapabilities,
  options: { viewingOther?: boolean; connect?: Html; fullName?: string } = {},
): Html {
  const status = view.member.enabled
    ? chip(uiLabelOf('account_status', 'enabled'), 'pass')
    : chip(uiLabelOf('account_status', 'disabled'), 'plain');
  const teamsBody = view.teams.length === 0
    ? emptyBlock({ title: EMPTY_TEAM })
    : table(['团队'], view.teams.map((name) => [name]));
  const heading = options.viewingOther
    ? html`<p class="${BASE.meta}">管理员按 ${view.member.name} 的视角查看。</p>`
    : html``;
  return html`<div class="hub-column" data-member-capabilities>
${heading}
${card({ title: '账户' }, definitions([['用户名', view.member.name], ['姓名', options.fullName === undefined ? '未填写' : evidence(options.fullName)], ['状态', status]]))}
${card({ title: '团队' }, teamsBody)}
${card({ title: uiLabelOf('pack_kind', 'workflow') }, table(['名称', '引用', '归属'], packRows(view.workflows), '尚无可用的已分配工作流'))}
${card({ title: uiLabelOf('pack_kind', 'skill') }, table(['名称', '引用', '归属'], packRows(view.skills), '尚无可用的通用技能'))}
${card({ title: '业务系统' }, table(['名称', '系统包', '测试环境'], view.connections.map((item) => [item.name, item.systemPack, item.environment]), '尚无可用的已分配业务系统'))}
${environmentSection(view)}
${options.connect ?? ''}
${card({ title: '当前不能做的事' }, displayDenials(view.denials))}
</div>`;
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
        hint: viewingOther ? '只读投影，与 list_task_packs 同源；不改对方权限。' : '按当前账户的团队与分配列出可做的事；内部编号不在此页展示。',
        actions: viewingOther ? undefined : html`${link('/console/team', '打开团队')}`,
      }),
      pageLayout(renderMemberCapabilities(view, {
        viewingOther,
        connect: viewingOther ? undefined : connectClientSection(ctx),
        ...(fullName === undefined ? {} : { fullName }),
      }), {
        ...(viewingOther ? { back: { href: href(`/console/team/${targetId}`), label: '返回成员' } } : {}),
      }),
    ),
  };
}

export function memberCapabilitiesHref(userId?: string): string {
  return userId === undefined ? mePath() : href(mePath(), { user: userId });
}
