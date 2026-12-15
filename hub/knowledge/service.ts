import {PersonalKnowledgeSync} from './personal-sync/service.ts';
import {MemoryDocuments} from './memory.ts';
import {FeedingLayer} from './feeding.ts';
import { KnowledgeSpaces } from './spaces.ts';
import { KnowledgeError } from './errors.ts';
import {scheduleSync} from './sync-schedule.ts';
import {requestKnowledgeFact} from './requests.ts';
// createKnowledge: wires the knowledge service. It provides KnowledgePort exactly as hub/ports.ts declares it, plus the
// production, sync, current-root, calibration, placement, provenance and layer operations of this package.
import type { JevClient } from '../jev/api.ts';
import type { CacheRestoreResult, EnsureVersionResult, EnsureVersionSearched, EntryDiff, ManualState, ExternalRead, ExternalReaderPort, KnowledgeRunReadPort, KnowledgePackReadPort, KnowledgePort, NodesPage, NodesQuery, PacksPort, ProductHandle, ReadRoot, ReadRootQuery, RootDiff, RootInfo } from '../ports.ts';
import { knowledgeSeed } from './seed.ts';
import { findManifest, sameOriginal, hydrateOfflineProduct, isOfflineRestoredRoot, listProductManifests, loadArtifactsBySha, originalsFromProduction, readCacheMeta, roleForSource, saveVersionManifest, trackExternalMeta, versionKeyOf } from './cache-manifests.ts';
import type { KnownBuild } from '../../contracts/src/product.ts';
import type { RootSource } from '../../contracts/src/knowledge.ts';
import type { EntryKind } from '../../contracts/generated/vocabulary.ts';
import type { ProtocolCode } from '../../contracts/generated/protocol.ts';
import type { Principal, SourceArtifact } from '../records/api.ts';
import { pathSegments, pathOf, type ParserRegistry, type TreeReader } from '../refs/api.ts';
import type { CatalogView, SandboxLimits } from '../rules/api.ts';
import { Builds, type LineReconciliation, type MoveRootOptions, type MoveRootResult } from './builds.ts';
import { CalibrationStore, PLACEMENT_CHAIN, maskLiterals, type CalibrationState, type LabelledSamplesInput } from './calibration.ts';
import { DEFAULT_KNOWLEDGE_LIMITS, DEFAULT_SANDBOX, WriteQueue, requireAdmin, type KnowledgeContext, type KnowledgeLimits, type KnowledgeRecords } from './context.ts';
import { canonicalSize,compareText, cutText } from './digest.ts';
import { ObservationLayer } from './layers.ts';
import { KnowledgeFlows } from './flows.ts';
import { ContributionLayer } from './contributions.ts';
import { contributionNodes } from './contribution-pages.ts';
import { withoutEmptyApplicability } from './applicability-fields.ts';
import { MAX_DESCRIPTION, Placer, type PlaceOptions, type PlacementChild, type PlacementOutcome, type PlacementSpan, type PlacementTree } from './placement.ts';
import { infoOf, plannedSources, produceTree, type ProduceInput, type ProduceResult } from './produce.ts';
import { TreeReading, type ProvenanceRow, type TreeLock } from './read.ts';
import { KnowledgeStore, INDEX } from './store.ts';
import { canonicalize, withReadScope } from '../records/api.ts';
import { KnowledgeEntryBody } from '../../contracts/src/knowledge.ts';
import { syncProduct, type SyncOptions, type SyncReport } from './sync.ts';
import { LinkReading } from './links.ts';
import { KnowledgeViews } from './views.ts';
import { withReadCache } from './read-cache.ts';


function withoutEmptyConditions(page: NodesPage | null): NodesPage | null {
  return page === null ? null : { ...page, nodes: page.nodes.map((node) => ({ ...node, entries: node.entries.map(withoutEmptyApplicability) })) };
}
export interface KnowledgeOptions {
  /** Additional declared scope (for example unversioned knowledge); roots and compositions must belong to this product. */
  additionalScopeRoots?: (product:string)=>Promise<readonly {root:string;composition:string}[]>;
  records: KnowledgeRecords;
  parsers: ParserRegistry;
  packs: PacksPort;
  runReads: KnowledgeRunReadPort;
  packReads: KnowledgePackReadPort;
  external: ExternalReaderPort;
  /** Test injection point of the placement judge (a scripted judge in this package's tests). The production assembly never
   * passes one: the Hub calls no model, and spans the code cannot place stay unplaced at the root. */
  jev?: JevClient | null;
  sandbox?: { plan?: Partial<SandboxLimits>; producer?: Partial<SandboxLimits>; requireOsIsolation?: boolean };
  clock?: () => Date;
  limits?: Partial<KnowledgeLimits>;
  /** Default admin context of syncs and productions that name none. */
  admin?: Principal | null;
  /** Persistent Hub data root for Layer 2 out-of-DB manifests (`<dataDir>/knowledge-cache/manifests`). */
  dataDir?: string | null;
  /** Listener called when cached source manifests refresh on demand. */
  onCacheUpdated?: (uris: readonly string[]) => void;
  /** How long one call waits for a version that is being read before it is told to ask again; the default is 45 s. */
  versionWaitMs?: number;
  /** Reads the feeding layer beside seedlings (kb-feeding); absent when nothing was fed yet. */
  feeding?:import('./feeding-types.ts').FeedingReader;
}

export interface BuildCalibrationInput {
  root: string;
  by?: Principal | null;
  /** Entry kinds whose code-placed entries become samples; default every kind. */
  kinds?: string[];
  /** Most entries used, deterministic by entry digest; default 200. */
  limit?: number;
  /** Calibration chain; default placement.choice. */
  kind?: string;
}

export interface KnowledgeCalibration {
  state(kind: string, model: string): Promise<CalibrationState>;
  threshold(kind: string, model: string): Promise<number | null>;
  addLabelled(by: Principal, input: LabelledSamplesInput): Promise<string>;
  /**
   * Turns code-placed spans of a root into frozen samples (K04 R[1]): their command literals are masked, then the placement
   * question is asked at every level of their known path. Needs the Jev client.
   */
  buildCalibrationSet(input: BuildCalibrationInput): Promise<{ record: string | null; samples: number; state: CalibrationState | null }>;
}

