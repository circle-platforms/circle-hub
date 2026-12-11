import {fold,tooltip,technicalCode,technical,sourceBlock,sourceList} from './presentation.ts';
import { DELIVERY_DISPOSITION, LAYER, ProducerKindSchema, RUN_PHASE, VerdictSchema, axisUiLabel, isItemHandling, isRunPhase, uiLabelOf, type DeliveryDisposition, type RunPhase, type ValidityStatus } from '../../../contracts/generated/vocabulary.ts';
import { acceptedProducerHead, doneRuleHead } from './pack-display.ts';
import type { Claim } from '../../../contracts/src/claim.ts';
import { PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { EXIT_NOT_RECORDED, MISSING_NOT_RECORDED, deliveryCountsOf, type ItemResult, type LayerResult, type RequirementResult, type ValidationResult } from '../../../contracts/src/validation.ts';
import type { RunDetail } from '../../ports.ts';
import type { CallLogLine } from '../../records/api.ts';
import { productionShareKey } from '../../records/api.ts';
import { canSeeRun, itemCell, isAbandonedResult } from '../../runs/api.ts';
import { INTERFACE_LABELS, NOT_APPLICABLE, cellText, statusText, claimFields, coverageText, terminalKind, terminalText, type LayerTerminal } from '../claims.ts';
import { countsLine, countsText } from '../text.ts';
import { asChild, code, definitions, emptyAction, emptyBlock, fromDesign, html, href, link, liveModule, page, pageLayout, pre, section, table, type Html } from './html.ts';
import { h, icon as designIcon } from 'circle-design/markup';
import { pendingCount, phaseOf, dispositionOf, taskChip } from './status.ts';
import { NOT_READ, TASK_RULE, owedOf, runsText, worksOf } from './work.ts';
import { runStatistics } from '../../runs/api.ts';
import { loadTasks, packIdOf, packTitles, resultCell, runLink, taskTitle, taskWaterfall, toolCell, waitingRequests } from './tasks.ts';
import { box, chip, pills, when } from './ui.ts';
import { awaitingRequests, groupRequests, requestTotals, requestsText } from './requests.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { count, emptyLine, errorLine, filterForm, nextPage, notice, pager, segments, selectControl } from './components.ts';
import { RUN_ID, SHA256, param } from './params.ts';
import { runPath, runsPath, taskRunsPath } from './routes.ts';

const CLAIM_TERM_NOTES: Record<string, string> = { 性质与依据等级: '这条结论是什么性质、靠什么得出。“观察上的规则”指由规则直接根据观察到的事实得出；“主张上的规则”指由规则根据已有的主张得出。' };
const claimTerm = (label: string): string | Html => Object.hasOwn(CLAIM_TERM_NOTES, label) ? tooltip(label, CLAIM_TERM_NOTES[label]) : label;

/**
 * What the Hub refused, one error a line (the library's refusals): the code, the message, then the fix and the rounds
 * left. where: the error's position, item and requirement too, for the result's full list. more: the line under the list.
 */
function refusals(errors: readonly ProtocolError[], more: unknown = '', where = false): Html {
  const fix = (text: unknown) => html`<span class="ch-refusals-fix">${text}</span>`;
  return html`<div class="ch-refusals"><ul class="ch-refusals-list">${errors.map((e) => html`<li><code class="ch-refusals-code">${e.code}</code> ${e.message}${e.fix ? fix(`；修正：${e.fix}`) : ''}${where && e.path !== undefined ? fix(html`；位置：${code(e.path || '（整份）')}`) : ''}${where && e.item ? fix(`；条目：${e.item}`) : ''}${where && e.requirement ? fix(`；要求项：${e.requirement}`) : ''}${e.rounds_left !== undefined ? fix(`；剩余修复轮数 ${e.rounds_left}`) : ''}</li>`)}</ul>${more}</div>`;
}

function errorsTable(errors: readonly ProtocolError[]): Html {
  return errors.length === 0 ? emptyBlock('没有错误') : refusals(errors, '', true);
}

export function ruleWithdrawalNotice(detail:Pick<RunDetail,Extract<ValidityStatus,'rule_withdrawn'|'grounds_withdrawn'|'grounds_purged'>> & Pick<RunDetail,'grounds_withdrawn_hidden_count'>):Html{
  const purged=detail.grounds_purged?.length?html`${notice(html`<strong>${uiLabelOf('validity_status','grounds_purged')}</strong>；${PROTOCOL_CODES.GROUNDS_PURGED.when}（${detail.grounds_purged.length} 项来源）。${PROTOCOL_CODES.GROUNDS_PURGED.fix}。`, { attrs: { 'data-grounds-purged': true } })}${detail.grounds_purged.map(row=>technical(code(row.reference),'查看不可用的引用'))}`:html``;
  const grounds=detail.grounds_withdrawn?.length||detail.grounds_withdrawn_hidden_count?html`${notice(html`<strong>${uiLabelOf('validity_status','grounds_withdrawn')}</strong>；来源当前已撤回，原有核对结果保留。${detail.grounds_withdrawn_hidden_count?`另有 ${detail.grounds_withdrawn_hidden_count} 项来源不可读取。`:''}`)}`:html``;
  return html`${grounds}${purged}${detail.rule_withdrawn?html`${notice(html`<strong>${uiLabelOf('validity_status','rule_withdrawn')}（版本已退役）</strong>；下列核对结果展示生成时的状态；原摘要、分区和要求项终态保持原样，这是当前读取时的限定。`)}`:html``}`;
}

// Lucide's check, x, circle-dashed and sparkles, as the library's evidence draws a verdict and a model's claim.
const VERDICT_MARKS = {
  tick: '<path d="M20 6 9 17l-5-5"/>',
  cross: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  dashed: '<path d="M10.1 2.182a10 10 0 0 1 3.8 0"/><path d="M13.9 21.818a10 10 0 0 1-3.8 0"/><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7"/><path d="M2.182 13.9a10 10 0 0 1 0-3.8"/><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69"/><path d="M21.818 10.1a10 10 0 0 1 0 3.8"/><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69"/><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7"/>',
} as const;
const SPARKLES = '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>';

/**
 * One claim (the library's evidence): its verdict and who produced it, its statement as recorded, and every field folded
 * under 查看主张. The recorded values are data (data-evidence); a digest or a reference stands behind its own disclosure.
 */
function evidenceBlock(claim: Claim, ruleWithdrawn: boolean): Html {
  const verdict = claim.statement.verdict, passed = verdict === VerdictSchema.enum.pass, failed = verdict === VerdictSchema.enum.fail, model = claim.warrant.producer === ProducerKindSchema.enum.model;
  const fields = technical(html`<div data-evidence>${definitions(claimFields(claim, ruleWithdrawn, INTERFACE_LABELS).map(([label,value])=>[claimTerm(label),/[a-f0-9]{32,}|(?:src|tree|rec):/.test(value)?technicalCode(value):value]))}</div>`,'查看主张');
  // The library colours a passed and a failed claim; any other verdict keeps its neutral rule.
  return fromDesign(h('figure', { class: 'ch-evidence', 'data-verdict': passed || failed ? verdict : undefined },
    h('figcaption', { class: 'ch-evidence-head' },
      verdict === undefined ? null : h('span', { class: 'ch-evidence-verdict' }, designIcon(passed ? VERDICT_MARKS.tick : failed ? VERDICT_MARKS.cross : VERDICT_MARKS.dashed, { size: 13 }), uiLabelOf('verdict', verdict)),
      h('span', { class: model ? 'ch-evidence-judge is-model' : 'ch-evidence-judge' }, model ? designIcon(SPARKLES, { size: 12 }) : null, uiLabelOf('producer_kind', claim.warrant.producer))),
    claim.statement.text === '' ? null : h('p', { class: 'ch-evidence-why' }, h('b', null, '陈述'), h('span', { 'data-evidence': true }, claim.statement.text)),
    asChild(fields)));
}

export function claimBlock(claim: Claim): Html {
  return evidenceBlock(claim, false);
}

export function claimBlockAtRead(ruleWithdrawn:boolean):typeof claimBlock{
  return ruleWithdrawn?claim=>evidenceBlock(claim,true):claimBlock;
}

const TASK_TABS = ['requirements', 'items', 'requests', 'process', 'sources', 'record'] as const;
type TaskTab = typeof TASK_TABS[number];
const TASK_TAB_LABEL: Record<TaskTab, string> = { requirements: '验收要求', items: '条目', requests: '请求', process: '过程', sources: '来源', record: '技术信息' };

export const TASKS_PER_PAGE = 30;
/** How many of the newest runs the list of tasks is worked out from; the page says so when the Hub holds more. */
export const TASK_WINDOW = 120;

const TASKS_HINT = 'Hub 按工作流要求检查提交结果；适用的检查可能包括引用溯源、原文比对和沙箱复验。每项是否执行及其结果，请查看检查明细。';
/** The three lists of the page: the tasks, every run of them, and what still waits for an answer. */
function taskTabs(current: 'tasks' | 'runs' | 'requests', pack: string | undefined, counts: { tasks?: number; requests?: { kinds: number; rows: number } } = {}): Html {
  const waiting = html`${uiLabelOf('request_status', 'waiting')}的请求`, requests = counts.requests;
  return segments('任务页内容', [
    { href: runsPath(), label: '任务', count: counts.tasks, current: current === 'tasks' },
    { href: href(runsPath(), { pack, view: 'runs' }), label: '全部运行', current: current === 'runs' },
    // The number of kinds alone would stand for the people who have to act: when requests were merged the tab says both numbers.
    requests !== undefined && requests.rows > requests.kinds
      ? { href: href(runsPath(), { view: 'requests' }), label: waiting, count: requestsText(requests.kinds, requests.rows), current: current === 'requests' }
      : { href: href(runsPath(), { view: 'requests' }), label: waiting, count: requests?.kinds, current: current === 'requests' },
  ]);
}

/**
 * The tasks, one row each (work.ts), and the requests still waiting on any run of them. A row opens the run the task speaks
 * by; what it owes on another run links to the list of the task's runs, where every figure stands on the run that has it.
 * Every run keeps its own row under 全部运行.
 */
async function tasksView(ctx: PageContext, view: 'tasks' | 'requests'): Promise<PageResult> {
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { limit: TASK_WINDOW, cursor: null, requests: false });
  const [tasks, titles] = await Promise.all([loadTasks(ctx, listing.items), packTitles(ctx)]);
  const works = worksOf(tasks), cut = listing.next !== null;
  // A request waits until the engine closes it, whichever run handed in since: every run read is asked, not only those the items count by.
  const requests = await waitingRequests(ctx, tasks);
  const asked = groupRequests(requests, (ctx.deps.now?.() ?? new Date()).getTime());
  const tabs = taskTabs(view, undefined, { tasks: works.length, requests: requestTotals(asked) });
  const chrome = ctx.chrome('任务', { active: 'tasks', hint: TASKS_HINT });
  if (view === 'requests') {
    const waitingList = requests.length === 0 ? box(null, emptyBlock({ title: `没有${uiLabelOf('request_status', 'waiting')}的请求`, text: '读到的各次运行下发的请求都已回应或已作废。' })) : await awaitingRequests(ctx, requests, true);
    const unread = cut ? html`<p class="ch-meta" data-list-facts>只列最近 ${TASK_WINDOW} 次运行下发的请求；更早的运行下发的请求在各自任务页的「${TASK_TAB_LABEL.requests}」标签里</p>` : '';
    return { status: 200, body: page(chrome, pageLayout(html`${tabs}${unread}${liveModule('task-requests', ['request.updated'], waitingList)}`, { inspector: null })) };
  }
  const rows = await Promise.all(works.map(async (work) => {
    const task = work.lead, run = task.run, newest = work.rounds[0], line = [run.product, run.version, run.build].filter(Boolean).join(' / ');
    const owed = owedOf(work, asked), rounds = taskRunsPath(run.run);
    // What lies on an earlier run is a link to the task's runs: the row itself opens the run the task speaks by.
    const there = (figure: Html | string): Html | string => owed.elsewhere ? html`<a href="${rounds}" title="在之前的运行中">${figure}</a>` : figure;
    return [
      html`${runLink(run, html`<b>${taskTitle(run, titles)}</b>`)}${line ? html` <p class="ch-meta">${line}</p>` : ''}`,
      run.runner === undefined ? uiLabelOf('execution_host', run.host) : await ctx.userName(run.runner),
      html`${when(newest.run.started_at)}${work.rounds.length > 1 || cut ? html` <p class="ch-meta">${work.rounds.length > 1 ? html`<a href="${rounds}">${runsText(work.rounds.length, cut)}</a>` : runsText(work.rounds.length, cut)}${newest === task ? '' : `，最近一次${uiLabelOf('run_phase', 'abandoned')}`}${cut ? `，${NOT_READ}` : ''}</p>` : ''}`,
      work.items === 0 ? '' : `${count(work.delivered)} / ${count(work.items)}`,
      html`${taskChip(task.statistics)}${owed.pending > 0 ? html` ${there(chip(`${count(owed.pending)} 项未决`, 'unknown'))}` : ''}${owed.requests > 0 ? html` <p class="ch-meta">${there(`${requestsText(owed.requests, owed.rows)}请求${uiLabelOf('request_status', 'waiting')}`)}</p>` : ''}`,
    ];
  }));
  const list = works.length === 0
    ? box(null, emptyBlock({ title: '尚无任务', text: '客户端启动任务后在此列出。' }))
    : box(null, table(['任务', '执行人', '最近一次运行', '已交付条目', '结果'], rows, '没有任务', 'tasks', { hrefs: works.map((work) => runPath(work.lead.run.run)) }), { flush: true });
  const facts = works.length === 0 ? '' : html`<p class="ch-meta" data-list-facts>${count(works.length)} 个任务，共运行 ${count(tasks.length)} 次 · ${tooltip('怎样算一个任务', TASK_RULE + '。')}${listing.next === null ? '' : ` · 只归并最近 ${TASK_WINDOW} 次运行，更早的在「全部运行」`}</p>`;
  // Before the first task there is nothing to switch between: the empty list stands alone.
  return { status: 200, body: page(chrome, pageLayout(html`${works.length === 0 ? '' : tabs}${facts}<div>${liveModule('tasks', ['task.updated', 'request.updated'], list)}</div>`, { inspector: null })) };
}

