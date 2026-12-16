// 运行状况 (decision 146, step 3 of docs/hub-r4-tasks/observability.md; the ninth place, decision 147): how the running Hub is
// doing, for administrators. It answers what a person would otherwise go to the server for: how busy it is, what it does when
// nobody uses it, what it was doing when it crashed. Diagnostic data: never grounds for anything (B08 R[5]).
//
// Reporting on load must not add to it (design section 10). So this page is a fixed number of statements, each bounded by a
// time window and a row limit and aggregated in SQL (the readers of hub/health and hub/telemetry say which index each runs
// off); a curve is a fixed number of points however long the deployment has run; only one crash is opened at a time; the
// page has no live updates; and `serve` gives its reads a connection of their own with a statement timeout, so they neither
// wait in the business pool nor take a connection from it. The one read through the records is the names of the accounts of
// the opened crash, by id. console-health.test.ts holds the statements and rows constant.
//
// Unknown stays 未知: a reading that failed or was never taken is not 0, and a read that failed here is not an empty table.
import { isTraceOrigin, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { KIND_TEXT, MAX_CLIENT_NAMES, RETENTION_MS, type CurvePoint, type HealthReader, type HealthSummary, type NumericField, type ReleaseRun, type ReportSummary, type StoredProcessEvent } from '../../health/api.ts';
import { MAX_ROOTS_READ, MAX_ROUNDS_READ, QUEUE_ROWS, TIMED_BACKGROUND_STEPS, type BackgroundStep, type BackgroundTotal, type ClientTotal, type ClientTotals, type ReleaseTotal, type TraceReader, type WriterStats } from '../../telemetry/api.ts';
import { BASE } from 'circle-design/base';
import { FIGURE_PARTS } from 'circle-design/components/chart-parts';
import { ROW_PARTS } from 'circle-design/components/list-row';
import { statClass, STAT_PARTS } from 'circle-design/components/stat';
import { whenClass } from 'circle-design/components/time';
import { curve, viewSwitch, type Curve } from './charts.ts';
import { hoverTime, size } from './format.ts';
import { code, emptyBlock, href, html, link, page, pageLayout, table, type Html } from './html.ts';
import type { PageContext, PageResult } from './context.ts';
import { evidence, facts, fold, technical, technicalCode } from './presentation.ts';
import { storageFacts, type HubFacts } from './settings.ts';
import { segments } from './components.ts';
import { DAY_MS } from './params.ts';
import { board, box, chip, clock, count, dot, duration, foldedRow, icon, listTable, rowChevron, rowList, when, type Row } from './ui.ts';

/** What the page reads; `serve` gives one. A Hub without it says 未知 everywhere, not 0. */
export interface HealthPageSources {
  health: HealthReader;
  traces: TraceReader;
  /** The trace writer's numbers of this process; null before it started. */
  writer(): WriterStats | null;
}
const GB = 1024 ** 3;
const LEASE_HOLD_MS = 24 * 60 * 60 * 1000;
const STALE_MS = 7 * DAY_MS;
const DISK_LOW_BYTES = 5 * GB;
/** The curves of the last 24 hours: 288 points of 5 minutes, whatever the table holds. */
const CURVE_POINTS = 288;
const POINT_MS = DAY_MS / CURVE_POINTS;
const POINTS_PER_HOUR = 12;
/** Points one read-out of a 24-hour curve covers: half an hour. */
const POINTS_PER_READOUT = 6;
/** The curves before a crash: 5 minutes at the sampler's 10 seconds. */
const CRASH_WINDOW_MS = 300_000;
const CRASH_POINTS = 30;
const EVENTS_SHOWN = 20;
const EVENTS_COUNTED = 10_000;
const REQUESTS_SHOWN = 20;
const CLIENTS_SHOWN = 30;
const RELEASES_SHOWN = 5;
const RELEASE_EVENTS_READ = 10_000;

/** Display names until the model has these (hub/telemetry README, needs): the wording of the approved draft. */
const TASK_LABEL: Readonly<Record<BackgroundStep, string>> = { 'maintain-runs': '运行维护', 'index-citations': '引用索引', 'summarize-results': '补写结果摘要', 'index-knowledge': '知识搜索索引', 'sync-knowledge': '知识同步', 'poll-console': '控制台实时轮询', 'clean-staging': '清理暂存', 'renew-lease': '续租约', 'project-document': '投影文档', 'purge-traces': '清理追踪', 'renew-bot-credential': '续机器人凭据' };
const TIMED: ReadonlySet<string> = new Set(TIMED_BACKGROUND_STEPS);
/** Node's own words for a fatal error; anything else is shown as it stands. */
const CRASH_REASON: ReadonlyMap<string, string> = new Map([['Allocation failed - JavaScript heap out of memory', 'JavaScript 堆耗尽']]);

const UNKNOWN = html`<span class="${BASE.unknown}">未知</span>`;
const unknown = (hint?: string): Html => (hint === undefined ? UNKNOWN : html`<span class="${BASE.unknown}" title="${hint}">未知</span>`);
const shown = <T>(value: number | null | undefined, format: (value: number) => T): T | Html => (value === null || value === undefined ? UNKNOWN : format(value));
const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`;
const percent1 = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`;
const gb = (value: number): string => (value === 0 ? '0' : (value / GB).toFixed(1));
const two = (n: number): string => String(n).padStart(2, '0');
const stamp = (at: string | number): Html => {
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  return html`<time class="${whenClass({ mono: true })}" datetime="${iso}" title="${hoverTime(iso)}">${clock(iso)}</time>`;
};
/** A period as the table says it: one unit, since it is an observed median and not a setting. */
function period(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} 秒`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} 分`;
  return `${Math.round(ms / 3_600_000)} 小时`;
}

/** The next round number at or above what was read: a quiet curve must not look like a busy one. */
function axisTop(values: readonly (number | null)[], least: number): number {
  const peak = Math.max(least, ...values.filter((value) => value !== null));
  const power = 10 ** Math.floor(Math.log10(peak));
  return [1, 2, 5, 10].map((step) => step * power).find((top) => top >= peak)!;
}
/** The same for bytes on an axis written in GB, whose round numbers are not those of bytes. */
const byteTop = (values: readonly (number | null)[]): number => axisTop(values.map((value) => (value === null ? null : value / GB)), 1) * GB;
const ticksOf = (top: number): number[] => [...new Set([0, top / 2, top])];

