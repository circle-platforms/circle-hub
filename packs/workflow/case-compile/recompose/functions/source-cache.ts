import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { isRecord } from './text.ts';

export const cacheUserId = (): string | number =>
  process.getuid?.() ?? createHash('sha256').update(userInfo().username).digest('hex').slice(0, 16);
const ownedByUser = (uid: number) => process.platform === 'win32' || uid === process.getuid!();
const privateMode = (mode: number) => process.platform === 'win32' || (mode & 0o077) === 0;
const regularDirectory = async (path: string): Promise<boolean> => {
  const info = await lstat(path).catch(() => null);
  return !!info && info.isDirectory() && !info.isSymbolicLink() && ownedByUser(info.uid) && privateMode(info.mode);
};
async function createDirectory(path: string): Promise<boolean> {
  try { await mkdir(path, { mode: 0o700 }); } catch { }
  return regularDirectory(path);
}
async function readRegular(path: string, limit: number): Promise<Buffer | null> {
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile() || !ownedByUser(info.uid) || !privateMode(info.mode) || info.isSymbolicLink() || info.nlink !== 1 || info.size > limit) return null;
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || actual.size > limit || actual.nlink !== 1 || actual.dev !== info.dev || actual.ino !== info.ino) return null;
    const output = Buffer.alloc(Math.min(actual.size, limit) + 1);
    let offset = 0;
    while (offset < output.length) {
      const { bytesRead } = await handle.read(output, offset, output.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return offset <= limit ? output.subarray(0, offset) : null;
  } finally { await handle.close(); }
}

export { readRegular as readOwnedRegularFile };

export async function writeOwnedRegularFile(file: string, bytes: string | Uint8Array): Promise<boolean> {
  const info = await lstat(file).catch(() => null);
  if (info) {
    if (!info.isFile() || !ownedByUser(info.uid) || !privateMode(info.mode) || info.isSymbolicLink() || info.nlink !== 1) return false;
    const handle = await open(file, constants.O_WRONLY | constants.O_NOFOLLOW);
    try {
      const actual = await handle.stat();
      if (!actual.isFile() || actual.nlink !== 1 || actual.dev !== info.dev || actual.ino !== info.ino) return false;
      await handle.truncate(0);
      await handle.writeFile(bytes);
    } finally { await handle.close(); }
    return true;
  }
  await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
  return true;
}

async function saveOwnedEntry(root: string, version: string, scope: string, file: string, receipt: string, bytes: Uint8Array, receiptText: string, checkReceipt: () => Promise<boolean>, intactExisting: () => Promise<boolean>): Promise<void> {
  try {
    if (!await createDirectory(root) || !await createDirectory(version) || !await createDirectory(scope)) return;
    const info = await lstat(file).catch(() => null);
    if (info) {
      if (await intactExisting()) return;
      if (!await checkReceipt()) return;
    }
    if (await writeOwnedRegularFile(file, bytes)) await writeOwnedRegularFile(receipt, receiptText).catch(() => {});
  } catch { }
}

export interface LocalSourceCache {
  digest: string;
  load(): Promise<Uint8Array | null>;
  save(bytes: Uint8Array): Promise<void>;
}
export function localSourceCache(url: string, bearer: string, limit: number, directory?: string | false): LocalSourceCache | null {
  if (!directory) return null;
  const parsed = new URL(url);
  const match = /^\/run-export\/run_[a-z0-9]{26}\/sources\/([a-f0-9]{64})$/.exec(parsed.pathname);
  if (!match || parsed.search || parsed.hash) return null;
  const digest = match[1];
  const root = resolve(directory), version = join(root, 'sources-v1');
  const scope = join(version, sha256(Buffer.from(parsed.origin + '\0' + bearer)));
  const file = join(scope, `${digest}.bytes`), receipt = join(scope, `${digest}.json`);
  const parents = async () => await regularDirectory(root) && await regularDirectory(version) && await regularDirectory(scope);
  const owned = async () => {
    const bytes = await readRegular(receipt, 256);
    if (!bytes) return false;
    try { const value = JSON.parse(bytes.toString('utf8')); return value.schema === 'case-source-cache@1' && value.sha256 === digest; } catch { return false; }
  };
  return {
    digest,
    async load() {
      try {
        if (!await parents()) return null;
        const bytes = await readRegular(file, limit);
        return bytes && sha256(bytes) === digest ? bytes : null;
      } catch { return null; }
    },
    async save(bytes) {
      if (bytes.byteLength > limit || sha256(bytes) !== digest) return;
      await saveOwnedEntry(root, version, scope, file, receipt, bytes, JSON.stringify({ schema: 'case-source-cache@1', sha256: digest }) + '\n', owned, async () => {
        const existing = await readRegular(file, limit);
        return !!existing && sha256(existing) === digest;
      });
    },
  };
}