/**
 * The runs of one task, newest first: what each handed in, what waits on it and how many items the task counts by it. The
 * figures of the task's row are the sums of this list, so a reader finds here the run a figure stands on.
 */
async function taskRunsView(ctx: PageContext, runId: string): Promise<PageResult> {
  if (!RUN_ID.test(runId)) return neutralPage(ctx);
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { limit: TASK_WINDOW, cursor: null, requests: false }), cut = listing.next !== null;
  const [tasks, titles] = await Promise.all([loadTasks(ctx, listing.items), packTitles(ctx)]);
  const work = worksOf(tasks).find((entry) => entry.rounds.some((task) => task.run.run === runId));
  if (work === undefined) {
    // Tasks are worked out from the newest runs only; an older run still has its own page, which is where this one leads.
    return { status: 200, body: page(ctx.chrome('各次运行', { active: 'tasks' }), pageLayout(box(null, emptyBlock({ title: `这次运行不在最近 ${TASK_WINDOW} 次运行内`, text: '任务只按最近的运行归并；这次运行自己的页面照常可以打开，更早的运行也在「全部运行」中逐次列出。', action: emptyAction(runPath(runId), '打开这次运行') })), { inspector: null })) };
  }
  const groups = groupRequests(await waitingRequests(ctx, work.rounds), (ctx.deps.now?.() ?? new Date()).getTime());
  const lead = work.lead.run, line = [lead.product, lead.version, lead.build].filter(Boolean).join(' / ');
  const who = lead.runner === undefined ? uiLabelOf('execution_host', lead.host) : await ctx.userName(lead.runner);
  const rows = work.rounds.map((task) => {
    const waiting = requestTotals(groups, new Set([task.run.run]));
    return [
      runLink(task.run, when(task.run.started_at)),
      task.run.items.length,
      html`${resultCell(task)}${waiting.kinds > 0 ? html` <p class="ch-meta">${requestsText(waiting.kinds, waiting.rows)}请求${uiLabelOf('request_status', 'waiting')}</p>` : ''}`,
      work.holds.get(task.run.run) ?? 0,
    ];
  });
  const facts = html`<p class="ch-meta" data-list-facts>${runsText(work.rounds.length, cut)}${cut ? `，${NOT_READ}` : ''}${work.items === 0 ? '' : ` · 已交付条目 ${count(work.delivered)} / ${count(work.items)}`} · ${tooltip('条目按哪次运行计', TASK_RULE + '。')}</p>`;
  const list = box(null, table(['开始时间', '条目', '结果', tooltip('计入的条目', '任务按这次运行的结果计的条目数；为 0 时，这次运行的条目都按别的运行计，或者它还没有交回结果。')], rows, '没有运行', 'task-runs', { hrefs: work.rounds.map((task) => runPath(task.run.run)) }), { flush: true });
  return {
    status: 200,
    body: page(ctx.chrome(`${taskTitle(lead, titles)} · 各次运行`, { active: 'tasks', crumbs: [{href:href(runsPath()),label:'任务'}], facts: [`执行人 ${who}`, ...(line ? [line] : [])] }), pageLayout(html`${facts}<div>${liveModule('tasks', ['task.updated', 'request.updated'], list)}</div>`, { inspector: null })),
  };
}