/** Names a time on a 24-hour curve. */
function pointLabel(at: number, now: Date): string {
  const day = new Date(at);
  const today = day.getFullYear() === now.getFullYear() && day.getMonth() === now.getMonth() && day.getDate() === now.getDate();
  return `${today ? '今天' : '昨天'} ${two(day.getHours())}:${two(day.getMinutes())}`;
}

interface Line {
  label: string;
  tableLabel?:string;
  tableValue?:(value:number)=>unknown;
  className?: string;
  field: Exclude<keyof CurvePoint, 'at' | 'last_at' | 'samples' | 'failed' | 'dropped'>;
}

type CurveHead = Pick<Curve, 'title' | 'note' | 'max' | 'ticks' | 'tick' | 'value' | 'marks'>;

/** A 24-hour curve from the points of the reader; its read-outs show the half hours and its table the hours, each the largest of its points (`least`: the smallest). */
function dayCurve(points: readonly CurvePoint[], now: Date, lines: readonly Line[], head: CurveHead, least = false): Html {
  const stamps = points.map((point) => Date.parse(point.at));
  const fold = (values: readonly (number | null)[]): number | null => {
    const read = values.filter((value) => value !== null);
    return read.length === 0 ? null : least ? Math.min(...read) : Math.max(...read);
  };
  const hours = Array.from({ length: Math.ceil(points.length / POINTS_PER_HOUR) }, (_, hour) => points.slice(hour * POINTS_PER_HOUR, (hour + 1) * POINTS_PER_HOUR));
  const axis = [0, 72, 144, 216, CURVE_POINTS - 1].map((index) => [index, pointLabel(stamps[index]!, now).slice(-5)] as const);
  return curve({
    ...head,
    untitled: true,
    switched: true,
    note:[head.note,`曲线每 5 分钟${least?'取最小值':'取最大值'}；提示每 30 分钟、表格每小时分别${least?'取最小值':'取最大值'}。缺测保持未知。`].filter(Boolean).join(' '),
    labels: stamps.map((at) => pointLabel(at, now)),
    series: lines.map((line) => ({ label: line.label, ...(line.className ? { className: line.className } : {}), values: points.map((point) => point[line.field]) })),
    xLabels: axis,
    hoverEvery: POINTS_PER_READOUT,
    least,
    table: {
      head: ['时间', ...lines.map((line) => line.tableLabel??`${line.label}（${least ? '最小' : '最大'}）`)],
      rows: hours.map((slice) => [pointLabel(Date.parse(slice[0]!.at), now), ...lines.map((line) => {
        const value = fold(slice.map((point) => point[line.field]));
        return value === null ? '未知' : (line.tableValue??head.value)(value);
      })]),
    },
  });
}

/** A resource: its value now and what it is, its other readings, and its last 24 hours. */
function resourceCard(input: { id: string; title: string; hint?: string; value: unknown; unit?: string | null; label: unknown; note?: unknown; failure?: string | null; figure: Html }): Html {
  return box({ title: input.title, hint: input.hint, tail: viewSwitch(`health-${input.id}`, input.title) }, html`<div class="hub-stack hub-resource"><div class="${statClass()}"><span class="${STAT_PARTS.value}">${input.value}${input.unit ? html`<span class="${STAT_PARTS.unit}"> ${input.unit}</span>` : ''}</span><span class="${STAT_PARTS.label}">${input.label}</span>${input.note === undefined ? '' : html`<span class="${STAT_PARTS.note}">${input.note}</span>`}${input.failure ? html`<span class="${STAT_PARTS.note}">${input.failure}</span>` : ''}</div>${input.figure}</div>`);
}

