import {personalEpoch,guardPersonalEpoch} from './personal-sync/guard.ts';
// Personal/team knowledge uses immutable versions and shared content-addressed objects. Every read rechecks current grants.
import { z } from 'zod';
import {lockActive} from './active-account.ts';
import {historyUsage,capacityUsage,requireCapacity,chargedBytes,safeBytes,type CapacityUsage} from './capacity.ts';
import type {ProtocolError} from '../../contracts/src/common.ts';
import { KnowledgeShareInput, KnowledgeShareBody, type KnowledgeShareReceipt } from '../../contracts/src/sharing.ts';
import { SpaceId, SpaceEntryInput, SpaceEntryContent, SpaceEntryBody, SpaceVersionBody, SpaceGrantBody, SpaceQuotaBody, SpaceSourceBody, SpaceTreeNode, TeamSourceAttributionBody,SourceAttributionBody, type SpaceRow, type ClientDeclaration, } from '../../contracts/src/spaces.ts';
import { SyncModeSchema, KnowledgeEntryStatusSchema, ShareCheckSchema, labelOf, type ShareCheck, type Verdict, type KnowledgeSearchScope, type KnowledgeGrantee, type SourceAttributionStatus, type ReadTier } from '../../contracts/generated/vocabulary.ts';
import { PROTOCOL_CODES, type ProtocolCode, type RecordKind } from '../../contracts/generated/protocol.ts';
import { noteRecordIntegrity,requestRead,withReadScope,scopedRecordStore,memoReadPort, canonicalize, isSha256, sha256Hex, scanContent, RecordsError, PRODUCT_QUOTA_PREFIX, type Principal, type Transaction, type StoredRecord, type ArtifactSource, type Page, type IngestInput, type SpaceIndexScope, type SpaceIndexState } from '../records/api.ts';
import { pathOf, pathSegments, parseReference, resolveReference, verifyQuote, type TreeReader, type ReaderIdentity, type TreeRead } from '../refs/api.ts';
import type { MissedPath, NodesPage, NodesQuery, PageRoom } from '../ports.ts';
import { WriteQueue, type KnowledgeContext } from './context.ts';
import {archiveSources,readOriginal,type ArchiveQuery,type OriginalQuery} from './source-archive.ts';
import type { SpaceSearchPage } from '../records/api.ts';
import { INDEX_BATCH_ROWS, SearchIndexer, type IndexRoundOutcome, type IndexRow, type IndexScope, type IndexedRow } from './search-index.ts';
import { normaliseStatement } from './digest.ts';
import { levelOfHeight, KnowledgeEntryBody } from '../../contracts/src/knowledge.ts';
import { KnowledgeError } from './errors.ts';
export const DEFAULT_PERSONAL_CAPACITY = 1024 ** 3;
export const DEFAULT_TEAM_CAPACITY = 10 * 1024 ** 3;
export const PRODUCTS_PATH = pathOf(['产品']);
const VERSION_KEY = 'knowledge.space.version';
const GRANT_KEY = 'knowledge.space.grant';
const SOURCE_KEY = 'knowledge.space.source';
const ATTRIBUTION_KEY = 'knowledge.source.attribution.capture';
const QUOTA_KEY = 'knowledge.space.quota';
/** Receipt indexes of single-item shares: the operation key (account, epoch and operation) and the account's item. */
export const SINGLE_SHARE_OPERATION_KEY = 'knowledge.share.operation';
export const SINGLE_SHARE_ITEM_KEY = 'knowledge.share.item';
/** One entry revision and the originals that came with it (sync capability share-single-item). */
export interface SingleItemShare {
  item_id: string; object: string; epoch: string; operation: string; request: string; path: string; team_path?: string;
  content: unknown;
  /** `source` names a raw SHA-256 of `sources`; `entry` marks a ground on another local entry, which is refused. */
  grounds: Array<{ reference?: string; quotation: string; source?: string; entry?: true }>;
  sources: Map<string, { bytes: Uint8Array; name: string | null; mediaType: string }>;
}
const active = (row: SpaceRow) => row.status === 'verified' || row.status === 'unverified';
export const withinSpacePath = (path: string, parent: string) => parent === '/' || path === parent || path.startsWith(parent + '/');
function fail(code: ProtocolCode, message: string = PROTOCOL_CODES[code].when): never { throw new KnowledgeError(message, { code }); }
const pathCheck = (path: string) => {
  try {
    const parts = pathSegments(path);
    if (parts.some(p => p === '.' || p === '..'))
      fail('SPACE_ENTRY_INVALID');
    return pathOf(parts);
  }
  catch {
    return fail('SPACE_ENTRY_INVALID', '目录路径格式不正确');
  }
};
const CURSOR_MISMATCH = '分页游标与当前空间、授权或查询不一致';
const MORE_IN_LINES = '产品目录按子节点引用分别继续读取';
/** Entry bodies of one read of the index build. */
const ENTRY_READ_ROWS = 64;
const refOf = (root: string, path: string, entry?: string) => `tree:${root}${path}${entry ? '@' + entry : ''}`;
/** A path of the tree of a version line as a path of the space that holds the line. */
const inLine = (line: { path: string }, path: string) => line.path + (path === '/' ? '' : path);
export interface SpaceVersion {
  root: string;
  body: SpaceVersionBody;
}
export interface VisibleSpace {
  space: string;
  version: SpaceVersion;
  paths: string[];
}
export interface SpaceEntryView {
  row: SpaceRow;
  body: SpaceEntryBody;
  root: string;
  reference: string;
  cited_count: number | null;
  grounds_withdrawn: string[];
  grounds_withdrawn_hidden_count:number;
}
/** What the search index reads of a product mount: its version, and on the background round its rows. */
export interface ProductIndexSource {
  version: string;
  /** Every row of the mount's version, path relative to the mount; `content` when the row carries its entry's content. */
  rows(): AsyncIterable<{ path: string; entry: string; content?: { statement: string; data: unknown } }>;
  /** The entry record of each entry digest, read without its body. */
  records(entries: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** The content of entries whose row does not carry it. */
  contents(entries: readonly string[]): Promise<ReadonlyMap<string, { statement: string; data: unknown }>>;
}
type ProductIndex = (mount: SpaceVersionBody['products'][number]) => Promise<ProductIndexSource | null>;
/** What the spaces read of the tree of a version line, by the root and the paths of that tree. */
export interface ProductReading {
  getNodes(query: NodesQuery, by: Principal, room?: Partial<PageRoom>, placed?: (path: string) => string): Promise<NodesPage | null>;
  missing(root: string, paths: readonly string[]): Promise<MissedPath[]>;
}
type Line = SpaceVersionBody['products'][number];
const Count = z.number().int().nonnegative();
/** Where a page of a search starts, and whether the caller left something out beside the spaces on the first one. */
const SearchPosition = z.strictObject({ binding: z.string(), offset: Count, open: z.boolean() });
/** Where a page of a read starts: in which of its parts and at which place of it, after how many nodes, and whether one of those was shown without all that is in it. */
const ReadPosition = z.strictObject({ binding: z.string(), part: Count, at: z.string().nullable(), examined: Count, open: z.boolean() });
/** A part of the knowledge that a search read, with the entries it found there: a version line by its path, else the entries of a space itself. */
export interface SearchedPart {
  space: string;
  line: string | null;
  entries: number;
}
export interface SharingCheck {check:ShareCheck;state:Verdict;code:ProtocolCode|null;message:string;fix:string}
const SHARING_CHECKS=ShareCheckSchema.extract(['grounds','quotations','sources','duplicates','credentials']).options;
export class KnowledgeSpaces {
  #rawCtx: KnowledgeContext;
  get #ctx():KnowledgeContext {
    const ctx=this.#rawCtx;
    return {...ctx,records:{...ctx.records,store:scopedRecordStore(ctx.records.store),...(ctx.records.personalPayloads?{personalPayloads:memoReadPort(ctx.records.personalPayloads,['mode','cleared'])}:{}),principals:memoReadPort(ctx.records.principals,['get','list'])}};
  }
  #writes=new Map<string,WriteQueue>();
  #productTree: TreeReader;
  #mounts: () => Promise<SpaceVersionBody['products']>;
  #product: ProductReading;
  #productIndex: ProductIndex;
  #indexer: SearchIndexer;
  #productPaths: (root: string) => Promise<Array<{
    path: string;
    entry: string;
  }>>;
  constructor(ctx: KnowledgeContext, productTree: TreeReader, mounts: () => Promise<SpaceVersionBody['products']> = async () => [], product: ProductReading = { getNodes: async () => null, missing: async () => [] }, productIndex: ProductIndex = async () => null, productPaths: (root: string) => Promise<Array<{
    path: string;
    entry: string;
  }>> = async () => []) { this.#rawCtx = ctx; this.#productTree = productTree; this.#mounts = mounts; this.#product = product; this.#productIndex = productIndex; this.#productPaths = productPaths; this.#indexer = new SearchIndexer({ scopes: (spaces, failed) => this.#indexScopes(spaces, failed), marker: () => this.#rootsMarker() }, () => this.#rawCtx.records.spaceIndex); }
  #write<T>(space:string,work:()=>Promise<T>):Promise<T>{
    let queue=this.#writes.get(space);if(!queue){queue=new WriteQueue();this.#writes.set(space,queue);}
    return queue.run(work);
  }
  async #user(by: Principal): Promise<Principal> {
    const user = await this.#ctx.records.principals.get(by.id);
    if (!user || user.disabled)
      return fail('SOURCE_UNAVAILABLE');
    return user;
  }
  async #records<B>(key: string, value: string, kind: RecordKind, tx?: Transaction): Promise<StoredRecord<B>[]> {
    const out: StoredRecord<B>[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<StoredRecord<B>> = await this.#ctx.records.store.find<B>({ key, value, kind, cursor, limit: 500 }, tx);
      out.push(...page.items);
      cursor = page.next;
    } while (cursor);
    return out;
  }
  async current(space: string, tx?: Transaction): Promise<SpaceVersion | null> {
    SpaceId.parse(space);
    const record = (await this.#ctx.records.store.find({ key: VERSION_KEY, value: space, kind: 'knowledge_space_version', newestFirst: true, limit: 1 }, tx)).items[0];
    return record ? { root: record.digest, body: SpaceVersionBody.parse(record.body) } : null;
  }
  async version(root: string): Promise<SpaceVersion | null> {
    const record = await this.#ctx.records.store.get(root);
    return record?.kind === 'knowledge_space_version' ? { root, body: SpaceVersionBody.parse(record.body) } : null;
  }
  async #tree(directories: string[], entries: SpaceRow[], products: SpaceVersionBody['products'],tx?:Transaction,personalOwner?:string): Promise<string> {
    const build = async (path: string): Promise<string> => {
      const mount = products.find(p => p.path === path);
      if (mount)
        return mount.root;
      const segments = pathSegments(path);
      const names = [...new Set(directories.filter(p => withinSpacePath(p, path) && pathSegments(p).length > segments.length).map(p => pathSegments(p)[segments.length]))].sort();
      const children = [];
      for (const name of names)
        children.push({ name, digest: await build(pathOf([...segments, name])) });
      const node = { name: segments.at(-1) ?? '', children, entries: entries.filter(r => r.path === path && active(r)).map(r => r.entry).sort() };
      return (await this.#ctx.records.objects.put(Buffer.from(canonicalize(node)), 'application/json',tx,personalOwner)).sha256;
    };
    return build('/');
  }
  #draft(space:string,previous:SpaceVersion|null,entries:SpaceRow[],directories:string[],by:Principal|null,reason:string,bytes:number,sources=previous?.body.sources??[],products=previous?.body.products??[],base=previous?.body.used_bytes??0,epoch?:string):SpaceVersionBody{
    directories=[...directories,...products.map(p=>p.path)];
    directories=[...new Set(['/',...directories,...entries.map(r=>r.path)].flatMap(p=>{const parts=pathSegments(p);return Array.from({length:parts.length+1},(_,n)=>pathOf(parts.slice(0,n)));}))].sort();
    const body=SpaceVersionBody.parse({...(epoch?{personal_epoch:epoch}:{}),space,sources,products,parent:previous?.root??null,entries,directories,tree:'0'.repeat(64),by:by?.id??null,at:this.#ctx.now().toISOString(),reason,used_bytes:base});
    const free=previous===null&&entries.length===0&&directories.length===1&&sources.length===0&&products.length===0&&bytes===0;
    if(!free){for(let n=0;n<8;n++){const next=safeBytes(BigInt(base)+BigInt(bytes)+BigInt(chargedBytes(body)));if(next===body.used_bytes)break;body.used_bytes=next;}}return body;
  }
  async #save(space: string, previous: SpaceVersion | null, entries: SpaceRow[], directories: string[], by: Principal|null, reason: string, bytes: number, tx: Transaction, sources = previous?.body.sources ?? [], products = previous?.body.products ?? [],sync=false,deferIndex=false): Promise<SpaceVersion> {
    const epoch=space==='team'?undefined:await personalEpoch(this.#ctx,space,tx);
    const facts=await this.capacityFacts(space,tx);
    if(space==='team'){
      const added=(ids:readonly string[],old:readonly string[])=>{const counts=new Map<string,number>();for(const id of old)counts.set(id,(counts.get(id)??0)+1);return ids.filter(id=>{const n=counts.get(id)??0;if(n){counts.set(id,n-1);return false;}return true;});};
      const entryIds=added(entries.map(row=>row.record),previous?.body.entries.map(row=>row.record)??[]),sourceIds=added(sources,previous?.body.sources??[]),records=await this.#ctx.records.store.getMany([...new Set([...entryIds,...sourceIds])],tx);let total=0n;
      for(const id of entryIds){const record=records.get(id);if(record?.kind!=='knowledge_space_entry'||SpaceEntryBody.parse(record.body).space!=='team')fail('SPACE_ENTRY_INVALID');total+=BigInt(chargedBytes(record.body));}
      for(const id of sourceIds){const record=records.get(id);if(record?.kind!=='knowledge_space_source')fail('SPACE_ENTRY_INVALID');const source=SpaceSourceBody.parse(record.body);if(source.space!=='team')fail('SPACE_ENTRY_INVALID');total+=BigInt(source.size);}
      bytes=safeBytes(total);
    }
    const body=this.#draft(space,previous,entries,directories,by,reason,bytes,sources,products,facts.knowledge,epoch);
    if(!sync)requireCapacity(facts,body.used_bytes-facts.knowledge,space==='team'?{admin:by?.role==='admin'}:undefined);
    body.tree=await this.#tree(body.directories,entries,products,tx,space==='team'?undefined:space);
    const record=await this.#ctx.records.store.put({kind:'knowledge_space_version',schema:'knowledge-space-version@1',provenance:'projected',body,index:[{key:VERSION_KEY,value:space}]},tx);
    const version={root:record.digest,body};if(!deferIndex)await this.#index(version,tx);
    if(!sync&&space!=='team'&&this.#ctx.records.personalSync&&body.personal_epoch)await this.#ctx.records.personalSync.assertCapacity(by!,body.personal_epoch,tx);return version;
  }
  async ensure(by: Principal, space: string = by.id): Promise<SpaceVersion> {
    by = await this.#user(by);
    SpaceId.parse(space);
    if (space !== 'team' && space !== by.id)
      fail('SOURCE_UNAVAILABLE');
    const current=await this.current(space);const products=space==='team'?await this.#mounts():[];
    if(current&&(space!=='team'||canonicalize(products)===canonicalize(current.body.products)))return current;
    // A read can get here, a search among them: the version is written, its index is the background round's.
    const version=await this.#ctx.records.store.withTransaction(async (tx) => {
      await this.#ctx.records.store.lock('knowledge-space:' + space, tx);
      by=await lockActive(this.#ctx,by,tx);
      if (space === 'team')
        return this.#registerProducts(products,tx);
      return await this.current(space, tx) ?? this.#save(space, null, [], ['/'], by, '建立个人知识空间', 0, tx, undefined, undefined, false, true);
    });
    if(space==='team')this.#indexer.request();
    return version;
  }
  /** The caller holds the team space's lock. */
  async #registerProducts(products:SpaceVersionBody['products'],tx:Transaction):Promise<SpaceVersion>{
    const previous=await this.current('team',tx);
    if(previous&&canonicalize(products)===canonicalize(previous.body.products))return previous;
    return this.#save('team',previous,previous?.body.entries??[],previous?.body.directories.filter(p=>!withinSpacePath(p,PRODUCTS_PATH))??['/'],null,previous?'登记当前产品目录':'建立团队知识空间',0,tx,previous?.body.sources??[],products,false,true);
  }
  async locks(by: Principal) { return { owner: by.id, team: (await this.ensure(by, 'team')).root, personal: await this.#ctx.records.personalPayloads?.mode(by.id)===SyncModeSchema.enum.local?null:(await this.ensure(by)).root }; }
  async capacity(space: string, tx?: Transaction): Promise<number> {
    const row = (await this.#ctx.records.store.find({ key: QUOTA_KEY, value: space, kind: 'knowledge_space_quota', newestFirst: true, limit: 1 }, tx)).items[0];
    return row ? SpaceQuotaBody.parse(row.body).bytes : space==='team'?DEFAULT_TEAM_CAPACITY:DEFAULT_PERSONAL_CAPACITY;
  }
  /** Internal accounting port for committing writers; callers hold the space transaction lock. */
  async capacityFacts(space:string,tx?:Transaction):Promise<CapacityUsage>{if(space==='team')return capacityUsage(await historyUsage(this.#ctx.records.store,space,tx),await this.capacity(space,tx));return this.#ctx.records.personalSync?this.#ctx.records.personalSync.usageForSpace(space,tx):capacityUsage(await historyUsage(this.#ctx.records.store,space,tx),await this.capacity(space,tx));}
  async usage(by:Principal,space=by.id):Promise<CapacityUsage>{
    by=await this.#user(by);if(space!==by.id&&by.role!=='admin'||space!=='team'&&!await this.#ctx.records.principals.get(space))fail('SOURCE_UNAVAILABLE');
    return this.#ctx.records.store.withTransaction(async tx=>{await this.#ctx.records.store.lock('knowledge-space:'+space,tx);by=await lockActive(this.#ctx,by,tx);if(space!==by.id&&by.role!=='admin')fail('SOURCE_UNAVAILABLE');return this.capacityFacts(space,tx);});
  }
  async setCapacity(by: Principal, space: string, bytes: number): Promise<void> {
    by = await this.#user(by);
    if (by.role !== 'admin' || space!=='team'&&!(await this.#ctx.records.principals.get(space)))
      fail('SOURCE_UNAVAILABLE');
    const body = SpaceQuotaBody.parse({ space, bytes, by: by.id, at: this.#ctx.now().toISOString() });
    await this.#write(space,() => this.#ctx.records.store.withTransaction(async (tx) => { await this.#ctx.records.store.lock('knowledge-space:' + space, tx);
      by=await lockActive(this.#ctx,by,tx);if(by.role!=='admin'||space!=='team'&&(await this.#ctx.records.principals.get(space))?.deleted_at)fail('SOURCE_UNAVAILABLE'); await this.#ctx.records.store.put({ kind: 'knowledge_space_quota', schema: 'knowledge-space-quota@1', provenance: 'declared', body, index: [{ key: QUOTA_KEY, value: space }] }, tx); }));
  }
  async grants(by: Principal): Promise<SpaceGrantBody[]> {
    by = await this.#user(by);
    const records = await this.#records<SpaceGrantBody>(GRANT_KEY, by.id, 'knowledge_space_grant');
    return this.#latestGrants(records);
  }
  #latestGrants(records: StoredRecord<SpaceGrantBody>[]): SpaceGrantBody[] {
    const map = new Map<string, SpaceGrantBody>();
    for (const record of records) {
      const body = SpaceGrantBody.parse(record.body);
      map.set(canonicalize([body.space, body.path, body.audience, body.member]), body);
    }
    return [...map.values()].filter(g => g.action === 'grant');
  }
  async paths(by: Principal, space: string): Promise<string[]> {
    by = await this.#user(by);
    if(space===by.id&&await this.#ctx.records.personalPayloads?.mode(by.id)===SyncModeSchema.enum.local)return [];
    if (space === 'team' || space === by.id)
      return ['/'];
    const owner = await this.#ctx.records.principals.get(space);
    if (!owner || owner.disabled)
      return [];
    const grants = this.#latestGrants(await this.#records<SpaceGrantBody>(GRANT_KEY, space, 'knowledge_space_grant'));
    return grants.filter(g => g.audience === 'member' ? g.member === by.id : by.role === 'admin').map(g => g.path);
  }
  async mayRead(by: Principal, space: string, path = '/'): Promise<boolean> { return (await this.paths(by, space)).some(parent => withinSpacePath(path, parent)); }
  async visible(by: Principal, scope: KnowledgeSearchScope = 'all',onUnavailable?:(space:string,error:unknown)=>void,options:{initialize?:boolean}={}): Promise<VisibleSpace[]> {
    by = await this.#user(by);
    const ids = new Set<string>();
    if (scope === 'personal' || scope === 'all')
      ids.add(by.id);
    if (scope === 'team' || scope === 'all')
      ids.add('team');
    if (scope === 'shared' || scope === 'all') {
      const keys = [by.id, ...(by.role === 'admin' ? ['administrators'] : [])];
      const rows = await this.#ctx.records.store.findMany<SpaceGrantBody>({ key: 'knowledge.space.grantee', values: keys, kind: 'knowledge_space_grant' });
      for (const row of rows)
        if (row.body.space !== by.id)
          ids.add(row.body.space);
    }
    const out: VisibleSpace[] = [];
    for (const space of ids) {
      try{
      const paths = await this.paths(by, space);
      if (!paths.length)
        continue;
      const version = (space === by.id || space === 'team')&&options.initialize!==false ? await this.ensure(by, space) : await this.current(space);
      if (version)
        out.push({ space, version, paths });
      }catch(error){if(!onUnavailable)throw error;onUnavailable(space,error);}
    }
    return out;
  }
  precheckGrant(by:Principal,path:string){return withReadScope(()=>this.#precheckGrant(by,path));}
  async #precheckGrant(by:Principal,path:string){
    by=await this.#user(by);path=pathCheck(path);const version=await this.current(by.id);
    const checks:SharingCheck[]=ShareCheckSchema.extract(['credentials','personal_sources','local_only']).options.map(check=>({check,state:'none',code:null,message:'',fix:''}));let phase=0;
    try{
      if(!version||!version.body.directories.includes(path))fail('SOURCE_UNAVAILABLE');
      const rows=version.body.entries.filter(row=>withinSpacePath(row.path,path)),bodies=await Promise.allSettled(rows.map(row=>this.#entry(row)));
      const entries:SpaceEntryBody[]=[];
      for(const result of bodies){if(result.status==='rejected')throw result.reason;const entry=result.value;if(!entry||entry.sync_private)fail('SPACE_ENTRY_INVALID');this.#scan(entry);entries.push(entry);}
      const sources=(await this.sources(by)).filter(source=>withinSpacePath(source.path,path));
      const originals=await Promise.allSettled(sources.map(source=>this.source(by,source.sha256,undefined,'model',source.artifact)));
      for(const result of originals){if(result.status==='rejected')throw result.reason;const original=result.value;if(!original?.bytes)fail('SPACE_CONTENT_UNINSPECTABLE');this.#inspectSource(original.bytes);}
      checks[phase++].state='pass';
      const grantable=await Promise.allSettled([...entries.flatMap(entry=>entry.grounds.map(ground=>this.#grantableGround(by,ground.reference))),...sources.map(source=>this.#grantableGround(by,'src:'+source.sha256,new Set(),source.artifact))]);
      for(const result of grantable)if(result.status==='rejected')throw result.reason;
      checks[phase++].state='pass';checks[phase].state='pass';
    }catch(error){const code=error instanceof KnowledgeError&&error.code?error.code:'SOURCE_UNAVAILABLE';checks[phase]={...checks[phase],state:error instanceof KnowledgeError&&code!=='SPACE_CONTENT_UNINSPECTABLE'&&code!=='SHARE_GROUND_UNRESOLVED'?'fail':'inconc',code,message:error instanceof KnowledgeError?error.message:PROTOCOL_CODES[code].when,fix:PROTOCOL_CODES[code].fix};}
    return checks;
  }
  async grant(by: Principal, input: {
    path: string;
    audience: KnowledgeGrantee;
    member?: string | null;
    revoke?: boolean;
  }): Promise<void> {
    by = await this.#user(by);
    const path = pathCheck(input.path),epoch=await personalEpoch(this.#ctx,by.id);
    const body = SpaceGrantBody.parse({personal_epoch:epoch, space: by.id, path, audience: input.audience, member: input.member ?? null, action: input.revoke ? 'revoke' : 'grant', by: by.id, at: this.#ctx.now().toISOString() });
    if(body.member){const target=await this.#ctx.records.principals.get(body.member);if(!target||!input.revoke&&target.deleted_at)fail('SOURCE_UNAVAILABLE');}
    await this.#write(by.id,() => this.#ctx.records.store.withTransaction(async (tx) => {
      await this.#ctx.records.store.lock('knowledge-space:' + by.id, tx);
      await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);
      by=await lockActive(this.#ctx,by,tx);
      const version = await this.current(by.id, tx);
      if (!input.revoke) {
        if (!version || !version.body.directories.includes(path))
          fail('SOURCE_UNAVAILABLE');
        for (const row of version.body.entries.filter(r => withinSpacePath(r.path, path))) {
          const entry = await this.#entry(row);
          if (!entry||entry.sync_private)
            fail('SPACE_ENTRY_INVALID');
          this.#scan(entry);
          for (const ground of entry.grounds)
            await this.#grantableGround(by, ground.reference);
        }
        for (const source of await this.sources(by))
          if (withinSpacePath(source.path, path))
            await this.#grantableGround(by, 'src:' + source.sha256,new Set(),source.artifact);
      }
      await this.#ctx.records.store.put({ kind: 'knowledge_space_grant', schema: 'knowledge-space-grant@1', provenance: 'declared', body, index: [{ key: GRANT_KEY, value: by.id }, { key: 'knowledge.space.grantee', value: body.member ?? 'administrators' }] }, tx);
    }));
  }
  #scan(value: unknown) {
    const inspect = (text: string) => {
      const scan = scanContent(Buffer.from(text));
      if (scan.findings.length || !scan.inspected)
        fail('SPACE_CREDENTIALS_DETECTED');
    };
    inspect(canonicalize(value));
    const visit = (v: unknown, depth = 0): void => {
      if (depth > 64)
        fail('SPACE_ENTRY_INVALID');
      if (typeof v === 'string')
        inspect(v);
      else if (Array.isArray(v))
        for (const item of v)
          visit(item, depth + 1);
      else if (v && typeof v === 'object')
        for (const item of Object.values(v))
          visit(item, depth + 1);
    };
    visit(value);
  }
  #inspectSource(bytes:Uint8Array){const scan=scanContent(bytes);if(scan.findings.length)fail('SPACE_CREDENTIALS_DETECTED');if(!scan.inspected||scan.truncated)fail('SPACE_CONTENT_UNINSPECTABLE');}
  async #grantableGround(by: Principal, reference: string, seen = new Set<string>(),capture?:string): Promise<void> {
    if (seen.has(reference))
      fail('SPACE_ENTRY_INVALID');
    seen.add(reference);
    const ref = parseReference(reference);
    if (ref.scheme === 'src') {
      const pinned=capture?await this.source(by,ref.sha256,undefined,'model',capture):null;
      const artifact = capture?pinned?.artifact:await this.#ctx.records.artifacts.readable(by, ref.sha256);
      if(artifact&&!artifact.body.scan.inspected)fail('SPACE_CONTENT_UNINSPECTABLE');
      if (!artifact || artifact.body.read_tier !== 'model_readable' || ('read' in artifact.body.origin && !artifact.body.visibility.admins))
        fail('SPACE_ENTRY_INVALID', '个人凭据读取的来源不可授权');
      const source = capture?pinned:await this.#ctx.records.artifacts.source(by, ref.sha256);
      if (!source?.bytes)
        fail('SPACE_ENTRY_INVALID');
      this.#inspectSource(source.bytes);
    }
    else if (ref.scheme === 'tree') {
      const version = await this.version(ref.root);
      if (version) {
        const rows = version.body.entries.filter(r => r.path === ref.path && (!ref.entry || ref.entry === r.entry));
        for (const row of rows) {
          const entry = await this.#entry(row);
          if (!entry)
            fail('SPACE_ENTRY_INVALID');
          for (const ground of entry.grounds)
            await this.#grantableGround(by, ground.reference, new Set(seen));
        }
      }
    }
    else
      fail('SPACE_ENTRY_INVALID', '授权的依据须为来源或知识树引用');
  }
  /** `client` is the MCP client's own initialize declaration for this session, stored as declared. */
  async write(by: Principal, raw: unknown, session: string | null = null, space = by.id, client: ClientDeclaration | null = null): Promise<{
    space: string;
    root: string;
    entry: string;
    reference: string;
    status: SpaceEntryBody['status'];
  }> {
    by = await this.#user(by);
    const epoch=space===by.id?await personalEpoch(this.#ctx,by.id):undefined;
    const input = SpaceEntryInput.parse(raw);
    input.path = pathCheck(input.path);
    if (space !== by.id && (space !== 'team' || by.role !== 'admin'))
      fail('SOURCE_UNAVAILABLE');
    if (space === 'team' && !input.grounds.length)
      fail('SPACE_ENTRY_INVALID', '团队知识导入须有可核验的依据');
    if (space === 'team' && withinSpacePath(input.path, PRODUCTS_PATH))
      fail('SPACE_ENTRY_INVALID', '产品目录由产品知识来源维护');
    const content = { kind: input.kind, statement: normaliseStatement(input.statement), data: input.data, applicability: input.applicability };
    if (!content.statement || Buffer.byteLength(canonicalize(content)) > this.#ctx.limits.maxDataBytes)
      fail('SPACE_ENTRY_INVALID');
    this.#scan(input);
    const teamSources: Array<{
      sha256: string;
      artifact: string;
      size: number;
      attribution?: string;
    }> = [];
    for (const ground of input.grounds) {
      if (space === 'team') {
        const ref = parseReference(ground.reference);
        if (ref.scheme !== 'src')
          fail('SPACE_ENTRY_INVALID', '团队导入须引用业务系统的团队读取原文');
        const artifact = await this.#ctx.records.artifacts.readable(by, ref.sha256);
        const declared=artifact?await this.#attributionForCapture(by,artifact):null;
        if (!artifact || !(('read' in artifact.body.origin&&artifact.body.visibility.admins)||await this.#ctx.records.artifacts.mayDeclareUpload(by,artifact.digest)||declared?.team))
          fail('SPACE_ENTRY_INVALID', '团队导入须引用团队读取原文，或管理员本人声明的普通上传；个人空间原文须先共享或授权');
        teamSources.push({ sha256: ref.sha256, artifact: artifact.digest, size: artifact.body.size,...(declared?.team?{attribution:declared.record}:{}) });
      }
      const result = await resolveReference(ground.reference, { reader: { user: by.id, role: by.role },teamParsersOnly:space==='team', parsers: this.#ctx.parsers, trees: this.treeReader(), sources: { read: hash => this.source(by, hash) } });
      if(!result.resolved&&result.code==='TEAM_PARSER_REQUIRED')fail(result.code);
      if (verifyQuote(result, ground.quotation) !== true)
        fail('SPACE_ENTRY_INVALID', '依据不可读或引文与来源不一致');
    }
    return this.#write(space,() => this.#ctx.records.store.withTransaction(async (tx) => {
      await this.#ctx.records.store.lock('knowledge-space:' + space, tx);
      await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);
      by=await lockActive(this.#ctx,by,tx);
      if(space==='team'&&by.role!=='admin')fail('SOURCE_UNAVAILABLE');
      const previous = await this.current(space, tx);
      const grants = space === 'team' ? [] : this.#latestGrants(await this.#records<SpaceGrantBody>(GRANT_KEY, by.id, 'knowledge_space_grant', tx));
      if (grants.some(g => withinSpacePath(input.path, g.path)))
        for (const ground of input.grounds)
          await this.#grantableGround(by, ground.reference);
      if (input.expected_version !== undefined && input.expected_version !== (previous?.root ?? null))
        fail('SPACE_VERSION_CONFLICT');
      const rows = previous?.body.entries.map(r => ({ ...r })) ?? [];
      if (input.replaces) {
        const row = rows.find(r => r.entry === input.replaces && active(r));
        if (!row)
          fail('SPACE_ENTRY_INVALID', '被取代的条目不在当前个人空间');
        row.status = 'superseded';
      }
      const entry = sha256Hex(canonicalize(content));
      if (rows.some(r => r.entry === entry))
        fail('SPACE_ENTRY_INVALID', '该空间已包含相同条目');
      const body = SpaceEntryBody.parse({ ...(epoch?{personal_epoch:epoch}:{}),space, entry, content, grounds: input.grounds, status: input.grounds.length ? 'verified' : 'unverified', by: by.id, at: this.#ctx.now().toISOString(), session, replaces: input.replaces ?? null,...(client?{client}:{}),...(teamSources.some(source=>source.attribution)?{source_attributions:[...new Set(teamSources.flatMap(source=>source.attribution?[source.attribution]:[]))]}:{}) });
      const record = await this.#ctx.records.store.put({ kind: 'knowledge_space_entry', schema: 'knowledge-space-entry@1', provenance: 'declared', body, index: [{ key: 'knowledge.space.entry', value: entry }, { key: 'knowledge.space.entry_owner', value: space }] }, tx);
      rows.push({ path: input.path, entry, record: record.digest, status: body.status });
      const sources = [...previous?.body.sources ?? []];
      for (const source of teamSources) {
        const sourceBody = SpaceSourceBody.parse({ ...source, space: 'team', path: input.path, by: by.id, at: body.at });
        const stored = await this.#ctx.records.store.put({ kind: 'knowledge_space_source', schema: 'knowledge-space-source@1', provenance: 'declared', body: sourceBody, index: [{ key: SOURCE_KEY, value: 'team' }, { key: 'knowledge.space.source_hash', value: source.sha256 }] }, tx);
        sources.push(stored.digest);
      }
      const version = await this.#save(space, previous, rows, previous?.body.directories ?? ['/'], by, input.reason, Buffer.byteLength(canonicalize(body)), tx, sources);
      return { space, root: version.root, entry, reference: refOf(version.root, input.path, entry), status: body.status };
    }));
  }
  /** Internal aggregate projection: the caller owns the account/epoch transaction and performs evidence checks. */
  /** `session` is the sync HTTP request that commits these entries; its audit names the token and verified OAuth client. */
  async syncProjection(by:Principal,input:{epoch:string;session?:string|null;directories:string[];entries:Array<{record?:string;object:string;item_id:string;path:string;content:SpaceEntryBody['content'];grounds:SpaceEntryBody['grounds'];status:SpaceEntryBody['status'];privateOnly:boolean}>;sources:Array<{record?:string;object:string;item_id:string;path:string;name:string|null;mediaType:string;size:number;sha256:string;readBytes:()=>Promise<Uint8Array>;privateOnly:boolean;original?:import('../records/api.ts').SourceArtifact}>},tx:Transaction){
    await guardPersonalEpoch(this.#ctx,by.id,input.epoch,tx);by=await this.#user(by);
    const previous=await this.current(by.id,tx),rows:SpaceRow[]=[],sources:string[]=[],bindings:Array<{kind:import('../../contracts/generated/vocabulary.ts').SyncObjectKind;item_id:string;object_id:string;native:string;locator:string}>=[];
    for(const source of input.sources){
      this.#scan({path:source.path,name:source.name});
      if(source.record){const record=await this.#ctx.records.store.get(source.record,tx);if(record?.kind==='knowledge_space_source'){const body=SpaceSourceBody.parse(record.body);if(body.space===by.id&&body.path===source.path&&body.sha256===source.sha256&&!!body.sync_private===source.privateOnly&&(body.name!==undefined?body.name:source.original?.body.name??null)===source.name){sources.push(record.digest);bindings.push({kind:'source_revision',item_id:source.item_id,object_id:source.object,native:record.digest,locator:sha256Hex(source.path)});continue;}}}
      const artifact=source.original??await this.#ctx.records.artifacts.ingest({personalOwner:by.id,bytes:await source.readBytes(),mediaType:source.mediaType,name:source.name,origin:{upload:{session:null,message:null}},author:{user:by.id,declared:null},provenanceType:'declared',visibility:{readers:[by.id],admins:false,packs:[],shareable:false}},tx);
      const body=SpaceSourceBody.parse({sync_private:source.privateOnly,name:source.name,personal_epoch:input.epoch,space:by.id,path:source.path,sha256:artifact.body.sha256,artifact:artifact.digest,size:artifact.body.size,by:by.id,at:this.#ctx.now().toISOString()});
      const record=await this.#ctx.records.store.put({kind:'knowledge_space_source',schema:'knowledge-space-source@1',provenance:'declared',body,index:[{key:SOURCE_KEY,value:by.id},{key:'knowledge.space.source_hash',value:body.sha256}]},tx);sources.push(record.digest);
      bindings.push({kind:'source_revision',item_id:source.item_id,object_id:source.object,native:record.digest,locator:sha256Hex(source.path)});
    }
    for(const entry of input.entries){
      this.#scan(entry.content);this.#scan(entry.path);
      const content=entry.content;if(!content.statement||Buffer.byteLength(canonicalize(content))>this.#ctx.limits.maxDataBytes)fail('SPACE_ENTRY_INVALID');
      if(entry.record){const old=await this.#ctx.records.store.get(entry.record,tx);if(old?.kind==='knowledge_space_entry'){const body=SpaceEntryBody.parse(old.body);if(body.space===by.id&&body.status===entry.status&&!!body.sync_private===entry.privateOnly&&canonicalize(body.content)===canonicalize(content)&&canonicalize(body.grounds)===canonicalize(entry.grounds)){rows.push({private_only:entry.privateOnly,path:entry.path,entry:body.entry,record:old.digest,status:body.status});bindings.push({kind:'entry_revision',item_id:entry.item_id,object_id:entry.object,native:old.digest,locator:sha256Hex(entry.path)});continue;}}}
      const id=sha256Hex(canonicalize(content)),body=SpaceEntryBody.parse({personal_epoch:input.epoch,sync_private:entry.privateOnly,space:by.id,entry:id,content,grounds:entry.grounds,status:entry.status,by:by.id,at:this.#ctx.now().toISOString(),session:input.session??null,replaces:null});
      const record=await this.#ctx.records.store.put({kind:'knowledge_space_entry',schema:'knowledge-space-entry@1',provenance:'declared',body,index:[{key:'knowledge.space.entry',value:id},{key:'knowledge.space.entry_owner',value:by.id}]},tx);rows.push({private_only:entry.privateOnly,path:entry.path,entry:id,record:record.digest,status:body.status});
      bindings.push({kind:'entry_revision',item_id:entry.item_id,object_id:entry.object,native:record.digest,locator:sha256Hex(entry.path)});
    }
    if(previous&&canonicalize(previous.body.entries)===canonicalize(rows)&&canonicalize(previous.body.sources)===canonicalize(sources)&&canonicalize(previous.body.directories)===canonicalize([...new Set(input.directories)].sort()))return {version:previous,bindings};
    const version=await this.#save(by.id,previous,rows,input.directories,by,'同步个人知识',input.sources.reduce((n,s)=>n+s.size,0)+rows.length*256,tx,sources,[],true);
    return {version,bindings};
  }
  async syncMayGrant(by:Principal,references:readonly string[]):Promise<boolean>{try{for(const ref of references)await this.#grantableGround(by,ref);return true;}catch{return false;}}

  async directory(by: Principal, path: string, space = by.id): Promise<SpaceVersion> {
    by = await this.#user(by);
    path = pathCheck(path);
    const epoch=space===by.id?await personalEpoch(this.#ctx,by.id):undefined;
    this.#scan(path);
    if (space === 'team' && withinSpacePath(path, PRODUCTS_PATH))
      fail('SPACE_ENTRY_INVALID', '产品目录由产品知识来源维护');
    if (space !== by.id && (space !== 'team' || by.role !== 'admin'))
      fail('SOURCE_UNAVAILABLE');
    return this.#write(space,() => this.#ctx.records.store.withTransaction(async (tx) => {
      await this.#ctx.records.store.lock('knowledge-space:' + space, tx);
      await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);
      by=await lockActive(this.#ctx,by,tx);
      if(space==='team'&&by.role!=='admin')fail('SOURCE_UNAVAILABLE');
      const previous = await this.current(space, tx);
      if (previous?.body.directories.includes(path))
        return previous;
      return this.#save(space, previous, previous?.body.entries ?? [], [...previous?.body.directories ?? [], path], by, '建立知识目录', 0, tx);
    }));
  }
  async withdraw(by: Principal, entry: string, space = by.id): Promise<void> {
    by = await this.#user(by);
    if (space !== by.id && space !== 'team') fail('SOURCE_UNAVAILABLE');
    const epoch=space===by.id?await personalEpoch(this.#ctx,by.id):undefined;
    await this.#write(space,() => this.#ctx.records.store.withTransaction(async (tx) => {
      await this.#ctx.records.store.lock('knowledge-space:' + space, tx);
      await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);
      by=await lockActive(this.#ctx,by,tx);
      const previous = await this.current(space, tx);
      if (!previous)
        fail('SOURCE_UNAVAILABLE');
      const rows = previous.body.entries.map(r => ({ ...r }));
      const row = rows.find(r => r.entry === entry && active(r));
      if (!row)
        fail('SOURCE_UNAVAILABLE');
      if(space==='team'&&by.role!=='admin'){const body=await this.#entry(row,tx);if(!body?.shared_from||body.by!==by.id)fail('SOURCE_UNAVAILABLE');}
      row.status = 'withdrawn';
      await this.#save(space, previous, rows, previous.body.directories, by, space === 'team' ? '撤回团队条目' : '撤回个人条目', 0, tx);
    }));
  }
  async #entry(row: Pick<SpaceRow,'entry'|'record'>, tx?: Transaction): Promise<SpaceEntryBody | null> {
    return this.#entryOf(row,await this.#ctx.records.store.get(row.record, tx));
  }
  #entryOf(row:Pick<SpaceRow,'entry'>,record:StoredRecord|null|undefined):SpaceEntryBody|null{
    if (record?.kind !== 'knowledge_space_entry')
      return null;
    const body = SpaceEntryBody.parse(record.body);
    if(body.entry!==row.entry||sha256Hex(canonicalize(body.content))!==row.entry){noteRecordIntegrity(record.id,record.digest,'知识条目内容与摘要不一致');return null;}
    return body;
  }
  async entry(by: Principal, root: string, path: string, digest: string): Promise<SpaceEntryView | null> {
    return (await this.entries(by,root,[{path,entry:digest}]))[0]??null;
  }
  /** One authorized immutable snapshot, one current state, then the requested bodies and their existing read guards. */
  async entries(by:Principal,root:string,wanted:readonly {path:string;entry:string}[]):Promise<(SpaceEntryView|null)[]>{
    return withReadScope(async()=>{
      const version=await this.version(root);if(!version)return wanted.map(()=>null);
      const paths=await this.paths(by,version.body.space),current=await this.current(version.body.space);
      const rows=new Map<string,SpaceRow>(),states=new Map<string,SpaceRow['status']>();
      for(const row of version.body.entries){const key=canonicalize([row.path,row.entry]);if(!rows.has(key))rows.set(key,row);}
      for(const row of current?.body.entries??[])if(!states.has(row.entry))states.set(row.entry,row.status);
      const selected=wanted.map(w=>paths.some(path=>withinSpacePath(w.path,path))?rows.get(canonicalize([w.path,w.entry])):undefined);
      const stored=await this.#ctx.records.store.getMany(selected.flatMap(row=>row?[row.record]:[]));
      const clearedMemo=new Map<string,Promise<boolean>>();
      const withdrawalMemo=new Map<string,Promise<{grounds_withdrawn:string[];grounds_withdrawn_hidden_count:number}>>();
      const isCleared=(refs:readonly string[])=>{const key=canonicalize(refs);let p=clearedMemo.get(key);if(!p){p=this.#clearedGrounds(refs,version);clearedMemo.set(key,p);}return p;};
      const withdrawalOf=(refs:readonly string[])=>{const key=canonicalize(refs);let p=withdrawalMemo.get(key);if(!p){p=this.withdrawalState(refs,by);withdrawalMemo.set(key,p);}return p;};
      const includeCitations=version.body.space==='team'||by.id===version.body.space;
      const store=this.#ctx.records.store;
      const decoded=selected.map(row=>{
        if(!row)return null;
        const body=this.#entryOf(row,stored.get(row.record));
        if(!body||body.space!==version.body.space||body.sync_private&&by.id!==body.space)return null;
        return {row,body,refs:body.grounds.map(g=>g.reference)};
      });
      const uniqueEntries=includeCitations?[...new Set(decoded.flatMap(d=>d?[d.row.entry]:[]))]:[];
      const citeCounts=new Map<string,number|null>();
      if(includeCitations&&uniqueEntries.length){
        if(store.countIndexed&&store.countIndexedBatch&&uniqueEntries.length>1){
          const batch=await store.countIndexedBatch(uniqueEntries.map(entry=>this.#citationCountQuery(version.body.space,entry)));
          uniqueEntries.forEach((entry,i)=>citeCounts.set(entry,batch[i].capped?null:batch[i].count));
        }else{
          await Promise.all(uniqueEntries.map(async entry=>citeCounts.set(entry,await this.#citations(version.body.space,entry))));
        }
      }
      return Promise.all(decoded.map(async item=>{
        if(!item)return null;
        let state=states.get(item.row.entry)??item.row.status;
        if(item.body.space==='team'&&state===KnowledgeEntryStatusSchema.enum.verified&&await isCleared(item.refs))state=KnowledgeEntryStatusSchema.enum.unverified;
        return {row:{...item.row,status:state},body:item.body,root,reference:refOf(root,item.row.path,item.row.entry),
          ...await withdrawalOf(item.refs),cited_count:includeCitations?(citeCounts.get(item.row.entry)??null):null};
      }));
    });
  }
  /** Page the authorized timestamp candidates before loading entry bodies; equal times keep snapshot iteration order. */
  async recent(by:Principal,scope:KnowledgeSearchScope='all',limit=100):Promise<{items:SpaceEntryView[];total:number}>{
    if(!Number.isSafeInteger(limit)||limit<1||limit>100)fail('SPACE_ENTRY_INVALID');
    return withReadScope(async()=>{
      const visible=await this.visible(by,scope,undefined,{initialize:false});
      const candidates=visible.flatMap(s=>s.version.body.entries.filter(row=>s.paths.some(path=>withinSpacePath(row.path,path))).map(row=>({root:s.version.root,space:s.space,row})));
      const store=this.#ctx.records.store;
      const digests=candidates.map(c=>c.row.record);
      let fallback:{index:number;at:string}[]|undefined;
      if(!store.entryCandidates){
        const records=await store.getMany<SpaceEntryBody>(digests);
        fallback=candidates.flatMap((c,index)=>{const r=records.get(c.row.record);return r?.kind==='knowledge_space_entry'&&r.body.space===c.space&&(!r.body.sync_private||by.id===r.body.space)?[{index,at:SpaceEntryBody.parse(r.body).at}]:[];}).sort((a,b)=>b.at.localeCompare(a.at));
      }
      const items:SpaceEntryView[]=[];let total=0,offset=0;
      while(items.length<limit){
        const page=store.entryCandidates?await store.entryCandidates({digests,spaces:candidates.map(c=>c.space),reader:by.id,offset,limit:limit-items.length}):{items:fallback!.slice(offset,offset+limit-items.length),total:fallback!.length};
        // Space headers are filtered before counting. Content integrity is checked on hydration and reported separately.
        total=page.total;if(!page.items.length)break;offset+=page.items.length;
        const selected=page.items.map(item=>({candidate:candidates[item.index],at:item.at}));
        const groups=new Map<string,typeof selected>();for(const item of selected){const rows=groups.get(item.candidate.root)??[];rows.push(item);groups.set(item.candidate.root,rows);}
        const loaded=new Map<object,SpaceEntryView|null>();
        await Promise.all([...groups].map(async([root,rows])=>{const views=await this.entries(by,root,rows.map(c=>c.candidate.row));rows.forEach((item,i)=>loaded.set(item,views[i]));}));
        for(const item of selected){const view=loaded.get(item);if(view){if(view.body.at!==item.at)fail('SPACE_ENTRY_INVALID');items.push(view);}}
        if(offset>=page.total)break;
      }
      return {items,total};
    });
  }
  /** Cleared personal dependencies also invalidate indirect team grounds without changing their records. */
  async #clearedGrounds(references:readonly string[],version:SpaceVersion,visiting=new Set<string>(),depth=0):Promise<boolean>{
    const payloads=this.#ctx.records.personalPayloads;if(!payloads)return false;
    if(depth>64)fail('SPACE_ENTRY_INVALID','依据链超过可验证的深度上限');
    for(const reference of references){const ref=parseReference(reference);
      if(ref.scheme==='src')for(const source of await this.#ctx.records.store.findMany({key:'knowledge.space.source_hash',values:[ref.sha256],kind:'knowledge_space_source'})){
        if(!version.body.sources.includes(source.digest))continue;
        const original=SpaceSourceBody.parse(source.body);
        if(original.sha256===ref.sha256&&await payloads.cleared(original.artifact))return true;
      }
      if(ref.scheme!=='tree')continue;
      if(await payloads.cleared(ref.root))return true;
      if(!ref.entry)continue;
      if(visiting.has(reference))fail('SPACE_ENTRY_INVALID','依据链存在循环，验证未完成');
      const nextVersion=await this.version(ref.root);if(!nextVersion)continue;
      const row=nextVersion.body.entries.find(r=>r.entry===ref.entry&&r.path===ref.path);if(!row)continue;
      const entry=await this.#entry(row);if(!entry)continue;
      const next=new Set(visiting);next.add(reference);
      if(await this.#clearedGrounds(entry.grounds.map(g=>g.reference),nextVersion,next,depth+1))return true;
    }
    return false;
  }
  /** Follow immutable grounds while checking the current withdrawal projection; no historic body is changed. */
  async #withdrawnGrounds(references: readonly string[], visiting=new Set<string>(),depth=0):Promise<string[]> {
    if(depth>64)fail('SPACE_ENTRY_INVALID','依据链超过可验证的深度上限');
    const withdrawn=new Set<string>();
    for(const reference of references){
      let ref;try{ref=parseReference(reference);}catch{continue;}
      if(ref.scheme!=='tree'||!ref.entry)continue;
      if(visiting.has(reference))fail('SPACE_ENTRY_INVALID','依据链存在循环，验证未完成');
      const version=await this.version(ref.root);if(!version)continue;
      const row=version.body.entries.find(row=>row.entry===ref.entry&&row.path===ref.path);if(!row)continue;
      const current=await this.current(version.body.space),state=current?.body.entries.find(row=>row.entry===ref.entry)?.status??row.status;
      if(state==='withdrawn')withdrawn.add(reference);
      const entry=await this.#entry(row);if(entry){const next=new Set(visiting);next.add(reference);for(const ground of await this.#withdrawnGrounds(entry.grounds.map(g=>g.reference),next,depth+1))withdrawn.add(ground);}
    }
    return [...withdrawn];
  }
  async hasWithdrawnGrounds(references:readonly string[]):Promise<boolean>{return (await this.#withdrawnGrounds(references)).length>0;}
  async withdrawnGrounds(references:readonly string[],by:Principal):Promise<string[]>{return (await this.withdrawalState(references,by)).grounds_withdrawn;}
  async withdrawalState(references:readonly string[],by:Principal):Promise<{grounds_withdrawn:string[];grounds_withdrawn_hidden_count:number}>{
    by=await this.#user(by);const all=await this.#withdrawnGrounds(references),visible:string[]=[];
    for(const reference of all){const ref=parseReference(reference);if(ref.scheme!=='tree')continue;const version=await this.version(ref.root);if(version&&await this.mayRead(by,version.body.space,ref.path))visible.push(reference);}
    return {grounds_withdrawn:visible,grounds_withdrawn_hidden_count:all.length-visible.length};
  }
  async shareHistory(by:Principal,cursor:string|null=null){
    by=await this.#user(by);
    const page=await this.#ctx.records.store.find({kind:'knowledge_share',key:'knowledge.share.by',value:by.id,newestFirst:true,limit:50,cursor});
    return {items:page.items.map(record=>({record:record.digest,...KnowledgeShareBody.parse(record.body)})),next:page.next};
  }
  /** Declarations are private records; only exact, immutable registration/capture joins establish authority. */
  async #validatedAttribution(record:StoredRecord,tx?:Transaction){
    if(record.kind!=='knowledge_source_attribution'||record.schema!=='knowledge-source-attribution@1'||record.provenance!=='declared')return null;
    const parsed=SourceAttributionBody.safeParse(record.body);if(!parsed.success)return null;const body=parsed.data;
    const registration=await this.#ctx.records.store.get(body.source,tx),original=await this.#ctx.records.store.get<import('../records/api.ts').SourceArtifactBody>(body.artifact,tx);
    const source=registration?.kind==='knowledge_space_source'?SpaceSourceBody.safeParse(registration.body):null;
    if(!source?.success||source.data.space!==body.space||source.data.by!==body.by||source.data.sha256!==body.sha256||source.data.artifact!==body.artifact||original?.kind!=='source_artifact'||original.schema!=='source_artifact@1'||original.provenance!=='declared'||original.body.author.user!==body.by||original.body.sha256!==body.sha256||original.body.provenance_type!=='declared'||!('upload' in original.body.origin))return null;
    return {record:record.digest,body,source:source.data,original};
  }
  async #attributionForCapture(by:Principal,artifact:import('../records/api.ts').SourceArtifact,tx?:Transaction){
    if(artifact.schema!=='source_artifact@1'||artifact.provenance!=='declared'||artifact.body.provenance_type!=='declared'||!('upload' in artifact.body.origin))return null;
    const candidates=await this.#ctx.records.store.findMany({kind:'knowledge_source_attribution',key:ATTRIBUTION_KEY,values:[artifact.digest]},tx);
    for(const record of candidates){const proof=await this.#validatedAttribution(record,tx);if(proof&&await this.mayRead(by,proof.body.space,proof.source.path))return {...proof,team:false};}
    // A team association may use a declared copy. Its original private ACL is never modified.
    const team=await this.current('team',tx);if(!team)return null;
    const registered=new Set(team.body.sources),associations=await this.#ctx.records.store.findMany({kind:'knowledge_space_source',key:'knowledge.space.source_hash',values:[artifact.body.sha256]},tx);
    for(const record of associations){if(!registered.has(record.digest))continue;const row=SpaceSourceBody.parse(record.body);
      if(row.space!=='team'||row.artifact!==artifact.digest||row.sha256!==artifact.body.sha256||!row.attribution||!await this.mayRead(by,'team',row.path))continue;
      const declaration=await this.#ctx.records.store.get(row.attribution,tx),proof=declaration?await this.#validatedAttribution(declaration,tx):null;
      if(proof&&artifact.provenance==='declared'&&artifact.body.provenance_type==='declared'&&artifact.body.author.user===proof.body.by&&canonicalize(artifact.body.origin)===canonicalize(proof.original.body.origin))return {...proof,team:true};
      const credentials=await this.#ctx.records.store.findMany({kind:'knowledge_team_source_attribution',key:'knowledge.team.attribution.source',values:[record.digest]},tx);
      for(const credential of credentials){const receipt=TeamSourceAttributionBody.safeParse(credential.body);if(credential.provenance!=='declared'||credential.schema!=='knowledge-team-source-attribution@1'||!receipt.success)continue;const held=receipt.data;
        if(held.team_source===record.digest&&held.declaration===row.attribution&&held.artifact===artifact.digest&&held.sha256===artifact.body.sha256&&held.uploader===artifact.body.author.user&&artifact.body.visibility.admins)
          return {record:held.declaration,body:{by:held.uploader,at:held.declared_at},team:true};
      }
    }
    return null;
  }
  /** Metadata for the uploader or a published team source; never a raw private declaration read. */
  async sourceAttribution(by:Principal,sha256:string,capture:string):Promise<{status:SourceAttributionStatus|null;canAttribute:boolean;source?:string;by?:string;at?:string}>{
    by=await this.#user(by);const original=await this.source(by,sha256,undefined,'model',capture);if(!original)return {status:null,canAttribute:false};
    const proof=await this.#attributionForCapture(by,original.artifact);
    const own=(await this.sources(by)).find(row=>row.artifact===capture&&row.sha256===sha256);
    const mine=own&&original.artifact.provenance==='declared'&&original.artifact.body.author.user===by.id&&'upload' in original.artifact.body.origin&&original.artifact.body.provenance_type==='declared';
    if(!mine&&!proof?.team)return {status:null,canAttribute:false};
    if(proof)return {status:'attributed',canAttribute:false,by:proof.body.by,at:proof.body.at};
    // Registration identity is an explicit input; two equal-byte captures cannot sign each other.
    const registrations=await this.#ctx.records.store.findMany<z.infer<typeof SpaceSourceBody>>({kind:'knowledge_space_source',key:'knowledge.space.source_hash',values:[sha256]});
    const registration=registrations.find(record=>record.body.space===by.id&&record.body.by===by.id&&record.body.artifact===capture);
    try{if(!original.bytes)fail('SOURCE_UNAVAILABLE');this.#inspectSource(original.bytes);}catch(error){if(!(error instanceof KnowledgeError))throw error;return {status:'unsigned',canAttribute:false};}
    return {status:'unsigned',canAttribute:!!registration,source:registration?.digest};
  }
  async attributeSource(by:Principal,source:string,artifact:string){
    by=await this.#user(by);if(!isSha256(source)||!isSha256(artifact))fail('SOURCE_UNAVAILABLE');const epoch=await personalEpoch(this.#ctx,by.id);
    return this.#write(by.id,()=>this.#ctx.records.store.withTransaction(async tx=>{
      await this.#ctx.records.store.lock('knowledge-space:'+by.id,tx);await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);by=await lockActive(this.#ctx,by,tx);
      const registration=await this.#ctx.records.store.get(source,tx),parsed=registration?.kind==='knowledge_space_source'?SpaceSourceBody.safeParse(registration.body):null;
      if(!parsed?.success||parsed.data.space!==by.id||parsed.data.by!==by.id||parsed.data.artifact!==artifact)fail('SOURCE_UNAVAILABLE');
      const row=parsed.data,version=await this.current(by.id,tx);if(!version?.body.sources.includes(source))fail('SOURCE_UNAVAILABLE');
      const original=await this.source(by,row.sha256,undefined,'model',artifact);
      if(!original?.bytes||original.artifact.body.author.user!==by.id||original.artifact.provenance!=='declared'||original.artifact.body.provenance_type!=='declared'||!('upload' in original.artifact.body.origin))fail('SOURCE_UNAVAILABLE');
      this.#inspectSource(original.bytes);
      const existing=await this.#attributionForCapture(by,original.artifact,tx);if(existing&&'audience'in existing.body)return {record:existing.record,...existing.body};
      const body=SourceAttributionBody.parse({space:by.id,source,artifact,sha256:row.sha256,by:by.id,at:this.#ctx.now().toISOString(),audience:'team'});
      const record=await this.#ctx.records.store.put({kind:'knowledge_source_attribution',schema:'knowledge-source-attribution@1',provenance:'declared',body,index:[{key:ATTRIBUTION_KEY,value:artifact},{key:'knowledge.source.attribution.owner',value:by.id}]},tx);
      return {record:record.digest,...body};
    }));
  }
  async entryAttributions(by:Principal,root:string,path:string,entry:string){
    const view=await this.entry(by,root,path,entry);if(!view||view.body.space!=='team')return [];
    const version=await this.version(root);if(!version)return [];const registered=new Set(version.body.sources),result:Array<{record:string;by:string;at:string;sha256:string;artifact:string}>=[];
    const sources=await this.#ctx.records.store.getMany([...registered]);
    for(const digest of view.body.source_attributions??[]){
      for(const record of sources.values()){if(record.kind!=='knowledge_space_source')continue;const row=SpaceSourceBody.parse(record.body);
        if(row.space!=='team'||row.attribution!==digest||!await this.mayRead(by,'team',row.path))continue;
        const readable=await this.source(by,row.sha256,undefined,'model',row.artifact);if(!readable)continue;const proof=await this.#attributionForCapture(by,readable.artifact);if(!proof||proof.record!==digest)continue;
        result.push({record:digest,by:proof.body.by,at:proof.body.at,sha256:row.sha256,artifact:row.artifact});break;
      }
    }
    return result;
  }
  /** Sharing chooses attribution deliberately; ordinary reads and exact run bindings keep their original resolution. */
  async #sharingSource(by:Principal,sha256:string,tx?:Transaction):Promise<ArtifactSource|null>{
    const records=await this.#records<z.infer<typeof SpaceSourceBody>>('knowledge.space.source_hash',sha256,'knowledge_space_source',tx);
    const candidates=records.map(record=>({record:record.digest,body:SpaceSourceBody.parse(record.body)}));
    const team=await this.current('team',tx),published=new Set(team?.body.sources??[]);
    const groups=[candidates.filter(row=>row.body.space===by.id),candidates.filter(row=>row.body.space==='team'&&published.has(row.record)),candidates.filter(row=>row.body.space!==by.id&&row.body.space!=='team')];
    for(let group=0;group<groups.length;group++)for(const {body} of groups[group]){
      if(!await this.mayRead(by,body.space,body.path))continue;
      const source=await this.source(by,sha256,undefined,'model',body.artifact);if(!source)continue;
      const proof=await this.#attributionForCapture(by,source.artifact,tx);
      if(group===1){if(proof?.team||'read' in source.artifact.body.origin&&source.artifact.provenance==='observed')return source;}
      else if(proof&&!proof.team&&(group!==0||source.artifact.body.author.user===by.id))return source;
    }
    // Preserve the existing unsigned, unreadable and observed-source refusals when no signed choice exists.
    return this.source(by,sha256);
  }
  async #shareSource(by:Principal,reference:string,sources:Map<string,{sha256:string;artifact:string;size:number;attribution?:string;team?:boolean}>,seen=new Set<string>(),depth=0,quotation?:string,tx?:Transaction):Promise<void>{
    if(depth>64||seen.has(reference))fail('SHARE_GROUND_UNRESOLVED');
    seen=new Set(seen);seen.add(reference);const ref=parseReference(reference);
    if(quotation!==undefined){
      const resolved=await resolveReference(reference,{reader:{user:by.id,role:by.role},teamParsersOnly:true,parsers:this.#ctx.parsers,trees:this.treeReader(),sources:{read:hash=>this.#sharingSource(by,hash,tx)}});
      if(!resolved.resolved&&resolved.code==='TEAM_PARSER_REQUIRED')fail(resolved.code);
      if(verifyQuote(resolved,quotation)!==true)fail('SHARE_QUOTE_MISMATCH');
    }
    if(ref.scheme==='src'){
      const artifact=(await this.#sharingSource(by,ref.sha256,tx))?.artifact;
      if(!artifact)fail('SHARE_GROUND_UNRESOLVED');
      if('upload' in artifact.body.origin){
        const proof=await this.#attributionForCapture(by,artifact,tx);if(!proof)fail('SHARE_UPLOAD_UNSIGNED');
        sources.set(ref.sha256,{sha256:ref.sha256,artifact:artifact.digest,size:artifact.body.size,attribution:proof.record,team:proof.team});return;
      }
      if('read' in artifact.body.origin&&!artifact.body.visibility.admins)fail('SHARE_PERSONAL_SOURCE');
      if(!('read' in artifact.body.origin)||artifact.provenance!=='observed')fail('SHARE_GROUND_UNRESOLVED');
      sources.set(ref.sha256,{sha256:ref.sha256,artifact:artifact.digest,size:artifact.body.size});
      return;
    }
    if(ref.scheme!=='tree'||!ref.entry)fail('SHARE_GROUND_UNRESOLVED');
    const version=await this.version(ref.root);
    if(version){const row=version.body.entries.find(row=>row.entry===ref.entry&&row.path===ref.path);const body=row?await this.#entry(row):null;if(!body||!body.grounds.length)fail('SHARE_GROUND_UNRESOLVED');for(const ground of body.grounds)await this.#shareSource(by,ground.reference,sources,seen,depth+1,ground.quotation,tx);}
    else{const read=await this.#productTree.read(ref.root,ref.path,ref.entry,{user:by.id,role:by.role});if(!read?.grounds?.length)fail('SHARE_GROUND_UNRESOLVED');for(const ground of read.grounds)await this.#shareSource(by,ground,sources,seen,depth+1,undefined,tx);}
  }
  /** Freeze only readable private dependencies; unrelated equal-byte captures confer no authority. */
  async #sharingOwners(by:Principal,references:readonly string[],owners=new Set<string>(),seen=new Set<string>(),depth=0):Promise<Set<string>>{
    if(depth>64)return owners;
    for(const reference of references){
      if(seen.has(reference))continue;seen.add(reference);const ref=parseReference(reference);
      if(ref.scheme==='src'){
        const source=await this.#sharingSource(by,ref.sha256);if(!source)continue;
        const captures=await this.#records<z.infer<typeof SpaceSourceBody>>('knowledge.space.source_hash',ref.sha256,'knowledge_space_source');
        for(const capture of captures){const body=SpaceSourceBody.parse(capture.body);if(body.artifact===source.artifact.digest&&body.space!=='team'&&await this.mayRead(by,body.space,body.path))owners.add(body.space);}
      }else if(ref.scheme==='tree'&&ref.entry){
        const version=await this.version(ref.root);
        if(version){if(!await this.mayRead(by,version.body.space,ref.path))continue;if(version.body.space!=='team')owners.add(version.body.space);const row=version.body.entries.find(row=>row.entry===ref.entry&&row.path===ref.path),body=row?await this.#entry(row):null;if(body)await this.#sharingOwners(by,body.grounds.map(ground=>ground.reference),owners,seen,depth+1);}
        else{const read=await this.#productTree.read(ref.root,ref.path,ref.entry,{user:by.id,role:by.role});if(read?.grounds)await this.#sharingOwners(by,read.grounds,owners,seen,depth+1);}
      }
    }
    return owners;
  }
  async #prepareTeamGrounds(by:Principal,previous:SpaceVersion|null,teamPath:string,groundList:ReadonlyArray<{reference:string;quotation:string;source?:string}>,sources:Map<string,{sha256:string;artifact:string;size:number;attribution?:string;team?:boolean}>,readSource:(hash:string)=>Promise<ArtifactSource|{bytes:Uint8Array|null;size:number;mediaType:string;readTier:ReadTier}|null>,tx?:Transaction,onPhase?:()=>void){
    const resolved=[];
    for(const ground of groundList){
      const result=await resolveReference(ground.reference,{reader:{user:by.id,role:by.role},teamParsersOnly:true,parsers:this.#ctx.parsers,trees:this.treeReader(),sources:{read:readSource}});
      if(!result.resolved&&result.code==='TEAM_PARSER_REQUIRED')fail(result.code);
      if(!result.resolved||!result.readable)fail('SHARE_GROUND_UNRESOLVED');
      resolved.push(result);
    }
    onPhase?.();
    for(const [index,ground]of groundList.entries())if(verifyQuote(resolved[index],ground.quotation)!==true)fail('SHARE_QUOTE_MISMATCH');
    onPhase?.();
    const grounds:SpaceEntryBody['grounds']=[];
    for(const ground of groundList){
      let reference=ground.reference;
      if(ground.source!==undefined){grounds.push({reference,quotation:ground.quotation});continue;}
      await this.#shareSource(by,reference,sources,new Set(),0,undefined,tx);
      const ref=parseReference(reference);
      if(ref.scheme==='tree'){
        const version=await this.version(ref.root);
        if(version&&version.body.space!=='team'){
          const team=(previous?.body.entries??[]).find(row=>row.entry===ref.entry&&active(row));
          if(!team)fail('SHARE_GROUND_UNREADABLE');
          reference=refOf(previous!.root,team.path,team.entry);
        }else for(const reader of (await this.#ctx.records.principals.list?.()??fail('SHARE_GROUND_UNREADABLE')).filter(user=>!user.disabled)){
          const read=await this.treeReader().read(ref.root,ref.path,ref.entry??null,{user:reader.id,role:reader.role});
          if(!read||read.readTier!=='model_readable')fail('SHARE_GROUND_UNREADABLE');
        }
      }
      grounds.push({reference,quotation:ground.quotation});
    }
    if(withinSpacePath(teamPath,PRODUCTS_PATH))fail('SHARE_GROUND_UNREADABLE','产品目录由产品知识来源维护；请选择普通团队目录');
    if(new Set([...sources.values()].flatMap(source=>source.attribution?[source.attribution]:[])).size>100)fail('SPACE_ENTRY_INVALID');
    onPhase?.();
    return grounds;
  }
  async #checkTeamDuplicate(by:Principal,previous:SpaceVersion|null,entry:string,replacementRecord?:string):Promise<void>{
    if((previous?.body.entries??[]).some(row=>row.entry===entry&&row.record!==replacementRecord))fail('SHARE_DUPLICATE');
    const readable=await this.#ctx.packs.readableProducts(by);
    for(const mount of (previous?.body.products??[]).filter(m=>readable.has(m.product)))if((await this.#productPaths(mount.root)).some(row=>row.entry===entry))fail('SHARE_DUPLICATE');
  }
  #isShareRefusal(error:unknown):error is KnowledgeError&{code:ProtocolCode}{
    return error instanceof KnowledgeError&&!!error.code&&(error.code.startsWith('SHARE_')||error.code==='GROUNDS_WITHDRAWN'||error.code==='SPACE_CONTENT_UNINSPECTABLE'||error.code==='TEAM_PARSER_REQUIRED');
  }
  async #withTeamShareLock<T>(by:Principal,references:readonly string[],fn:(lockedBy:Principal,tx:Transaction)=>Promise<T>):Promise<T>{
    await this.ensure(by,'team');
    const owners=await this.#sharingOwners(by,references);
    return this.#write('team',()=>this.#ctx.records.store.withTransaction(async tx=>{
      for(const space of [...new Set([by.id,...owners])].sort())await this.#ctx.records.store.lock('knowledge-space:'+space,tx);
      await this.#ctx.records.store.lock('knowledge-space:team',tx);
      const locked=await lockActive(this.#ctx,by,tx,[...owners]);
      const currentOwners=await this.#sharingOwners(locked,references);
      if([...currentOwners].some(owner=>owner!==locked.id&&!owners.has(owner)))fail('SOURCE_UNAVAILABLE');
      return fn(locked,tx);
    }));
  }
  async #appendTeamSources(by:Principal,sources:Map<string,{sha256:string;artifact:string;size:number;attribution?:string;team?:boolean}>,sourceRecords:string[],teamPath:string,at:string,tx:Transaction):Promise<void>{
    for(const source of sources.values()){
      let artifact=source.artifact;
      if(source.attribution&&!source.team){
        const original=await this.source(by,source.sha256,undefined,'model',source.artifact);if(!original?.bytes)fail('SHARE_GROUND_UNRESOLVED');
        const metadata=original.artifact.body;
        const alias=await this.#ctx.records.artifacts.ingest({bytes:original.bytes,mediaType:metadata.media_type,name:metadata.name,origin:metadata.origin,...(metadata.masking?{masking:metadata.masking}:{}),author:metadata.author,provenanceType:'declared',capturedAt:metadata.captured_at,readTier:'model_readable',visibility:{readers:[...new Set([by.id,metadata.author.user!])],admins:true,packs:[],shareable:false}},tx);
        artifact=alias.digest;
      }
      const stored=await this.#ctx.records.store.put({kind:'knowledge_space_source',schema:'knowledge-space-source@1',provenance:'declared',body:SpaceSourceBody.parse({sha256:source.sha256,artifact,size:source.size,...(source.attribution?{attribution:source.attribution}:{}),space:'team',path:teamPath,by:by.id,at}),index:[{key:SOURCE_KEY,value:'team'},{key:'knowledge.space.source_hash',value:source.sha256}]},tx);
      sourceRecords.push(stored.digest);
    }
  }
  async #inspectSharing(by:Principal,input:z.infer<typeof KnowledgeShareInput>,view:SpaceEntryView,personal:SpaceVersion|null,previous:SpaceVersion|null,teamPath:string,tx?:Transaction){
      const row=personal?.body.entries.find(row=>row.entry===input.entry&&row.path===input.path);
      const checks:SharingCheck[]=SHARING_CHECKS.map(check=>({check,state:'none',code:null,message:'',fix:''}));let phase=0;
      const sources=new Map<string,{sha256:string;artifact:string;size:number;attribution?:string;team?:boolean}>();let grounds:SpaceEntryBody['grounds']=[];
      let replacement:SpaceRow|undefined;
      try{
        if(!row||row.status!=='verified'||!view.body.grounds.length)fail('SHARE_UNVERIFIED');
        if(await this.hasWithdrawnGrounds(view.body.grounds.map(g=>g.reference)))fail('GROUNDS_WITHDRAWN');
        grounds=await this.#prepareTeamGrounds(by,previous,teamPath,view.body.grounds,sources,hash=>this.#sharingSource(by,hash,tx),tx,()=>{checks[phase++].state='pass';});
        // Follow only the submitter's personal revision chain; another submitter's team content is never replaced.
        const personalEntries=new Map(personal?.body.entries.map(row=>[row.entry,row])),ancestors=new Set<string>();
        let predecessor=view.body.replaces;
        while(predecessor){
          if(ancestors.has(predecessor)||ancestors.size>=64)fail('SHARE_UNVERIFIED');
          ancestors.add(predecessor);
          const earlier=personalEntries.get(predecessor),body=earlier?await this.#entry(earlier,tx):null;
          if(!body||body.space!==by.id||body.by!==by.id)fail('SHARE_UNVERIFIED');
          predecessor=body.replaces;
        }
        const teamEntries=new Map((previous?.body.entries??[]).map(row=>[row.entry,row]));
        for(const ancestor of ancestors){
          const candidate=teamEntries.get(ancestor),body=candidate?await this.#entry(candidate,tx):null;
          if(body?.by===by.id&&body.shared_from?.space===by.id&&body.shared_from.entry===ancestor){replacement=candidate;break;}
        }
        await this.#checkTeamDuplicate(by,previous,input.entry,replacement?.record);
        checks[phase++].state='pass';
        try{this.#scan(teamPath);this.#scan(view.body);for(const source of sources.values()){const bytes=await this.source(by,source.sha256,undefined,'model',source.artifact);if(!bytes?.bytes)fail('SHARE_GROUND_UNRESOLVED');this.#inspectSource(bytes.bytes);}}catch(error){if(error instanceof KnowledgeError&&error.code==='SPACE_CREDENTIALS_DETECTED')fail('SHARE_CREDENTIALS');throw error;}
        checks[phase].state='pass';
      }catch(error){
        const code=error instanceof KnowledgeError&&error.code?error.code:'SOURCE_UNAVAILABLE';
        checks[phase]={...checks[phase],state:error instanceof KnowledgeError&&code!=='SPACE_CONTENT_UNINSPECTABLE'&&code!=='SHARE_GROUND_UNRESOLVED'?'fail':'inconc',code,message:error instanceof KnowledgeError?error.message:PROTOCOL_CODES.SOURCE_UNAVAILABLE.when,fix:PROTOCOL_CODES[code].fix};
        return {sources,grounds,replacement,checks,error};
      }
      return {sources,grounds,replacement,checks,error:null};
  }
  async precheckShare(by:Principal,raw:unknown){
    by=await this.#user(by);const input=KnowledgeShareInput.parse(raw),teamPath=pathCheck(input.team_path??input.path);
    const origin=await this.version(input.root);if(!origin||origin.body.space!==by.id)fail('SOURCE_UNAVAILABLE');
    const view=await this.entry(by,input.root,input.path,input.entry);if(!view)fail('SOURCE_UNAVAILABLE');
    const previous=await this.current('team');
    const prepared=await this.#inspectSharing(by,input,view,await this.current(by.id),previous,teamPath);
    const duplicate=prepared.checks.find(c=>c.code==='SHARE_DUPLICATE')&&previous?.body.entries.find(row=>row.entry===input.entry);
    let safeTargetPath=true;
    try{this.#scan(teamPath);}catch(error){if(error instanceof KnowledgeError&&error.code==='SPACE_CREDENTIALS_DETECTED')safeTargetPath=false;else throw error;}
    return {ok:prepared.error===null,checks:prepared.checks,duplicate:duplicate&&previous?refOf(previous.root,duplicate.path,duplicate.entry):null,...(safeTargetPath?{target_path:teamPath}:{})};
  }
  async share(by:Principal,raw:unknown,session:string|null=null,client:ClientDeclaration|null=null):Promise<KnowledgeShareReceipt>{
    by=await this.#user(by);const input=KnowledgeShareInput.parse(raw),teamPath=pathCheck(input.team_path??input.path);
    let safeTargetPath=true;
    try{this.#scan(teamPath);}catch(error){if(error instanceof KnowledgeError&&error.code==='SPACE_CREDENTIALS_DETECTED')safeTargetPath=false;else throw error;}
    const origin=await this.version(input.root);if(!origin||origin.body.space!==by.id)fail('SOURCE_UNAVAILABLE');
    const view=await this.entry(by,input.root,input.path,input.entry);if(!view)fail('SOURCE_UNAVAILABLE');
    return this.#withTeamShareLock(by,view.body.grounds.map(g=>g.reference),async(locked,tx)=>{
      const previous=await this.current('team',tx);if(!previous)fail('SHARE_GROUND_UNRESOLVED');
      const personal=await this.current(locked.id,tx);
      const source={space:locked.id,root:input.root,path:input.path,entry:input.entry},at=this.#ctx.now().toISOString();
      const receipt=async(status:KnowledgeShareBody['status'],code:ProtocolCode|null,message:string,team:SpaceVersion|null):Promise<KnowledgeShareReceipt>=>{
        const body=KnowledgeShareBody.parse({source,by:locked.id,at,session,status,code,message,...(safeTargetPath?{target_path:teamPath}:{}),team_root:team?.root??null,reference:team?refOf(team.root,teamPath,input.entry):null});
        const record=await this.#ctx.records.store.put({kind:'knowledge_share',schema:'knowledge-share@1',provenance:'declared',body,index:[{key:'knowledge.share.by',value:locked.id},{key:'knowledge.share.entry',value:locked.id+'/'+input.entry}]},tx);
        return {record:record.digest,...body};
      };
      const {sources,grounds,replacement,error}=await this.#inspectSharing(locked,input,view,personal,previous,teamPath,tx);
      if(error){if(this.#isShareRefusal(error))return receipt('rejected',error.code,error.message,null);throw error;}
      if(withinSpacePath(teamPath,PRODUCTS_PATH))return receipt('rejected','SHARE_GROUND_UNREADABLE','产品目录由产品知识来源维护；请选择普通团队目录',null);
      const {client:_personalClient,...shared}=view.body;const body=SpaceEntryBody.parse({...shared,space:'team',grounds,by:locked.id,at,session,replaces:replacement?.entry??null,shared_from:source,...(client?{client}:{}),...([...sources.values()].some(s=>s.attribution)?{source_attributions:[...new Set([...sources.values()].flatMap(s=>s.attribution?[s.attribution]:[]))]}:{})});
      const rows=previous.body.entries.map(row=>row.record===replacement?.record&&active(row)?{...row,status:KnowledgeEntryStatusSchema.enum.superseded}:row),facts=await this.capacityFacts('team',tx);
      const planned=this.#draft('team',previous,[...rows,{path:teamPath,entry:input.entry,record:'0'.repeat(64),status:'verified'}],previous.body.directories,locked,'提交共享',safeBytes(BigInt(chargedBytes(body))+[...sources.values()].reduce((sum,s)=>sum+BigInt(s.size),0n)),[...previous.body.sources,...[...sources.values()].map(()=>'0'.repeat(64))],undefined,facts.knowledge);
      requireCapacity(facts,planned.used_bytes-facts.knowledge,{admin:locked.role==='admin'});
      const record=await this.#ctx.records.store.put({kind:'knowledge_space_entry',schema:'knowledge-space-entry@1',provenance:'declared',body,index:[{key:'knowledge.space.entry',value:body.entry},{key:'knowledge.space.entry_owner',value:'team'}]},tx);
      const sourceRecords=[...previous.body.sources];
      await this.#appendTeamSources(locked,sources,sourceRecords,teamPath,at,tx);
      const team=await this.#save('team',previous,[...rows,{path:teamPath,entry:input.entry,record:record.digest,status:'verified'}],previous.body.directories,locked,'提交共享',Buffer.byteLength(canonicalize(body)),tx,sourceRecords);
      return receipt('merged',null,'',team);
    });
  }
  /**
   * Owner ruling 1 on issue 141 (sync capability share-single-item): one team-marked entry and only its own sources arrive
   * in one request, without any server copy of the personal space. The same checks as share() run in the same order on
   * the request bytes; only a merged share stores anything besides its receipt (the team entry and team-held copies).
   */
  async shareSingle(by:Principal,input:SingleItemShare,session:string|null=null):Promise<KnowledgeShareReceipt>{
    by=await this.#user(by);const teamPath=pathCheck(input.team_path??input.path),localPath=pathCheck(input.path);
    let safeTargetPath=true;
    try{this.#scan(teamPath);}catch(error){if(error instanceof KnowledgeError&&error.code==='SPACE_CREDENTIALS_DETECTED')safeTargetPath=false;else throw error;}
    const content=SpaceEntryContent.parse(input.content),entry=sha256Hex(canonicalize(content));
    const existing=input.grounds.flatMap(ground=>ground.source===undefined&&ground.reference!==undefined?[ground.reference]:[]);
    return this.#withTeamShareLock(by,existing,async(locked,tx)=>{
      const prior=(await this.#ctx.records.store.find({kind:'knowledge_share',key:SINGLE_SHARE_OPERATION_KEY,value:input.operation,limit:1},tx)).items[0];
      if(prior){const body=KnowledgeShareBody.parse(prior.body);if(body.by!==locked.id||body.single_item?.request!==input.request)fail('IDEMPOTENCY_MISMATCH');return {record:prior.digest,...body};}
      const previous=await this.current('team',tx);if(!previous)fail('SHARE_GROUND_UNRESOLVED');
      const at=this.#ctx.now().toISOString(),uploaded=[...input.sources.keys()].sort();
      const single={item_id:input.item_id,object:input.object,team_mark:true as const,epoch:input.epoch,operation:input.operation,request:input.request,path:localPath,sources:uploaded};
      const receipt=async(status:KnowledgeShareBody['status'],code:ProtocolCode|null,message:string,team:SpaceVersion|null):Promise<KnowledgeShareReceipt>=>{
        const body=KnowledgeShareBody.parse({single_item:single,by:locked.id,at,session,status,code,message,...(safeTargetPath?{target_path:teamPath}:{}),team_root:team?.root??null,reference:team?refOf(team.root,teamPath,entry):null});
        const record=await this.#ctx.records.store.put({kind:'knowledge_share',schema:'knowledge-share@1',provenance:'declared',body,index:[{key:'knowledge.share.by',value:locked.id},{key:'knowledge.share.entry',value:locked.id+'/'+entry},{key:SINGLE_SHARE_OPERATION_KEY,value:input.operation},{key:SINGLE_SHARE_ITEM_KEY,value:locked.id+'/'+input.item_id}]},tx);
        return {record:record.digest,...body};
      };
      const sources=new Map<string,{sha256:string;artifact:string;size:number;attribution?:string;team?:boolean}>();let grounds:SpaceEntryBody['grounds']=[];
      let replacement:SpaceRow|undefined;
      try{
        // Same order as #inspectSharing: verified grounds, resolution, verbatim quotation, eligibility, duplicates, credentials.
        if(!input.grounds.length)fail('SHARE_UNVERIFIED');
        if(input.grounds.some(ground=>ground.entry))fail('SHARE_GROUND_UNRESOLVED','单条分享只上传这一条及其来源；依据另一条本机条目的，先分享那一条');
        if(await this.hasWithdrawnGrounds(existing))fail('GROUNDS_WITHDRAWN');
        const read=async(hash:string)=>{const sent=input.sources.get(hash);if(!sent)return this.#sharingSource(locked,hash,tx);const scan=scanContent(sent.bytes),readable=scan.inspected&&!scan.truncated;return {bytes:readable?sent.bytes:null,size:sent.bytes.length,mediaType:sent.mediaType,readTier:readable?'model_readable' as const:'retain_only' as const};};
        grounds=await this.#prepareTeamGrounds(locked,previous,teamPath,input.grounds.map(g=>({reference:g.reference!,quotation:g.quotation,source:g.source})),sources,read,tx);
        // Only this account's earlier single-item share of the same item is replaced; another submitter's entry never is.
        for(const record of await this.#ctx.records.store.findMany({kind:'knowledge_share',key:SINGLE_SHARE_ITEM_KEY,values:[locked.id+'/'+input.item_id]},tx)){
          const body=KnowledgeShareBody.parse(record.body);if(body.by!==locked.id||body.status!=='merged'||!body.reference)continue;const ref=parseReference(body.reference);if(ref.scheme!=='tree')continue;
          const row=previous.body.entries.find(row=>row.entry===ref.entry&&active(row)),old=row?await this.#entry(row,tx):null;if(row&&old?.by===locked.id&&!old.shared_from)replacement=row;
        }
        await this.#checkTeamDuplicate(locked,previous,entry,replacement?.record);
        try{this.#scan(teamPath);this.#scan({content,grounds});for(const sent of input.sources.values()){this.#scan({name:sent.name});this.#inspectSource(sent.bytes);}for(const s of sources.values()){const bytes=await this.source(locked,s.sha256,undefined,'model',s.artifact);if(!bytes?.bytes)fail('SHARE_GROUND_UNRESOLVED');this.#inspectSource(bytes.bytes);}}catch(error){if(error instanceof KnowledgeError&&error.code==='SPACE_CREDENTIALS_DETECTED')fail('SHARE_CREDENTIALS');throw error;}
      }catch(error){if(this.#isShareRefusal(error))return receipt('rejected',error.code,error.message,null);throw error;}
      const body=SpaceEntryBody.parse({space:'team',entry,content,grounds,status:'verified',by:locked.id,at,session,replaces:replacement?.entry??null,...([...sources.values()].some(s=>s.attribution)?{source_attributions:[...new Set([...sources.values()].flatMap(s=>s.attribution?[s.attribution]:[]))]}:{})});
      const rows=previous.body.entries.map(row=>row.record===replacement?.record&&active(row)?{...row,status:KnowledgeEntryStatusSchema.enum.superseded}:row),facts=await this.capacityFacts('team',tx),sent=[...input.sources.values()];
      const added=[...sources.values()].reduce((sum,s)=>sum+BigInt(s.size),0n)+sent.reduce((sum,s)=>sum+BigInt(s.bytes.length),0n);
      const planned=this.#draft('team',previous,[...rows,{path:teamPath,entry,record:'0'.repeat(64),status:'verified'}],previous.body.directories,locked,'提交共享',safeBytes(BigInt(chargedBytes(body))+added),[...previous.body.sources,...[...sources.values(),...sent].map(()=>'0'.repeat(64))],undefined,facts.knowledge);
      requireCapacity(facts,planned.used_bytes-facts.knowledge,{admin:locked.role==='admin'});
      const record=await this.#ctx.records.store.put({kind:'knowledge_space_entry',schema:'knowledge-space-entry@1',provenance:'declared',body,index:[{key:'knowledge.space.entry',value:body.entry},{key:'knowledge.space.entry_owner',value:'team'}]},tx);
      const sourceRecords=[...previous.body.sources];
      for(const [sha256,original]of input.sources){
        // The uploader's own declaration (team_mark) covers the team-held copy; nothing personal is stored.
        const copy=await this.#ctx.records.artifacts.ingest({bytes:original.bytes,mediaType:original.mediaType,name:original.name,origin:{upload:{session,message:null}},author:{user:locked.id,declared:null},provenanceType:'declared',readTier:'model_readable',visibility:{readers:[locked.id],admins:true,packs:[],shareable:false}},tx);
        if(copy.body.sha256!==sha256)fail('SHARE_GROUND_UNRESOLVED');
        const stored=await this.#ctx.records.store.put({kind:'knowledge_space_source',schema:'knowledge-space-source@1',provenance:'declared',body:SpaceSourceBody.parse({sha256,artifact:copy.digest,size:original.bytes.length,space:'team',path:teamPath,by:locked.id,at}),index:[{key:SOURCE_KEY,value:'team'},{key:'knowledge.space.source_hash',value:sha256}]},tx);
        sourceRecords.push(stored.digest);
      }
      await this.#appendTeamSources(locked,sources,sourceRecords,teamPath,at,tx);
      const team=await this.#save('team',previous,[...rows,{path:teamPath,entry,record:record.digest,status:'verified'}],previous.body.directories,locked,'提交共享',Buffer.byteLength(canonicalize(body)),tx,sourceRecords);
      return receipt('merged',null,'',team);
    });
  }
  #citationCountQuery(space:string,entry:string){
    const personal=space!=='team';
    return {kind:'submission' as const,since:'0001-01-01T00:00:00.000Z',cap:10000,index:[{key:personal?'runs.submission.cites.personal_entry':'runs.submission.cites.entry',value:personal?sha256Hex(space+'\0'+entry):entry}]};
  }
  async #citations(space: string, entry: string): Promise<number | null> {
    if (!this.#ctx.records.store.countIndexed) return null;
    const result = await this.#ctx.records.store.countIndexed(this.#citationCountQuery(space, entry));
    return result.capped ? null : result.count;
  }
  async runAllows(by: Principal, root: string, path: string, runId?: string): Promise<boolean> {
    if (!runId)
      return true;
    const version = await this.version(root);
    if (!version)
      return true;
    const record = (await this.#ctx.records.store.find<any>({ key: 'runs.id', value: runId, kind: 'run', limit: 1 })).items[0];
    const locked = record?.body.knowledge_spaces;
    const initiator = record?.body.runner ?? record?.body.configurer;
    if (!locked || typeof initiator !== 'string' || locked.owner !== initiator)
      return false;
    const owner = await this.#ctx.records.principals.get(initiator);
    if (!owner || owner.disabled)
      return false;
    const mount = version.body.products.find(p => withinSpacePath(path, p.path));
    if (mount && !(await this.#ctx.packs.readableProducts(owner)).has(mount.product))
      return false;
    if (version.body.space === 'team' && locked.team !== root || version.body.space === initiator && locked.personal !== root)
      return false;
    return await this.mayRead(owner, version.body.space, path) && await this.mayRead(by, version.body.space, path);
  }
  async history(by: Principal, space: string, cursor: string | null = null) {
    by=await this.#user(by);
    if (space!=='team'&&space!==by.id)
      return { items: [], next: null };
    const page = await this.#ctx.records.store.find({ key: VERSION_KEY, value: space, kind: 'knowledge_space_version', newestFirst: true, limit: 50, cursor });
    return { items: page.items.map(r => { const body = SpaceVersionBody.parse(r.body); return { root: r.digest, body: { space, parent: body.parent, by: body.by, at: body.at, reason: body.reason } }; }), next: page.next };
  }
  async diff(by: Principal, from: string, to: string) {
    const a = await this.version(from), b = await this.version(to);
    if (!a || !b || a.body.space !== b.body.space || !(await this.paths(by, a.body.space)).length)
      return null;
    const paths = await this.paths(by, a.body.space);
    const readable = await this.#ctx.packs.readableProducts(by);
    const map = async (v: SpaceVersion) => {
      const rows = v.body.entries.filter(row => active(row) && paths.some(prefix => withinSpacePath(row.path, prefix)));
      for (const mount of v.body.products.filter(m => readable.has(m.product))) {
        for (const row of await this.#productPaths(mount.root))
          rows.push({ ...row, path: mount.path + (row.path === '/' ? '' : row.path), status: 'verified', record: '' });
      }
      const grouped = new Map<string, string[]>();
      for (const row of rows)
        grouped.set(row.path, [...grouped.get(row.path) ?? [], row.entry]);
      return new Map([...grouped].map(([path, entries]) => [path, entries.sort().join(',')]));
    };
    const left = await map(a), right = await map(b);
    return { from, to, added: [...right.keys()].filter(p => !left.has(p)), removed: [...left.keys()].filter(p => !right.has(p)), modified: [...right.keys()].filter(p => left.has(p) && left.get(p) !== right.get(p)) };
  }
  /** The indexed text of these entries by record, read in small groups: an entry's content can be megabytes. An entry that cannot be read is absent. */
  async #entryTexts(rows:readonly Pick<SpaceRow,'entry'|'record'>[],tx?:Transaction):Promise<Map<string,string>>{
    const texts=new Map<string,string>();
    for(let at=0;at<rows.length;at+=ENTRY_READ_ROWS){
      const group=rows.slice(at,at+ENTRY_READ_ROWS),records=await this.#ctx.records.store.getMany(group.map(row=>row.record),tx);
      for(const row of group){
        // A record the batched read left out is asked for alone, where a damaged one still fails and fails the version.
        const body=records.has(row.record)?this.#entryOf(row,records.get(row.record)):await this.#entry(row,tx);
        if(body)texts.set(row.record,canonicalize([body.content.statement,body.content.data,body.grounds.map(g=>g.quotation)]));
      }
    }
    return texts;
  }
  /** Inside a write's transaction: the write and the admission of its index stand or fall together. Anything else is the background round's. */
  async #index(version: SpaceVersion, tx?: Transaction) {
    const index=this.#ctx.records.spaceIndex;if(!index||await index.ready(version.root,'/',tx))return;
    const entries=version.body.entries.filter(active),missing=await index.missing(entries.map(row=>row.record),tx);
    const rows=[],texts=await this.#entryTexts(entries.filter(row=>missing.has(row.record)),tx);
    for(const row of entries){const metadata={space:version.body.space,path:row.path,entry:row.entry,record:row.record};
      if(!missing.has(row.record)){rows.push(metadata);continue;}
      const text=texts.get(row.record);if(text!==undefined)rows.push({...metadata,text});
    }
    try{await index.add(version.root,rows,tx);await index.complete(version.root,'/',tx);}
    catch(error){if(error instanceof RecordsError&&error.code==='SPACE_INDEX_LIMIT')throw new KnowledgeError(error.message,{code:error.code,fix:error.fix??undefined,detail:error.detail});throw error;}
  }
  #spaceScope(version:SpaceVersion):IndexScope{
    const space=version.body.space,entries=version.body.entries.filter(active),spaceIndex=()=>this.#ctx.records.spaceIndex!;
    return {version:version.root,path:'/',quotaSpace:space,
      async *batches(){for(let at=0;at<entries.length;at+=INDEX_BATCH_ROWS)yield entries.slice(at,at+INDEX_BATCH_ROWS).map(row=>({space,path:row.path,entry:row.entry,record:row.record}));},
      read:async(rows:readonly IndexRow[])=>{
        const selected=rows.map(({path,entry,record})=>({space,path,entry,record:record!}));
        const missing=await spaceIndex().missing(selected.map(row=>row.record)),texts=await this.#entryTexts(selected.filter(row=>missing.has(row.record)));
        return selected.flatMap(row=>{const text=texts.get(row.record);return !missing.has(row.record)?[row]:text===undefined?[]:[{...row,text}];});
      },
      write:rows=>this.#ctx.records.store.withTransaction(async tx=>{
        // The lock a purge takes: content read before it is not written after it.
        await this.#ctx.records.store.lock('knowledge-space:'+space,tx);
        if(space!=='team'&&await this.#ctx.records.personalPayloads?.cleared(version.root,tx))return false;
        await spaceIndex().add(version.root,rows,tx);
        return true;
      })};
  }
  #productScope(mount:SpaceVersionBody['products'][number],source:ProductIndexSource):IndexScope{
    const quotaSpace=PRODUCT_QUOTA_PREFIX+mount.path,spaceIndex=()=>this.#ctx.records.spaceIndex!;
    return {version:source.version,path:mount.path,quotaSpace,
      async *batches(){
        let batch:IndexRow[]=[];
        for await(const {path,entry,content} of source.rows()){
          batch.push({space:'team',path:mount.path+(path==='/'?'':path),entry,...(content?{text:()=>canonicalize([content.statement,content.data])}:{})});
          if(batch.length===INDEX_BATCH_ROWS){yield batch;batch=[];}
        }
        if(batch.length)yield batch;
      },
      read:async(rows:readonly IndexRow[])=>{
        const records=await source.records(rows.map(row=>row.entry));
        const located=rows.map(row=>{const record=records.get(row.entry);if(!record)throw new KnowledgeError('产品知识来源的条目记录暂不可读');return {...row,record};});
        const missing=await spaceIndex().missing(located.map(row=>row.record)),absent=located.filter(row=>missing.has(row.record)&&!row.text);
        const contents=absent.length?await source.contents(absent.map(row=>row.entry)):new Map<string,{statement:string;data:unknown}>();
        return located.map(({text,...row}):IndexedRow=>{
          if(!missing.has(row.record))return row;
          const content=contents.get(row.entry);
          if(!text&&!content)throw new KnowledgeError('产品知识来源的条目记录暂不可读');
          return {...row,text:text?text():canonicalize([content!.statement,content!.data])};
        });
      },
      write:async rows=>{await spaceIndex().add(source.version,rows,undefined,quotaSpace);return true;}};
  }
  /** What a background round looks at, the current product mounts registered first, as a search would do. What cannot be read goes to `failed`, and the rest is still built. */
  async #indexScopes(spaces:readonly string[]|null,failed:(error:unknown)=>void):Promise<IndexScope[]>{
    const current=await this.current('team');
    let team=current;
    try{
      const products=await this.#mounts();
      if(current?canonicalize(products)!==canonicalize(current.body.products):products.length>0)
        team=await this.#ctx.records.store.withTransaction(async tx=>{await this.#ctx.records.store.lock('knowledge-space:team',tx);return this.#registerProducts(products,tx);});
    }catch(error){failed(error);}
    const scopes:IndexScope[]=[],versions=team?[team]:[];
    for(const mount of team?.body.products??[])try{const source=await this.#productIndex(mount);if(source)scopes.push(this.#productScope(mount,source));}catch(error){failed(error);}
    const members=spaces??((await this.#ctx.records.principals.list?.())??[]).filter(user=>!user.deleted_at).map(user=>user.id);
    for(const member of members)try{const version=await this.current(member);if(version)versions.push(version);}catch(error){failed(error);}
    return [...versions.filter(version=>version.body.entries.some(active)).map(version=>this.#spaceScope(version)),...scopes];
  }
  /** What the current product mounts are derived from: a move of a root or a seedling changes it. */
  async #rootsMarker():Promise<string>{
    const {pointers}=this.#ctx.records,rows=[...await pointers.list('knowledge/'),...await pointers.list('seedling/')];
    return sha256Hex(canonicalize(rows.map(row=>[row.name,row.target,row.version])));
  }
  /** Starts the background build of the search index: the server does, once it is listening. */
  startIndexing(log?:(detail:string)=>void):void{this.#indexer.start(log);}
  stopIndexing():Promise<void>{return this.#indexer.stop();}
  /** One background round over every space, now: for a test or a measurement. No request waits for this. */
  indexRound():Promise<IndexRoundOutcome>{return this.#indexer.round();}
  /**
   * The entries that hold the words: those of the scope or, with `under`, those of it that are at or below one of these paths. `searched` has each
   * part that was read, with the number of its entries that hold them, `total` their sum, and `examined` how many of them this page and those before
   * it went through. A part that could not be read is in `warnings`, a path that is nowhere in the scope in `missed`. `lines` are the version lines
   * that this account may read, or null where the public space is not in the scope. `open`: whether the caller left something out of what it searched
   * beside the spaces with the first page. The cursor carries it, since the last page of such a search is not the end of a whole one.
   */
  async search(by: Principal, text: string, scope: KnowledgeSearchScope = 'all', cursor: string | null = null, limit = 30, under: readonly string[] = [], open = false) {
    if (!text.trim() || text.length > 200 || !Number.isInteger(limit) || limit < 1 || limit > 100)
      fail('SPACE_ENTRY_INVALID');
    const warnings:ProtocolError[]=[];
    const unavailable=(space:string|null,error:unknown,path='/',building=false)=>{
      const limited=(error instanceof RecordsError||error instanceof KnowledgeError)&&error.code==='SPACE_INDEX_LIMIT';
      const code=limited?'SPACE_INDEX_LIMIT':'SOURCE_UNAVAILABLE';
      const label=space===null?'当前可读':space==='team'?labelOf('knowledge_space_kind','team'):labelOf('knowledge_space_kind','personal')+(space===by.id?'':' '+space);
      // Path too in the text: it is the part a reader of the text alone must be told was not searched.
      warnings.push({code,path,message:`${label}知识索引${path==='/'?'':`（${path}）`}：${limited?error.message:building?'正在后台建立':'当前索引未完成或暂不可用'}；未检索该范围`,fix:limited&&error.fix?error.fix:building?'Hub 正在后台建立这部分索引，你不用操作；稍后从第一页重新搜索即覆盖该范围；一直未完成时由管理员用 circle-hub trace list --name index-knowledge 查看':'稍后从第一页重试；仍不可用时请管理员检查索引'});
    };
    const visible=await this.visible(by,scope,(space,error)=>unavailable(space,error));
    const team=visible.find(space=>space.space==='team'),readable=team?await this.#readableLines(team.version,by):[];
    const unread=warnings.length>0,missed:MissedPath[]=[],asked=new Map<string,string[]>(visible.map(({space})=>[space,[]]));
    for(const path of new Set(under.map(pathCheck))){
      const reasons:MissedPath[]=[];
      for(const {space,version,paths} of visible){const reason=await this.#missedIn(version,path,by,paths,space==='team'?readable:[]);if(reason)reasons.push(reason);else asked.get(space)!.push(path);}
      if(reasons.length<visible.length)continue;
      // A space that could not be read may have the path. Of several that do not, the one that has the most of it says where it ends.
      const absent=reasons.filter(reason=>reason.code==='SOURCE_ABSENT').sort((a,b)=>b.level.length-a.level.length);
      missed.push(unread?{path,code:'SOURCE_UNAVAILABLE',level:path}:reasons.find(reason=>reason.code==='SOURCE_NOT_PERMITTED')??absent[0]??{path,code:'SOURCE_ABSENT',level:path});
    }
    const lines=team?readable.map(line=>line.path):null,told=()=>warnings.length?{warnings:warnings.slice(0,99).concat(warnings.length>99?[{code:'SOURCE_UNAVAILABLE',message:`另有 ${warnings.length-99} 个索引范围未检索`,fix:'稍后从第一页重试；仍不可用时请管理员检查索引'}]:[])}:{};
    if(under.length>0&&[...asked.values()].every(paths=>!paths.length))return {matches:[],next:null,examined:0,total:0,searched:[] as SearchedPart[],missed,lines,open,...told()};
    /** What the asked paths leave of these paths of a space. */
    const within=(space:string,paths:readonly string[]):string[]=>under.length===0?[...paths]:[...new Set(paths.flatMap(path=>asked.get(space)!.flatMap(one=>withinSpacePath(one,path)?[one]:withinSpacePath(path,one)?[path]:[])))];
    const index=this.#ctx.records.spaceIndex;
    // A search reads what is ready: what a scope needs to be searched is decided by one statement over stored state, whatever the size of the versions.
    const spaces:VisibleSpace[]=[];
    const products: Array<{
      version: string;
      path: string;
      paths: string[];
      team: string;
    }> = [];
    const candidates:Array<{scope:SpaceIndexScope;space:string;accept:()=>void}>=[];
    for(const one of visible){
      const space={...one,paths:within(one.space,one.paths)};
      // Below the version lines the public space has no entries of its own.
      if(!space.paths.length||space.space==='team'&&space.paths.every(path=>withinSpacePath(path,PRODUCTS_PATH)))continue;
      if(!index)unavailable(space.space,new KnowledgeError('知识搜索索引暂不可用'));
      else if(!space.version.body.entries.some(active))spaces.push(space);
      else candidates.push({scope:{version:space.version.root,path:'/',quotaSpace:space.space},space:space.space,accept:()=>spaces.push(space)});
    }
    for (const mount of readable) {
      const paths = within('team', [mount.path]);
      if (!paths.length)
        continue;
      try{
      const source = await this.#productIndex(mount);
      if (!source||!index)
        throw new KnowledgeError('产品知识索引暂不可用');
      candidates.push({scope:{version:source.version,path:mount.path,quotaSpace:PRODUCT_QUOTA_PREFIX+mount.path},space:'team',accept:()=>products.push({ version: source.version, path: mount.path, paths, team: team!.version.root })});
      }catch(error){unavailable('team',error,mount.path);}
    }
    let states:SpaceIndexState[]=[];
    try{states=await index?.states(candidates.map(candidate=>candidate.scope))??[];}
    catch(error){for(const candidate of candidates.splice(0))unavailable(candidate.space,error,candidate.scope.path);}
    candidates.forEach(({scope:wanted,space,accept},at)=>{
      const state=states[at];
      if(state.ready&&!this.#indexer.repairing(wanted))return accept();
      if(state.refused)return unavailable(space,state.refused,wanted.path);
      unavailable(space,null,wanted.path,true);
      this.#indexer.request(space==='team'?undefined:space);
    });
    const binding = sha256Hex(canonicalize([by.id, text, scope, spaces.map(s => [s.version.root, s.paths]), products, limit]));
    const from = this.#position(SearchPosition, cursor, binding), offset = from?.offset ?? 0;
    open = from?.open ?? open;
    let found:SpaceSearchPage={rows:[],counts:[]};
    try{found=await index?.search(text, [...spaces.map(s => ({ version: s.version.root, paths: s.paths,...(s.space!==by.id?{excludeRecords:s.version.body.entries.filter(r=>r.private_only).map(r=>r.record)}:{}) })), ...products.map(p => ({ version: p.version, paths: p.paths }))], offset, limit)??found;}
    catch(error){unavailable(null,error);}
    const pageRows=found.rows,total=found.counts.reduce((sum,entries)=>sum+entries,0);
    const searched:SearchedPart[]=found.counts.map((entries,at)=>at<spaces.length?{space:spaces[at].space,line:null,entries}:{space:'team',line:products[at-spaces.length].path,entries});
    const hydrated=await withReadScope(async()=>{
      const byVersion=new Map<string,{path:string;entry:string}[]>();
      for(const row of pageRows){const list=byVersion.get(row.version)??[];list.push({path:row.path,entry:row.entry});byVersion.set(row.version,list);}
      const entryViews=new Map<string,SpaceEntryView|null>();
      await Promise.all([...byVersion].map(async([root,items])=>{
        const views=await this.entries(by,root,items);
        items.forEach((item,i)=>entryViews.set(`${root}\0${item.path}\0${item.entry}`,views[i]));
      }));
      const missingProductRecords=pageRows.filter(row=>!entryViews.get(`${row.version}\0${row.path}\0${row.entry}`)&&products.some(p=>p.version===row.version&&withinSpacePath(row.path,p.path))).map(row=>row.record);
      const productRecords=missingProductRecords.length?await this.#ctx.records.store.getMany(missingProductRecords):new Map();
      return {entryViews,productRecords};
    });
    const matches = [];
    let consumed = 0, size = 0;
    for (const row of pageRows) {
      const entry = hydrated.entryViews.get(`${row.version}\0${row.path}\0${row.entry}`)??null;
      let hit;
      if (entry)
        hit = { space: row.space, root: row.version, path: row.path, entry: row.entry, reference: entry.reference, status: entry.row.status, statement: entry.body.content.statement, kind: entry.body.content.kind };
      else {
        const product = products.find(p => p.version === row.version && withinSpacePath(row.path, p.path));
        if (product) {
          const record = hydrated.productRecords.get(row.record);
          if (record) {
            const content = KnowledgeEntryBody.parse(record.body);
            hit = { space: 'team', root: product.team, path: row.path, entry: row.entry, reference: refOf(product.team, row.path, row.entry), status: 'verified' as const, statement: content.statement, kind: content.kind };
          }
        }
      }
      if (hit) {
        const bytes = Buffer.byteLength(canonicalize(hit));
        if (size + bytes > this.#ctx.limits.pageBytes) {
          if (!matches.length)
            fail('SPACE_ENTRY_INVALID', '搜索条目超出单页大小上限，请按引用读取');
          break;
        }
        matches.push(hit);
        size += bytes;
      }
      consumed++;
    }
    return { matches, next: offset + consumed < total ? this.#next({ binding, offset: offset + consumed, open }) : null, examined: offset + consumed, total, searched, missed, lines, open, ...told() };
  }
  /** The place a cursor names, or null for the first page; one of another query, or made before the space or the rights changed, is refused. */
  #position<P extends { binding: string }>(shape: z.ZodType<P>, cursor: string | null | undefined, binding: string): P | null {
    if (!cursor)
      return null;
    try {
      const place = cursor.length > 1024 ? null : shape.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
      if (place?.success && place.data.binding === binding)
        return place.data;
    }
    catch { }
    return fail('SPACE_ENTRY_INVALID', CURSOR_MISMATCH);
  }
  #next(place: z.infer<typeof SearchPosition> | z.infer<typeof ReadPosition>): string { return Buffer.from(JSON.stringify(place)).toString('base64url'); }
  async #node(version: SpaceVersion, path: string) {
    let digest = version.body.tree;
    let bytes = await this.#ctx.records.objects.get(digest);
    if (!bytes)
      throw new KnowledgeError('知识目录原件暂不可读');
    let node = SpaceTreeNode.parse(JSON.parse(new TextDecoder().decode(bytes)));
    for (const name of pathSegments(path)) {
      const child = node.children.find(c => c.name === name);
      if (!child)
        return null;
      digest = child.digest;
      bytes = await this.#ctx.records.objects.get(digest);
      if (!bytes)
        throw new KnowledgeError('知识目录原件暂不可读');
      node = SpaceTreeNode.parse(JSON.parse(new TextDecoder().decode(bytes)));
    }
    let height = Math.max(0, ...version.body.directories.filter(p => withinSpacePath(p, path)).map(p => pathSegments(p).length - pathSegments(path).length));
    for (const mount of version.body.products.filter(p => withinSpacePath(p.path, path))) {
      const productTree = await this.#ctx.store.node(mount.root);
      if (productTree)
        height = Math.max(height, pathSegments(mount.path).length - pathSegments(path).length + productTree.height);
    }
    return { digest, node, level: levelOfHeight(height) };
  }
  /**
   * The paths that are asked for and their subtrees to `depth`, each node once, first those of the space itself and then those of each
   * version line, which are read in the tree of the line: every part has its own paging, and a page holds as many of them as fit. A path
   * that gives no node is in `missed`, with what keeps it from the reader.
   */
  async getNodes(query: NodesQuery, by: Principal): Promise<NodesPage | null> {
    by = await this.#user(by);
    const version = await this.version(query.root);
    if (!version)
      return null;
    const allowed = await this.paths(by, version.body.space);
    if (!allowed.length)
      return null;
    const paths = [...new Set((query.paths.length ? query.paths : ['/']).map(pathCheck))];
    if (!Number.isInteger(query.depth) || query.depth < 0 || query.depth > 6 || paths.length > 256)
      fail('SPACE_ENTRY_INVALID');
    const readable = await this.#readableLines(version, by), missed: MissedPath[] = [], own: string[] = [], inLines = new Map<Line, string[]>();
    // A run gives a version line as a whole, so it is asked once for the line and not for each of its paths.
    const given = new Map<string, boolean>(), inRun = async (path: string): Promise<boolean> => {
      const at = version.body.products.find(p => withinSpacePath(path, p.path))?.path ?? path;
      if (!given.has(at))
        given.set(at, await this.runAllows(by, query.root, at, query.run));
      return given.get(at)!;
    };
    for (const path of paths) {
      const line = readable.find(p => withinSpacePath(path, p.path));
      if (!(await inRun(path)))
        missed.push({ path, code: 'SOURCE_UNAVAILABLE', level: path });
      else if (line)
        inLines.set(line, [...inLines.get(line) ?? [], path.slice(line.path.length) || '/']);
      else
        own.push(path);
    }
    // A run that locks another version of the space gives none of this one.
    if (missed.length === paths.length)
      return null;
    const shown = (path: string) => (!withinSpacePath(path, PRODUCTS_PATH) || version.body.space !== 'team' || readable.some(p => withinSpacePath(p.path, path))) && allowed.some(a => withinSpacePath(path, a));
    const covers = (asked: string, path: string) => withinSpacePath(path, asked) && pathSegments(path).length - pathSegments(asked).length <= query.depth;
    const wanted: string[] = [];
    for (const path of version.body.directories)
      if (shown(path) && own.some(asked => covers(asked, path)) && !readable.some(p => p.path === path && inLines.get(p)?.includes('/')) && await inRun(path))
        wanted.push(path);
    for (const asked of own)
      if (!wanted.some(path => covers(asked, path)))
        missed.push(await this.#missedIn(version, asked, by, allowed, readable) ?? { path: asked, code: 'SOURCE_UNAVAILABLE', level: asked });
    for (const [line, asked] of inLines)
      missed.push(...(await this.#product.missing(line.root, asked)).map(row => ({ ...row, path: inLine(line, row.path), level: inLine(line, row.level) })));
    missed.sort((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path));
    const parts: Array<Line | null> = [...(wanted.length ? [null] : []), ...inLines.keys()];
    const binding = sha256Hex(canonicalize([by.id, query.root, paths, query.depth, allowed, readable, query.run ?? null]));
    const { pageNodes, pageBytes } = this.#ctx.limits, from = this.#position(ReadPosition, query.cursor, binding);
    if (from && from.part >= parts.length)
      fail('SPACE_ENTRY_INVALID', CURSOR_MISMATCH);
    const nodes: NodesPage['nodes'] = [], notes = new Set<string>();
    let { part, at, examined, open } = from ?? { part: 0, at: null, examined: 0, open: false }, before = examined, bytes = 0, next: string | null = null;
    for (; part < parts.length && next === null; part++, at = null) {
      // A part is not begun on a page that is more than half full: what it gives first may need the room.
      if (nodes.length * 2 > pageNodes || bytes * 2 > pageBytes) {
        next = this.#next({ binding, part, at: null, examined, open });
        break;
      }
      const line = parts[part], room = { nodes: pageNodes - nodes.length, bytes: pageBytes - bytes };
      const page: NodesPage & { open?: boolean } | null = line === null ? await this.#directories(query, by, version, wanted, shown, readable, at, room) : await this.#lineNodes(query, by, line, inLines.get(line)!, at, room);
      if (!page)
        return null;
      nodes.push(...page.nodes);
      if (part + 1 < parts.length)
        bytes += Buffer.byteLength(canonicalize(page.nodes));
      examined = before + page.coverage.examined;
      open ||= page.open === true;
      if (page.coverage.note)
        notes.add(page.coverage.note);
      if (page.next !== null)
        next = this.#next({ binding, part, at: page.next, examined: before, open });
      else
        before = examined;
    }
    // The last page says why the read is not complete, whichever page the line was on.
    if (next === null && open)
      notes.add(MORE_IN_LINES);
    const total = next === null ? examined : parts.length === 1 && parts[0] === null ? wanted.length : undefined;
    return { nodes, next, coverage: { complete: next === null && !missed.length && !open, examined, ...(total === undefined ? {} : { total }), ...(notes.size ? { note: [...notes].join('；') } : {}) }, ...(missed.length ? { missed } : {}) };
  }
  /** The version lines that this account may read in the public space; any other space has none. */
  async #readableLines(version: SpaceVersion, by: Principal): Promise<Line[]> {
    if (!version.body.products.length)
      return [];
    const products = await this.#ctx.packs.readableProducts(by);
    return version.body.products.filter(p => products.has(p.product));
  }
  /** Why a path of a space gives nothing to this reader, or null when it is there. Of what another account does not share nothing is said (D05 R[3]). */
  async #missedIn(version: SpaceVersion, path: string, by: Principal, allowed: readonly string[], readable: readonly Line[]): Promise<MissedPath | null> {
    const { space, products, directories } = version.body, line = products.find(p => withinSpacePath(path, p.path));
    if (line && !readable.includes(line))
      return { path, code: 'SOURCE_NOT_PERMITTED', level: line.path };
    if (line) {
      const [missed] = await this.#product.missing(line.root, [path.slice(line.path.length) || '/']);
      return missed ? { path, code: missed.code, level: inLine(line, missed.level) } : null;
    }
    const there = directories.includes(path);
    if (space !== 'team' && space !== by.id)
      return there && allowed.some(a => withinSpacePath(path, a) || withinSpacePath(a, path)) ? null : { path, code: 'SOURCE_UNAVAILABLE', level: path };
    if (!there) {
      const parts = pathSegments(path);
      return { path, code: 'SOURCE_ABSENT', level: parts.map((_, n) => pathOf(parts.slice(0, n + 1))).find(level => !directories.includes(level)) ?? path };
    }
    const lines = products.filter(p => withinSpacePath(p.path, path));
    return path !== '/' && lines.length && !lines.some(p => readable.includes(p)) ? { path, code: 'SOURCE_NOT_PERMITTED', level: path } : null;
  }
  /** One page of a version line as the space shows it: the paths and the references begin with the place of the line. */
  async #lineNodes(query: NodesQuery, by: Principal, line: Line, paths: string[], cursor: string | null, room?: PageRoom): Promise<NodesPage | null> {
    const placed = (path: string) => inLine(line, path);
    const page = await this.#product.getNodes({ ...query, root: line.root, paths, cursor }, by, room, placed);
    if (!page)
      return null;
    return { ...page, nodes: page.nodes.map(node => ({ ...node, path: placed(node.path), reference: refOf(query.root, placed(node.path)), children: node.children.map(child => ({ ...child, path: placed(child.path) })), entries: node.entries.map(entry => ({ ...entry, reference: refOf(query.root, placed(node.path), entry.entry) })), ...(node.backlinks ? { backlinks: { ...node.backlinks, entries: node.backlinks.entries.map(linked => ({ ...linked, path: placed(linked.path), reference: refOf(query.root, placed(linked.path), linked.reference.slice(linked.reference.lastIndexOf('@') + 1)) })) } } : {}) })) };
  }
  /** One page of the directories of a space, from the one that `cursor` counts to. `open`: a version line among them shows its top alone, and has more. */
  async #directories(query: NodesQuery, by: Principal, version: SpaceVersion, wanted: readonly string[], shown: (path: string) => boolean, readable: readonly Line[], cursor: string | null, room: PageRoom): Promise<NodesPage & { open: boolean }> {
    const nodes: NodesPage['nodes'] = [];
    let size = 0, at = Number(cursor ?? 0), open = false;
    if (!Number.isInteger(at) || at < 0 || at >= wanted.length)
      fail('SPACE_ENTRY_INVALID', CURSOR_MISMATCH);
    for (; at < wanted.length && nodes.length < room.nodes; at++) {
      const line = readable.find(p => p.path === wanted[at]), top = line && await this.#lineNodes({ ...query, depth: 0 }, by, line, ['/'], null);
      const node = line ? top?.nodes[0] : await this.#directory(query.root, by, version, wanted[at], shown);
      if (!node)
        continue;
      const bytes = Buffer.byteLength(canonicalize(node));
      if (size + bytes > room.bytes) {
        if (!nodes.length)
          fail('SPACE_ENTRY_INVALID', '该目录超出单页大小上限，请读取具体条目引用');
        break;
      }
      nodes.push(node);
      size += bytes;
      open ||= Boolean(top && (top.next !== null || node.children.length));
    }
    return { nodes, next: at < wanted.length ? String(at) : null, open, coverage: { complete: at === wanted.length && !open, examined: at, total: wanted.length, ...(open ? { note: MORE_IN_LINES } : {}) } };
  }
  /** A directory of a space with its own entries, or null when its node is not stored. */
  async #directory(root: string, by: Principal, version: SpaceVersion, path: string, shown: (path: string) => boolean): Promise<NodesPage['nodes'][number] | null> {
    const stored = await this.#node(version, path);
    if (!stored)
      return null;
    const rows = version.body.entries.filter(r => r.path === path && active(r)).sort((a, b) => a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0), entries = [];
    for (const view of await this.entries(by, root, rows))
      if (view)
        entries.push({ entry: view.row.entry, kind: view.body.content.kind, statement: view.body.content.statement, reference: view.reference, ...(view.body.content.applicability ? { applicability: canonicalize(view.body.content.applicability) } : {}), data: view.body.content.data, status: view.row.status, grounds: view.body.grounds, grounds_withdrawn: view.grounds_withdrawn, ...(view.grounds_withdrawn_hidden_count ? { grounds_withdrawn_hidden_count: view.grounds_withdrawn_hidden_count } : {}), cited_count: view.cited_count });
    const children = stored.node.children.map(child => ({ ...child, path: pathOf([...pathSegments(path), child.name]) })).filter(child => shown(child.path));
    return { path, reference: refOf(root, path), name: stored.node.name, level: stored.level, digest: stored.digest, children, entries };
  }
  /** Only sources in this immutable snapshot and currently readable paths become quotation candidates. */
  async basisSources(by: Principal, root: string): Promise<string[]> {
    const version = await this.version(root);
    if (!version)
      return [];
    const paths = await this.paths(by, version.body.space);
    if (!paths.length)
      return [];
    const hashes = new Set<string>();
    const records = await this.#ctx.records.store.getMany(version.body.sources);
    for (const record of records.values()) {
      if (record.kind !== 'knowledge_space_source')
        continue;
      const body = SpaceSourceBody.parse(record.body);
      if ((!body.sync_private||by.id===body.space)&&body.space === version.body.space && paths.some(path => withinSpacePath(body.path, path)))
        hashes.add(body.sha256);
    }
    for (const row of version.body.entries.filter(r => paths.some(path => withinSpacePath(r.path, path)))) {
      const body = await this.#entry(row);
      if (!body||body.sync_private&&by.id!==body.space)
        continue;
      for (const ground of body.grounds) {
        const ref = parseReference(ground.reference);
        if (ref.scheme === 'src')
          hashes.add(ref.sha256);
      }
    }
    return [...hashes];
  }
  async sources(by: Principal, space = by.id) {
    const paths = await this.paths(by, space);
    if (!paths.length)
      return [];
    const records = await this.#records<z.infer<typeof SpaceSourceBody>>(SOURCE_KEY, space, 'knowledge_space_source');
    return records.map(r => SpaceSourceBody.parse(r.body)).filter(s => (!s.sync_private||by.id===s.space)&&paths.some(p => withinSpacePath(s.path, p)));
  }
  archive(by:Principal,query:ArchiveQuery={}){return archiveSources(this,this.#ctx,by,query);}
  original(by:Principal,query:OriginalQuery){return readOriginal(this,this.#ctx,by,query);}
  async ownsSource(by:Principal,artifact:string){
    by=await this.#user(by);const current=await this.current(by.id),rows=await this.#ctx.records.store.getMany<z.infer<typeof SpaceSourceBody>>(current?.body.sources??[]);
    return [...rows.values()].some(row=>row.kind==='knowledge_space_source'&&row.body.space===by.id&&row.body.artifact===artifact);
  }
  async archiveEligibility(by:Principal,artifact:string){
    by=await this.#user(by);const original=await this.#ctx.records.store.get<import('../records/api.ts').SourceArtifactBody>(artifact);
    if(original?.kind!=='source_artifact'||!await this.source(by,original.body.sha256,undefined,'model',artifact))return {personal:false,team:false};
    const body=original.body,upload='upload'in body.origin&&body.author.user===by.id&&body.provenance_type==='declared'&&original.provenance==='declared';
    const read='read'in body.origin&&body.provenance_type==='observed'&&original.provenance==='observed';
    return {personal:upload||read&&body.visibility.readers.includes(by.id),team:by.role==='admin'&&read&&body.visibility.admins};
  }
  /** Explicit save only. A private copy of a run upload never changes that old capture's declaration eligibility. */
  async archiveSource(by:Principal,input:{artifact:string;space:string;path:string;message:string}){
    by=await this.#user(by);const space=SpaceId.parse(input.space),path=pathCheck(input.path),epoch=space===by.id?await personalEpoch(this.#ctx,by.id):undefined;
    if(!isSha256(input.artifact)||input.message!=='archive:'+input.artifact||space!==by.id&&space!=='team')fail('SOURCE_UNAVAILABLE');
    return this.#write(space,()=>this.#ctx.records.store.withTransaction(async tx=>{
      await this.#ctx.records.store.lock('knowledge-space:'+space,tx);if(space===by.id)await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);by=await lockActive(this.#ctx,by,tx);
      const eligible=await this.archiveEligibility(by,input.artifact);if(space==='team'?!eligible.team:!eligible.personal)fail('SOURCE_UNAVAILABLE');
      if(space==='team'&&withinSpacePath(path,PRODUCTS_PATH))fail('SPACE_ENTRY_INVALID','此文件夹用于产品知识，请选择其他文件夹');
      const record=await this.#ctx.records.store.get<import('../records/api.ts').SourceArtifactBody>(input.artifact,tx);if(record?.kind!=='source_artifact')fail('SOURCE_UNAVAILABLE');
      const source=await this.source(by,record.body.sha256,undefined,'model',input.artifact);if(!source?.bytes)fail('SOURCE_UNAVAILABLE');
      const previous=await this.current(space,tx),registrations=await this.#ctx.records.store.getMany<z.infer<typeof SpaceSourceBody>>(previous?.body.sources??[],tx);
      const ownUpload='upload'in source.artifact.body.origin;
      // The request carries a declared message identity derived from the selected capture. It keeps copy retries and
      // equal-byte captures distinct without inventing another stored field or changing the old upload's origin.
      const existing=[...registrations.values()].find(row=>row.kind==='knowledge_space_source'&&row.body.space===space&&row.body.path===path&&row.body.artifact===input.artifact);
      if(existing)return {record:existing.digest,root:previous!.root,...existing.body};
      if(ownUpload){
        const copies=await this.#ctx.records.store.findMany<import('../records/api.ts').SourceArtifactBody>({key:'artifact.sha256',values:[source.sha256],kind:'source_artifact'},tx);
        for(const copy of copies){if(copy.provenance!=='declared'||copy.body.author.user!==by.id||!('upload'in copy.body.origin)||copy.body.origin.upload.message!==input.message||copy.body.visibility.admins||copy.body.visibility.shareable||copy.body.visibility.packs.length||canonicalize(copy.body.visibility.readers)!==canonicalize([by.id]))continue;
          const registration=[...registrations.values()].find(row=>row.kind==='knowledge_space_source'&&row.body.space===space&&row.body.path===path&&row.body.artifact===copy.digest);
          if(registration&&copy.body.sha256===source.sha256&&copy.body.media_type===source.mediaType&&copy.body.name===source.artifact.body.name)return {record:registration.digest,root:previous!.root,...registration.body};
        }
      }
      this.#scan({path,name:source.artifact.body.name});
      const grants=space==='team'?[]:this.#latestGrants(await this.#records<SpaceGrantBody>(GRANT_KEY,space,'knowledge_space_grant',tx));
      if(space==='team'||grants.some(grant=>withinSpacePath(path,grant.path))){
        if('read'in source.artifact.body.origin&&!source.artifact.body.visibility.admins)fail('SPACE_ENTRY_INVALID','私人连接读取的原文不能放入已分享的文件夹');
        this.#inspectSource(source.bytes);
      }
      const facts=await this.capacityFacts(space,tx),planned=this.#draft(space,previous,previous?.body.entries??[],[...previous?.body.directories??[],path],by,'保存原文',source.size,[...previous?.body.sources??[],'0'.repeat(64)],undefined,facts?.knowledge??previous?.body.used_bytes??0,space==='team'?undefined:await personalEpoch(this.#ctx,space,tx));
      requireCapacity(facts,planned.used_bytes-facts.knowledge,space==='team'?{admin:by.role==='admin'}:undefined);
      let artifact=input.artifact;
      if(ownUpload){const metadata=source.artifact.body;const copy=await this.#ctx.records.artifacts.ingest({...(space===by.id?{personalOwner:by.id}:{}),bytes:source.bytes,mediaType:source.mediaType,name:metadata.name,origin:{upload:{session:null,message:input.message}},author:{user:by.id,declared:metadata.author.declared},provenanceType:'declared',visibility:{readers:[by.id],admins:false,packs:[],shareable:false},readTier:'model_readable'},tx);artifact=copy.digest;}
      // Saving an observed snapshot preserves its original read time; it is not a new system read.
      else if(space===by.id){const metadata=source.artifact.body,copy=await this.#ctx.records.artifacts.ingest({personalOwner:by.id,bytes:source.bytes,mediaType:source.mediaType,name:metadata.name,capturedAt:metadata.captured_at,origin:metadata.origin,...(metadata.masking?{masking:metadata.masking}:{}),author:metadata.author,provenanceType:metadata.provenance_type,visibility:{readers:[by.id],admins:false,packs:[],shareable:false},readTier:metadata.requested_read_tier},tx);artifact=copy.digest;}

      const body=SpaceSourceBody.parse({personal_epoch:epoch,space,path,sha256:source.sha256,artifact,size:source.size,by:by.id,at:this.#ctx.now().toISOString()});
      const saved=await this.#ctx.records.store.put({kind:'knowledge_space_source',schema:'knowledge-space-source@1',provenance:'declared',body,index:[{key:SOURCE_KEY,value:space},{key:'knowledge.space.source_hash',value:body.sha256}]},tx);
      const version=await this.#save(space,previous,previous?.body.entries??[],[...previous?.body.directories??[],path],by,'保存原文',body.size,tx,[...previous?.body.sources??[],saved.digest]);
      return {record:saved.digest,root:version.root,...body};
    }));
  }
  async importFile(by: Principal, bytes: Uint8Array, mediaType: string, name: string | null, path = '/', session: string | null = null) {
    bytes=Uint8Array.from(bytes);
    by = await this.#user(by);
    path = pathCheck(path);
    const epoch=await personalEpoch(this.#ctx,by.id);
    const upload:IngestInput={personalOwner:by.id,bytes,mediaType,name,origin:{upload:{session,message:null}},author:{user:by.id,declared:null},provenanceType:'declared',visibility:{readers:[by.id],admins:false,packs:[],shareable:false},readTier:'model_readable'};
    this.#scan({path,name});
    return this.#write(by.id,() => this.#ctx.records.store.withTransaction(async (tx) => {
      await this.#ctx.records.store.lock('knowledge-space:' + by.id, tx);
      await guardPersonalEpoch(this.#ctx,by.id,epoch,tx);
      by=await lockActive(this.#ctx,by,tx);
      const previous = await this.current(by.id, tx);
      const facts=await this.capacityFacts(by.id,tx),planned=this.#draft(by.id,previous,previous?.body.entries??[],[...previous?.body.directories??[],path],by,'导入个人知识原文',bytes.byteLength,[...previous?.body.sources??[],'0'.repeat(64)],undefined,facts.knowledge,await personalEpoch(this.#ctx,by.id,tx));
      requireCapacity(facts,planned.used_bytes-facts.knowledge);
      if(previous)await this.#index(previous,tx);
      const grants=this.#latestGrants(await this.#records<SpaceGrantBody>(GRANT_KEY,by.id,'knowledge_space_grant',tx));
      if(grants.some(grant=>withinSpacePath(path,grant.path)))this.#inspectSource(bytes);
      const artifact = await this.#ctx.records.artifacts.ingest(upload,tx);
      const body = SpaceSourceBody.parse({personal_epoch:epoch, space: by.id, path, sha256: artifact.body.sha256, artifact: artifact.digest, size: artifact.body.size, by: by.id, at: this.#ctx.now().toISOString() });
      const source = await this.#ctx.records.store.put({ kind: 'knowledge_space_source', schema: 'knowledge-space-source@1', provenance: 'declared', body, index: [{ key: SOURCE_KEY, value: by.id }, { key: 'knowledge.space.source_hash', value: body.sha256 }] }, tx);
      await this.#save(by.id, previous, previous?.body.entries ?? [], [...previous?.body.directories ?? [], path], by, '导入个人知识原文', body.size, tx, [...previous?.body.sources ?? [], source.digest]);
      return artifact;
    }));
  }
  /** Preserve independently authorized captures; a space import never takes authority over equal bytes. */
  async source(by: Principal, sha256: string, runId?: string,consumer:import('../../contracts/generated/vocabulary.ts').ProducerKind='model',capture?:string): Promise<ArtifactSource | null> {
    const reader:Principal={id:by.id,name:by.name,role:by.role};
    return requestRead(reader.id, JSON.stringify(['knowledge.space.source',sha256,reader.role,runId??null,consumer,capture??null]),
      () => this.#source(reader,sha256,runId,consumer,capture), source => {
        const scan=source?.artifact?.body?.scan;
        return source?.bytes!==null && source?.bytes!==undefined && source.acceptance===undefined && scan?.inspected===true && !scan.truncated && scan.findings.length===0 ? source.bytes.byteLength : -1;
      });
  }
  async #source(by: Principal, sha256: string, runId: string | undefined,consumer:import('../../contracts/generated/vocabulary.ts').ProducerKind,capture:string | undefined): Promise<ArtifactSource | null> {
    const artifacts=this.#ctx.records.artifacts;
    const records=await this.#records<z.infer<typeof SpaceSourceBody>>('knowledge.space.source_hash',sha256,'knowledge_space_source');
    const captures=new Set(records.filter(row=>row.body.space!=='team').map(row=>row.body.artifact));
    const run=runId?(await this.#ctx.records.store.find<any>({key:'runs.id',value:runId,kind:'run',limit:1})).items[0]?.body:null;
    const pins=capture?[capture]:[...new Set<string>((run?.sources??[]).filter((binding:any)=>{const ref=parseReference(binding.reference);return ref.scheme==='src'&&ref.sha256===sha256&&binding.artifact;}).map((binding:any)=>String(binding.artifact)))];
    if(pins.length){
      let selected:ArtifactSource|null=null;
      for(const record of pins){
        const source=await artifacts.source(by,sha256,{consumer,record})??(runId?await artifacts.sourceForRun(by,sha256,runId,{consumer,record}):null)??await this.spaceSource(by,sha256,runId,consumer,record);
        if(!source)return null;
        selected??=source;
      }
      return selected;
    }
    else {
      const direct=await artifacts.source(by,sha256,{consumer});
      if(direct&&!captures.has(direct.artifact.digest))return direct;
      if(captures.size)for(const artifact of [...await artifacts.records(sha256)].reverse()){if(captures.has(artifact.digest))continue;const source=await artifacts.source(by,sha256,{consumer,record:artifact.digest});if(source)return source;}
      if(runId){const generated=await artifacts.sourceForRun(by,sha256,runId,{consumer});if(generated)return generated;}
    }
    return this.spaceSource(by,sha256,runId,consumer);
  }
  /** Space authorization alone, for exact-reference scope checks; never falls back to an unrelated capture. */
  async spaceSource(by: Principal, sha256: string, runId?: string,consumer:import('../../contracts/generated/vocabulary.ts').ProducerKind='model',capture?:string): Promise<ArtifactSource | null> {
    const records = await this.#records<z.infer<typeof SpaceSourceBody>>('knowledge.space.source_hash',sha256,'knowledge_space_source');
    for (const record of records) {
      const body = SpaceSourceBody.parse(record.body);
      if(capture&&body.artifact!==capture)continue;
      if (body.sync_private&&by.id!==body.space||!(await this.mayRead(by, body.space, body.path)))
        continue;
      let owner = await this.#ctx.records.principals.get(body.space === 'team' ? body.by : body.space);
      if (body.space === 'team' && (!owner || owner.disabled))
        owner = (await this.#ctx.records.principals.list?.() ?? []).find(user => !user.disabled && user.role === 'admin') ?? null;
      if (!owner || owner.disabled)
        continue;
      if (runId) {
        const run = (await this.#ctx.records.store.find<any>({ key: 'runs.id', value: runId, kind: 'run', limit: 1 })).items[0];
        const locks = run?.body.knowledge_spaces;
        if (!locks)
          continue;
        const version = body.space === 'team' ? await this.version(locks.team) : body.space === locks.owner ? (locks.personal?await this.version(locks.personal):null) : await this.current(body.space);
        if (!version || !version.body.sources.includes(record.digest) || !(await this.runAllows(by, version.root, body.path, runId)))
          continue;
      }
      const source=await this.#ctx.records.artifacts.source(owner, sha256, { record: body.artifact, consumer });
      if(!await this.mayRead(by,body.space,body.path))continue;
      return source;
    }
    return null;
  }
  async personalGround(by:Principal,reference:string,artifact?:string):Promise<boolean>{
    let ref;try{ref=parseReference(reference);}catch{return false;}
    if(ref.scheme==='tree'){const version=await this.version(ref.root);return !!version&&version.body.space!=='team'&&await this.mayRead(by,version.body.space,ref.path);}
    if(ref.scheme!=='src')return false;
    const source=artifact?null:await this.source(by,ref.sha256);if(!artifact&&!source)return false;
    const records=await this.#ctx.records.store.findMany<z.infer<typeof SpaceSourceBody>>({key:'knowledge.space.source_hash',values:[ref.sha256],kind:'knowledge_space_source'});
    return records.some(record=>record.body.space!=='team'&&record.body.artifact===(artifact??source?.artifact.digest));
  }
  /** Space authorization alone, for exact-reference scope checks; never falls back to an unrelated capture. */
  async mayReadSource(by: Principal, sha256: string, runId?: string,consumer:import('../../contracts/generated/vocabulary.ts').ProducerKind='model',capture?:string): Promise<boolean> {
    const records = await this.#records<z.infer<typeof SpaceSourceBody>>('knowledge.space.source_hash',sha256,'knowledge_space_source');
    for (const record of records) {
      const body = SpaceSourceBody.parse(record.body);
      if(capture&&body.artifact!==capture)continue;
      if (!(await this.mayRead(by, body.space, body.path)))
        continue;
      let owner = await this.#ctx.records.principals.get(body.space === 'team' ? body.by : body.space);
      if (body.space === 'team' && (!owner || owner.disabled))
        owner = (await this.#ctx.records.principals.list?.() ?? []).find(user => !user.disabled && user.role === 'admin') ?? null;
      if (!owner || owner.disabled)
        continue;
      if (runId) {
        const run = (await this.#ctx.records.store.find<any>({ key: 'runs.id', value: runId, kind: 'run', limit: 1 })).items[0];
        const locks = run?.body.knowledge_spaces;
        if (!locks)
          continue;
        const version = body.space === 'team' ? await this.version(locks.team) : body.space === locks.owner ? (locks.personal?await this.version(locks.personal):null) : await this.current(body.space);
        if (!version || !version.body.sources.includes(record.digest) || !(await this.runAllows(by, version.root, body.path, runId)))
          continue;
      }
      const source=await this.#ctx.records.store.get<import('../records/api.ts').SourceArtifactBody>(body.artifact);if(source?.kind==='source_artifact'&&source.body.sha256===sha256&&await this.#ctx.records.artifacts.canRead(owner,source))return true;
    }
    return false;
  }
  async hasSource(sha256: string): Promise<boolean> { return (await this.#ctx.records.store.find({ key: 'knowledge.space.source_hash', value: sha256, kind: 'knowledge_space_source', limit: 1 })).items.length > 0; }
  treeReader(): TreeReader {
    const principal = async (reader: ReaderIdentity) => reader.user ? this.#ctx.records.principals.get(reader.user) : null;
    return {
      hasRoot: async (root, reader) => {
        const by = await principal(reader);
        if (!by)
          return false;
        const version = await this.version(root);
        return version ? (await this.paths(by, version.body.space)).length > 0 : this.#productTree.hasRoot?.(root, reader) ?? false;
      },
      read: async (root, path, entry, reader): Promise<TreeRead | null> => {
        const version = await this.version(root);
        if (!version)
          return this.#productTree.read(root, path, entry, reader);
        const by = await principal(reader);
        if (!by)
          return null;
        if (!(await this.runAllows(by, root, path, reader.run)))
          return null;
        const mount = version.body.products.find(p => withinSpacePath(path, p.path));
        if (mount) {
          if (!(await this.#ctx.packs.readableProducts(by)).has(mount.product))
            return null;
          return this.#productTree.read(mount.root, path.slice(mount.path.length) || '/', entry, reader);
        }
        if (entry) {
          const found = await this.entry(by, root, path, entry);
          return found ? { text: found.body.content.statement, mediaType: 'text/plain', readTier: 'model_readable', data: found.body.content.data as any, grounds: found.body.grounds.map(g => g.reference), validity: { status: found.row.status,grounds_withdrawn:found.grounds_withdrawn,...(found.grounds_withdrawn_hidden_count?{grounds_withdrawn_hidden_count:found.grounds_withdrawn_hidden_count}:{}) } } : null;
        }
        const page = await this.getNodes({ root, paths: [path], depth: 0 }, by);
        return page?.nodes.length ? { text: canonicalize(page.nodes[0]), mediaType: 'application/json', readTier: 'model_readable' } : null;
      },
      readEntry: (entry, reader) => this.#productTree.readEntry(entry, reader),
      withheld: async (root, path, reader) => {
        const version = await this.version(root), by = await principal(reader);
        if (!version || !by)
          return null;
        // Of another account's space nothing is said, not of an entry that he keeps to himself in a folder he shares either.
        if (version.body.space !== 'team' && version.body.space !== by.id || !(await this.runAllows(by, root, path, reader.run)))
          return { what: '', exists: null };
        const missed = await this.#missedIn(version, path, by, ['/'], await this.#readableLines(version, by));
        return missed?.code === 'SOURCE_NOT_PERMITTED' ? { what: `知识路径 ${missed.level}`, exists: true } : null;
      },
    };
  }
}