export async function runsPage(ctx: PageContext): Promise<PageResult> {
  const ofTask = param(ctx, 'task');
  if (ofTask !== undefined) return taskRunsView(ctx, ofTask);
  const pack = param(ctx, 'pack');
  const cursor = param(ctx, 'cursor');
  const wanted = param(ctx, 'phase');
  const filtering = pack !== undefined || wanted !== undefined;
  // A page of the runs, or a filter by workflow or by result, is the list of every run; without any the page opens on the tasks.
  const asked = param(ctx, 'view');
  if (asked === 'requests' || (asked !== 'runs' && cursor === undefined && !filtering)) return tasksView(ctx, asked === 'requests' ? 'requests' : 'tasks');
  if (wanted !== undefined && !isRunPhase(wanted)) return { status: 400, body: page(ctx.chrome('请求有误', { active: 'tasks' }), errorLine('筛选的任务结果不对')) };
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { pack, limit: TASKS_PER_PAGE, cursor: cursor ?? null, requests: false });
  const [tasks, titles] = await Promise.all([loadTasks(ctx, listing.items), packTitles(ctx)]);
  const awaitingRuns = tasks.filter((task) => task.phase === 'awaiting').map((task) => task.run.run);
  let latestByRun: Map<string, string> | null = null;
  if (awaitingRuns.length && ctx.deps.records.callLog.latestAtByRun) {
    try { latestByRun = await ctx.deps.records.callLog.latestAtByRun(ctx.principal, awaitingRuns); } catch { latestByRun = null; }
  }
  await Promise.all(tasks.map(async (task) => {
    if (task.phase !== 'awaiting') { task.lastActivityAt = task.run.started_at; return; }
    if (latestByRun) { task.lastActivityAt = latestByRun.get(task.run.run) ?? task.run.started_at; return; }
    try {
      const latest = await ctx.deps.records.callLog.query(ctx.principal, { runId: task.run.run, limit: 1, newestFirst: true });
      task.lastActivityAt = latest.items[0]?.at ?? task.run.started_at;
    } catch {
      task.lastActivityAt = task.run.started_at;
    }
  }));
  const counts = new Map<RunPhase, number>();
  for (const task of tasks) if (task.phase !== null) counts.set(task.phase, (counts.get(task.phase) ?? 0) + 1);
  const shown = wanted === undefined ? tasks : tasks.filter((task) => task.phase === wanted);
  const requests=await waitingRequests(ctx,tasks);
  const waitingOf = new Map<string, number>();
  for (const request of requests) if (request.run) waitingOf.set(request.run, (waitingOf.get(request.run) ?? 0) + 1);
  // Product, version and build belong to the workflows bound to a product line: a line under the name of a task that has one, no column.
  const rows = await Promise.all(shown.map(async (task) => {
    const run = task.run, waiting = waitingOf.get(run.run) ?? 0, line = [run.product, run.version, run.build].filter(Boolean).join(' / ');
    return [
      html`${runLink(run, html`<b>${taskTitle(run, titles)}</b>`)}${line ? html` <p class="ch-meta">${line}</p>` : ''}`,
      run.runner === undefined ? uiLabelOf('execution_host', run.host) : await ctx.userName(run.runner),
      when(run.started_at),
      run.items.length,
      html`${resultCell(task)}${waiting > 0 ? html`<p class="ch-meta">${count(waiting)} 条请求${uiLabelOf('request_status', 'waiting')}</p>` : ''}`,
    ];
  }));
  const filters = pills([
    { label: '全部', count: tasks.length, path: runsPath(), params: { pack, cursor, view: 'runs' }, on: wanted === undefined },
    ...RUN_PHASE.filter((phase) => (counts.get(phase) ?? 0) > 0 || phase === wanted).map((phase) => ({ label: uiLabelOf('run_phase', phase), count: counts.get(phase) ?? 0, path: runsPath(), params: { pack, cursor, phase, view: 'runs' }, on: phase === wanted })),
  ], '按任务结果筛选');
  const used = new Map<string, string>();
  for (const task of tasks) used.set(packIdOf(task.run.pack), taskTitle(task.run, titles));
  if (pack !== undefined && !used.has(pack)) used.set(pack, pack);
  const filter = used.size < 2 && !filtering ? html`` : filterForm(runsPath(), html`<label>按${uiLabelOf('pack_kind','workflow')}筛选 ${selectControl('pack', [...used].map(([id, title]) => ({ value: id, label: title, selected: id === pack })), { value: '', label: html`全部${uiLabelOf('pack_kind','workflow')}`, selected: pack === undefined })}</label><input type="hidden" name="view" value="runs">${wanted === undefined ? '' : html`<input type="hidden" name="phase" value="${wanted}">`}`);
  const next = listing.next === null ? html`` : nextPage(runsPath(), { pack, phase: wanted, cursor: listing.next, view: 'runs' });
  const empty = tasks.length === 0 && !filtering;
  const list = empty
    ? box(null, emptyBlock({ title: '尚无任务', text: '客户端启动任务后在此列出。' }))
    : box(null, html`${table(['任务', '执行人', '开始时间', '条目', '结果'], rows, '本页没有符合筛选的任务','tasks',{hrefs:shown.map(task=>runPath(task.run.run))})}`, { flush: true, ...(listing.next === null ? {} : { foot: next }) });
  const tabs = taskTabs('runs', pack);
  const content = empty ? html`<div>${liveModule('tasks', ['task.updated', 'request.updated'], list)}</div>`
    : html`${tabs}<div class="ch-toolbar"><div class="ch-toolbar-row">${filters}${filter}</div></div><p class="ch-meta" data-list-facts>本页 ${count(tasks.length)} 次运行${filtering ? `，筛选后 ${count(shown.length)} 次` : ''} · 按开始时间排列</p><div>${liveModule('tasks', ['task.updated', 'request.updated'], list)}</div>`;
  return {
    status: 200,
    body: page(ctx.chrome('任务', { active: 'tasks', hint: TASKS_HINT }), pageLayout(content,{inspector:null})),
  };
}