function resourceCards(summary: HealthSummary | null, points: readonly CurvePoint[], crashes: readonly StoredProcessEvent[], now: Date): Html {
  const current = (field: NumericField): number | null => summary?.fields[field].current ?? null;
  const failed = (...readings: readonly string[]): string | null => {
    const samples = Math.max(0, ...readings.map((reading) => summary?.failed_reads[reading] ?? 0));
    return samples === 0 ? null : `近 24 小时 ${count(samples)} 个样本读取失败`;
  };
  const start = Date.parse(points[0]!.at);
  const inWindow = crashes.map((event) => Math.floor((Date.parse(crashTime(event)) - start) / POINT_MS)).filter((index) => index >= 0 && index < points.length);
  // Only the newest crash is named: several names would overprint, and each still has its line.
  const marks = inWindow.map((index, order) => ({ index, label: order === 0 ? '异常退出' : '', side: index < 72 ? ('right' as const) : ('left' as const) }));
  const values = (field: Line['field']) => points.map((point) => point[field]);
  const counts = (fields: readonly Line['field'][], limit: number | null): Pick<Curve, 'max' | 'ticks' | 'tick' | 'value'> => {
    // An even top: the tick halfway must be a whole number, or the axis would round it and lie about where its line is.
    const max = Math.ceil(Math.max(axisTop(fields.flatMap(values), 2), limit ?? 0) / 2) * 2;
    return { max, ticks: ticksOf(max), tick: count, value: count };
  };
  const delay = current('event_loop_delay_max_ms'), heap = current('heap_used_bytes'), limit = current('heap_limit_bytes');
  const delayTop = axisTop(values('event_loop_delay_max_ms'), 100);
  const heapTop = limit ?? byteTop(values('heap_used_bytes'));
  const main = resourceCard({
    id: 'loop', title: '主线程', hint: '延迟是主线程被占住的最长时间，曲线每 5 分钟取最大值。', value: shown(delay, duration), label: '延迟 · 最近 10 秒里最长的一次',
    note: html`占用 ${shown(current('event_loop_utilization'), percent)} · CPU ${shown(current('process_cpu_ratio'), percent)}`,
    failure: failed('event-loop', 'cpu'),
    figure: dayCurve(points, now, [{ label: '延迟最大值', field: 'event_loop_delay_max_ms',tableLabel:'延迟最大值（毫秒）',tableValue:value=>value }], { title: '近 24 小时 · 延迟最大值（毫秒）', max: delayTop, ticks: ticksOf(delayTop), tick: (value) => count(Math.round(value)), value: duration, marks }),
  });
  const memory = resourceCard({
    id: 'memory', title: '内存', hint: '曲线每 5 分钟取最大值。', value: shown(heap, size), unit: limit === null ? null : `/ 上限 ${size(limit)}`,
    label: '堆已用',
    note: html`常驻内存 ${shown(current('rss_bytes'), size)} · 垃圾回收暂停 ${shown(current('gc_pause_ms'), duration)}`,
    failure: failed('memory'),
    figure: dayCurve(points, now, [{ label: '堆已用', field: 'heap_used_bytes' }], { title: '近 24 小时 · 堆已用（GB）', max: heapTop, ticks: ticksOf(heapTop), tick: gb, value: size, marks }),
  });
  const sandboxLimit = current('sandbox_limit');
  const sandbox = resourceCard({
    id: 'sandbox', title: '沙箱', hint: '运行工作流检查程序的隔离环境。累计数从本次启动算起。', value: shown(current('sandbox_running'), count), unit: sandboxLimit === null ? null : `/ 上限 ${count(sandboxLimit)}`, label: '运行中',
    note: html`排队 ${shown(current('sandbox_waiting'), count)} · 超时累计 ${shown(current('sandbox_timeouts'), count)} · 队列满累计 ${shown(current('sandbox_queue_full'), count)}`,
    failure: failed('sandbox'),
    figure: dayCurve(points, now, [{ label: '运行中', className: 's1', field: 'sandbox_running' }, { label: '排队', className: 's2', field: 'sandbox_waiting' }], { title: '近 24 小时 · 运行中和排队数', ...counts(['sandbox_running', 'sandbox_waiting'], sandboxLimit) }),
  });
  const poolTotal = current('pool_total'), poolIdle = current('pool_idle'), poolLimit = current('pool_limit');
  const pool = resourceCard({
    id: 'pool', title: '数据库连接', value: poolTotal === null || poolIdle === null ? UNKNOWN : count(poolTotal - poolIdle), unit: poolLimit === null ? null : `/ 上限 ${count(poolLimit)}`, label: '使用中',
    note: html`等待 ${shown(current('pool_waiting'), count)} · 连接失败累计 ${shown(current('pool_connection_failures'), count)}`,
    failure: failed('pool'),
    figure: dayCurve(points, now, [{ label: '使用中', className: 's1', field: 'pool_in_use' }, { label: '等待', className: 's2', field: 'pool_waiting' }], { title: '近 24 小时 · 使用中和等待数', ...counts(['pool_in_use', 'pool_waiting'], poolLimit) }),
  });
  const database = resourceCard({
    id: 'database', title: '数据库', value: shown(current('pg_active_connections'), count), label: '活动连接',
    note: html`缓存命中率 ${shown(current('pg_cache_hit_ratio'), percent1)} · 锁等待 ${shown(current('pg_waiting_locks'), count)} · 死锁累计 ${shown(current('pg_deadlocks'), count)}`,
    failure: failed('postgres'),
    figure: dayCurve(points, now, [{ label: '活动连接', className: 's1', field: 'pg_active_connections' }, { label: '锁等待', className: 's2', field: 'pg_waiting_locks' }], { title: '近 24 小时 · 活动连接和锁等待', ...counts(['pg_active_connections', 'pg_waiting_locks'], null) }),
  });
  const diskTop = byteTop(values('data_free_bytes'));
  const disk = resourceCard({
    id: 'disk', title: '磁盘', hint: '曲线每 5 分钟取最小值。', value: shown(current('data_free_bytes'), size), label: '数据目录可用空间',
    note: html`I/O 等待 ${shown(current('io_wait_ratio'), percent1)}`,
    failure: failed('disk'),
    figure: dayCurve(points, now, [{ label: '可用空间', field: 'data_free_bytes' }], { title: '近 24 小时 · 可用空间（GB）', max: diskTop, ticks: ticksOf(diskTop), tick: gb, value: size }, true),
  });
  const requests = resourceCard({
    id: 'requests', title: '请求', value: shown(current('requests_in_flight'), count), label: '处理中',
    failure: failed('requests'),
    figure: dayCurve(points, now, [{ label: '处理中', field: 'requests_in_flight' }], { title: '近 24 小时 · 处理中的请求', ...counts(['requests_in_flight'], null) }),
  });
  return html`<div data-cards>${requests}${main}${memory}${sandbox}${pool}${database}${disk}</div>`;
}

const unreadable = (what: string): Html => html`<p>这次没有读出${what}，原因记在服务日志；刷新页面再读。</p>`;

function backgroundTable(tasks: readonly BackgroundTotal[] | null, now: Date): Html {
  if (tasks === null) return box({ title: '后台任务' }, unreadable('后台任务'));
  if (tasks.length === 0) return box(null, emptyBlock({ title: '还没有后台任务的记录', text: '每轮后台任务结束后记一条。' }, { card: true }));
  const often = (task: BackgroundTotal): string => !TIMED.has(task.name) ? '有事才运行' : task.gap_ms !== null ? `每 ${period(task.gap_ms)}` : task.rounds > 0 ? '只运行过一次' : '近 24 小时没有运行';
  return box({ title: '后台任务', meta: '按近 24 小时读的行数排序', hint: `读的行数和大小是近 24 小时的合计，大小只算文本列。超过 ${count(MAX_ROUNDS_READ)} 轮的任务只算最新的 ${count(MAX_ROUNDS_READ)} 轮。` }, listTable(tasks, [
    { head: '任务', nowrap: true, cell: (task) => TASK_LABEL[task.name] },
    { head: '多久一次', nowrap: true, cell: often },
    { head: '上次运行', nowrap: true, cell: (task) => when(task.last_at, now) },
    { head: '上次耗时', num: true, cell: (task) => duration(task.last_ms) },
    { head: '运行轮数', num: true, cell: (task) => `${count(task.rounds)}${task.capped ? ' 以上' : ''}` },
    { head: '读的行数', num: true, cell: (task) => count(task.db_rows) },
    { head: '读的大小', num: true, cell: (task) => size(task.db_bytes) },
  ], { name: 'background' }), { flush: true });
}

