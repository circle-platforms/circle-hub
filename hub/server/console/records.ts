import {dailyCurve,parts,viewSwitch} from './charts.ts';
import {facts,panel as card,technical,techText} from './presentation.ts';
// 记录: the append-only call log with its filters, beside it how many calls there were, how they went and who made them; the
// changes of what is shared; and, for administrators, the trials of business systems. Administrators see every call with the
// admin notes; a member sees their own calls only (the call log answers so itself). /console/admin/calls is the
// administrators' path of the same page (decision 122).
import { CALL_RESULT, uiLabelOf, type CallResult } from '../../../contracts/generated/vocabulary.ts';
import { TOOLS } from '../../../contracts/src/tools.ts';
import { TRIAL_REPORT_SCHEMA, TrialRecord } from '../../connectors/api.ts';
import type { CallLogLine, Page } from '../../records/api.ts';
import { asChild, code, emptyBlock, fromDesign, href, html, link, page, pageLayout, pre, table, type Html } from './html.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { callTable, names } from './pages.ts';
import { byId, shownVersion } from './pack-listing.ts';
import { TOOL_LABELS, callName } from './tasks.ts';
import { DAY_MS, SHA256, param } from './params.ts';
import { queryCallLog, resolveCallLogFilters } from './record-reads.ts';
import { errorLine, filterField, filterForm, nextPage, segments, selectControl, toolbar } from './components.ts';
import { dateRangeFields } from 'circle-design/components/date-range';
import { BASE } from 'circle-design/base';
import { inspectorHead } from 'circle-design/components/inspector';
import { board, box, chip, count, duration, foldedRow, rowList, when } from './ui.ts';
import { spaceRecords } from './space-records.ts';

/** The trials of business systems (尝试读取), administrators only: which access was tried, how the login went and what each interface answered. */
async function trials(ctx: PageContext, path: string, user: string | undefined, from: string | undefined, to: string | undefined): Promise<Html> {
  if (!ctx.admin) return html``;
  const found = user === '' ? { items: [], next: null } : await ctx.deps.records.store.find({
    kind: 'action', key: user === undefined ? 'action.kind' : 'action.user', value: user ?? 'trial',
    newestFirst: true, limit: 100, cursor: param(ctx, 'trial_cursor') ?? null,
  });
  const visible = found.items.filter((record) => record.schema === TRIAL_REPORT_SCHEMA && (from === undefined || record.created_at >= from) && (to === undefined || record.created_at <= to));
  const titles = new Map([...byId((await ctx.deps.packs.list(ctx.principal)).filter((pack) => pack.kind === 'system')).values()].map(shownVersion).map((pack) => [pack.id, pack.title]));
  const outcome = (ok: boolean | null): string => uiLabelOf('action_result', ok === null ? 'unknown' : ok ? 'completed' : 'error');
  const rows = await Promise.all(visible.map(async (record) => {
    const parsed = TrialRecord.safeParse(record.body);
    if (!parsed.success) return foldedRow({ title: '读不出的记录', time: when(record.created_at), more: technical(code(record.digest)) });
    const body = parsed.data, readable = body.routes.filter((route) => route.ok === true).length;
    return foldedRow({
      title: titles.get(body.system_pack.id) ?? '名称暂不可读',
      facts: [uiLabelOf('environment', body.environment), await ctx.userName(body.principal), body.auth.sent ? `登录${outcome(body.auth.ok)}` : '没有登录', `${count(body.routes.length)} 个接口，读到 ${count(readable)} 个`],
      time: when(body.started_at),
      more: html`${body.auth.code === null ? '' : html`<p>登录的错误码：${code(body.auth.code)}</p>`}${table(['接口', '结果', '状态码', '错误码', '耗时'], body.routes.map((route) => [route.route, route.tried ? outcome(route.ok) : '没有尝试', route.status === null ? '' : String(route.status), route.code ?? '', route.ms === null ? '' : duration(route.ms)]), '没有接口')}${technical(code(`${body.system_pack.id}@${body.system_pack.version}`), '查看编号')}`,
    });
  }));
  const next = found.next === null ? undefined : nextPage(path, { ...Object.fromEntries(ctx.url.searchParams), trial_cursor: found.next, call: null }, '更早的记录');
  if (rows.length === 0 && next === undefined) return box(null, emptyBlock({ title: '这段时间没有尝试读取', text: '接入业务系统前的每次尝试连接记一条。' }, { card: true }));
  return box(null, html`${rows.length === 0 ? html`<p>本页没有记录。</p>` : rowList(rows, { label: RECORD_TAB_LABEL.trials, lined: true, flush: true })}`, { flush: rows.length > 0, ...(next === undefined ? {} : { foot: next }) });
}

