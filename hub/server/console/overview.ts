import {dailyCurve,parts,viewSwitch} from './charts.ts';
// 总览, the home page of administrators and members alike: a search over what the reader may read, the three places they go
// on to (sessions, knowledge, workflows), then the figures of the period. Every figure comes from the records the reader may
// see; at most RECENT_LIMIT recent runs are read, and the page says so when the period holds more. Nothing is estimated.
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { RunRecordView } from '../../../contracts/src/run.ts';
import type { PackListing } from '../../ports.ts';
import { step } from '../../telemetry/api.ts';
import { fromDesign, href, html, icon, liveModule, page, pageLayout, type Html } from './html.ts';
import type { PageContext, PageResult } from './context.ts';
import { runsSince } from './runs-since.ts';
import { currentRuns, tasksOf, type Work } from './work.ts';
import { knowledgePath, knowledgeProductPath, knowledgeSpacePath, operationsKnowledgePath, runsPath, searchPath, sessionPath, sessionsPath, settingsPath, workflowsPath } from './routes.ts';
import { clientsOf, sessionKey, sessionsSince, type ClientTraces } from './client-sessions.ts';
import { sessionTitle, tasksBySession } from './sessions.ts';
import { TASK_STATE, taskState } from './status.ts';
import { loadTasks, packIdOf, packTitles, type TaskRow } from './tasks.ts';
import { packPath } from './pack-display.ts';
import { readableLines } from './pages.ts';
import { dot } from './ui.ts';
import { count, segments } from './components.ts';
import { cardClass } from 'circle-design/components/card';
import { clientMark } from 'circle-design/components/client-mark';
import { kbdClass } from 'circle-design/components/kbd';
import { BASE } from 'circle-design/base';
import { rebuildNeededBanner } from './reset.ts';

export const PERIODS = [7, 14, 30] as const;
export const RECENT_LIMIT = 120;
const DAY = 86_400_000;

export const startOfDay = (time: number): number => {
  const d = new Date(time);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export interface OverviewWindow {
  days: number;
  now: number;
  since: number;
  runs: RunRecordView[];
  more: boolean;
  /** A run older than the days was seen, so the task of a row may have runs the page did not read. */
  older: boolean;
  tasks: TaskRow[];
}

export async function loadOverviewWindow(ctx: PageContext, days: number): Promise<OverviewWindow> {
  const now = (ctx.deps.now?.() ?? new Date()).getTime();
  const since = startOfDay(now - (days - 1) * DAY);
  const { runs, more, older } = await runsSince(ctx, since, RECENT_LIMIT);
  const tasks = await loadTasks(ctx, runs);
  return { days, now, since, runs, more, older, tasks };
}

const overviewDays = (days: number, now: number): { start: number; end: number }[] => overviewDayBuckets([], days, now);

export function overviewDayBuckets(tasks: readonly TaskRow[], days: number, now: number): { start: number; end: number; inDay: TaskRow[] }[] {
  return Array.from({ length: days }, (_, i) => {
    const start = startOfDay(now - (days - 1 - i) * DAY);
    const end = i + 1 < days ? startOfDay(now - (days - 2 - i) * DAY) : Infinity;
    const inDay = tasks.filter((task) => {
      const t = Date.parse(task.run.started_at);
      return t >= start && t < end;
    });
    return { start, end, inDay };
  });
}

/** The checks of the results, each layer terminal under its interface term (display rule 5: unknown kept apart). */
export function checkCounts(tasks: readonly TaskRow[]): { label: string; value: number; stroke: string; fill: string }[] {
  const tally = new Map<string, number>();
  let unknown = 0;
  for (const task of tasks) {
    for(const layer of task.statistics?.checks??[]){
      if(layer.unknown){unknown+=layer.count;continue;}
      const key=`${layer.layer}:${layer.verdict}`;tally.set(key,(tally.get(key)??0)+layer.count);
    }
  }
  const sum = (keys: readonly string[]) => keys.reduce((n, key) => n + (tally.get(key) ?? 0), 0);
  return [
    { label: uiLabelOf('verdict', 'pass'), value: sum(['static:pass', 'dynamic:pass']), stroke: 'stroke-pass', fill: 'fill-pass' },
    { label: uiLabelOf('verdict', 'fail'), value: sum(['static:fail', 'dynamic:fail']), stroke: 'stroke-fail', fill: 'fill-fail' },
    { label: uiLabelOf('confirmation_status', 'unknown'), value: unknown, stroke: 'stroke-unknown', fill: 'fill-unknown' },
  ];
}

/** Why items were held back: the codes of rejected items and the reasons of incomplete and held items, most frequent first. */
export function blockers(tasks: readonly TaskRow[]): { label: string; value: number }[] {
  const tally = new Map<string, number>();
  for (const task of tasks) {
    for(const item of task.statistics?.blockers??[]){
      const label=item.code??(item.reason?uiLabelOf('reason',item.reason):null);
      if(label!==null)tally.set(label,(tally.get(label)??0)+item.count);
    }
  }
  return [...tally].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 5);
}

