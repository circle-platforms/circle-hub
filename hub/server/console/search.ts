import {evidence} from './presentation.ts';
// Search for the console (the interface doc's GET /search?q): matches among the tasks, task packs, knowledge (product
// lines, their builds and version lines, a tree path in the current roots), records (call-log lines) and, for
// administrators, members, each with the visibility of its own page. Bounded: the query is at most SEARCH_MAX_QUERY
// characters; each kind gives at most SEARCH_MAX_HITS matches; tasks are looked for among the latest RUNS_SCANNED runs
// the reader may see, records among the latest CALLS_SCANNED call-log lines (or exactly, by a run id, a tool or a
// member's name), knowledge in at most MAX_LINES product lines. When a bound stopped a kind before its end, the answer
// says that kind is partial: more matches may exist.
import { isKnowledgeSearchScope, uiLabelOf, type PackKind } from '../../../contracts/generated/vocabulary.ts';
import { packPath } from './pack-display.ts';
import { emptyBlock, href, html, link, page, pageLayout } from './html.ts';
import { knowledgeSearchScopeLabel } from './knowledge-display.ts';
import { runPath } from './routes.ts';
import { byId, shownVersion } from './pack-listing.ts';
import { spaceSearch } from './spaces.ts';
import { warmUsers, type PageContext, type PageResult } from './context.ts';
import { readableLines } from './pages.ts';
import { RUN_ID, USER_ID } from './params.ts';
import { taskNames } from './task-result.ts';
import { TOOL_LABELS, packTitles, taskTitle } from './tasks.ts';
import { filterField, filterForm, toolbar } from './components.ts';
import { box, count, rowList, when } from './ui.ts';
import { BASE } from 'circle-design/base';
import { controlClass } from 'circle-design/components/text-field';

export const SEARCH_MAX_QUERY = 100;
export const SEARCH_MAX_HITS = 10;
const RUNS_SCANNED = 300;
const RUN_PAGE = 100;
const CALLS_SCANNED = 300;
const MAX_LINES = 20;
const MAX_ROOTS = 20;

export interface TaskHit { run: string; title: string; kind?: string; pack: string; product: string | null; started_at: string; runner: string | null }
export interface PackHit { space?:string;id: string; title: string; kind: PackKind; kind_label: string }
export type KnowledgeHit =
  | { kind: 'line'; product: string; title: string; names: string[] }
  | { kind: 'build'; product: string; build: string; line: string; root: string | null }
  | { kind: 'path'; product: string; line: string; root: string; path: string; name: string };
export interface RecordHit { at: string; tool: string; tool_label: string; run: string | null; user: string | null; digest: string }
export interface MemberHit { id: string; name: string; full_name?: string; role: string; role_label: string }

export interface SearchResults {
  q: string;
  tasks: TaskHit[];
  packs: PackHit[];
  knowledge: KnowledgeHit[];
  records: RecordHit[];
  /** Administrators only; empty for members. */
  members: MemberHit[];
  /** A bound stopped the search of this kind before its end: more matches may exist. */
  partial: { tasks: boolean; knowledge: boolean; records: boolean };
}

/** The query as matched: trimmed, at most SEARCH_MAX_QUERY characters. */
export function searchQuery(raw: string): string {
  return [...raw.trim()].slice(0, SEARCH_MAX_QUERY).join('');
}

const matches = (needle: string, ...values: (string | null | undefined)[]): boolean =>
  values.some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));