const STATS_LIMIT = 500, SHOWN_MEMBERS = 8, CHART_DAYS = 92;
const RESULT_FILL: Readonly<Record<CallResult, string>> = { ok: 'fill-pass', error: 'fill-fail', transport_failure: 'fill-incomplete' };

/** Beside the list, from one read of the call log: the calls of each day, how they went, and who made them with which tool. Each name filters the list. */
async function statistics(ctx: PageContext, query: { userId?: string; tool?: string; runId?: string; from?: string; to?: string }, filtered: (params: Record<string, string>) => string): Promise<unknown[]> {
  let found: Page<CallLogLine>;
  try { found = query.userId === '' ? { items: [], next: null } : await ctx.deps.records.callLog.query(ctx.principal, { ...query, limit: STATS_LIMIT, cursor: null }); } catch { return [box({ title: '统计' }, errorLine('统计暂不可用'))]; }
  const items = found.items;
  if (items.length === 0) return [];
  // A period longer than the chart holds starts at the oldest call read, and is counted by the month where that is still too long.
  const end = Date.parse(query.to ?? items[0].at), long = (start: number): boolean => end - start > CHART_DAYS * DAY_MS;
  let start = Date.parse(query.from ?? items.at(-1)!.at);
  if (long(start)) start = Date.parse(items.at(-1)!.at);
  const monthly = long(start), first = new Date(start);
  first.setHours(0, 0, 0, 0);
  if (monthly) first.setDate(1);
  const days: { label: string; value: number }[] = [], perDay = new Map<string, number>(), two = (n: number): string => String(n).padStart(2, '0'), periodOf = (at: Date): string => monthly ? `${at.getFullYear()}-${two(at.getMonth() + 1)}` : `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  for (const line of items) { const period = periodOf(new Date(line.at)); perDay.set(period, (perDay.get(period) ?? 0) + 1); }
  for (const at = new Date(first); at.getTime() < end; monthly ? at.setMonth(at.getMonth() + 1) : at.setDate(at.getDate() + 1)) days.push({ label: monthly ? periodOf(at) : periodOf(at).slice(5), value: perDay.get(periodOf(at)) ?? 0 });
  const most = (of: (line: CallLogLine) => string | null): [string, number][] => {
    const totals = new Map<string, number>();
    for (const line of items) { const key = of(line); if (key !== null) totals.set(key, (totals.get(key) ?? 0) + 1); }
    return [...totals].sort((a, b) => b[1] - a[1]);
  };
  const daily = monthly ? '每月的调用' : '每天的调用', times = (n: number): string => `${count(n)} 次`, all = `${found.next === null ? '' : '最近 '}${times(items.length)}`, members = ctx.admin ? most((line) => line.user) : [], tools = most((line) => line.tool);
  const names = new Map(await Promise.all(members.slice(0, SHOWN_MEMBERS).map(async ([user]) => [user, await ctx.userName(user)] as const)));
  return [
    days.length < 2 ? '' : box({ title: daily, meta: all, tail: viewSwitch('calls-daily', daily) }, dailyCurve('调用', '次', days)),
    box({ title: '调用结果', tail: viewSwitch('calls-result', '调用结果') }, parts(CALL_RESULT.map((result) => ({ label: uiLabelOf('call_result', result), value: items.filter((line) => line.call_result === result).length, className: RESULT_FILL[result] })), '调用结果', { untitled: true, switched: true })),
    tools.length < 2 ? '' : box({ title: '工具' }, rowList(tools.map(([tool, n]) => ({ title: callName(tool), href: filtered({ tool }), time: times(n) })), { label: '工具', lined: true, flush: true }), { flush: true }),
    members.length < 2 ? '' : box({ title: '成员', ...(members.length > SHOWN_MEMBERS ? { meta: `调用最多的 ${count(SHOWN_MEMBERS)} 人` } : {}) }, rowList(members.slice(0, SHOWN_MEMBERS).map(([user, n]) => ({ title: names.get(user)!, href: filtered({ user: names.get(user)! }), time: times(n) })), { label: '成员', lined: true, flush: true }), { flush: true }),
  ];
}

/** The tabs of the records page, in the order shown; the last is the administrators'. */
const RECORD_TABS = ['calls', 'sharing', 'trials'] as const;
type RecordTab = typeof RECORD_TABS[number];
const RECORD_TAB_LABEL: Record<RecordTab, string> = { calls: '调用', sharing: '分享', trials: uiLabelOf('action_kind', 'trial') };
const ADMIN_TABS: readonly RecordTab[] = ['trials'];

/** One call, opened from the list: everything recorded of it. */
async function callPane(ctx: PageContext, call: CallLogLine): Promise<Html> {
  const result = chip(uiLabelOf('call_result', call.call_result), call.call_result === 'ok' ? 'pass' : call.call_result === 'error' ? 'fail' : 'incomplete');
  const note = !ctx.admin || !call.admin_note ? '' : card({ title: '管理员备注', label: true }, html`<p>${call.admin_note}</p>${call.admin_reasons?.length ? html`<ol>${call.admin_reasons.map((reason) => html`<li>${pre(reason)}</li>`)}</ol>` : ''}`);
  return html`<div class="hub-stack" data-inspector-content>${fromDesign(inspectorHead({ kind: '调用', state: asChild(result), title: callName(call.tool), facts: asChild(when(call.at)) }))}
${facts([...(ctx.admin ? [['成员', call.user === null ? '没有记录' : await ctx.userName(call.user)] as const] : []), ...(call.acceptance ? [['核对结果', uiLabelOf('acceptance', call.acceptance)] as const] : []), ...(call.error_code ? [['错误码', code(call.error_code)] as const] : []), ['耗时', duration(call.duration_ms)], ...(call.run ? [['任务', link('/console/runs/' + call.run, '查看任务')] as const] : [])])}
${note}${technical(techText(JSON.stringify(call, null, 2)))}</div>`;
}

/** A call another page leads to, such as a search: it need not be on the page of the list. */
const callNamed = async (ctx: PageContext, digest: string): Promise<CallLogLine | undefined> =>
  SHA256.test(digest) ? (await ctx.deps.records.callLog.query(ctx.principal, { digest, limit: 1 })).items[0] : undefined;

export async function recordsPage(ctx: PageContext, path: '/console/records' | '/console/admin/calls'): Promise<PageResult> {
  if (path === '/console/admin/calls' && !ctx.admin) return neutralPage(ctx);
  const user = ctx.admin ? param(ctx, 'user') : undefined, tool = param(ctx, 'tool'), run = param(ctx, 'run'), rawDays = Number(param(ctx, 'days') ?? '14'), days = [7, 14, 30].includes(rawDays) ? rawDays : 14;
  const now = (ctx.deps.now?.() ?? new Date()).getTime();
  const ready = await resolveCallLogFilters(ctx, { user, tool, run, from: param(ctx, 'from'), to: param(ctx, 'to'), cursor: param(ctx, 'cursor') ?? null, limit: 100, defaultDays: days, now });
  const { from, to, userId, rangeFrom, rangeTo, problems } = ready;
  // One list a tab. A selected call opens the call list; the filters a tab does not use are not shown on it.
  const selectedDigest = param(ctx, 'call'), tabsOf = RECORD_TABS.filter((key) => ctx.admin || !ADMIN_TABS.includes(key));
  const tab: RecordTab = selectedDigest ? 'calls' : tabsOf.find((key) => key === param(ctx, 'tab')) ?? 'calls', byCall = tab === 'calls';
  const kept = { ...(ctx.admin ? { user } : {}), ...(byCall ? { tool, run } : {}), from: param(ctx, 'from'), to: param(ctx, 'to'), ...(days === 14 ? {} : { days }) };
  const accounts = ctx.admin ? (await ctx.deps.records.principals.list()).filter((one) => !one.deleted_at).map(({ id, name }) => ({ value: name, label: name, selected: name === user || id === user })) : [];
  const members = user === undefined || accounts.some(({ selected }) => selected) ? accounts : [...accounts, { value: user, label: user, selected: true }];
  const tools = [...TOOLS.map(({ name, label }) => ({ value: name, label, selected: name === tool })), ...(tool === undefined || TOOL_LABELS.has(tool) ? [] : [{ value: tool, label: callName(tool), selected: true }])];
  const filters = filterForm(path, html`${days === 14 ? '' : html`<input type="hidden" name="days" value="${days}">`}${tab === 'calls' ? '' : html`<input type="hidden" name="tab" value="${tab}">`}${byCall && run !== undefined ? html`<input type="hidden" name="run" value="${run}">` : ''}
${ctx.admin ? filterField('用户', selectControl('user', members, { value: '', label: '全部成员', selected: user === undefined })) : ''}${byCall ? filterField('工具', selectControl('tool', tools, { value: '', label: '全部工具', selected: tool === undefined })) : ''}${fromDesign(dateRangeFields({ from: { label: '从', name: 'from', value: param(ctx, 'from') ?? '', placeholder: '2026-11-01' }, to: { label: '到', name: 'to', value: param(ctx, 'to') ?? '' } }))}`);
  const chrome = ctx.chrome('记录', { active: 'records', hint: ctx.admin ? '记录只增加，不能修改。' : '只列本人的调用；记录只增加，不能修改。' });
  if (problems.length > 0 || from === null || to === null) return { status: 400, body: page(chrome, pageLayout(html`<div class="hub-column">${toolbar(filters)}${errorLine(problems.join('；'))}</div>`, { inspector: null })) };
  const lines = byCall ? await queryCallLog(ctx, ready) : { items: [], next: null }, selected = selectedDigest ? lines.items.find((line) => line.digest === selectedDigest) ?? await callNamed(ctx, selectedDigest) : undefined;
  if (selectedDigest && !selected) return neutralPage(ctx);
  const tabs = segments('记录内容', tabsOf.map((key) => ({ href: href(path, { ...kept, ...(key === 'calls' ? {} : { tool: undefined, run: undefined, tab: key }) }), label: RECORD_TAB_LABEL[key], current: key === tab })), 'data-record-tabs');
  const period = segments('时间范围', [7, 14, 30].map((value) => ({ href: href(path, { ...kept, from: undefined, to: undefined, days: value, ...(tab === 'calls' ? {} : { tab }) }), label: `近 ${value} 天`, current: value === days && !from && !to })));
  const calls = async (): Promise<Html> => {
    const only = run === undefined ? '' : html`<p class="${BASE.meta}">只列一个任务的调用。${link(path, '查看全部调用', { ...kept, run: undefined })}</p>`;
    if (lines.items.length === 0) return html`${only}${box(null, emptyBlock({ title: '这段时间没有调用', text: '换一个时间范围或筛选条件再看。' }, { card: true }))}`;
    const table = box(null, callTable(lines.items, ctx.admin, await names(ctx, lines.items), { selection: { path, params: Object.fromEntries(ctx.url.searchParams), selected: selected?.digest }, flush: true }), { flush: true, ...(lines.next === null ? {} : { foot: nextPage(path, { ...kept, cursor: lines.next }, '更早的调用') }) });
    const beside = selected ? [] : await statistics(ctx, { userId, tool, runId: run, from: rangeFrom, to: rangeTo }, (params) => href(path, { ...kept, ...params }));
    return html`${only}${board(table, beside)}`;
  };
  const content = tab === 'calls' ? await calls() : tab === 'sharing' ? await spaceRecords(ctx, path, userId, rangeFrom, rangeTo) : await trials(ctx, path, userId, rangeFrom, rangeTo);
  return {
    status: 200,
    body: page(chrome, pageLayout(html`<div class="hub-column" data-records>${tabs}${toolbar(period, filters)}<div class="hub-column" data-record-tab="${tab}">${content}</div></div>`, { inspector: selected ? await callPane(ctx, selected) : null, detail: !!selected, back: { href: href(path, Object.fromEntries([...ctx.url.searchParams].filter(([key]) => key !== 'call'))), label: '返回列表' } })),
  };
}
