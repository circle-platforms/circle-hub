// Beside the result of a task: what has happened so far, what waits for an answer and what it rests on, each a card with the way
// to the whole of it; and the facts under the page's title.
import { uiLabelOf, type ProvenanceType } from '../../../contracts/generated/vocabulary.ts';
import type { RunDetail, RunStatistics } from '../../ports.ts';
import type { WaitingRequest } from './tasks.ts';
import { sessionOfRun } from './client-sessions.ts';
import { codeWords } from './code-words.ts';
import type { PageContext } from './context.ts';
import { asChild, fromDesign, html, icon, link, type Html } from './html.ts';
import { evidence, fold, originalHref, tooltip } from './presentation.ts';
import { runPath } from './routes.ts';
import { taskState } from './status.ts';
import { whoOf } from './task-list.ts';
import { NO_SUCH, absentOf, isLate, sourceNames } from './task-result.ts';
import { box, count, rowList, when } from './ui.ts';
import { CARD_PARTS } from 'circle-design/components/card';
import { timeline, type TimelineStep } from 'circle-design/components/timeline';

type Run = RunDetail['run'];
const SOURCES_SHOWN = 8;

/** Where the build came from when nobody named it, by the registered provenance of its claim. */
const CHOSEN: Readonly<Partial<Record<ProvenanceType, string>>> = { projected: '构建由 Hub 自动选择', observed: '构建从设备读到' };

/** Under the title: what was done to it, for which version, by whom and since when. */
export async function taskFacts(ctx: PageContext, run: Run, kind: string | undefined): Promise<unknown[]> {
  const build = run.target_basis.find((claim) => claim.statement.data?.field === 'build'), chosen = build === undefined ? undefined : CHOSEN[build.qualifier.provenance];
  const version = [run.product, run.version, run.build].filter(Boolean).join(' / ');
  return [
    ...(kind === undefined ? [] : [kind]),
    ...(version === '' ? [] : [chosen === undefined ? version : tooltip(version, chosen)]),
    `执行人 ${await whoOf(ctx, run)}`, html`开始于 ${when(run.started_at)}`,
    ...(sessionOfRun(run) === null ? ['没有会话记录'] : []),
  ];
}

/** What has happened, in the order it did, and what is waited for. */
export function processCard(run: Run, detail: RunDetail, statistics: RunStatistics, now: number): Html {
  const last = detail.submissions.at(-1), state = taskState(statistics), due = run.submission_due;
  const step = (title: string, time?: Html, tone?: TimelineStep['tone']): TimelineStep => ({ title, ...(time === undefined ? {} : { time: asChild(time) }), ...(tone === undefined ? {} : { tone }) });
  return box({ title: '过程' }, fromDesign(timeline({ label: '过程', compact: true, steps: [
    step('启动任务', when(run.started_at)),
    ...(last === undefined ? [] : [step(`提交结果 · ${last.acceptance === null ? '未校验' : uiLabelOf('acceptance', last.acceptance)}`, when(last.received_at), last.acceptance === 'accepted' ? 'pass' : last.acceptance === null ? undefined : 'fail')]),
    // A workflow of facts alone is worked out by the Hub when it starts: nobody hands anything in.
    ...(last === undefined && state === 'delivered' ? [step('交付结果 · 由程序得出', undefined, 'pass')] : []),
    ...(state === 'running' ? [step(isLate(run, statistics, now) ? '没有按时提交结果' : '等待提交结果中', due === undefined ? undefined : html`${when(due)} 到期`, 'info')] : []),
  ] })), { foot: link(runPath(run.run), '查看完整过程', { tab: 'process' }) });
}

/** What waits for an answer: a line for each check and registered reason with how many ask for it, then who is asked and until when. */
export async function requestsCard(ctx: PageContext, run: Run, requests: readonly WaitingRequest[]): Promise<Html> {
  const changes = run.criterion_changes?.length ?? 0, names = new Map(run.requirements.map(({ key, name }) => [key, name]));
  const groups = [...Map.groupBy(requests, ({ requirement, code }) => JSON.stringify([requirement, code])).values()].sort((a, b) => b.length - a.length);
  const people = await Promise.all([...new Set(requests.flatMap(({ asked }) => asked))].map((id) => ctx.userName(id))), due = requests.map((request) => request.due).sort()[0];
  const owed = [
    ...groups.map(([first, ...rest]) => ({ n: rest.length + 1, name: names.get(first.requirement ?? '') ?? '整体', why: codeWords(first.code) ?? uiLabelOf('request_kind', first.kind) })),
    ...(changes === 0 ? [] : [{ n: changes, name: '判据变更声明', why: '' }]),
  ];
  return box({ title: `${uiLabelOf('request_status', 'waiting')}的请求` }, html`<div class="hub-stack"><ul class="${CARD_PARTS.owed}">${owed.map(({ n, name, why }) => html`<li><span class="${CARD_PARTS.owedCount}">${count(n)} 条</span><span><b>${name}</b> ${why}</span></li>`)}</ul>${due === undefined ? '' : html`<p class="${CARD_PARTS.note}">接收人 ${people.join('、')}，${when(due)} 到期</p>`}</div>`,
    { foot: link(runPath(run.run), '查看全部请求', { tab: 'requests' }) });
}

/** The sources by their own names; a row opens the original where the reader may. title: what a task that only read calls them. */
export async function sourcesCard(ctx: PageContext, run: Run, title = '来源'): Promise<Html> {
  const absent = await absentOf(ctx, run.sources.flatMap((source) => source.artifact ?? []));
  const rows = await Promise.all(run.sources.map(async (source) => {
    const { name, at } = sourceNames(source), missing = source.artifact !== undefined && absent.has(source.artifact), open = missing ? null : await originalHref(ctx, source.reference, source.artifact);
    const facts = [...(at === undefined || at.startsWith('doc:') ? [] : [at]), ...(missing ? [NO_SUCH] : [])];
    return { lead: icon(source.external === undefined ? 'rec' : 'sys'), title: evidence(name ?? '没有名称的来源'), ...(open === null ? {} : { href: open }), facts, ...(open === null && !missing ? { owed: '无法打开' } : {}) };
  }));
  const rest = rows.slice(SOURCES_SHOWN);
  return box({ title, meta: `${count(rows.length)} 份` }, rowList(rows.slice(0, SOURCES_SHOWN), { label: title, lined: true, flush: true }),
    { flush: true, ...(rest.length === 0 ? {} : { foot: fold(`其余 ${count(rest.length)} 份`, rowList(rest, { label: '其余来源' }), { compact: true }) }) });
}

export const hasRequests = (run: Run, requests: readonly WaitingRequest[]): boolean => requests.length + (run.criterion_changes?.length ?? 0) > 0;