function terminalHtml(layer: LayerTerminal, text: string): Html {
  return html`<span class="t-${terminalKind(layer)}">${text}</span>`;
}

function itemCells(requirements: readonly RequirementResult[]): Html {
  const cell = itemCell(requirements);
  return html`${LAYER.map((layer) => {
    const found = cell[layer];
    if (found === undefined) return html`<div>${uiLabelOf('layer', layer)}：${NOT_APPLICABLE}</div>`;
    return html`<div>${terminalHtml({ layer, verdict: found.verdict } as LayerTerminal, cellText(layer, found, INTERFACE_LABELS))}</div>`;
  })}`;
}

function itemTable(items: readonly ItemResult[], names: ReadonlyMap<string, string>, renderClaim:typeof claimBlock = claimBlock): Html {
  const rows: unknown[][] = [];
  for (const item of items) {
    const why = 'code' in item ? code(item.code) : 'reason' in item ? uiLabelOf('reason', item.reason) : '';
    const head = [
      html`${technicalCode(item.item)}<br>${item.label}`,
      html`${technicalCode(item.location)}${item.replaced_criteria?.map(change=>fold('被取代的判据',definitions([['位置',code(change.criterion)],['旧值',pre(change.old)],['新值',pre(change.new)],['声明',code(change.declaration)],['复核结果',code(change.review)],['复核人',code(change.reviewer)]]),{compact:true}))??''}${item.carried_over ? html`<br>沿用 ${technicalCode(item.carried_over)}` : ''}`,
      why,
      itemCells(item.requirements),
    ];
    if (item.requirements.length === 0) rows.push([...head, '', '', '', '']);
    for (const [index, r] of item.requirements.entries()) {
      const layers = LAYER.map((layer) => {
        const found: LayerResult | undefined = r.layers.find((l) => l.layer === layer);
        return found === undefined ? html`${uiLabelOf('layer', layer)}：${NOT_APPLICABLE}` : html`${terminalHtml(found, terminalText(found, INTERFACE_LABELS))}${found.reason?html`<div>${found.missing??MISSING_NOT_RECORDED}；${found.exit?`${found.exit.due} 前，${'user'in found.exit.audience?found.exit.audience.user:uiLabelOf('execution_host','hub')}：${uiLabelOf('exit_action',found.exit.action)}`:EXIT_NOT_RECORDED}</div>`:''}${found.gaps?.map(g=>html`<div>未决未知：${g.missing}；${g.exit.due} 前：${uiLabelOf('exit_action',g.exit.action)}</div>`)??''}`;
      });
      rows.push([
        ...(index === 0 ? head : ['', '', '', '']),
        html`${names.get(r.requirement)??'要求项'}${technicalCode(r.requirement)}`,
        html`${layers.map((text) => html`<div>${text}</div>`)}`,
        statusText(r, INTERFACE_LABELS),
        html`${r.claims.map(renderClaim)}`,
      ]);
    }
  }
  return table(['条目', '位置', '原因', `条目结果（每种${axisUiLabel('layer')}一格）`, '要求项', `各${axisUiLabel('layer')}的结果`, axisUiLabel('requirement_status'), '结论'], rows, '没有条目');
}

