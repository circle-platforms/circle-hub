// A value that every case of a run carries, as one short text. The Hub builds an object for the check of each case and holds each of them to 8 MiB (the
// default of its sandbox), and what the cases share stands in all of them. The plans of a batch repeat each other, and the workbook repeats the plans.
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { isRecord, opened } from './text.ts';

export interface Packed { packed: string }
/** The widest window there is, 16 MiB: what repeats stands megabytes apart. */
const WINDOW_BITS = 24, QUALITY = 9;
export function isPacked(value: unknown): value is Packed {
  return isRecord(value) && typeof value.packed === 'string' && Object.keys(value).length === 1;
}
export function packed(value: unknown): Packed {
  const json = Buffer.from(JSON.stringify(value), 'utf8');
  const params = { [constants.BROTLI_PARAM_QUALITY]: QUALITY, [constants.BROTLI_PARAM_LGWIN]: WINDOW_BITS, [constants.BROTLI_PARAM_SIZE_HINT]: json.length };
  return { packed: brotliCompressSync(json, { params }).toString('base64') };
}
/** The value, whichever way it is carried: packed, sealed or plain. */
export function unpacked(value: unknown): unknown {
  return isPacked(value) ? JSON.parse(brotliDecompressSync(Buffer.from(value.packed, 'base64')).toString('utf8')) : opened(value);
}
