// Three-layer out-of-DB knowledge cache (02-4 & 08-3):
// Layer 1 (<dataDir>/objects): immutable content-addressed raw copies + preserved historical digests (never cleared by reset).
// Layer 2 (<dataDir>/knowledge-cache/manifests/<product>/<version>.json): knowledge-version-manifest@1 per version/build.
// Layer 3 (PostgreSQL): deterministically recomputed tree/seedling/index from Layers 1+2 offline after DB reset, or refreshed
// selectively on upstream ETag/Last-Modified/hash changes without re-downloading unchanged sources.
import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  KnowledgeVersionManifest,
  type KnowledgeVersionManifestOriginal,
} from '../../contracts/src/knowledge.ts';
import type { BuildInfo } from '../../contracts/src/product.ts';
import type {
  CacheRestoreResult,
  ExternalRead,
  ExternalReadContext,
  ExternalReadHttpMeta,
  ExternalReaderPort,
  ProductHandle,
} from '../ports.ts';
import {
  canonicalBytes,
  canonicalize,
  sha256Hex,
  type ActionBody,
  type Principal,
  type SourceArtifact,
  type Transaction,
} from '../records/api.ts';
import { Builds } from './builds.ts';
import type { KnowledgeContext } from './context.ts';
import { produceTree } from './produce.ts';
import { knowledgeSourceLoader } from './sources.ts';
import { ACTION, COMPONENTS, INDEX, type ProduceDetail } from './store.ts';

const MANIFEST_SCHEMA = 'knowledge-version-manifest@1';
const CACHE_META_SCHEMA = 'knowledge-cache-meta@1';
const CACHE_SYSTEM = 'cache';
const META_EXTERNAL_ID = 'cache:meta';
const HISTORY_LIMIT = 200;

export interface CacheOriginalRecord {
  role: KnowledgeVersionManifestOriginal['role'];
  external_id: string;
  sha256: string;
  size: number;
  media_type: string;
  revision?: {
    etag?: string | null;
    last_modified?: string | null;
    revision_id?: string | null;
    content_length?: number | null;
  };
  fetched_at?: string;
  checked_at?: string | null;
}

export interface CacheSeedlingMeta {
  line: string;
  basis: string;
  roles: Record<'command-tree' | 'cli-manual' | 'app-manual', { producer: string; slot: string }>;
  revisions: { cli?: string | null; app?: string | null };
}

export interface CacheMetaDocument {
  schema: typeof CACHE_META_SCHEMA;
  product: string;
  pack: { id: string; version: string; digest?: string };
  build: BuildInfo | null;
  producers?: string[];
  overlay_sources?: BuildInfo['sources'] | null;
  directory_skill?: ProduceDetail['directory_skill'] | null;
  seedling: CacheSeedlingMeta | null;
  history: Array<{
    role: KnowledgeVersionManifestOriginal['role'];
    external_id: string;
    system: string;
    sha256: string;
    size: number;
    media_type: string;
    captured_at: string;
  }>;
}

export interface CapturedHttpMeta {
  sha256: string;
  media_type: string;
  size: number;
  revision_id: string | null;
  http_meta?: ExternalReadHttpMeta;
  fetched_at: string;
}

/** Wraps an ExternalReaderPort to record per-external SHA-256 and HTTP ETag/Last-Modified validators as reads happen. */
export function trackExternalMeta(
  external: ExternalReaderPort,
  now: () => Date,
): { external: ExternalReaderPort; meta: Map<string, CapturedHttpMeta>; reads: Array<{ external: string; ok: boolean; reason?: string }> } {
  const meta = new Map<string, CapturedHttpMeta>();
  const reads: Array<{ external: string; ok: boolean; reason?: string }> = [];
  const wrapped: ExternalReaderPort = {
    accepts: (id, ctx) => external.accepts(id, ctx),
    ...(external.acceptedTypes ? { acceptedTypes: (p: Principal) => external.acceptedTypes!(p) } : {}),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      const read: (typeof reads)[number] = { external: id, ok: false };
      reads.push(read);
      const result = await external.read(id, ctx);
      read.ok = result.ok;
      if (!result.ok) read.reason = result.reason;
      if (result.ok) {
        const artifact = result.artifacts.find((item) => item.name === 'original') ?? result.artifacts[0];
        if (artifact !== undefined) {
          meta.set(id, {
            sha256: artifact.artifact.body.sha256,
            media_type: artifact.artifact.body.media_type,
            size: artifact.artifact.body.size,
            revision_id: result.revision,
            ...(result.http_meta ? { http_meta: result.http_meta } : {}),
            fetched_at: now().toISOString(),
          });
        }
      }
      return result;
    },
  };
  return { external: wrapped, meta, reads };
}

