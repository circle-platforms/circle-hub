// Tasks as a list, the same on the page of every task and on the page of one session: what it was about, who did it in which
// session, how far it went. What came of it stands on the task's own page, one click away.
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { clientCell, sessionKey, sessionOfRun, type SessionClient } from './client-sessions.ts';
import type { PageContext } from './context.ts';
import { html, link, table, type Html } from './html.ts';
import { runPath, sessionPath } from './routes.ts';
import { taskChip } from './status.ts';
import { taskNames } from './task-result.ts';
import type { TaskRow } from './tasks.ts';
import { when } from './ui.ts';
import type { Work } from './work.ts';
import { BASE } from 'circle-design/base';

export const whoOf = async (ctx: PageContext, run: TaskRow['run']): Promise<string> => run.runner === undefined ? uiLabelOf('execution_host', run.host) : await ctx.userName(run.runner);

/** clients: given on a list over several sessions, where each task says whose it is and leads to its session. */
export async function taskList(ctx: PageContext, tasks: readonly Work[], titles: ReadonlyMap<string, string>, clients?: ReadonlyMap<string, SessionClient>): Promise<Html> {
  const by = clients !== undefined;
  const rows = await Promise.all(tasks.map(async ({ lead: { run, statistics } }) => {
    const { name, kind } = taskNames(run, titles), session = sessionOfRun(run), who = await whoOf(ctx, run), client = session === null ? undefined : clients?.get(sessionKey(session));
    const under = session === null ? '没有会话记录' : client === undefined ? '' : clientCell(client);
    return [
      html`${link(runPath(run.run), html`<b>${name}</b>`)}${kind === undefined ? '' : html`<p class="${BASE.meta}">${kind}</p>`}`,
      ...(by ? [html`<div>${session === null ? who : link(sessionPath(run.run), who)}${under === '' ? '' : html`<p class="${BASE.meta}">${under}</p>`}</div>`] : []),
      taskChip(statistics), when(run.started_at),
    ];
  }));
  return table(['任务', ...(by ? ['会话'] : []), '状态', '开始时间'], rows, '没有任务', 'tasks', { hrefs: tasks.map(({ lead }) => runPath(lead.run.run)) },
    { fill: true, flush: true, fold: true, columns: [{ primary: true, min: 'sm' }, ...(by ? [{ nowrap: true }] : []), { nowrap: true }, { nowrap: true }] });
}
