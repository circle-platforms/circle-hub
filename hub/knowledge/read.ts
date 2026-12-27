import {applicabilityFields,applicabilityCriterion} from './applicability-fields.ts';
// The reading side of the knowledge tree: permission (the reader is an admin, or a pack assigned to them binds the product of
// the root; absent and forbidden are the same null, D05 R[3]), get_nodes pages with coverage, the TreeReader hub/refs resolves
// tree and entry references with (grounds from the version's composition, B01 R[5], K02 R[2]), the closed catalog of a root
// (C07), the diffs of two roots (paths, and entries of given kinds) and the provenance of an entry. Compositions are read
// through CompositionView, whether they are one record or parts.
import { KnowledgeError } from './errors.ts';
import { createHash } from 'node:crypto';
import {requestKnowledgeFact} from './requests.ts';
import { ApplicabilityFieldSchema, labelOf, type ApplicabilityField, EntryKindSchema, ValidityStatusSchema, type ChangeKind, type EntryKind, type ValidityStatus } from '../../contracts/generated/vocabulary.ts';
import type { CompositionRow, RootCatalog, TreeNodeBody } from '../../contracts/src/knowledge.ts';
import type { Applicability } from '../../contracts/src/product.ts';
import { TreePath } from '../../contracts/src/reference.ts';
import { MAX_IMPACT_PATHS } from '../../contracts/src/views.ts';
import type { EntryDiff, MissedPath, NodesPage, NodesQuery, NodeViews, PageRoom, RootDiff } from '../ports.ts';
import {selectCatalog} from './catalog-selection.ts';
import {emptyScopeNote} from './empty-scope.ts';
import type { Principal } from '../records/api.ts';
import { ReferenceSyntaxError, parseReference, pathOf, pathSegments, treeReference } from '../refs/api.ts';
import type { JsonValue, ReaderIdentity, TreeRead, TreeReader } from '../refs/api.ts';
import { createCatalogView, type CatalogEntry, type CatalogView } from '../rules/api.ts';
import { CompositionView, type ReadRow } from './composition.ts';
import { CONTRADICTION, pointerName } from './store.ts';
import { mapLimited } from './concurrency.ts';
import type { KnowledgeContext } from './context.ts';
import { readableProducts } from './readable-products.ts';
import { canonicalSize, compareText, cutText, entryDigest, type EntryContent } from './digest.ts';
import { catalogCanon, catalogData, catalogUse } from './produce.ts';
import type { LinkReading } from './links.ts';
import { Lru, type ProduceAction } from './store.ts';

/** K02 F[6]: applicability the producer could not read from the source structure. */
export const UNDECLARED = '未声明';
const MAX_DEPTH = 6;
/** Most distinct paths one get_nodes call examines; the rest are named in the coverage note. */
export const MAX_NODE_PATHS = 256;
const SHA256 = /^[0-9a-f]{64}$/;

/** Binds a tree reader to the composition a run locked (RootInfo.composition): its grounds and premises come from it alone. */
export interface TreeLock {
  composition?: string | null;
  compositions?: string[];
}

/** Display text of an entry's applicability (K02 R[2]: undeclared is said, never hidden). */
export function applicabilityText(applicability: Applicability | null, sources:readonly {field:ApplicabilityField;section:readonly string[];declaration?:Applicability;conflict?:boolean;superseded?:boolean}[]=[]): string {
  sources=sources.filter(source=>!source.superseded);
  const conflicts=new Set(sources.filter(source=>source.conflict).map(source=>source.field));
  const unread=new Set(sources.filter(source=>source.declaration!==undefined&&source.declaration[source.field]===undefined).map(source=>source.field));
  if(applicability===null&&!conflicts.size&&!unread.size)return UNDECLARED;
  const parts:string[]=[];
  const add=(field:ApplicabilityField,value:string)=>{
    if(conflicts.has(field)||unread.has(field))return;
    const inherited=applicability?.inherited?.includes(field);
    const sections=[...new Set(sources.filter(source=>source.field===field).map(source=>source.section.join('/')).filter(Boolean))];
    parts.push(labelOf('applicability_field',field)+' '+value+(inherited?'（继承自章节开头：'+(sections.length?sections.join('、'):'出处未取得；下一步读取组成记录中的来源片段')+'）':''));
  };
  if(applicability!==null){
  if(applicability.builds!==undefined)add('builds',applicability.builds.join('、')||'（无）');
  if(applicability.platforms!==undefined)add('platforms',applicability.platforms.join('、')||'（无）');
  if(applicability.models!==undefined)add('models',applicability.models.join('、')||'（无）');
  if(applicability.components!==undefined)add('components',[applicability.components.with?'装有 '+applicability.components.with.join('、'):'',applicability.components.without?'没有 '+applicability.components.without.join('、'):''].filter(Boolean).join('，'));
  if(applicability.memory!==undefined){const m=applicability.memory;const bounds=[m.minimum?(m.minimum.inclusive?'≥':'>')+m.minimum.bytes+' 字节':'',m.maximum?(m.maximum.inclusive?'≤':'<')+m.maximum.bytes+' 字节':''].filter(Boolean).join('，');add('memory',m.raw+'（'+bounds+'）');}
  if(applicability.licenses!==undefined)add('licenses',applicability.licenses.join('、')||'（无）');
  if(applicability.deployment_forms!==undefined)add('deployment_forms',applicability.deployment_forms.join('、')||'（无）');
  }
  for(const field of ApplicabilityFieldSchema.options)if(conflicts.has(field)||unread.has(field)){
    const paths=[...new Set(sources.filter(source=>source.field===field).map(source=>source.section.join('/')).filter(Boolean))];
    const location=paths.length?paths.join('、'):'出处未取得；下一步读取组成记录中的来源片段';
    const next=conflicts.has(field)?'下一步：来源维护者检查这些片段，修订或明确保留矛盾后重新同步':'下一步：读取组成记录里的来源片段检查原文';
    parts.push(labelOf('applicability_field',field)+' 未声明（章节开头'+(conflicts.has(field)?'冲突，双方值和片段保留在组成记录':'条件未能结构化，原文保留')+'：'+location+'；'+next+'）');
  }
  return parts.length?parts.join('；'):'未声明具体条件，不能据此判为无条件适用';
}

/** Source declarations are not target observations (K02 R[2], B01 F[4]). */
export function applicabilityPremises(applicability:Applicability|null):string[]{
  if(applicability===null)return [];
  return ApplicabilityFieldSchema.extract(['components','memory','licenses','deployment_forms']).options.filter(field=>applicability[field]!==undefined).map(field=>'目标前提，未检查：缺目标上的'+labelOf('applicability_field',field)+'观察；下一步：在目标上观察');
}

export interface ProvenanceRow {
  root: string;
  composition: string;
  product: string;
  build: string;
  path: string;
  entry: string;
  kind: string;
  /** The producers of the product pack that gave the entry at this path. */
  producers: string[];
  fragments: string[];
  basis: CompositionRow['basis'];
  decided_by: string;
  placement: CompositionRow['placement'] | null;
  /** The sources the fragments are in, with their external identity and read tier. */
  sources: Array<{ sha256: string; external: string; media_type: string; read_tier: string; basis: string; decided_by: string }>;
}

/** Nearest common ancestor of tree paths (K01 R[3]). */
function commonAncestor(paths: readonly string[][]): string[] {
  if (paths.length === 0) return [];
  let prefix = paths[0];
  for (const path of paths) {
    let k = 0;
    while (k < prefix.length && k < path.length && prefix[k] === path[k]) k++;
    prefix = prefix.slice(0, k);
  }
  return prefix;
}

/** One entry with its content, as a node shows it. */
interface EntryAt {
  digest: string;
  content: EntryContent;
}

