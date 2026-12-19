// 会话: what one conversation with a client did with the Hub: the tasks it created, then everything else it asked. A session has no
// state of its own: the Hub sees calls, not whether the conversation goes on; the state is its tasks'.
import type { RunRecordView } from '../../../contracts/src/run.ts';
import type { CallSession } from '../../records/api.ts';
import { answered, byConnection, callsBeside, clientText, clientsOf, otherCalls, sessionKey, sessionNamed, sessionOfRun, sessionsSince, withSessions, type ClientTraces, type SessionClient } from './client-sessions.ts';
import { WORKFLOW_REFUSED, codeWords } from './code-words.ts';
import { pager, segments } from './components.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { html, href, icon, link, liveModule, page, pageLayout, type Html } from './html.ts';
import { PERIODS, RECENT_LIMIT, startOfDay } from './overview.ts';
import { runsSince } from './runs-since.ts';
import { param } from './params.ts';
import { fold } from './presentation.ts';
import { runsPath, sessionPath, sessionsPath } from './routes.ts';
import { callTable } from './runs-pages.ts';
import { TASK_STATE, TASK_STATES, taskChip, taskState } from './status.ts';
import { taskList } from './task-list.ts';
import { tasksPhrase } from './task-result.ts';
import { TOOL_LABELS, loadTasks, packTitles, toolName } from './tasks.ts';
import { box, chip, count, rowList, when } from './ui.ts';
import { tasksOf, type Work } from './work.ts';
import { BASE } from 'circle-design/base';
import { EMPTY_PARTS, emptyClass } from 'circle-design/components/empty-state';
import { SESSION_PARTS, sessionClass, sessionListClass } from 'circle-design/components/session-row';

const SESSION_DAYS = 30, SESSIONS_PER_PAGE = 20, CALLS_SHOWN = 200, READ_AT_ONCE = 8, UPLOADS_READ = 100;
const DAY = 86_400_000;
const OTHER_ICON: Readonly<Record<string, 'book' | 'search' | 'upload' | 'rec'>> = { submit_result: 'rec', get_nodes: 'book', resolve_reference: 'search', upload_file: 'upload' };

// ---------------------------------------------------------------- the tasks of a session

export interface SessionTasks {
  tasks: Work[];
  /** Runs the call log names that the reader may not open, such as those of another member's personal workflow. */
  closed: number;
}

/** The tasks each of these sessions created, oldest first, by session key. held: runs the page has read already. */
export async function tasksBySession(ctx: PageContext, sessions: readonly CallSession[], held: readonly RunRecordView[] = []): Promise<ReadonlyMap<string, SessionTasks>> {
  const known = new Map(held.map((run) => [run.run, run]));
  const missing = [...new Set(sessions.flatMap((session) => session.runs))].filter((run) => !known.has(run));
  for (let i = 0; i < missing.length; i += READ_AT_ONCE) {
    for (const run of await Promise.all(missing.slice(i, i + READ_AT_ONCE).map((id) => ctx.deps.runs.runView?.(ctx.principal, id) ?? null))) if (run !== null) known.set(run.run, run);
  }
  for (const run of await withSessions(ctx, [...known.values()])) known.set(run.run, run);
  const runs = sessions.map((session) => ({ session, runs: [...new Set(session.runs)].flatMap((id) => known.get(id) ?? []) }));
  const rows = new Map((await loadTasks(ctx, runs.flatMap((entry) => entry.runs))).map((row) => [row.run.run, row]));
  return new Map(runs.map((entry) => [sessionKey(entry.session), {
    tasks: tasksOf(entry.runs.map((run) => rows.get(run.run)!)).reverse(),
    closed: new Set(entry.session.runs).size - entry.runs.length,
  }]));
}

export const sessionTitle = (session: CallSession, { tasks }: SessionTasks, titles: ReadonlyMap<string, string>): string =>
  tasks.length > 0 ? tasksPhrase(tasks.map((task) => task.lead.run), titles) : session.runs.length > 0 ? toolName('start_run') : otherCalls(session);

// ---------------------------------------------------------------- every session

