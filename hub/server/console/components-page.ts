// 组件 (decision 201, D06 R[8]): the components this Hub hosts in its own process, for administrators and read-only. It lists every
// component the assembly was to bring up (ServerDeps.componentAttempts), the ones that did not start too, and for each its title, its
// id, the address of its endpoint on the origin the administrator looks from (the one a member's client is given when it connects the
// Hub) and whether it is served. For a served component it shows what the component says of itself (HostedComponent.facts), the tools it
// offers as the component's own server lists them for the administrator, and how each was used in the last 24 hours, counted in the call
// log. The server names no component: everything here is read from what the assembly handed over, and what a component says of itself is
// shown as given.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { HostedComponent, HostedComponentFact } from '../../ports.ts';
import type { CallLogLine, Principal } from '../../records/api.ts';
import type { ServerDeps } from '../api.ts';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { endpointOn, readFacts, within } from '../component-facts.ts';
import { originOf, type PageContext, type PageResult } from './context.ts';
import { emptyBlock, html, link, page, pageLayout, type Html } from './html.ts';
import { DAY_MS } from './params.ts';
import { evidence, facts, technical, techText } from './presentation.ts';
import { board, box, chip, count, foldedRow, rowList } from './ui.ts';
import { componentEndpointPath } from '../component-path.ts';
import { adminConnectionTabs } from './connection-tabs.ts';
import { BASE } from 'circle-design/base';

/** How long the page waits for one component to list its tools, how many tools of one component it lists, and how many call-log lines it counts for one tool. */
export const TOOLS_WAIT_MS = 5000;
export const MAX_TOOLS = 100;
export const USAGE_LINES = 500;
/** The longest description of a tool the page shows; what is longer ends in an ellipsis. */
const DESCRIPTION_CHARACTERS = 600;

/** The key of a tool's own declaration that its calls ask the person first (Circle's convention; MCP has no annotation for it). */
export const ASKS_FIRST = 'circle/requiresUserInteraction';

/** One component of the page: where it stands in the assembly's list, what is known of its name, and the component itself when it is served. */
export interface ComponentRow {
  place: number;
  id: string | null;
  title: string | null;
  /** The component when it is served; null when it did not start. */
  component: HostedComponent | null;
  /** The line the operator's log got when it did not start. */
  log: string | null;
}

/**
 * The components of the page, in the order of the assembly's list. Without what the assembly tried (a Hub assembled by hand) they are the
 * served components in the order they were handed over; a served component the assembly did not report is listed after the others.
 */
export function componentRows(deps: Pick<ServerDeps, 'components' | 'componentAttempts'>): ComponentRow[] {
  const served = deps.components ?? [];
  const byId = new Map(served.map((component) => [component.id, component]));
  const rows: ComponentRow[] = [];
  const listed = new Set<HostedComponent>();
  for (const attempt of deps.componentAttempts ?? []) {
    const component = attempt.started && attempt.id !== null ? byId.get(attempt.id) ?? null : null;
    if (component !== null) listed.add(component);
    rows.push({ place: attempt.place, id: attempt.id, title: attempt.title, component, log: attempt.log });
  }
  let place = Math.max(0, ...rows.map((row) => row.place));
  for (const component of served) if (!listed.has(component)) rows.push({ place: ++place, id: component.id, title: component.title, component, log: null });
  return rows.sort((a, b) => a.place - b.place);
}

/** A tool as its own server declares it. */
export interface DeclaredTool {
  name: string;
  description: string | null;
  /** The tool's own annotation: true when it only reads, false when it changes something, null when it declares neither. */
  readOnly: boolean | null;
  /** Whether it declares that its calls ask the person first. */
  asksFirst: boolean;
}

const clip = (text: string, most: number): string => {
  const characters = [...text];
  return characters.length <= most ? text : `${characters.slice(0, most).join('')}…`;
};

/**
 * The tools a component's own server lists for `caller`, the administrator who is looking: a server is built for him as the host builds
 * one for a member, asked in memory and closed. It rejects when the component cannot build its server, does not answer in time or lists
 * what is not a list of tools; the tools beyond MAX_TOOLS are left out and `more` says so.
 */
