// Multi-pack bundle discovery, dependency closure checking and topological ordering for both web upload staging and
// `circle-hub pack publish <dir>`. Single-pack uploads preserve existing single-pack error handling while still checking
// declared dependencies (`dependencies`, `embeds`, `from_runs`) when closure is checked.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { isPackKind, type PackKind } from '../../contracts/generated/vocabulary.ts';
import type { EmbeddedModule, SkillDependency } from '../../contracts/src/pack.ts';
import { canonicalBytes, sha256Hex } from '../records/api.ts';
import { MANIFEST_FILE, manifestDigest } from '../runs/api.ts';

const SKIP_DIRS = new Set(['__MACOSX', '.git', 'node_modules']);
const MAX_SCAN_DEPTH = 8;
const MAX_BUNDLE_PACKS = 128;

export interface BundleDependency {
  via: 'dependencies' | 'embeds' | 'from_runs';
  pack: string;
  version: string | null;
  personalSpace: boolean;
}

export interface DiscoveredPack {
  dir: string;
  relativePath: string;
  id: string;
  version: string;
  kind: PackKind;
  digest: string;
  dependencies: BundleDependency[];
}

export interface DiscoveredBundle {
  mode: 'single' | 'bundle';
  packs: DiscoveredPack[];
}

export interface PublishedPackRef {
  id: string;
  version: string;
  kind: PackKind;
  digest: string;
  withdrawn?: boolean;
  space?: string;
}

export interface MissingPackDependency {
  pack: string;
  version: string | null;
  ref: string;
  via: BundleDependency['via'];
  requiredBy: string;
}

export interface PlannedBundle {
  ordered: DiscoveredPack[];
  missing: MissingPackDependency[];
  duplicate: string | null;
  cycle: string | null;
}

export class PackBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackBundleError';
  }
}

async function readWorkflowFromRuns(packDir: string): Promise<BundleDependency[]> {
  try {
    const raw = JSON.parse(await readFile(join(packDir, 'workflow.json'), 'utf8')) as { inputs?: unknown };
    if (!Array.isArray(raw?.inputs)) return [];
    const deps: BundleDependency[] = [];
    for (const row of raw.inputs) {
      if (!row || typeof row !== 'object') continue;
      const fromRuns = (row as { from_runs?: unknown }).from_runs;
      if (fromRuns && typeof fromRuns === 'object' && typeof (fromRuns as { pack?: unknown }).pack === 'string') {
        deps.push({ via: 'from_runs', pack: (fromRuns as { pack: string }).pack, version: null, personalSpace: false });
      }
    }
    return deps;
  } catch {
    return [];
  }
}

async function parseDiscoveredPack(packDir: string, rootDir: string): Promise<DiscoveredPack | null> {
  let rawText: string;
  try {
    rawText = await readFile(join(packDir, MANIFEST_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new PackBundleError(`读不出 ${relative(rootDir, packDir) || '.'} 里的 ${MANIFEST_FILE}`);
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new PackBundleError(`${relative(rootDir, packDir) || '.'}/${MANIFEST_FILE} 不是有效的 JSON`);
  }
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    typeof manifest.id !== 'string' ||
    typeof manifest.version !== 'string' ||
    !isPackKind(manifest.kind)
  ) {
    throw new PackBundleError(`${relative(rootDir, packDir) || '.'}/${MANIFEST_FILE} 缺少有效的 id、version 或 kind`);
  }
  const deps: BundleDependency[] = [];
  if (Array.isArray(manifest.dependencies)) {
    for (const item of manifest.dependencies as SkillDependency[]) {
      if (item && typeof item === 'object' && typeof item.pack === 'string') {
        deps.push({
          via: 'dependencies',
          pack: item.pack,
          version: typeof item.version === 'string' ? item.version : null,
          personalSpace: typeof item.space === 'string' && item.space !== 'team',
        });
      }
    }
  }
  if (Array.isArray(manifest.embeds)) {
    for (const item of manifest.embeds as EmbeddedModule[]) {
      if (item && typeof item === 'object' && typeof item.pack === 'string') {
        deps.push({
          via: 'embeds',
          pack: item.pack,
          version: typeof item.version === 'string' ? item.version : null,
          personalSpace: false,
        });
      }
    }
  }
  deps.push(...(await readWorkflowFromRuns(packDir)));
  return {
    dir: packDir,
    relativePath: relative(rootDir, packDir) || '.',
    id: manifest.id,
    version: manifest.version,
    kind: manifest.kind,
    digest: manifestDigest(manifest),
    dependencies: deps,
  };
}

/**
 * Discovers packs in `rootDir`: if `rootDir/pack.json` exists, returns single mode; otherwise walks subdirectories
 * looking for pack folders without descending into nested subdirectories of a discovered pack.
 */
export async function discoverPackBundle(rootDir: string, options: { strictSingle?: boolean } = {}): Promise<DiscoveredBundle | null> {
  const rootManifest = join(rootDir, MANIFEST_FILE);
  const rootStat = await lstat(rootManifest).catch(() => null);
  if (rootStat !== null) {
    if (rootStat.isSymbolicLink() || !rootStat.isFile()) {
      throw new PackBundleError(`${MANIFEST_FILE} 不是普通文件`);
    }
    try {
      const single = await parseDiscoveredPack(rootDir, rootDir);
      return single === null ? null : { mode: 'single', packs: [single] };
    } catch (error) {
      if (!options.strictSingle && error instanceof PackBundleError) return null;
      throw error;
    }
  }

  const found: DiscoveredPack[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_SCAN_DEPTH) {
      throw new PackBundleError(`目录层级超过 ${MAX_SCAN_DEPTH} 层，请整理组合包目录结构后再上传`);
    }
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const child = join(dir, entry.name);
      const info = await lstat(child);
      if (info.isSymbolicLink()) throw new PackBundleError(`目录里包含符号链接：${relative(rootDir, child)}`);
      if (!info.isDirectory()) continue;
      const manifestPath = join(child, MANIFEST_FILE);
      const manifestStat = await lstat(manifestPath).catch(() => null);
      if (manifestStat !== null) {
        if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
          throw new PackBundleError(`${relative(rootDir, manifestPath)} 不是普通文件`);
        }
        const pack = await parseDiscoveredPack(child, rootDir);
        if (pack !== null) {
          found.push(pack);
          if (found.length > MAX_BUNDLE_PACKS) {
            throw new PackBundleError(`一次上传的包数量超过上限 ${MAX_BUNDLE_PACKS}`);
          }
        }
        continue;
      }
      await walk(child, depth + 1);
    }
  };
  await walk(rootDir, 1);
  if (found.length === 0) return null;
  return { mode: found.length === 1 ? 'single' : 'bundle', packs: found };
}