const GROUP_OF = { accepted: 'adopted', rejected: 'open', quarantined: 'open', pending: 'open' } as const satisfies Record<DeliveryDisposition, 'adopted' | 'open'>;
const GROUP_TITLE = { adopted: '已交付的结果', open: '仍需处理的事项' } as const;

function partitionGroups(result: ValidationResult, run: RunRecord, renderClaim:typeof claimBlock = claimBlock): Html {
  const names = new Map(run.requirements.map((r) => [r.key, r.name]));
  const groups: Html[] = [];
  for (const group of ['adopted', 'open'] as const) {
    const members = DELIVERY_DISPOSITION.filter((p) => GROUP_OF[p] === group);
    const total = members.reduce((sum, p) => sum + result.partitions[p].length, 0);
    const parts = members.map((p) => section(uiLabelOf('delivery_disposition', p), itemTable(result.partitions[p], names,renderClaim), undefined, result.partitions[p].length));
    groups.push(section(`${GROUP_TITLE[group]}（${members.map((p) => uiLabelOf('delivery_disposition', p)).join('、')}，${total}）`, html`${parts}`));
  }

  return html`${groups}`;
}

function commentaryJudgments(result: ValidationResult,renderClaim:typeof claimBlock = claimBlock): Html {
  return table(['条目', '名称', '模型逐条判断（未采用）'], DELIVERY_DISPOSITION.flatMap(partition => result.partitions[partition]).map(item => [technicalCode(item.item), item.label,
    html`${item.requirements.flatMap(requirement => requirement.claims).filter(claim => claim.qualifier.epistemic === 'model_judgment').map(renderClaim)}`]), '没有逐条模型判断');
}

async function commentaryHandling(ctx: PageContext, detail: RunDetail, result: NonNullable<RunDetail['latest']>): Promise<Html> {
  const submission = detail.submissions.find(entry => entry.result === result.record);
  const record = submission === undefined ? null : await ctx.deps.records.store.get(submission.record);
  const body = record?.body;
  if (record?.kind !== 'submission' || !isObject(body) || body.run !== detail.run.run || !Array.isArray(body.items)) return html`${notice(html`缺少对应的模型提交原件；请刷新本页重读，仍缺请管理员按评论结果记录核对原提交。`)}`;
  return table(['条目', '模型处理声明（未经平台验证）', '声明理由'], body.items.filter(isObject).map(item => [code(String(item.item ?? '')),
    isItemHandling(item.handling) ? `模型声明${uiLabelOf('item_handling', item.handling)} ${String(item.item ?? '')}` : '没有可识别的模型处理声明',
    typeof item.reason === 'string' ? item.reason : '未写明']), '没有模型处理声明');
}

const SHOWN_SUBMISSION_CHARS = 256 * 1024;
const PREVIEW_SUBMISSION_CHARS = 4 * 1024;
const SHOWN_SUBMISSION_ERRORS = 3;
const submissionAnchor = (digest: string): string => `submission-${digest.slice(0, 12)}`;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

async function submissionContent(ctx: PageContext, digest: string, runId: string, whole?: { full: boolean; href: string; received: string }): Promise<Html> {
  const full = whole === undefined || whole.full, limit = full ? SHOWN_SUBMISSION_CHARS : PREVIEW_SUBMISSION_CHARS;
  const record = await ctx.deps.records.store.get(digest);
  if (record === null) return html`${emptyLine(html`提交记录不在`)}`;
  const body = record.body;
  let text: string;
  let note = record.integrity_note ?? '';
  const received = isObject(body) && Object.keys(body).length === 1 && isObject(body.received) ? body.received : null;
  if (received !== null && received.run === runId && typeof received.object === 'string' && SHA256.test(received.object)) {
    const bytes = await ctx.deps.records.objects.get(received.object);
    text = bytes === null ? '' : new TextDecoder().decode(bytes);
    note = [note,bytes === null ? '保存原文的对象不在' : '收到的参数不是规范 JSON，按收到的 JSON 文本保存'].filter(Boolean).join('；');
  } else {
    text = JSON.stringify(body, null, 2) ?? '';
  }
  let shown = text, more: Html | string = '';
  if (text.length > limit) {
    let end = limit;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    shown = text.slice(0, end);
    const cut = `只显示前 ${count(end)} 个字符，共 ${count(text.length)} 个`;
    if (full) note = [note, `${cut}，全文在记录 ${digest}`].filter(Boolean).join('；');
    else { note = [note, cut].filter(Boolean).join('；'); more = html` <a href="${whole!.href}">查看全文<span class="ch-visually-hidden">（${whole!.received} 的提交）</span></a>`; }
  }
  return html`<details class="unverified" id="${submissionAnchor(digest)}"${whole?.full ? html` open` : ''}><summary>提交内容（未经平台验证）</summary>${note || more ? html`${notice(html`${note}${more}`)}` : ''}${pre(shown)}</details>`;
}

export function missingProductionResult(detail:RunDetail):Html {
  return html`${notice(html`没有找到 start_run 留下的校验结果记录（缺：submission 等于运行记录摘要的 validation_result）。这次任务开始于 ${detail.run.started_at}；如果任务刚开始，请刷新本页再看。刷新后仍缺，再用同样的输入重新开始一个新任务，使用新的 client_key，避免返回这次的旧任务。`)}
${detail.latest===null?'':html`${notice(html`已有后续已核对的模型评论，结果记录 ${technicalCode(detail.latest.record)}；任务页在“模型评论（判断）”中单列。这份评论不能补作生产结果。`)}`}`;
}

export function sharedRunNotice(ctx: PageContext, run: RunRecord): Html {
  return canSeeRun(ctx.principal,run) ? html`` : html`${notice(html`经管理员分享（只读）`)}`;
}