async function sessionList(ctx: PageContext, sessions: readonly CallSession[], tasksOfSession: ReadonlyMap<string, SessionTasks>, clients: ReadonlyMap<string, SessionClient>, titles: ReadonlyMap<string, string>): Promise<Html> {
  const rows = await Promise.all(sessions.map(async (session) => {
    const key = sessionKey(session), own = tasksOfSession.get(key)!, total = own.tasks.length + own.closed, client = clients.get(key), only = total === 1 ? own.tasks[0]?.lead : undefined;
    const standing = TASK_STATES.map((state) => ({ state, n: own.tasks.filter(({ lead }) => lead.statistics !== null && taskState(lead.statistics) === state).length })).filter(({ n }) => n > 0);
    return html`<a class="${sessionClass({ hub: true })}" href="${sessionPath(key)}"><span class="${SESSION_PARTS.text}"><span class="${SESSION_PARTS.title}">${sessionTitle(session, own, titles)}</span><span class="${SESSION_PARTS.who}">${await ctx.userName(session.user)}${client === undefined ? '' : html` · ${clientText(client)}`}</span></span><span class="${SESSION_PARTS.events}">${total === 0 ? '没有创建任务' : `${count(total)} 个任务`}</span><span class="${SESSION_PARTS.result}">${only !== undefined ? taskChip(only.statistics) : html`${standing.map(({ state, n }) => chip(`${TASK_STATE[state].text} ${count(n)}`, TASK_STATE[state].tone))}`}</span><span class="${SESSION_PARTS.when}">${when(session.last)}</span></a>`;
  }));
  return html`<div class="${sessionListClass({ hub: true })}"><div class="${SESSION_PARTS.cols}" aria-hidden="true"><span>会话</span><span>任务</span><span>状态</span><span>最近活动</span></div>${rows}</div>`;
}

export async function sessionsPage(ctx: PageContext, traces?: ClientTraces): Promise<PageResult> {
  const raw = Number(param(ctx, 'days') ?? '7'), days = (PERIODS as readonly number[]).includes(raw) ? raw : 7;
  const now = (ctx.deps.now?.() ?? new Date()).getTime(), since = startOfDay(now - (days - 1) * DAY);
  const [sessions, recent, titles] = await Promise.all([sessionsSince(ctx, since), runsSince(ctx, since, RECENT_LIMIT), packTitles(ctx)]);
  const pages = Math.max(1, Math.ceil(sessions.length / SESSIONS_PER_PAGE)), at = Math.min(pages, Math.max(1, Math.trunc(Number(param(ctx, 'page') ?? '1')) || 1));
  const first = (at - 1) * SESSIONS_PER_PAGE, shown = sessions.slice(first, first + SESSIONS_PER_PAGE);
  const [tasks, clients] = await Promise.all([tasksBySession(ctx, shown, recent.runs), clientsOf(ctx, traces, shown, since)]);
  const alone = tasksOf(recent.runs.filter((run) => sessionOfRun(run) === null).map((run) => ({ run, statistics: null, phase: null, pending: 0 }))).length;
  const to = (page: number) => href(sessionsPath(), { days, page: page === 1 ? undefined : page });
  const paging = pages === 1 ? '' : pager({ info: `第 ${count(first + 1)}–${count(first + shown.length)} 个，共 ${count(sessions.length)} 个`, ...(at > 1 ? { previous: { href: to(at - 1), label: '上一页' } } : {}), ...(at < pages ? { next: { href: to(at + 1), label: '下一页' } } : {}) });
  const rest = alone === 0 ? '' : html`<p class="${BASE.meta}">另有${recent.more ? '至少' : ''} ${count(alone)} 个任务没有会话记录，${link(runsPath(), '在任务页查看', { session: 'none' })}</p>`;
  const list = shown.length === 0
    ? box(null, html`<section class="${emptyClass({ card: true })}"><h3 class="${EMPTY_PARTS.title}">最近 ${days} 天没有会话</h3><p class="${EMPTY_PARTS.text}">客户端接入后，每次对话里和 Hub 的交互列在这里。</p>${link('/console/settings', '接入客户端', { tab: 'clients' })}</section>`)
    : box({ title: `${count(sessions.length)} 个会话`, meta: `最近 ${days} 天`, hint: '每行一次会话，按最近活动排序。只列创建过任务、读过知识或上传过文件的会话。客户端报了会话编号的按编号区分，没有报的，同一次连接算一个会话。' },
      await sessionList(ctx, shown, tasks, clients, titles), { flush: true, ...(paging === '' ? {} : { foot: paging }) });
  return {
    status: 200,
    body: page(ctx.chrome('会话', { active: 'sessions', actions: segments('时间范围', PERIODS.map((n) => ({ href: href(sessionsPath(), { days: n }), label: `${n} 天`, current: n === days }))) }),
      pageLayout(liveModule('sessions', ['task.updated'], html`<div class="hub-column">${list}${rest}</div>`), { inspector: null })),
  };
}

// ---------------------------------------------------------------- one session

/** Why calls were refused. The call log keeps no words of a workflow's own codes; the table of calls names them. */
const refusal = (tool: string, code: string | null): string =>
  code === null ? '没有受理' : code === 'SUBMISSION_SCHEMA_VIOLATION' && tool !== 'submit_result' ? '参数无效' : codeWords(code) ?? WORKFLOW_REFUSED;

