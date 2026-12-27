import {guardedRecords} from './grounds.ts';
// Exact values (T04): every reference a submission cites must resolve for this reader inside the run's scope (the sources
// bound to the run, the locked root and the Hub records bound as inputs, T04 R[4]); every quotation must be verbatim in the
// fragment its reference resolves to; every command resolves against the locked catalogs or, taken verbatim from a bound
// source, as a quotation of it (T04 R[5]). A value that does not resolve keeps the whole submission from being accepted
// (T03 R[3]); a statement the catalog contradicts is not an unresolved value but a fact the checks judge.
import { CORE_VIOLATION_CODES,type ProtocolCode } from '../../../contracts/generated/protocol.ts';
import { labelOf } from '../../../contracts/generated/vocabulary.ts';
import type { ProducerKind, Resolution, SourceRole } from '../../../contracts/generated/vocabulary.ts';
import type { ValueResolution } from '../../../contracts/src/claim.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import type { TreeRootBody } from '../../../contracts/src/knowledge.ts';
import { IndexView } from '../../../contracts/src/views.ts';
import { KnowledgeStructureSchema } from '../../../contracts/src/feeding.ts';
import { SlotClaim, type ResolvedEvidence } from '../../../contracts/src/pack.ts';
import type { ItemProjection, RunRecord } from '../../../contracts/src/run.ts';
import type { CriterionChange, Submission } from '../../../contracts/src/submission.ts';
import type { LateInputRow } from '../../../contracts/src/validation.ts';
import { canonicalize, ordinaryUploaderOf, sha256Hex, type ArtifactSource, type Principal } from '../../records/api.ts';
import type { LoadedWorkflow } from '../../ports.ts';
import {
  ReferenceSyntaxError,
  ParseError,
  UNAVAILABLE_MESSAGE,
  candidatesFrom,
  findQuote,
  formatReference,
  locateQuote,
  parseReference,
  quoteMatches,
  recognizeAsync,
  parserCacheKey,
  prefetchReferences,
  resolveReference,
  sandboxReadDiagnostic,
  withRange,
  type ParseOptions,
  type Parser,
  type QuoteCandidate,
  type ReaderIdentity,
  type Reference,
  type Resolved,
  type TreeReference,
} from '../../refs/api.ts';
import { SandboxError, type CatalogView } from '../../rules/api.ts';
import { parseExternal } from '../../connectors/api.ts';
import { COMPONENTS, declarationGroundsRefusal } from '../../knowledge/api.ts';
import { ENGINE_COMPONENT, RECORD_PARSE_LIMITS, type EngineContext } from './deps.ts';
import { attemptEvidence } from './retry-evidence.ts';
import { HubReadFailure, retryRead } from './retry-read.ts';
import { describe, protocolError } from './errors.ts';
import { principalOf, recordCopyParse, sourceReader } from './readers.ts';
import { resultsOf } from './store.ts';
import { isObject, pointerOf, valueAt } from './util.ts';

/** What a run may cite: its bound sources by digest, the records bound as inputs, the locked root and its catalogs. */
export interface RunScope {
  reader: ReaderIdentity;
  sources: ReadonlyMap<string, SourceRole>;
  records: ReadonlyMap<string, SourceRole | null>;
  /** Feeding claims named by a Hub-generated index bound to this run; validity is checked on actual use. */
  indexedFeedingRecords?: ReadonlySet<string>;
  feedingOffset?: number;
  /** The judged source: the sources and records bound through the workflow's subject slot (where a statement's location lies). */
  subject: { shas: ReadonlySet<string>; records: ReadonlySet<string> };
  root: string | null;
  rootVersion?: string | null;
  unversionedRoot?: string | null;
  compositions?: string[];
  catalogs: readonly CatalogView[];
  /** Quotation candidates of every bound source the consumer may read, parsed on first use. */
  candidates(): Promise<QuoteCandidate[]>;
  /** The sources that candidates() has nothing of, as no text of them can be read here: what is not found may stand in one of them. */
  unread(): Promise<string[]>;
}

/** Bytes a Hub record reference binds as a source (B03 R[4]): the canonical JSON of the record, or of the value its pointer names. */
export function recordBytes(record: { kind: string; schema: string; provenance: string; created_at: string; body: unknown }, pointer: string | undefined): Uint8Array | null {
  const value = pointer === undefined ? { kind: record.kind, schema: record.schema, provenance: record.provenance, created_at: record.created_at, body: record.body } : valueAt(record.body, pointer);
  if (value === undefined) return null;
  return new TextEncoder().encode(canonicalize(value));
}

/** What a quotation is looked for in, read once for a scope: the candidates of each source, and the sources without any (RunScope). */
function quoteSources(ctx: EngineContext, sources: ReadonlyMap<string, SourceRole>, read: (sha256: string) => Promise<ArtifactSource | null>, limits: (sha256: string) => ParseOptions = () => ({})): Pick<RunScope, 'candidates' | 'unread'> {
  let texts: Promise<{ candidates: QuoteCandidate[]; unread: string[] }> | undefined;
  const load = () => (texts ??= (async () => {
    const candidates: QuoteCandidate[] = [], unread: string[] = [];
    for (const [sha, role] of sources) {
      const source = await read(sha);
      if (source === null || source.bytes === null) { unread.push(sha); continue; }
      const key = (parser: Parser) => `${sha}\0${parserCacheKey(parser)}\0${source.mediaType}`;
      const cached = ctx.parsers.forMediaType(source.mediaType).map((parser) => ({ parser, document: ctx.documents.get(key(parser)) })).find((row) => row.document !== undefined);
      const found = cached ?? await recognizeAsync(ctx.parsers, source.bytes, source.mediaType, limits(sha));
      if (found?.document) ctx.documents.set(key(found.parser), found.document);
      if (found === null || found.document === undefined) { unread.push(sha); continue; }
      for (const candidate of await candidatesFrom(found.document, sha, { role })) candidates.push(candidate);
    }
    return { candidates, unread };
  })());
  return { candidates: async () => (await load()).candidates, unread: async () => (await load()).unread };
}

/** The catalogs that a run of this workflow loads whole. One that its checks select from is read by them alone, and in part. */
export function loadedCatalogs(workflow: LoadedWorkflow): Set<string> {
  const selective = new Set(workflow.checks.filter((c) => c.catalog_select).map((c) => c.catalog));
  return new Set([...workflow.workflow.product.catalogs.filter((id) => !selective.has(id)), ...workflow.checks.flatMap((c) => (c.catalog && !c.catalog_select ? [c.catalog] : []))]);
}

