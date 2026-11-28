// circle-hub component list [--json] [--as <admin>]: the components this Hub hosts in its own process (decision 201, D06 R[8]), for an
// administrator who has no browser: what the console's page of components shows of each one (its title, its id, the address of its
// endpoint, whether it is served, and what it says of itself), as text or as JSON. The command is a process of its own, which hosts
// nothing, so what is served is what the running Hub says in its discovery document, asked at the address the configuration gives it
// (unknown when it does not answer), and what the component says of itself is read over the records and leases of the Hub, by starting the
// component here for that alone. Read-only: nothing is started on the Hub, nothing is switched on or off. This module names no component.
import { request } from 'node:http';
import { isAdmin, type Principal } from '../records/api.ts';
import { KnowledgeSyncDiscovery } from '../../contracts/src/sync.ts';
import type { HubConfig } from '../config/index.ts';
import type { HostedComponent, HostedComponentAttempt, HostedComponentFact } from '../ports.ts';
import { INSTALLED_COMPONENTS, closeComponents, declaredComponents, startComponents, type InstalledComponent } from './assemble/components.ts';
import type { AssembledHub } from './assemble/hub.ts';
import { jsonSafe } from './assemble/terminal.ts';
import { parse } from './cli-arguments.ts';
import { endpointOn, readFacts } from './component-facts.ts';
import { CliError, UsageError } from './errors.ts';

export const COMPONENT_USAGE = 'component list [--json] [--as <管理员>]   这个 Hub 托管的组件：名称、编号、入口地址、是否在服务和组件自己报告的几项数字（仅管理员，只读）';

/** How long the command waits for the running Hub's discovery document. */
export const ASK_WAIT_MS = 3000;
const MAX_DOCUMENT_BYTES = 1024 * 1024;

/** What the running Hub says it serves: its components by id, or why it could not be asked. */
export interface RunningHub {
  /** The origin it was asked at; null when the configuration gives none. */
  origin: string | null;
  /** The components its discovery document lists; null when it could not be asked. */
  served: ReadonlyMap<string, { title: string; endpoint: string }> | null;
  /** Why it could not be asked; null when it was. */
  why: string | null;
}

/** The origin of the plain HTTP listener the configuration gives; null when it gives no fixed port (port 0 is a port the system picks). */
export const listenOrigin = (config: Pick<HubConfig, 'host' | 'port'>): string | null =>
  config.port === 0 ? null : `http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${config.port}`;

/** Asks the Hub that listens at the configured address for its discovery document, the public one every client reads. */
export function askRunningHub(config: Pick<HubConfig, 'host' | 'port'>, wait = ASK_WAIT_MS): Promise<RunningHub> {
  const origin = listenOrigin(config);
  const unknown = (why: string): RunningHub => ({ origin, served: null, why });
  if (origin === null) return Promise.resolve(unknown('配置里没有固定的端口，不知道该问哪里'));
  return new Promise((resolve) => {
    const req = request({ host: config.host, port: config.port, path: '/.well-known/knowledge-sync', method: 'GET', headers: { host: new URL(origin).host, accept: 'application/json' }, signal: AbortSignal.timeout(wait) }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_DOCUMENT_BYTES) req.destroy(new Error('the discovery document is too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        if (response.statusCode !== 200) return resolve(unknown(`它答复 HTTP ${response.statusCode ?? 0}`));
        try {
          const document = KnowledgeSyncDiscovery.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          if (!document.success) return resolve(unknown('它的答复不是这个 Hub 的发现文档'));
          resolve({ origin, served: new Map((document.data.components ?? []).map((entry) => [entry.id, { title: entry.title, endpoint: entry.endpoint }])), why: null });
        } catch {
          resolve(unknown('它的答复不是这个 Hub 的发现文档'));
        }
      });
      response.on('error', () => resolve(unknown('读它的答复时出错')));
    });
    req.on('error', (error: NodeJS.ErrnoException) => resolve(unknown(error.code === 'ABORT_ERR' || error.name === 'TimeoutError' ? '它没有及时答复' : `连不上（${error.code ?? error.name}）`)));
    req.end();
  });
}

/** One component as the command shows it. */
export interface ListedComponent {
  place: number;
  id: string | null;
  title: string | null;
  endpoint: string | null;
  /** True when the running Hub serves it, false when it answers and does not, null when it could not be asked. */
  served: boolean | null;
  reason: string | null;
  /** What it says of itself: absent when it has no such part, null when unknown. */
  facts?: readonly HostedComponentFact[] | null;
}

export interface ComponentListing {
  origin: string | null;
  asked: { answered: boolean; why: string | null };
  components: ListedComponent[];
}

