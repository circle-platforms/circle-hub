import {chart,parts,comparisons} from './charts.ts';
import {dot} from './ui.ts';
// 总览 (the design canvas's Main board): today's tasks with the span of their calls, each day's task results, the checks of
// those results, the main reasons items are held back, the business systems, the knowledge and the Hub's state. Every
// figure comes from the records the reader may see; a result is read for at most RECENT_LIMIT recent tasks, and the page
// says so when the window holds more. Nothing here is estimated.
import { RUN_PHASE, uiLabelOf, type RunPhase } from '../../../contracts/generated/vocabulary.ts';
import type { RunRecordView } from '../../../contracts/src/run.ts';
import { step } from '../../telemetry/api.ts';
import { html, table, link, liveModule, page, pageLayout, type Html } from './html.ts';
import type { PageContext, PageResult } from './context.ts';
import { readableLines } from './pages.ts';
import { isCleanPass, taskChip } from './status.ts';
import { NOT_READ, TASK_RULE, currentRuns, owedOf, runsText, worksOf, type Work } from './work.ts';
import { groupRequests, requestTotals, requestsText } from './requests.ts';
import { runPath, taskRunsPath } from './routes.ts';
import { loadTasks, packTitles, taskTitle, waitingRequests, type TaskRow } from './tasks.ts';
import { sizeText, storageFacts } from './settings.ts';
import { readsText, systemReads } from './trial.ts';
import { box, kpi, rowList, tile, when, type Row } from './ui.ts';
import { count, segments } from './components.ts';
import { emptyClass, EMPTY_PARTS } from 'circle-design/components/empty-state';
import { boardClass, tilesClass } from 'circle-design/components/card';
import { FIGURE_PARTS } from 'circle-design/components/chart-parts';
import { statsClass } from 'circle-design/components/stat';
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