/** The scope of a run for one reader. `consumer` decides what text a reader is given (functions for the boundary, model for previews). */
export async function buildScope(ctx: EngineContext, run: RunRecord, workflow: LoadedWorkflow, reader: Principal, consumer: Extract<ProducerKind, 'function' | 'model'>, attempts: Array<Record<string, unknown>> = [], late?: readonly LateInputRow[]): Promise<RunScope> {
  const { store, artifacts } = ctx.deps.records;
  const readScope = async <T>(reference: string, read: () => Promise<T>): Promise<T> => {
    try {
      return await retryRead(read, () => null, attempt => {
        if (attempt.retry || attempt.attempt > 1) attempts.push(attemptEvidence('read', ENGINE_COMPONENT, attempt, {reference}));
      });
    } catch (error) {
      ctx.log({traceId:null,run:run.run,what:'exact scope read',detail:describe(error)});
      if (consumer === 'function') throw new HubReadFailure(reference, 'check_error', attempts);
      throw error;
    }
  };
  const sources = new Map<string, SourceRole>();
  const records = new Map<string, SourceRole | null>();
  const indexedFeedingRecords = new Set<string>();
  const subject = { shas: new Set<string>(), records: new Set<string>() };
  /** The sources that are copies of records this run binds: parsed with the limits of a record, not of an uploaded file. */
  const recordCopies = new Set<string>();
  for (const binding of run.sources) {
    let ref: Reference;
    try {
      ref = parseReference(binding.reference);
    } catch {
      continue;
    }
    const judged = binding.slot !== undefined && binding.slot === workflow.workflow.subject;
    if (ref.scheme === 'src') {
      if (!sources.has(ref.sha256)) sources.set(ref.sha256, binding.role);
      if (judged) subject.shas.add(ref.sha256);
    } else if (ref.scheme === 'rec') {
      records.set(ref.record, binding.role);
      if (judged) subject.records.add(ref.record);
      const record = await readScope(binding.reference, () => store.get(ref.record));
      const bytes = record === null ? null : recordBytes(record, ref.pointer);
      if (bytes !== null) {
        const sha = sha256Hex(bytes);
        sources.set(sha, binding.role);
        recordCopies.add(sha);
        if (judged) subject.shas.add(sha);
      }
    }
  }
  if(run.feeding_offset&&run.root&&run.product&&ctx.deps.knowledge.feeding){
    for(const binding of run.sources){
      const external=typeof binding.external==='string'?parseExternal(binding.external):null;
      if(external?.system!=='knowledge'||external.type!=='index'||!binding.artifact)continue;
      let ref:Reference;try{ref=parseReference(binding.reference);}catch{continue;}if(ref.scheme!=='src')continue;
      const source=await readScope(binding.reference,async()=>await artifacts.source(reader,ref.sha256,{consumer,record:binding.artifact!})??await artifacts.sourceForRun(reader,ref.sha256,run.run,{consumer,record:binding.artifact!}));
      if(!source?.bytes||!('generated'in source.artifact.body.origin)||source.artifact.body.origin.generated.generator!==COMPONENTS.views)continue;
      let raw:unknown;try{raw=JSON.parse(new TextDecoder().decode(source.bytes));}catch{continue;}
      const parsed=IndexView.safeParse(raw);if(!parsed.success||parsed.data.kind!=='case'||parsed.data.product!==run.product||parsed.data.build.root!==run.root)continue;
      const listed=new Set(Object.values(parsed.data.keys).flat());
      for(const [digest,entry] of Object.entries(parsed.data.entries))if(listed.has(digest)&&entry.entry===digest&&entry.reference===`rec:${digest}`&&!records.has(digest)){records.set(digest,binding.role);indexedFeedingRecords.add(digest);}
    }
  }
  // A projection may place items in another slot than the subject (FragmentRef.slot): their sources are judged too.
  for (const item of run.items) {
    try {
      const ref = parseReference(item.location);
      if (ref.scheme === 'src') subject.shas.add(ref.sha256);
    } catch {
      // the run record was checked when it was stored
    }
  }
  if (run.predecessor !== undefined) for (const result of await readScope(`run:${run.predecessor}`, () => resultsOf(store, run.predecessor!))) if (!records.has(result.digest)) records.set(result.digest, null);
  for (const row of late ?? []) {
    if (row.reference === undefined) continue;
    const digest = row.reference.slice('rec:'.length);
    if (!records.has(digest)) records.set(digest, workflow.workflow.inputs.find((slot) => slot.slot === row.slot)?.role ?? null);
  }
  const catalogs: CatalogView[] = [];
  if (run.root !== undefined) {
    for (const id of loadedCatalogs(workflow)) {
      const view = await readScope(`tree:${run.root}/${id}`, () => ctx.deps.knowledge.catalog(run.root!, id));
      if (view !== null) catalogs.push(view);
    }
  }
  const identity: ReaderIdentity = { user: reader.id, role: reader.role, run: run.run };
  return {
    reader: identity,
    sources,
    records,
    indexedFeedingRecords,
    ...(run.feeding_offset?{feedingOffset:run.feeding_offset.offset}:{}),
    subject,
    root: run.root ?? null,
    unversionedRoot: run.unversioned_root ?? null,
    compositions: run.target_basis.flatMap(c => { const d=c.statement.data; return d && [run.root,run.unversioned_root].includes(d.root as string) && typeof d.composition === 'string' ? [d.composition] : []; }),
    catalogs,
    ...quoteSources(ctx, sources, (sha) => readScope(`src:${sha}`, async () => ctx.deps.knowledge.spaces ? ctx.deps.knowledge.spaces.source(reader, sha, identity.run, consumer) : artifacts.source(reader, sha, { consumer })), (sha) => (recordCopies.has(sha) ? RECORD_PARSE_LIMITS : {})),
  };
}