const ROWS = 5, MARKS = 4;

/** The heading of the home page, another at each opening. They invite and never state a fact: no figure of the page stands behind them. */
const HEADINGS = [
  '今天做点什么？', '今天从哪里开始？', '从一个问题开始', '接着上次继续', '有什么新进展？', '今天想验证什么？',
  '有什么新想法？', '把经验写成知识', '从这里出发', '找一条线索', '看看最近的变化', '下一步做什么？',
] as const;
let deck: string[] = [], last = '';
/** Drawn from a shuffled deck, so that a heading comes back only after all the others and never twice in a row. */
function heading(): string {
  if (deck.length === 0) {
    deck = [...HEADINGS];
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    if (deck.at(-1) === last) deck.reverse();
  }
  return last = deck.pop()!;
}

interface HomeRow { href: string; lead: Html; under?: string; name: string; tail?: string; state?: string }

/** A place the reader goes on to: its name leads to the whole of it, the newest of it under the name. */
function place(title: string, path: string, rows: readonly HomeRow[], empty: { href: string; text: string }): Html {
  return html`<section class="hub-home-place"><h2><a href="${path}">${title}<span class="hub-home-more" aria-hidden="true"></span></a></h2>${rows.length === 0
    ? html`<a class="hub-home-empty" href="${empty.href}">${empty.text}</a>`
    : html`<ul>${rows.map((row) => html`<li><a class="hub-home-row" href="${row.href}" title="${row.under === undefined ? row.name : `${row.under} / ${row.name}`}"><span class="hub-home-lead">${row.lead}</span><span class="hub-home-name">${row.under === undefined ? '' : html`<span>${row.under} / </span>`}${row.name}${row.state === undefined ? '' : html`<span class="${BASE.visuallyHidden}">，${row.state}</span>`}</span>${row.tail === undefined ? '' : html`<span class="hub-home-tail">${row.tail}</span>`}<span class="hub-home-more" aria-hidden="true"></span></a></li>`)}</ul>`}</section>`;
}

async function knowledgeRows(ctx: PageContext): Promise<HomeRow[]> {
  const [lines, recent] = await Promise.all([readableLines(ctx), ctx.deps.knowledge.spaces?.recent(ctx.principal, 'all', ROWS)]);
  const products = lines.map((line) => ({ href: href(knowledgeProductPath(), { id: line.id }), lead: icon('book'), under: '产品', name: line.title }));
  const entries = (recent?.items ?? []).map(({ row, body }) => ({
    href: href(knowledgeSpacePath(), { space: body.space, path: row.path, entry: row.entry }), lead: icon('rec'),
    under: body.space === 'team' ? '公共空间' : body.space === ctx.principal.id ? '我的' : '与我共享', name: body.content.statement,
  }));
  return [...products, ...entries].slice(0, ROWS);
}