export interface LocalKnowledgeCache {
  load(run: string): Promise<{ bytes: Uint8Array; bodySha256: string; etag?: string } | null>;
  save(bytes: Uint8Array, etag?: string): Promise<void>;
}

interface KnowledgeReceipt {
  schema: 'case-knowledge-cache@1';
  root: string;
  composition: string | null;
  nodes: number;
  entries: number;
  body_sha256: string;
  etag?: string;
}

export function localKnowledgeCache(origin: string, bearer: string, rootId: string, composition: string | null, limit: number, directory?: string | false): LocalKnowledgeCache | null {
  if (!directory || !rootId) return null;
  const root = resolve(directory), version = join(root, 'knowledge-v1');
  const scope = join(version, sha256(Buffer.from(origin + '\0' + bearer)));
  const key = sha256(Buffer.from(`${rootId}\u0000${composition ?? ''}`));
  const file = join(scope, `${key}.jsonl`), receipt = join(scope, `${key}.json`);
  const parents = async () => await regularDirectory(root) && await regularDirectory(version) && await regularDirectory(scope);
  const readReceipt = async (): Promise<KnowledgeReceipt | null> => {
    const raw = await readRegular(receipt, 4096);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw.toString('utf8'));
      if (!isRecord(value) || value.schema !== 'case-knowledge-cache@1' || value.root !== rootId || (value.composition ?? null) !== composition) return null;
      if (!Number.isInteger(value.nodes) || !Number.isInteger(value.entries) || typeof value.body_sha256 !== 'string') return null;
      return value as unknown as KnowledgeReceipt;
    } catch { return null; }
  };
  return {
    async load(run) {
      try {
        if (!await parents()) return null;
        const meta = await readReceipt();
        if (!meta) return null;
        const body = await readRegular(file, limit);
        if (!body || sha256(body) !== meta.body_sha256) return null;
        const head = Buffer.from(JSON.stringify({ schema: 'run-knowledge@1', run, root: rootId, composition: meta.composition, nodes: meta.nodes, entries: meta.entries }) + '\n');
        if (head.length + body.length > limit) return null;
        return { bytes: Buffer.concat([head, body]), bodySha256: meta.body_sha256, ...(typeof meta.etag === 'string' ? { etag: meta.etag } : {}) };
      } catch { return null; }
    },
    async save(bytes, etag) {
      if (bytes.byteLength > limit) return;
      const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const nl = buf.indexOf(0x0a);
      if (nl < 0) return;
      let head: unknown;
      try { head = JSON.parse(buf.subarray(0, nl).toString('utf8')); } catch { return; }
      if (!isRecord(head) || head.schema !== 'run-knowledge@1' || head.root !== rootId || (head.composition ?? null) !== composition) return;
      if (!Number.isInteger(head.nodes) || !Number.isInteger(head.entries)) return;
      const body = buf.subarray(nl + 1);
      const bodySha = sha256(body);
      const nextReceipt: KnowledgeReceipt = { schema: 'case-knowledge-cache@1', root: rootId, composition, nodes: head.nodes as number, entries: head.entries as number, body_sha256: bodySha, ...(etag ? { etag } : {}) };
      await saveOwnedEntry(root, version, scope, file, receipt, body, JSON.stringify(nextReceipt) + '\n', async () => (await readReceipt()) !== null, async () => {
        const existingMeta = await readReceipt();
        const existingBody = await readRegular(file, limit);
        return !!existingMeta && !!existingBody && sha256(existingBody) === existingMeta.body_sha256 && existingMeta.body_sha256 === bodySha;
      });
    },
  };
}