/** The scope of a standalone knowledge root for one reader. */
export async function buildRootScope(ctx: EngineContext, root: string, reader: Principal, consumer: Extract<ProducerKind, 'function' | 'model'>, attempts: Array<Record<string, unknown>> = []): Promise<RunScope> {
  const { store, artifacts } = ctx.deps.records;
  const readScope = async <T>(reference: string, read: () => Promise<T>): Promise<T> => {
    try {
      return await retryRead(read, () => null, (attempt) => {
        if (attempt.retry || attempt.attempt > 1) attempts.push(attemptEvidence('read', ENGINE_COMPONENT, attempt, { reference }));
      });
    } catch (error) {
      ctx.log({ traceId: null, run: null, what: 'exact root scope read', detail: describe(error) });
      if (consumer === 'function') throw new HubReadFailure(reference, 'check_error', attempts);
      throw error;
    }
  };

  const sources = new Map<string, SourceRole>();
  const records = new Map<string, SourceRole | null>();
  const subject = { shas: new Set<string>(), records: new Set<string>() };
  const catalogs: CatalogView[] = [];

  const rootInfos = await readScope(`root:${root}`, () => ctx.deps.knowledge.rootInfo(root));
  const compositions = [...new Set(rootInfos.map((i) => i.composition))];
  const firstBuild = rootInfos.find((i) => i.build !== null)?.build ?? null;
  const rootVersion = firstBuild ? (firstBuild.name || firstBuild.line || null) : null;
  const spaces=ctx.deps.knowledge.spaces;
  if(spaces)for(const hash of await spaces.basisSources(reader,root))sources.set(hash,'expected');

  for (const info of rootInfos) {
    const compDigest = info.composition;
    if (info.product !== undefined && !(await ctx.deps.packs.readableProducts(reader)).has(info.product)) continue;

    const productHandle = (await ctx.deps.packs.productById(info.product) ?? await ctx.deps.packs.productByName(info.product));
    const catalogIds = new Set<string>();
    for (const cat of productHandle?.product.catalogs ?? []) catalogIds.add(cat.id);
    catalogIds.add('commands@1');

    for (const catId of catalogIds) {
      const view = await readScope(`tree:${root}/${catId}`, () => ctx.deps.knowledge.catalog(root, catId));
      if (view !== null && !catalogs.some((c) => c.reference === view.reference)) catalogs.push(view);
    }

    const record = await readScope(`rec:${compDigest}`, () => store.get(compDigest));
    if (record === null) continue;
    const body = record.body as TreeRootBody;

    for (const cat of body.catalogs ?? []) {
      const view = await readScope(`tree:${root}/${cat.id}`, () => ctx.deps.knowledge.catalog(root, cat.id));
      if (view !== null && !catalogs.some((c) => c.reference === view.reference)) catalogs.push(view);
    }

    const sourcesList = [...(body.sources ?? [])];
    if (body.parts?.sources !== undefined) {
      for (const ref of body.parts.sources) {
        const partRecord = await readScope(`part:${ref.record}`, () => store.get(ref.record));
        if (partRecord !== null && Array.isArray((partRecord.body as { rows?: unknown[] })?.rows)) {
          sourcesList.push(...((partRecord.body as { rows: typeof sourcesList }).rows));
        }
      }
    }
    for (const src of sourcesList) {
      if (!sources.has(src.sha256)) sources.set(src.sha256, 'expected');
    }
  }

  if (ctx.deps.knowledge.rootSources !== undefined) {
    try {
      const directSources = await readScope(`sources:${root}`, () => ctx.deps.knowledge.rootSources!(root));
      for (const src of directSources) {
        if (!sources.has(src.sha256)) sources.set(src.sha256, 'expected');
      }
    } catch {
      // non-fatal
    }
  }

  const identity: ReaderIdentity = { user: reader.id, role: reader.role };
  return {
    reader: identity,
    sources,
    records,
    subject,
    root,
    rootVersion,
    unversionedRoot: null,
    compositions,
    catalogs,
    ...quoteSources(ctx, sources, (sha) => readScope(`src:${sha}`, async () => ctx.deps.knowledge.spaces ? ctx.deps.knowledge.spaces.source(reader, sha, identity.run, consumer) : artifacts.source(reader, sha, { consumer }))),
  };
}

export interface ResolvedValue {
  /** W10: all tree provenance fragments resolve to src bindings explicitly marked expected. */
  expectedSourceBound?: boolean;
  /** Canonical reference (the parser's canonical selector for src fragments). */
  reference: string;
  text: string | null;
  role: SourceRole | null;
  /** The digest the reference is rooted in: source bytes, tree root or record. */
  digest: string;
  /** ResolvedEvidence.source: the stored source the reference resolves into. */
  source: string | null;
  /**
   * B03 R[10]: what was read is the whole node at the path of the reference in a root this scope locked, because the reference
   * names another root and the entry it names is not at that path here. This is what is wrong with the reference as written, and
   * what is answered when the quotation is not in the node either.
   */
  asWritten?: string;
}

export type ValueOutcome = { ok: true; value: ResolvedValue } | { ok: false; message: string; code?: ProtocolCode; fix?: string; retryable?: boolean; /** The reference leads back to itself. */ circular?: true };

export interface Resolver {
  /**
   * Resolves inside the run scope; `scoped: false` only for the predecessor's statements a carry-over brings along.
   * `quoted`: the reference is the place of a quotation, whose words the caller looks for in what is read (B03 R[10]).
   * `sameRoot`: a tree reference is taken only in the root it names (the contribution layer, K03 R[5]).
   */
  resolve(reference: string, options?: { scoped?: boolean; grounds?: boolean; quoted?: boolean; sameRoot?: boolean }): Promise<ValueOutcome>;
  /** Loads every selector of one submission's sources before the per-quote checks. */
  prefetch(references: readonly string[], options?: { scoped?: boolean }): Promise<void>;
}

export function scopeProblem(ref: Reference, scope: RunScope): string | null {
  const isRun = scope.reader.run !== undefined;
  switch (ref.scheme) {
    case 'src':
      return scope.sources.has(ref.sha256)
        ? null
        : isRun
          ? '引用的源文件没有绑定到本次运行'
          : '引用的源文件不是指定知识根的组成来源';
    case 'tree':
      return [scope.root, scope.unversionedRoot].includes(ref.root)
        ? null
        : isRun
          ? '引用的知识树根不是本次运行锁定的根'
          : '引用的知识树根不是指定的根';
    case 'rec':
      return scope.records.has(ref.record)
        ? null
        : isRun
          ? '引用的 Hub 记录没有绑定到本次运行'
          : 'rec: 引用和回注层条目需要运行锁定的喂入层序列';
    case 'entry':
      return '知识条目不能单独引用，请写它的知识树地址 tree:<根>/<路径>@<条目>';
  }
}

/**
 * Where a tree reference is read when the root it names is not one this scope locked (B03 R[10]): in the roots the scope did lock,
 * at the same path. A node of the tree is addressed by its path in every root of a version line (K03 R[5]), and the root written
 * in a reference is the tree its writer read: a run that locked the root of a later revision takes what was read in the root before.
 *
 * First the entry the reference names, where it stands at that path: an entry is its content, named by its digest, so it is the
 * same there. Then, for the place of a quotation (`whole`), the node at that path as it is: the caller looks for the quoted words
 * in what the locked tree holds there, which is what a quotation is checked for, and an entry made again from a source file that
 * changed elsewhere has another digest and the same words.
 */
export function lockedAddresses(ref: TreeReference, scope: Pick<RunScope, 'root' | 'unversionedRoot'>, whole = false): TreeReference[] {
  const roots = [...new Set([scope.root, scope.unversionedRoot ?? null])].filter((root): root is string => root !== null && root !== ref.root);
  const { entry, ...node } = ref;
  return [...(entry === undefined ? [] : roots.map((root) => ({ ...ref, root }))), ...(whole ? roots.map((root) => ({ ...node, root })) : [])];
}

