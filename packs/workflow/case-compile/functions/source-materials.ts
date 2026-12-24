import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { failCall, inEnglish, isRecord, objectRefSha256 } from './text.ts';

export interface SourceMaterial {
  slot: string | null;
  role: string | null;
  reference: string;
  label: string | null;
  media_type: string | null;
  file: string | null;
  sha256: string | null;
  withheld?: string;
}
const SOURCE_REFERENCE = /^src:([a-f0-9]{64})(?:\/|$)/;
/** The next step of a model whose tool cannot read the downloaded sources of a run. */
const DOWNLOAD_AGAIN = 'Download the sources of this run again. Do not guess or replace the name of a file';

export function sourceFileName(slot: string, mediaType: unknown, ordinal = 0): string {
  if (!/^[a-z][a-z0-9_-]*$/.test(slot) || !Number.isSafeInteger(ordinal) || ordinal < 0) failCall('invalid_parameters', '来源槽名或序号不能作为安全文件名', '检查冻结工作流的来源槽声明，使用合法槽名和非负整数序号后重试');
  const extension = mediaType === 'application/json' ? '.json' : mediaType === 'text/plain' ? '.txt' : mediaType === 'text/markdown' ? '.md' : mediaType === 'application/xml' || mediaType === 'text/xml' ? '.xml' : '';
  return `${slot}${ordinal ? '.' + (ordinal + 1) : ''}${extension}`;
}

export function sourceMaterialNames(bindings: readonly Record<string, unknown>[]): Array<string | null> {
  const counts = new Map<string, number>();
  const objects = new Map<string, string>();
  return bindings.map(binding => {
    const digest = typeof binding.reference === 'string' ? SOURCE_REFERENCE.exec(binding.reference)?.[1] : null;
    if (!digest) return null;
    const existing = objects.get(digest);
    if (existing) return existing;
    const slot = typeof binding.slot === 'string' ? binding.slot : 'source';
    const ordinal = counts.get(slot) ?? 0;
    counts.set(slot, ordinal + 1);
    const name = `sources/${sourceFileName(slot, binding.media_type, ordinal)}`;
    objects.set(digest, name);
    return name;
  });
}

export async function materialBytes(directory: string, file: string): Promise<Buffer> {
  if (isAbsolute(file) || file.includes('\\') || file.split('/').some(part => !part || part === '.' || part === '..')) failCall('invalid_parameters', '来源清单中的文件路径越界或不合法', '重新下载原始资料，使用清单中的工作目录内相对文件指针', inEnglish(`The source list names a file outside the run directory or in a form that is not allowed: ${file}`, DOWNLOAD_AGAIN));
  const root = await lstat(directory);
  if (!root.isDirectory() || root.isSymbolicLink()) failCall('invalid_parameters', '来源目录不是普通目录', '使用工作目录内的真实来源目录后重试', inEnglish('The directory of the sources is not a regular directory', 'Use the real run directory inside the working directory'));
  let path = directory;
  for (const part of file.split('/')) {
    path = join(path, part);
    const info = await lstat(path);
    if (info.isSymbolicLink()) failCall('invalid_parameters', '来源清单不能指向符号链接', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish(`The source list points to a symbolic link: ${file}`, DOWNLOAD_AGAIN));
  }
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!(await handle.stat()).isFile()) failCall('invalid_parameters', '来源清单指向的不是普通文件', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish(`The source list points to something that is not a regular file: ${file}`, DOWNLOAD_AGAIN));
    return await handle.readFile();
  } finally { await handle.close(); }
}

async function verifiedManifest(directory: string, retained?: Map<string, Uint8Array | null>): Promise<SourceMaterial[]> {
  const bytes = await materialBytes(directory, 'sources.json');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { failCall('invalid_parameters', '来源清单不是完整的 UTF-8 JSON', '重新下载并检查 sources.json，不从损坏文本推断文件名', inEnglish('sources.json is not complete UTF-8 JSON', DOWNLOAD_AGAIN)); }
  if (!Array.isArray(value)) failCall('invalid_parameters', '来源清单格式不完整', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish('sources.json is not a list', DOWNLOAD_AGAIN));
  const materials: SourceMaterial[] = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.reference !== 'string' || row.slot !== null && typeof row.slot !== 'string' || row.file !== null && typeof row.file !== 'string') failCall('invalid_parameters', '来源清单的身份或文件指针不完整', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish('An entry of sources.json lacks its reference, its slot or its file', DOWNLOAD_AGAIN));
    const digest = SOURCE_REFERENCE.exec(row.reference)?.[1] ?? null;
    if (typeof row.file === 'string') {
      const bytes = digest === null ? null : await materialBytes(directory, row.file);
      if (!bytes || sha256(bytes) !== digest) failCall('invalid_parameters', '来源文件与清单摘要不一致', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish(`The bytes of ${row.file} do not have the digest that sources.json gives`, DOWNLOAD_AGAIN));
      if (typeof row.slot === 'string' && retained?.has(row.slot)) retained.set(row.slot, bytes);
    }
    materials.push({ slot: row.slot, role: typeof row.role === 'string' ? row.role : null, reference: row.reference, label: typeof row.label === 'string' ? row.label : null, media_type: typeof row.media_type === 'string' ? row.media_type : null, file: row.file, sha256: digest, ...(typeof row.withheld === 'string' ? { withheld: row.withheld } : {}) });
  }
  return materials;
}