/** What the command needs of its session; the real Session is one. */
export interface ComponentCommandSession {
  ctx: { io: { stdout(line: string): void } };
  options: { assembly?: { components?: false | readonly InstalledComponent[] } };
  out(line: string): void;
  err(line: string): void;
  config(): HubConfig;
  viewer(as: string | undefined): Promise<Principal>;
  hub(): Promise<Pick<AssembledHub, 'componentDeps'>>;
}

/** The components the assembly brings up, as the command lists them for `viewer`: each with what the running Hub says and what it says of itself. */
export async function listComponents(session: ComponentCommandSession, viewer: Principal): Promise<ComponentListing> {
  const entries = session.options.assembly?.components === false ? [] : session.options.assembly?.components ?? INSTALLED_COMPONENTS;
  const running = await askRunningHub(session.config());
  const attempts: HostedComponentAttempt[] = [];
  let started: HostedComponent[] = [];
  if (entries.length > 0) {
    // The component is started here only to be asked what it says of itself, over the records and leases of the Hub; it serves nobody.
    const hub = await session.hub();
    // No run engine is given, so the component can start no run from here; what it writes through the Hub is what a call of a member asks, and none is made.
    if (hub.componentDeps !== null) started = await startComponents({ ...hub.componentDeps, now: () => new Date(), log: (line) => session.err(`这个命令读组件自己报告的数字时：${line}`) }, entries, { attempts });
    // Without the leases or the dispatch service nothing can be started here, and the entries are listed as they were declared.
    else attempts.push(...declaredComponents(entries).map((declared) => ({ ...declared, started: false, log: null })));
  }
  const components: ListedComponent[] = [];
  const own = [...started];
  try {
    for (const attempt of attempts) {
      const component = attempt.started ? own.shift() ?? null : null;
      const served = attempt.id === null ? null : running.served === null ? null : running.served.has(attempt.id);
      const reason = running.served === null
        ? `没有问到运行中的 Hub：${running.why}${running.origin === null ? '' : `（${running.origin}）`}`
        : attempt.id === null
          ? '它没有启动，这个命令不知道它的编号，所以不知道运行中的 Hub 有没有它'
          : served === false
            ? `运行中的 Hub 没有列出它：它没有启动（原因记在管理员日志里，找带「第 ${attempt.place} 个托管组件没有启动」的那一行），或者这个 Hub 的版本不带它`
            : null;
      const facts = component === null ? null : await readFacts(component, viewer, (line) => session.err(line));
      components.push({
        place: attempt.place,
        id: attempt.id,
        title: attempt.title,
        endpoint: attempt.id === null || running.origin === null ? null : endpointOn(running.origin, attempt.id),
        served,
        reason: served === true ? null : reason,
        ...(facts === undefined ? {} : { facts }),
      });
    }
  } finally {
    await closeComponents(started, (line) => session.err(line));
  }
  return { origin: running.origin, asked: { answered: running.served !== null, why: running.why }, components };
}

const shown = (value: HostedComponentFact['value']): string => (value === null ? '未知' : String(value));

/** The listing as lines of text. */
export function listingLines(listing: ComponentListing): string[] {
  if (listing.components.length === 0) return ['这个 Hub 没有托管组件'];
  const lines: string[] = [];
  for (const row of listing.components) {
    lines.push(row.title === null && row.id === null ? `第 ${row.place} 个托管组件` : `${row.title ?? `第 ${row.place} 个托管组件`}（${row.id ?? '编号未知'}）`);
    lines.push(`  入口地址：${row.endpoint ?? '未知'}`);
    lines.push(`  在服务：${row.served === null ? '未知' : row.served ? '是' : '否'}${row.reason === null ? '' : `。${row.reason}`}`);
    if (row.facts === null) lines.push('  组件自己报告：未知（这个命令没有读到）');
    else if (row.facts !== undefined) {
      lines.push('  组件自己报告：' + (row.facts.length === 0 ? '没有' : ''));
      for (const fact of row.facts) lines.push(`    ${fact.label}：${shown(fact.value)}`);
    }
  }
  lines.push('', '入口地址按这台机器上 Hub 的监听地址写；成员的客户端连接这个 Hub 时自己加上这些入口，不用手填。');
  return lines;
}

export async function componentCommand(session: ComponentCommandSession, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args;
  if (sub !== 'list') throw new UsageError('component 的子命令是 list');
  const { values } = parse(rest, { json: { type: 'boolean' }, as: { type: 'string' } }, 0);
  const viewer = await session.viewer(values.as);
  if (!isAdmin(viewer)) throw new CliError('只有管理员能看组件', '用管理员的操作令牌执行这一条命令');
  const listing = await listComponents(session, viewer);
  if (values.json === true) session.ctx.io.stdout(jsonSafe(JSON.stringify(listing, null, 2)));
  else for (const line of listingLines(listing)) session.out(line);
  return 0;
}