export function createResolver(ctx: EngineContext, scope: RunScope, consumer: Extract<ProducerKind, 'function' | 'model'>, attempts: Array<Record<string, unknown>> = []): Resolver {
  const { store, artifacts } = ctx.deps.records;
  const cache = new Map<string, Promise<ValueOutcome>>();
  const resolving = new Set<string>();
  /** B02 R[3]: an upload of the submitter's own that no run binds is read by its uploader alone, so the sentence says that and how to bind it. */
  const ownUploadProblem = async (ref: Reference): Promise<string | null> =>
    ref.scheme === 'src' && scope.reader.run !== undefined && scope.reader.user !== undefined && (await artifacts.records(ref.sha256)).some((record) => ordinaryUploaderOf(record) === scope.reader.user)
      ? '引用的上传没有绑定到本次运行，只有上传的人读得到；要引用它，先用 start_run 开一个新的运行，把它绑定为输入'
      : null;
  // Documents may be evicted between groups. Retain only bounded successful
  // reference results; source access is checked against the current request's permission snapshot.
  const prepared = new Map<string, { result: Extract<ValueOutcome,{ok:true}>; tier:string }>();
  let preparedBytes=0;
  const preparedLimit=64*1024*1024;
  let aborted:HubReadFailure|undefined;
  // Reading is an authorization decision, not immutable document content: recheck it on every use.
  const legacySources = sourceReader(artifacts, consumer);
  const spaces=ctx.deps.knowledge.spaces;
  const sources:typeof legacySources={exists:legacySources.exists,read:async(hash,reader)=>{const by={id:reader.user!,role:reader.role,name:''};const source=spaces?await spaces.source(by,hash,reader.run,consumer):await legacySources.read(hash,reader);if(source)return consumer==='model'&&source.bytes===null&&source.readTier!=='retain_only'?null:{...source,...recordCopyParse(source)};return await ctx.deps.personalPacks?.source(by,hash,reader.run)??null;}};
  const context = {
    reader: scope.reader,
    parsers: ctx.parsers,
    sources,
    trees: ctx.deps.knowledge.treeReader({ compositions: scope.compositions }),
    records: guardedRecords(ctx),
    consumer,
    documents: ctx.documents,
    onDiagnostic: (diagnostic: {reference:string;message:string}) => ctx.log({traceId:null,run:scope.reader.run ?? null,what:'exact source',detail:`${diagnostic.reference}: ${diagnostic.message}`}),
  } as const;
  const run = async (reference: string, scoped: boolean, grounds: boolean, onResolved?: (result: Resolved) => void, quoted = false, sameRoot = false): Promise<ValueOutcome> => {
    let ref: Reference;
    let canonical: string;
    try {
      ref = parseReference(reference);
      canonical = formatReference(ref);
    } catch (error) {
      if (error instanceof ReferenceSyntaxError) return { ok: false, code:'REFERENCE_UNRESOLVED', message: `引用格式不对：${error.message}` };
      throw error;
    }
    if (ref.scheme !== 'src' && resolving.has(canonical)) {
      return { ok: false, message: `成环的引用：${canonical}`, circular: true };
    }
    // What is read below may be the same path of a root this run locked (B03 R[10]); what is being resolved stays the reference as written.
    const written = canonical;
    if (ref.scheme !== 'src') resolving.add(written);
    try {
      /** The places a tree reference to a root this scope did not lock is read at instead, and what is answered when the entry is at none of them. */
      let elsewhere: { addresses: TreeReference[]; problem: string } | null = null;
      if (scoped) {
        const spaceRoot=ref.scheme==='tree'&&spaces?await spaces.version(ref.root):null;
        let problem = scopeProblem(ref, scope);
        if(spaceRoot&&scope.reader.run&&ref.scheme==='tree')problem=await spaces!.runAllows({id:scope.reader.user!,role:scope.reader.role,name:''},ref.root,ref.path,scope.reader.run)?null:(scopeProblem(ref,scope)??'引用的知识树根不是本次运行锁定的根');
        if(ref.scheme==='src'&&spaces&&scope.reader.run&&await spaces.spaceSource({id:scope.reader.user!,role:scope.reader.role,name:''},ref.sha256,scope.reader.run))problem=null;
        if(problem!==null&&ref.scheme==='src'&&scope.reader.run&&await ctx.deps.personalPacks?.source({id:scope.reader.user!,role:scope.reader.role,name:''},ref.sha256,scope.reader.run))problem=null;
        // A run only (a reading against a named root keeps to that root), and no root of a knowledge space: those have runAllows.
        if (problem !== null && ref.scheme === 'tree' && !sameRoot && !spaceRoot && scope.reader.run !== undefined) {
          const addresses = lockedAddresses(ref, scope, quoted);
          if (addresses.length > 0) { elsewhere = { addresses, problem }; problem = null; }
        }
        if (problem !== null) return { ok: false, code:'REFERENCE_UNRESOLVED', message: await ownUploadProblem(ref) ?? problem };
        if(ref.scheme==='rec'&&scope.indexedFeedingRecords?.has(ref.record)){
          const position=await store.position?.(ref.record),feeding=ctx.deps.knowledge.feeding;
          if(position===undefined||position===null||scope.feedingOffset===undefined||position>scope.feedingOffset||!feeding)return {ok:false,code:'REFERENCE_UNRESOLVED',message:'喂入记录不在本次运行冻结的序号内；重新绑定当前索引后开新运行'};
          const stored=await store.get<unknown>(ref.record),body=stored?.body;
          const data=isObject(body)&&isObject(body.statement)&&isObject(body.statement.data)?body.statement.data.feeding:undefined;
          const parsed=KnowledgeStructureSchema.safeParse(data),warrant=isObject(body)&&isObject(body.warrant)?body.warrant:null;
          const state=await feeding.recordState(ref.record,principalOf(scope.reader));
          if(!stored||stored.kind!=='claim'||stored.provenance!=='projected'||warrant?.producer!=='function'||!parsed.success||parsed.data.schema!=='fed-case@1'||parsed.data.root!==scope.root||state?.validity!=='valid')return {ok:false,code:'REFERENCE_UNRESOLVED',message:'索引中的喂入用例不是当前可读、有效的同根投影；检查来源和撤回状态后重读索引'};
        }
      } else if (ref.scheme === 'entry') return { ok: false, message: scopeProblem(ref, scope) ?? '' };
      /** One read of a reference: what it resolved to, or the answer of a read that could not be made. */
      const read = async (at: Reference, named: string): Promise<Awaited<ReturnType<typeof resolveReference>> | Extract<ValueOutcome, { ok: false }>> => {
        try {
          return await retryRead(() => resolveReference(at, context), result => !result.resolved
            && result.reason !== undefined ? { reason: result.reason, retry: true } : null,
            attempt => { if (attempt.retry || attempt.attempt > 1) attempts.push(attemptEvidence('read', ENGINE_COMPONENT, attempt, {reference:named})); });
        } catch (error) {
          // A sandbox failure can carry plugin-controlled output and paths in its details.
          ctx.log({ traceId: null, run: scope.reader.run ?? null, what: 'exact source', detail: error instanceof SandboxError ? sandboxReadDiagnostic(error).admin : error instanceof ParseError ? `skill 包解析失败：${error.code}` : describe(error) });
          if (consumer === 'function') throw new HubReadFailure(named, 'check_error', attempts);
          if (error instanceof SandboxError) { const diagnostic=sandboxReadDiagnostic(error); return { ok: false, code: 'SOURCE_RETRYABLE', retryable: true, message: diagnostic.message, fix: error.detail.limit==='document_cache_bytes' ? diagnostic.fix : `${diagnostic.fix}；恢复后重新解析该引用` }; }
          if (error instanceof ParseError) return { ok: false, code: 'SOURCE_RETRYABLE', retryable: true, message: '来源片段暂时未验证：skill 包解析未完成', fix: '管理员检查 skill 包和原件格式，修正后重新解析该引用' };
          return { ok: false, message: `引用解析不出（${UNAVAILABLE_MESSAGE}）` };
        }
      };
      let result: Awaited<ReturnType<typeof resolveReference>> | undefined, asWritten: string | undefined;
      if (elsewhere === null) {
        const got = await read(ref, canonical);
        if ('ok' in got) return got;
        result = got;
      } else {
        // The same path in the roots this scope locked (lockedAddresses): the reference is the one of the first of them that has what
        // it names, and is read there. A place without it is passed over; a read that could not be made is the answer, as for any
        // reference of that root (unknown stays unknown). At none of them: the reference names a root that is not locked.
        for (const there of elsewhere.addresses) {
          const named = formatReference(there), got = await read(there, named);
          if ('ok' in got) return got;
          if (!got.resolved && got.code === 'REFERENCE_UNRESOLVED' && got.reason === undefined) continue;
          // The node was read in place of an entry, or of the node of another root: whether it holds the quoted words is still to be seen.
          if (there.entry === undefined) asWritten = elsewhere.problem;
          ref = there; canonical = named; result = got;
          break;
        }
        if (result === undefined) return { ok: false, code:'REFERENCE_UNRESOLVED', message: elsewhere.problem };
      }
      if (!result.resolved && result.reason !== undefined) {
        ctx.log({ traceId: null, run: scope.reader.run ?? null, what: 'exact source', detail: `bound source ${canonical}${canonical === written ? '' : ` (written as ${written})`}: ${result.reason}` });
        if (consumer === 'function') throw new HubReadFailure(canonical, result.reason, attempts);
      }
      if (!result.resolved) return { ok: false, code:result.code, message: result.code === 'SOURCE_UNAVAILABLE' ? `引用解析不出（${UNAVAILABLE_MESSAGE}）` : result.message, ...(result.circular === undefined ? {} : { circular: true as const }) };
      if (grounds) {
        const named = await declarationGroundsRefusal(ref, result.grounds, digest => store.get(digest));
        if (named) return { ok: false, message: named };
      }
      if (grounds && !result.groundable) return { ok: false, message: '这类记录不能作根据（B01 R[4]），请改引结果、动作或效果记录' };
      for (const ground of result.grounds ?? []) {
        let innerCanonical: string;
        try {
          innerCanonical = formatReference(parseReference(ground));
        } catch {
          continue;
        }
        if (resolving.has(innerCanonical)) {
          return { ok: false, message: `成环的引用：${innerCanonical}`, circular: true };
        }
      }
      onResolved?.(result);
      return { ok: true, value: { ...valueOf(result, ref, scope), ...(asWritten === undefined ? {} : { asWritten }) } };
    } finally {
      resolving.delete(written);
    }
  };
  return {
    async prefetch(references, options = {}) {
      if(aborted)throw aborted;
      const scoped=options.scoped!==false;
      const inScope = references.filter(reference => {
        try { const ref=parseReference(reference);return !scoped ? ref.scheme!=='entry' : scopeProblem(ref, scope) === null; }
        catch { return false; }
      });
      const groups=new Map<string,Map<string,{reference:string;sha:string}>>();
      for(const reference of inScope){
        const ref=parseReference(reference);if(ref.scheme!=='src'||ref.parser===undefined||ref.selector===undefined)continue;
        const canonical=formatReference(ref),key=(scoped?'s':'u')+'\0'+canonical;if(prepared.has(key))continue;
        const groupKey=ref.sha256+'\0'+ref.parser,group=groups.get(groupKey)??new Map();
        group.set(key,{reference:canonical,sha:ref.sha256});groups.set(groupKey,group);
      }
      try {
        for(const group of groups.values()){
          await retryRead(() => prefetchReferences([...group.values()].map(row=>row.reference), context), () => null, attempt => { if (attempt.retry || attempt.attempt > 1) attempts.push(attemptEvidence('read', ENGINE_COMPONENT, attempt)); });
          const additions:Array<{key:string;result:Extract<ValueOutcome,{ok:true}>;tier:string;bytes:number}>=[];
          let total=0;
          for(const [key,row] of group){
            // run checks access and byte identity before and after locate. Save that observed
            // tier; resolve() still checks it against current access before every actual use.
            let tier: Resolved['readTier'] | undefined;
            const result=await run(row.reference,scoped,false,resolved=>{tier=resolved.readTier;});
            if(!result.ok||result.value.text===null||tier===undefined)continue;
            const value=result.value;
            const bytes=512+2*(key.length+value.reference.length+(value.text?.length??0)+(value.role?.length??0)+value.digest.length+(value.source?.length??0));
            total+=bytes;if(total>preparedLimit)throw new SandboxError('SANDBOX_OUTPUT_TOO_LARGE',{limit:'document_cache_bytes'});
            additions.push({key,result,tier,bytes});
          }
          // Another prefetch can have completed the same keys while this batch
          // awaited authorization. Charge each retained result only once.
          const fresh=additions.filter(row=>!prepared.has(row.key));
          if(preparedBytes+fresh.reduce((sum,row)=>sum+row.bytes,0)>preparedLimit)throw new SandboxError('SANDBOX_OUTPUT_TOO_LARGE',{limit:'document_cache_bytes'});
          for(const row of fresh){prepared.set(row.key,{result:row.result,tier:row.tier});preparedBytes+=row.bytes;}
        }
      }
      catch (error) {
        const code = error instanceof SandboxError ? error.code : 'SOURCE_RETRYABLE';
        const cacheLimit = error instanceof SandboxError && error.detail.limit === 'document_cache_bytes';
        const diagnostic=error instanceof SandboxError?sandboxReadDiagnostic(error):null;
        ctx.log({traceId:null,run:scope.reader.run ?? null,what:'exact source',detail:diagnostic?.admin??`来源片段预取未完成：${code}`});
        aborted=new HubReadFailure(inScope[0] ?? '', 'check_error', attempts,
          cacheLimit ? `Hub 文档缓存估算超过预算，核验未完成（${code}）` : diagnostic ? `Hub 核验未完成：${diagnostic.message}` : `Hub 来源片段验证未完成（${code}）`,
          diagnostic ? `${diagnostic.fix}；恢复后原样重新提交，本次不计修复轮数` : '管理员检查 skill 包和沙箱状态，恢复后原样重新提交；本次不计修复轮数');
        throw aborted;
      }
    },
    async resolve(reference, options = {}) {
      const scoped = options.scoped !== false;
      if(aborted)throw aborted;
      // Immutable parsed documents may be cached; source access is checked in this request's scope.
      let ref:Reference|undefined;
      try{ref=parseReference(reference);}catch{/* run gives the structured syntax error */}
      if(ref?.scheme==='src'){
      try {
          const saved=prepared.get((scoped?'s':'u')+'\0'+formatReference(ref));
          if(saved){
            ctx.documents.assertActive?.();
            const checking=Promise.resolve(sources.read(ref.sha256,scope.reader));
            const read=await (ctx.documents.within?.(checking)??checking);
            if(read?.bytes&&read.readTier===saved.tier&&read.bytes.length===read.size&&sha256Hex(read.bytes)===ref.sha256)return {ok:true,value:{...saved.result.value}};
          }
      }catch{/* The ordinary path reports read errors and deadline exhaustion. */}
      return run(reference, scoped, options.grounds === true);
      }
      // Only a tree reference is read differently as the place of a quotation, or when it is kept to its own root.
      const quoted = options.quoted === true && ref?.scheme === 'tree', sameRoot = options.sameRoot === true && ref?.scheme === 'tree';
      if(ref?.scheme==='tree'&&spaces&&await spaces.version(ref.root))return run(reference,scoped,options.grounds===true,undefined,quoted,sameRoot);
      const key = `${scoped ? 's' : 'u'}${options.grounds ? 'g' : 't'}${quoted ? 'q' : ''}${sameRoot ? 'r' : ''}\u0000${reference}`;
      let found = cache.get(key);
      if (!found) cache.set(key, (found = run(reference, scoped, options.grounds === true, undefined, quoted, sameRoot)));
      return found;
    },
  };
}