/** When a process really ended: the report's time. `at` is when the next start found out. */
function crashTime(event: StoredProcessEvent): string {
  return event.reports?.find((report) => report.dumped_at !== null)?.dumped_at ?? event.last_seen_at ?? event.at;
}

const reportOf = (event: StoredProcessEvent): ReportSummary | undefined => event.reports?.find((report) => report.readable);

function crashTitle(event: StoredProcessEvent): Html {
  const reason = reportOf(event)?.event ?? null;
  return html`${KIND_TEXT[event.kind]}${reason === null ? '' : html` · ${CRASH_REASON.get(reason) ?? evidence(reason)}`}`;
}

function runningText(event: StoredProcessEvent): Html {
  if (event.requests === null) return html`当时在处理什么：${UNKNOWN}`;
  const total = event.requests.length + event.requests_omitted;
  return total === 0 ? html`当时没有在处理的请求` : html`当时在处理 ${count(total)} 个请求`;
}

/** The accounts of a crash's requests, in one read; null when it failed. */
export type AccountNames = ReadonlyMap<string, string> | null;

function requestTable(event: StoredProcessEvent, names: AccountNames): Html {
  const crash = Date.parse(crashTime(event));
  const rows = (event.requests ?? []).slice(0, REQUESTS_SHOWN).map((request) => [
    stamp(request.started_at),
    duration(Math.max(0, crash - Date.parse(request.started_at))),
    request.origin !== null && isTraceOrigin(request.origin) ? uiLabelOf('trace_origin', request.origin) : UNKNOWN,
    code(request.name),
    request.user === null ? unknown('请求在认证之前') : names?.get(request.user) ?? UNKNOWN,
    request.trace === null ? unknown('这个请求没有带 traceparent，它的步骤随进程一起丢失') : technicalCode(request.trace),
  ]);
  return table(['开始', '崩溃时已运行', '入口', '请求', '账号', '追踪'], rows, '当时没有在处理的请求', 'inflight', undefined, { tight: true, columns: [undefined, { num: true }] });
}

function crashFacts(event: StoredProcessEvent, last: CurvePoint | undefined): Html {
  const report = reportOf(event);
  const pairs: [string, unknown][] = [
    ['崩溃时间', report?.dumped_at ? stamp(report.dumped_at) : html`${UNKNOWN}（最后一次活动 ${event.last_seen_at === null ? UNKNOWN : stamp(event.last_seen_at)}）`],
    ['下次启动', stamp(event.at)],
    ['最后样本', last?.last_at ? html`${stamp(last.last_at)}（之后没有样本）` : UNKNOWN],
    ['运行时长', shown(event.uptime_ms, duration)],
  ];
  if (report !== undefined) {
    const { heap, resource_usage: usage } = report;
    pairs.push(['堆', html`${shown(heap?.used_bytes, size)} / 上限 ${shown(heap?.limit_bytes, size)}`], ['常驻内存', shown(usage?.rss_bytes, size)], ['CPU', html`用户 ${shown(usage?.user_cpu_seconds, (value) => value.toLocaleString('en-US'))} 秒，系统 ${shown(usage?.kernel_cpu_seconds, (value) => value.toLocaleString('en-US'))} 秒`]);
  }
  const details = technical(facts([
    ...(report === undefined ? [] : [['原因', evidence(`${report.event ?? '未知'}（${report.trigger ?? '未知'}）`)], ['崩溃报告', code(report.file)]] as [string, unknown][]),
    ['进程', html`PID ${shown(event.pid, String)}${event.node_version === null ? '' : html` · ${event.node_version}`}`],
    ['发布', event.release === null ? UNKNOWN : code(event.release)],
  ]), '查看进程信息');
  return html`${facts(pairs)}${details}`;
}

function crashCurves(event: StoredProcessEvent, points: readonly CurvePoint[], requestAt: number | null): Html {
  const end = Date.parse(crashTime(event));
  const start = end - CRASH_WINDOW_MS, step = CRASH_WINDOW_MS / CRASH_POINTS;
  // One more label than points: the last is the crash itself, which has no sample and may have a report.
  const labels = Array.from({ length: CRASH_POINTS + 1 }, (_, index) => clock(start + index * step));
  const xLabels = [[0, labels[0]!], [CRASH_POINTS / 2, labels[CRASH_POINTS / 2]!], [CRASH_POINTS, labels[CRASH_POINTS]!]] as const;
  const index = requestAt === null ? null : Math.round((requestAt - start) / step);
  const marks = index === null ? [] : [{ index, label: '请求开始', side: index < CRASH_POINTS / 3 ? ('right' as const) : ('left' as const), low: true }];
  const line = (field: Line['field']): (number | null)[] => [...points.map((point) => point[field]), null];
  const rows = (values: readonly (number | null)[], text: (value: number) => string) => labels.map((label, at) => [label, values[at] === null || values[at] === undefined ? '未知' : text(values[at]!)]);
  const heap = line('heap_used_bytes'), delay = line('event_loop_delay_max_ms'), gc = line('gc_pause_ms');
  const reported = reportOf(event)?.heap?.used_bytes ?? null;
  const limit = event.heap_limit_bytes ?? reportOf(event)?.heap?.limit_bytes ?? byteTop([...heap, reported]);
  const delayTop = axisTop(delay, 100), gcTop = axisTop(gc, 100);
  const pins = reported === null ? [] : [{ index: CRASH_POINTS, value: reported, label: `崩溃报告 ${size(reported)}` }];
  const figure = (id: string, title: string, drawn: Omit<Curve, 'title' | 'labels' | 'xLabels' | 'untitled' | 'switched'>): Html => box({ title, tail: viewSwitch(`crash-${id}`, title) }, curve({ title, labels, xLabels, untitled: true, switched: true, ...drawn }));
  return html`<div data-cards>${figure('heap', '堆已用（GB）', { series: [{ label: '堆已用', values: heap }], max: limit, ticks: ticksOf(limit), tick: gb, value: size, marks, points: pins, table: { head: ['时间', '堆已用'], rows: rows(heap, size) } })}${figure('delay', '主线程延迟（毫秒）', { series: [{ label: '延迟最大值', values: delay }], max: delayTop, ticks: ticksOf(delayTop), tick: (value) => count(Math.round(value)), value: duration, marks, table: { head: ['时间', '延迟最大值'], rows: rows(delay, duration) } })}${figure('gc', '垃圾回收暂停（毫秒）', { series: [{ label: '垃圾回收暂停', values: gc }], max: gcTop, ticks: ticksOf(gcTop), tick: (value) => count(Math.round(value)), value: duration, marks, table: { head: ['时间', '垃圾回收暂停'], rows: rows(gc, duration) } })}</div>`;
}

