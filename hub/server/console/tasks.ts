import {timeline,comparisons} from './charts.ts';
import {technicalCode} from './presentation.ts';
import { count } from './numbers.ts';
// The tasks of the console (the design canvas's 任务 board): a run with the result display rule 20 derives, its head and the
// waterfall of what happened, built only from what the Hub recorded: the call log lines of the run (each bar is the Hub's
// time on one call; the gap before a submission is Circle's own time, which the Hub does not observe), the Hub's checks of
// the authoritative result, the requests with their audience and due time, the dispatch jobs (administrators only) and the
// result. A time the Hub did not record is not drawn.
import { LAYER, VERDICT, uiLabelOf, type EffectOutcome, type RequestStatus, type RunPhase } from '../../../contracts/generated/vocabulary.ts';
import { TOOLS } from '../../../contracts/src/tools.ts';
import type { RunRecordView } from '../../../contracts/src/run.ts';
import { isUnknownVerdict, type LayerResult, type RequirementResult } from '../../../contracts/src/validation.ts';
import type { RunDetail, RunRequestView, RunStatistics } from '../../ports.ts';
import type { CallLogLine } from '../../records/api.ts';
import {runStatistics} from '../../runs/api.ts';
import { code, html, link, type Html } from './html.ts';
import { pendingCount, phaseOf, primaryResult, statisticsDot, statisticsFill, taskChip } from './status.ts';
import { card, kpi, chip, duration, when, fullTime, clock, localMinute, type DotState } from './ui.ts';
import type { PageContext } from './context.ts';
import { environmentState } from './connections.ts';
import { BASE } from 'circle-design/base';
import { INSPECTOR_PARTS } from 'circle-design/components/inspector';
import { statsClass } from 'circle-design/components/stat';

export interface TaskRow {
  run: RunRecordView;
  /** Null when the run could not be read just now; its result is then not shown. */
  statistics: RunStatistics | null;
  phase: RunPhase | null;
  pending: number;
  lastActivityAt?: string;
}

async function pooled<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/** The detail of each run, to derive its result; a run that cannot be read is listed without one. */
export async function loadTasks(ctx: PageContext, runs: readonly RunRecordView[]): Promise<TaskRow[]> {
  if (!runs.length) return [];
  if (ctx.deps.runs.getRunStatisticsBatch) {
    try {
      const stats = await ctx.deps.runs.getRunStatisticsBatch(ctx.principal, runs.map((run) => run.run));
      return runs.map((run) => {
        const statistics = stats.get(run.run) ?? null;
        return { run, statistics, phase: statistics?.phase ?? null, pending: statistics?.pending ?? 0 };
      });
    } catch {
      // Fall back to bounded per-run statistics so one unexpected fault never hides the whole list.
    }
  }
  return pooled(runs, 4, async (run) => {
    let statistics: RunStatistics | null = null;
    try {
      if (ctx.deps.runs.getRunStatistics) statistics = await ctx.deps.runs.getRunStatistics(ctx.principal, run.run);
      else { const d = await (ctx.deps.runs.getRunSummary?.(ctx.principal, run.run) ?? ctx.deps.runs.getRun(ctx.principal, run.run)); statistics = d ? runStatistics(d) : null; }
    } catch { statistics = null; }
    return { run, statistics, phase: statistics?.phase ?? null, pending: statistics?.pending ?? 0 };
  });
}

/** The unanswered requests of the listed tasks: a page never needs the requests of any other run. */
export async function waitingRequests(ctx: PageContext, tasks: readonly TaskRow[]): Promise<RunRequestView[]> {
  if (!tasks.length) return [];
  if (ctx.deps.runs.listWaitingRequestsForRuns) {
    return (await ctx.deps.runs.listWaitingRequestsForRuns(ctx.principal, tasks.map((task) => task.run.run))).filter((r) => r.answered_by === null);
  }
  if (!ctx.deps.runs.listRequests) return [];
  return (await pooled(tasks, 4, (task) => ctx.deps.runs.listRequests!(ctx.principal, task.run.run, { waiting: true }))).flat().filter((r) => r.answered_by === null);
}

/**
 * `id@version` to the pack's title, for the packs the reader may list, and the id alone to the title of its newest listed
 * version: a task that ran on a version no longer listed keeps the name the workflow has now.
 */