function valueOf(result: Resolved, ref: Reference, scope: RunScope): ResolvedValue {
  switch (ref.scheme) {
    case 'src':
      return { reference: result.reference, text: result.text, role: scope.sources.get(ref.sha256) ?? null, digest: ref.sha256, source: ref.sha256 };
    case 'tree': {
      const originals = result.grounds.map(parseReference);
      const sources = originals.flatMap(origin => origin.scheme === 'src' ? [origin.sha256] : []);
      const expectedSourceBound = originals.length > 0 && originals.every(origin => origin.scheme === 'src' && scope.sources.get(origin.sha256) === 'expected');
      return { reference: result.reference, text: result.text, role: 'expected', digest: ref.root, source: sources[0] ?? null, expectedSourceBound };
    }
    case 'rec':
      return { reference: result.reference, text: result.text, role: scope.records.get(ref.record) ?? null, digest: ref.record, source: ref.record };
    case 'entry':
      return { reference: result.reference, text: result.text, role: 'expected', digest: ref.entry, source: null };
  }
}

/** A src fragment narrowed to where the quotation sits in it; other references as they are. */
export function pinned(reference: string, text: string, quote: string): string {
  try {
    const ref = parseReference(reference);
    if (ref.scheme !== 'src' || ref.selector === undefined || ref.range !== undefined) return reference;
    const at = locateQuote(text, quote);
    return at === null ? reference : withRange(reference, [at.from, at.to]);
  } catch {
    return reference;
  }
}

