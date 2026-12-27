import { createHash } from 'node:crypto';
import type { VersionCatalogEntry } from './types.ts';

function xmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Renders entries as deterministic XML catalog served by version-server. */
export function renderVersionCatalogXml(entries: readonly VersionCatalogEntry[]): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<versions>'];
  for (const entry of entries) {
    lines.push(
      `  <entry product="${xmlEscape(entry.product)}" version_line="${xmlEscape(entry.version_line)}" build="${xmlEscape(entry.build)}" version="${xmlEscape(entry.version)}" xml="${xmlEscape(entry.xml)}" artifact_url="${xmlEscape(entry.artifact_url)}" size_bytes="${entry.size_bytes}" sha256="${xmlEscape(entry.sha256)}" estimated_install_seconds="${entry.estimated_install_seconds}" target_models="${xmlEscape(entry.target_models.join(','))}" />`,
    );
  }
  lines.push('</versions>');
  return `${lines.join('\n')}\n`;
}

export function verifyArtifactBytes(bytes: Uint8Array, expected: { size_bytes: number; sha256: string }): { ok: true; sha256: string; size_bytes: number } | { ok: false; message: string; actual_sha256: string; actual_size: number } {
  const actualSha = sha256Hex(bytes);
  const actualSize = bytes.byteLength;
  if (actualSize !== expected.size_bytes || actualSha !== expected.sha256) {
    return {
      ok: false,
      message: `The file of the build is not the one the catalog names: SHA-256 ${expected.sha256} with ${expected.size_bytes} bytes was expected, and ${actualSha} with ${actualSize} bytes was read`,
      actual_sha256: actualSha,
      actual_size: actualSize,
    };
  }
  return { ok: true, sha256: actualSha, size_bytes: actualSize };
}

export interface StoredVersionBuild {
  entry: VersionCatalogEntry;
  bytes: Uint8Array;
}

/** Generic in-memory repository for catalog XML, build metadata JSON, and binary artifacts. */
export class InMemoryVersionRepository {
  readonly #builds = new Map<string, StoredVersionBuild>();
  readonly #byArtifactPath = new Map<string, StoredVersionBuild>();

  constructor(initial: readonly StoredVersionBuild[] = []) {
    for (const item of initial) this.put(item);
  }

  put(item: StoredVersionBuild): void {
    this.#builds.set(item.entry.build, item);
    this.#byArtifactPath.set(item.entry.artifact_url, item);
  }

  list(filter: { product?: string; version_line?: string; build?: string } = {}): VersionCatalogEntry[] {
    return [...this.#builds.values()]
      .map((row) => row.entry)
      .filter((entry) =>
        (filter.product === undefined || entry.product === filter.product) &&
        (filter.version_line === undefined || entry.version_line === filter.version_line) &&
        (filter.build === undefined || entry.build === filter.build),
      )
      .sort((a, b) => (a.build < b.build ? -1 : a.build > b.build ? 1 : 0));
  }

  findBuild(build: string): StoredVersionBuild | null {
    return this.#builds.get(build) ?? null;
  }

  findByArtifactPath(path: string): StoredVersionBuild | null {
    return this.#byArtifactPath.get(path) ?? null;
  }
}

/** Helper to construct a checksum-consistent synthetic build record for tests. */
export function makeSyntheticVersionBuild(input: {
  product: string;
  version_line: string;
  build: string;
  version: string;
  estimated_install_seconds?: number;
  target_models?: string[];
  payloadText?: string;
  declaredSha256Override?: string;
}): StoredVersionBuild {
  const bytes = new TextEncoder().encode(input.payloadText ?? `synthetic-artifact:${input.build}:${input.version}`);
  const sha256 = input.declaredSha256Override ?? sha256Hex(bytes);
  return {
    entry: {
      product: input.product,
      version_line: input.version_line,
      build: input.build,
      version: input.version,
      xml: `/version/lines/${input.version_line}/index.xml`,
      artifact_url: `/version/artifacts/${input.build}.pkg`,
      size_bytes: bytes.byteLength,
      sha256,
      estimated_install_seconds: input.estimated_install_seconds ?? 120,
      target_models: input.target_models ?? [],
    },
    bytes,
  };
}