export async function packTitles(ctx: PageContext): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const newest = new Map<string, string>();
  try {
    for (const pack of await ctx.deps.packs.list(ctx.principal)){
      const space=pack.space??'team';
      titles.set(`${space}/${pack.id}@${pack.version}`,pack.title);
      if(space==='team')titles.set(`${pack.id}@${pack.version}`,pack.title);
      const known=newest.get(`${space}/${pack.id}`);
      if(known===undefined||known.localeCompare(pack.version,undefined,{numeric:true})<0){
        newest.set(`${space}/${pack.id}`,pack.version);
        titles.set(`${space}/${pack.id}`,pack.title);
        if(space==='team')titles.set(pack.id,pack.title);
      }
    }
  } catch {
    // Titles are a convenience: without them the pack id is shown.
  }
  return titles;
}

export const packIdOf = (ref: string): string => (ref.includes('@') ? ref.slice(0, ref.lastIndexOf('@')) : ref);

export function taskTitle(run: Pick<RunRecordView, 'pack'|'pack_space'>, titles: ReadonlyMap<string, string>): string {
  const space=run.pack_space??'team', id=packIdOf(run.pack);
  return titles.get(`${space}/${run.pack}`) ?? (space==='team'?titles.get(run.pack):undefined) ?? titles.get(`${space}/${id}`) ?? (space==='team'?titles.get(id):undefined) ?? '工作流名称暂不可读';
}

export function resultCell(row: Pick<TaskRow, 'statistics' | 'pending' | 'lastActivityAt'>): Html {
  const awaiting = row.statistics?.phase === 'awaiting' && row.lastActivityAt
    ? html` <span class="${BASE.meta}">还没有提交结果（最近一次活动 ${localMinute(row.lastActivityAt)}）</span>`
    : '';
  return html`${taskChip(row.statistics)}${row.statistics?.disposition === 'accepted' && row.pending > 0 ? html` ${chip(`${row.pending} 项未决`, 'unknown')}` : ''}${awaiting}`;
}

// ---------------------------------------------------------------- the head of one task

export async function taskHead(ctx: PageContext, detail: RunDetail, titles: ReadonlyMap<string, string>): Promise<Html> {
  const run = detail.run;
  const statistics = runStatistics(detail);
  const pending = pendingCount(detail);
  const who = run.runner === undefined ? uiLabelOf('execution_host', run.host) : await ctx.userName(run.runner);
  const line = [run.product, run.version, run.build].filter(Boolean).join(' / ');
  return card(null, html`<div class="dhead"><div class="grow">
<div class="${BASE.actions}"><h2 class="${INSPECTOR_PARTS.title}" title="需人工处理的事项在对应的客户端中完成">${taskTitle(run, titles)}</h2>${resultCell({ statistics, pending })}</div>
<p class="${BASE.meta}">工作流 ${taskTitle(run,titles)}${line ? ` · ${line}` : ''} · 执行人 ${who} · 开始于 ${when(run.started_at)}</p>
</div></div>`);
}

// ---------------------------------------------------------------- the waterfall

/** One step of a task's waterfall: times in milliseconds since the epoch, a fill class and a dot state for the page. */
export interface Step {
  name: string;
  sub: string;
  fill: string;
  dot: DotState;
  start: number;
  end: number;
  /** A moment rather than a span. */
  point?: boolean;
  /** Still going on: drawn to now. */
  open?: boolean;
  depth: 0 | 1;
  dur: string;
  /** How many requests one step stands for; absent on every other step. */
  count?: number;
}

/** The Chinese name of each of the six tools (contracts/src/tools.ts), by the name the protocol uses. */
export const TOOL_LABELS: ReadonlyMap<string, string> = new Map(TOOLS.map((tool) => [tool.name, tool.label]));

/** A tool of the call log by its Chinese name; a protocol method that is not a tool keeps its name. */
export const toolName = (tool: string): string => TOOL_LABELS.get(tool) ?? tool;

function callDot(line: CallLogLine): DotState {
  if (line.call_result !== 'ok') return 'down';
  if (line.acceptance === 'not_accepted') return 'warn';
  return 'ok';
}

