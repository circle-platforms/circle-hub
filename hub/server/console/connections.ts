import {actionLink,confirmation,evidence,facts,field,formDialog,panel as card,technical,technicalCode} from './presentation.ts';
// 连接 (the design canvas's Connections board): the Circles connected with a token, the business systems the Hub reads
import { axisUiLabel, isEnvironment, uiLabelOf, type EnvironmentState } from '../../../contracts/generated/vocabulary.ts';
import type { TokenInfo } from '../../records/api.ts';
import type { ExecutorView } from '../api.ts';
import type { ResourceListing } from '../../ports.ts';
import { commands } from './commands.ts';
import { connectedClients, connectionText, clientLabel, nameOrigin, ownDisconnect, type ConnectedClient } from './circles.ts';
import {tokensForMembers} from './member-reads.ts';
import { asChild, code, emptyAction, emptyBlock, fromDesign, html, link, liveModule, page, pageLayout, href, type Html } from './html.ts';
import { hereOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { readsText, systemReads } from './trial.ts';
import { packPath, packPurpose } from './pack-display.ts';
import { loadReadinessReports, readinessExecutor, readinessUnknownNotice } from './environment-readiness.ts';
import { board, box, button, chip, commandLink, commandModal, differ, duration, listTable, rowList, when, type CommandDialog, type DotState, type Tone } from './ui.ts';
import { checkbox, count, errorLine, fieldGrid, postForm, segments, selectControl } from './components.ts';
import { byId, shownVersion, teamWorkflowTitles } from './pack-listing.ts';
import { componentRows } from './components-page.ts';
import { packWarrant } from '../../dispatch/api.ts';
import { adminConnectionTabs, CONNECTION_TABS, CONNECTION_TAB_LABEL, type ConnectionTab } from './connection-tabs.ts';
import { connectionsPath, executorDefinitionPath, operationsPackPath } from './routes.ts';
import { BASE } from 'circle-design/base';
import { btnClass } from 'circle-design/components/button';
import { INSPECTOR_PARTS, inspectorHead } from 'circle-design/components/inspector';

export type Circle = ConnectedClient;

export async function circlesOf(ctx: PageContext): Promise<Circle[]> {
  const users = ctx.admin ? await ctx.deps.records.principals.list() : [{ id: ctx.principal.id, name: ctx.principal.name, disabled: false }];
  const enabled=users.filter(user=>!user.disabled),principals=ctx.deps.records.principals;
  const tokens=await tokensForMembers(principals,enabled.map(user=>user.id));
  const rows: { token: TokenInfo; owner: string }[] = [];
  for (const user of users) {
    if (user.disabled) continue;
    for (const token of tokens.get(user.id)??[]) if (token.revoked_at === null) rows.push({ owner: user.name, token });
  }
  const out = await connectedClients(ctx.deps.records, rows);
  return out.sort((a, b) => (b.token.last_used_at ?? '').localeCompare(a.token.last_used_at ?? ''));
}

/** The columns of a connected-client list, shared by 连接 and 设置. */
export const CLIENT_COLUMNS = ['客户端', '用户', '连接方式', '最近使用'] as const;
export const noClients = (admin: boolean) => ({ title: '还没有连接过的客户端', text: '客户端连接这个 Hub 后列在这里。', action: admin ? emptyAction('/console/team', '打开团队') : emptyAction('/console/settings?tab=clients#mine', '查看连接配置') });
/** One connection in the detail column: what it reported and how it connected; where the name came from only in the details. */
export function clientInspector(item: ConnectedClient): Html {
  return html`${fromDesign(inspectorHead({kind:'客户端',title:asChild(evidence(item.name)),facts:asChild(html`${item.owner}`)}))}${facts([...(item.version ? [['版本', evidence(item.version)] as [string, unknown]] : []), ['连接方式', connectionText(item)], ['最近使用', item.token.last_used_at===null?'还没有用过':when(item.token.last_used_at)]])}${technical(facts([['名称来源', nameOrigin(item)], ['令牌', code(item.token.id)], ...(item.connection.kind === 'oauth' ? [['已登记的客户端', code(item.connection.client)] as [string, unknown]] : [])]))}`;
}

const shortJob = (job: string): string => job.slice(0, 12);

export type HeldOccupancy = {
  key: string;
  environment: string;
  since: string;
  holderId: string;
  holderName: string;
};

export async function heldOccupancyForEnvironment(
  ctx: PageContext,
  view: ExecutorView,
  holderIds: ReadonlySet<string>,
): Promise<HeldOccupancy[] | null> {
  const leases = ctx.deps.leases;
  if (leases === undefined) return null;
  const declared = new Set(view.resources);
  if (declared.size === 0 || holderIds.size === 0) return [];
  try {
    const { entries } = await leases.view('', true);
    const matched = entries.filter(
      (entry) => declared.has(entry.key) && entry.user !== undefined && holderIds.has(entry.user),
    );
    return (await Promise.all(matched.map(async (entry) => {
      const holderId = entry.user!, name = await ctx.userName(holderId);
      return { key: entry.key, environment: view.target, since: entry.since, holderId, holderName: name !== '' && name !== holderId ? name : '账户' };
    }))).sort(
      (a, b) => a.since.localeCompare(b.since) || a.holderName.localeCompare(b.holderName, 'zh-CN') || a.key.localeCompare(b.key),
    );
  } catch {
    return null;
  }
}

export function unassignOccupancyFields(occupancy: HeldOccupancy[] | null): Html {
  if (occupancy === null) {
    return html`<p class="${BASE.meta}" data-unassign-occupancy="unknown">当前占用暂不可读；收回后预订仍留在持有人名下，可稍后用 circle-hub lease release 强制释放。</p>`;
  }
  if (occupancy.length === 0) {
    return html`<p class="${BASE.meta}" data-unassign-occupancy="none">没有读到这个账户或团队成员在这个测试环境上的预订。</p>`;
  }
  return html`<div data-unassign-occupancy="held"><p>下列测试环境仍被占用；勾选后在收回分配时一并强制释放（本地释放不证明远端已停）。</p>${fieldGrid(occupancy.map((row) => checkbox({ name: 'force_release', value: row.key, label: html`测试环境“${row.environment}”· ${row.holderName} · 自 ${when(row.since)}`, wide: true })))}</div>`;
}

export type EnvironmentLastCheck = {
  at: string;
  items: Array<{ name: string; ok: boolean | null; detail?: string; next_action?: string }>;
};

export function environmentLastCheck(view: ExecutorView): EnvironmentLastCheck | null | undefined {
  const state = view.state as (NonNullable<ExecutorView['state']> & { last_check?: EnvironmentLastCheck | null }) | undefined;
  if (state === undefined || !('last_check' in state)) return undefined;
  return state.last_check ?? null;
}

function checkPresentation(check: EnvironmentLastCheck): { text: string; tone: Tone } {
  if (check.items.some(item => item.ok === false)) return { text: '错误', tone: 'fail' };
  if (check.items.some(item => item.ok === null)) return { text: '未知', tone: 'unknown' };
  return { text: '已确认', tone: 'pass' };
}

export function environmentCheckCell(view: ExecutorView): Html {
  const check = environmentLastCheck(view);
  if (check === undefined) return html`<span class="${BASE.meta}">尚无检查</span>`;
  if (check === null) return html`<span class="${BASE.unknown}">未知</span>`;
  const { text, tone } = checkPresentation(check);
  const failed = check.items.filter((item) => item.ok === false).length;
  const note = failed > 0 ? `${failed} 项错误` : check.items.some((item) => item.ok === null) ? '含未知项' : '各项正确';
  return html`${when(check.at)}<div class="${BASE.meta}">${chip(text, tone)} · ${note}</div>`;
}

export function environmentCheckFacts(view: ExecutorView): Array<[string, unknown]> {
  const check = environmentLastCheck(view);
  if (check === undefined) return [['最近检查', '尚无检查']];
  if (check === null) return [['最近检查', html`<span class="${BASE.unknown}">未知</span>`]];
  const { text, tone } = checkPresentation(check);
  const rows: Array<[string, unknown]> = [
    ['最近检查', html`${when(check.at)} ${chip(text, tone)}`],
  ];
  for (const item of check.items) {
    const status = item.ok === true ? '已确认' : item.ok === false ? '错误' : '未知';
    const detail = [item.detail, item.next_action].filter(Boolean).join('；');
    rows.push([item.name, detail ? html`${status}<div class="${BASE.meta}">${detail}</div>` : status]);
  }
  return rows;
}

/**
 * A runtime environment's state on the page, from the facts the dispatch journal establishes (ExecutorView.state):
 * 已停用 when disabled; 未知 when its occupancy could not be read; 已冻结 when a job holding it waits for a disposition of
 * an unconfirmed result, or a job left it unrestored (an open bed hold); 使用中 when a job holds it; 可用 otherwise.
 * `detail` says why, one line each.
 */
export function environmentState(view: ExecutorView): { code: EnvironmentState; text: string; tone: Tone; dot: DotState; detail: string[] } {
  const as = (code: EnvironmentState, tone: Tone, dot: DotState, detail: string[]) => ({ code, text: uiLabelOf('environment_state', code), tone, dot, detail });
  const state = view.state;
  if (!view.enabled) {
    const waiting = state?.holding?.filter((job) => job.frozen).length ?? 0;
    return as('deactivated', 'unchecked', 'idle', waiting > 0 ? [`仍有 ${waiting} 次执行的结果未确认，等待处置中`] : []);
  }
  if (state === undefined || !state.known.occupancy || state.holding === null) {
    return as('unknown', 'unknown', 'unknown', state !== undefined && state.missing.length > 0 ? [...state.missing] : ['占用与冻结状态暂不可读']);
  }
  const frozen = state.holding.filter((job) => job.frozen);
  const detail: string[] = [];
  for (const job of frozen) detail.push(`执行 ${shortJob(job.job)} 的结果未确认，等待处置中`);
  if (state.bed_hold !== null) detail.push(`执行 ${shortJob(state.bed_hold.job)} 结束后测试环境未恢复（${state.bed_hold.bed}），等待管理员确认中`);
  if (frozen.length > 0 || state.bed_hold !== null) return as('frozen', 'fail', 'down', detail);
  if (state.holding.length > 0) return as('in_use', 'judgment', 'info', state.holding.map((job) => `执行 ${shortJob(job.job)}（${axisUiLabel('effect_outcome')}：${uiLabelOf('effect_outcome', job.outcome)}）`));
  return as('available', 'pass', 'ok', []);
}

/** Addresses allowed in plaintext that are not among the system's own addresses, where each is already marked. */
const plaintextElsewhere=(resource:ResourceListing):string[]=>(resource.allow_plaintext??[]).filter(origin=>!Object.values(resource.origins??{}).includes(origin));

function systemState(resource: ResourceListing): { text: string; tone: Tone; dot: DotState } {
  if (resource.binding_error !== undefined) return { text: '配置有误', tone: 'fail', dot: 'down' };
  return resource.enabled ? { text: '启用', tone: 'pass', dot: 'ok' } : { text: '已停用', tone: 'unchecked', dot: 'idle' };
}

const bySlot = ([a]: readonly [string, string], [b]: readonly [string, string]): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * What the registration of an executor says for the repair of a verification that is refused: the named documents it declares
 * for the workflow's input slots and the verification function it names. A view that carries neither says 未知.
 */
export function executorRegistrationFacts(view: ExecutorView): Array<[string, unknown]> {
  const documents = view.documents === undefined
    ? html`<span class="${BASE.unknown}">未知</span>`
    : Object.keys(view.documents).length === 0
      ? '没有登记'
      : html`${Object.entries(view.documents).sort(bySlot).map(([slot, name]) => html`<div>${slot}：${evidence(name)}</div>`)}`;
  const warrant = view.warrant === undefined ? html`<span class="${BASE.unknown}">未知</span>` : view.warrant === null ? '没有指定' : code(view.warrant);
  return [['输入槽文档', documents], ['指定的核验函数', warrant]];
}

/** What an administrator does with one executor, each in a dialog of its own that a button of the pane opens. */
async function executorDialogs(ctx: PageContext, view: ExecutorView, same: readonly ExecutorView[]): Promise<{ actions: Html[]; dialogs: Html[] }> {
  const csrf = ctx.csrf ?? '', stay = hereOf(ctx), executor = html`<input type="hidden" name="executor" value="${view.id}">`;
  const teams = (await ctx.deps.records.teams?.list(ctx.principal) ?? []).filter((row) => row.id !== 'team' && row.deleted_at === null);
  const users = (await ctx.deps.records.principals.list()).filter((row) => !row.disabled && !row.deleted_at);
  const choice = (name: string, label: string, rows: readonly { id: string; name: string }[]): Html | '' => rows.length === 0 ? '' : field(label, selectControl(name, rows.map(({ id, name: text }) => ({ value: id, label: text })), { value: '', label: '（不选）' }));
  const lines = Object.entries(view.documents ?? {}).sort(bySlot).map(([slot, name]) => `${slot}=${name}`).join('\n');
  return {
    actions: [
      actionLink('#executor-assign', '分配…'),
      actionLink('#executor-documents', '更改输入文档…'),
      actionLink('#executor-update', '更新定义…'),
      ...(view.enabled ? [actionLink('#executor-disable', '停用…', 'danger')] : []),
    ],
    dialogs: [
      // Every executor of one environment is given together, unless one is unticked: a member books an environment, not an executor.
      formDialog('executor-assign', `分配 ${view.target}`, { action: '/console/admin/do/executor-assign', csrf, stay, submit: '分配', text: '分配后，用户的“我能做的事”列出这个测试环境；谁能预订和测试执行由工作流的规则决定。团队和用户选一个。',
        fields: html`${same.length < 2 ? html`<input type="hidden" name="executors" value="${view.id}">` : same.map((row, index) => checkbox({ name: 'executors', value: row.id, checked: true, label: `执行器 ${index + 1}`, hint: row.enabled ? undefined : '已停用' }))}${choice('team', '团队', teams)}${choice('user', '用户', users)}` }),
      formDialog('executor-documents', '更改输入文档', { action: '/console/admin/do/executor-documents', csrf, stay, submit: '更改', text: '只改写在这里的输入，其余的不动。',
        fields: html`${executor}${field('输入文档', html`<textarea name="documents" rows="3" autocomplete="off">${lines}</textarea>`, '每行写成 输入=文档名')}${field('去掉的输入', html`<textarea name="remove" rows="2" autocomplete="off"></textarea>`, '每行一个')}` }),
      formDialog('executor-update', `更新 ${view.target} 的定义`, { action: '/console/admin/do/executor-update', csrf, stay, multipart: true, submit: '更新', text: html`上传改好的整份定义。现在的定义可以先${link(executorDefinitionPath(), '下载', { executor: view.id })}；定义里的凭据只是密钥的名字，没有密钥的值。`,
        fields: html`${executor}${field('定义文件', html`<input type="file" name="archive" accept=".json,application/json" required>`)}` }),
      ...(view.enabled ? [confirmation('executor-disable', `停用 ${view.target}`, html`<p>停用后不再向它发起执行；已发出的执行照旧查询和处置。</p>`, postForm({ action: '/console/admin/do/executor-disable', csrf, stay, fields: executor, submit: '停用', danger: true }), { tone: 'danger' })] : []),
    ],
  };
}

function executorsByTarget(executors: readonly ExecutorView[]): Array<{ target: string; rows: ExecutorView[] }> {
  const order: string[] = [];
  const map = new Map<string, ExecutorView[]>();
  for (const row of executors) {
    const list = map.get(row.target);
    if (list === undefined) {
      order.push(row.target);
      map.set(row.target, [row]);
    } else {
      list.push(row);
    }
  }
  return order.map((target) => ({ target, rows: map.get(target)! }));
}

/** Registering an environment: its list of devices as a document, and the executor that runs on it. */
const registerDialogs = (csrf: string, stay: string): Html => html`${formDialog('register-environment', '登记测试环境', { action: '/console/admin/do/executor-add', csrf, stay, multipart: true, submit: '登记', text: '上传执行器的定义。已经登记过的环境，在它的详情里更新定义，不要再登记一次。', fields: field('定义文件', html`<input type="file" name="archive" accept=".json,application/json" required>`, '执行器的 JSON 定义；密钥另在设置的凭据里保存') })}${formDialog('register-inventory', '登记环境清单', { action: '/console/admin/do/doc-put', csrf, stay, multipart: true, submit: '登记', text: '上传环境里有哪些设备的清单；名称相同就更新那一份。', fields: html`${field('名称', html`<input name="name" value="bed-topology" required>`)}${field('清单文件', html`<input type="file" name="archive" accept=".json,application/json" required>`)}` })}`;

export async function resourceAudienceText(ctx: PageContext, resourceId: string): Promise<string> {
  if (!ctx.admin) return '未知';
  const of = await ctx.deps.records.authorizations.teamsOf(ctx.principal, 'resource', resourceId);
  const parts: string[] = [];
  if (of.all) parts.push('全体');
  for (const team of of.teams) parts.push(`团队 ${team.name}`);
  return parts.length > 0 ? parts.join('、') : '尚未分配';
}

/** The lists of what is connected, one a tab; the one selected opens in the detail column. */
export async function connectionsPage(ctx: PageContext): Promise<PageResult> {
  const circles = await circlesOf(ctx), resources = ctx.admin ? await ctx.deps.resources.list(ctx.principal) : [];
  const systemId = ctx.url.searchParams.get('system'), circleId = ctx.url.searchParams.get('circle'), environmentId = ctx.url.searchParams.get('environment'), asked = ctx.url.searchParams.get('tab');
  // The registry of environments (each executor's state and its calls of a day) and the readiness reports are read only for
  // the tab that shows them: read for every tab, they made each of the other lists wait for them.
  const environmentsShown = environmentId !== null || asked === 'environments';
  let executors: ExecutorView[] | null = null, executorsFailed = false;
  if (environmentsShown && ctx.admin && ctx.deps.dispatch) { try { executors = await ctx.deps.dispatch.executors(ctx.principal); } catch { executorsFailed = true; } }
  const system = resources.find((resource) => resource.id === systemId), circle = circles.find((one) => one.token.id === circleId), environment = executors?.find((executor) => executor.id === environmentId);
  if ([systemId, circleId, environmentId].filter(Boolean).length > 1 || systemId && !system || circleId && !circle || environmentId && !environment) return neutralPage(ctx);
  const tab: ConnectionTab = !ctx.admin ? (asked === 'environments' ? 'environments' : 'clients') : system ? 'systems' : circle ? 'clients' : environment ? 'environments' : CONNECTION_TABS.find((key) => key === asked) ?? 'systems';
  const part = tab === 'clients' ? clientsPart(ctx, circles, circle) : tab === 'systems' ? await systemsPart(ctx, resources, system) : ctx.admin ? await environmentsPart(ctx, executors, executorsFailed, environment) : await memberEnvironments(ctx);
  const counts = { systems: resources.length, clients: circles.length, ...(part.count === undefined ? {} : { [tab]: part.count }) };
  const tabs = liveModule('connections', ctx.admin ? ['member.connected', 'system.added', 'system.status', 'environment.status'] : ['member.connected', 'environment.status'],
    ctx.admin ? adminConnectionTabs(tab, { ...counts, components: componentRows(ctx.deps).length })
      : segments('连接内容', (['clients', 'environments'] as const).map((key) => ({ href: href(connectionsPath(), key === 'clients' ? {} : { tab: key }), label: CONNECTION_TAB_LABEL[key], count: counts[key as keyof typeof counts], current: key === tab })), 'data-connection-tabs'));
  const body = html`<div class="hub-column" data-connections>${tabs}<div data-connection-tab="${tab}">${part.list}</div>${part.dialogs ?? ''}</div>`;
  return {
    status: 200,
    body: page(ctx.chrome('连接', { active: 'connections', hint: part.hint, ...(part.actions === undefined ? {} : { actions: part.actions }) }), pageLayout(body, {
      inspector: part.pane === undefined ? null : liveModule('connection-inspector', ['member.connected', 'system.added', 'system.status', 'environment.status'], html`<div class="hub-stack" data-inspector-content>${part.pane}</div>`),
      detail: part.pane !== undefined, back: { href: href(connectionsPath(), tab === 'systems' || !ctx.admin && tab === 'clients' ? {} : { tab }), label: '返回列表' },
    })),
  };
}

/** What one tab puts on the page: its list, the pane of the selected row with the dialogs it opens, and the dialogs of the page's own buttons. */
interface ConnectionPart { list: Html; hint: string; pane?: Html; dialogs?: Html; actions?: Html; count?: number }

const footer = (...actions: readonly unknown[]): Html => html`<footer class="${INSPECTOR_PARTS.foot}">${actions}</footer>`;

function clientsPart(ctx: PageContext, circles: readonly Circle[], circle: Circle | undefined): ConnectionPart {
  const list = circles.length === 0 ? box(null, emptyBlock(noClients(ctx.admin), { card: true })) : box(null, listTable(circles, [
    { head: CLIENT_COLUMNS[0], min: 'sm', cell: (item) => html`<a href="${href(connectionsPath(), { circle: item.token.id })}">${clientLabel(item)}</a>` },
    { head: CLIENT_COLUMNS[1], nowrap: true, cell: (item) => item.owner, skip: !ctx.admin },
    { head: CLIENT_COLUMNS[2], cell: connectionText },
    { head: CLIENT_COLUMNS[3], nowrap: true, cell: (item) => item.token.last_used_at === null ? '还没有用过' : when(item.token.last_used_at) },
  ], { to: (item) => href(connectionsPath(), { circle: item.token.id }), selected: circles.findIndex((item) => item.token.id === circle?.token.id) }), { flush: true });
  const revoke = circle && ctx.admin ? commands.tokenRevoke(circle.token, circle.owner) : null;
  return {
    list: liveModule('circles', ['member.connected'], list),
    hint: '客户端的名称和版本由它自己报告。最近使用是它最后一次带着凭据来访的时间，不表示现在在线。',
    ...(circle === undefined ? {} : { pane: html`${clientInspector(circle)}${footer(revoke === null ? ownDisconnect(circle) : commandLink(revoke, '断开…', btnClass({ variant: 'danger' })))}${revoke === null ? '' : commandModal(revoke)}` }),
  };
}

async function systemsPart(ctx: PageContext, resources: readonly ResourceListing[], system: ResourceListing | undefined): Promise<ConnectionPart> {
  const listings = await ctx.deps.packs.list(ctx.principal), access = [...byId(listings).values()].map(shownVersion).filter((pack) => pack.kind === 'system');
  // A system names the access it was configured from by that access's title; its identifier stays in the pane's technical details.
  const typeOf = (resource: ResourceListing): string => access.find((pack) => pack.id === resource.system_pack.split('@')[0])?.title ?? '未找到';
  const [reads, audiences] = await Promise.all([systemReads(ctx, resources.map((resource) => resource.id)), Promise.all(resources.map(async (resource) => [resource.id, await resourceAudienceText(ctx, resource.id)] as const))]);
  const audienceOf = new Map(audiences), environmentOf = (resource: ResourceListing): string => isEnvironment(resource.environment) ? uiLabelOf('environment', resource.environment) : resource.environment;
  const readOf = (resource: ResourceListing): string => { const stats = reads === null ? null : reads.get(resource.id); return stats?.reads === 0 ? '' : readsText(stats); };
  const to = (resource: ResourceListing): string => href(connectionsPath(), { system: resource.id });
  const table = resources.length === 0 ? box(null, emptyBlock({ title: '还没有接入业务系统', text: '接入后，Hub 只读取它的内容；任务里的读取显示在各任务的过程里。', action: emptyAction('/console/operations/system', '接入业务系统') }, { card: true })) : box(null, listTable(resources, [
    { head: '系统', min: 'sm', cell: (resource) => html`<a href="${to(resource)}">${resource.name}</a>${typeOf(resource) === resource.name ? '' : html`<p class="${BASE.meta}">${typeOf(resource)}</p>`}` },
    { head: '环境', nowrap: true, cell: environmentOf, skip: !differ(resources, environmentOf) },
    { head: '谁能用', cell: (resource) => audienceOf.get(resource.id) ?? '未知' },
    { head: '近 24 小时读取', nowrap: true, cell: readOf, skip: resources.every((resource) => readOf(resource) === '') },
    { head: '状态', nowrap: true, cell: (resource) => { const state = systemState(resource); return chip(state.text, state.tone); } },
  ], { to, selected: resources.findIndex((resource) => resource.id === system?.id) }), { flush: true });
  const types = box({ title: uiLabelOf('pack_kind', 'system'), meta: `${count(access.length)} 个`, hint: packPurpose('system') }, access.length === 0 ? html`<p>还没有发布。</p>` : rowList(access.map((pack) => {
    const used = resources.filter((resource) => resource.system_pack.split('@')[0] === pack.id);
    return { title: pack.title, href: packPath(pack), facts: [used.length === 0 ? '没有系统在用' : used.map((resource) => resource.name).join('、')] };
  }), { label: uiLabelOf('pack_kind', 'system'), lined: true, flush: true }), { flush: access.length > 0, foot: link(operationsPackPath(), `发布${uiLabelOf('pack_kind', 'system')}`, { kind: 'system' }) });
  const part: ConnectionPart = {
    list: liveModule('systems', ['system.added', 'system.status'], board(table, system === undefined ? [types] : [])),
    hint: 'Hub 只读取业务系统，不修改它们的数据。读取的耗时是已完成读取的中位数。',
    actions: button('/console/operations/system', '接入业务系统', { primary: true, icon: 'plus' }),
  };
  if (system === undefined) return part;
  const toggle = commands.resourceToggle(system), relogin = commands.resourceResetLogin(system), state = systemState(system);
  const addresses = Object.entries(system.origins ?? {}).map(([role, origin]) => html`<div>${role}：${origin}${system.allow_plaintext?.includes(origin) ? html` <span class="${BASE.meta}">不加密</span>` : ''}</div>`);
  return {
    ...part,
    pane: html`${fromDesign(inspectorHead({ kind: '业务系统', state: asChild(chip(state.text, state.tone)), title: system.name, facts: asChild(html`${typeOf(system)} · ${environmentOf(system)}`) }))}
${system.binding_error ? errorLine(html`${system.binding_error.message}；${system.binding_error.fix}`) : ''}
${facts([['谁能用', audienceOf.get(system.id) ?? '未知'], ['访问地址', html`${addresses.length === 0 ? '没有配置' : addresses}${plaintextElsewhere(system).length === 0 ? '' : html`<div class="${BASE.meta}">还允许不加密访问：${plaintextElsewhere(system).join('、')}</div>`}`], ['近 24 小时', reads === null ? '暂不可用' : readsText(reads.get(system.id), '')]])}
${technical(html`${code(system.id)} ${code(system.system_pack)}`)}
${footer(commandLink(toggle, system.enabled ? '停用…' : '启用…', btnClass({ variant: system.enabled ? 'danger' : 'secondary' })), commandLink(relogin, '重新认证…'))}${commandModal(toggle)}${commandModal(relogin)}`,
  };
}

const ENVIRONMENTS_HINT = '测试环境是工作流测试执行的地方。就绪检查只读本地的登记和记录，不连接设备，不代表可以测试执行。';

/** The environments an administrator registered, a row for each executor; everything about one opens in the pane. */
async function environmentsPart(ctx: PageContext, executors: readonly ExecutorView[] | null, failed: boolean, environment: ExecutorView | undefined): Promise<ConnectionPart> {
  const csrf = ctx.csrf ?? '', actions = html`${actionLink('#register-inventory', '登记环境清单…')}${actionLink('#register-environment', '登记测试环境…', 'primary')}`;
  if (executors === null) return { list: box(null, emptyBlock({ title: failed ? '测试环境暂时读不出' : '这个 Hub 没有接入测试环境', text: failed ? '刷新页面再读；仍读不出时查看服务日志。' : '测试环境由装配决定是否启用。' }, { card: true })), hint: ENVIRONMENTS_HINT };
  const dialogs = registerDialogs(csrf, hereOf(ctx));
  if (executors.length === 0) return { list: box(null, emptyBlock({ title: '还没有测试环境', text: '登记后列在这里。' }, { card: true })), hint: ENVIRONMENTS_HINT, actions, dialogs, count: 0 };
  const ordered = executorsByTarget(executors).flatMap(({ rows }) => rows), titles = teamWorkflowTitles(await ctx.deps.packs.list(ctx.principal));
  // Two executors of one environment differ in the workflow whose verification they run: the row names it.
  const usedBy = (executor: ExecutorView): string => titles.get(packWarrant(executor.warrant)?.pack ?? '') ?? '';
  const to = (executor: ExecutorView): string => href(connectionsPath(), { environment: executor.id });
  const lastRun = (executor: ExecutorView): unknown => { const latest = executor.state?.latest; return !executor.state?.known.latest ? '未知' : !latest ? '' : html`${when(latest.at)} · ${uiLabelOf('effect_outcome', latest.outcome)}`; };
  const list = box(null, listTable(ordered, [
    { head: '测试环境', min: 'sm', cell: (executor) => html`<a href="${to(executor)}">${executor.target}</a>` },
    { head: '用在', cell: usedBy, skip: ordered.every((executor) => usedBy(executor) === '') },
    { head: '最近检查', nowrap: true, cell: environmentCheckCell, skip: ordered.every((executor) => environmentLastCheck(executor) === undefined) },
    { head: '最近执行', nowrap: true, cell: lastRun, skip: ordered.every((executor) => lastRun(executor) === '') },
    { head: '状态', nowrap: true, cell: (executor) => { const state = environmentState(executor); return chip(state.text, state.tone); } },
  ], { to, selected: ordered.findIndex((executor) => executor.id === environment?.id) }), { flush: true });
  const part: ConnectionPart = { list: liveModule('environments', ['environment.status'], list), hint: ENVIRONMENTS_HINT, actions, dialogs, count: new Set(ordered.map(({ target }) => target)).size };
  return environment === undefined ? part : { ...part, ...await environmentPane(ctx, environment, ordered.filter(({ target }) => target === environment.target), usedBy(environment)) };
}

async function environmentPane(ctx: PageContext, environment: ExecutorView, same: readonly ExecutorView[], used: string): Promise<{ pane: Html }> {
  const state = environmentState(environment), calls = environment.calls_24h, { actions, dialogs } = await executorDialogs(ctx, environment, same), moves: Html[] = [], models: CommandDialog[] = [];
  if (environment.state?.bed_hold) { const clear = commands.bedHoldClear(environment); models.push(clear); moves.push(commandLink(clear, '确认已恢复…')); }
  const frozen = environment.state?.holding?.find((job) => job.frozen);
  if (frozen) { const dispose = commands.jobDispose(frozen.job); models.push(dispose); moves.push(commandLink(dispose, '处置执行结果…', btnClass({ variant: 'danger' }))); if (frozen.run) moves.push(link('/console/runs/' + frozen.run, '查看任务')); }
  let gateway = environment.endpoint;
  try { gateway = new URL(gateway).origin; } catch { /* shown as registered */ }
  const report = ctx.deps.dispatch?.readiness === undefined ? null : await ctx.deps.dispatch.readiness(ctx.principal, environment.target).catch(() => null), ready = report?.executors.find(({ executor }) => executor === environment.id);
  const latency = !calls ? '暂不可用' : calls.calls === 0 && !calls.partial ? '没有调用' : `${calls.partial ? '至少 ' : ''}${count(calls.calls)} 次 · 中位 ${calls.median_ms === null ? '未知' : duration(calls.median_ms)} · 最慢 ${calls.slowest_ms === null ? '未知' : duration(calls.slowest_ms)}`;
  return {
    pane: html`${fromDesign(inspectorHead({ kind: '测试环境', state: asChild(chip(state.text, state.tone)), title: environment.target, ...(used === '' ? {} : { facts: `用在 ${used}` }) }))}
${state.detail.map((line) => html`<p>${line}</p>`)}${moves.length === 0 ? '' : html`<div class="${BASE.actions}">${moves}</div>`}
${facts([...environmentCheckFacts(environment), ['设备', `${count(environment.resources.length)} 台`], ['网关', gateway], ['近 24 小时', latency], ...executorRegistrationFacts(environment)])}
<div data-environment-readiness>${card({ title: '就绪检查', ...(report === null ? {} : { meta: when(report.observed_at) }), label: true }, ready === undefined ? readinessUnknownNotice(report?.missing_fact, report?.next_action) : readinessExecutor({ ...ready, executor: undefined }))}</div>
${technicalCode(environment.id)}
${footer(actions)}${dialogs}${models.map(commandModal)}`,
  };
}

/** What a member sees of the environments given to him: the readiness of each, read-only. */
async function memberEnvironments(ctx: PageContext): Promise<ConnectionPart> {
  const targets = await ctx.deps.memberCapabilities(ctx.principal).then((capabilities) => [...new Set(capabilities.environments.map((item) => item.name))].sort((a, b) => a.localeCompare(b, 'zh-CN')), () => []);
  const cards = await loadReadinessReports(ctx.deps.dispatch?.readiness, ctx.principal, targets);
  return { count: targets.length, hint: ENVIRONMENTS_HINT, list: liveModule('environments', ['environment.status'], html`<div class="hub-column" data-environment-readiness>${cards.length === 0 ? box(null, emptyBlock({ title: '还没有可用的测试环境', text: '管理员分配后列在这里。' }, { card: true })) : cards.map(({ body }) => body)}</div>`) };
}