function safeSegment(value: string): string {
  const clean = value.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'v';
  return `${clean}-${createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 12)}`;
}

export function manifestsRoot(dataDir: string): string {
  return join(dataDir, 'knowledge-cache', 'manifests');
}

export function manifestDirectory(dataDir: string, product: string): string {
  return join(manifestsRoot(dataDir), safeSegment(product));
}

export function manifestPath(dataDir: string, product: string, versionKey: string): string {
  return join(manifestDirectory(dataDir, product), `${safeSegment(versionKey)}.json`);
}

export function versionKeyOf(build: BuildInfo | null, line?: string | null): string {
  if (build !== null) return build.name;
  if (line) return `line:${line}`;
  return 'unversioned';
}

export function externalSystemOf(external: string): string {
  const colon = external.indexOf(':');
  return colon > 0 ? external.slice(0, colon) : CACHE_SYSTEM;
}

export function externalResourceUri(external: string): string {
  const system = externalSystemOf(external);
  const rest = external.indexOf(':') > 0 ? external.slice(system.length + 1) : external;
  return `circle-knowledge://${encodeURIComponent(system)}/${rest.split(':').map(encodeURIComponent).join('/')}`;
}

export function roleForSource(slot: string, external: string): KnowledgeVersionManifestOriginal['role'] {
  if (external.startsWith('manual:cli:') || slot === 'cli') return 'cli_manual';
  if (external.startsWith('manual:app:') || slot === 'app') return 'app_manual';
  if (slot === 'tree' || external.includes(':command') || external.includes('command_tree')) return 'command_tree';
  if (slot.includes('spec') || external.includes(':spec')) return 'spec';
  if (slot.includes('glossary')) return 'glossary';
  return 'other';
}

async function writeAtomicJson(path: string, value: unknown): Promise<void> {
  const dir = join(path, '..');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {});
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`;
  const body = `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, path);
  await chmod(path, 0o600).catch(() => {});
}

