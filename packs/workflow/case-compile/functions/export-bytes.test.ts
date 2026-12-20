import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { RUN_EXPORT_MAX_BYTES, checkPiece } from './export-bytes.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const base64 = (digest: string) => Buffer.from(digest, 'hex').toString('base64');
const whole = Buffer.from('0123456789abcdefghijklmno');
const hash = sha256(whole), etag = `"${hash}"`;
const held = { etag, total: whole.length };

/** The answer to the range [start, last] of that export as a Hub gives it; `change` replaces or (null) removes a header. */
function answer(start: number, last: number, change: Record<string, string | null> = {}, status = 206) {
  const end = Math.min(last, whole.length - 1), bytes = whole.subarray(start, end + 1);
  const headers = new Headers({ 'content-range': `bytes ${start}-${end}/${whole.length}`, etag, 'repr-digest': `sha-256=:${base64(hash)}:` });
  for (const [name, value] of Object.entries(change)) if (value === null) headers.delete(name); else headers.set(name, value);
  return { reply: { status, headers }, bytes, digest: sha256(bytes) as string | null };
}
const judge = (start: number, last: number, given: ReturnType<typeof answer>, after?: typeof held) => checkPiece(given.reply, given.bytes, given.digest, start, last, after);

test('a piece of the export is taken when it is the range asked for, bound to the export it belongs to', () => {
  assert.deepEqual(judge(0, 9, answer(0, 9)), { etag, hash, total: 25, end: 9 });
  assert.deepEqual(judge(10, 19, answer(10, 19), held), { etag, hash, total: 25, end: 19 });
  assert.deepEqual(judge(20, 29, answer(20, 29), held), { etag, hash, total: 25, end: 24 }, 'the last piece ends where the export ends');
  assert.deepEqual(judge(0, 99, answer(0, 99)), { etag, hash, total: 25, end: 24 }, 'an export of one piece');
});

test('a reply that is not exactly the piece asked for is refused', () => {
  const wrong = answer(0, 9);
  const other = Buffer.from('zyxwvutsrqponmlkjihgfedcb'), otherHash = sha256(other);
  const cases: Record<string, ReturnType<typeof judge>> = {
    'the whole export as 200': judge(0, 9, answer(0, 9, {}, 200)),
    'no Content-Range': judge(0, 9, answer(0, 9, { 'content-range': null })),
    'a piece of another range': judge(0, 9, answer(1, 10)),
    'a header that says another start': judge(0, 9, answer(0, 9, { 'content-range': 'bytes 1-9/25' })),
    'a header that says another end': judge(0, 9, answer(0, 9, { 'content-range': 'bytes 0-8/25' })),
    'a start at the end of the export': judge(25, 34, answer(25, 34)),
    'an export above the bound of a whole export': judge(0, 9, answer(0, 9, { 'content-range': `bytes 0-9/${RUN_EXPORT_MAX_BYTES + 1}` })),
    'a body of another length than the range': judge(0, 9, { ...wrong, bytes: wrong.bytes.subarray(0, 9), digest: sha256(wrong.bytes.subarray(0, 9)) }),
    'no ETag': judge(0, 9, answer(0, 9, { etag: null })),
    'a weak ETag': judge(0, 9, answer(0, 9, { etag: `W/${etag}` })),
    'an ETag that is not a SHA-256': judge(0, 9, answer(0, 9, { etag: `"${hash.slice(1)}"` })),
    'no Repr-Digest': judge(0, 9, answer(0, 9, { 'repr-digest': null })),
    'a Repr-Digest of the piece, not of the export': judge(0, 9, answer(0, 9, { 'repr-digest': `sha-256=:${base64(sha256(wrong.bytes))}:` })),
    'no Content-Digest': judge(0, 9, { ...wrong, digest: null }),
    'a Content-Digest of other bytes': judge(0, 9, { ...wrong, digest: sha256(other.subarray(0, 10)) }),
    'a later piece of another export': judge(10, 19, answer(10, 19, { etag: `"${otherHash}"`, 'repr-digest': `sha-256=:${base64(otherHash)}:` }), held),
    'a later piece of an export of another length': judge(10, 19, answer(10, 19, { 'content-range': 'bytes 10-19/26' }), held),
  };
  for (const [name, verdict] of Object.entries(cases)) assert.equal(verdict, null, name);
});