/** What the opened crash needs beyond its own row. */
interface CrashDetail {
  event: StoredProcessEvent;
  /** The samples before it; null when they could not be read. */
  points: readonly CurvePoint[] | null;
  names: AccountNames;
}

function crashBody({ event, points, names }: CrashDetail): Html {
  const requests = event.requests;
  const first = requests?.[0];
  const firstAt = first === undefined ? null : Date.parse(first.started_at);
  const crashAt = Date.parse(crashTime(event));
  // The samples read are the window before the crash: a start earlier than that has neither a heap in them nor a place on the curves.
  const early = firstAt !== null && firstAt < crashAt - CRASH_WINDOW_MS;
  const markedAt = firstAt !== null && !early && firstAt <= crashAt ? firstAt : null;
  const sampled = points?.filter((point) => point.samples > 0) ?? [];
  const lastSample = sampled.at(-1);
  const heapAt = (at: number): number | null => points?.find((point) => Date.parse(point.at) + CRASH_WINDOW_MS / CRASH_POINTS > at)?.heap_used_bytes ?? null;
  const lastHeap = sampled.findLast((point) => point.heap_used_bytes !== null)?.heap_used_bytes ?? null;
  const startHeap = markedAt === null ? null : heapAt(markedAt);
  const heaps = early
    ? html`它在崩溃前 5 分钟之前开始，开始时堆 ${UNKNOWN}${lastHeap === null ? '' : `，最后一个样本 ${size(lastHeap)}`}。`
    : startHeap === null || lastHeap === null ? '' : `它开始时堆 ${size(startHeap)}，最后一个样本 ${size(lastHeap)}。`;
  const who = first?.user === null || first?.user === undefined ? UNKNOWN : names?.get(first.user) ?? UNKNOWN;
  const finding = first === undefined
    ? requests === null
      ? html`<p class="${ROW_PARTS.moreText}">当时在处理什么：${UNKNOWN}。在途请求日志里没有这个进程，这不等于当时没有请求；服务器重启会清掉这个日志。</p>`
      : html`<p class="${ROW_PARTS.moreText}">当时没有在处理的请求。</p>`
    : html`<p class="${ROW_PARTS.moreText}">运行最久的是 ${code(first.name)}（${who}），崩溃时已运行 ${duration(Math.max(0, crashAt - firstAt!))}。${heaps}</p>`;
  const total = (requests?.length ?? 0) + event.requests_omitted;
  const running = requests === null || total === 0 ? '' : html`<div class="hub-stack"><h3 class="${FIGURE_PARTS.title}">当时在处理 ${count(total)} 个请求</h3><p class="${BASE.meta}">显示 ${count(Math.min(requests.length, REQUESTS_SHOWN))} / 共 ${count(total)} · 先开始的在前</p>${requestTable(event, names)}</div>`;
  const report = html`<div class="hub-stack"><h3 class="${FIGURE_PARTS.title}">崩溃报告</h3>${event.reports === null ? html`<p class="${BASE.meta}">崩溃报告文件夹读不出来，有没有报告：${UNKNOWN}</p>` : event.reports.length === 0 ? html`<p class="${BASE.meta}">没有崩溃报告</p>` : ''}${crashFacts(event, lastSample)}</div>`;
  const legend = first === undefined ? '' : markedAt !== null ? html`竖线是 ${code(first.name)} 开始的时间（${stamp(firstAt!)}）。` : early ? html`${code(first.name)} 开始于 ${stamp(firstAt!)}，早于这 5 分钟，图上没有它的竖线。` : '';
  const before = points === null
    ? unreadable('崩溃之前的样本')
    : event.boot === null || sampled.length === 0
      ? html`<p class="${BASE.meta}">这个进程崩溃之前 5 分钟没有样本。</p>`
      : html`<p class="${BASE.meta}">${legend}曲线断开的一段没有样本${reportOf(event)?.heap?.used_bytes === null || reportOf(event)?.heap?.used_bytes === undefined ? '' : '；红点是崩溃报告里的值'}。</p>${crashCurves(event, points, markedAt)}`;
  return html`${finding}<div class="hub-event-top">${running}${report}</div><div class="hub-stack"><h3 class="${FIGURE_PARTS.title}">崩溃前 5 分钟</h3>${before}</div>`;
}

function eventRow(event: StoredProcessEvent, opened: CrashDetail | null, now: Date): Row | Html {
  const anchor = `event-${event.seq}`;
  const uptime = event.uptime_ms === null ? undefined : `运行 ${duration(event.uptime_ms)}`;
  if (event.kind !== 'abnormal_exit') return { id: anchor, lead: dot(event.kind === 'start' ? 'ok' : 'idle'), title: KIND_TEXT[event.kind], facts: [uptime], time: when(event.at, now) };
  // A crash opens in place (the library's fold row): its title ends in an arrow, which turns down while it is open.
  const crash: Row = { lead: dot('down'), title: crashTitle(event), facts: [uptime, event.reports?.length === 0 ? '没有崩溃报告' : undefined, runningText(event)], time: when(crashTime(event), now) };
  // One crash is open at a time, so the page reads one crash's samples however many the list shows.
  if (opened?.event.seq === event.seq) return foldedRow({ ...crash, id: anchor, open: true, more: crashBody(opened) });
  // The others lead to their own page, where they are open: their titles end in the same arrow.
  return { ...crash, title: html`${crashTitle(event)}${rowChevron()}`, id: anchor, href: `${href('/console/health', { event: event.seq })}#${anchor}` };
}

