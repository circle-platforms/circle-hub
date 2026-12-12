import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { HubReplyError, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { fetchBytesRetrying, MAX_BYTES, readSubmittedFileBytes, type RetryControl } from './hub-retry.ts';
import { failCall } from './text.ts';

// Only the complete run export can span several ordinary replies. Bound the assembled JSON too.
const MAX_EXPORT_BYTES = 16 * MAX_BYTES;
const incomplete = (): never => failCall('invalid_parameters', '运行导出的分段、长度或摘要不一致', '重新获取完整 UTF-8 JSON 导出并核对协议后重试');
const digestHeader = (digest: string) => `sha-256=:${Buffer.from(digest, 'hex').toString('base64')}:`;

/** Verify each range before copying it, then check the original byte sequence before decoding any UTF-8. */
export async function fetchExportBytes(origin: string, bearer: string, run: string, control?: RetryControl): Promise<Uint8Array> {
  const fetchFn = control?.fetch ?? fetch;
  let target: Uint8Array | undefined, etag: string | null = null;
  for (let start = 0; ; start += MAX_BYTES) {
    const last = start + MAX_BYTES - 1;
    const reply = { status: 0, headers: new Headers() };
    const { bytes, digest } = await fetchBytesRetrying(`${origin}/run-export/${run}`, bearer, MAX_BYTES, {
      ...control,
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set('range', `bytes=${start}-${last}`);
        if (etag) headers.set('if-match', etag);
        const response = await fetchFn(url, { ...init, headers });
        reply.status = response.status;
        reply.headers = response.headers;
        return response;
      },
    }).catch(error => {
      if (error instanceof HubReplyError && (error.status === 412 || error.status === 416)) return incomplete();
      throw error;
    });
    const range = reply.headers.get('content-range');
    if (reply.status === 200 && start === 0 && range === null) {
      // A Hub predating range support returns its ordinary, size-limited reply.
      if (reply.headers.has('content-digest') && digest !== sha256(bytes)) incomplete();
      return bytes;
    }
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range ?? '');
    const total = Number(match?.[3]), end = Math.min(last, total - 1);
    const current = reply.headers.get('etag'), hash = /^"([a-f0-9]{64})"$/.exec(current ?? '')?.[1];
    if (reply.status !== 206 || !match || Number(match[1]) !== start || Number(match[2]) !== end ||
        !Number.isSafeInteger(total) || total <= start || total > MAX_EXPORT_BYTES || bytes.length !== end - start + 1 ||
        !hash || reply.headers.get('repr-digest') !== digestHeader(hash) || digest !== sha256(bytes) ||
        (target && (current !== etag || total !== target.length))) return incomplete();
    if (!target && total === bytes.length) return hash === digest ? bytes : incomplete();
    target ??= new Uint8Array(total);
    etag = current;
    target.set(bytes, start);
    if (end + 1 === total) return sha256(target) === hash ? target : incomplete();
  }
}

/** Only the merge holding the download receipt reads larger members. Arbitrary CLI inputs keep their limit. */
export async function readExportMember(path: string, flag: string, digest?: string): Promise<Buffer> {
  if (digest === undefined) return readSubmittedFileBytes(path, flag);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_EXPORT_BYTES) return incomplete();
    const bytes = Buffer.allocUnsafe(info.size);
    for (let at = 0; at < bytes.length;) {
      const { bytesRead } = await file.read(bytes, at, Math.min(MAX_BYTES, bytes.length - at), at);
      if (!bytesRead) return incomplete();
      at += bytesRead;
    }
    if ((await file.stat()).size !== bytes.length || sha256(bytes) !== digest) return incomplete();
    return bytes;
  } finally { await file.close(); }
}