/** The names of what a session uploaded, as far as the reader may open it: files, and knowledge written as entries. */
async function uploadsOf(ctx: PageContext, { user, session }: CallSession): Promise<string[]> {
  const [files, entries] = await Promise.all([
    ctx.deps.records.store.find<{ name?: string; origin?: { upload?: { session: string | null } } }>({ kind: 'source_artifact', key: 'artifact.author', value: user, newestFirst: true, limit: UPLOADS_READ }),
    ctx.deps.knowledge.spaces?.recent(ctx.principal, 'all', UPLOADS_READ),
  ]);
  const own = files.items.filter((record) => record.body.origin?.upload?.session === session);
  const readable = await Promise.all(own.map(async (record) => (await ctx.deps.records.artifacts.canRead(ctx.principal, record as never) ? record.body.name : undefined)));
  const written = (entries?.items ?? []).filter(({ body }) => body.by === user && body.session === session).map(({ body }) => body.content.statement);
  return [...new Set([...readable.filter((name): name is string => name !== undefined && name !== ''), ...written])];
}

/** id: the session's key, or a run it started. */
export async function sessionPage(ctx: PageContext, id: string, traces?: ClientTraces): Promise<PageResult> {
  const now = (ctx.deps.now?.() ?? new Date()).getTime(), since = startOfDay(now - (SESSION_DAYS - 1) * DAY);
  const session = await sessionNamed(ctx, id, since);
  if (session === undefined) return neutralPage(ctx);
  const key = sessionKey(session);
  const [held, clients, titles, uploads, log] = await Promise.all([
    tasksBySession(ctx, [session]), clientsOf(ctx, traces, [session], Date.parse(session.first) - DAY), packTitles(ctx), answered(session, 'upload_file') > 0 ? uploadsOf(ctx, session) : [],
    ctx.deps.records.callLog.query(ctx.principal, { userId: session.user, sessionId: session.session, from: session.first, newestFirst: false, limit: CALLS_SHOWN }),
  ]);
  const own = held.get(key)!, client = clients.get(key), who = await ctx.userName(session.user), calls = log.items.filter((line) => TOOL_LABELS.has(line.tool));
  const closed = own.closed === 0 ? '' : html`<p class="${BASE.meta}">另有 ${count(own.closed)} 个任务无权查看。</p>`;
  const tasks = own.tasks.length === 0
    ? box({ title: '任务' }, html`<p class="${BASE.meta}">${own.closed === 0 ? '这次会话没有创建任务。' : closed}</p>`)
    : box({ title: '任务', meta: `${count(own.tasks.length)} 个` }, await taskList(ctx, own.tasks, titles), { flush: true, ...(closed === '' ? {} : { foot: closed }) });
  const others = callsBeside(session).flatMap((tool) => {
    const n = answered(session, tool);
    return n === 0 ? [] : [{ lead: icon(OTHER_ICON[tool]), title: toolName(tool), facts: [`${count(n)} 次`, ...(tool === 'upload_file' && uploads.length > 0 ? [uploads.join('、')] : [])], time: when(session.tools[tool].last) }];
  });
  const refused = Object.entries(session.tools).flatMap(([tool, use]) => [...Map.groupBy(use.refusals, ({ code }) => refusal(tool, code))].map(([why, of]) => {
    const n = of.reduce((sum, { calls }) => sum + calls, 0);
    return { last: of.map(({ last }) => last).sort().at(-1)!, row: { lead: icon('info'), title: `${toolName(tool)}被拒绝`, facts: [...(n > 1 ? [`${count(n)} 次`] : []), why] } };
  })).sort((a, b) => a.last.localeCompare(b.last)).map(({ last, row }) => ({ ...row, time: when(last) }));
  const other = others.length + refused.length === 0 ? '' : box({ title: '和 Hub 的其他交互' }, rowList([...others, ...refused], { lined: true, flush: true }), { flush: true });
  const record = fold(`全部调用（${count(calls.length)}${log.next === null ? '' : ' 次以上'}）`, callTable(calls, ctx.admin, new Map([[session.user, who]])), { compact: true });
  const range = session.first.slice(0, 16) === session.last.slice(0, 16) ? when(session.first) : html`${when(session.first)} – ${when(session.last)}`;
  return {
    status: 200,
    body: page(ctx.chrome(sessionTitle(session, own, titles), {
      active: 'sessions', crumbs: [{ href: sessionsPath(), label: '会话' }],
      facts: [who, ...(client === undefined ? [] : [clientText(client)]), range],
      ...(byConnection(session) ? { hint: '这个客户端没有报会话编号，同一次连接里的交互算一个会话。' } : {}),
    }), pageLayout(liveModule('session', ['task.updated'], html`<div class="hub-column">${tasks}${other}${record}</div>`), { inspector: null })),
  };
}
