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
import { code, emptyBlock, html, link, nameTables, page, table, type Html } from './html.ts';
import { DAY_MS } from './params.ts';
import { evidence, facts } from './presentation.ts';
import { box, chip, count } from './ui.ts';
import { adminConnectionTabs } from './connection-tabs.ts';
import { BASE } from 'circle-design/base';
import { SECTION_PARTS } from 'circle-design/components/section';

/** How long the page waits for one component to list its tools, how many tools of one component it lists, and how many call-log lines it counts for one tool. */
export const TOOLS_WAIT_MS = 5000;
export const MAX_TOOLS = 100;
export const USAGE_LINES = 500;
/** The longest description of a tool the page shows; what is longer ends in an ellipsis. */
const DESCRIPTION_CHARACTERS = 600;

/** The key of a tool's own declaration that its calls ask the person first (Circle's convention; MCP has no annotation for it). */
export const ASKS_FIRST = 'circle/requiresUserInteraction';

const UNKNOWN = html`<span class="${BASE.unknown}">未知</span>`;
const unknown = (why: string): Html => html`<span class="${BASE.unknown}" title="${why}">未知</span>`;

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

const kindCell = (tool: DeclaredTool): Html => {
  const kinds: Html[] = [];
  if (tool.readOnly === true) kinds.push(chip('只读', 'judgment'));
  else if (tool.readOnly === false) kinds.push(chip('会改动', 'incomplete'));
  if (tool.asksFirst) kinds.push(chip('先问使用者', 'judgment'));
  return kinds.length === 0 ? unknown('这个工具没有声明它只读还是会改动') : html`<span class="${BASE.actions}">${kinds.flatMap((kind, index) => (index === 0 ? [kind] : [' ', kind]))}</span>`;
};

const countCell = (usage: ToolUsage | undefined, of: (usage: ToolUsage) => number): number | string | Html => {
  if (usage === undefined) return UNKNOWN;
  const value = of(usage);
  return usage.partial ? `至少 ${count(value)}` : value;
};

/** The tools of one served component: what each says of itself and what kind it declares, and its calls of the last 24 hours. */
async function toolsSection(ctx: PageContext, row: ComponentRow, since: string, log: (line: string) => void): Promise<Html> {
  const title = row.title ?? row.component!.title;
  let listed: { tools: DeclaredTool[]; more: boolean };
  try {
    listed = await declaredTools(row.component!, ctx.principal);
  } catch (error) {
    log(`组件页没有读到组件「${row.component!.id}」的工具列表：${error instanceof Error ? error.name : 'Error'}`);
    return html`<h3 class="${SECTION_PARTS.label}">工具</h3><p class="${BASE.meta}">${UNKNOWN} 没有读到这个组件的工具列表，原因记在管理员日志里。</p>`;
  }
  const usage = listed.tools.length === 0 ? new Map<string, ToolUsage>() : await toolUsage(ctx, listed.tools.map((tool) => tool.name), since, log);
  const rows = listed.tools.map((tool) => [
    code(tool.name),
    tool.description === null ? UNKNOWN : evidence(tool.description),
    kindCell(tool),
    countCell(usage?.get(tool.name), (value) => value.calls),
    countCell(usage?.get(tool.name), (value) => value.failed),
    link('/console/records', html`打开记录<span class="${BASE.visuallyHidden}">：${tool.name}</span>`, { tool: tool.name, from: since }),
  ]);
  const shown = nameTables(table(['工具', '说明', '类别', '近 24 小时调用', uiLabelOf('call_result', 'error'), '调用记录'], rows, '这个组件没有声明工具'), `${title}${/[A-Za-z0-9]$/.test(title) ? ' ' : ''}的工具`);
  return html`<h3 class="${SECTION_PARTS.label}">工具</h3>
<p class="${BASE.meta}">这些工具只在这个组件的入口上提供，不在 Hub 自己的 /mcp 里。类别按工具自己的声明显示，没有声明的显示未知。次数来自调用日志，按工具名统计，日志里没有记组件，同名的工具算在一起；${uiLabelOf('call_result', 'error')}也含${uiLabelOf('call_result', 'transport_failure')}。${usage === null ? ' 调用日志暂时读不到，次数未知。' : ''}${listed.more ? ` 只列出前 ${MAX_TOOLS} 个。` : ''}</p>
${shown}`;
}