async function runSharing(ctx: PageContext, run: RunRecord): Promise<Html> {
  if (!ctx.admin) return html``;
  const direct = await ctx.deps.records.authorizations.shares(ctx.principal,run.run);
  const pack = run.pack.slice(0,run.pack.lastIndexOf('@'));
  const policies = run.requirements.length && run.requirements.every(row=>row.accepted_producer==='fact')
    ? await ctx.deps.records.authorizations.shares(ctx.principal,productionShareKey(pack)) : [];
  return section('当前分享',table(['对象','受众','主体','决定时刻','理由'],[...direct,...policies].map(share=>[
    technicalCode(share.body.object),uiLabelOf('share_audience',share.body.share_audience ?? 'user'),technicalCode(share.body.subject),share.body.decided_at,share.body.note ?? '无',
  ]),'没有有效分享'));
}

function resultHeadline(result: ValidationResult, commentary = false): string {
  return `${isAbandonedResult(result)?'管理放弃（不代表目标正确）；':commentary ? '模型声明的分区（判断，未采用）：' : ''}${result.system_input?'系统交付；'+countsText(deliveryCountsOf(result.partitions),result.partitions,INTERFACE_LABELS):countsLine(result.acceptance, result.acceptance === 'accepted' ? result.partitions : undefined, INTERFACE_LABELS)}`;
}
function taskTabOf(ctx: PageContext): TaskTab {
  const asked = param(ctx, 'tab') ?? (ctx.url.searchParams.get('view') === 'record' ? 'record' : undefined);
  return (TASK_TABS as readonly string[]).includes(asked ?? '') ? asked as TaskTab : 'requirements';
}
export const RUN_HISTORY_LIMIT = 10;