/** The workflows the reader can use, those with the most tasks in the period first. */
function workflowRows(listings: readonly PackListing[], tasks: readonly Work[]): HomeRow[] {
  const newest = new Map<string, PackListing>();
  for (const pack of listings) {
    if (pack.kind !== 'workflow' || pack.withdrawn) continue;
    const key = `${pack.space ?? 'team'}/${pack.id}`, known = newest.get(key);
    if (known === undefined || known.version.localeCompare(pack.version, undefined, { numeric: true }) < 0) newest.set(key, pack);
  }
  const uses = (pack: PackListing): number => tasks.filter(({ lead: { run } }) => packIdOf(run.pack) === pack.id && (run.pack_space ?? 'team') === (pack.space ?? 'team')).length;
  return [...newest.values()].map((pack) => ({ pack, used: uses(pack) })).sort((a, b) => b.used - a.used || a.pack.title.localeCompare(b.pack.title, 'zh')).slice(0, ROWS)
    .map(({ pack, used }) => ({ href: href(packPath(pack), { space: pack.space }), lead: icon('pack'), name: pack.title, ...(used > 0 ? { tail: `${count(used)} 个任务` } : {}) }));
}

/** The change against the period before, in words for a reader who hears it; nothing to compare with says nothing. */
function change(now: number, before: number | null): Html | '' {
  if (before === null || before === 0) return '';
  const percent = (now - before) / before * 100, flat = Math.abs(percent) < 0.05;
  return html`<span class="hub-home-change" data-change="${flat ? 'flat' : percent > 0 ? 'up' : 'down'}" title="上一周期 ${count(before)}"><span class="${BASE.visuallyHidden}">比上一周期${flat ? '持平' : percent > 0 ? '增加' : '减少'}</span>${Math.abs(percent).toFixed(1)}%</span>`;
}

const figureCard = (label: string, value: string, unit: string, body: Html, options: { extra?: Html | ''; views?: string } = {}): Html =>
  html`<section class="${cardClass()} hub-home-figure"><div class="hub-home-figure-head"><h3>${label}</h3>${options.views === undefined ? '' : viewSwitch(options.views, label)}</div><p class="hub-home-value"><b>${value}</b><span>${unit}</span>${options.extra}</p>${body}</section>`;

