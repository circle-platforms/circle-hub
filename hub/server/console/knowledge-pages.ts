import {panel as knowledgePanel,facts as knowledgeFacts,areaPage as knowledgeShell,evidence,technical,technicalCode,techText,stat} from './presentation.ts';
import { digestOf } from '../../records/api.ts';
import type { KnownBuild } from '../../../contracts/src/product.ts';
import type { RootInfo } from '../../ports.ts';
import { isEntryKind, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { packPurpose } from './pack-display.ts';
import { knowledgeHint, spaceLayout } from './space-layout.ts';
import { emptyBlock, href, html, link, liveModule, page, pageLayout, table, type Html } from './html.ts';
import { board, box, button, count, foldedRow, icon, listTable, rowList, sectionHead } from './ui.ts';
import { countText, nodeCitations } from './citations.ts';
import { loadKnowledgeNodes } from './knowledge-reads.ts';
import { productSources } from './pack-sources.ts';
import {knowledgeHome} from './knowledge-home.ts';
import {sourceArchivePage} from './source-archive.ts';
import {memoryPage} from './memory.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { emptyLine, filterField, filterForm, nextPage, pager, selectControl, toolbar } from './components.ts';
import {
  knowledgeDiffPath,
  knowledgePath,
  knowledgeProductPath,
  knowledgeRootPath,
  knowledgeTreePath,
  operationsKnowledgePath,
  operationsPackPath,
} from './routes.ts';
import { SHA256, param } from './params.ts';
import { timestamp } from './knowledge-display.ts';
import { BASE } from 'circle-design/base';
import { INSPECTOR_PARTS } from 'circle-design/components/inspector';
import { listClass } from 'circle-design/components/list-row';

export interface ProductLine {
  id: string;
  title: string;
  names: string[];
}

export async function readableLines(ctx: PageContext): Promise<ProductLine[]> {
  const products = ctx.deps.products;
  if (products !== undefined) {
    const all = await products.products();
    const readable = ctx.admin ? null : await products.readableProducts(ctx.principal);
    const seen = new Map<string, ProductLine>();
    for (const handle of all) {
      const product = handle.product;
      if (readable !== null && !readable.has(product.id)) continue;
      if (!seen.has(product.id)) seen.set(product.id, { id: product.id, title: product.title, names: [...product.names] });
    }
    return [...seen.values()];
  }
  if (!ctx.admin) return [];
  const listing = await ctx.deps.packs.list(ctx.principal);
  return listing.filter((p) => p.kind === 'product' && !p.withdrawn).map((p) => ({ id: p.id, title: p.title, names: [] }));
}

async function productReadable(ctx: PageContext, product: string): Promise<ProductLine | null> {
  return (await readableLines(ctx)).find((line) => line.id === product) ?? null;
}

export async function rootReadable(ctx: PageContext, root: string): Promise<boolean> {
  if (!SHA256.test(root)) return false;
  const infos = await ctx.deps.knowledge.rootInfo(root);
  if (infos.length === 0) return false;
  const lines = new Set((await readableLines(ctx)).map((line) => line.id));
  return infos.some((info) => lines.has(info.product));
}

/** Originals the Hub read that nobody named a product for: they are kept, but no product's knowledge holds them. */
async function unplacedOriginals(ctx: PageContext): Promise<Html | ''> {
  const todos = await ctx.deps.knowledge.feeding?.todos(ctx.principal) ?? [];
  if (todos.length === 0) return '';
  const nameOf = async (source: unknown): Promise<string> => {
    const { document, system } = (typeof source === 'object' && source !== null ? source : {}) as { document?: unknown; system?: unknown };
    if (typeof document !== 'string') return '没有名称的原文';
    return SHA256.test(document) ? (await ctx.deps.knowledge.spaces?.source(ctx.principal, document).catch(() => null))?.artifact.body.name ?? '没有名称的原文' : `${String(system ?? '')} ${document}`.trim();
  };
  const names = await Promise.all(todos.map((row) => nameOf(row.source)));
  return box({ title: '没有归入产品的原文', meta: `${count(todos.length)} 份`, hint: '读取时没有说明属于哪个产品和构建，所以没有进入任何产品的知识。' }, rowList(todos.map((row, index) => foldedRow({ lead: icon('rec'), title: evidence(names[index]), more: technical(techText([row.missing, row.next_action, JSON.stringify(row.source), ...(row.detail ? [JSON.stringify(row.detail)] : [])].join('\n')), '查看技术信息') })), { label: '没有归入产品的原文', lined: true, flush: true }), { flush: true });
}

export async function productSourcesPage(ctx: PageContext): Promise<PageResult> {
  const actions = ctx.admin ? button(operationsPackPath(), `发布${uiLabelOf('pack_kind', 'product')}…`, { params: { kind: 'product' } }) : undefined;
  const chrome = ctx.chrome(uiLabelOf('pack_kind', 'product'), { active: 'knowledge', hint: packPurpose('product'), crumbs: [{ href: knowledgePath(), label: '知识库' }, { href: href(knowledgePath(), { scope: 'team' }), label: uiLabelOf('knowledge_search_scope', 'team') }], ...(actions === undefined ? {} : { actions }) });
  return { status: 200, body: page(chrome, await spaceLayout(ctx, pageLayout(board(await productSources(ctx), [await unplacedOriginals(ctx)]), { inspector: null }))) };
}

export async function knowledgePage(ctx: PageContext): Promise<PageResult> {
  if(ctx.url.searchParams.get('view')==='sources')return sourceArchivePage(ctx);
  if(ctx.url.searchParams.get('view')==='memory')return memoryPage(ctx);
  if(ctx.deps.knowledge.spaces)return {status:200,body:knowledgeShell(ctx.chrome('知识库',{active:'knowledge',hint:knowledgeHint()}),await knowledgeHome(ctx))};
  const { spaceOverview } = await import('./spaces.ts');
  const spaces = await spaceOverview(ctx);
  const sources = await productSources(ctx);
  const lines = await readableLines(ctx);
  const pending = await unplacedOriginals(ctx);
  const blocks: Html[] = [];
  for (const line of lines) {
    const builds = await ctx.deps.knowledge.builds(line.id);
    const byLine = new Map<string, { total: number; released: number; produced: number; families: Set<string> }>();
    for (const build of builds) {
      const entry = byLine.get(build.line) ?? { total: 0, released: 0, produced: 0, families: new Set<string>() };
      entry.total += 1;
      if (build.released_at !== null) entry.released += 1;
      if (build.root !== null) entry.produced += 1;
      entry.families.add(build.family);
      byLine.set(build.line, entry);
    }
    const rows = [];
    for (const [version, entry] of byLine) {
      const current = await ctx.deps.knowledge.currentRoot(line.id, version);
      rows.push([
        link('/console/knowledge/product', version, { id: line.id, line: version }),
        [...entry.families].join('、'),
        entry.total,
        entry.released,
        entry.produced,
        current === null ? '尚未产出' : html`${link(knowledgeTreePath(), current.build.name, { root: current.root, path: '/' })}`,
        current === null ? '—' : html`${link(knowledgeRootPath(), technicalCode(current.root.slice(0, 12)), { root: current.root })}`,
        current === null ? '—' : timestamp(current.produced_at),
      ]);
    }
    const unversioned = await ctx.deps.knowledge.unversionedRoot?.(line.id) ?? null;
    rows.push(['不分版本', '不适用', '构建未声明', '不适用', unversioned === null ? '尚未产出' : `1（来源 ${unversioned.source_count} 个）`,
      unversioned === null ? '尚未产出' : link(knowledgeRootPath(), '查看知识版本', {root:unversioned.root}),
      unversioned === null ? '—' : technicalCode(unversioned.root.slice(0, 12)),
      unversioned === null ? '—' : timestamp(unversioned.produced_at)]);
    const versions = builds.filter(build => build.root !== null).map(build => ({root: build.root!, label: `${build.line} / ${build.name}`}));
    if (unversioned !== null) versions.push({root: unversioned.root, label: '不分版本'});
    const options = versions;
    const diff = options.length === 0 ? html`` : toolbar(filterForm(
      knowledgeDiffPath(),
      html`<h3 title="两个版本之间新增、删除与修改的条目">产品版本差异</h3>${filterField('从', selectControl('from', options.map((version, i) => ({ value: version.root, label: version.label, selected: i === Math.min(1, options.length - 1) }))))}${filterField('到', selectControl('to', options.map((version, i) => ({ value: version.root, label: version.label, selected: i === 0 }))))}`,
      '比较',
      `${line.title}版本差异`,
    ));
    blocks.push(
      knowledgePanel(
        { title: line.title, meta: html`名称：${line.names.length > 0 ? line.names.join('、') : '未声明'}`, hint: '当前版本为该版本线最新产出的知识；内容变化后内容哈希随之改变。' },
        html`${table(['产品版本', '名称族', '构建', '已发布', '已产出版本', '当前知识版本', '根', '产出时间'], rows, '还没有构建')}<div class="${BASE.actions}">${link(knowledgeProductPath(), '全部构建', { id: line.id })}</div>${diff}`,
      ),
    );
  }
  const flow = html``;
  const actions = ctx.admin ? html`${button(operationsPackPath(),`发布${uiLabelOf('pack_kind','product')}`,{params:{kind:'product'},icon:'upload'})}${button(operationsKnowledgePath(), '导入公共知识', { primary: true, icon: 'upload', hint: '从所选产品已配置的知识来源导入到公共知识库；产品文件夹沿用产品线的读取权限，仅管理员可用' })}` : undefined;
  return {
    status: 200,
    body: knowledgeShell(ctx.chrome('知识库', { active: 'knowledge', hint: ctx.deps.knowledge.spaces?'我的、团队与与本账户共享的知识；已验证与待验证内容分别标示':'统一的知识库：每条知识均附来源，按产品线与版本组织', ...(actions === undefined ? {} : { actions }) }), html`${ctx.deps.knowledge.spaces?spaces:flow}${sources}${pending}
${liveModule('lines', ['knowledge.published'], lines.length === 0 ? knowledgePanel({ title: ctx.deps.knowledge.spaces?'产品文件夹':'公共知识' }, html`${emptyLine(html`${ctx.deps.knowledge.spaces?'没有可读的产品文件夹':ctx.admin ? '还没有公共知识；公共知识按产品线组织，发布产品知识来源后可在此浏览和导入' : '没有可读的公共知识；成员可读分配给自己的工作流所绑定的产品线'}`)}`) : html`${sectionHead('按产品线浏览', undefined, undefined, undefined, '可读的产品线及其版本')}<div class="hub-stack">${blocks}</div>`)}`,html`<section class="hub-stack"><h2 class="${INSPECTOR_PARTS.title}">公共知识</h2></section>${stat('可读产品线',lines.length)}${lines.length?knowledgePanel({title:'产品线'},html`<ul class="${listClass({ lines: true })}">${lines.map(line=>html`<li>${link(knowledgeProductPath(),line.title,{id:line.id})}</li>`)}</ul>`):''}`),  };
}

function pagedArray<T>(ctx:PageContext,values:readonly T[],size:number,key:string,scope:string):{items:readonly T[];next:string|null;start:number}|null {
  const hash=digestOf({scope,values});
  const cursor=param(ctx,key);
  let start=0;
  if(cursor!==undefined){
    if(cursor.length>128)return null;
    const decoded=Buffer.from(cursor,'base64url').toString('utf8');
    const match=/^([0-9a-f]{64}):([0-9]+)$/.exec(decoded);
    if(!match||match[1]!==hash||Buffer.from(decoded).toString('base64url')!==cursor)return null;
    start=Number(match[2]);
    if(!Number.isSafeInteger(start)||start<0||start>values.length||start%size!==0)return null;
  }
  return {items:values.slice(start,start+size),start,next:start+size<values.length?Buffer.from(`${hash}:${start+size}`).toString('base64url'):null};
}
function invalidArrayCursor(ctx:PageContext):PageResult{return{status:400,body:knowledgeShell(ctx.chrome('分页参数无效'),html`<p>列表已变化或游标无效，请从第一页重新打开。</p>`) };}

export async function productPage(ctx: PageContext): Promise<PageResult> {
  const id = param(ctx, 'id');
  const versionLine = param(ctx, 'line');
  const line = id === undefined ? null : await productReadable(ctx, id);
  if (line === null) return neutralPage(ctx);
  const builds = await ctx.deps.knowledge.builds(line.id, versionLine === undefined ? undefined : { line: versionLine });
  const listing=pagedArray(ctx,builds,500,'cursor',`builds:${line.id}:${versionLine??''}`);
  if(listing===null)return invalidArrayCursor(ctx);
  const shown = listing.items;
  const more = listing.next === null && listing.start === 0 ? undefined : pager({ info: `第 ${count(listing.start + 1)}–${count(listing.start + shown.length)} 个，共 ${count(builds.length)} 个`, next: listing.next ? { href: href(knowledgeProductPath(), { id: line.id, line: versionLine, cursor: listing.next }), label: '下一页' } : undefined });
  const table = shown.length === 0 ? box(null, emptyBlock({ title: '还没有构建' }, { card: true })) : box({ title: '构建', meta: `${count(builds.length)} 个` }, listTable(shown, [
    { head: '构建', cell: (build) => build.name },
    { head: '版本线', nowrap: true, cell: (build) => build.line, skip: versionLine !== undefined },
    { head: '平台', nowrap: true, cell: (build) => build.platform ?? '', skip: shown.every((build) => build.platform === null || build.platform === undefined) },
    { head: '说明', cell: (build) => build.base === build.name ? '' : `基于 ${build.base}`, skip: shown.every((build) => build.base === build.name) },
    { head: '构建时间', nowrap: true, cell: (build) => timestamp(build.built_at) },
    { head: '发布时间', nowrap: true, cell: (build) => build.released_at === null ? '未发布' : timestamp(build.released_at) },
    { head: '知识', nowrap: true, cell: (build) => build.root === null ? '还没有' : link(knowledgeTreePath(), '浏览知识', { root: build.root, path: '/' }) },
  ]), { flush: true, ...(more === undefined ? {} : { foot: more }) });
  const others = line.names.filter((name) => name !== line.title);
  return {
    status: 200,
    body: knowledgeShell(ctx.chrome(`${line.title}${versionLine ? ` ${versionLine}` : ''}`, { active: 'knowledge', crumbs: [{ href: knowledgePath(), label: '知识库' }, { href: href(knowledgePath(), { scope: 'team' }), label: uiLabelOf('knowledge_search_scope', 'team') }], ...(others.length === 0 ? {} : { facts: [`又名 ${others.join('、')}`] }) }), table),
  };
}

/** What a version of the product knowledge is of: the product, its line and the build it was made from. */
const versionTitle = (info: RootInfo<KnownBuild | null> | undefined, titles: ReadonlyMap<string, string>): string => info === undefined ? '知识版本' : [titles.get(info.product) ?? info.product, info.build?.line ?? ''].filter(Boolean).join(' ');

export async function rootPage(ctx: PageContext): Promise<PageResult> {
  const root = param(ctx, 'root') ?? '';
  if (!(await rootReadable(ctx, root))) return neutralPage(ctx);
  const infos = await ctx.deps.knowledge.rootInfo(root), titles = new Map((await readableLines(ctx)).map(({ id, title }) => [id, title]));
  const body = box({ title: '知识版本' }, html`<div class="hub-stack">${infos.map((info) => knowledgeFacts([['产品', titles.get(info.product) ?? info.product], ['版本线', info.build?.line ?? '不分版本'], ['构建', info.build?.name ?? '没有说明'], ['更新时间', timestamp(info.produced_at)]]))}${technical(techText([root, ...infos.map((info) => info.composition)].join('\n')), '查看编号')}</div>`);
  return { status: 200, body: knowledgeShell(ctx.chrome(versionTitle(infos[0], titles), { active: 'knowledge', crumbs: [{ href: knowledgePath(), label: '知识库' }], actions: button(knowledgeTreePath(), '浏览知识', { primary: true, params: { root, path: '/' } }) }), body) };
}

/** A folder of one version of the product knowledge: the folders in it, then its entries. */
export async function treePage(ctx: PageContext): Promise<PageResult> {
  const root = param(ctx, 'root') ?? '', path = param(ctx, 'path') ?? '/', cursor = param(ctx, 'cursor');
  if (!SHA256.test(root)) return neutralPage(ctx);
  const nodes = await loadKnowledgeNodes(ctx, root, path, cursor ?? null), node = nodes?.nodes.find((candidate) => candidate.path === path);
  if (nodes === null || node === undefined) return neutralPage(ctx);
  const [cited, infos, lines] = await Promise.all([nodeCitations(ctx, root, node), ctx.deps.knowledge.rootInfo(root), readableLines(ctx)]);
  const byEntry = new Map((cited?.entries ?? []).map((entry) => [entry.entry, entry])), name = versionTitle(infos[0], new Map(lines.map(({ id, title }) => [id, title]))), parts = path.split('/').filter(Boolean);
  const to = (at: string): string => href(knowledgeTreePath(), { root, path: at });
  const folders = node.children.length === 0 ? '' : box({ title: '文件夹', meta: `${count(node.children.length)} 个` }, rowList(node.children.map((child) => ({ lead: icon('pack'), title: evidence(child.name), href: to(child.path) })), { label: '文件夹', lined: true, flush: true }), { flush: true });
  const entries = node.entries.length === 0 ? '' : box({ title: '条目', meta: `${count(node.entries.length)} 条${nodes.next !== null || cursor !== undefined ? '，本页' : ''}` }, rowList(node.entries.map((entry) => {
    const counted = byEntry.get(entry.entry), grounds = counted?.grounds ?? [];
    return foldedRow({ title: evidence(entry.statement), facts: [isEntryKind(entry.kind) ? uiLabelOf('entry_kind', entry.kind) : entry.kind, ...(counted === undefined || counted.count === 0 ? [] : [`近 ${cited!.days} 天被引用 ${countText(cited!, counted.count, counted.capped)}`])],
      more: html`${entry.applicability ? knowledgeFacts([['适用', entry.applicability]]) : ''}${technical(techText([entry.reference, ...grounds, ...(entry.data === undefined ? [] : [JSON.stringify(entry.data, null, 2)])].join('\n')), '查看技术信息')}` });
  }), { label: '条目', lined: true, flush: true }), { flush: true, ...(nodes.next === null ? {} : { foot: nextPage(knowledgeTreePath(), { root, path, cursor: nodes.next }) }) });
  const body = folders === '' && entries === '' ? box(null, emptyBlock({ title: '这个文件夹里还没有知识' }, { card: true })) : html`<div class="hub-column">${folders}${entries}</div>`;
  return {
    status: 200,
    body: knowledgeShell(ctx.chrome(parts.at(-1) ?? name, { active: 'knowledge', facts: infos[0]?.build ? [`构建 ${infos[0].build.name}`, html`更新于 ${timestamp(infos[0].produced_at)}`] : [],
      crumbs: [{ href: knowledgePath(), label: '知识库' }, ...(parts.length === 0 ? [] : [{ href: to('/'), label: name }]), ...parts.slice(0, -1).map((part, index) => ({ href: to('/' + parts.slice(0, index + 1).join('/')), label: evidence(part) }))] }), body),
  };
}

export async function diffPage(ctx: PageContext): Promise<PageResult> {
  const from = param(ctx, 'from') ?? '', to = param(ctx, 'to') ?? '';
  if (!(await rootReadable(ctx, from)) || !(await rootReadable(ctx, to))) return neutralPage(ctx);
  const diff = await ctx.deps.knowledge.diffRoots(from, to);
  if (diff === null) return neutralPage(ctx);
  const lists = [['added', diff.added, to, '新增'], ['removed', diff.removed, from, '删除'], ['modified', diff.modified, to, '修改']] as const;
  const pages = lists.map(([key, paths]) => pagedArray(ctx, paths, 1000, `${key}_cursor`, `${from}:${to}:${key}`));
  if (pages.some((one) => one === null)) return invalidArrayCursor(ctx);
  const cards = lists.map(([key, paths, root, title], index) => {
    const listing = pages[index]!, parameters: Record<string, string> = { from, to };
    if (paths.length === 0) return '';
    for (const [name] of lists) { const value = param(ctx, `${name}_cursor`); if (value !== undefined) parameters[`${name}_cursor`] = value; }
    if (listing.next) parameters[`${key}_cursor`] = listing.next;
    return box({ title, meta: `${count(paths.length)} 处` }, rowList(listing.items.map((path) => ({ title: evidence(path.split('/').filter(Boolean).join(' › ')), href: href(knowledgeTreePath(), { root, path }) })), { label: title, lined: true, flush: true }), { flush: true, ...(listing.next ? { foot: pager({ next: { href: href(knowledgeDiffPath(), parameters), label: '下一页' } }) } : {}) });
  });
  const titles = new Map((await readableLines(ctx)).map(({ id, title }) => [id, title])), nameOf = async (root: string): Promise<string> => { const [info] = await ctx.deps.knowledge.rootInfo(root); return `${versionTitle(info, titles)}${info?.build ? `（${info.build.name}）` : ''}`; };
  return {
    status: 200,
    body: knowledgeShell(ctx.chrome('版本差异', { active: 'knowledge', crumbs: [{ href: knowledgePath(), label: '知识库' }], facts: [`从 ${await nameOf(from)}`, `到 ${await nameOf(to)}`] }),
      html`<div class="hub-column">${cards.every((card) => card === '') ? box(null, emptyBlock({ title: '两个版本没有差异' }, { card: true })) : cards}${technical(techText(`${from}\n${to}`), '查看编号')}</div>`),
  };
}