export async function runPage(ctx: PageContext, runId: string): Promise<PageResult> {
  if (!RUN_ID.test(runId)) return neutralPage(ctx);
  const tab = taskTabOf(ctx);
  const olderParam = param(ctx, 'older'), before = tab === 'process' && olderParam !== undefined && olderParam.length <= 512 ? olderParam : null;
  const detail: RunDetail | null = await ctx.deps.runs.getRun(ctx.principal, runId, { history: { limit: tab === 'process' ? RUN_HISTORY_LIMIT : 1, before }, ...(tab === 'process' ? {} : { requests: 'waiting' as const }) });
  if (detail === null) return neutralPage(ctx);
  const run = detail.run;
  const renderClaim=claimBlockAtRead(detail.rule_withdrawn===true);
  const summary = definitions([
    ['运行', technicalCode(run.run)],
    [uiLabelOf('pack_kind', 'workflow'), html`${run.pack} ${technicalCode(run.pack_digest)}`],
    ...(run.product || run.version || run.build ? [['产品 / 版本 / 构建', [run.product, run.version, run.build].filter(Boolean).join(' / ')] as const] : []),
    ['锁定的知识版本', run.root === undefined ? '未锁定' : link('/console/knowledge/tree', '查看知识', { root: run.root, path: '/' })],
    ['执行人', run.runner === undefined ? '未记录' : await ctx.userName(run.runner)],
    [axisUiLabel('execution_host'), uiLabelOf('execution_host', run.host)],
    [axisUiLabel('trigger'), uiLabelOf('trigger', run.trigger)],
    ['配置者', run.configurer === undefined ? '未记录' : await ctx.userName(run.configurer)],
    ['前驱运行', run.predecessor === undefined ? '无' : link(`/console/runs/${run.predecessor}`, '查看前驱任务')],
    ['会话', run.session ?? '未记录'],
    ['开始时间', run.started_at],
    ['提交期限', run.submission_due ?? '这次任务未记录提交期限。请从此任务创建新的修订后继续。'],
    ['交付', detail.latest === null ? '尚未交付' : '已有交付结果'],
    [tooltip('边界政策', '这次任务用的是哪一版规定：哪一类对外操作在哪一类环境里允许。'), run.policy ?? '未记录'],
    ['规程内容哈希', technicalCode(run.instructions_digest)],
  ]);
  const basis = run.target_basis.length === 0 ? html`${emptyLine(html`没有`)}` : html`${run.target_basis.map(claimBlock)}`;
  const sources = table(
    [axisUiLabel('source_role'), '引用', '输入', '外部对象', '媒体类型', '名称'],
    run.sources.map((s) => [uiLabelOf('source_role', s.role), technicalCode(s.reference), s.slot ?? '', s.external ? technicalCode(s.external) : '', s.media_type ?? '', html`${s.label??''}${s.upload_declaration?html`<p>${tooltip('本次任务可读','这份原文由上传的人绑定为输入：能看到这次任务的人也读得到它（运行者、管理员、任务分享的受众），别人仍读不到。')}</p>`:''}`]),
  );
  const factOnly=run.requirements.length>0&&run.requirements.every(requirement=>requirement.accepted_producer==='fact');
  const primary=detail.latest?.result.system_input?detail.latest:factOnly?detail.production:detail.latest;
  const renderResult=(latest:NonNullable<RunDetail['latest']>,recordLabel:string,commentary=false):Html=>{
    const result = latest.result;
    const management=isAbandonedResult(result);
    const unwritten=management?result.cross_item.find(c=>c.warrant.id==='runs.engine@1'&&c.statement.data?.run_disposition==='abandon')?.statement.data?.legacy_unwritten_fields:undefined;
    return html`<p><strong>${resultHeadline(result,commentary)}</strong></p>
${management?html`<p>技术层未重新验证；原记录 ${typeof unwritten==='number'?unwritten:0} 处技术字段未写，原件仍显示“${EXIT_NOT_RECORDED}”；本投影出口仅引用本次真实处置请求。</p>`:''}
${definitions([
  [recordLabel, technicalCode(latest.record)],
  [result.system_input?'系统交付输入内容哈希':'提交内容哈希',technicalCode(result.submission)],
  ['修复轮数', `已用 ${result.rounds.used}，最多 ${result.rounds.max}`],
  ['覆盖', coverageText(result.coverage) ?? '未记录'],
  ['锁定', html`工作流 ${result.locks.pack} ${technicalCode(result.locks.pack_digest)}${result.locks.root ? html`，知识版本 ${technicalCode(result.locks.root)}` : ''}${result.locks.policy ? `，政策 ${result.locks.policy}` : ''}`],
  ['追踪', technicalCode(result.trace)],
])}
${commentary ? section('逐条模型判断（未采用）', commentaryJudgments(result,renderClaim)) : partitionGroups(result, run,renderClaim)}
${section('跨条目主张（不计入分区）', result.cross_item.length === 0 ? html`${emptyLine(html`没有`)}` : html`${result.cross_item.map(renderClaim)}`)}
${section('错误与修正', errorsTable(result.errors))}`;
  };
  const titles = await packTitles(ctx);
  const title = taskTitle(run, titles);
  const requests = (detail.requests ?? []).filter((request) => request.answered_by === null);
  const base = runPath(run.run);
  const groups = groupRequests(requests, (ctx.deps.now?.() ?? new Date()).getTime());
  const owing = groups.length === 0
    ? html`<p class="ch-meta">没有${uiLabelOf('request_status', 'waiting')}的请求。</p>`
    : html`<ul class="ch-card-owed">${groups.slice(0, 3).map((group) => html`<li><span class="ch-card-owed-count">${count(group.rows.length)}</span> <span><b>${group.missing}</b></span></li>`)}</ul>
<p class="ch-meta">${groups.length > 3 ? `另有 ${count(groups.length - 3)} 类；` : ''}${link(base, '查看全部请求', { tab: 'requests' })}</p>`;
  const outcome = html`<section class="ch-card ch-card-split" data-task-outcome><div><h2 class="ch-card-title">任务结果</h2>
<div class="ch-actions">${resultCell({ statistics: runStatistics(detail), pending: pendingCount(detail) })}</div>
${primary === null ? html`<p class="ch-meta">${factOnly ? '没有找到生产结果记录，原因见“条目”页签。' : '还没有校验结果。'}</p>` : html`<p><strong>${resultHeadline(primary.result)}</strong></p>`}</div>
<div><h2 class="ch-card-title">还需处理${requests.length > 0 ? ` · ${count(requests.length)} 条请求${uiLabelOf('request_status', 'waiting')}` : ''}</h2>${owing}</div></section>`;
  const notices = html`${sharedRunNotice(ctx,run)}${ruleWithdrawalNotice(detail)}
${detail.management?section('管理处置',html`<p>目标已放弃；来源 ${link(base,'任务',{})} ${technicalCode(detail.management.record)}。${detail.management.result?'下列为管理交付，技术终态沿用原记录，未重新验证；未知计数保留，旧缺字段只引用此次真实处置请求。':'管理交付投影尚未形成，Hub 将自动重试；旧技术结果仍在原记录中。'}</p>`):''}`;
  const counts: Partial<Record<TaskTab, number>> = { requirements: run.requirements.length, items: run.items.length, requests: requests.length, sources: run.sources.length };
  const tabs = segments('任务内容', TASK_TABS.map((key) => ({ href: href(base, key === 'requirements' ? {} : { tab: key }), label: TASK_TAB_LABEL[key], count: counts[key], current: key === tab })), 'data-task-tabs');
  let body: Html;
  if (tab === 'requirements') {
    const tally = new Map<string, Map<string, number>>();
    if (primary !== null) for (const item of DELIVERY_DISPOSITION.flatMap((partition) => primary.result.partitions[partition])) for (const r of item.requirements) {
      const row = tally.get(r.requirement) ?? new Map<string, number>(), label = statusText(r, INTERFACE_LABELS);
      row.set(label, (row.get(label) ?? 0) + 1); tally.set(r.requirement, row);
    }
    const outcomeOf = (key: string) => { const row = tally.get(key); return row === undefined ? '暂无数据' : [...row].map(([label, n]) => `${label} ${count(n)}`).join(' · '); };
    body = box(null, table(
      ['要求项', '各条目的结果', '说明', axisUiLabel('layer'), doneRuleHead(), acceptedProducerHead(), '修复轮数'],
      run.requirements.map((r) => [
        html`<b>${r.name}</b>`,
        outcomeOf(r.key),
        r.description,
        LAYER.map((layer) => `${uiLabelOf('layer', layer)}：${r.layers.includes(layer) ? '适用' : NOT_APPLICABLE}`).join('；'),
        uiLabelOf('done_rule', r.done_rule),
        uiLabelOf('accepted_producer', r.accepted_producer),
        r.repair_rounds,
      ]), '没有要求项', 'requirements'), { flush: true });
  } else if (tab === 'items') {
    const results=primary===null?(factOnly?missingProductionResult(detail):html`${emptyLine(html`还没有校验结果`)}`):renderResult(primary,factOnly?'生产结果记录（start_run 计算）':'校验结果记录');
    const commentary=factOnly&&detail.latest!==null&&detail.latest.record!==primary?.record
      ? section('模型评论（判断）',html`${notice(html`后续已核对的模型评论，以下判断不替代 start_run 计算的生产结果。`)}${renderResult(detail.latest,'模型评论结果记录',true)}${section('模型处理声明（未经平台验证）', await commentaryHandling(ctx, detail, detail.latest))}`):'';
    body = html`<div class="hub-stack" id="task-evidence">${section(axisUiLabel('delivery_disposition'), results)}
${commentary}</div>`;
  } else if (tab === 'requests') {
    body = html`${requests.length === 0 ? box(null, emptyBlock({ title: `没有${uiLabelOf('request_status', 'waiting')}的请求`, text: '这个任务下发的请求都已回应或已作废。' })) : await awaitingRequests(ctx, requests)}
${run.criterion_changes?.length?section('判据变更声明',table(['声明 / 请求','条目 / 判据','原断言','旧值 / 新值','状态 / 复核人 / 理由','接收人 / 期限','下一步'],run.criterion_changes.map(change=>[html`${code(change.declaration)}<br>${code(change.request)}`,html`${code(change.item)}<br>${code(change.criterion)}`,change.assertion,html`${pre(change.old)}${pre(change.new)}`,change.superseded_by?`由后一份提交的同名声明取代：${change.superseded_by}`:change.accepted===true?`已接受；复核人 ${change.reviewer??'未写'}；理由 ${change.reason??'未写'}`:change.accepted===false?`未接受；复核人 ${change.reviewer??'未写'}；理由 ${change.reason??'未写'}`:change.expired?'请求已过期，仍在等待作者以外的账号复核；新修订不带这条声明':'等待作者以外的账号复核中',html`${code(change.audience)}<br>${change.due}`,change.next_action]),'没有判据变更声明')):''}`;
  } else if (tab === 'process') {
    const submissionRows: unknown[][] = [];
    const wanted = param(ctx, 'submission');
    for (const s of detail.submissions) {
      const full = s.record === wanted, whole = `${href(base, { tab: 'process', ...(before === null ? {} : { older: before }), submission: s.record })}#${submissionAnchor(s.record)}`;
      const errors = full ? s.errors : s.errors.slice(0, SHOWN_SUBMISSION_ERRORS);
      submissionRows.push([
        technicalCode(s.record),
        s.received_at,
        s.acceptance === null ? '未校验（Hub 中断）' : uiLabelOf('acceptance', s.acceptance),
        s.errors.length === 0 ? '' : refusals(errors, errors.length < s.errors.length ? html`<p class="ch-refusals-more" data-more-errors>另有 ${count(s.errors.length - errors.length)} 条 · <a href="${whole}">查看全部<span class="ch-visually-hidden">错误（${s.received_at} 的提交）</span></a></p>` : ''),
        s.result ? technicalCode(s.result) : '无',
        await submissionContent(ctx, s.record, run.run, { full, href: whole, received: s.received_at }),
      ]);
    }
    const submissions = table(['提交记录', '收到时间', axisUiLabel('acceptance'), '错误', '校验结果', '提交内容（未经平台验证）'], submissionRows, '没有提交记录');
    const paging = detail.history === undefined ? html`` : html`<p class="ch-meta">本页列出 ${detail.submissions.length} 次提交，每页最多 ${detail.history.limit} 次，较早的在上${detail.history.pinned === undefined ? '' : '；第一行是当前结果对应的提交'}；撤回提示按本页列出的结果、当前结果和生产结果判断。${detail.history.next === null ? '' : html` ${link(base, '查看更早的提交', { tab: 'process', older: detail.history.next })}`}${before === null ? '' : html` ${link(base, '回到最近的提交', { tab: 'process' })}`}</p>`;
    const calls = await ctx.deps.records.callLog.query(ctx.principal, { runId: run.run, limit: 200, newestFirst: false, cursor:param(ctx,'call_cursor')??null });
    const process = await taskWaterfall(ctx, detail, param(ctx, 'call_cursor') === undefined ? calls.items : undefined);
    body = html`${process}
${section('核对', html`${paging}${submissions}`)}
${section('调用日志',html`${callTable(calls.items, ctx.admin, await names(ctx, calls.items))}${pager({ info: html`分页：本页 ${calls.items.length} 条`, next: typeof calls.next==='string' ? { href: href(base,{tab:'process',call_cursor:calls.next}), label: '下一页' } : undefined })}`)}`;
  } else if (tab === 'sources') {
    const sourcePanels=[];for(const source of run.sources)sourcePanels.push(await sourceBlock(ctx,source.reference));
    body = html`${box({title:'来源',meta:`${run.sources.length} 个`},sourcePanels.length?sourceList(sourcePanels):html`<p class="ch-meta">没有来源。</p>`)}
${section('版本来源', basis)}`;
  } else {
    const items = table(
      ['条目', '名称', '位置', '指纹', '可沿用'],
      run.items.map((item) => [technicalCode(item.id), item.label, technicalCode(item.location), item.digest ? technicalCode(item.digest) : '', item.reuse ? technicalCode(item.reuse) : '']),
      '没有条目',
    );
    const stringFields=run.items.flatMap(item=>Object.entries(item.fields).flatMap(([key,value])=>
      typeof value==='string'?[[technicalCode(item.id),code(key),pre(value)]]:[]));
    const projectedFields=stringFields.length===0?'':section('投影字符串字段（只读）',
      technical(table(['条目','字段','原文'],stringFields),'查看原文（全文，不截断）'));
    body = html`<div class="hub-stack" data-task-record>${box({title:'技术信息',meta:'供排查和对账使用'},html`<div data-technical>${summary}</div>`)}
${await runSharing(ctx,run)}
${section('来源', sources)}
${section('条目', items, undefined, run.items.length)}
${projectedFields}</div>`;
  }
  const who = run.runner === undefined ? uiLabelOf('execution_host', run.host) : await ctx.userName(run.runner);
  return {
    status: 200,
    body: page(
      ctx.chrome(title, { active: 'tasks', crumbs: [{href:href('/console/runs'),label:'任务'}], facts: [...(run.product || run.version || run.build ? [[run.product, run.version, run.build].filter(Boolean).join(' / ')] : []), `执行人 ${who}`, html`开始于 ${when(run.started_at)}`] }),
      pageLayout(html`${liveModule('task', ['task.updated', 'request.updated'], html`${outcome}${notices}`, { run: run.run })}
${tabs}
${liveModule('task-record', ['task.updated', 'request.updated'], html`<div class="hub-stack" data-task-tab="${tab}">${body}</div>`, { run: run.run })}`,{inspector:null}),
    ),
  };
}