// ---------------------------------------------------------------- commands

export interface CommandResolution {
  resolution: Resolution;
  references: string[];
  /** Command heads the text could mean, when it is ambiguous. */
  options: string[];
}

/** A place a command phrase may be quoted from: the item's own fragment and the claim's quotations. */
export interface QuotePlace {
  reference: string;
  text: string;
}

/**
 * T04 DEF and R[5]: a command taken verbatim from a bound source resolves as a quotation of it (the item's own fragment and
 * the statement's quotations first, then every bound source); the longest catalog head names it (its arguments are judged
 * later by the catalog check); a catalog menu of several heads found in no bound source is ambiguous; a text found nowhere
 * is unresolved.
 */
export async function resolveCommand(scope: RunScope, text: string, places: readonly QuotePlace[], how: { search?: boolean } = {}): Promise<CommandResolution> {
  const words = text.normalize('NFC').trim().split(/\s+/u).filter(Boolean);
  const references: string[] = [];
  const options: string[] = [];
  for (const place of places) {
    if (quoteMatches(place.text, text)) {
      references.push(pinned(place.reference, place.text, text));
      break;
    }
  }
  for (const catalog of scope.catalogs) {
    if (words.length === 0) break;
    const match = catalog.lookup(words);
    if (match) {
      references.unshift(match.entry.reference);
      break;
    }
    const heads = catalog.heads(words, { limit: 11 });
    if (heads.length === 1) {
      const entry = catalog.get(heads[0]);
      if (entry) {
        references.unshift(entry.reference);
        break;
      }
    } else if (heads.length > 1) options.push(...heads.map((h) => h.join(' ')));
  }
  if (references.length > 0) return { resolution: 'resolved', references: [...new Set(references)], options: [] };
  if (how.search !== false) {
    const found = findQuote(await scope.candidates(), text, { limit: 5 });
    if (found.total > 0) return { resolution: 'resolved', references: [...new Set(found.matches.map((m) => m.ranged))], options: [] };
  }
  if (options.length > 1) {
    const refs = scope.catalogs.flatMap((c) => options.map((o) => c.get(o.split(' '))?.reference).filter((r): r is string => r !== undefined));
    if (refs.length > 1) return { resolution: 'ambiguous', references: [...new Set(refs)], options };
  }
  return { resolution: 'unresolved', references: [], options };
}

// ---------------------------------------------------------------- the submission

/**
 * What the resolution of one statement gives its claim: value resolutions, cited roles and digests, its grounds in canonical
 * form (as written where a value did not resolve), and the statement with every resolved reference in canonical form.
 */
export interface ClaimEvidence {
  resolutions: ValueResolution[];
  roles: SourceRole[];
  bound: string[];
  grounds: string[];
  canonical: SlotClaim;
}

/**
 * What the checks of one item get: the resolved evidence of its slot record, the fragment texts by reference (canonical and as
 * written), and the slot record with its resolved references in canonical form (null until a slot record was resolved), so a
 * check that pairs the statements' references with the evidence meets one spelling per fragment whatever alias the model used.
 */
export interface ItemEvidence {
  evidence: ResolvedEvidence[];
  texts: Map<string, string>;
  claims: Map<string, ClaimEvidence>;
  slots: Record<string, unknown> | null;
}

export interface ExactResult {
  criterionChanges?:AcceptedCriterionChange[];
  criterionRefusals?:ProtocolError[];
  errors: ProtocolError[];
  items: Map<string, ItemEvidence>;
  cross: Map<string, ClaimEvidence>;
  /** The cross-item entries with their resolved grounds in canonical form, for the default run subject. */
  crossEntries: unknown[];
  /** Items whose slot records hold a value that did not resolve. */
  failedItems: Set<string>;
}

export function emptyEvidence(): ItemEvidence {
  return { evidence: [], texts: new Map(), claims: new Map(), slots: null };
}

function addEvidence(ev: ItemEvidence, value: ResolvedValue): void {
  if (!ev.evidence.some((e) => e.reference === value.reference)) {
    ev.evidence.push({ reference: value.reference, resolved: true, source: value.source, role: value.role, text: value.text });
  }
  if (value.text !== null) ev.texts.set(value.reference, value.text);
}

const LOCATION_FIX = '把 location 写成被判对象里的片段引用（例如条目自己的位置）；期望来源、线索和知识树的原文写在 grounds 或 quotes 里';

/**
 * Why a statement's location is not in the judged source, or null. SlotClaim.location says where in the judged source the
 * statement applies: a fragment of a source bound through the subject slot (or a record bound there), never an expected
 * source, a hint, the knowledge tree or another record (scenario 16: such a location does not exist in the target).
 */
function locationProblem(location: string, scope: RunScope): string | null {
  let ref: Reference;
  try {
    ref = parseReference(location);
  } catch {
    return null; // the resolver reports the syntax
  }
  if (ref.scheme === 'src' && scope.subject.shas.has(ref.sha256)) return null;
  if (ref.scheme === 'rec' && scope.subject.records.has(ref.record)) return null;
  return '位置不在被判对象里：location 说的是陈述落在被判对象的哪个片段';
}