export interface KnowledgePlacement {
  readonly model: string | null;
  place(spans: readonly PlacementSpan[], tree: PlacementTree, options: PlaceOptions): Promise<Map<string, PlacementOutcome>>;
}

export interface Knowledge extends KnowledgePort {
  personalSync?:PersonalKnowledgeSync;
  memory:MemoryDocuments;
  /** The context this service was created with (the seedling production and tests of this package reach for it). */
  readonly __context: KnowledgeContext;
  /**
   * KnowledgePort's reader; bound to `lock.composition` (the RootInfo.composition a run locked) its grounds come from that
   * composition alone, otherwise from every composition of the root (README decision 13; Needs: the port does not pass it).
   */
  treeReader(lock?: TreeLock | null): TreeReader;
  produceTree(input: ProduceInput): Promise<ProduceResult>;
  /** Syncs of one product run one after the other in this process. */
  syncProduct(product: ProductHandle, options?: SyncOptions): Promise<SyncReport>;
  /** Explicit opt-in periodic synchronization; the caller owns and stops this handle. */
  scheduleSync(product:ProductHandle,options:{intervalMs:number;sync?:SyncOptions;onReport?:(report:SyncReport)=>void}):ReturnType<typeof scheduleSync<SyncReport>>;
  /** The root a run locks and a view reads: the line's seedling when that pointer names one, otherwise the sync root. */
  rootForRead(product: string, query: ReadRootQuery): Promise<ReadRoot | null>;
  /** Same choice as rootForRead, as the root alone. */
  lockRoot(product: string, target: { line?: string | null; build?: string | null }): Promise<RootInfo | null>;
  /** An enabled admin moves a current root, with the completed generate action that produced it as `cause` (K01 R[6], B05 R[4]). */
  moveRoot(product: string, line: string | null, expected: string | null, root: string, cause: string | null, options?: MoveRootOptions): Promise<MoveRootResult>;
  reconcileLine(product: string, line: string, by?: Principal | null): Promise<LineReconciliation>;
  /** Provenance for a reader who may read the root; null for anyone else (absent and forbidden alike). */
  provenanceOf(reference: string, reader: Principal): Promise<ProvenanceRow[] | null>;
  /** A reader was told this held source awaits review: asks a named administrator, once while a request stays open (B02 R[4]). */
  calibration: KnowledgeCalibration;
  placement: KnowledgePlacement;
  layers: { observations: ObservationLayer; contributions: ContributionLayer };
  /** The knowledge views (impact, facets, index); createKnowledgeReader serves them as external objects. */
  views: KnowledgeViews;
  /** Record access of this package (console and tests). */
  store: KnowledgeStore;
}