export async function names(ctx: PageContext, lines: readonly CallLogLine[]): Promise<Map<string, string>> {
  const unique = [...new Set(lines.flatMap((line) => (line.user === null ? [] : [line.user])))];
  const resolved = await Promise.all(unique.map(async (id) => [id, await ctx.userName(id)] as const));
  return new Map(resolved);
}

export function callTable(lines: readonly CallLogLine[], admin: boolean, users: ReadonlyMap<string, string>,selection?:{path:string;params:Record<string,string>;selected?:string;compact?:boolean}): Html {
  const compact = selection?.compact === true;
  const headers = ['时间', '成员', '工具', axisUiLabel('call_result'), axisUiLabel('acceptance'), '错误码', '耗时（毫秒）', '任务', ...(compact ? [] : ['追踪', '会话', '参数摘要（字节）'])];
  if (admin) headers.push('管理员备注');
  return table(
    headers,
    lines.map((line) => {
      const row: unknown[] = [
        selection?link(selection.path,when(line.at),{...selection.params,call:line.digest}):when(line.at),
        line.user === null ? '未记录' : (users.get(line.user) ?? line.user),
        toolCell(line.tool),
        uiLabelOf('call_result', line.call_result),
        line.acceptance === null ? '' : uiLabelOf('acceptance', line.acceptance),
        line.error_code ?? '',
        line.duration_ms,
        line.run === null ? '' : link(`/console/runs/${line.run}`, html`查看任务<span class="ch-visually-hidden">（${line.at} 的调用）</span>`),
        ...(compact ? [] : [technicalCode(line.trace_id), line.session ?? '', html`${technicalCode(line.args_digest.slice(0, 16))}（${line.args_size}）`]),
      ];
      if (admin) row.push(line.admin_reasons?.length?html`${line.admin_note??''}${fold(`完整理由（${line.admin_reasons.length} 条）`,html`<ol>${line.admin_reasons.map(reason=>html`<li>${pre(reason)}</li>`)}</ol>`,{compact:true})}`:line.admin_note??'');
      return row;
    }),
    '没有调用',
    'calls',selection?{selected:lines.findIndex(line=>line.digest===selection.selected),hrefs:lines.map(line=>selection.path+'?'+new URLSearchParams({...selection.params,call:line.digest}))}:undefined,
  );
}