/** Resolves every exact value of one slot statement; problems go to `errors`. */
export async function resolveStatement(
  scope: RunScope,
  resolver: Resolver,
  claim: SlotClaim,
  at: string,
  ev: ItemEvidence,
  places: readonly QuotePlace[],
  errors: ProtocolError[],
  extra: { item?: string; requirement?: string },
  scoped = true,
): Promise<ClaimEvidence> {
  const canonical: SlotClaim = structuredClone(claim);
  const out: ClaimEvidence = { resolutions: [], roles: [], bound: [], grounds: [], canonical };
  await resolver.prefetch([...(claim.location !== undefined ? [claim.location] : []), ...(claim.grounds ?? []), ...(claim.quotes ?? []).map((quote) => quote.reference)], {scoped});
  const fail = (code: 'REFERENCE_UNRESOLVED' | 'REFERENCE_AMBIGUOUS' | 'QUOTE_MISMATCH', path: string, message: string, options?: string[], fix?: string) =>
    errors.push(protocolError(code, message, { path, ...extra, ...(options && options.length > 0 ? { options } : {}), ...(fix !== undefined ? { fix } : {}) }));
  const take = (pointer: string, text: string, value: ResolvedValue, cites: boolean, reference = value.reference): void => {
    out.resolutions.push({ pointer, text, resolution: 'resolved', references: [reference] });
    out.bound.push(value.digest);
    if (cites && value.role !== null) out.roles.push(value.role);
    addEvidence(ev, value);
  };
  if (claim.location !== undefined) {
    // The predecessor's statements a carry-over brings (scoped false) were placed in their own judged source.
    const outside = scoped ? locationProblem(claim.location, scope) : null;
    if (outside !== null) fail('REFERENCE_UNRESOLVED', `${at}/location`, outside, undefined, LOCATION_FIX);
    else {
      const r = await resolver.resolve(claim.location, { scoped });
      if (r.ok) {
        take(`${at}/location`, claim.location, r.value, false);
        canonical.location = r.value.reference;
      } else {
        fail('REFERENCE_UNRESOLVED', `${at}/location`, `位置解析不出：${r.message}`, undefined, r.circular ? r.message : LOCATION_FIX);
      }
    }
  }
  for (const [k, ground] of (claim.grounds ?? []).entries()) {
    const r = await resolver.resolve(ground, { scoped, grounds: true });
    if (r.ok) {
      take(`${at}/grounds/${k}`, ground, r.value, true);
      out.grounds.push(r.value.reference);
      canonical.grounds![k] = r.value.reference;
    } else {
      fail('REFERENCE_UNRESOLVED', `${at}/grounds/${k}`, `根据解析不出：${r.message}`, undefined, r.circular ? r.message : undefined);
      out.grounds.push(ground);
    }
  }
  const quoted: QuotePlace[] = [];
  for (const [k, quote] of (claim.quotes ?? []).entries()) {
    const r = await resolver.resolve(quote.reference, { scoped, grounds: true, quoted: true });
    if (!r.ok) {
      fail('REFERENCE_UNRESOLVED', `${at}/quotes/${k}/reference`, `引文的引用解析不出：${r.message}`, undefined, r.circular ? r.message : undefined);
      continue;
    }
    if (r.value.text === null) {
      fail('REFERENCE_UNRESOLVED', `${at}/quotes/${k}`, '引用的原文读不到，无法验证这段引文');
      continue;
    }
    if (!quoteMatches(r.value.text, quote.text)) {
      // The node of the locked root at that path does not hold the words either: the reference stays one of a root this run did not lock.
      if (r.value.asWritten !== undefined) fail('REFERENCE_UNRESOLVED', `${at}/quotes/${k}/reference`, `引文的引用解析不出：${r.value.asWritten}`);
      else fail('QUOTE_MISMATCH', `${at}/quotes/${k}/text`, `引文不在所引片段里：“${[...quote.text].slice(0, 60).join('')}”`);
      continue;
    }
    const narrowed = pinned(r.value.reference, r.value.text, quote.text);
    take(`${at}/quotes/${k}`, quote.text, r.value, true, narrowed);
    out.grounds.push(narrowed);
    ev.texts.set(quote.reference, r.value.text);
    canonical.quotes![k] = { reference: r.value.reference, text: quote.text };
    quoted.push({ reference: r.value.reference, text: r.value.text });
  }
  for (const [k, command] of (claim.commands ?? []).entries()) {
    // A statement that a command is absent is judged by the catalog check, not resolved (T04 R[5]).
    if (command.present === false) continue;
    const found = await resolveCommand(scope, command.command, [...places, ...quoted]);
    const pointer = `${at}/commands/${k}`;
    if (found.resolution === 'resolved') {
      out.resolutions.push({ pointer, text: command.command, resolution: 'resolved', references: found.references });
      for (const reference of found.references) {
        const digest = /^(?:src|tree|rec):([0-9a-f]{64})/.exec(reference)?.[1];
        if (digest !== undefined) out.bound.push(digest);
      }
    } else if (found.resolution === 'ambiguous') {
      fail('REFERENCE_AMBIGUOUS', `${pointer}/command`, `命令“${command.command}”可能指 ${found.options.length} 个命令`, found.options.slice(0, 10));
    } else {
      fail('REFERENCE_UNRESOLVED', `${pointer}/command`, `命令“${command.command}”在锁定的目录里找不到，也不在已绑定的原文里`, found.options.slice(0, 10));
    }
  }
  return out;
}

/**
 * Resolves every statement of one slot record into `ev` and returns the record with the statements in canonical form
 * (statements that are no SlotClaim stay as written: they are structure violations already).
 */
export async function resolveSlots(
  scope: RunScope,
  resolver: Resolver,
  workflow: LoadedWorkflow,
  slots: Record<string, unknown>,
  index: number,
  item: string,
  ev: ItemEvidence,
  places: readonly QuotePlace[],
  errors: ProtocolError[],
  scoped = true,
): Promise<Record<string, unknown>> {
  const copy: Record<string, unknown> = structuredClone(slots);
  const ahead: string[] = [];
  for (const key of Object.keys(workflow.slots.item)) {
    const list = slots[key];
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const claim = SlotClaim.safeParse(raw);
      if (!claim.success) continue;
      if (claim.data.location !== undefined) ahead.push(claim.data.location);
      ahead.push(...(claim.data.grounds ?? []), ...(claim.data.quotes ?? []).map((quote) => quote.reference));
    }
  }
  await resolver.prefetch(ahead, {scoped});
  for (const key of Object.keys(workflow.slots.item)) {
    const list = slots[key];
    if (!Array.isArray(list)) continue;
    const target = copy[key] as unknown[];
    for (const [j, raw] of list.entries()) {
      const claim = SlotClaim.safeParse(raw);
      if (!claim.success) continue;
      const at = pointerOf('items', index, 'slots', key, j);
      const ce = await resolveStatement(scope, resolver, claim.data, at, ev, places, errors, { item, requirement: key }, scoped);
      ev.claims.set(at, ce);
      target[j] = ce.canonical;
    }
  }
  return copy;
}