/** Children of an expanded node read in one query. */
const CHILD_BATCH = 64;

function nodeSegments(path: string): string[] {
  const invalid = () => new KnowledgeError('路径格式不对；按 nodes 返回的 path 重读',{code:'REFERENCE_UNRESOLVED',detail:{path:'/paths'}});
  if (!TreePath.safeParse(path).success) throw invalid();
  try { return pathSegments(path); }
  catch (error) { if (error instanceof ReferenceSyntaxError) throw invalid(); throw error; }
}

function withFragments(view: NodeViews[number], rows: ReadonlyMap<string, ReadRow> | null): NodeViews[number] {
  if (rows === null) return view;
  return { ...view, entries: view.entries.map((entry) => { const fragments = rows.get(entry.entry)?.fragments; return fragments !== undefined && fragments.length > 0 ? Object.assign({}, entry, { fragments: [...fragments] }) : entry; }) };
}

export class TreeReading {
  readonly #context: KnowledgeContext;
  readonly #products = new Lru<string, { products: Set<string>; at: number }>(64,Number.POSITIVE_INFINITY,true);
  readonly #views = new Lru<string, CompositionView>(8,Number.POSITIVE_INFINITY,true);
  readonly #unplaced = new Lru<string,Map<string,ReadRow>>(8,64*1024*1024,true);
  readonly #unplacedPending = new Map<string,Promise<Map<string,ReadRow>>>();
  readonly #catalogs = new Lru<string, CatalogView | null>(8,Number.POSITIVE_INFINITY,true);

  #relations: LinkReading | null = null;