export async function searchHub(ctx: PageContext, raw: string, options: { skipKnowledge?: boolean } = {}): Promise<SearchResults> {
  const q = searchQuery(raw);
  const results: SearchResults = { q, tasks: [], packs: [], knowledge: [], records: [], members: [], partial: { tasks: false, knowledge: false, records: false } };
  if (q === '') return results;
  const needle = q.toLowerCase();
  const titles = await packTitles(ctx);

  // Tasks: the latest runs the reader may see.
  let cursor: string | null = null;
  let scanned = 0;
  scan: do {
    const listing = await ctx.deps.runs.listRuns(ctx.principal, { limit: RUN_PAGE, cursor, requests: false });
    await warmUsers(ctx, listing.items.map((run) => run.runner));
    for (const run of listing.items) {
      scanned += 1;
      const runner = run.runner === undefined ? null : await ctx.userName(run.runner);
      const { name, kind } = taskNames(run, titles);
      if (matches(needle, run.run, run.pack, name, taskTitle(run, titles), run.product, run.version, run.build, runner)) {
        if (results.tasks.length === SEARCH_MAX_HITS) {
          results.partial.tasks = true;
          break scan;
        }
        results.tasks.push({ run: run.run, title: name, ...(kind === undefined ? {} : { kind }), pack: run.pack, product: run.product ?? null, started_at: run.started_at, runner });
      }
    }
    cursor = listing.next;
    if (cursor !== null && scanned >= RUNS_SCANNED) results.partial.tasks = true;
  } while (cursor !== null && scanned < RUNS_SCANNED);

  // Task packs the reader may list, by id and title.
  for (const versions of byId(await ctx.deps.packs.list(ctx.principal)).values()) {
    const pack = shownVersion(versions);
    if (results.packs.length < SEARCH_MAX_HITS && matches(needle, pack.id, pack.title)) {
      results.packs.push({ ...(pack.space?{space:pack.space}:{}),id: pack.id, title: pack.title, kind: pack.kind, kind_label: uiLabelOf('pack_kind', pack.kind) });
    }
  }

  // Knowledge: skipped by callers using full-text space search, otherwise product lines/builds/paths.
  if (!options.skipKnowledge) {
    const lines = await readableLines(ctx);
    if (lines.length > MAX_LINES) results.partial.knowledge = true;
    const roots: { product: string; line: string; root: string }[] = [];
    for (const line of lines.slice(0, MAX_LINES)) {
      if (matches(needle, line.id, line.title, ...line.names)) results.knowledge.push({ kind: 'line', product: line.id, title: line.title, names: line.names });
      const builds = await ctx.deps.knowledge.builds(line.id);
      for (const build of builds) {
        if (matches(needle, build.name, build.line)) results.knowledge.push({ kind: 'build', product: line.id, build: build.name, line: build.line, root: build.root });
      }
      if (q.startsWith('/')) {
        for (const versionLine of new Set(builds.map((build) => build.line))) {
          if (roots.length === MAX_ROOTS) {
            results.partial.knowledge = true;
            break;
          }
          const current = await ctx.deps.knowledge.currentRoot(line.id, versionLine);
          if (current !== null) roots.push({ product: line.id, line: versionLine, root: current.root });
        }
      }
    }
    for (const where of roots) {
      const found = await ctx.deps.knowledge.getNodes({ root: where.root, paths: [q], depth: 0 }, ctx.principal);
      const node = found?.nodes.find((candidate) => candidate.path === q);
      if (node !== undefined) results.knowledge.push({ kind: 'path', ...where, path: node.path, name: node.name });
    }
    if (results.knowledge.length > SEARCH_MAX_HITS) {
      results.knowledge = results.knowledge.slice(0, SEARCH_MAX_HITS);
      results.partial.knowledge = true;
    }
  }

  // Records: the call-log lines the reader may see; exactly by a run, a tool or (administrators) a member, else the latest.
  const tool = [...TOOL_LABELS].find(([name, label]) => name === q || label === q)?.[0];
  const member = ctx.admin ? await memberNamed(ctx, q) : null;
  const filter = RUN_ID.test(q) ? { runId: q } : tool !== undefined ? { tool } : member !== null ? { userId: member } : null;
  const lines_ = await ctx.deps.records.callLog.query(ctx.principal, { ...(filter ?? {}), limit: filter === null ? CALLS_SCANNED : SEARCH_MAX_HITS });
  await warmUsers(ctx, lines_.items.map((line) => line.user));
  for (const line of lines_.items) {
    const user = line.user === null ? null : await ctx.userName(line.user);
    if (filter !== null || matches(needle, line.tool, TOOL_LABELS.get(line.tool), line.run, line.trace_id, ctx.admin ? user : null)) {
      if (results.records.length === SEARCH_MAX_HITS) {
        results.partial.records = true;
        break;
      }
      results.records.push({ at: line.at, tool: line.tool, tool_label: TOOL_LABELS.get(line.tool) ?? line.tool, run: line.run, user, digest: line.digest });
    }
  }
  if (lines_.next !== null) results.partial.records = true;

  // Members: administrators only.
  if (ctx.admin) {
    const users = (await ctx.deps.records.principals.list()).filter(user=>!user.deleted_at);
    // A member is found by the full name he wrote on his personal settings too.
    const fullNames = await ctx.deps.records.principals.fullNames?.(users.map(user => user.id)).catch(() => null) ?? new Map<string, string>();
    for (const user of users) {
      const fullName = fullNames.get(user.id);
      if (results.members.length < SEARCH_MAX_HITS && matches(needle, user.name, fullName, user.id)) {
        results.members.push({ id: user.id, name: user.name, ...(fullName === undefined ? {} : { full_name: fullName }), role: user.role, role_label: uiLabelOf('permission_role', user.role) });
      }
    }
  }
  return results;
}

async function memberNamed(ctx: PageContext, q: string): Promise<string | null> {
  if (USER_ID.test(q)) return (await ctx.deps.records.principals.get(q))?.id ?? null;
  return (await ctx.deps.records.principals.findByName(q))?.id ?? null;
}