export async function declaredTools(component: HostedComponent, caller: Principal, wait = TOOLS_WAIT_MS): Promise<{ tools: DeclaredTool[]; more: boolean }> {
  const building = Promise.resolve().then(() => component.serverFor(caller));
  let server: Server;
  try {
    server = await within(building, wait);
  } catch (error) {
    // A server that is built after the wait is nobody's: it is closed.
    void building.then((late) => late.close()).catch(() => {});
    throw error;
  }
  const client = new Client({ name: 'circle-hub-console', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverSide);
    await client.connect(clientSide, { timeout: wait });
    const tools: DeclaredTool[] = [];
    let cursor: string | undefined;
    do {
      const listed = await client.listTools(cursor === undefined ? undefined : { cursor }, { timeout: wait });
      for (const tool of listed.tools) {
        const annotations = tool.annotations as { readOnlyHint?: unknown } | undefined;
        tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? clip(tool.description, DESCRIPTION_CHARACTERS) : null,
          readOnly: typeof annotations?.readOnlyHint === 'boolean' ? annotations.readOnlyHint : null,
          asksFirst: (tool._meta as Record<string, unknown> | undefined)?.[ASKS_FIRST] === true,
        });
      }
      cursor = listed.nextCursor;
    } while (cursor !== undefined && tools.length <= MAX_TOOLS);
    return { tools: tools.slice(0, MAX_TOOLS), more: tools.length > MAX_TOOLS };
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

/** The form of a tool name the call log writes as it is (mcp.ts logCall): any other name is logged as `tools/call`, so its calls cannot be counted by name. */
const LOGGED_TOOL = /^[A-Za-z0-9_./:-]{1,100}$/;

/** How often one tool was called in the window and how often that failed (anything but a call that went well); `partial` when the page counted only the newest lines. */
export interface ToolUsage {
  calls: number;
  failed: number;
  partial: boolean;
}

/**
 * The calls of each tool since `since`, from the call log, as the administrator who is looking reads it (the log re-reads the account: a
 * demoted one sees only his own calls). The log keeps the name of the tool and not the component, so a tool is counted by its name; a tool
 * whose name the log does not write as it is has no entry. Null when the log cannot be read: the numbers are then unknown, never zero.
 */
export async function toolUsage(ctx: Pick<PageContext, 'deps' | 'principal'>, names: readonly string[], since: string, log: (line: string) => void): Promise<Map<string, ToolUsage> | null> {
  const usage = new Map<string, ToolUsage>();
  try {
    for (const name of new Set(names)) {
      if (!LOGGED_TOOL.test(name)) continue;
      const found: { items: CallLogLine[]; next: string | null } = await ctx.deps.records.callLog.query(ctx.principal, { tool: name, from: since, limit: USAGE_LINES });
      usage.set(name, { calls: found.items.length, failed: found.items.filter((line) => line.call_result !== 'ok').length, partial: found.next !== null });
    }
  } catch (error) {
    log(`组件页没有读到调用日志：${error instanceof Error ? error.name : 'Error'}`);
    return null;
  }
  return usage;
}

/** What a tool declares of itself: whether it only reads, and whether its calls ask the person first. */
const kindsOf = (tool: DeclaredTool): string[] => [tool.readOnly === true ? '只读' : tool.readOnly === false ? '会改动' : '没有说明会不会改动', ...(tool.asksFirst ? ['先问使用者'] : [])];

/** How often a tool was called in the last day, for the end of its row: nothing when nobody called it, unknown when the log cannot be read. */
function usageText(usage: ReadonlyMap<string, ToolUsage> | null, name: string): string {
  const found = usage?.get(name);
  if (found === undefined) return '次数未知';
  if (found.calls === 0) return '';
  return `${found.partial ? '至少 ' : ''}${count(found.calls)} 次${found.failed === 0 ? '' : `，${uiLabelOf('call_result', 'error')} ${count(found.failed)} 次`}`;
}