function callSub(line: CallLogLine, run: RunRecordView): string {
  const parts: string[] = [];
  if (line.tool === 'start_run') parts.push('工作流启动');
  if (line.acceptance !== null) parts.push(uiLabelOf('acceptance', line.acceptance));
  if (line.call_result !== 'ok') parts.push(uiLabelOf('call_result', line.call_result));
  if (line.error_code !== null) parts.push(line.error_code);
  return parts.join(' · ');
}

/** The colour of a requirement's checks: a failure first, then unknown, then a judgment still to be made, else passed. */
function requirementLook(results: readonly RequirementResult[]): { fill: string; dot: DotState } {
  const layers = results.flatMap((r) => r.layers);
  if (layers.some((l) => l.verdict === 'fail' || l.verdict === 'error')) return { fill: 'fill-fail', dot: 'down' };
  if (layers.some((l) => isUnknownVerdict(l)) || results.some((r) => r.status === 'pending')) return { fill: 'fill-wait', dot: 'unknown' };
  if (layers.some((l) => l.verdict === 'pass' && l.confirmed === false)) return { fill: 'fill-hand', dot: 'info' };
  return { fill: 'fill-hub', dot: 'ok' };
}

/** Each declared layer with the count of every verdict its items reached, in vocabulary order. */
function layerSummary(results: readonly RequirementResult[]): string {
  const out: string[] = [];
  for (const layer of LAYER) {
    const found: LayerResult[] = results.flatMap((r) => r.layers.filter((l) => l.layer === layer));
    if (found.length === 0) continue;
    const counts = VERDICT.map((verdict) => [verdict, found.filter((l) => l.verdict === verdict).length] as const).filter(([, n]) => n > 0);
    const words = counts.map(([verdict, n]) => `${uiLabelOf('verdict', verdict)} ${n}`);
    out.push(`${uiLabelOf('layer', layer)}：${words.join('、')}`);
  }
  return out.join(' · ');
}

const DISPATCH_DOT: Readonly<Record<EffectOutcome, DotState>> = { issued: 'info', effective: 'ok', read_back_consistent: 'ok', read_back_mismatch: 'down', target_rejected: 'down', not_dispatched: 'idle', proven_not_executed: 'idle', unknown: 'unknown' };

