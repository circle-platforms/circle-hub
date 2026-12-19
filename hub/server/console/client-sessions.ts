// The client sessions of the call log: who, with which client, what was asked how often. The session is the one the Hub recorded
// on every call: the client's own id, else the connection the Hub opened for it, which every MCP client sends back.
import type { RunRecordView } from '../../../contracts/src/run.ts';
import { sha256Hex, type CallSession } from '../../records/api.ts';
import type { TraceReader } from '../../telemetry/api.ts';
import { CONNECTION_SESSION } from '../trace.ts';
import type { PageContext } from './context.ts';
import { fromDesign, html, type Html } from './html.ts';
import { RUN_ID } from './params.ts';
import { toolName } from './tasks.ts';
import { count } from './ui.ts';
import { client as designClient, clientMark } from 'circle-design/components/client-mark';

export interface SessionClient { name: string; version: string | null }
export type ClientTraces = Pick<TraceReader, 'clientsOfSessions'>;
type Identity = Pick<CallSession, 'user' | 'session'>;

/** What a session asked beside its tasks, in the order the pages tell it. */
export const OTHER_CALLS = ['get_nodes', 'resolve_reference', 'upload_file'] as const;
/** The same of a session that created no task: a result it handed in belongs to a task of another session. */
export const callsBeside = (session: Pick<CallSession, 'runs'>): readonly string[] => session.runs.length === 0 ? ['submit_result', ...OTHER_CALLS] : OTHER_CALLS;
/** The calls that make a session one to list: looking up which workflows there are is none. */
const COUNTED = ['start_run', 'submit_result', ...OTHER_CALLS];

/** A session's name in an address: the id the client gave it never stands in one. */
export const sessionKey = ({ user, session }: Identity): string => sha256Hex(`${user} ${session}`).slice(0, 24);

/**
 * These runs, each with the session it was started in. A run records only a session its client named; the call log also holds the
 * connection of a client that names none, so the pages read it there. A start repeated from another session answers with the same
 * run: the first one started it.
 */
export async function withSessions<R extends RunRecordView>(ctx: PageContext, runs: readonly R[]): Promise<R[]> {
  const unnamed = runs.filter((run) => run.session === undefined && run.runner !== undefined).map(({ run }) => run);
  if (unnamed.length === 0) return [...runs];
  const found = await ctx.deps.records.callLog.sessions?.(ctx.principal, { tools: ['start_run'], runs: unnamed }) ?? [], started = new Map<string, CallSession>();
  for (const session of found) for (const run of session.runs) if (session.first < (started.get(run)?.first ?? '~')) started.set(run, session);
  return runs.map((run) => { const own = run.session === undefined ? started.get(run.run) : undefined; return own === undefined || own.user !== run.runner ? run : { ...run, session: own.session }; });
}

/** The session of a run read with withSessions(), or null when the Hub recorded none. */
export const sessionOfRun = (run: Pick<RunRecordView, 'runner' | 'session'>): Identity | null =>
  run.session === undefined || run.runner === undefined ? null : { user: run.runner, session: run.session };

export const byConnection = ({ session }: Pick<Identity, 'session'>): boolean => session.startsWith(CONNECTION_SESSION);

/** The sessions that called since a time, the one that called last first. */
export async function sessionsSince(ctx: PageContext, since: number): Promise<CallSession[]> {
  return await ctx.deps.records.callLog.sessions?.(ctx.principal, { tools: COUNTED, from: new Date(since).toISOString() }) ?? [];
}

/** One session, named by its key among those that called lately, or by a run it started however long ago that is. */
export async function sessionNamed(ctx: PageContext, id: string, since: number): Promise<CallSession | undefined> {
  if (!RUN_ID.test(id)) return (await sessionsSince(ctx, since)).find((session) => sessionKey(session) === id);
  const run = await ctx.deps.runs.runView?.(ctx.principal, id) ?? null, named = run === null ? null : sessionOfRun((await withSessions(ctx, [run]))[0]);
  return named === null ? undefined : (await ctx.deps.records.callLog.sessions?.(ctx.principal, { tools: COUNTED, userId: named.user, sessionId: named.session }))?.[0];
}

/** The client each of these sessions named, by session key; the traces that hold it are kept for days, not for ever. */
export async function clientsOf(ctx: PageContext, traces: ClientTraces | undefined, sessions: readonly Identity[], since: number): Promise<ReadonlyMap<string, SessionClient>> {
  if (traces === undefined || sessions.length === 0) return new Map();
  const rows = await traces.clientsOfSessions(ctx.principal, { sessions: sessions.map(({ session }) => session), since: new Date(since).toISOString() });
  return new Map(rows.map(({ name, version, ...session }) => [sessionKey(session), { name, version }]));
}

export const clientText = (client: SessionClient): Html =>
  html`${fromDesign(clientMark({ name: client.name, size: 16 }))}${client.version === null ? client.name : `${client.name} ${client.version}`}`;
/** The same as one piece, for a cell. */
export const clientCell = (client: SessionClient): Html => fromDesign(designClient({ name: client.name, ...(client.version === null ? {} : { version: client.version }) }));

/** How often the Hub answered a tool in a session; a refused call is told apart. */
export const answered = (session: Pick<CallSession, 'tools'>, tool: string): number => { const use = session.tools[tool]; return use === undefined ? 0 : use.calls - use.refused; };
export const refusedIn = (session: Pick<CallSession, 'tools'>): number => Object.values(session.tools).reduce((sum, use) => sum + use.refused, 0);

/** What a session without a task did, in a phrase: 读取知识 3 次、上传文件 1 次. */
export function otherCalls(session: Pick<CallSession, 'tools' | 'runs'>): string {
  const said = callsBeside(session).flatMap((tool) => { const n = answered(session, tool); return n === 0 ? [] : [`${toolName(tool)} ${count(n)} 次`]; });
  return said.length > 0 ? said.join('、') : `${count(refusedIn(session))} 次调用被拒绝`;
}