/** The search page: /console/search?q=…, server-rendered; the sidebar's search box submits to it. A kind without a hit is not shown. */
export async function searchPage(ctx: PageContext): Promise<PageResult> {
  const raw = ctx.url.searchParams.get('q') ?? '', scope = ctx.url.searchParams.get('scope');
  const [knowledge, results] = await Promise.all([spaceSearch(ctx, raw.trim()), searchHub(ctx, raw, { skipKnowledge: Boolean(ctx.deps.knowledge.spaces) })]);
  const { q } = results, chrome = ctx.chrome('搜索', { hint: '在知识、任务、工作流与 skill、记录和用户里查找' });
  const form = toolbar(filterForm('/console/search', html`${scope === null ? '' : html`<input type="hidden" name="scope" value="${scope}">`}${filterField('关键词', html`<input class="${controlClass()}" name="q" value="${q}" maxlength="${SEARCH_MAX_QUERY}" required>`, { grow: true })}`, '搜索'));
  if (q === '') return { status: 200, body: page(chrome, pageLayout(html`<div class="hub-column">${form}</div>`, { inspector: null })) };
  const meta = (n: number, unit: string, more: boolean): string => more ? `至少 ${count(n)} ${unit}` : `${count(n)} ${unit}`;
  const knowledgeRow = (hit: KnowledgeHit) =>
    hit.kind === 'line' ? { title: evidence(hit.title), href: href('/console/knowledge/product', { id: hit.product }), facts: ['产品线'] }
      : hit.kind === 'build' ? { title: evidence(hit.build), href: href('/console/knowledge/product', { id: hit.product, line: hit.line }), facts: ['构建', `版本线 ${hit.line}`] }
        : { title: evidence(hit.path), href: href('/console/knowledge/tree', { root: hit.root, path: hit.path }), facts: ['文件夹', `版本线 ${hit.line}`] };
  const cards = [
    knowledge.card,
    results.knowledge.length === 0 ? '' : box({ title: '产品知识', meta: meta(results.knowledge.length, '项', results.partial.knowledge) }, rowList(results.knowledge.map(knowledgeRow), { lined: true, flush: true }), { flush: true }),
    results.tasks.length === 0 ? '' : box({ title: '任务', meta: meta(results.tasks.length, '个', results.partial.tasks), hint: `在最近 ${RUNS_SCANNED} 个任务里查找` }, rowList(results.tasks.map((hit) => ({ title: evidence(hit.title), href: runPath(hit.run), facts: [...(hit.kind === undefined ? [] : [hit.kind]), ...(hit.runner === null ? [] : [hit.runner])], time: when(hit.started_at) })), { lined: true, flush: true }), { flush: true }),
    results.packs.length === 0 ? '' : box({ title: '工作流与 skill', meta: meta(results.packs.length, '个', false) }, rowList(results.packs.map((hit) => ({ title: evidence(hit.title), href: href(packPath(hit), hit.space ? { space: hit.space } : {}), facts: [hit.kind_label] })), { lined: true, flush: true }), { flush: true }),
    results.records.length === 0 ? '' : box({ title: '调用记录', meta: meta(results.records.length, '条', results.partial.records), hint: `在最近 ${CALLS_SCANNED} 条调用里查找` }, rowList(results.records.map((hit) => ({ title: hit.tool_label, href: href('/console/records', { call: hit.digest }), facts: ctx.admin && hit.user !== null ? [hit.user] : [], time: when(hit.at) })), { lined: true, flush: true }), { flush: true }),
    results.members.length === 0 ? '' : box({ title: '用户', meta: meta(results.members.length, '人', false) }, rowList(results.members.map((hit) => ({ title: evidence(hit.full_name ?? hit.name), href: `/console/team/${hit.id}`, facts: [...(hit.full_name === undefined ? [] : [hit.name]), hit.role_label] })), { lined: true, flush: true }), { flush: true }),
  ];
  const nothing = cards.every((card) => card === '');
  // A kind with hits says 至少 N itself.
  const short = [
    ...(results.partial.tasks && results.tasks.length === 0 ? [`任务只查了最近 ${RUNS_SCANNED} 个`] : []),
    ...(results.partial.records && results.records.length === 0 ? [`调用只查了最近 ${CALLS_SCANNED} 条`] : []),
    ...(results.partial.knowledge && results.knowledge.length === 0 ? ['产品知识只查了一部分'] : []),
  ].join('，');
  const unread = short === '' ? '' : html`<p class="${BASE.meta}">${short}，更早的可以去对应的页面按条件筛选。</p>`;
  const within = scope !== null && scope !== 'all' && isKnowledgeSearchScope(scope) ? html`<p class="${BASE.meta}">知识只在“${knowledgeSearchScopeLabel(scope)}”里找。${link('/console/search', '在全部知识里找', { q })}</p>` : '';
  return { status: 200, body: page(chrome, pageLayout(html`<div class="hub-column">${form}${within}${knowledge.notes}${nothing ? box(null, emptyBlock({ title: `没有找到“${q}”`, text: '换个词再试，或去对应的页面按条件筛选。' }, { card: true })) : cards}${unread}</div>`, { inspector: null })) };
}