export async function taskSteps(ctx: PageContext, detail: RunDetail, calls: readonly CallLogLine[], now: number): Promise<Step[]> {
  const run = detail.run;
  const steps: Step[] = [];
  const lines = [...calls].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let previousEnd: number | null = null;
  for (const line of lines) {
    const end = Date.parse(line.at);
    const start = end - line.duration_ms;
    if (line.tool === 'submit_result' && previousEnd !== null && start - previousEnd > 1000) {
      steps.push({ name: '调用间未观测区间', sub: '不代表客户端计算耗时或执行位置', fill: 'fill-circle', dot: 'idle', start: previousEnd, end: start, depth: 0, dur: duration(start - previousEnd) });
    }
    steps.push({ name: toolName(line.tool), sub: callSub(line, run), fill: line.call_result === 'ok' ? 'fill-circle' : 'fill-fail', dot: callDot(line), start, end, depth: 0, dur: duration(line.duration_ms) });
    previousEnd = end;
  }

  const primary = primaryResult(detail);
  const recordTime = async (digest: string): Promise<number | null> => {
    try {
      const record = await ctx.deps.records.store.get(digest);
      return record === null ? null : Date.parse(record.created_at);
    } catch {
      return null;
    }
  };
  // The Hub's checks happen inside the call that produced the result: start_run for a production result, else the latest
  // accepted submission.
  let resultAt: number | null = null;
  if (primary !== null) {
    const producing = primary === detail.production
      ? lines.find((line) => line.tool === 'start_run' && line.call_result === 'ok')
      : [...lines].reverse().find((line) => line.tool === 'submit_result' && line.acceptance === 'accepted');
    resultAt = producing === undefined ? await recordTime(primary.record) : Date.parse(producing.at);
  }
  if (primary !== null && primary.result.acceptance === 'accepted' && resultAt !== null) {
    const items = Object.values(primary.result.partitions).flat();
    const all = items.flatMap((item) => item.requirements);
    steps.push({ name: 'Hub 校验', sub: `${items.length} 个条目 · ${run.requirements.length} 个要求项`, fill: 'fill-group', dot: requirementLook(all).dot, start: resultAt, end: resultAt, point: true, depth: 0, dur: '' });
    for (const requirement of run.requirements) {
      const results = all.filter((r) => r.requirement === requirement.key);
      if (results.length === 0) continue;
      const look = requirementLook(results);
      steps.push({ name: requirement.name, sub: layerSummary(results), fill: look.fill, dot: look.dot, start: resultAt, end: resultAt, point: true, depth: 1, dur: '' });
    }
  }

  // Requests of one kind, to one recipient, in one state are one step with their number (decision 151: equal rows are
  // merged). A task submitted 56 times had issued 3,920 requests, nearly all of them voided since; each was a row of its
  // own, drawn three times, after a read of its record. A group reads its first and its last record only: requests are
  // listed in the order they were issued.
  const groups = new Map<string, { kind: RunRequestView['kind']; audience: string; state: RequestStatus; rows: RunRequestView[] }>();
  for (const request of detail.requests ?? []) {
    const open = request.answered_by === null, due = Date.parse(request.due);
    const state: RequestStatus = open ? (Number.isFinite(due) && due < now ? 'overdue' : 'waiting') : request.superseded ? 'superseded' : 'answered';
    const key = `${request.kind}\n${request.audience}\n${state}`;
    const group = groups.get(key) ?? { kind: request.kind, audience: request.audience, state, rows: [] };
    group.rows.push(request); groups.set(key, group);
  }
  for (const group of groups.values()) {
    const first = (await recordTime(group.rows[0].record)) ?? Date.parse(run.started_at);
    const last = group.rows.length === 1 ? first : (await recordTime(group.rows[group.rows.length - 1].record)) ?? first;
    const open = group.state === 'waiting' || group.state === 'overdue';
    const audience = /^usr_[0-9a-z]{26}$/.test(group.audience) ? await ctx.userName(group.audience) : group.audience;
    const dues = group.rows.map((request) => request.due).sort();
    const many = group.rows.length > 1;
    steps.push({
      name: uiLabelOf('request_kind', group.kind),
      sub: `接收人 ${audience} · ${many ? `${count(group.rows.length)} 条 · 最早期限` : '期限'} ${fullTime(dues[0])} · ${uiLabelOf('request_status', group.state)}`,
      fill: open ? 'fill-wait' : 'fill-pass',
      dot: open ? (group.state === 'overdue' ? 'down' : 'warn') : 'ok',
      start: Math.min(first, last),
      end: open ? now : Math.max(first, last),
      point: !open && first === last,
      open,
      depth: 0,
      dur: open ? uiLabelOf('request_status', 'waiting') : '',
      count: group.rows.length,
    });
  }

  if (ctx.admin && (!run.pack_space||run.pack_space==='team') && ctx.deps.dispatch !== undefined) {
    try {
      const jobs = await ctx.deps.dispatch.jobs(ctx.principal, run.run);
      // The environment each job went to, and its state now, when the registry can be read.
      const environments = jobs.some((job) => job.executor !== undefined) ? await ctx.deps.dispatch.executors(ctx.principal).catch(() => []) : [];
      for (const job of jobs) {
        const at = resultAt ?? Date.parse(run.started_at);
        const parts = [uiLabelOf('effect_outcome', job.outcome)];
        const environment = environments.find((e) => e.id === job.executor);
        if (environment !== undefined) parts.push(`运行环境 ${environment.target}（当前${environmentState(environment).text}）`);
        // A job that holds its environment without an open disposition request has not been declared unconfirmed: its
        // result has not arrived yet (D03 R[1], R[7]: the target is frozen with the disposition request).
        const held = environment?.state?.holding?.find((holder) => holder.job === job.job);
        if (job.frozen) parts.push(held !== undefined && !held.frozen ? '等待执行结果中，不可重发' : '运行环境已冻结，不可重发');
        if (job.disposition !== undefined) parts.push(`处置：${uiLabelOf('disposition', job.disposition)}`);
        steps.push({ name: '在运行环境上执行', sub: parts.join(' · '), fill: job.outcome === 'unknown' ? 'fill-unknown' : 'fill-hub', dot: DISPATCH_DOT[job.outcome], start: at, end: at, point: true, depth: 0, dur: '' });
      }
    } catch {
      steps.push({ name: '在运行环境上执行', sub: '执行记录暂不可用', fill: 'fill-unchecked', dot: 'idle', start: resultAt ?? Date.parse(run.started_at), end: resultAt ?? Date.parse(run.started_at), point: true, depth: 0, dur: '' });
    }
  }

  const statistics = runStatistics(detail);
  const resultMoment = resultAt ?? (lines.length > 0 ? Date.parse(lines[lines.length - 1].at) : Date.parse(run.started_at));
  steps.push({ name: '任务结果', sub: uiLabelOf('run_phase', statistics.phase), fill: statisticsFill(statistics), dot: statisticsDot(statistics), start: resultMoment, end: resultMoment, point: true, depth: 0, dur: '' });
  return steps;
}