export async function readSourceManifest(directory: string): Promise<SourceMaterial[]> {
  return verifiedManifest(directory);
}

// Keep only the requested bytes from one verification pass, even when the manifest also lists large unrelated inputs.
export async function readManifestSlots(directory: string, slots: readonly string[]) {
  const retained = new Map<string, Uint8Array | null>(slots.map(slot => [slot, null]));
  const manifest = await verifiedManifest(directory, retained);
  const result = new Map<string, { file: string; reference: string; bytes: Uint8Array }>();
  for (const [slot, bytes] of retained) {
    const rows = manifest.filter(row => row.slot === slot);
    if (rows.length !== 1 || rows[0]!.file === null || bytes === null) failCall('invalid_parameters', '没有唯一可读的来源槽', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish(`The slot ${slot} needs exactly one entry in sources.json, with a file that can be read; it has ${rows.length}`, DOWNLOAD_AGAIN));
    result.set(slot, { file: rows[0]!.file, reference: rows[0]!.reference, bytes });
  }
  return result;
}

export async function readSourceBytes(directory: string, slot: string): Promise<Uint8Array> {
  const info = await lstat(join(directory, 'sources.json')).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (info === null) return materialBytes(directory, sourceFileName(slot, 'application/json'));
  const materials = await readSourceManifest(directory);
  const own = materials.filter(row => row.slot === slot);
  if (own.length !== 1 || own[0].file === null) failCall('invalid_parameters', '没有唯一可读的来源槽', '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名', inEnglish(`The slot ${slot} needs exactly one entry in sources.json, with a file that can be read; it has ${own.length}`, DOWNLOAD_AGAIN));
  const bytes = await materialBytes(directory, own[0].file);
  if (sha256(bytes) !== own[0].sha256) failCall('invalid_parameters', '来源文件在读取期间与声明摘要不符', '重新下载并检查原件后重试', inEnglish(`The bytes of ${own[0].file} changed while they were read`, DOWNLOAD_AGAIN));
  return bytes;
}

export async function assertEmptySourceOutput(directory: string): Promise<void> {
  const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!info) return;
  if (!info.isDirectory() || info.isSymbolicLink()) failCall('occupied', '输出位置不是空的普通目录', '另选新的空目录下载，不覆盖已有资料', { path: directory, legal_form: '--out <新的空目录>' });
  const names = await readdir(directory);
  if (names.length > 0) failCall('occupied', `输出位置不是空的普通目录：目录内已有 ${names.slice(0, 20).join('、')}${names.length > 20 ? ` 等 ${names.length} 项` : ''}，不覆盖`, '另选新的空目录下载，不覆盖已有资料', { path: directory, legal_form: '--out <新的空目录>' });
}

const KEPT = 16;
const documents = new Map<string, unknown>();
/**
 * The JSON of a document that a run is bound to: one object for the same bytes, frozen through and through, so that what a reader makes of it can be kept with it. Each check of a plan had read the
 * contract of the executor anew, and a renewal checks every plan that is taken along.
 */
export function boundDocument(bytes: Uint8Array, digest: string): unknown {
  if (!documents.has(digest)) {
    const value = frozen(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown);
    if (documents.size >= KEPT) documents.delete([...documents.keys()][0]!);
    documents.set(digest, value);
  }
  return documents.get(digest);
}
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}

export async function loadRunObjects(runDirectory: string, run: unknown): Promise<Record<string, unknown>> {
  if (!isRecord(run)) return {};
  const sourceRefs = new Set((Array.isArray(run.sources) ? run.sources : []).filter(isRecord).map((s) => String(s.reference ?? '')));
  const wanted = new Set<string>();
  const walk = (value: unknown): void => {
    const digest = objectRefSha256(value);
    if (digest !== null && sourceRefs.has(`src:${digest}`)) wanted.add(digest);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (isRecord(value)) Object.values(value).forEach(walk);
  };
  walk(run.groups);
  if (wanted.size === 0) return {};
  let materials: SourceMaterial[];
  try { materials = await readSourceManifest(runDirectory); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const bySha = new Map(materials.filter((m) => m.sha256 && m.file).map((m) => [m.sha256!, m.file!] as const));
  const objects: Record<string, unknown> = {};
  for (const digest of wanted) {
    const file = bySha.get(digest);
    if (!file) continue;
    const raw = await materialBytes(runDirectory, file);
    if (sha256(raw) !== digest) continue;
    try { objects[digest] = boundDocument(raw, digest); } catch { }
  }
  return objects;
}