/** The tools of one served component, a row each: what it declares and how often it was called; its own description opens on demand. */
async function toolsCard(ctx: PageContext, row: ComponentRow, title: string, since: string, log: (line: string) => void): Promise<Html> {
  let listed: { tools: DeclaredTool[]; more: boolean };
  try {
    listed = await declaredTools(row.component!, ctx.principal);
  } catch (error) {
    log(`组件页没有读到组件「${row.component!.id}」的工具列表：${error instanceof Error ? error.name : 'Error'}`);
    return box({ title }, emptyBlock({ title: '工具列表暂时读不出', text: '原因记在服务日志里。' }, { card: true }));
  }
  if (listed.tools.length === 0) return box({ title }, emptyBlock({ title: '这个组件没有工具' }, { card: true }));
  const usage = await toolUsage(ctx, listed.tools.map((tool) => tool.name), since, log);
  return box({ title, meta: `${listed.more ? `只列前 ${count(MAX_TOOLS)} 个工具` : `${count(listed.tools.length)} 个工具`}`, hint: '工具的说明由组件自己给出。次数是近 24 小时的，按工具名统计，同名的工具算在一起。' },
    rowList(listed.tools.map((tool) => foldedRow({ title: tool.name, facts: kindsOf(tool), time: usageText(usage, tool.name),
      more: html`<p>${tool.description === null ? '没有说明' : evidence(tool.description)}</p><p>${link('/console/records', '查看调用记录', { tool: tool.name, from: since })}</p>` })), { label: `${title}的工具`, lined: true, flush: true }), { flush: true });
}

const factValue = (value: HostedComponentFact['value']): unknown => (value === null ? '未知' : typeof value === 'number' ? count(value) : value);

async function componentPart(ctx: PageContext, row: ComponentRow, shared: { origin: string; since: string; log: (line: string) => void }): Promise<Html> {
  const title = row.title ?? `第 ${row.place} 个组件`;
  if (row.component === null) return box({ title, tail: chip('没有启动', 'fail') }, html`<p>Hub 的其余部分照常服务。${row.log === null ? '原因记在服务日志里。' : '服务日志里的原因：'}</p>${row.log === null ? '' : technical(techText(row.log), '查看原因')}`);
  const own = await readFacts(row.component, ctx.principal, shared.log);
  const about = box({ title: '关于这个组件', hint: '成员的客户端连接这个 Hub 时自己加上这个入口，不用手填。' }, html`${facts([...(own ?? []).map((fact) => [fact.label, factValue(fact.value)] as const), ['入口', html`<code>${componentEndpointPath(row.id!)}</code>`]])}${own === null ? html`<p class="${BASE.meta}">组件没有报告自己的情况，原因记在服务日志里。</p>` : ''}${technical(techText(`${row.id}\n${endpointOn(shared.origin, row.id!)}`), '查看编号')}`);
  return board(await toolsCard(ctx, row, title, shared.since, shared.log), [about]);
}

/** The page of the components of this Hub; the route answers a member as it answers any administrators' page. */
export async function componentsPage(ctx: PageContext, log: (line: string) => void): Promise<PageResult> {
  const rows = componentRows(ctx.deps);
  const now = ctx.deps.now?.() ?? new Date();
  const shared = { origin: originOf(ctx), since: new Date(now.getTime() - DAY_MS).toISOString(), log };
  const chrome = ctx.chrome('连接', { active: 'connections', hint: '组件和 Hub 一起运行，每个组件给客户端提供一组自己的工具。启动哪些组件由安装决定，这里不能开关。' });
  // The same strip as the connections page draws, the components being its last tab: the page is no end of the way.
  const tabs = adminConnectionTabs('components', { components: rows.length });
  const parts: Html[] = [];
  for (const row of rows) parts.push(await componentPart(ctx, row, shared));
  return { status: 200, body: page(chrome, pageLayout(html`<div class="hub-column" data-components>${tabs}${parts.length === 0 ? box(null, emptyBlock({ title: '这个 Hub 没有组件' }, { card: true })) : parts}</div>`, { inspector: null })) };
}