const factValue = (value: HostedComponentFact['value']): unknown => (value === null ? UNKNOWN : typeof value === 'number' ? count(value) : value);

/** What the component says of itself: its own facts as it gave them, or unknown when it could not say. */
function ownFactsSection(given: readonly HostedComponentFact[] | null): Html {
  if (given === null) return html`<h3 class="${SECTION_PARTS.label}">组件自己报告</h3><p class="${BASE.meta}">${UNKNOWN} 组件没有给出，原因记在管理员日志里。</p>`;
  return html`<h3 class="${SECTION_PARTS.label}">组件自己报告</h3>${given.length === 0 ? html`<p class="${BASE.meta}">组件没有报告什么。</p>` : facts(given.map((fact) => [fact.label, factValue(fact.value)] as const))}`;
}

async function componentBox(ctx: PageContext, row: ComponentRow, shared: { origin: string; since: string; log: (line: string) => void }): Promise<Html> {
  const heading = row.title ?? `第 ${row.place} 个托管组件`;
  const served = row.component !== null;
  const address = row.id === null
    ? unknown('没有启动，装配也没有给它登记编号')
    : html`${code(endpointOn(shared.origin, row.id))}<p class="${BASE.meta}">${served ? '成员的客户端连接这个 Hub 时自己加上这个入口，不用手填。地址按现在打开控制台用的地址写；成员用别的地址连接，入口就在那个地址后面。' : '这个组件没有启动，Hub 的发现文档里没有它，成员的客户端不会加上这个入口。'}</p>`;
  const state = served
    ? '在服务'
    : row.log === null
      ? `没有启动，Hub 的其余部分照常服务。原因记在管理员日志里，找带「第 ${row.place} 个托管组件没有启动」的那一行。`
      : html`没有启动，Hub 的其余部分照常服务。原因记在管理员日志里，那一行是：${code(row.log)}`;
  const own = served ? await readFacts(row.component!, ctx.principal, shared.log) : undefined;
  const body = html`<div class="hub-column">
${facts([['编号', row.id === null ? UNKNOWN : code(row.id)], ['入口地址', address], ['状态', state]], { wide: true })}
${own === undefined ? '' : ownFactsSection(own)}
${served ? await toolsSection(ctx, row, shared.since, shared.log) : ''}
</div>`;
  return box({ title: heading, tail: served ? chip('在服务', 'pass') : chip('没有启动', 'fail') }, body);
}

/** The page of the components of this Hub; the route answers a member as it answers any administrators' page. */
export async function componentsPage(ctx: PageContext, log: (line: string) => void): Promise<PageResult> {
  const rows = componentRows(ctx.deps);
  const now = ctx.deps.now?.() ?? new Date();
  const shared = { origin: originOf(ctx), since: new Date(now.getTime() - DAY_MS).toISOString(), log };
  const servedCount = rows.filter((row) => row.component !== null).length;
  const facts = rows.length === 0 ? undefined : [`共 ${count(rows.length)} 个`, `${count(servedCount)} 个在服务`, ...(servedCount < rows.length ? [`${count(rows.length - servedCount)} 个没有启动`] : [])];
  const chrome = ctx.chrome('组件', {
    active: 'connections',
    hint: 'Hub 在自己的进程里托管的组件，每个是一个标准 MCP 服务器，有自己的一组工具，不在 Hub 自己的 /mcp 里。这一页只读：随 Hub 启动哪些组件由装配决定，这里不能开关。',
    ...(facts === undefined ? {} : { facts }),
  });
  // The same strip as the connections page draws, the components being its last tab: the page is no end of the way.
  const tabs = adminConnectionTabs('components', { components: rows.length });
  if (rows.length === 0) {
    return { status: 200, body: page(chrome, html`${tabs}${emptyBlock({ title: '这个 Hub 没有托管组件', text: '装好的 Hub 随它启动哪些组件由装配决定；有组件时列在这里，这一页只读。' })}`) };
  }
  const boxes: Html[] = [];
  for (const row of rows) boxes.push(await componentBox(ctx, row, shared));
  return { status: 200, body: page(chrome, html`<div class="hub-column" data-components>${tabs}${boxes}</div>`) };
}
