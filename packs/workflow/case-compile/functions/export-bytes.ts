import { HubReplyError, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { fetchBytesRetrying, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TIMEOUT_MS, MAX_BYTES, type RetryControl } from './hub-retry.ts';
import { failCall } from './text.ts';

/**
 * What the whole export of a run may weigh: its record, its submission and its result in one document. The Hub keeps a result as large as its record
 * limit allows, and a deployment may set that far above the 16 MiB of an ordinary read (the result of 26 cases was 14 MB on 2026-12-13, that of 10
 * heavier ones 7.8 MB), so a result the Hub could store would not be read back. The bound of a whole export is the largest one a read has.
 */
export const RUN_EXPORT_MAX_BYTES = KNOWLEDGE_MAX_BYTES;
const incomplete = (): never => failCall('invalid_parameters', '运行导出的分段、长度或摘要不一致', '重新获取完整 UTF-8 JSON 导出并检查协议后重试');
const digestHeader = (digest: string) => `sha-256=:${Buffer.from(digest, 'hex').toString('base64')}:`;

/** What a piece says of the export it belongs to: the ETag (the SHA-256 of the whole export, quoted) and its length. */
export interface Piece { etag: string; hash: string; total: number; end: number }

/**
 * Judges one reply to `Range: bytes=<start>-<last>`: it must be a 206 for exactly that range (cut at the end of the export), whose body is the
 * piece it declares, whose Content-Digest is that of the body, whose ETag and Repr-Digest are the SHA-256 of the whole export, and, after
 * the first piece, of the export the first piece came from. `digest` is the Content-Digest the answer carried, null when it carried none.
 * Null is a refusal; the reader acts on registered headers and never on the Hub's words.
 */
export function checkPiece(reply: { status: number; headers: Headers }, bytes: Uint8Array, digest: string | null, start: number, last: number, held?: { etag: string; total: number }): Piece | null {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(reply.headers.get('content-range') ?? '');
  const etag = reply.headers.get('etag'), hash = /^"([a-f0-9]{64})"$/.exec(etag ?? '')?.[1];
  if (reply.status !== 206 || !match || etag === null || !hash) return null;
  const total = Number(match[3]), end = Math.min(last, total - 1);
  if (Number(match[1]) !== start || Number(match[2]) !== end || total <= start || total > RUN_EXPORT_MAX_BYTES || bytes.length !== end - start + 1 ||
      reply.headers.get('repr-digest') !== digestHeader(hash) || digest !== sha256(bytes) ||
      (held && (etag !== held.etag || total !== held.total))) return null;
  return { etag, hash, total, end };
}

/**
 * The whole export of a run (/run-export/<run>) in ranges of one ordinary reply (MAX_BYTES), each judged before it is copied and the whole judged
 * before it is handed on. Every piece after the first asks with the ETag of the first as If-Match, so a result accepted in between gives 412 and
 * the read refuses: bytes of two exports are never joined, and a piece that failed is read again alone. Every request keeps the time limit of
 * a knowledge read. A Hub that does not know ranges answers 200 with the whole export, which is read under the bound of a whole export; a
 * piece of a range answer is exactly the range asked for, so that bound never lets one grow.
 */
export async function fetchExportBytes(origin: string, bearer: string, run: string, control?: RetryControl): Promise<Uint8Array> {
  const fetchFn = control?.fetch ?? fetch;
  let held: { etag: string; target: Uint8Array } | undefined;
  for (let start = 0; ; start += MAX_BYTES) {
    const last = start + MAX_BYTES - 1;
    const reply = { status: 0, headers: new Headers() };
    const { bytes, digest } = await fetchBytesRetrying(`${origin}/run-export/${run}`, bearer, RUN_EXPORT_MAX_BYTES, {
      timeoutMs: KNOWLEDGE_TIMEOUT_MS,
      ...control,
      fetch: async (address, init) => {
        const headers = new Headers(init?.headers);
        headers.set('range', `bytes=${start}-${last}`);
        if (held) headers.set('if-match', held.etag);
        const response = await fetchFn(address, { ...init, headers });
        reply.status = response.status;
        reply.headers = response.headers;
        return response;
      },
    }).catch(error => {
      if (error instanceof HubReplyError && (error.status === 412 || error.status === 416)) return incomplete();
      throw error;
    });
    if (reply.status === 200 && start === 0 && !reply.headers.has('content-range')) {
      if (reply.headers.has('content-digest') && digest !== sha256(bytes)) incomplete();
      return bytes;
    }
    const piece = checkPiece(reply, bytes, digest, start, last, held && { etag: held.etag, total: held.target.length });
    if (piece === null) return incomplete();
    if (!held && piece.total === bytes.length) return piece.hash === digest ? bytes : incomplete();
    held ??= { etag: piece.etag, target: new Uint8Array(piece.total) };
    held.target.set(bytes, start);
    if (piece.end + 1 === piece.total) return sha256(held.target) === piece.hash ? held.target : incomplete();
  }
}