/** The runs that started since `since`, newest first, at most `limit`; `more` when the window holds others, `older` when the list went on with a run before `since`. */
export async function runsSince(ctx: PageContext, since: number, limit: number): Promise<{ runs: RunRecordView[]; more: boolean; older: boolean }> {
  const runs: RunRecordView[] = [];
  let cursor: string | null = null;
  do {
    const listing = await ctx.deps.runs.listRuns(ctx.principal, { limit: Math.min(limit + 1, 500), cursor, requests: false });
    for (const run of listing.items) {
      if (Date.parse(run.started_at) < since) return { runs, more: false, older: true };
      if (runs.length === limit) return { runs, more: true, older: false };
      runs.push(run);
    }
    cursor = listing.next;
  } while (cursor !== null);
  return { runs, more: false, older: false };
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

export async function overviewPage(ctx: PageContext): Promise<PageResult> {
  const raw = Number(ctx.url.searchParams.get('days') ?? '7');
  const days = (PERIODS as readonly number[]).includes(raw) ? raw : 7;
  const [{ more, older, tasks, now, since }, titles] = await Promise.all([
    step('list-runs', () => loadOverviewWindow(ctx, days)),
    packTitles(ctx),
  ]);
  // A task is one piece of work: runs of one member and one workflow on the same items, with the same inputs and start
  // parameters, are its rounds, and every figure below counts each item by the run, of those read, that started last and handed
  // in a result (work.ts). Nothing is written to an earlier run; its own page shows it as it was.
  const works = worksOf(tasks), current = currentRuns(works);
  const currentTasks = tasks.filter((task) => current.has(task.run.run));
  const items = works.reduce((n, work) => n + work.items, 0), delivered = works.reduce((n, work) => n + work.delivered, 0);
  const pending = works.reduce((n, work) => n + work.pending, 0);
  // A request waits until the engine closes it, whichever run handed in since: every run read is asked, not only those the items count by.
  const requests = await step('list-requests', () => waitingRequests(ctx, tasks));
  const scope = more ? `最近 ${days} 天内最近的 ${RECENT_LIMIT} 次运行` : `最近 ${days} 天`;
  // Whether the page left runs unread: a task of a row may then reach beyond what it shows, and its row says so.
  const cut = more || older;
  const awaiting = works.filter((work) => work.lead.phase === 'awaiting').length;
  const asked = groupRequests(requests, now), askedTotals = requestTotals(asked);
  const owed = new Map(works.map((work) => [work, owedOf(work, asked)]));
  // The four figures of the page; each says what it counts, and the first leads to the list it counts.
  const kpis = html`<section class="${tilesClass()}" data-overview-kpis>
${tile(kpi('任务', count(works.length), { unit: '个', note: `${scope}共运行 ${count(tasks.length)} 次${awaiting > 0 ? ` · ${uiLabelOf('run_phase', 'awaiting')} ${count(awaiting)}` : ''}`, hint: TASK_RULE + '。', state: 'info' }), '/console/runs', '查看任务列表')}
${tile(kpi('已交付条目', items === 0 ? '暂无数据' : count(delivered), { unit: items === 0 ? '' : `/ ${count(items)}`, hint: '每个条目按读到的运行里开始得最晚、且提交了结果的那次运行计，已放弃或尚未提交的运行不改变已有的结果；一次运行里有条目没有交付时，这次运行的条目都不计入。', state: items === 0 ? 'idle' : delivered === items ? 'ok' : 'info' }))}
${tile(kpi('未决项', count(pending), { unit: '项', hint: '各任务按条目计入的运行里尚无结论的要求项；条目已被之后的结果取代的运行不计', state: pending > 0 ? 'unknown' : 'idle', ...(pending > 0 ? { tone: 'unk' as const } : {}) }))}
${tile(kpi(uiLabelOf('request_status','waiting')+'的请求', count(asked.length), { unit: '项', hint: '计读到的每次运行下发、至今没有回应的请求，在接收人的客户端中处理；已回应的、被同一次运行之后的结果作废的不计', ...(askedTotals.rows > askedTotals.kinds ? { note: `共 ${count(askedTotals.rows)} 条，内容相同的合并计` } : {}), state: asked.length > 0 ? 'warn' : 'idle' }))}
</section>`;
  // Each day's results: a column per day stacked by run phase, the held phase only while one exists.
  const shown = RUN_PHASE.filter((phase) => phase !== 'held' || tasks.some((task) => task.phase === 'held'));
  const columns = overviewDayBuckets(tasks, days, now).map(({ start, inDay }) => {
    const d = new Date(start);
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, parts: shown.map((phase) => inDay.filter((task) => task.phase === phase).length), all: inDay.length, unread: inDay.filter((task) => task.phase === null).length };
  });
  // The chart counts runs, a day at a time: a task run twice in a day is two of them, and the chart says 运行.
  const daily=chart('每日运行次数',columns.map((column)=>({label:column.label,values:[column.all]})),[{label:'运行',column:'运行次数',unit:'次运行'}],'bar',scope,undefined,{untitled:true});
  const resultsTable=html`<details class="${FIGURE_PARTS.tableview}"><summary>按结果以表格查看</summary>${table(['日期',...shown.map(phase=>uiLabelOf('run_phase',phase)),'结果暂不可用'],columns.map((column)=>[column.label,...column.parts,column.unread]))}</details>`;
  const checks=checkCounts(currentTasks),checkTotal=checks.reduce((sum,item)=>sum+item.value,0);
  const checkCard=box({title:'检查项结果',meta:`共 ${count(checkTotal)} 项`,hint:scope+'各任务当前结果中的检查项；等待判定中不计入正确，未知与检查未完成单独统计，不计入错误。'},parts(checks.map(item=>({label:item.label,value:item.value,className:item.fill})),'检查项结果分布',{untitled:true}));
  const stuck=blockers(currentTasks);
  const stuckCard=stuck.length?box({title:'主要阻塞原因',hint:scope+'被退回或未完成的条目，按原因汇总'},comparisons('主要阻塞原因',stuck,undefined,{rows:'原因',column:'条目数',unit:'个条目'},{untitled:true})):html``;
  const { resources, reads } = await step('read-systems', async () => {
    const resources = ctx.admin ? await ctx.deps.resources.list(ctx.principal) : [];
    return { resources, reads: await systemReads(ctx, resources.slice(0, 6).map((r) => r.id),now-since) };
  });
  const systems = !ctx.admin ? html`` : box({ title: '业务系统读取', hint: '只读访问，不修改业务数据；'+scope+'的读取次数与耗时', tail: link('/console/connections', '查看全部业务系统') }, resources.length === 0 ? html`<p class="${EMPTY_PARTS.text}">尚无业务系统。</p>` : rowList(resources.slice(0, 6).map((r) => ({ lead: dot(r.binding_error ? 'down' : r.enabled ? 'ok' : 'idle'), href: '/console/connections#systems', title: r.name, facts: [r.binding_error ? '配置有误' : r.enabled ? '启用' : '已停用', reads === null ? '暂不可用' : readsText(reads.get(r.id),scope)] })), { lined: true, flush: true }), { flush: resources.length > 0 });
  let state: Html;
  if (ctx.admin) {
    const facts = ctx.hub;
    const storage = await step('read-storage', () => storageFacts(ctx));
    const backupNote = storage.backups === null ? '暂不可读' : storage.backups.count === 0 ? '尚无备份' : storage.backups.latest_at === null ? `${storage.backups.count} 份` : html`最近 ${when(storage.backups.latest_at)}`;
    state = box({ title: 'Hub 状态', tail: link('/console/settings?tab=hub', '查看 Hub 状态') }, rowList([
      { lead: dot('ok'), href: '/console/settings?tab=hub', title: '服务', facts: [`运行中${facts?.release ? ` · ${facts.release}` : ''}`] },
      { lead: dot(facts?.certificate ? 'ok' : 'idle'), href: '/console/settings?tab=hub', title: '证书', facts: [facts?.certificate ? '内置 HTTPS 已启用' : '未启用 HTTPS'] },
      { lead: dot('ok'), href: '/console/settings?tab=hub', title: '数据库', facts: [`仅服务器本地连接${storage.database_bytes === null ? '' : ` · ${sizeText(storage.database_bytes)}`}`] },
      { lead: dot(storage.backups !== null && storage.backups.count > 0 ? 'ok' : 'idle'), href: '/console/settings?tab=hub', title: '备份', facts: [backupNote] },
      { lead: dot('info'), href: '/console/records', title: '记录', facts: ['仅追加，不可修改'] },
    ], { lined: true, flush: true }), { flush: true });
  } else {
    const { lines, current } = await step('read-lines', async () => {
      const lines = await readableLines(ctx);
      const rooted = await Promise.all(lines.map((line) => ctx.deps.knowledge.hasRoot ? ctx.deps.knowledge.hasRoot(line.id) : ctx.deps.knowledge.builds(line.id).then((builds) => builds.some((build) => build.root !== null))));
      return { lines, current: rooted.filter(Boolean).length };
    });
    state = box({ title: '知识库', meta: '当前快照', hint: '按产品线统计，成员可读分配给自己的工作流所绑定的产品线。', tail: link('/console/knowledge', '打开知识库') }, html`<div class="${statsClass({ plain: true })}">${kpi('产品线',lines.length)}${kpi('已有知识的产品线',current)}</div>`);
  }
  const periods = segments('时间范围', PERIODS.map((n) => ({ href: `/console/overview?days=${n}`, label: `${n} 天`, current: n === days })));
  // One row a task, by the run it speaks by. First what waits for someone (a request or an undecided requirement), then
  // what is not finished, then the rest; newest first within each.
  const owes=(work:Work)=>owed.get(work)!;
  const attention=(work:Work)=>owes(work).requests>0||owes(work).pending>0?0:work.current.some(task=>task.phase!=='abandoned'&&!(task.statistics&&isCleanPass(task.statistics)))?1:2;
  const recent=works.map((work,index)=>({work,index})).sort((a,b)=>attention(a.work)-attention(b.work)||a.index-b.index).slice(0,8).map(({work})=>work);
  const owing=(work:Work)=>[work.rounds.length>1&&work.items>0?`${count(work.delivered)} / ${count(work.items)} 个条目已交付`:'',owes(work).pending>0?`${count(owes(work).pending)} 项未决`:'',owes(work).requests>0?`${requestsText(owes(work).requests,owes(work).rows)}请求${uiLabelOf('request_status','waiting')}`:''].filter(Boolean).join(' · ');
  const rows=await Promise.all(recent.map(async work=>{
    const task=work.lead,newest=work.rounds[0];
    const who=task.run.runner?await ctx.userName(task.run.runner):uiLabelOf('execution_host',task.run.host);
    // The row opens the run it speaks by, or the list of the task's runs when what it owes lies on another of them.
    return {href:owes(work).elsewhere?taskRunsPath(task.run.run):runPath(task.run.run),title:taskTitle(task.run,titles),facts:[html`${who} · ${when(newest.run.started_at)}`,work.rounds.length>1||cut?`${runsText(work.rounds.length,cut)}${newest===task?'':`，最近一次${uiLabelOf('run_phase','abandoned')}`}${cut?`，${NOT_READ}`:''}`:undefined],state:taskChip(task.statistics),owed:owing(work)||undefined} satisfies Row;
  }));
  const taskList=html`<section class="hub-stack" data-overview-tasks>${box({title:'需要处理',meta:scope,hint:'每个任务一行，按它读到的运行里开始得最晚、没有放弃的那次运行显示；优先列出有等待回应中的请求、未决项或尚未完成的任务，最多 8 个'},recent.length?rowList(rows,{lined:true,flush:true}):html`<section class="${emptyClass({card:true})}"><h3 class="${EMPTY_PARTS.title}">所选时段没有任务</h3><p class="${EMPTY_PARTS.text}">在客户端中运行工作流后，这里显示任务。</p>${link('/console/workflows','查看工作流')}</section>`,{flush:recent.length>0,...(recent.length?{foot:link('/console/runs','查看全部任务')}:{})})}</section>`;
  // One question per page (decision 151): what needs attention. The figures first, the tasks beside their statistics; no
  // folded sections and nothing that is only planned.
  const rebuild = ctx.rebuildNeeded ? rebuildNeededBanner(ctx.rebuildNeeded) : '';
  const body = html`${rebuild}${liveModule('overview-kpis', ['task.updated', 'request.updated'], kpis)}
<div class="${boardClass()}">${liveModule('overview-priority', ['task.updated','request.updated'],taskList)}
<div class="hub-column" data-overview-side>${liveModule('overview-results', ['task.updated'], html`<div class="hub-column">${checkCard}${box({title:'每日运行',meta:scope},html`${daily}${resultsTable}`)}${stuckCard}</div>`)}
${liveModule('overview-state', ['task.updated', 'system.added', 'system.status', 'knowledge.published'], html`<div class="hub-column">${systems}${state}</div>`)}</div></div>`;
  return {
    status: 200,
    body: page(ctx.chrome('总览', {
      active: 'overview',
      facts: [scope, html`截至 ${when(new Date(now).toISOString())}`],
      actions: periods,
    }),pageLayout(body,{inspector:null})),
  };
}