  setRelations(relations:LinkReading):void { this.#relations=relations; }

  constructor(context: KnowledgeContext) {
    this.#context = context;
  }

  // ------------------------------------------------------------ permission

  /** Products a root was produced for, memoized within this read; the mapping is append-only. */
  async productsOfRoot(root: string): Promise<Set<string>> {
    const cached = this.#products.get(root);
    const now = Date.now();
    if (cached !== undefined && now - cached.at < 30_000) return cached.products;
    const products = new Set((await this.#context.store.productionsOfRoot(root)).map((p) => p.detail.product));
    if (products.size > 0) this.#products.set(root, { products, at: now });
    return products;
  }

  /**
   * The reader is an enabled admin, or a pack assigned to them binds one of the products. The account is re-read; the
   * port's answer is decided once per request (readable-products.ts).
   */
  async mayReadProducts(reader: { id: string } | null | undefined, products: Iterable<string>): Promise<boolean> {
    const wanted = [...products];
    if (wanted.length === 0 || typeof reader?.id !== 'string') return false;
    const account = await this.#context.records.principals.get(reader.id);
    if (account === null || account.disabled) return false;
    if (account.role === 'admin') return true;
    const readable = await readableProducts(this.#context.packs, { id: account.id, name: account.name, role: account.role });
    return wanted.some((product) => readable.has(product));
  }

  async mayReadRoot(reader: { id: string } | null | undefined, root: string): Promise<boolean> {
    if (!SHA256.test(root)) return false;
    return this.mayReadProducts(reader, await this.productsOfRoot(root));
  }

  // ------------------------------------------------------------ structure

  async nodeAt(root: string, segments: readonly string[]): Promise<{ digest: string; node: TreeNodeBody } | null> {
    const at = await this.#locate(root, segments);
    return typeof at === 'string' ? null : at;
  }

  /** The node at a path, or the first level of the path that the tree does not have. */
  async #locate(root: string, segments: readonly string[]): Promise<{ digest: string; node: TreeNodeBody } | string> {
    let digest = root;
    let node = await this.#context.store.node(digest);
    for (const [at, segment] of segments.entries()) {
      const child = node?.children.find((c) => c.name === segment);
      if (child === undefined) return pathOf(segments.slice(0, at + 1));
      digest = child.digest;
      node = await this.#context.store.node(digest);
    }
    return node === null ? pathOf(segments) : { digest, node };
  }

  /** The paths that a tree does not have. */
  async missing(root: string, paths: readonly string[]): Promise<MissedPath[]> {
    const missed: MissedPath[] = [];
    for (const path of paths) {
      const at = await this.#locate(root, nodeSegments(path));
      if (typeof at === 'string') missed.push({ path, code: 'SOURCE_ABSENT', level: at });
    }
    return missed;
  }

  /** The composition of the newest production of a root. */
  async compositionOf(root: string): Promise<CompositionView | null> {
    const productions = await this.#context.store.productionsOfRoot(root);
    const latest = productions[productions.length - 1];
    if (latest === undefined) return null;
    return this.#view(latest);
  }

  /** Every composition of a root (one per production, a composition once), newest first. */
  async compositionsOf(root: string): Promise<CompositionView[]> {
    const productions = await this.#context.store.productionsOfRoot(root);
    const out: CompositionView[] = [];
    const seen = new Set<string>();
    for (let i = productions.length - 1; i >= 0; i--) {
      const digest = productions[i].detail.composition as string;
      if (seen.has(digest)) continue;
      seen.add(digest);
      const view = await this.#view(productions[i]);
      if (view !== null) out.push(view);
    }
    return out;
  }

  async #view(production: ProduceAction): Promise<CompositionView | null> {
    const digest = production.detail.composition as string;
    const cached = this.#views.get(digest);
    if (cached !== undefined) return cached;
    const body = await this.#context.store.composition(digest);
    if (body === null) return null;
    const view = new CompositionView(this.#context.store, digest, body);
    this.#views.set(digest, view);
    return view;
  }

  async #unplacedIndex(composition:CompositionView):Promise<Map<string,ReadRow>> {
    const cached=this.#unplaced.get(composition.record);if(cached)return cached;
    let pending=this.#unplacedPending.get(composition.record);
    if(!pending){pending=(async()=>{
      const rows=new Map<string,ReadRow>();
      for await(const row of composition.unplacedRows())rows.set(row.entry,{path:'/',entry:row.entry,kind:row.kind,producers:row.producers,fragments:row.fragments,basis:row.basis,decided_by:row.decided_by});
      this.#unplaced.set(composition.record,rows,canonicalSize([...rows]));return rows;
    })();this.#unplacedPending.set(composition.record,pending);}
    try{return await pending;}finally{if(this.#unplacedPending.get(composition.record)===pending)this.#unplacedPending.delete(composition.record);}
  }

  /**
   * The entries of a node with their content: from the composition's rows at the path when they carry it (parts), else from
   * the entry records. Sorted by kind, statement, digest.
   */
  async #entriesAt(rows: ReadonlyMap<string, ReadRow> | null, digests: readonly string[]): Promise<EntryAt[]> {
    const inRows = new Map<string, EntryContent>();
    for (const digest of digests) { const held = rows?.get(digest)?.content; if (held !== undefined && entryDigest(held) === digest) inRows.set(digest, held); }
    const stored = await this.#context.store.entries(digests.filter((digest) => !inRows.has(digest)));
    return digests
      .flatMap((digest) => { const content = inRows.get(digest) ?? stored.get(digest); return content === undefined ? [] : [{ digest, content }]; })
      .sort((a, b) => compareText(a.content.kind, b.content.kind) || compareText(a.content.statement, b.content.statement) || compareText(a.digest, b.digest));
  }

  /** The content of one entry: a part row's content when it hashes to the digest, else the verified entry record. */
  async #contentOf(rows: ReadonlyMap<string, ReadRow> | null, digest: string): Promise<EntryContent | null> {
    const inRow = rows?.get(digest)?.content;
    if (inRow !== undefined && entryDigest(inRow) === digest) return inRow;
    return this.#context.store.entry(digest);
  }

  // ------------------------------------------------------------ get_nodes

  /**
   * get_nodes (D05): each requested path and its subtree to `depth` in pre-order, each node once. The reader is checked
   * before anything of the request is read; at most MAX_NODE_PATHS distinct paths are examined (the rest are named in the
   * coverage note). A page ends at `pageNodes` nodes or once about `pageBytes` of statements, data and child lists are on
   * it; a node whose entries do not fit is split over pages by an entry offset in the cursor. A cursor is bound to its query
   * and must point inside the walk; coverage is complete only on the last page. Every page names the paths that the tree does
   * not have. `room` is what is left of a page that holds more than this read, and `placed` gives a path of the tree as the reader
   * knows it, for the notes.
   */
  async getNodes(query: NodesQuery, reader: Principal, room: Partial<PageRoom> = {}, placed: (path: string) => string = (path) => path): Promise<NodesPage | null> {
    const root = query.root;
    if (typeof root !== 'string' || !SHA256.test(root)) return null;
    if (query.composition!=null&&!SHA256.test(query.composition))return null;
    if (!(await this.mayReadRoot(reader, root))) return null;
    // The tool's default depth is 1 (contracts GetNodesInput).
    const depth = query.depth ?? 1;
    if (!Number.isInteger(depth) || depth < 0 || depth > MAX_DEPTH) throw new KnowledgeError('depth 超出范围；给 0 到 6 的整数',{code:'SUBMISSION_SCHEMA_VIOLATION',detail:{path:'/depth'}});
    const requested = query.paths === undefined || query.paths === null || query.paths.length === 0 ? ['/'] : query.paths;
    if (!Array.isArray(requested)) throw new KnowledgeError('paths 应为路径数组；按输入模式改正',{code:'SUBMISSION_SCHEMA_VIOLATION',detail:{path:'/paths'}});
    const paths: Array<{ text: string; segments: string[] }> = [];
    const seen = new Set<string>();
    const skipped: string[] = [];
    let skippedCount = 0;
    for (const path of requested) {
      if (typeof path !== 'string') throw new KnowledgeError('路径应为字符串；按 nodes 返回的 path 重读',{code:'SUBMISSION_SCHEMA_VIOLATION',detail:{path:'/paths'}});
      if (seen.has(path)) continue;
      seen.add(path);
      if (paths.length >= MAX_NODE_PATHS) {
        skippedCount++;
        if (skipped.length < 5) skipped.push(cutText(path, 100));
        continue;
      }
      paths.push({ text: path, segments: nodeSegments(path) });
    }
    const badCursor = (reason:string):never => {throw new KnowledgeError(`游标${reason}；请从首页重新读取`,{code:'REFERENCE_UNRESOLVED',detail:{path:'/cursor'},fix:'移除 cursor，从同一根、路径和深度的首页重新读取，再使用返回的 next'});};
    const decoded=query.cursor?decodeCursor(query.cursor):null;
    if(query.cursor&&!decoded)return badCursor('写法无效');
    if(decoded?.c&&query.composition!==undefined&&query.composition!==decoded.c)return badCursor('不属于所给组成');
    const hint=query.composition!==undefined?query.composition:decoded?.c;
    const relationComposition=hint===null?null:await this.#relations?.compositionFor(root,reader,hint)??null;
    if(hint&&!relationComposition)throw new KnowledgeError('所给组成不属于该根；按运行锁定的组成重读',{code:'REFERENCE_UNRESOLVED',detail:{path:'/cursor'}});
    const cursorComposition=relationComposition&&(relationComposition.body.links!==undefined||typeof hint==='string')?relationComposition.record:undefined;
    const queryKey=createHash('sha256').update(JSON.stringify([root,paths.map(p=>p.text),depth,...(cursorComposition?[cursorComposition]:[])])).digest('hex').slice(0,16);
    if(decoded&&decoded.q!==queryKey)return badCursor('不属于本次读取范围');
    const offset=decoded?.o??0,entryOffset=decoded?.e??0;
    const rootNode=await this.#context.store.node(root);
    if (rootNode === null) throw new KnowledgeError('已授权的根缺少原件；请管理员从备份恢复后重读',{code:'SOURCE_INTEGRITY_UNPROVEN'});
    const chosen = await this.#readableComposition(root, reader, rootNode, relationComposition);
    if (chosen === null) return null;
    const composition = chosen.composition;
    if(composition?.body.empty_scope){
      if(offset!==0||entryOffset!==0)throw new KnowledgeError('空根没有后续页；从首页重读',{code:'REFERENCE_UNRESOLVED',detail:{path:'/cursor'}});
      return {nodes:[],next:null,coverage:{complete:true,examined:0,total:0,note:emptyScopeNote(composition.body.empty_scope)!}};
    }
    const pageNodes = room.nodes ?? this.#context.limits.pageNodes;
    const pageBytes = room.bytes ?? this.#context.limits.pageBytes;

    const missed = await this.missing(root, paths.map((path) => path.text));
    // Each node is emitted when it is first reached; the levels still to go when it was reached, at most.
    const reached = new Map<string, number>();
    const page: NodeViews = [];
    // The walk's state: nodes walked completely so far (a node split over pages counts once its last part is on a page),
    // bytes on the page, where the next page starts, the note of a split node, and whether the cursor points into the walk.
    const walk: { position: number; bytes: number; next: { o: number; e: number } | null; split: string | null; invalid: boolean } = {
      position: 0,
      bytes: 0,
      next: null,
      split: null,
      invalid: false,
    };
    const visit = async (segments: string[], digest: string, node: TreeNodeBody, levels: number): Promise<boolean> => {
      const path = pathOf(segments);
      // Nothing lies deeper than the node's height. A subtree reached before with at least as many levels to go holds
      // nothing new, so overlapping paths walk each node a bounded number of times however many of them a request names.
      const remaining = Math.min(levels, node.height);
      const before = reached.get(path);
      if (before !== undefined && before >= remaining) return true;
      reached.set(path, remaining);
      if (before === undefined) {
        if (walk.position >= offset) {
          const start = walk.position === offset ? entryOffset : 0;
          if (page.length >= pageNodes) {
            walk.next = { o: walk.position, e: start };
            return false;
          }
          const rows = composition === null ? null : await composition.rowsAt(path);
          const entries = await this.#entriesAt(rows, node.entries);
          if (start > 0 && start >= entries.length) {
            walk.invalid = true;
            return false;
          }
          // The child list goes with the node and is never split; the entries are taken while they fit.
          let size = node.children.reduce((sum, child) => sum + 2 * Buffer.byteLength(child.name, 'utf8') + 100, 0);
          if (page.length > 0 && walk.bytes + size > pageBytes) {
            walk.next = { o: walk.position, e: start };
            return false;
          }
          let taken = start;
          for (; taken < entries.length; taken++) {
            const one = Buffer.byteLength(entries[taken].content.statement, 'utf8') + canonicalSize(entries[taken].content.data)+canonicalSize(applicabilityFields(entries[taken].content.data,entries[taken].content.applicability))+256;
            // A page always takes something, so that paging ends even when one entry alone is larger than the budget.
            if ((page.length > 0 || taken > start) && walk.bytes + size + one > pageBytes) break;
            size += one;
          }
          if (taken === start && start < entries.length) {
            walk.next = { o: walk.position, e: start };
            return false;
          }
          walk.bytes += size;
          page.push(this.#nodeView(root, segments, digest, node, rows, entries.slice(start, taken),composition));
          if (taken < entries.length) {
            walk.split = `节点 ${placed(path)} 的条目分在几页里：这一页给出第 ${start + 1} 到第 ${taken} 个（共 ${entries.length} 个），其余在下一页`;
            walk.next = { o: walk.position, e: taken };
            return false;
          }
        }
        walk.position++;
      }
      if (remaining === 0) return true;
      // The children are read in batches of CHILD_BATCH as the walk reaches them, so a full page stops the reading, verified as
      // node() verifies them (the same oldest record). A child the batch did not find, or every child of a batch that failed,
      // is read on its own as before, so a missing or corrupt record is reported where the walk reaches it.
      for (let at = 0; at < node.children.length; at += CHILD_BATCH) {
        const slice = node.children.slice(at, at + CHILD_BATCH);
        const batch = await this.#context.store.nodes(slice.map((child) => child.digest)).catch(() => null);
        for (const child of slice) {
          const childNode = batch?.get(child.digest) ?? await this.#context.store.node(child.digest);
          if (childNode === null) continue;
          if (!(await visit([...segments, child.name], child.digest, childNode, remaining - 1))) return false;
        }
      }
      return true;
    };
    for (const path of paths) {
      const found = await this.nodeAt(root, path.segments);
      if (found !== null && !(await visit(path.segments, found.digest, found.node, depth))) break;
    }
    // A cursor that points past the walk (or into a node without such an entry) was not made by this query.
    if (walk.invalid || (walk.next === null && (offset > 0 || entryOffset > 0) && offset >= walk.position)) return badCursor('位置已经超出本次读取范围');
    const notes: string[] = [];
    if (walk.split !== null) notes.push(walk.split);
    if (skippedCount > 0) notes.push(`一次最多读 ${MAX_NODE_PATHS} 个路径，其余 ${skippedCount} 个没有读：${skipped.join('、')}${skippedCount > skipped.length ? '…' : ''}`);
    let relationRoom=Math.max(0,pageBytes-walk.bytes);
    let relationNoteShown=false;
    const relations=await this.#relations?.prepareBacklinks(root,reader,hint===null?null:relationComposition?.record,relationComposition);
    if(relations)for(const node of page){
      const backlinks=await relations(node.path);
      if(backlinks&&!backlinks.configured){if(!relationNoteShown){notes.push(...backlinks.notes);relationNoteShown=true;}continue;}
      if(backlinks){
        let used=canonicalSize({...backlinks,entries:[]}),kept=0;
        while(kept<backlinks.entries.length&&used+canonicalSize(backlinks.entries[kept])<=relationRoom)used+=canonicalSize(backlinks.entries[kept++]);
        if(kept<backlinks.entries.length){backlinks.entries=backlinks.entries.slice(0,kept);backlinks.truncated=true;backlinks.notes.push('反向引用明细达到本页字节上限，合计不受影响；按组成读取反向视图继续翻页');}
        relationRoom=Math.max(0,relationRoom-used);node.backlinks=backlinks;
      }
    }
    for(const message of await relations?.pageNotes?.()??[])if(!notes.includes(message))notes.push(message);
    const note = notes.length === 0 ? undefined : notes.join('；');
    const cursor = walk.next === null ? null : encodeCursor({ ...walk.next, q: queryKey, ...(cursorComposition?{c:cursorComposition}:{}) });
    const examined = walk.position;
    return {
      nodes: page,
      next: cursor,
      coverage:
        cursor === null
          ? { complete: missed.length === 0 && skippedCount === 0, examined, total: examined, ...(note ? { note } : {}) }
          : { complete: false, examined, ...(note ? { note } : {}) },
      ...(missed.length > 0 ? { missed } : {}),
    };
  }

  async #readableComposition(root: string, reader: Principal, rootNode: TreeNodeBody, related: CompositionView | null): Promise<{ composition: CompositionView | null } | null> {
    let composition = related ?? await this.compositionOf(root);
    if (composition?.body.empty_scope || rootNode.entries.length === 0 && rootNode.children.length === 0) {
      if (!composition || !await this.mayReadProducts(reader, [composition.body.product])) {
        const candidates = related ? [related] : await this.compositionsOf(root);
        composition = null;
        for (const view of candidates) if (await this.mayReadProducts(reader, [view.body.product])) { composition = view; break; }
      }
      if (!composition) return null;
    }
    return { composition };
  }

  async subtreeNodes(query: { root: string; paths?: readonly string[]; composition?: string | null }, reader: Principal): Promise<AsyncGenerator<NodeViews[number]> | null> {
    const root = query.root;
    if (typeof root !== 'string' || !SHA256.test(root)) return null;
    if (query.composition != null && !SHA256.test(query.composition)) return null;
    if (!(await this.mayReadRoot(reader, root))) return null;
    const starts: string[][] = [];
    for (const path of query.paths === undefined || query.paths.length === 0 ? ['/'] : query.paths) starts.push(nodeSegments(path));
    const hint = query.composition;
    const relationComposition = hint === null ? null : await this.#relations?.compositionFor(root, reader, hint) ?? null;
    if (hint && !relationComposition) throw new KnowledgeError('所给组成不属于该根；按运行锁定的组成重读',{code:'REFERENCE_UNRESOLVED',detail:{path:'/composition'}});
    const rootNode = await this.#context.store.node(root);
    if (rootNode === null) throw new KnowledgeError('已授权的根缺少原件；请管理员从备份恢复后重读',{code:'SOURCE_INTEGRITY_UNPROVEN'});
    const readable = await this.#readableComposition(root, reader, rootNode, relationComposition);
    if (readable === null || readable.composition?.body.empty_scope) return null;
    const chosen = readable.composition, reading = this, seen = new Set<string>();
    async function* walk(segments: string[], digest: string, node: TreeNodeBody): AsyncGenerator<NodeViews[number]> {
      const path = pathOf(segments);
      if (seen.has(path)) return;
      seen.add(path);
      const rows = chosen === null ? null : await chosen.rowsAt(path);
      yield withFragments(reading.#nodeView(root, segments, digest, node, rows, await reading.#entriesAt(rows, node.entries), chosen), rows);
      for (let at = 0; at < node.children.length; at += CHILD_BATCH) {
        const slice = node.children.slice(at, at + CHILD_BATCH);
        const batch = await reading.#context.store.nodes(slice.map((child) => child.digest)).catch(() => null);
        for (const child of slice) {
          const childNode = batch?.get(child.digest) ?? await reading.#context.store.node(child.digest);
          if (childNode !== null) yield* walk([...segments, child.name], child.digest, childNode);
        }
      }
    }
    return (async function* () {
      for (const segments of starts) {
        const found = await reading.nodeAt(root, segments);
        if (found !== null) yield* walk([...segments], found.digest, found.node);
      }
    })();
  }

  #nodeView(root: string, segments: string[], digest: string, node: TreeNodeBody, rows: ReadonlyMap<string, ReadRow> | null, entries: EntryAt[],composition:CompositionView|null): NodeViews[number] {
    const path = pathOf(segments);
    return {
      path,
      reference: treeReference(root, path),
      name: node.name,
      level: node.level,
      digest,
      children: node.children.map((child) => ({ name: child.name, path: pathOf([...segments, child.name]), digest: child.digest })),
      entries: entries.map(({ digest: entry, content }) => {
        const placement = rows?.get(entry)?.placement;
        const conditions = applicabilityText(content.applicability,rows?.get(entry)?.applicability_sources??[]);
        const applicability = [...(conditions === UNDECLARED ? [] : [conditions]), ...(placement === undefined ? [] : [placement.note])].join('；');
        return {
          entry,
          // Entries are checked against the entry_kind axis before they are stored; a stored kind outside it is corruption.
          kind: EntryKindSchema.parse(content.kind),
          statement: content.statement,
          reference: treeReference(root, path, entry),
          ...(applicability === '' ? {} : { applicability }),
          applicability_fields:applicabilityFields(content.data,content.applicability),
          applicability_context:{composition:composition?.record??null,criteria_digest:applicabilityCriterion(composition?.body.applicability_context,composition?.body.known_builds)},
          data: content.data,
        };
      }),
    };
  }

  // ------------------------------------------------------------ TreeReader for hub/refs

  /**
   * The reader hub/refs resolves tree and entry references with. Grounds come from the version composition (B01 R[5]):
   * bound to a composition (`lock`, the RootInfo.composition a run locked) the fragments of that composition alone; unbound,
   * the fragments of every composition of the root (builds whose trees have equal content share one root), each also
   * listed with its build under `validity.compositions` (K02 R[2]: which version's composition provides the fragment).
   */
  treeReader(lock: TreeLock | null = null): TreeReader {
    const bound = typeof lock?.composition === 'string' && SHA256.test(lock.composition) ? lock.composition : null;
    return {
      read: async (root, path, entry, reader) => {
        let selected = bound;
        for (const digest of lock?.compositions ?? []) {
          const body = await this.#context.store.composition(digest);
          if (body?.root === root) { selected = digest; break; }
        }
        return this.#read(root, path, entry, reader, selected);
      },
      readEntry: (entry, reader) => this.#readEntry(entry, reader),
      // A path or entry that `read` does not find in a root the reader may read is a mistake in the reference.
      hasRoot: async (root, reader) => (await this.mayReadRoot({ id: reader.user }, root)) && (await this.#context.store.node(root)) !== null,
      // Whether the Hub holds the root or entry at all, so refs tells absent from forbidden (D05 R[3], decision 112).
      // A root of no product is a knowledge space's (personal or team): whether it exists stays neutral (D05 R[3]).
      rootExists: async (root) => !SHA256.test(root) || (await this.#context.store.node(root)) === null ? false : (await this.productsOfRoot(root)).size > 0 ? true : null,
      entryExists: async (entry) => SHA256.test(entry) && (await this.#context.store.entry(entry)) !== null,
    };
  }

  async #read(root: string, path: string, entry: string | null, reader: ReaderIdentity, bound: string | null): Promise<TreeRead | null> {
    if (!(await this.mayReadRoot({ id: reader.user }, root))) return null;
    let segments: string[];
    try {
      segments = pathSegments(path);
    } catch (error) {
      if (error instanceof ReferenceSyntaxError) return null;
      throw error;
    }
    const found = await this.nodeAt(root, segments);
    if (found === null) return null;
    const all = await this.compositionsOf(root);
    // A lock on another root's composition does not apply here: every composition of this root grounds the read.
    const locked = bound === null ? [] : all.filter((c) => c.record === bound);
    const compositions:CompositionView[]=[];
    for(const composition of locked.length>0?locked:all)if(await this.mayReadProducts({id:reader.user},[composition.body.product]))compositions.push(composition);
    if(compositions.length===0)return null;
    const canonical = pathOf(segments);
    const premises = compositions.map((c) => `rec:${c.record}`);
    const unplacedAtRoot=new Set<string>();
    const rowsOf=await Promise.all(compositions.map(async composition=>{
      const rows=new Map(await composition.rowsAt(canonical));
      if(canonical==='/'&&entry!==null&&!found.node.entries.includes(entry)){
        const row=(await this.#unplacedIndex(composition)).get(entry);
        if(row){unplacedAtRoot.add(entry);rows.set(entry,row);}
      }
      return rows;
    }));
    const groundsOf = (digests: readonly string[]): { grounds: string[]; tagged: Array<{ composition: string; build: string; grounds: string[] }> } => {
      const grounds: string[] = [];
      const tagged = compositions.map((c, i) => {
        const own: string[] = [];
        for (const digest of digests) for (const fragment of rowsOf[i].get(digest)?.fragments ?? []) if (!own.includes(fragment)) own.push(fragment);
        for (const fragment of own) if (!grounds.includes(fragment)) grounds.push(fragment);
        return { composition: c.record, build: c.body.build?.name ?? UNDECLARED, grounds: own };
      });
      return { grounds, tagged };
    };
    // The machine-checkable validity of what is read (B01 R[2], K03 R[5]). Every condition that holds is listed with
    // its source; the status is the first of them in the fixed order rule_withdrawn > cited_fragment_changed >
    // contradicted (README). grounds_withdrawn and premise_failed have no data source today; tree entries carry no
    // expiry (record claims: hub/refs). cited_fragment_changed compares the cited root X with the reader's root Y —
    // the root of the composition the reader's lock names: X ≠ Y and Y's entry at the same path differs or is absent
    // (K03 R[5]). The same root never flags (roots are content-addressed); without a lock there is no reader root to
    // compare against, and nothing is claimed, honestly.
    // The reader's root Y (K01 R[6], K03 R[5]): in a run, the root of the composition the lock names; outside a run,
    // the CURRENT-ROOT POINTER of the product line the cited root belongs to. When the pointer cannot be taken (the
    // line has no root yet) there is no Y and nothing is claimed, honestly (README).
    const readerRoot=await(async():Promise<string|null>=>{
      if(bound!==null){
        const target=await this.#context.store.composition(bound);
        return target!==null&&await this.mayReadProducts({id:reader.user},[target.product])?target.root:null;
      }
      // Only readable compositions may select comparison targets. Several readable scopes are unambiguous only
      // when every current pointer names the same root; otherwise the reader must supply a composition.
      const scopes=new Map(compositions.map(composition=>[pointerName(composition.body.product,composition.body.version?.line ?? null),true]));
      const targets=await Promise.all([...scopes.keys()].map(async name=>(await this.#context.records.pointers.get(name))?.target??null));
      return targets.length>0&&targets.every(root=>root!==null)&&new Set(targets).size===1?targets[0]:null;
    })();
    // Pack lookups of one read are cached (a withdrawn version is asked once, not once per row).
    const packCache = new Map<string, Promise<boolean>>();
    const withdrawn = (ref: string): Promise<boolean> => {
      let hit = packCache.get(ref);
      if (hit === undefined) {
        hit = this.#context.packs.pack(ref).then((pack) => pack === null);
        packCache.set(ref, hit);
      }
      return hit;
    };
    const CONDITIONS = ValidityStatusSchema.extract(['rule_withdrawn', 'grounds_withdrawn', 'credential_unreadable', 'premise_failed', 'cited_fragment_changed', 'contradicted']);
    type Condition = (typeof CONDITIONS.options)[number];
    const ORDER: readonly Condition[] = CONDITIONS.options;
    type Relation = { digest: string; source: string; at: string; other: string; by: string; provenance: string };
    /** Every contradiction relation of these digests: ONE findMany per read (all digests at once — the query count
     * never grows with the entry count); findMany pages internally until exhausted, so nothing is silently capped. */
    const relationsOf = async (digests: readonly string[]): Promise<Relation[]> => {
      const out: Relation[] = [];
      if (digests.length === 0) return out;
      const records = await this.#context.store.records.findMany<{ relation?: string; at?: string; other?: string; by?: string; claim?: string }>({ key: CONTRADICTION, values: [...digests], kind: 'claim' });
      for (const record of records) {
        const body = record.body as { relation?: string; at?: string; other?: string; by?: string; claim?: string };
        if (body.relation !== 'contradicts') continue;
        // The claim address names the digest this relation flags (tree:<root>/<path>@<digest>).
        const digest = /@([0-9a-f]{64})$/.exec(body.claim ?? '')?.[1] ?? digests[0]!;
        out.push({ digest, source: `rec:${record.digest}`, at: body.at ?? record.created_at, other: body.other ?? '', by: body.by ?? '', provenance: record.provenance });
      }
      return out;
    };

    const applicabilitySourcesOf=(digests:readonly string[])=>{
      const sources:NonNullable<CompositionRow['applicability_sources']>=[];
      for(const rows of rowsOf)for(const digest of digests)for(const origin of rows.get(digest)?.applicability_sources??[])if(!sources.some(existing=>JSON.stringify(existing)===JSON.stringify(origin)))sources.push(origin);
      return sources;
    };

    const validityOfRows = async (digests: readonly string[]): Promise<{
      status: ValidityStatus;
      unevaluated: Array<{condition: ValidityStatus; missing: string; action: string; request?: string; audience_user?: string; deadline?: string}>;
      bound: string[];
      conditions: Array<{ condition: Condition; source: string }>;
      contradictions: Array<{ source: string; at: string; other: string }>;
      cited_root?: string;
      reader_root?: string;
    }> => {
      const conditions: Array<{ condition: Condition; source: string }> = [];
      const unevaluated: Array<{condition: ValidityStatus; missing: string; action: string; request?: string; audience_user?: string; deadline?: string}> = [];
      if (readerRoot === null && digests.length > 0) unevaluated.push({condition:'cited_fragment_changed',missing:'读者锁定的组成或当前根指针',action:'管理员检查该版本线的当前根并设置指针，或用运行锁定的组成重读'});
      const fragments=groundsOf(digests).grounds;
      const sourceRows=(await Promise.all(compositions.map(c=>c.sources()))).flat().filter(source=>fragments.some(fragment=>fragment.startsWith(`src:${source.sha256}/`)));
      if (digests.length > 0 && fragments.length === 0) unevaluated.push({condition:'grounds_withdrawn',missing:'条目在组成中的来源片段',action:'管理员从原始来源重新生产该构建并检查片段'});
      const checkedSources=new Set<string>();
      for(const source of sourceRows){
        if(checkedSources.has(source.artifact))continue;checkedSources.add(source.artifact);
        const admin=this.#context.admin;
        if(!admin){unevaluated.push({condition:'grounds_withdrawn',missing:'读取原件的同步管理员上下文',action:'配置同步管理员后重新读取'});continue;}
        try{
          const observed=await this.#context.records.artifacts.source(admin,source.sha256,{consumer:'model',record:source.artifact});
          if(observed===null)unevaluated.push({condition:'grounds_withdrawn',missing:'当前核验身份可读的已锁定原件记录',action:'管理员检查原件是否存在及共享读取授权，恢复核验条件后重新读取'});
          else if(observed.readTier==='retain_only')conditions.push({condition:'credential_unreadable',source:`rec:${source.artifact}`});
          else if(observed.bytes===null)unevaluated.push({condition:'grounds_withdrawn',missing:'模型可读的原件',action:'管理员检查原件读取档位后重读'});
        }catch{unevaluated.push({condition:'grounds_withdrawn',missing:'可核验的原件字节',action:'管理员恢复来源原件并重新读取'});}
      }
      for(const digest of digests){
        const content=await this.#contentOf(rowsOf[0]??null,digest);
        const declared=Object.entries(content?.applicability??{}).filter(([,values])=>Array.isArray(values)&&values.length>0);
        if(declared.length>0)unevaluated.push({condition:'premise_failed',missing:`适用条件的目标事实：${declared.map(([key])=>key).join('、')}`,action:'管理员检查条目声明与运行目标的构建、平台和型号后重读'});
      }
      for(const pending of unevaluated){
        const request=await requestKnowledgeFact(this.#context,{subject:`tree:${root}${canonical}`,missing:pending.missing,action:pending.action,inputs:premises});
        Object.assign(pending,{request:request.reference,audience_user:request.audience_user,deadline:request.deadline});
      }
      // rule_withdrawn: the pack version that decided a row is no longer published.
      const decidedBy = new Set<string>();
      for (const [i, c] of compositions.entries()) for (const digest of digests) {
        const row = rowsOf[i].get(digest);
        if (row !== undefined) decidedBy.add(row.decided_by);
      }
      for (const ref of [...decidedBy].sort()) if (await withdrawn(ref)) conditions.push({ condition: 'rule_withdrawn', source: ref });
      // cited_fragment_changed: X ≠ Y, and Y's entry at the same path differs or the path is absent in Y.
      if (digests.length === 1 && readerRoot !== null && readerRoot !== root) {
        const view = (await this.compositionsOf(readerRoot))[0];
        const yRows = view === undefined ? null : await view.rowsAt(canonical);
        if (yRows === null || !yRows.has(digests[0]!)) {
          conditions.push({ condition: 'cited_fragment_changed', source: `引用根 ${root}，读者根 ${readerRoot}；主张在 ${root} 上仍成立` });
        }
      }
      // contradicted: relations this reader may see — their own candidate relations and the Hub's deterministic ones
      // (K05 R[4]: someone else's private candidate relation never flags another reader, an admin included).
      const contradictions: Array<{ source: string; at: string; other: string }> = [];
      const relations = await relationsOf(digests);
      for (const relation of relations) {
        if (!digests.includes(relation.digest)) continue;
        const visible = relation.provenance !== 'candidate' || relation.by === reader.user;
        if (visible) contradictions.push({ source: relation.source, at: relation.at, other: relation.other });
      }
      if (contradictions.length > 0) conditions.push({ condition: 'contradicted', source: contradictions.map((c) => c.source).join('、') });
      const sourceConflicts=applicabilitySourcesOf(digests).filter(source=>source.conflict&&!source.superseded);
      if(sourceConflicts.length)conditions.push({condition:'contradicted',source:'章节开头条件冲突；未裁决：'+sourceConflicts.map(source=>labelOf('applicability_field',source.field)+' '+source.fragment).join('、')});
      let status: ValidityStatus = unevaluated.length > 0 ? 'not_evaluated' : 'valid';
      for (const condition of ORDER) if (conditions.some((c) => c.condition === condition)) { status = condition; break; }
      const result: {
        status: ValidityStatus;
      unevaluated: Array<{condition: ValidityStatus; missing: string; action: string; request?: string; audience_user?: string; deadline?: string}>;
        bound: string[];
        conditions: Array<{ condition: Condition; source: string }>;
        contradictions: Array<{ source: string; at: string; other: string }>;
        cited_root?: string;
        reader_root?: string;
      } = { status, unevaluated, bound: [root, ...digests], conditions, contradictions };
      if (digests.length === 1 && readerRoot !== null && readerRoot !== root) {
        result.cited_root = root;
        result.reader_root = readerRoot;
      }
      return result;
    };

    if (entry !== null) {
      if(!found.node.entries.includes(entry)&&!unplacedAtRoot.has(entry))return null;
      const content = await this.#contentOf(rowsOf[0] ?? null, entry);
      if (content === null) return null;
      const { grounds, tagged } = groundsOf([entry]);
      const validity = await validityOfRows([entry]);
      return {
        text: content.statement,
        mediaType: 'text/plain',
        readTier: 'model_readable',
        data: { kind: content.kind, data: content.data, applicability: content.applicability,applicability_sources:applicabilitySourcesOf([entry]) } as JsonValue,
        grounds,
        validity: {
          ...validity,
          premises: [...(content.applicability === null ? [...premises, `适用条件：${UNDECLARED}`] : premises),...applicabilityPremises(content.applicability)],
          compositions: tagged,
        } as JsonValue,
      };
    }
    const entries = await this.#entriesAt(rowsOf[0] ?? null, found.node.entries);
    const { grounds, tagged } = groundsOf(entries.map((e) => e.digest));
    const validity = await validityOfRows(entries.map((e) => e.digest));
    const emptyNote=canonical==='/'?emptyScopeNote(compositions[0]?.body.empty_scope):null;
    const text = entries.length > 0 ? entries.map((e) => e.content.statement).join('\n\n') : emptyNote??found.node.children.map((c) => c.name).join('\n');
    return {
      text,
      mediaType: 'text/plain',
      readTier: 'model_readable',
      data: { name: found.node.name, level: found.node.level, children: found.node.children.map((c) => c.name), entries: [...found.node.entries],...(emptyNote?{note:emptyNote}:{}) },
      grounds,
      validity: { ...validity, premises:[...new Set([...premises,...entries.flatMap(entry=>applicabilityPremises(entry.content.applicability))])], compositions: tagged } as JsonValue,
    };
  }

  async #readEntry(entry: string, reader: ReaderIdentity): Promise<TreeRead | null> {
    if (!SHA256.test(entry)) return null;
    const products = await this.#context.store.entryProducts(entry);
    if (!(await this.mayReadProducts({ id: reader.user }, products))) return null;
    const content = await this.#context.store.entry(entry);
    if (content === null) return null;
    return {
      text: content.statement,
      mediaType: 'text/plain',
      readTier: 'model_readable',
      data: { kind: content.kind, data: content.data, applicability: content.applicability } as JsonValue,
      grounds: [],
    };
  }

  // ------------------------------------------------------------ catalog

  async catalog(root: string, catalogId: string, selection?:{base:string;lines:string[]}): Promise<CatalogView | null> {
    if (!SHA256.test(root)) return null;
    const productions = await this.#context.store.productionsOfRoot(root);
    for (let i = productions.length - 1; i >= 0; i--) {
      const view = await this.#view(productions[i]);
      const declaration = view?.body.catalogs.find((c) => c.id === catalogId);
      if (view === null || declaration === undefined) continue;
      if(selection)return selectCatalog({root,selection,declaration,nodeAt:segments=>this.nodeAt(root,segments),node:digest=>this.#context.store.node(digest),rowsAt:path=>view.rowsAt(path),entries:ids=>this.#context.store.entries(ids,undefined,{cache:false})});
      const key = `${root}\u0000${catalogId}\u0000${view.record}`;
      const cached = this.#catalogs.get(key);
      if (cached !== undefined) return cached;
      // Members: entries of the declared kind, of the declared producer when the catalog names one (product@1 catalogs).
      const producer = declaration.producer;
      const rows = await view.rowsWithContent(new Set([declaration.entry_kind]), (row) => producer === undefined || row.producers.includes(producer));
      const kept: Array<{ entry: CatalogEntry; segments: string[] }> = [];
      for (const row of rows) {
        const data = catalogData(row.content.data);
        if (data === null) continue;
        const entry: CatalogEntry = { words: data.words, signatures: data.signatures, reference: treeReference(root, row.path, row.entry) };
        if (data.summary !== undefined) entry.summary = data.summary;
        kept.push({ entry, segments: pathSegments(row.path) });
      }
      const catalog = createCatalogView(
              kept.map((m) => m.entry),
              { reference: treeReference(root, pathOf(commonAncestor(kept.map((m) => m.segments)))), complete: declaration.complete, caseSensitive: declaration.case_sensitive },
            );
      this.#catalogs.set(key, catalog);
      return catalog;
    }
    return null;
  }

  /**
   * The declaration of a catalog in the newest production of a root that declares it, and its members by entry digest:
   * the path and the syntax canon (catalogCanon). Same reading as catalog(): the kind and the producer from the
   * declaration, catalog-parseable rows only. Null when no production of the root declares the catalog.
   */
  async catalogMembers(root: string, catalogId: string): Promise<{ declaration: RootCatalog; members: Map<string, { path: string; canon: string }> } | null> {
    if (!SHA256.test(root)) return null;
    const productions = await this.#context.store.productionsOfRoot(root);
    for (let i = productions.length - 1; i >= 0; i--) {
      const view = await this.#view(productions[i]);
      const declaration = view?.body.catalogs.find((c) => c.id === catalogId);
      if (view === null || declaration === undefined) continue;
      const producer = declaration.producer;
      const rows = await view.rowsWithContent(new Set([declaration.entry_kind]), (row) => producer === undefined || row.producers.includes(producer));
      const members = new Map<string, { path: string; canon: string }>();
      for (const row of rows) {
        const canon = catalogCanon(row.content.data);
        if (canon === null) continue;
        members.set(row.entry, { path: row.path, canon });
      }
      return { declaration, members };
    }
    return null;
  }

  /**
   * Whether a catalog is the same in two roots for what a workflow's checks read of it (decision 254, W03 R[9]): the same declaration
   * (kind, producer, completeness, case), and at every path whose entries differ between the roots the same members by catalogUse (the
   * syntax, the access level and the native types; not the descriptive fields). Members are taken as catalog() takes them. Only the
   * nodes that differ between the roots are read, so the cost follows the difference and not the size of the catalog. Null when a root
   * is unknown or has no production that declares the catalog.
   */
  async sameCatalog(from: string, to: string, catalogId: string): Promise<boolean | null> {
    const declared = async (root: string): Promise<{ view: CompositionView; declaration: RootCatalog } | null> => {
      if (!SHA256.test(root)) return null;
      const productions = await this.#context.store.productionsOfRoot(root);
      for (let i = productions.length - 1; i >= 0; i--) {
        const view = await this.#view(productions[i]);
        const declaration = view?.body.catalogs.find((c) => c.id === catalogId);
        if (view !== null && declaration !== undefined) return { view, declaration };
      }
      return null;
    };
    const [a, b] = await Promise.all([declared(from), declared(to)]);
    if (a === null || b === null) return null;
    const [x, y] = [a.declaration, b.declaration];
    if (x.entry_kind !== y.entry_kind || (x.producer ?? null) !== (y.producer ?? null) || x.complete !== y.complete || x.declared_complete !== y.declared_complete || x.case_sensitive !== y.case_sensitive || x.members !== y.members) return false;
    const nodes = await this.changedNodes(from, to);
    if (nodes === null) return null;
    const members = async (side: { view: CompositionView; declaration: RootCatalog }, path: string, entries: readonly string[]): Promise<string[]> => {
      if (entries.length === 0) return [];
      const rows = await side.view.rowsAt(path);
      const out: string[] = [];
      for (const entry of entries) {
        const row = rows.get(entry);
        if (row === undefined || row.kind !== side.declaration.entry_kind || (side.declaration.producer !== undefined && !row.producers.includes(side.declaration.producer))) continue;
        const content = row.content ?? (await this.#context.store.entry(entry));
        const use = content === null || content === undefined ? null : catalogUse(content.data);
        if (use !== null) out.push(use);
      }
      return out.sort(compareText);
    };
    for (const node of nodes) {
      const [before, after] = await Promise.all([members(a, node.path, node.before), members(b, node.path, node.after)]);
      if (before.length !== after.length || before.some((use, index) => use !== after[index])) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ diffs

  async diff(from: string, to: string): Promise<RootDiff | null> {
    if (!SHA256.test(from) || !SHA256.test(to)) return null;
    const store = this.#context.store;
    if ((await store.node(from)) === null || (await store.node(to)) === null) return null;
    const added: string[] = [];
    const removed: string[] = [];
    const modified: string[] = [];
    const all = async (segments: string[], digest: string, into: string[]): Promise<void> => {
      into.push(pathOf(segments));
      const node = await store.node(digest);
      for (const child of node?.children ?? []) await all([...segments, child.name], child.digest, into);
    };
    const walk = async (segments: string[], a: string, b: string): Promise<void> => {
      if (a === b) return;
      const na = await store.node(a);
      const nb = await store.node(b);
      if (na === null || nb === null) return;
      if (na.entries.length !== nb.entries.length || na.entries.some((e, i) => nb.entries[i] !== e)) modified.push(pathOf(segments));
      const childrenA = new Map(na.children.map((c) => [c.name, c.digest]));
      const childrenB = new Map(nb.children.map((c) => [c.name, c.digest]));
      const names = [...new Set([...childrenA.keys(), ...childrenB.keys()])].sort(compareText);
      for (const name of names) {
        const da = childrenA.get(name);
        const db = childrenB.get(name);
        if (da === undefined) await all([...segments, name], db as string, added);
        else if (db === undefined) await all([...segments, name], da, removed);
        else await walk([...segments, name], da, db);
      }
    };
    await walk([], from, to);
    return { from, to, added, removed, modified };
  }

  /**
   * The nodes whose own entry lists differ between two roots (a node on one side only included), walked in parallel by
   * digest so that shared subtrees are never read. Each comes with its path and both entry lists.
   */
  async changedNodes(from: string, to: string): Promise<Array<{ path: string; before: string[]; after: string[] }> | null> {
    if (!SHA256.test(from) || !SHA256.test(to)) return null;
    const store = this.#context.store;
    if ((await store.node(from)) === null || (await store.node(to)) === null) return null;
    const out: Array<{ path: string; before: string[]; after: string[] }> = [];
    const walk = async (segments: string[], a: string | null, b: string | null): Promise<void> => {
      if (a === b) return;
      const na = a === null ? null : await store.node(a);
      const nb = b === null ? null : await store.node(b);
      const before = na?.entries ?? [];
      const after = nb?.entries ?? [];
      if (before.length !== after.length || before.some((e, i) => after[i] !== e)) out.push({ path: pathOf(segments), before, after });
      const childrenA = new Map((na?.children ?? []).map((c) => [c.name, c.digest]));
      const childrenB = new Map((nb?.children ?? []).map((c) => [c.name, c.digest]));
      const names = [...new Set([...childrenA.keys(), ...childrenB.keys()])].sort(compareText);
      for (const name of names) await walk([...segments, name], childrenA.get(name) ?? null, childrenB.get(name) ?? null);
    };
    await walk([], from, to);
    return out.sort((x, y) => compareText(x.path, y.path));
  }

  /**
   * Entry kinds of the entries at one path of a root: from the newest composition's rows at the path, else from the entry
   * records (null when an entry cannot be found).
   */
  async kindsAt(composition: CompositionView | null, path: string, entries: readonly string[]): Promise<Map<string, { kind: string; row: ReadRow | null }>> {
    const rows = composition === null || entries.length === 0 ? null : await composition.rowsAt(path);
    const out = new Map<string, { kind: string; row: ReadRow | null }>();
    await mapLimited(entries, 16, async (entry) => {
      const row = rows?.get(entry) ?? null;
      const kind = row?.kind ?? (await this.#context.store.entry(entry))?.kind;
      if (kind !== undefined) out.set(entry, { kind, row });
    });
    return out;
  }

  /** The version difference over entries of some kinds (KnowledgePort.diffEntries). */
  async diffEntries(from: string, to: string, options: { kinds: readonly EntryKind[]; limit?: number }): Promise<EntryDiff | null> {
    const kinds = [...new Set(options.kinds)].filter((k) => EntryKindSchema.safeParse(k).success).sort(compareText);
    const changes = await this.entryChanges(from, to, new Set(kinds));
    if (changes === null) return null;
    // A limit that is not a non-negative safe integer (NaN, infinite, fractional, negative) is the default.
    const limit = Number.isSafeInteger(options.limit) && (options.limit as number) >= 0 ? (options.limit as number) : MAX_IMPACT_PATHS;
    return { from, to, kinds, changes: changes.slice(0, limit), total: changes.length, truncated: changes.length > limit };
  }

  /** Every path whose own entries of the kinds differ, with the change kind, sorted by path. */
  async entryChanges(from: string, to: string, kinds: ReadonlySet<string>): Promise<Array<{ path: string; change: ChangeKind; before: string[]; after: string[] }> | null> {
    const nodes = await this.changedNodes(from, to);
    if (nodes === null) return null;
    const [fromComposition, toComposition] = await Promise.all([this.compositionOf(from), this.compositionOf(to)]);
    const out: Array<{ path: string; change: ChangeKind; before: string[]; after: string[] }> = [];
    for (const node of nodes) {
      const [a, b] = await Promise.all([this.kindsAt(fromComposition, node.path, node.before), this.kindsAt(toComposition, node.path, node.after)]);
      const before = node.before.filter((e) => kinds.has(a.get(e)?.kind ?? '')).sort(compareText);
      const after = node.after.filter((e) => kinds.has(b.get(e)?.kind ?? '')).sort(compareText);
      if (before.length === after.length && before.every((e, i) => after[i] === e)) continue;
      out.push({ path: node.path, change: before.length === 0 ? 'added' : after.length === 0 ? 'removed' : 'modified', before, after });
    }
    return out;
  }

  // ------------------------------------------------------------ provenance

  /** The composition rows behind a tree address (with or without an entry), newest production first; the reader is required. */
  async provenanceOf(reference: string, reader: Principal): Promise<ProvenanceRow[] | null> {
    let parsed;
    try {
      parsed = parseReference(reference);
    } catch (error) {
      if (error instanceof ReferenceSyntaxError) return null;
      throw error;
    }
    if (parsed.scheme !== 'tree') return null;
    if (reader === undefined || reader === null || !(await this.mayReadRoot(reader, parsed.root))) return null;
    const path = pathOf(pathSegments(parsed.path));
    const productions = await this.#context.store.productionsOfRoot(parsed.root);
    const out: ProvenanceRow[] = [];
    for (let i = productions.length - 1; i >= 0; i--) {
      const production = productions[i];
      const view = await this.#view(production);
      if (view === null) continue;
      const rows = await view.rowsAt(path);
      for (const row of rows.values()) {
        if (parsed.entry !== undefined && row.entry !== parsed.entry) continue;
        const shas = new Set(row.fragments.map((fragment) => fragment.slice(4, 68)));
        const sources = await view.sourcesOf(shas);
        out.push({
          root: parsed.root,
          composition: view.record,
          product: production.detail.product,
          build: production.detail.build?.name ?? UNDECLARED,
          path,
          entry: row.entry,
          kind: row.kind,
          producers: [...row.producers],
          fragments: [...row.fragments],
          basis: row.basis,
          decided_by: row.decided_by,
          placement: row.placement ?? null,
          sources: sources.map((s) => ({ sha256: s.sha256, external: s.external, media_type: s.media_type, read_tier: s.read_tier, basis: s.basis, decided_by: s.decided_by })),
        });
      }
    }
    return out.length === 0 ? null : out;
  }
}

/** A get_nodes cursor: the node to start at (`o`, in walk order), the entry of that node to start at (`e`) and the query it belongs to. */
function encodeCursor(value: { o: number; e: number; q: string; c?: string }): string {
  return Buffer.from(JSON.stringify({ v: 2, ...value }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { o: number; e: number; q: string; c?: string } | null {
  if (typeof cursor !== 'string' || cursor.length > 200 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { v?: unknown; o?: unknown; e?: unknown; q?: unknown; c?: unknown };
    const index = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
    if (value.v !== 2 || !index(value.o) || !index(value.e) || typeof value.q !== 'string'||value.c!==undefined&&(typeof value.c!=='string'||!SHA256.test(value.c))) return null;
    return { o: value.o, e: value.e, q: value.q, ...(typeof value.c==='string'?{c:value.c}:{}) };
  } catch {
    return null;
  }
}

/** Internal paging metadata: a resumed node's tree entries must not repeat its contribution overlay. */
export function continuesNodeEntries(cursor:string|null|undefined):boolean {
  return cursor===null||cursor===undefined?false:(decodeCursor(cursor)?.e??0)>0;
}