function eventList(events: readonly StoredProcessEvent[] | null, total: number | null, opened: CrashDetail | null, now: Date): Html {
  if (events === null) return box({ title: '启动和退出' }, unreadable('进程事件'));
  if (events.length === 0) return box(null, emptyBlock({ title: '还没有启动和退出的记录', text: 'Hub 服务每次启动、停止和异常退出记一条；异常退出时能看到当时在处理的请求和之前 5 分钟的曲线。' }, { card: true }));
  const all = total === null ? UNKNOWN : total >= EVENTS_COUNTED ? `${count(EVENTS_COUNTED)} 以上` : count(total);
  return box({ title: '启动和退出', meta: total !== null && total <= events.length ? `${count(total)} 次` : html`最近 ${count(events.length)} 次，共 ${all} 次`, hint: '异常退出的时间取崩溃报告的时间；没有报告时取最后一次活动。' }, rowList(events.map((event) => eventRow(event, opened, now)), { id: 'crashes', lined: true, flush: true }), { flush: true });
}

function clientTable(totals: ClientTotals | null, summary: HealthSummary | null, oldest: Html | null): Html {
  const hint = '名字、版本和平台由客户端自己报告。调用和耗时是近 24 小时的；耗时是 100 次里第 95 慢的那次。';
  const sessions = summary?.fields.mcp_sessions.current ?? null, streams = summary?.fields.console_streams.current ?? null;
  const byClient = summary?.mcp_sessions_by_client ?? null;
  if (totals === null) return box({ title: '客户端' }, unreadable('客户端的调用'));
  const open = byClient === null ? [] : Object.entries(byClient);
  // A name is whatever a client declares: `constructor` must not find what every object inherits.
  const connectionsOf = new Map(open);
  if (totals.rows.length === 0 && open.length === 0) return box(null, emptyBlock({ title: '还没有客户端连接', text: '客户端连接后，它的调用次数和耗时列在这里。' }, { card: true }));
  const named = new Set(totals.rows.filter((row) => row.origin === 'mcp').map((row) => row.client_name));
  /** Connections are counted by name: a name past the sample's bound is unknown, one the sample does not list has none. */
  const connections = (row: ClientTotal): unknown => {
    if (row.origin === 'sync') return unknown('同步请求不保持连接，样本里没有这个数');
    if (row.origin === 'console') return streams === null ? UNKNOWN : streams;
    if (byClient === null) return UNKNOWN;
    if (row.client_name === null) return sessions === null ? UNKNOWN : Math.max(0, sessions - Object.values(byClient).reduce((sum, value) => sum + value, 0));
    return connectionsOf.get(row.client_name) ?? (open.length >= MAX_CLIENT_NAMES ? UNKNOWN : 0);
  };
  const seen = new Set<string>();
  const rows: unknown[][] = totals.rows.map((row) => {
    const key = `${row.origin}/${row.client_name ?? ''}`;
    const repeat = seen.has(key);
    seen.add(key);
    const browser = row.origin === 'console';
    return [
      row.client_name !== null ? evidence(row.client_name) : browser ? '浏览器' : '未声明名字',
      browser ? '' : row.client_platform === null ? unknown('客户端没有声明平台') : evidence(row.client_platform),
      uiLabelOf('trace_origin', row.origin),
      browser ? '' : row.client_version === null ? UNKNOWN : evidence(row.client_version),
      repeat ? html`<span title="连接数只按名字分">同上</span>` : connections(row),
      count(row.calls),
      duration(row.p95_ms),
    ];
  });
  // A client that holds a session and has no row still has a line. It made no call in the window only if every MCP call was
  // read: the reader's rows start with MCP, so the last one shown says whether any were cut.
  const cut = totals.capped || (totals.groups > totals.rows.length && totals.rows.at(-1)?.origin === 'mcp');
  const outside = cut ? unknown('这个客户端的调用不在读到的范围里') : null;
  for (const [name, value] of open) if (!named.has(name)) rows.push([evidence(name), outside ?? unknown('近 24 小时没有调用，没有声明可读'), uiLabelOf('trace_origin', 'mcp'), UNKNOWN, value, outside ?? '0', outside ?? '无调用']);
  const parts: unknown[] = [sessions === null && streams === null ? '现在的连接数读不出' : html`现在 ${shown(sessions, count)} 个连接`];
  if (totals.groups > totals.rows.length) parts.push(`显示 ${count(totals.rows.length)} / 共 ${count(totals.groups)}`);
  if (oldest !== null) parts.push(html`近 24 小时的调用超过 ${count(MAX_ROOTS_READ)} 次，只算最新的 ${count(MAX_ROOTS_READ)} 次，从 ${oldest} 起`);
  // Few clients say what platform they run on: the column is left out while none does.
  const platforms = totals.rows.some((row) => row.client_platform !== null), without = <T>(cells: readonly T[]): T[] => platforms ? [...cells] : cells.filter((_, index) => index !== 1);
  return box({ title: '客户端', meta: html`${parts.map((part, index) => html`${index === 0 ? '' : ' · '}${part}`)}`, hint }, table(without(['客户端', '平台', '入口', '版本', '现在的连接', '调用', '耗时']), rows.map(without), '没有客户端', 'clients', undefined, { flush: true, fold: true, tight: true, columns: without([{ primary: true }, undefined, undefined, undefined, { num: true }, { num: true }, { num: true }]) }), { flush: true });
}

interface Runs {
  rows: readonly ReleaseRun[];
  total: number;
}

/** A process whose start the database refused has no line in the events, and it is a run all the same: the one going on now. */
function withRunNow(runs: Runs, hub: HubFacts | undefined, now: Date): Runs {
  if (hub === undefined || hub.release === null || runs.rows.length === 0 || runs.rows[0]!.release === hub.release) return runs;
  return { rows: [{ release: hub.release, first_start: hub.startedAt.toISOString(), last_event: now.toISOString() }, ...runs.rows], total: runs.total + 1 };
}