/** Validates dependency closure over (bundle ∪ published) and orders packs dependencies-first. */
export function planPackBundle(bundle: DiscoveredBundle, published: readonly PublishedPackRef[]): PlannedBundle {
  const byVersion = new Map<string, DiscoveredPack>();
  const byId = new Map<string, DiscoveredPack[]>();
  for (const pack of bundle.packs) {
    const key = `${pack.id}@${pack.version}`;
    const existing = byVersion.get(key);
    if (existing !== undefined) {
      return {
        ordered: [],
        missing: [],
        duplicate: `组合包里重复包含了 ${key}（${existing.relativePath} 与 ${pack.relativePath}）`,
        cycle: null,
      };
    }
    byVersion.set(key, pack);
    byId.set(pack.id, [...(byId.get(pack.id) ?? []), pack]);
  }

  const activePublished = published.filter((item) => !item.withdrawn && (!item.space || item.space === 'team'));
  const publishedByVersion = new Set(activePublished.map((item) => `${item.id}@${item.version}`));
  const publishedIds = new Set(activePublished.map((item) => item.id));

  const missing: MissingPackDependency[] = [];
  const missingSeen = new Set<string>();
  const edges = new Map<string, Set<string>>();
  for (const pack of bundle.packs) edges.set(`${pack.id}@${pack.version}`, new Set());

  for (const pack of bundle.packs) {
    const callerKey = `${pack.id}@${pack.version}`;
    for (const dep of pack.dependencies) {
      // Personal dependencies are rejected cleanly by team publication rules rather than resolved from the public bundle.
      if (dep.personalSpace) continue;
      if (dep.version !== null) {
        const depKey = `${dep.pack}@${dep.version}`;
        const inBundle = byVersion.get(depKey);
        if (inBundle !== undefined) {
          if (depKey !== callerKey) edges.get(callerKey)!.add(depKey);
          continue;
        }
        if (publishedByVersion.has(depKey)) continue;
        const mark = `${callerKey}|${depKey}|${dep.via}`;
        if (!missingSeen.has(mark)) {
          missingSeen.add(mark);
          missing.push({ pack: dep.pack, version: dep.version, ref: depKey, via: dep.via, requiredBy: callerKey });
        }
      } else {
        const inBundle = byId.get(dep.pack) ?? [];
        if (inBundle.length > 0) {
          for (const candidate of inBundle) {
            const depKey = `${candidate.id}@${candidate.version}`;
            if (depKey !== callerKey) edges.get(callerKey)!.add(depKey);
          }
          continue;
        }
        if (publishedIds.has(dep.pack)) continue;
        const mark = `${callerKey}|${dep.pack}|${dep.via}`;
        if (!missingSeen.has(mark)) {
          missingSeen.add(mark);
          missing.push({ pack: dep.pack, version: null, ref: dep.pack, via: dep.via, requiredBy: callerKey });
        }
      }
    }
  }

  if (missing.length > 0) {
    return { ordered: [], missing, duplicate: null, cycle: null };
  }

  const ordered: DiscoveredPack[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const trail: string[] = [];

  const visit = (key: string): string | null => {
    if (visited.has(key)) return null;
    if (visiting.has(key)) {
      const start = trail.indexOf(key);
      return `包依赖存在循环：${[...trail.slice(start), key].join(' -> ')}`;
    }
    visiting.add(key);
    trail.push(key);
    for (const depKey of [...(edges.get(key) ?? [])].sort()) {
      const cycle = visit(depKey);
      if (cycle !== null) return cycle;
    }
    trail.pop();
    visiting.delete(key);
    visited.add(key);
    ordered.push(byVersion.get(key)!);
    return null;
  };

  for (const key of [...byVersion.keys()].sort()) {
    const cycle = visit(key);
    if (cycle !== null) return { ordered: [], missing: [], duplicate: null, cycle };
  }

  return { ordered, missing: [], duplicate: null, cycle: null };
}

export function formatMissingDependencies(missing: readonly MissingPackDependency[]): string {
  const uniqueRefs = [...new Set(missing.map((item) => item.ref))];
  const details = missing.map((item) => `${item.ref}（${item.requiredBy} 的 ${item.via} 需要）`).join('；');
  return `缺少 ${uniqueRefs.length} 个依赖包（${uniqueRefs.join('、')}），请将它们一起打包进本次上传或先在 Hub 发布：${details}`;
}

/** Deterministic digest over a staged bundle's packs in topological order so tampering between stage and publish is caught. */
export function bundleDigest(packs: readonly { id: string; version: string; digest: string }[]): string {
  return sha256Hex(canonicalBytes(packs.map((p) => ({ id: p.id, version: p.version, digest: p.digest }))));
}