export function createKnowledge(options: KnowledgeOptions): Knowledge {
  const now = options.clock ?? (() => new Date());
  const store = new KnowledgeStore(options.records.store);
  const placer = new Placer({ jev: options.jev ?? null, store, now });
  const calibration = new CalibrationStore(store, options.records.principals);
  const cacheListeners = new Set<(uris: readonly string[]) => void>();
  const emitCacheUpdated = (uris: readonly string[]): void => {
    options.onCacheUpdated?.(uris);
    for (const listener of cacheListeners) listener(uris);
  };
  const context: KnowledgeContext = {
    additionalScopeRoots: options.additionalScopeRoots,
    additionalScopeRootsDeclared: options.additionalScopeRoots !== undefined,
    records: options.records,
    store,
    parsers: options.parsers,
    packs: options.packs,
    runReads: options.runReads,
    packReads: options.packReads,
    external: options.external,
    placer,
    calibration,
    now,
    sandbox: {
      plan: { ...DEFAULT_SANDBOX.plan, ...(options.sandbox?.plan ?? {}) },
      producer: { ...DEFAULT_SANDBOX.producer, ...(options.sandbox?.producer ?? {}) },
      requireOsIsolation: options.sandbox?.requireOsIsolation ?? true,
    },
    limits: { ...DEFAULT_KNOWLEDGE_LIMITS, ...(options.limits ?? {}) },
    admin: options.admin ?? null,
    dataDir: options.dataDir ?? null,
    onCacheUpdated: emitCacheUpdated,
    ...(options.versionWaitMs === undefined ? {} : { versionWaitMs: options.versionWaitMs }),
    feedingReader: options.feeding,
    writes: new WriteQueue(),
  };
  const builds = new Builds(context);
  context.additionalScopeRoots ??= async product => {
    const root = await builds.currentRoot(product, null);
    return root === null ? [] : [{root:root.root,composition:root.composition}];
  };
  const reading = new TreeReading(context);
  // Every start_run freezes the team space and asks for these, so they are read in one scope: pack by pack they cost 4 seconds.
  const spaces = new KnowledgeSpaces(context, reading.treeReader(), () => withReadScope(async () => {
    const mounts = [];
    for (const pack of await context.packs.products()) {
      const id = pack.product.id;
      for (const line of [...await builds.lines(id)].sort()) {
        const info = (await rootForRead(id, { line }))?.info;
        if (info) mounts.push({ product: id, line, path: pathOf(['产品', id, line]), root: info.root });
      }
      const unversioned = await builds.currentRoot(id, null);
      if (unversioned) mounts.push({ product: id, line: null, path: pathOf(['产品', id, '不分版本']), root: unversioned.root });
    }
    return mounts.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }), (query, by) => reading.getNodes(query, by), async mount => {
    const composition = await reading.compositionOf(mount.root);
    if (!composition) return null;
    return {
      version: composition.record,
      rows: () => composition.rows(),
      records: entries => context.records.store.firstDigests({ key: INDEX.entry, values: entries, kind: 'tree_node' }),
      contents: entries => context.store.entries(entries, undefined, { cache: false }),
    };
  }, async root => {
    const composition = await reading.compositionOf(root);
    const rows = [];
    if (composition) for await (const row of composition.rows()) rows.push({ path: row.path, entry: row.entry });
    return rows;
  });
  const feeding=new FeedingLayer(context,reading);context.feeding=feeding;context.feedingReader??=feeding;
  const observations = new ObservationLayer(context, reading);
  const contributions = new ContributionLayer(context, reading);
  const seedlingInfo = async (product: string, line: string): Promise<RootInfo | null> => {
    const seed = await feeding.seedFor(product, line);
    if (!seed) return null;
    const info = (await builds.rootInfo(seed.root)).find((row) => row.composition === seed.composition && row.build !== null);
    return (info as RootInfo | undefined) ?? null;
  };
  const rootForRead = async (product: string, query: ReadRootQuery): Promise<ReadRoot | null> => {
    const buildName = typeof query.build === 'string' && query.build !== '' ? query.build : null;
    const lineQuery = typeof query.line === 'string' && query.line !== '' ? query.line : null;
    let line: string | null = null;
    let sync: RootInfo | null = null;
    if (buildName) {
      sync = await builds.syncRoot(product, buildName);
      const named = sync?.build ?? await builds.named(product, buildName);
      if (named === null) return null;
      line = named.line;
    } else if (lineQuery) {
      line = lineQuery;
      sync = await builds.currentRoot(product, lineQuery);
    } else return null;
    const seedling = line ? await seedlingInfo(product, line) : null;
    if (seedling) return { info: seedling, source: 'seedling', sync: sync && sync.root !== seedling.root ? sync : null };
    return sync ? { info: sync, source: 'sync', sync: null } : null;
  };
  const relations = new LinkReading(context, builds, rootForRead);
  reading.setRelations(relations);
  const views = new KnowledgeViews(context, builds, reading, relations, rootForRead);

  const buildCalibrationSet = async (input: BuildCalibrationInput): Promise<{ record: string | null; samples: number; state: CalibrationState | null }> => {
    await requireAdmin(context, input.by, '建立校准样例');
    const model = placer.model;
    if (model === null) return { record: null, samples: 0, state: null };
    const kind = input.kind ?? PLACEMENT_CHAIN;
    const composition = await reading.compositionOf(input.root);
    if (composition === null) return { record: null, samples: 0, state: await calibration.state(kind, model) };
    const eligible: Array<{ entry: string; path: string; fragments: string[] }> = [];
    for await (const row of composition.rows(input.kinds === undefined ? undefined : new Set(input.kinds))) {
      if (row.placement === undefined && row.path !== '/' && (input.kinds === undefined || input.kinds.includes(row.kind))) eligible.push({ entry: row.entry, path: row.path, fragments: row.fragments });
    }
    const rows = eligible.sort((a, b) => compareText(a.entry, b.entry) || compareText(a.path, b.path)).slice(0, input.limit ?? 200);
    // The options of a question about one entry: the entry itself never describes an option (its own first line would hand
    // the model the answer), and every description is masked like the passage.
    const childrenAt = async (segments: string[], sampled: string, literals: readonly string[]): Promise<PlacementChild[]> => {
      const found = await reading.nodeAt(input.root, segments);
      if (found === null) return [];
      const out: PlacementChild[] = [];
      for (const child of found.node.children) {
        const node = await store.node(child.digest);
        const first = node?.entries.find((entry) => entry !== sampled);
        const statement = first === undefined ? null : ((await store.entry(first))?.statement ?? null);
        const line = statement === null ? null : (statement.split('\n').find((l) => l.trim() !== '') ?? null);
        out.push({ name: child.name, description: line === null ? null : cutText(maskLiterals(line.trim(), literals), MAX_DESCRIPTION) });
      }
      return out;
    };
    const questions = [];
    for (const row of rows) {
      const content = await store.entry(row.entry);
      if (content === null || content.statement.trim() === '') continue;
      const segments = pathSegments(row.path);
      const words = Array.isArray(content.data.words) ? content.data.words.filter((w): w is string => typeof w === 'string') : [];
      const literals = [...segments, segments.join(' '), words.join(' '), ...words];
      const masked = maskLiterals(content.statement, literals);
      // Every level of the known path, and the entry's own node when it has children: there none of them is right (the
      // entry is about the node itself), which measures descents that should not happen.
      for (let depth = 0; depth <= segments.length; depth++) {
        const at = segments.slice(0, depth);
        const children = await childrenAt(at, row.entry, literals);
        if (depth === segments.length && children.length === 0) continue;
        questions.push({ key: `${row.entry}:${depth}`, text: masked, section: '', fragment: row.fragments[0], segments: at, children, expected: depth < segments.length ? segments[depth] : null });
      }
    }
    const samples = await placer.sample(questions, { product: composition.body.product, build: composition.body.build?.name ?? '未声明' });
    if (samples.length === 0) return { record: null, samples: 0, state: await calibration.state(kind, model) };
    const record = await calibration.append({ kind, model, origin: 'projected', samples, decided_by: null, root: input.root, note: `由 ${rows.length} 个代码挂树的片段遮去命令字面后生成` });
    return { record, samples: samples.length, state: await calibration.state(kind, model) };
  };

  // One sync or on-demand version resolution per product at a time in this process.
  const syncing = new Map<string, Promise<unknown>>();
  const serializedForProduct = <T>(productId: string, fn: () => Promise<T>): Promise<T> => {
    const run = (syncing.get(productId) ?? Promise.resolve()).then(fn);
    const settled = run.then(() => undefined, () => undefined);
    syncing.set(productId, settled);
    void settled.then(() => {
      if (syncing.get(productId) === settled) syncing.delete(productId);
    });
    return run;
  };
  const syncOne = (product: ProductHandle, syncOptions: SyncOptions): Promise<SyncReport> =>
    serializedForProduct(product.product.id, () => syncProduct(context, builds, product, syncOptions));

  const activeAdmin = async (by: Principal | null | undefined): Promise<Principal | null> => {
    if (by && by.role === 'admin') {
      const row = await context.records.principals.get(by.id);
      if (row && !row.disabled && row.role === 'admin') return row;
    }
    if (context.admin) {
      const row = await context.records.principals.get(context.admin.id);
      if (row && !row.disabled && row.role === 'admin') return row;
    }
    const listed = await context.records.principals.list?.();
    return listed?.find((u) => !u.deleted_at && !u.disabled && u.role === 'admin') ?? null;
  };

  const restoreFromCache = async (by: Principal, products?: readonly string[]): Promise<CacheRestoreResult[]> => {
    const admin = await activeAdmin(by);
    if (admin === null || !context.dataDir) return [];
    const filter = products && products.length > 0 ? new Set(products) : null;
    const handles = await context.packs.products();
    const out: CacheRestoreResult[] = [];
    for (const handle of handles) {
      if (filter !== null && !filter.has(handle.id) && !filter.has(handle.product.id)) continue;
      const restored = await serializedForProduct(handle.product.id, () => hydrateOfflineProduct(context, builds, handle, admin));
      out.push(...restored);
    }
    return out;
  };

  // Reading a version the Hub does not hold yet takes as long as the source systems take (every page of a build's manuals): minutes.
  // A caller waits for it a bounded time and is then told that it is still being read. The reading goes on, a later call for the same
  // version joins it instead of queueing another one behind it, and what a reading that somebody was told to wait for ended with
  // is kept for the call that comes back to ask, so that the caller who was told to ask again gets the answer of the reading he
  // waited for. No root, and that is what the source systems say (the result is `definite`): kept as
  // long as that reading took, at least two minutes and at most thirty, so that the source systems are not read for the same
  // answer more often than a reading takes; the answer says when it was read and when the Hub reads again. No root because a
  // read failed, or an error: two minutes, it may be passing. What an administrator changes meanwhile reaches the member who
  // asks again: a root that has appeared (a sync) is looked for before any kept answer is given, a product pack published since
  // is another reading, and anything else (a source restored, a variable set) is found by the next reading, whose answer while
  // it goes on names when the reading before it ended and, when it has one, its reason.
  // A version the Hub already holds is never told to wait: reading it again is the Hub checking its sources against the source systems,
  // and a caller whose wait runs out while that goes on proceeds with the root there is. The check ends by itself, and a later run
  // sees what it found.
  const versionWaitMs = context.versionWaitMs ?? 45_000;
  const VERSION_RETRY_MS = 30_000, VERSION_KEPT_MS = 120_000, VERSION_KEPT_MAX_MS = 1_800_000;
  type VersionPrevious = NonNullable<NonNullable<EnsureVersionResult['pending']>['previous']>;
  interface VersionReading {
    since: Date;
    /** When the reading itself began: readings of one product go one at a time, and one may wait behind another before that. Until then, when it was asked for. */
    began: Date;
    run: Promise<EnsureVersionResult>;
    /** A caller's wait ran out while it was going on. */
    told: boolean;
    ended: { at: Date; until: number; outcome: { result: EnsureVersionResult } | { error: unknown } } | null;
    /** What the reading before this one ended with, when it ended without a root or with an error. */
    previous: VersionPrevious | null;
  }
  const versionReadings = new Map<string, VersionReading>();

  /** The root a run of this version would lock now, or null when the Hub holds none for it. */
  const heldRoot = async (productId: string, target: { build?: string | null; line?: string | null }): Promise<ReadRoot | null> => {
    if (target.build) {
      const b = await builds.resolve(productId, target.build);
      return b ? rootForRead(productId, { build: target.build, line: b.line }) : null;
    }
    if (target.line) return rootForRead(productId, { line: target.line });
    const all = await builds.known(productId);
    const withRoot = all.find((b) => b.root !== null);
    return withRoot ? rootForRead(productId, { build: withRoot.name, line: withRoot.line }) : null;
  };

  /** A kept answer with the reading it comes from: when that ran, and until when the Hub answers with it. */
  const keptAnswer = (reading: VersionReading, kept: NonNullable<VersionReading['ended']>, result: EnsureVersionResult): EnsureVersionResult =>
    ({ ...result, read: { since: reading.began.toISOString(), ended: kept.at.toISOString(), again_at: new Date(kept.until).toISOString() } });

  const ensureVersionReady = async (
    productId: string,
    target: { build?: string | null; line?: string | null },
    by: Principal,
  ): Promise<EnsureVersionResult> => {
    const query = [target.build, target.line].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
    const product = (await context.packs.products()).find((p) => p.product.id === productId || p.id === productId) ?? null;
    if (product === null) return { ok: false, root: null, searched: [], query, reason: `没有已安装的产品包 ${productId}` };

    // The product pack as published is part of what is read: a pack published since is another reading.
    const key = [product.product.id, product.digest, target.build ?? '', target.line ?? ''].join('\n');
    const clock = (): number => context.now().getTime();
    let reading: VersionReading | undefined;
    let previous: VersionPrevious | null = null;
    for (;;) {
      reading = versionReadings.get(key);
      // None, or one that is going on: the call starts one, or joins it.
      if (reading === undefined || reading.ended === null) break;
      const ended = reading, kept = reading.ended;
      if (clock() < kept.until) {
        // A root that has appeared since (an administrator's sync) is what the caller gets, not an answer kept from before it,
        // whichever way the reading ended.
        const held = await heldRoot(productId, target);
        // Another call acted on this reading while this one looked for the root: look again, so that two calls never each
        // start a reading of their own.
        if (versionReadings.get(key) !== ended) continue;
        if (held === null) {
          if ('error' in kept.outcome) throw kept.outcome.error;
          return keptAnswer(ended, kept, kept.outcome.result);
        }
      } else if ('result' in kept.outcome) {
        const { reason, reason_code } = kept.outcome.result;
        previous = { ended: kept.at.toISOString(), ...(reason === undefined ? {} : { reason }), ...(reason_code === undefined ? {} : { reason_code }) };
      } else previous = { ended: kept.at.toISOString() };
      versionReadings.delete(key);
      reading = undefined;
      break;
    }
    if (reading === undefined) {
      // The reading begins when its turn among the product's readings comes, which is after this statement: it is queued, never run in place.
      const asked = context.now();
      const started: VersionReading = { since: asked, began: asked, run: readVersion(product, productId, target, by, query, () => { started.began = context.now(); }), told: false, ended: null, previous };
      versionReadings.set(key, started);
      const forget = (): void => { if (versionReadings.get(key) === started) versionReadings.delete(key); };
      // What the source systems say stands as long as the reading took, within the two bounds; what a failed read left open,
      // and an error, the lower bound.
      const keptMs = (definite: boolean): number => definite ? Math.min(Math.max(clock() - started.began.getTime(), VERSION_KEPT_MS), VERSION_KEPT_MAX_MS) : VERSION_KEPT_MS;
      started.run.then(
        (result) => { if (started.told && result.root === null) started.ended = { at: context.now(), until: clock() + keptMs(result.definite === true), outcome: { result } }; else forget(); },
        (error: unknown) => { if (started.told) started.ended = { at: context.now(), until: clock() + keptMs(false), outcome: { error } }; else forget(); },
      );
      reading = started;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = await Promise.race([
      reading.run.then((result) => ({ result })),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), versionWaitMs); timer.unref(); }),
    ]).finally(() => clearTimeout(timer));
    // The reading ended while this call waited: when its answer is one that is kept, the call is told so like those after it.
    if (waited !== null) return reading.ended !== null && 'result' in reading.ended.outcome ? keptAnswer(reading, reading.ended, waited.result) : waited.result;
    // A caller's wait ran out: from here on what the reading ends with is kept, also when it ends while this call looks below.
    reading.told = true;
    // What the Hub holds is not held up by its own checking: the run goes on with the root there is.
    const held = await heldRoot(productId, target);
    if (held !== null) return { ok: true, root: held.info, updated: false, searched: [], query };
    if (reading.ended !== null) {
      // It ended while this call looked for a root: the answer is there, nobody is told to wait for it.
      if ('error' in reading.ended.outcome) throw reading.ended.outcome.error;
      return keptAnswer(reading, reading.ended, reading.ended.outcome.result);
    }
    return { ok: false, root: null, searched: [], query, pending: { since: reading.since.toISOString(), retry_at: new Date(clock() + VERSION_RETRY_MS).toISOString(), ...(reading.previous === null ? {} : { previous: reading.previous }) } };
  };

  const readVersion = (
    product: ProductHandle,
    productId: string,
    target: { build?: string | null; line?: string | null },
    by: Principal,
    query: string[],
    onBegin?: () => void,
  ): Promise<EnsureVersionResult> => {
    return serializedForProduct(productId, async () => {
      onBegin?.();
      const admin = await activeAdmin(by);
      if (context.dataDir && admin !== null && !(await builds.hasRoot(productId))) {
        const manifests = await listProductManifests(context.dataDir, productId);
        if (manifests.length > 0) await hydrateOfflineProduct(context, builds, product, admin);
      }

      const resolveExisting = (): Promise<ReadRoot | null> => heldRoot(productId, target);

      const existing = await resolveExisting();
      if (existing !== null) {
        if (await isOfflineRestoredRoot(context, productId, existing.info.root)) {
          return { ok: true, root: existing.info, offline_restored: true, searched: [], query };
        }
        const buildObj = existing.info.build;
        const line = buildObj?.line ?? target.line ?? null;
        const manifest = await findManifest(context.dataDir, productId, versionKeyOf(buildObj, line), line);
        if (manifest === null || admin === null) {
          return { ok: true, root: existing.info, updated: false, searched: [], query };
        }
        const meta = await readCacheMeta(context, manifest);
        const searched: EnsureVersionSearched[] = [];
        const changedExternals = new Set<string>();
        const freshReads = new Map<string, Extract<ExternalRead, { ok: true }>>();
        const cachedArtifacts = new Map<string, { sha256: string; size: number; media_type: string; revision_id: string | null }>();
        const changedUris: string[] = [];

        for (const orig of manifest.originals) {
          if (orig.system === 'cache' || !orig.external_id) continue;
          cachedArtifacts.set(orig.external_id, {
            sha256: orig.sha256,
            size: orig.size,
            media_type: orig.media_type,
            revision_id: orig.revision.revision_id ?? null,
          });
          const res = await context.external.read(orig.external_id, {
            principal: admin,
            run: null,
            purpose: 'knowledge cache revalidate',
            cachedRevision: {
              sha256: orig.sha256,
              etag: orig.revision.etag ?? null,
              last_modified: orig.revision.last_modified ?? null,
              content_length: orig.revision.content_length ?? orig.size,
            },
          });
          if (!res.ok) {
            searched.push({ kind: orig.system, location: orig.external_id, outcome: 'unavailable', detail: res.reason });
            continue;
          }
          searched.push({ kind: orig.system, location: orig.external_id, outcome: 'searched' });
          if (res.artifacts.length > 0 && !sameOriginal(res.artifacts, orig.sha256)) {
            changedExternals.add(orig.external_id);
            freshReads.set(orig.external_id, res);
            changedUris.push(orig.uri);
          }
        }

        // A root produced by another version of the product pack is produced again from the kept originals, as `knowledge sync`
        // does for a listed build whose producer changed: a build the build source no longer lists then takes what the pack
        // freezes into a root, its command policy among them, when a run next names it.
        const producedBy = (await store.composition(existing.info.composition))?.producer.digest ?? null;
        if (changedExternals.size === 0 && (producedBy === null || producedBy === product.digest)) {
          return { ok: true, root: existing.info, updated: false, searched, query };
        }

        const hybridExternal: ExternalReaderPort = {
          accepts: async (id, ctx) => freshReads.has(id) || cachedArtifacts.has(id) || context.external.accepts(id, ctx),
          read: async (id, ctx) => {
            const fresh = freshReads.get(id);
            if (fresh !== undefined) return fresh;
            const cached = cachedArtifacts.get(id);
            if (cached !== undefined) {
              const recs = await context.records.artifacts.records(cached.sha256);
              if (recs.length > 0) {
                return { ok: true, id, revision: cached.revision_id, artifacts: [{ name: 'original', artifact: recs[recs.length - 1] }], manifest: recs[recs.length - 1].digest };
              }
            }
            return context.external.read(id, ctx);
          },
        };
        const tracked = trackExternalMeta(hybridExternal, context.now);
        const refreshCtx: KnowledgeContext = { ...context, external: tracked.external };
        for (const [id, read] of freshReads) {
          const art = read.artifacts.find((item) => item.name === 'original') ?? read.artifacts[0];
          if (art !== undefined && read.ok) {
            tracked.meta.set(id, {
              sha256: art.artifact.body.sha256,
              media_type: art.artifact.body.media_type,
              size: art.artifact.body.size,
              revision_id: read.revision,
              ...(read.http_meta ? { http_meta: read.http_meta } : {}),
              fetched_at: context.now().toISOString(),
            });
          }
        }
        // A version line that has a seedling is seeded again the way `knowledge seed` seeds it, with the line, build and basis of
        // the seedling it holds: the manual directory is walked again at the revision read now, so the file group handed to the
        // producers is the one that listing names, never the group an earlier revision listed. It reads through the reader above,
        // so an original that did not change is not downloaded again.
        const seedling = existing.source === 'seedling' && line !== null ? await feeding.seedFor(productId, line) : null;
        if (seedling !== null) {
          const seeded = await knowledgeSeed({ ...api, __context: refreshCtx }, context.packs, admin, { product: productId, line: seedling.line, build: seedling.build, basis: seedling.basis, dryRun: false });
          if (!seeded.ok) {
            return { ok: true, root: existing.info, updated: false, searched, query, reason: seeded.reason ?? (seeded.missing.map((gap) => gap.detail).join('；') || undefined) };
          }
        } else {
          const buildForProduce = meta?.build ?? buildObj;
          const produced = await produceTree(refreshCtx, {
            product,
            build: buildForProduce ? { ...buildForProduce, root: existing.info.root } : null,
            by: admin,
            ...(meta?.producers ? { producers: meta.producers } : {}),
            ...(meta?.overlay_sources ? { sources: meta.overlay_sources } : {}),
            ...(meta?.directory_skill ? { directorySkill: meta.directory_skill } : {}),
          });
          if (!produced.ok || produced.root === null || produced.composition === null || produced.action === null) {
            return { ok: true, root: existing.info, updated: false, searched, query, reason: produced.reason ?? undefined };
          }
          const artifactsBySha = await loadArtifactsBySha(refreshCtx, produced.sources);
          const originals = originalsFromProduction(refreshCtx, produced.sources, artifactsBySha, tracked.meta);
          await saveVersionManifest(refreshCtx, {
            product,
            build: buildForProduce,
            line: buildForProduce?.line ?? target.line ?? null,
            versionKey: versionKeyOf(buildForProduce, buildForProduce?.line ?? target.line ?? null),
            originals,
            producers: meta?.producers,
            overlaySources: meta?.overlay_sources ?? null,
            directorySkill: meta?.directory_skill ?? null,
            seedling: meta?.seedling ?? null,
          });
          if (buildForProduce !== null) await builds.reconcileLine(productId, buildForProduce.line, admin).catch(() => null);
        }
        context.onCacheUpdated?.(changedUris);
        const refreshed = await resolveExisting();
        return { ok: true, root: refreshed?.info ?? existing.info, updated: true, changed_uris: changedUris, searched, query };
      }

      if (admin === null || product.product.sync === undefined) {
        return {
          ok: false,
          root: null,
          searched: [{ kind: 'product_sync', location: productId, outcome: 'unavailable', detail: product.product.sync === undefined ? '产品包未声明构建来源 sync' : '缺少可用于只读拉取的管理员上下文' }],
          query,
        };
      }

      const typeLabels: Record<string, string> = await context.external.describeExternalTypes?.(admin).catch((): Record<string, string> => ({})) ?? {};
      const labelFor = (ext: string): string | undefined => {
        const parts = ext.split(':');
        return typeLabels[parts.slice(0, 2).join(':')] ?? typeLabels[parts[0] ?? ''];
      };
      const withLabel = (entry: EnsureVersionSearched): EnsureVersionSearched => {
        const label = entry.system_label ?? labelFor(entry.location);
        return label ? { ...entry, system_label: label } : entry;
      };
      const report = await syncProduct(context, builds, product, {
        by: admin,
        includeUnreleased: true,
        ...(target.build ? { targetBuilds: [target.build] } : {}),
        ...(target.line ? { targetLines: [target.line] } : {}),
        onDemand: true,
      });
      const searched: EnsureVersionSearched[] = [...(report.searched ?? [])].map(withLabel);
      const seenLocations = new Set(searched.map((s) => s.location));
      const seenSystems = new Set(searched.map((s) => s.kind));
      const after = await resolveExisting();
      if (after === null) {
        const resolvedLine = target.line || (target.build ? (await builds.resolve(productId, target.build))?.line ?? null : null);
        for (const producer of product.product.producers) {
          if (producer.unversioned === true) continue;
          for (const source of Object.values(producer.inputs)) {
            if (typeof source !== 'object' || source === null || !('external' in source) || typeof source.external !== 'string') continue;
            const kind = source.external.split(':')[0] ?? 'external';
            if (resolvedLine) {
              const extId = source.external.replaceAll('{line}', resolvedLine).replaceAll('{product}', productId);
              if (!extId.includes('{') && !seenLocations.has(extId)) {
                seenLocations.add(extId);
                seenSystems.add(kind);
                const probe = await context.external.read(extId, { principal: admin, run: null, purpose: 'knowledge probe absent version' }).catch(() => null);
                searched.push(withLabel({ kind, location: extId, outcome: probe?.ok ? 'searched' : 'absent', ...(probe && !probe.ok ? { detail: probe.reason } : {}) }));
                continue;
              }
            }
            if (!seenSystems.has(kind) && labelFor(source.external)) {
              seenSystems.add(kind);
              searched.push(withLabel({
                kind,
                location: source.external,
                outcome: 'absent',
                detail: '未先查到目标所属版本线，无法按版本线定位该来源',
              }));
            }
          }
        }
      }
      if (after !== null && context.dataDir) {
        const vKey = versionKeyOf(after.info.build, after.info.build?.line ?? target.line ?? null);
        const manifest = await findManifest(context.dataDir, productId, vKey, after.info.build?.line ?? target.line ?? null);
        if (manifest) {
          context.onCacheUpdated?.(manifest.originals.filter((o) => o.system !== 'cache').map((o) => o.uri));
        }
      }
      // Why the version asked for has no root: the sync's own failure; else what the report says of the build asked for (of the
      // build its tree would come from first, then of the name itself), or of the builds of the line asked for; else the plan's
      // own note. A row counts when the sync processed the build and made no root: failed, or registered by name only.
      let why: { reason: string; reason_code?: ProtocolCode } | null = report.error ? { reason: report.error } : null;
      let definite = false;
      if (after === null && why === null) {
        const rootless = report.builds.filter((row) => row.root === null && (row.outcome === 'failed' || row.outcome === 'registered'));
        // The plan read every page it asked for and ran to its end: what it lists is what the build source has.
        const complete = report.plan.done && report.plan.failed_reads.length === 0 && !report.plan.limits.rounds && !report.plan.limits.reads;
        if (target.build) {
          const asked = await builds.resolve(productId, target.build);
          const of = (name: string | undefined): SyncReport['builds'][number] | undefined => name === undefined ? undefined : rootless.find((row) => row.name === name);
          const row = of(asked?.base) ?? of(asked?.name) ?? of(target.build);
          if (row !== undefined) why = { reason: row.reason, ...(row.reason_code === undefined ? {} : { reason_code: row.reason_code }) };
          definite = row?.reason_code === 'SOURCE_ABSENT' || (complete && (row === undefined || row.outcome === 'registered'));
        } else {
          const rows = target.line ? rootless.filter((row) => row.line === target.line) : rootless;
          const absent = rows.length > 0 && rows.every((row) => row.reason_code === 'SOURCE_ABSENT');
          if (rows.length > 0) why = { reason: rows.length === 1 ? `构建 ${rows[0].name}：${rows[0].reason}` : `${rows.length} 个构建没有产出知识根，其中构建 ${rows[0].name}：${rows[0].reason}`, ...(absent ? { reason_code: 'SOURCE_ABSENT' } : {}) };
          definite = absent || (complete && rows.every((row) => row.outcome === 'registered'));
        }
        // No row speaks of the version: a page the plan could not read, else the plan's own note, is what the administrator can go by.
        if (why === null && report.plan.failed_reads.length > 0) why = { reason: `同步计划有 ${report.plan.failed_reads.length} 个页面没有读到，其中 ${report.plan.failed_reads[0].id}：${cutText(report.plan.failed_reads[0].reason, 300)}` };
        if (why === null && report.plan.note) why = { reason: `同步计划的说明：${cutText(report.plan.note, 600)}` };      }
      return {
        ok: after !== null,
        root: after?.info ?? null,
        updated: after !== null,
        searched,
        query,
        ...(after === null && why !== null ? why : {}),
        ...(after === null && definite ? { definite: true as const } : {}),
      };
    });
  };

  const memory=new MemoryDocuments(context,spaces);
  /**
   * The manual of a version that is not in its knowledge: the product pack declares which manuals each build has (producer
   * inputs the manual role gives, K01); a root made without any of them is asked of the system that holds them, with the
   * Hub's own reading identity, so that what is said is what the system answered and not what is missing from the root.
   */
  const manualOf = async (productId: string, root: string, by: Principal): Promise<ManualState | null> => {
    const product = (await context.packs.products()).find((p) => p.product.id === productId || p.id === productId) ?? null;
    if (product === null) return null;
    const info = (await builds.rootInfo(root)).find((row) => row.product === product.product.id && row.build !== null);
    if (info === undefined || info.build === null) return null;
    const declared = [...new Set(plannedSources(product, infoOf(info.build)).flatMap((source) => (source.external !== null && !source.many && ['cli_manual', 'app_manual'].includes(roleForSource(source.slot, source.external)) ? [source.external] : [])))];
    if (declared.length === 0) return null;
    const held = new Set(((await api.rootSources?.(root)) ?? []).map((source) => source.external));
    if (declared.some((external) => held.has(external))) return null;
    const admin = await activeAdmin(by);
    const labels: Record<string, string> = admin === null ? {} : (await context.external.describeExternalTypes?.(admin).catch((): Record<string, string> => ({}))) ?? {};
    const labelFor = (external: string): string | null => labels[external.split(':').slice(0, 2).join(':')] ?? labels[external.split(':')[0] ?? ''] ?? null;
    const asked: ManualState['asked'] = [];
    for (const external of declared) {
      const read = admin === null ? null : await context.external.read(external, { principal: admin, run: null, purpose: 'knowledge manual probe' }).catch(() => null);
      const outcome = read === null || !read.ok ? 'unavailable' : read.absent !== undefined ? 'absent' : read.artifacts.length > 0 ? 'present' : 'unavailable';
      asked.push({ external, label: labelFor(external), outcome });
    }
    const state = asked.some((row) => row.outcome === 'present') ? 'published' : asked.some((row) => row.outcome === 'unavailable') ? 'unknown' : 'absent';
    return { state, build: info.build.name, line: info.build.line, asked };
  };

  // The versions a root is the knowledge of: the bases of a reader that name that product (and line) are attached to it for him.
  const flows = new KnowledgeFlows(context, {
    rootScopes: async (root) => (await builds.rootInfo(root)).map((info) => ({ product: info.product, line: info.build?.line ?? null, build: info.build?.name ?? null })),
  });
  const personalSync=context.records.personalSync?new PersonalKnowledgeSync(context,spaces,memory,context.records.personalSync):undefined;
  const api: Knowledge = {
    personalSync,memory,
    spaces,
    flows,
    // ------------------------------------------------ KnowledgePort
    /** The context this service was created with (the seedling production and tests of this package reach for it). */
    __context: context,
    feeding,
    hasRoot: (product: string) => builds.hasRoot(product),
    restoreFromCache,
    ensureVersionReady,
    manualOf,
    cachedManifests: (product?: string) => listProductManifests(context.dataDir, product),
    subscribeCacheUpdates: (listener: (uris: readonly string[]) => void) => {
      cacheListeners.add(listener);
      return () => {
        cacheListeners.delete(listener);
      };
    },
    async builds(product: string, filter: { line?: string; released?: boolean } = {}): Promise<KnownBuild[]> {
      return (await builds.known(product)).filter(
        (build) => (filter.line === undefined || build.line === filter.line) && (filter.released === undefined || (build.released_at !== null) === filter.released),
      );
    },
    resolveBuild: (product, name) => builds.resolve(product, name),
    async unversionedRoot(product) {
      const info = await builds.currentRoot(product, null);
      if (info === null) return null;
      const body = await store.composition(info.composition);
      if (body === null || body.build !== null || body.version !== null) throw new Error('不分版本的根缺少对应的组成；恢复组成后重新读取');
      return { ...info, source_count: body.sources.length + (body.parts?.sources ?? []).reduce((n, p) => n + p.rows, 0) };
    },
    currentRoot: (product, line) => builds.currentRoot(product, line),
    seedlingRoot: (product, line) => seedlingInfo(product, line),
    rootForRead,
    rootOfBuild: (product, name) => builds.rootOfBuild(product, name),
    rootInfo: (root) => builds.rootInfo(root),
    rootSources: (root: string): Promise<RootSource[]> => withReadCache(async () => {
      const compositions = await reading.compositionsOf(root);
      const out: RootSource[] = [];
      for (const c of compositions) {
        for (const s of await c.sources()) {
          if (!out.some((existing) => existing.sha256 === s.sha256)) out.push(s);
        }
      }
      return out;
    }),
    catalog: (root, catalogId, selection): Promise<CatalogView | null> => withReadCache(()=>reading.catalog(root, catalogId, selection)),
    sameCatalog: (from, to, catalogId): Promise<boolean | null> => withReadCache(async () => {
      const [a, b] = await Promise.all([reading.catalogMembers(from, catalogId), reading.catalogMembers(to, catalogId)]);
      if (a === null || b === null) return null;
      // Members by path and syntax, as the impact view counts a change of a catalog (views.ts impact): the descriptive fields of a member are not its syntax.
      const keys = (members: ReadonlyMap<string, { path: string; canon: string }>): string[] => [...members.values()].map((member) => member.path + '\u0000' + member.canon).sort();
      const [x, y] = [keys(a.members), keys(b.members)];
      return a.declaration.entry_kind === b.declaration.entry_kind && x.length === y.length && x.every((key, index) => key === y[index]);
    }),
    reading: <T>(operation: () => Promise<T>): Promise<T> => withReadCache(operation),
    treeReader: (lock?: TreeLock | null): TreeReader => {
      const productTree=reading.treeReader(lock??null), scoped=spaces.treeReader();
      const reader:TreeReader={...productTree,
        read:async(root,path,entry,who)=>await spaces.version(root)?scoped.read(root,path,entry,who):productTree.read(root,path,entry,who),
        hasRoot:async(root,who)=>await spaces.version(root)?scoped.hasRoot!(root,who):productTree.hasRoot!(root,who),
      };
      return {...reader,read:(...args)=>withReadCache(()=>reader.read(...args)),readEntry:(...args)=>withReadCache(()=>reader.readEntry(...args)),...(reader.hasRoot?{hasRoot:(...args:Parameters<NonNullable<TreeReader['hasRoot']>>)=>withReadCache(()=>reader.hasRoot!(...args))}:{})};
    },
    getNodes:async(query:NodesQuery,reader:Principal):Promise<NodesPage|null>=>withReadCache(async()=>{
      if(await spaces.version(query.root))return withoutEmptyConditions(await spaces.getNodes(query,reader));
      // Establish permission before even decoding a contribution cursor.
      if(!(await reading.mayReadRoot(reader,query.root)))return null;
      const page=await contributionNodes(context,reading,contributions,query,reader);if(!page)return null;
      const paths=page.nodes.map(node=>node.path),products=paths.length?await reading.productsOfRoot(query.root):[];const rows=[];for(const product of products)rows.push(...await feeding.entriesAtNodes(reader,product,query.root,paths,query.feeding_offset?.offset??Number.MAX_SAFE_INTEGER));
      for(const node of page.nodes){const relevant=rows.filter(row=>row.validity==='valid'&&row.body.root===query.root&&(row.body.path===node.path||row.body.path===null&&node.path==='/'||Array.isArray(row.body.commands)&&row.body.commands.some((command:Record<string,unknown>)=>command.path===node.path)));const references=[];for(const row of relevant){if(references.length===100)break;const ref={object:row.body.object,reference:'rec:'+row.record};if(canonicalSize(page)+canonicalSize(references)+canonicalSize(ref)>context.limits.pageBytes-1024)break;references.push(ref);}if(relevant.length){node.feeding_objects=references;node.feeding_complete=references.length===relevant.length;if(!node.feeding_complete)page.coverage={...page.coverage,complete:false,note:[page.coverage.note,'喂入引用达到本页预算；从知识 index/facets 视图读取完整范围'].filter(Boolean).join('；')};}}
      return withoutEmptyConditions(page);
    }),
    subtree: (query, reader) => withReadCache(async () => {
      if (await spaces.version(query.root)) return null;
      const nodes = await reading.subtreeNodes(query, reader);
      if (nodes === null) return null;
      const out: NodesPage['nodes'] = [];
      for await (const node of nodes) out.push({ ...node, entries: node.entries.map(withoutEmptyApplicability) });
      return out;
    }),
    diffRoots: (from, to): Promise<RootDiff | null> => withReadCache(()=>reading.diff(from, to)),
    diffEntries: (from: string, to: string, diffOptions: { kinds: readonly EntryKind[]; limit?: number }): Promise<EntryDiff | null> => withReadCache(()=>reading.diffEntries(from, to, diffOptions)),

    // ------------------------------------------------ extras
    produceTree: (input) => produceTree(context, input),
    syncProduct: (product, syncOptions = {}) => syncOne(product, syncOptions),
    scheduleSync(product,options){
      return scheduleSync(signal=>syncOne(product,{...options.sync,signal}),{intervalMs:options.intervalMs,onReport:options.onReport,onError:async()=>{await requestKnowledgeFact(context,{kind:'repair',subject:product.product.id,missing:'定时知识同步未能完成',action:'管理员核对该产品同步动作的错误并修复后重新同步',inputs:[]});}});
    },
    lockRoot: async (product, target) => (await rootForRead(product, target))?.info ?? null,
    moveRoot: (product, line, expected, root, cause, moveOptions) => builds.moveRoot(product, line, expected, root, cause, moveOptions),
    async reconcileLine(product, line, by) {
      const account = await requireAdmin(context, by, '移动当前根');
      return builds.reconcileLine(product, line, account);
    },
    provenanceOf: (reference, reader) => withReadCache(()=>reading.provenanceOf(reference, reader)),
    calibration: {
      state: (kind, model) => calibration.state(kind, model),
      threshold: (kind, model) => calibration.threshold(kind, model),
      addLabelled: (by, input) => calibration.addLabelled(by, input),
      buildCalibrationSet,
    },
    placement: {
      get model() {
        return placer.model;
      },
      place: (spans, tree, placeOptions) => placer.place(spans, tree, placeOptions),
    },
    layers: { observations, contributions },
    views,
    store,
  };
  return api;
}