export async function readManifestAt(path: string): Promise<KnowledgeVersionManifest | null> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8'));
    const parsed = KnowledgeVersionManifest.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function listProductManifests(dataDir: string | null | undefined, product?: string): Promise<KnowledgeVersionManifest[]> {
  if (!dataDir) return [];
  const root = manifestsRoot(dataDir);
  let productDirs: string[];
  try {
    if (product !== undefined) {
      productDirs = [manifestDirectory(dataDir, product)];
    } else {
      const entries = await readdir(root, { withFileTypes: true });
      productDirs = entries.filter((e) => e.isDirectory()).map((e) => join(root, e.name));
    }
  } catch {
    return [];
  }
  const out: KnowledgeVersionManifest[] = [];
  for (const dir of productDirs) {
    let files: string[];
    try {
      files = await readdir(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const manifest = await readManifestAt(join(dir, file));
      if (manifest !== null && (product === undefined || manifest.product === product)) out.push(manifest);
    }
  }
  return out.sort((a, b) => a.product.localeCompare(b.product) || a.version_key.localeCompare(b.version_key));
}

export async function readCacheMeta(context: KnowledgeContext, manifest: KnowledgeVersionManifest): Promise<CacheMetaDocument | null> {
  const entry = manifest.originals.find((row) => row.system === CACHE_SYSTEM && row.external_id === META_EXTERNAL_ID);
  if (entry === undefined) return null;
  const bytes = await context.records.objects.get(entry.sha256);
  if (bytes === null || bytes.byteLength !== entry.size || sha256Hex(bytes) !== entry.sha256) return null;
  try {
    const parsed = JSON.parse(Buffer.from(bytes).toString('utf8')) as CacheMetaDocument;
    if (parsed?.schema !== CACHE_META_SCHEMA || parsed.product !== manifest.product) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Whether a read now gives the original that was kept by this digest. The digest kept is that of the artifact a production or a run read: for a directory
 * listing the projected content, not the response as received. So the original is the same when any artifact of the read has that digest.
 */
export const sameOriginal = (artifacts: ReadonlyArray<{ artifact: { body: { sha256: string } } }>, sha256: string): boolean => artifacts.some((item) => item.artifact.body.sha256 === sha256);

export async function findManifest(
  dataDir: string | null | undefined,
  product: string,
  versionKey: string,
  line?: string | null,
): Promise<KnowledgeVersionManifest | null> {
  if (!dataDir) return null;
  const direct = await readManifestAt(manifestPath(dataDir, product, versionKey));
  if (direct !== null) return direct;
  if (!line) return null;
  const all = await listProductManifests(dataDir, product);
  return all.find((m) => m.line === line && m.originals.some((o) => o.system === CACHE_SYSTEM)) ?? null;
}

export interface SaveVersionManifestInput {
  product: ProductHandle;
  build: BuildInfo | null;
  line: string | null;
  versionKey: string;
  originals: CacheOriginalRecord[];
  producers?: string[];
  overlaySources?: BuildInfo['sources'] | null;
  directorySkill?: ProduceDetail['directory_skill'] | null;
  seedling?: CacheSeedlingMeta | null;
}

/** Persists Layer 1 meta + Layer 2 knowledge-version-manifest@1 while preserving historical sha256 digests. */
export async function saveVersionManifest(
  context: KnowledgeContext,
  input: SaveVersionManifestInput,
): Promise<KnowledgeVersionManifest | null> {
  if (!context.dataDir) return null;
  const nowIso = context.now().toISOString();
  const productId = input.product.product.id;
  const filePath = manifestPath(context.dataDir, productId, input.versionKey);
  const existing = await readManifestAt(filePath);
  const prevMeta = existing ? await readCacheMeta(context, existing) : null;

  const history = [...(prevMeta?.history ?? [])];
  const seenHistory = new Set(history.map((h) => `${h.external_id}:${h.sha256}`));
  if (existing !== null) {
    const nextByExt = new Map(input.originals.map((row) => [row.external_id, row.sha256]));
    for (const prev of existing.originals) {
      if (prev.system === CACHE_SYSTEM || !prev.external_id) continue;
      const nextSha = nextByExt.get(prev.external_id);
      if (nextSha !== undefined && nextSha !== prev.sha256) {
        const key = `${prev.external_id}:${prev.sha256}`;
        if (!seenHistory.has(key)) {
          seenHistory.add(key);
          history.push({
            role: prev.role,
            external_id: prev.external_id,
            system: prev.system,
            sha256: prev.sha256,
            size: prev.size,
            media_type: prev.media_type,
            captured_at: prev.fetched_at,
          });
        }
      }
    }
  }
  const boundedHistory = history.slice(-HISTORY_LIMIT);

  const metaDoc: CacheMetaDocument = {
    schema: CACHE_META_SCHEMA,
    product: productId,
    pack: { id: input.product.id, version: input.product.version, digest: input.product.digest },
    build: input.build,
    ...(input.producers ? { producers: input.producers } : {}),
    ...(input.overlaySources ? { overlay_sources: input.overlaySources } : {}),
    ...(input.directorySkill ? { directory_skill: input.directorySkill } : {}),
    seedling: input.seedling ?? null,
    history: boundedHistory,
  };
  const metaBytes = canonicalBytes(metaDoc);
  const metaStored = await context.records.objects.put(metaBytes, 'application/json');

  const originals: KnowledgeVersionManifestOriginal[] = input.originals.map((item) => ({
    role: item.role,
    uri: externalResourceUri(item.external_id),
    system: externalSystemOf(item.external_id),
    external_id: item.external_id,
    sha256: item.sha256,
    size: item.size,
    media_type: item.media_type,
    revision: {
      etag: item.revision?.etag ?? null,
      last_modified: item.revision?.last_modified ?? null,
      revision_id: item.revision?.revision_id ?? null,
      content_length: item.revision?.content_length ?? item.size,
    },
    fetched_at: item.fetched_at ?? nowIso,
    checked_at: item.checked_at === undefined ? nowIso : item.checked_at,
  }));

  originals.push({
    role: 'other',
    uri: `circle-cache://${encodeURIComponent(productId)}/${encodeURIComponent(input.versionKey)}/meta.json`,
    system: CACHE_SYSTEM,
    external_id: META_EXTERNAL_ID,
    sha256: metaStored.sha256,
    size: metaBytes.byteLength,
    media_type: 'application/json',
    revision: { etag: null, last_modified: null, revision_id: null, content_length: metaBytes.byteLength },
    fetched_at: nowIso,
    checked_at: nowIso,
  });

  const manifest = KnowledgeVersionManifest.parse({
    schema: MANIFEST_SCHEMA,
    product: productId,
    version_key: input.versionKey,
    line: input.line,
    build: input.build?.name ?? null,
    product_pack: `${input.product.id}@${input.product.version}`,
    originals,
    updated_at: nowIso,
  });
  await writeAtomicJson(filePath, manifest);
  return manifest;
}

const VALID_EXTERNAL_ID = /^[a-z][a-z0-9-]{0,31}:[a-z][a-z0-9-]{0,31}:.{1,400}$/;

async function reingestCachedObject(
  context: KnowledgeContext,
  admin: Principal,
  productId: string,
  externalId: string,
  system: string,
  sha256: string,
  size: number,
  mediaType: string,
): Promise<SourceArtifact | null> {
  const bytes = await context.records.objects.get(sha256);
  if (bytes === null || bytes.byteLength !== size || sha256Hex(bytes) !== sha256) return null;
  await context.records.objects.put(bytes, mediaType);
  const origin = VALID_EXTERNAL_ID.test(externalId)
    ? { read: { object: externalId, resource: system, action: null } }
    : { generated: { generator: 'knowledge.cache@1', inputs: [] as string[], read_back: null } };
  return context.records.artifacts.ingest({
    bytes,
    mediaType,
    origin,
    author: { user: null },
    provenanceType: 'observed',
    visibility: { readers: [admin.id], admins: true, packs: [], shareable: false },
    name: externalId,
  });
}

function seedlingPointerName(product: string, line: string): string {
  return `knowledge.seedling.${product}.${line}`;
}

/**
 * Reconstructs Layer 3 PG knowledge state offline from Layer 1 `<dataDir>/objects` and Layer 2 manifests
 * without issuing any network requests (`02-4`). Sets `knowledge.cache_restored` so offline reads serve cleanly.
 */
export async function hydrateOfflineProduct(
  context: KnowledgeContext,
  builds: Builds,
  product: ProductHandle,
  admin: Principal,
): Promise<CacheRestoreResult[]> {
  if (!context.dataDir) return [];
  const productId = product.product.id;
  const manifests = await listProductManifests(context.dataDir, productId);
  if (manifests.length === 0) return [];
  const results: CacheRestoreResult[] = [];
  const touchedLines = new Set<string>();

  for (const manifest of manifests) {
    const meta = await readCacheMeta(context, manifest);
    if (meta === null) {
      results.push({ product: productId, version_key: manifest.version_key, restored: false, root: null, reason: '缺少或损坏库外缓存元数据' });
      continue;
    }
    const existingBuild = meta.build ? await builds.rootOfBuild(productId, meta.build.name) : null;
    if (existingBuild !== null) {
      results.push({ product: productId, version_key: manifest.version_key, restored: false, root: existingBuild.root, reason: '已有构建根' });
      continue;
    }

    const preloaded = new Map<string, { artifact: SourceArtifact; revision: string | null }>();
    let missingOriginal: string | null = null;
    for (const orig of manifest.originals) {
      if (orig.system === CACHE_SYSTEM) continue;
      const extId = orig.external_id ?? '';
      const artifact = await reingestCachedObject(context, admin, productId, extId, orig.system, orig.sha256, orig.size, orig.media_type);
      if (artifact === null) {
        missingOriginal = extId || orig.sha256;
        break;
      }
      preloaded.set(extId, { artifact, revision: orig.revision.revision_id ?? null });
    }
    for (const hist of meta.history ?? []) {
      await reingestCachedObject(context, admin, productId, hist.external_id, hist.system, hist.sha256, hist.size, hist.media_type).catch(() => null);
    }
    if (missingOriginal !== null) {
      results.push({ product: productId, version_key: manifest.version_key, restored: false, root: null, reason: `缺少库外原件 ${missingOriginal}` });
      continue;
    }

    const offlineExternal: ExternalReaderPort = {
      accepts: async (id) => preloaded.has(id),
      read: async (id) => {
        const hit = preloaded.get(id);
        if (hit === undefined) return { ok: false, id, reason: `离线缓存恢复：未缓存外部来源 ${id}` };
        return { ok: true, id, revision: hit.revision, artifacts: [{ name: 'original', artifact: hit.artifact }], manifest: hit.artifact.digest };
      },
    };
    const offlineCtx: KnowledgeContext = { ...context, external: offlineExternal };
    const loader = knowledgeSourceLoader(offlineCtx, admin, 'knowledge cache restore');

    if (meta.build !== null) {
      await builds.record(productId, { id: product.id, version: product.version, digest: product.digest }, meta.build, null, null);
    }

    const produced = await produceTree(offlineCtx, {
      product,
      build: meta.build ? { ...meta.build, root: null } : null,
      by: admin,
      loader,
      ...(meta.producers ? { producers: meta.producers } : {}),
      ...(meta.overlay_sources ? { sources: meta.overlay_sources } : {}),
      ...(meta.directory_skill ? { directorySkill: meta.directory_skill } : {}),
    });

    if (!produced.ok || produced.root === null || produced.composition === null || produced.action === null) {
      results.push({ product: productId, version_key: manifest.version_key, restored: false, root: null, reason: produced.reason ?? '离线重算树失败' });
      continue;
    }

    // Mark offline cache reconstruction so post-rebuild queries serve Layer 1+3 with 0 HTTP calls.
    const nowIso = context.now().toISOString();
    await context.store.putAction({
      action: ACTION.generate,
      run: null,
      item: null,
      inputs: [],
      component: COMPONENTS.produce,
      lease: null,
      started_at: nowIso,
      ended_at: nowIso,
      result: 'completed',
      error_code: null,
      acceptance: null,
      codes: [],
      detail: { cache_restored: true, product: productId, root: produced.root, version_key: manifest.version_key, produced_action: produced.action },
    }, [{ key: 'knowledge.cache_restored', value: `${productId}/${produced.root}` }]);

    if (meta.seedling !== null && meta.build !== null) {
      const origin = manifest.originals
        .filter((o) => o.role === 'command_tree' || o.role === 'cli_manual' || o.role === 'app_manual')
        .map((o) => {
          const role = o.role === 'command_tree' ? 'command-tree' : o.role === 'cli_manual' ? 'cli-manual' : 'app-manual';
          const ref = meta.seedling!.roles[role];
          const rev = role === 'cli-manual' ? (meta.seedling!.revisions.cli ?? null) : role === 'app-manual' ? (meta.seedling!.revisions.app ?? null) : null;
          return { role, producer: ref.producer, slot: ref.slot, external: o.external_id ?? '', sha256: o.sha256, revision: rev };
        })
        .sort((a, b) => a.role.localeCompare(b.role));

      const seedlingClaim = await context.store.putClaim('seedling@1', 'projected', {
        product: productId,
        line: meta.seedling.line,
        root: produced.root,
        composition: produced.composition,
        build: meta.build.name,
        origin,
        parent: null,
        basis: meta.seedling.basis.slice(0, 500),
      }, [
        { key: INDEX.seedling, value: `${productId}/${meta.seedling.line}` },
        { key: INDEX.seedlingRoot, value: `${productId}/${produced.root}` },
      ]);
      const pointerName = seedlingPointerName(productId, meta.seedling.line);
      const current = await context.records.pointers.get(pointerName);
      if (current === null || current.target !== produced.root) {
        await context.records.store.withTransaction(async (tx: Transaction) => {
          const move = await context.records.pointers.move({
            name: pointerName,
            expected: current?.target ?? null,
            next: produced.root as string,
            by: { id: admin.id, name: admin.name, role: admin.role },
            run: null,
            component: 'knowledge.seedling@1',
            note: `离线恢复树苗 rec:${seedlingClaim.digest}；生产动作 rec:${produced.action}`,
          }, tx);
          if (move.moved) {
            await context.store.putPointerMove({
              product: productId,
              line: meta.seedling!.line,
              pointer: pointerName,
              expected: current?.target ?? null,
              root: produced.root as string,
              build: meta.build!.name,
              composition: seedlingClaim.digest,
              move: move.action.digest,
              version: move.pointer.version,
              cause: `rec:${produced.action}`,
            }, tx);
          }
        });
      }
    } else if (meta.build !== null) {
      touchedLines.add(meta.build.line);
    }

    results.push({ product: productId, version_key: manifest.version_key, restored: true, root: produced.root });
  }

  for (const line of [...touchedLines].sort()) {
    await builds.reconcileLine(productId, line, admin).catch(() => null);
  }
  return results;
}

/** True when this root was reconstructed offline from Layer 1+2 and has not been superseded by a live online sync. */
export async function isOfflineRestoredRoot(context: KnowledgeContext, product: string, root: string): Promise<boolean> {
  const restored = await context.store.newest<ActionBody>({ key: 'knowledge.cache_restored', value: `${product}/${root}`, kind: 'action' });
  if (restored === null) return false;
  const detail = restored.body?.detail as Record<string, unknown> | undefined;
  const producedAction = typeof detail?.produced_action === 'string' ? detail.produced_action : null;
  if (producedAction === null) return false;
  const latest = await context.store.newest<ActionBody>({ key: INDEX.produceRoot, value: root, kind: 'action' });
  return latest === null || latest.digest === producedAction;
}

/** Ensures Layer 1 objects and Layer 3 metadata from a build/composition are captured cleanly into Layer 2 manifest. */
export function originalsFromProduction(
  context: KnowledgeContext,
  sources: ProduceDetail['sources'],
  artifactBySha: ReadonlyMap<string, SourceArtifact>,
  metaMap: ReadonlyMap<string, CapturedHttpMeta>,
): CacheOriginalRecord[] {
  const byExt = new Map<string, CacheOriginalRecord>();
  for (const row of sources) {
    if (byExt.has(row.external)) continue;
    const captured = metaMap.get(row.external);
    const artifact = artifactBySha.get(row.sha256);
    const size = captured?.size ?? artifact?.body.size ?? 0;
    const mediaType = captured?.media_type ?? artifact?.body.media_type ?? 'application/octet-stream';
    byExt.set(row.external, {
      role: roleForSource(row.slot, row.external),
      external_id: row.external,
      sha256: row.sha256,
      size,
      media_type: mediaType,
      revision: {
        etag: captured?.http_meta?.etag ?? null,
        last_modified: captured?.http_meta?.last_modified ?? null,
        revision_id: captured?.revision_id ?? null,
        content_length: size,
      },
      fetched_at: captured?.fetched_at ?? context.now().toISOString(),
      checked_at: context.now().toISOString(),
    });
  }
  return [...byExt.values()];
}

export async function loadArtifactsBySha(
  context: KnowledgeContext,
  sources: ReadonlyArray<{ sha256: string }>,
): Promise<Map<string, SourceArtifact>> {
  const out = new Map<string, SourceArtifact>();
  for (const s of sources) {
    if (out.has(s.sha256)) continue;
    const recs = await context.records.artifacts.records(s.sha256);
    if (recs.length > 0) out.set(s.sha256, recs[recs.length - 1]);
  }
  return out;
}

export { canonicalize };