/** T04 over a parsed submission: the whole-rejection errors and, per item, the evidence and canonical slot record the checks get. */
export async function resolveSubmission(
  scope: RunScope,
  resolver: Resolver,
  workflow: LoadedWorkflow,
  items: readonly ItemProjection[],
  submission: Submission,
): Promise<ExactResult> {
  const result: ExactResult = { errors: [], items: new Map(), cross: new Map(), crossEntries: [], failedItems: new Set() };
  const byId = new Map(items.map((it) => [it.id, it]));
  // Collect source references for the complete submission before any individual
  // resolve. A document may be shared by items, cross-item claims and criterion
  // changes; per-item prefetch alone would start a sandbox for each item.
  const ahead: string[] = [];
  for (const entry of submission.items) {
    const item = byId.get(entry.item);
    if (!item || entry.handling !== 'handled' || entry.slots === undefined) continue;
    ahead.push(item.location);
    for (const key of Object.keys(workflow.slots.item)) {
      const list = entry.slots[key];
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const claim = SlotClaim.safeParse(raw);
        if (!claim.success) continue;
        if (claim.data.location !== undefined) ahead.push(claim.data.location);
        ahead.push(...(claim.data.grounds ?? []), ...(claim.data.quotes ?? []).map(quote => quote.reference));
      }
    }
  }
  for (const entry of submission.cross_item ?? []) ahead.push(...entry.grounds);
  for (const change of submission.criterion_changes ?? []) {
    if (!byId.has(change.item)) continue;
    ahead.push(change.criterion, ...change.grounds.map(ground => ground.reference));
  }
  await resolver.prefetch(ahead);
  for (const [i, entry] of submission.items.entries()) {
    const item = byId.get(entry.item);
    if (item === undefined || entry.handling !== 'handled' || entry.slots === undefined) continue;
    const ev = emptyEvidence();
    const places: QuotePlace[] = [];
    const own = await resolver.resolve(item.location);
    if (own.ok && own.value.text !== null) {
      ev.texts.set(item.location, own.value.text);
      places.push({ reference: item.location, text: own.value.text });
    }
    const before = result.errors.length;
    ev.slots = await resolveSlots(scope, resolver, workflow, entry.slots, i, entry.item, ev, places, result.errors);
    if (result.errors.length > before) result.failedItems.add(entry.item);
    result.items.set(entry.item, ev);
  }
  for (const [j, entry] of (submission.cross_item ?? []).entries()) {
    const at = pointerOf('cross_item', j);
    const out: ClaimEvidence = { resolutions: [], roles: [], bound: [], grounds: [], canonical: { text: entry.statement } };
    const copy = structuredClone(entry);
    for (const [k, ground] of entry.grounds.entries()) {
      const r = await resolver.resolve(ground, { grounds: true });
      if (r.ok) {
        out.resolutions.push({ pointer: `${at}/grounds/${k}`, text: ground, resolution: 'resolved', references: [r.value.reference] });
        out.bound.push(r.value.digest);
        if (r.value.role !== null) out.roles.push(r.value.role);
        out.grounds.push(r.value.reference);
        copy.grounds[k] = r.value.reference;
      } else {
        result.errors.push(protocolError('REFERENCE_UNRESOLVED', `根据解析不出：${r.message}`, { path: `${at}/grounds/${k}`, ...(r.circular ? { fix: r.message } : {}) }));
        out.grounds.push(ground);
      }
    }
    result.cross.set(at, out);
    result.crossEntries.push(copy);
  }
  const criteria=await resolveCriterionChanges(resolver,items,submission.criterion_changes??[]);
  result.errors.push(...criteria.errors);
  result.criterionChanges=criteria.accepted;result.criterionRefusals=criteria.refused;
  return result;
}

/** An accepted criterion change and the source role of each ground, which the review request names (A03 R[3]). */
export type AcceptedCriterionChange={index:number;change:CriterionChange;ground_roles?:readonly SourceRole[]};
/** W10 exact boundary: role errors refuse one declaration; missing values and non-verbatim text refuse the submission. */
export async function resolveCriterionChanges(resolver:Resolver,items:readonly {id:string}[],changes:NonNullable<Submission['criterion_changes']>):Promise<{errors:ProtocolError[];refused:ProtocolError[];accepted:AcceptedCriterionChange[]}>{
  const errors:ProtocolError[]=[],refused:ProtocolError[]=[];
  const accepted:AcceptedCriterionChange[]=[],seen=new Set<string>();
  await resolver.prefetch(changes.filter(change=>items.some(item=>item.id===change.item)).flatMap(change=>[change.criterion,...change.grounds.map(ground=>ground.reference)]));
  for(const [index,change] of changes.entries()){
    const at=pointerOf('criterion_changes',index),before=errors.length;
    if(!items.some(item=>item.id===change.item)){errors.push(protocolError('SUBMISSION_SCHEMA_VIOLATION','判据变更声明的条目不在本运行中',{path:at+'/item',item:change.item}));continue;}
    const canonical=structuredClone(change);
    // A03 R[0]: the criterion is a fragment of an expected source. R[3]: a ground may also quote the subject's original; every
    // other role is no ground. Each misplaced reference is named by its own pointer.
    const misplaced:Array<{path:string;message:string}>=[],groundRoles:SourceRole[]=[];
    const locate=async(reference:string,quote:string,path:string,quotePath:string,ground:number|null)=>{
      const result=await resolver.resolve(reference,{grounds:true});
      if(!result.ok||result.value.text===null){errors.push(protocolError('REFERENCE_UNRESOLVED',result.ok?'判据片段没有可验证的原文':result.message,{path,item:change.item}));return null;}
      if(!quoteMatches(result.value.text,quote))errors.push(protocolError('QUOTE_MISMATCH','判据变更声明的原文或引文不逐字',{path:quotePath,item:change.item}));
      const role=result.value.role,unboundTree=parseReference(result.value.reference).scheme==='tree'&&result.value.expectedSourceBound!==true;
      if(role===null||(role==='expected'?unboundTree:ground===null||role!=='subject'))misplaced.push({path,message:`${ground===null?'判据':`依据第 ${ground+1} 条`}的来源角色是${role===null||unboundTree?'未绑定为期望来源的片段':labelOf('source_role',role)}，${ground===null?'判据只能取期望来源的片段（A03 R[0]）':'依据只能取期望来源或被判对象原文（A03 R[3]）'}`});
      else if(ground!==null)groundRoles.push(role);
      return result.value.reference;
    };
    const reference=await locate(change.criterion,change.old,at+'/criterion',at+'/old',null);
    if(reference)canonical.criterion=reference;
    for(const [j,ground] of change.grounds.entries()){
      const ref=await locate(ground.reference,ground.quote,at+`/grounds/${j}/reference`,at+`/grounds/${j}/quote`,j);
      if(ref)canonical.grounds[j]!.reference=ref;
    }
    const key=JSON.stringify([change.item,canonical.criterion]);
    if(seen.has(key))errors.push(protocolError('SUBMISSION_SCHEMA_VIOLATION','同一条目的同一处判据只许一条声明',{path:at+'/criterion',item:change.item}));
    if(reference)seen.add(key);
    if(errors.length>before)continue;
    if(misplaced.length){const code='core.criterion.source_role_mismatch' satisfies import('../../../contracts/generated/protocol.ts').CoreViolationCode;refused.push({code,message:misplaced.map(m=>m.message).join('；'),path:misplaced[0]!.path,item:change.item,fix:CORE_VIOLATION_CODES[code].fix});continue;}
    accepted.push({index,change:canonical,ground_roles:groundRoles});
  }
  return {errors,refused,accepted};
}
