import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { href, html, table, type Html } from './html.ts';
import type { PageContext } from './context.ts';
import { codeWords } from './code-words.ts';
import { technical } from './presentation.ts';
import { runPath } from './routes.ts';
import { lacking, named, taskNames, withoutNumbers } from './task-result.ts';
import { TOOL_LABELS, type TaskRow, type WaitingRequest } from './tasks.ts';
import { box, chip, count, when } from './ui.ts';
import { BASE } from 'circle-design/base';

/** The most kinds of request a page draws: a pack can ask something different of each of thousands of items, and a table of 30,000 rows was 13.8 MB of page. */
const SHOWN_GROUPS = 100;
/** How many different things a task lacks its row says before it says how many more there are. */
const NAMED_ASKS = 5;
/** How many recipients a row names before it says how many there are. */
const NAMED_RECIPIENTS = 3;

type Run = TaskRow['run'];
const TOOL_NAME = new RegExp(`\\b(?:${[...TOOL_LABELS.keys()].join('|')})\\b`, 'g');
/** What to do next was written for the client; a reader knows its tools by the names the pages use. */
const withToolNames = (text: string): string => text.replace(TOOL_NAME, (tool) => `「${TOOL_LABELS.get(tool)}」`).replace(/\s*(「[^」]*」)\s*/g, '$1');

const peopleCell = async (ctx: PageContext, ids: readonly string[]): Promise<Html> => {
  const names = await Promise.all(ids.slice(0, NAMED_RECIPIENTS).map((id) => ctx.userName(id)));
  return html`<div>${names.map((name, at) => html`${at === 0 ? '' : '、'}<span class="${BASE.nowrap}">${name}</span>`)}${ids.length > NAMED_RECIPIENTS ? ` 等 ${count(ids.length)} 人` : ''}</div>`;
};
const dueCell = ({ due, overdue }: { due: string; overdue: number }): Html => html`<div>${when(due)}${overdue > 0 ? html` ${chip(`${count(overdue)} 条${uiLabelOf('request_status', 'overdue')}`, 'fail')}` : ''}</div>`;
const checkName = (run: Run | undefined, key: string | undefined): string | undefined => run?.requirements.find((requirement) => requirement.key === key)?.name;
/** Why it was asked, in the Hub's registered words. */
const reasonOf = ({ code, kind }: WaitingRequest): string => codeWords(code) ?? uiLabelOf('request_kind', kind);
const HINT = '请求的处理在接收人的客户端中完成；本页只显示请求的内容、接收人与期限。';
const waitingTitle = (): string => `${uiLabelOf('request_status', 'waiting')}的请求`;
const cutLine = (all: number, unit: string): { foot?: Html } => all > SHOWN_GROUPS ? { foot: html`<p class="${BASE.meta}" data-cut>显示 ${SHOWN_GROUPS} / 共 ${count(all)} ${unit}</p>` } : {};

/** The requests one task waits on, a row for each check and registered reason: which items, who is asked, until when. What was asked in so many words stands behind one disclosure. */
export async function awaitingRequests(ctx: PageContext, requests: readonly WaitingRequest[], run: Run, word: string): Promise<Html> {
  const now = (ctx.deps.now?.() ?? new Date()).getTime(), label = new Map(run.items.map((item) => [item.id, withoutNumbers(item.label)]));
  const groups = [...Map.groupBy(requests, ({ requirement, code, kind }) => JSON.stringify([requirement, code, kind])).values()].map((own) => ({
    own, due: own.map((row) => row.due).sort()[0], overdue: own.filter((row) => Date.parse(row.due) < now).length,
  })).sort((a, b) => Number(b.overdue > 0) - Number(a.overdue > 0) || a.due.localeCompare(b.due) || b.own.length - a.own.length);
  const rows = await Promise.all(groups.slice(0, SHOWN_GROUPS).map(async ({ own, ...due }) => {
    const [first] = own, items = [...new Set(own.flatMap((row) => label.get(row.item ?? '') || []))];
    const said = [...new Set(own.flatMap((row) => [lacking(row), withToolNames(row.next_action)]))];
    return [
      html`<b>${checkName(run, first.requirement) ?? '整体'}</b>`,
      html`${reasonOf(first)}`,
      html`<div>${named(items)}${technical(html`${said.map((text) => html`<p>${text}</p>`)}`, '查看原文')}</div>`,
      await peopleCell(ctx, [...new Set(own.flatMap((row) => row.asked))]), dueCell(due),
    ];
  }));
  return html`<section class="hub-stack" data-requests>${box({ title: waitingTitle(), meta: `${count(requests.length)} 条`, hint: `${HINT}同一检查项、同一原因的请求合为一行。` },
    table(['检查项', '原因', word, '接收人', '最早期限'], rows, '没有记录', 'requests', undefined, { fill: true, flush: true, fold: true, columns: [{ primary: true, nowrap: true }, undefined, { min: 'sm' }] }), { flush: true, ...cutLine(groups.length, '类') })}</section>`;
}

/** The tasks that wait for an answer, one a row, overdue ones first: which checks lack something, who is asked, until when. */
export async function waitingTasks(ctx: PageContext, requests: readonly WaitingRequest[], of: readonly Run[], titles: ReadonlyMap<string, string>): Promise<Html> {
  const now = (ctx.deps.now?.() ?? new Date()).getTime(), runs = new Map(of.map((run) => [run.run, run]));
  const tasks = [...Map.groupBy(requests.filter((row) => row.run !== undefined), (row) => row.run!)].map(([id, own]) => ({
    id, run: runs.get(id), own, due: own.map((row) => row.due).sort()[0], overdue: own.filter((row) => Date.parse(row.due) < now).length,
  })).sort((a, b) => Number(b.overdue > 0) - Number(a.overdue > 0) || a.due.localeCompare(b.due));
  const rows = await Promise.all(tasks.slice(0, SHOWN_GROUPS).map(async ({ id, run, own, ...due }) => {
    const { name, kind } = run === undefined ? { name: '查看任务' } : taskNames(run, titles);
    const asked = [...Map.groupBy(own, (row) => checkName(run, row.requirement) ?? reasonOf(row))];
    const asks = asked.slice(0, NAMED_ASKS).map(([what, rows]) => html`<div>${what} <span class="${BASE.meta} ${BASE.nowrap}">${count(rows.length)} 条</span></div>`);
    return [html`<a href="${href(runPath(id), { tab: 'requests' })}"><b>${name}</b></a>${kind === undefined ? '' : html`<p class="${BASE.meta}">${kind}</p>`}`, html`<div>${asks}${asked.length > NAMED_ASKS ? html`<div class="${BASE.meta}">另有 ${count(asked.length - NAMED_ASKS)} 项</div>` : ''}</div>`, await peopleCell(ctx, [...new Set(own.flatMap((row) => row.asked))]), dueCell(due)];
  }));
  return html`<section class="hub-stack" data-requests>${box({ title: waitingTitle(), meta: `${count(tasks.length)} 个任务，共 ${count(requests.length)} 条`, hint: HINT },
    table(['任务', '待补充内容', '接收人', '最早期限'], rows, '没有记录', 'requests', undefined, { fill: true, flush: true, fold: true, columns: [{ primary: true }] }), { flush: true, ...cutLine(tasks.length, '个任务') })}</section>`;
}