/** The last deployments, a row each: when, how many calls it answered, and whether it answered faster or slower than the one before. */
function releaseList(runs: Runs | null, totals: readonly ReleaseTotal[] | null, current: string | null, now: Date): Html | '' {
  const hint = '一次部署一行，重启不算。调用和耗时取每次部署运行的最后 24 小时；耗时是 100 次里第 95 慢的那次。';
  if (runs === null || totals === null) return box({ title: '部署' }, unreadable('部署'));
  if (runs.rows.length === 0) return '';
  // One more was read than is shown: the last line shown still has a run to compare with. The totals are in the order of the runs.
  const listed = runs.rows.slice(0, RELEASES_SHOWN);
  return box({ title: '部署', ...(runs.total > listed.length ? { meta: `最近 ${count(listed.length)} 次，共 ${count(runs.total)} 次` } : {}), hint }, rowList(listed.map((run, index) => {
    const total = totals[index], p95 = total?.p95_ms ?? null, before = totals[index + 1]?.p95_ms ?? null, running = index === 0 && run.release === current;
    const change = p95 === null || before === null || before === 0 ? undefined : Math.abs(p95 - before) / before < 0.05 ? '和上一次差不多' : `比上一次${p95 > before ? '慢' : '快'} ${percent(Math.abs(p95 - before) / before)}`;
    return { title: html`${when(run.first_start, now)} 部署`, facts: [total === undefined ? '调用次数未知' : total.calls === 0 ? '没有调用' : `${count(total.calls)}${total.capped ? ' 以上' : ''} 次调用`, ...(p95 === null ? [] : [`耗时 ${duration(p95)}`]), ...(change === undefined ? [] : [change])], ...(running ? { state: chip('当前', 'pass') } : {}) };
  }), { label: '部署', lined: true, flush: true }), { flush: true });
}

function observation(writer: WriterStats | null, summary: HealthSummary | null, points: readonly CurvePoint[] | null): Html {
  const counted = (value: number | undefined, unit: string): unknown => (value === undefined ? UNKNOWN : `${count(value)} ${unit}`);
  return fold('诊断数据的写入', facts([
    ['已写入', counted(writer?.written, '行')], ['丢弃', counted(writer?.dropped, '行')], ['写入失败', counted(writer?.failed, '行')], ['排队', html`${counted(writer?.queued, '行')}，上限 ${count(QUEUE_ROWS)} 行`],
    ['写入延迟', shown(writer?.writeDelayP95Ms, duration)], ['没有写入的样本', summary === null ? UNKNOWN : `${count(summary.dropped_samples)} 个`], ['读取失败的样本', shown(points?.reduce((sum, point) => sum + point.failed, 0), (value) => `${count(value)} 个`)],
  ], { wide: true }), { compact: true });
}

const NO_SAMPLES = emptyBlock({ title: '近 24 小时没有资源样本', text: 'Hub 服务运行后每 10 秒记一次主线程、内存、数据库和磁盘的读数。' }, { card: true });

/** The tabs of the page, in the order shown. A crash asked for by `event` opens the tab that lists it. */
const HEALTH_TABS = ['overview', 'tasks', 'events', 'clients'] as const;
type HealthTab = typeof HEALTH_TABS[number];
const HEALTH_TAB_LABEL: Record<HealthTab, string> = { overview: '概况', tasks: '后台任务', events: '重启和部署', clients: '客户端' };

/** Something an administrator has to see to: what it is, and where he does it. */
interface AlertHit { text: Html; next: Html }

async function collectAlerts(ctx: PageContext, summary: HealthSummary | null, background: BackgroundTotal[] | null, now: Date): Promise<AlertHit[]> {
  const hits: AlertHit[] = [], old = (at: string): boolean => { const age = now.getTime() - Date.parse(at); return Number.isFinite(age) && age > STALE_MS; };
  if (ctx.rebuildNeeded) hits.push({ text: html`数据库结构不兼容，需要重建`, next: html`${ctx.rebuildNeeded.reason}。${link('/console/rebuild', '打开重建页')}` });
  try {
    const { backups } = await storageFacts(ctx);
    const toBackup = link('/console/settings', '查看备份命令');
    if (backups?.count === 0) hits.push({ text: html`还没有备份`, next: toBackup });
    else if (backups && backups.latest_at !== null && old(backups.latest_at)) hits.push({ text: html`最近一次备份超过 7 天`, next: html`${when(backups.latest_at)} 备份。${toBackup}` });
  } catch { /* unknown stays unsaid: nothing here claims that all is well */ }
  const disk = summary?.fields.data_free_bytes.current ?? null;
  if (disk !== null && disk < DISK_LOW_BYTES) hits.push({ text: html`磁盘可用空间不足 ${size(DISK_LOW_BYTES)}`, next: html`现在还有 ${size(disk)}。清理磁盘或扩大数据卷。` });
  const sync = background?.find((row) => row.name === 'sync-knowledge');
  if (sync !== undefined && old(sync.last_at)) hits.push({ text: html`知识同步超过 7 天没有运行`, next: html`上次 ${when(sync.last_at)}。${link('/console/health', '查看后台任务', { tab: 'tasks' })}` });
  try {
    for (const entry of (await ctx.deps.leases?.view('', true))?.entries ?? []) {
      const held = now.getTime() - Date.parse(entry.since);
      if (entry.until !== null || !Number.isFinite(held) || held < LEASE_HOLD_MS) continue;
      hits.push({ text: html`${entry.key} 被占用超过 24 小时，没有到期时间`, next: html`${entry.user === undefined ? '没有记录的账户' : await ctx.userName(entry.user)} 从 ${when(entry.since)} 起占用。不再需要时在服务器上释放；释放不代表远端已经停止。` });
    }
  } catch { /* unknown stays unsaid */ }
  return hits;
}

const alertsCard = (hits: readonly AlertHit[]): Html | '' => hits.length === 0 ? '' : box({ title: '要处理的', meta: `${count(hits.length)} 件` }, rowList(hits.map(({ text, next }) => ({ lead: icon('warn'), title: text, facts: [next] })), { label: '要处理的', lined: true, flush: true }), { flush: true });