export async function overviewPage(ctx: PageContext, traces?: ClientTraces): Promise<PageResult> {
  const raw = Number(ctx.url.searchParams.get('days') ?? '7');
  const days = (PERIODS as readonly number[]).includes(raw) ? raw : 7;
  const now = (ctx.deps.now?.() ?? new Date()).getTime(), since = startOfDay(now - (days - 1) * DAY), sinceBefore = startOfDay(since - days * DAY);
  const [{ more, older, runs, tasks: rows }, titles, listings, knowledge, called] = await Promise.all([
    step('list-runs', () => loadOverviewWindow(ctx, days)), packTitles(ctx), ctx.deps.packs.list(ctx.principal), knowledgeRows(ctx), sessionsSince(ctx, sinceBefore),
  ]);
  const tasks = tasksOf(rows), sessions = called.filter((session) => Date.parse(session.last) >= since), shown = sessions.slice(0, ROWS);
  const [clients, held, earlier] = await Promise.all([
    clientsOf(ctx, traces, sessions, since), tasksBySession(ctx, shown, runs), more || !older ? null : runsSince(ctx, sinceBefore, RECENT_LIMIT * 2),
  ]);
  const before = earlier === null || earlier.more ? null : tasksOf(earlier.runs.filter((run) => Date.parse(run.started_at) < since).map((run) => ({ run, statistics: null, phase: null, pending: 0 }))).length;
  const scope = `最近 ${days} 天内最近的 ${RECENT_LIMIT} 次运行`;

  const marks = [...new Set([...clients.values()].map((client) => client.name))].slice(0, MARKS);
  const isRunning = (task: TaskRow): boolean => task.statistics !== null && taskState(task.statistics) === 'running';
  const running = tasks.filter((task) => isRunning(task.lead)).length;
  const hero = html`<header class="hub-home-hero">
<a class="hub-home-connect" href="${href(settingsPath(), { tab: 'clients' })}">接入客户端${marks.length === 0 ? '' : html`<span class="hub-home-marks">${marks.map((name) => fromDesign(clientMark({ name })))}</span>`}</a>
<h1>${heading()}</h1>
<form class="hub-home-search" role="search" action="${searchPath()}"><label>${icon('search')}<input id="home-search" type="search" name="q" maxlength="100" required placeholder="搜索知识、任务、工作流和记录" aria-label="搜索"><span class="hub-home-keys" aria-hidden="true"><kbd class="${kbdClass()}">⌘</kbd><kbd class="${kbdClass()}">K</kbd></span></label></form>
${running === 0 ? '' : html`<nav class="hub-home-states" aria-label="任务"><a href="${href(runsPath(), { state: 'running' })}">${dot(TASK_STATE.running.dot)}${TASK_STATE.running.text}的任务<b>${count(running)}</b></a></nav>`}
</header>`;

  const sessionRows = await Promise.all(shown.map(async (session) => {
    const key = sessionKey(session), own = held.get(key)!;
    return {
      href: sessionPath(key), lead: fromDesign(clientMark({ name: clients.get(key)?.name ?? null, size: 16 })), name: sessionTitle(session, own, titles),
      ...(own.tasks.some((task) => isRunning(task.lead)) ? { tail: TASK_STATE.running.text } : {}), ...(ctx.admin ? { under: await ctx.userName(session.user) } : {}),
    };
  }));
  const places = html`<div class="hub-home-places">${place(ctx.admin ? '最近会话' : '我的会话', sessionsPath(), sessionRows, { href: href(settingsPath(), { tab: 'clients' }), text: '接入客户端后，这里显示会话' })}${place('知识库', knowledgePath(), knowledge, ctx.admin ? { href: operationsKnowledgePath(), text: '导入公共知识' } : { href: href(knowledgeSpacePath(), { space: ctx.principal.id, path: '/', edit: '1', scope: 'personal' }), text: '新建一条知识' })}${place('工作流', workflowsPath(), workflowRows(listings, tasks), { href: workflowsPath(), text: ctx.admin ? '发布第一个工作流' : '还没有分配工作流' })}</div>`;

  const perDay = (starts: readonly string[]) => overviewDays(days, now).map(({ start, end }) => { const d = new Date(start); return { label: `${d.getMonth() + 1}/${d.getDate()}`, value: starts.filter((at) => Date.parse(at) >= start && Date.parse(at) < end).length }; });
  const current = currentRuns(tasks), checks = checkCounts(rows.filter((task) => current.has(task.run.run)));
  const starts = sessions.map((session) => (Date.parse(session.first) < since ? new Date(since).toISOString() : session.first));
  const sessionsBefore = called.filter((session) => Date.parse(session.first) < since).length;
  const figures = html`<section class="hub-home-figures" aria-labelledby="home-figures"><div class="hub-home-figures-head"><h2 id="home-figures">统计</h2>${more ? html`<span class="${BASE.meta}">${scope}</span>` : ''}${segments('时间范围', PERIODS.map((n) => ({ href: href('/console/overview', { days: n }), label: `${n} 天`, current: n === days })))}</div>
<div class="hub-home-cards">${figureCard('会话', count(sessions.length), '个', dailyCurve('会话', '个会话', perDay(starts)), { extra: change(sessions.length, sessionsBefore), views: 'home-sessions' })}${figureCard('任务', count(tasks.length), '个', dailyCurve('任务', '个任务', perDay(tasks.map((task) => task.rounds.at(-1)!.run.started_at))), { extra: change(tasks.length, before), views: 'home-tasks' })}${figureCard('检查项', count(checks.reduce((sum, item) => sum + item.value, 0)), '项', parts(checks.map((item) => ({ label: item.label, value: item.value, className: item.fill })), '检查项结果分布', { untitled: true, switched: true }), { views: 'home-checks' })}</div></section>`;

  return {
    status: 200,
    body: page(ctx.chrome('总览', { active: 'overview' }), pageLayout(html`<div class="hub-home">${ctx.rebuildNeeded ? rebuildNeededBanner(ctx.rebuildNeeded) : ''}${hero}${liveModule('home-places', ['task.updated', 'request.updated', 'knowledge.published', 'pack.published'], places)}${liveModule('home-figures', ['task.updated'], figures)}</div>`, { inspector: null, ownHead: true })),
  };
}
