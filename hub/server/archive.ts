// Deterministic POSIX ustar tar+gzip packager for /local-tools bundle delivery.
import { constants as zlibConstants, gunzipSync, gzipSync } from 'node:zlib';

const BLOCK = 512;
const OCTAL_MODE = '0000644\u0000';
const OCTAL_ZERO = '0000000\u0000';
const ZERO_MTIME = '00000000000\u0000';

export interface ArchiveEntry {
  path: string;
  bytes: Uint8Array;
}

function splitUstarPath(path: string): { name: string; prefix: string } {
  if (!path || path.startsWith('/') || path.endsWith('/') || path.includes('\\') || path.includes('\u0000')) {
    throw new Error('integrity');
  }
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) throw new Error('integrity');
  if (Buffer.byteLength(path) <= 100) return { name: path, prefix: '' };
  let split = path.lastIndexOf('/');
  while (split > 0) {
    const prefix = path.slice(0, split);
    const name = path.slice(split + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100) return { name, prefix };
    split = path.lastIndexOf('/', split - 1);
  }
  throw new Error('integrity');
}

function headerChecksum(block: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : block[i]!;
  return sum;
}

function writeString(buf: Buffer, value: string, start: number, length: number): void {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > length) throw new Error('integrity');
  bytes.copy(buf, start);
}

export function packTarGz(entries: readonly ArchiveEntry[]): Buffer {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const seen = new Set<string>();
  const parts: Buffer[] = [];
  for (const entry of sorted) {
    if (seen.has(entry.path)) throw new Error('integrity');
    seen.add(entry.path);
    const { name, prefix } = splitUstarPath(entry.path);
    const header = Buffer.alloc(BLOCK);
    writeString(header, name, 0, 100);
    writeString(header, OCTAL_MODE, 100, 8);
    writeString(header, OCTAL_ZERO, 108, 8);
    writeString(header, OCTAL_ZERO, 116, 8);
    const octalSize = entry.bytes.byteLength.toString(8);
    if (octalSize.length > 11) throw new Error('integrity');
    writeString(header, octalSize.padStart(11, '0') + '\u0000', 124, 12);
    writeString(header, ZERO_MTIME, 136, 12);
    header.fill(0x20, 148, 156);
    header[156] = 0x30; // regular file '0'
    writeString(header, 'ustar\u0000', 257, 6);
    writeString(header, '00', 263, 2);
    if (prefix) writeString(header, prefix, 345, 155);
    writeString(header, headerChecksum(header).toString(8).padStart(6, '0') + '\u0000 ', 148, 8);
    parts.push(header);
    if (entry.bytes.byteLength > 0) {
      const paddedLen = Math.ceil(entry.bytes.byteLength / BLOCK) * BLOCK;
      const body = Buffer.alloc(paddedLen);
      Buffer.from(entry.bytes.buffer, entry.bytes.byteOffset, entry.bytes.byteLength).copy(body, 0);
      parts.push(body);
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  const gz = gzipSync(Buffer.concat(parts), { level: zlibConstants.Z_BEST_COMPRESSION });
  gz.fill(0, 4, 8); // zero mtime
  gz[9] = 3; // normalized Unix OS flag so digests match across macOS and Linux
  return gz;
}

function readCString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end < 0 ? length : end).toString('utf8');
}

export function unpackTarGz(gz: Buffer, maxUncompressedBytes: number): Map<string, Buffer> {
  const tar = gunzipSync(gz, { maxOutputLength: maxUncompressedBytes });
  if (tar.length < BLOCK * 2 || tar.length % BLOCK !== 0) throw new Error('integrity');
  const out = new Map<string, Buffer>();
  let offset = 0;
  let ended = false;
  while (offset < tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) {
      for (let rest = offset + BLOCK; rest < tar.length; rest += BLOCK) {
        if (!tar.subarray(rest, rest + BLOCK).every((byte) => byte === 0)) throw new Error('integrity');
      }
      ended = true;
      break;
    }
    const storedSum = Number.parseInt(readCString(header, 148, 8).trim(), 8);
    if (!Number.isSafeInteger(storedSum) || storedSum !== headerChecksum(header)) throw new Error('integrity');
    const typeFlag = header[156];
    if (typeFlag !== 0x30 && typeFlag !== 0) throw new Error('integrity');
    const magic = header.subarray(257, 262).toString('ascii');
    const prefix = magic === 'ustar' ? readCString(header, 345, 155) : '';
    const name = readCString(header, 0, 100);
    const path = prefix ? `${prefix}/${name}` : name;
    splitUstarPath(path);
    if (out.has(path)) throw new Error('integrity');
    const sizeText = readCString(header, 124, 12).trim();
    if (!/^[0-7]+$/.test(sizeText)) throw new Error('integrity');
    const size = Number.parseInt(sizeText, 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + BLOCK + size > tar.length) throw new Error('integrity');
    out.set(path, Buffer.from(tar.subarray(offset + BLOCK, offset + BLOCK + size)));
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  if (!ended) throw new Error('integrity');
  return out;
}