export async function healthPage(ctx: PageContext, sources: HealthPageSources | undefined, log: (line: string) => void): Promise<PageResult> {
  const now = ctx.deps.now?.() ?? new Date();
  const to = new Date(Math.ceil(now.getTime() / POINT_MS) * POINT_MS);
  const from = new Date(to.getTime() - DAY_MS);
  const retained = new Date(now.getTime() - RETENTION_MS).toISOString();
  const by = ctx.principal;
  /** One read of the page: a failure leaves its part unknown and the rest of the page as it is. */
  const read = async <T>(what: string, source: (sources: HealthPageSources) => Promise<T>): Promise<T | null> => {
    if (sources === undefined) return null;
    try {
      return await source(sources);
    } catch (error) {
      log(`运行状况页读取失败（${what}）：${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  // Decision 151, step 8: one part a tab, and a tab reads only what it shows. The page used to make nine reads, one after the
  // other, for six blocks down one page. The latest sample is read on every tab: it is the line under the title.
  const asked = ctx.url.searchParams.get('tab');
  const tab: HealthTab = ctx.url.searchParams.has('event') ? 'events' : HEALTH_TABS.find((key) => key === asked) ?? 'overview';
  // One after the other: the reads share one connection, and a page that reports on load keeps to one at a time.
  const summary = await read('样本', (s) => s.health.summary(by, { since: from }));
  const uptime = ctx.hub === undefined ? [] : [`已运行 ${duration(now.getTime() - ctx.hub.startedAt.getTime())}`];
  const told = [...uptime, summary === null ? '最新的读数未知' : summary.latest === null ? '近 24 小时没有读数' : html`读数时间 ${when(summary.latest, now)}`];
  const curveOf = () => read('曲线', (s) => s.health.curve(by, { from, to, points: CURVE_POINTS }));
  const eventsOf = () => read('进程事件', (s) => s.health.events(by, { limit: EVENTS_SHOWN }));
  let content: Html;
  if (tab === 'overview') {
    const background = await read('后台任务', (s) => s.traces.background(by, { since: from.toISOString(), retained }));
    const alerts = alertsCard(await collectAlerts(ctx, summary, background, now)), curvePoints = await curveOf();
    const crashes = (await eventsOf())?.filter((event) => event.kind === 'abnormal_exit') ?? [];
    const points = curvePoints ?? Array.from({ length: CURVE_POINTS }, (_, index): CurvePoint => ({ at: new Date(from.getTime() + index * POINT_MS).toISOString(), last_at: null, samples: 0, failed: 0, dropped: 0, event_loop_delay_max_ms: null, heap_used_bytes: null, gc_pause_ms: null, sandbox_running: null, sandbox_waiting: null, pool_in_use: null, pool_waiting: null, pg_active_connections: null, pg_waiting_locks: null, data_free_bytes: null, requests_in_flight: null }));
    const fresh = summary !== null && curvePoints !== null && summary.samples === 0;
    content = html`${alerts}${fresh ? box(null, NO_SAMPLES) : resourceCards(summary, points, crashes, now)}${observation(sources?.writer() ?? null, summary, curvePoints)}`;
  } else if (tab === 'tasks') {
    content = backgroundTable(await read('后台任务', (s) => s.traces.background(by, { since: from.toISOString(), retained })), now);
  } else if (tab === 'events') {
    const events = await eventsOf();
    const eventTotal = await read('进程事件数', (s) => s.health.eventCount(by, { limit: EVENTS_COUNTED }));
    const crashes = events?.filter((event) => event.kind === 'abnormal_exit') ?? [];
    const wanted = Number(ctx.url.searchParams.get('event'));
    const openEvent = crashes.find((event) => event.seq === wanted) ?? crashes[0] ?? null;
    let opened: CrashDetail | null = null;
    if (openEvent !== null) {
      const end = new Date(crashTime(openEvent));
      const boot = openEvent.boot;
      const points = boot === null ? [] : await read('崩溃之前的样本', (s) => s.health.curve(by, { from: new Date(end.getTime() - CRASH_WINDOW_MS), to: end, points: CRASH_POINTS, boot }));
      const ids = [...new Set((openEvent.requests ?? []).slice(0, REQUESTS_SHOWN).flatMap((request) => (request.user === null ? [] : [request.user])))];
      const accounts = ids.length === 0 ? new Map<string, string>() : await read('账号', async () => new Map((await ctx.deps.records.principals.some(ids)).map((user) => [user.id, user.deleted_at ? uiLabelOf('account_display_name', 'deleted_member') : user.name])));
      opened = { event: openEvent, points, names: accounts };
    }
    const runs = await read('发布', async (s) => withRunNow(await s.health.releases(by, { limit: RELEASES_SHOWN + 1, events: RELEASE_EVENTS_READ }), ctx.hub, now));
    // A run ends where the line above it begins.
    const releases = runs === null ? null : await read('发布的调用', (s) => s.traces.releases(by, { runs: runs.rows.map((run, index) => ({ release: run.release, from: run.first_start, until: runs.rows[index - 1]?.first_start ?? null })), retained, windowMs: DAY_MS }));
    content = board(eventList(events, eventTotal, opened, now), [releaseList(runs, releases, ctx.hub?.release ?? null, now)]);
  } else {
    const clients = await read('客户端', (s) => s.traces.clients(by, { since: from.toISOString(), limit: CLIENTS_SHOWN }));
    content = clientTable(clients, summary, clients?.capped === true && clients.oldest !== null ? stamp(clients.oldest) : null);
  }
  const tabs = segments('运行状况内容', HEALTH_TABS.map((key) => ({
    href: href('/console/health', key === 'overview' ? {} : { tab: key }),
    label: HEALTH_TAB_LABEL[key],
    current: key === tab,
  })), 'data-health-tabs');
  const body = html`<div class="hub-column" data-health>${tabs}<div class="hub-column" data-health-tab="${tab}">${content}</div></div>`;
  return { status: 200, body: page(ctx.chrome('运行状况', { active: 'health', hint: '诊断数据只有管理员可见，保留 14 天，不作为任务的依据。', facts: told }), pageLayout(body, { inspector: null })) };
}