/** The execution process of one task, then its longest steps. */
export async function taskWaterfall(ctx: PageContext, detail: RunDetail, read?: readonly CallLogLine[]): Promise<Html> {
  const now = (ctx.deps.now?.() ?? new Date()).getTime();
  let calls: readonly CallLogLine[] = read ?? [];
  let callsShown = true;
  if (read === undefined) {
    try {
      calls = (await ctx.deps.records.callLog.query(ctx.principal, { runId: detail.run.run, limit: 200, newestFirst: false })).items;
    } catch {
      callsShown = false;
    }
  }
  const steps = await taskSteps(ctx, detail, calls, now);
  const started = Date.parse(detail.run.started_at);
  const t0 = Math.min(started, ...steps.map((s) => s.start).filter(Number.isFinite));
  let t1 = Math.max(...steps.map((s) => s.end).filter(Number.isFinite), t0);
  if (t1 - t0 < 1000) t1 = t0 + 1000;
  const open = steps.some((s) => s.open === true);
  const toolCalls = calls.length;
  const pending = pendingCount(detail);
  const waiting = steps.filter((s) => s.open === true).reduce((sum, s) => sum + (s.count ?? 1), 0);
  const total = calls.length === 0 ? null : Date.parse([...calls].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0].at) - Math.min(...calls.map((c) => Date.parse(c.at) - c.duration_ms));
  const summary=html`<div class="${statsClass({ plain: true })}">${kpi('工具调用',toolCalls)}${kpi('条目',detail.run.items.length)}${kpi('未决项',pending)}${kpi(uiLabelOf('request_status','waiting'),waiting)}${kpi('从第一次调用到最后一次',total===null?'暂无数据':duration(total))}</div>`;
  const process=card({title:'执行过程',hint:'工具调用跨度是 Hub 处理时间；调用间空档未由 Hub 观测，不代表客户端计算耗时或执行位置。等待回应中的右端是当前截至时间。执行标记按核对时间（缺失时按任务起点）定位，不表示执行完成时间。'},html`${summary}${timeline('执行过程',steps.map(s=>({label:s.name,detail:[s.sub,s.dur].filter(Boolean).join(' · '),start:s.start,end:s.end,point:s.point})),open?'截至 '+clock(now):clock(t0)+' 至 '+clock(t1))}${callsShown?'':html`<p class="${BASE.meta}">调用记录暂不可用，只显示 Hub 校验与请求。</p>`}`);
  const slow=[...calls].sort((a,b)=>b.duration_ms-a.duration_ms).slice(0,3);
  const longest=slow.length?comparisons('耗时最长的调用',slow.map(line=>({label:toolName(line.tool),value:line.duration_ms})),undefined,{rows:'调用',column:'耗时（毫秒）',unit:'毫秒'}):'';
  return html`${process}${longest === '' ? '' : html`<div>${longest}</div>`}`;
}

/** A tool of the call log by its Chinese name, with the name the protocol uses (a method that is not a tool shows only that). */
export function toolCell(tool: string): Html {
  const label = TOOL_LABELS.get(tool);
  return label === undefined ? code(tool) : html`${label} ${code(tool)}`;
}

/** A link to the full record of a run, for the list rows. */
export function runLink(run: Pick<RunRecordView, 'run'>, text: unknown): Html {
  return link(`/console/runs/${run.run}`, text);
}
