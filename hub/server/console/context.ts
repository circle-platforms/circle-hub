import type { Principal } from '../../records/api.ts';
import type { ServerDeps } from '../api.ts';
import type { BindCodes } from '../bind-codes.ts';
import { componentEndpointPath } from '../component-path.ts';
import { code, html, link, page, type Html, type PageChrome } from './html.ts';
import type { RebuildNeeded } from './reset.ts';
import { overviewPath } from './routes.ts';
import { BASE } from 'circle-design/base';

export interface HubFacts {
  release: string | null;
  startedAt: Date;
  certificate: string | null;
}

export interface PageContext {
  deps: ServerDeps;
  principal: Principal;
  admin: boolean;
  url: URL;
  chrome: (title: string, extra?: Pick<PageChrome, 'active' | 'facts' | 'hint' | 'actions' | 'crumbs' | 'state'>) => PageChrome;
  csrf?: string;
  personalEpoch?: string;
  feedback?: string;
  secure?: boolean;
  origin?: string;
  hub?: HubFacts;
  rebuildNeeded?: RebuildNeeded | null;
  /** The bind codes the chat bot gives (decision 230), which the console takes. */
  bindCodes?: BindCodes;
  userName: (userId: string | null | undefined) => Promise<string>;
  userNames?: (userIds: readonly (string | null | undefined)[]) => Promise<void>;
}

/** Pre-loads distinct user display names in one batch when supported by the page context. */
export async function warmUsers(ctx: Pick<PageContext, 'userName' | 'userNames'>, userIds: readonly (string | null | undefined)[]): Promise<void> {
  if (ctx.userNames) { await ctx.userNames(userIds); return; }
  await Promise.all([...new Set(userIds.filter((id): id is string => typeof id === 'string'))].map((id) => ctx.userName(id)));
}

export interface PageResult {
  status: number;
  body: Html;
  /** Instead of a page of its own: the page the form was on, opened again with `notice` as the line that says what was done. */
  location?: string;
  notice?: string;
}

/** The address a form on this page comes back to when its action went well: the page as it is shown now. */
export const hereOf = (ctx: PageContext): string => {
  const params = new URLSearchParams(ctx.url.searchParams);
  for (const passing of ['deletion', 'handover_to', 'cursor']) params.delete(passing);
  return ctx.url.pathname + (params.size === 0 ? '' : `?${params}`);
};

export const NEUTRAL = '该内容不存在或无权查看';

export function neutralPage(ctx: PageContext): PageResult {
  return { status: 404, body: page(ctx.chrome(NEUTRAL, {hint:'内容可能已删除，或当前账号没有查看权限，两种情况的显示相同。请返回总览或列表重新进入；仍需要时联系内容所有者或管理员确认。'}), html`<p>${link(overviewPath(), '返回总览')}</p>`) };
}

export function circleEntry(origin: string, token = true): string {
  const entry = {
    type: 'http',
    url: `${origin}/mcp`,
    placeholders: { url: 'HUB_URL', token: 'HUB_TOKEN' },
  };
  return JSON.stringify(
    {
      mcpServers: {
        Hub: token ? { ...entry, headers: { Authorization: 'Bearer ${secret:CIRCLE_HUB_TOKEN}' } } : entry,
      },
    },
    null,
    2,
  );
}

/**
 * What a card that shows the Hub's entry adds about the components this Hub hosts (D06 R[8]): each is an MCP server of its own, whose
 * tools are not in the Hub's entry. Circle brings them in from the discovery document; any other client needs each address as one more
 * entry, which signs in as the Hub's entry does. Nothing when no component is hosted.
 */
export function componentEntriesNote(deps: Pick<ServerDeps, 'components'>, origin: string): Html | '' {
  const components = deps.components ?? [];
  if (components.length === 0) return '';
  return html`<p class="${BASE.meta}" data-component-entries>还有单独的 MCP 地址：${components.map((component, index) => html`${index > 0 ? '；' : ''}${component.title} ${code(`${origin}${componentEndpointPath(component.id)}`)}`)}。Circle 会自动添加，其他客户端需要另外添加。</p>`;
}

export function originOf(ctx: PageContext): string {
  return ctx.origin ?? `${ctx.secure ? 'https' : 'http'}://${ctx.url.host}`;
}
