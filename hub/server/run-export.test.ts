import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { exportRange } from './run-export.ts';

// The expected values are worked out here from the bytes, never with the code under test.
const sha256 = (bytes: Uint8Array): Buffer => createHash('sha256').update(bytes).digest();
const etagOf = (bytes: Uint8Array): string => `"${sha256(bytes).toString('hex')}"`;
const digestOf = (bytes: Uint8Array): string => `sha-256=:${sha256(bytes).toString('base64')}:`;

// A Chinese character is three bytes in UTF-8, so these pieces cut characters in two: a range counts bytes.
const exported = Buffer.from(JSON.stringify({ schema: 'run-export@1', cases: Array.from({ length: 12 }, (_, n) => `测试用例 ${n}`) }));
const other = Buffer.concat([exported.subarray(0, exported.length - 1), Buffer.from('}\n')]);

/** Reads a whole export piece by piece as a client does: the ETag of the first piece is the If-Match of every later one. */
function readInPieces(whole: Buffer, size: number): Buffer {
  const pieces: Buffer[] = [];
  let ifMatch: string | undefined;
  for (let at = 0; ; at += size) {
    const last = Math.min(at + size, whole.length) - 1;
    const reply = exportRange(whole, `bytes=${at}-${at + size - 1}`, ifMatch);
    assert.equal(reply.status, 206, `bytes ${at}-${at + size - 1} of ${whole.length}`);
    assert.ok(reply.bytes.equals(whole.subarray(at, last + 1)));
    assert.equal(reply.headers['content-range'], `bytes ${at}-${last}/${whole.length}`);
    assert.equal(reply.headers['content-type'], 'application/json');
    assert.equal(reply.headers['accept-ranges'], 'bytes');
    // The ETag and Repr-Digest name the whole export, the Content-Digest only the piece that came.
    assert.equal(reply.headers.etag, etagOf(whole));
    assert.equal(reply.headers['repr-digest'], digestOf(whole));
    assert.equal(reply.headers['content-digest'], digestOf(reply.bytes));
    ifMatch = reply.headers.etag;
    pieces.push(reply.bytes);
    if (last === whole.length - 1) break;
  }
  return Buffer.concat(pieces);
}

test('the pieces of an export, each bound to the whole by its ETag, join to the export', () => {
  const small = Array.from({ length: 33 }, (_, n) => Buffer.from(Array.from({ length: n + 1 }, (__, at) => (at * 7 + n) % 251)));
  for (const whole of [exported, ...small]) {
    for (const size of [1, 2, 3, 7, 64, whole.length - 1, whole.length, whole.length + 5]) {
      if (size < 1) continue;
      const joined = readInPieces(whole, size);
      assert.ok(joined.equals(whole), `pieces of ${size} bytes of ${whole.length}`);
      assert.equal(`"${sha256(joined).toString('hex')}"`, etagOf(whole));
    }
  }
});

test('a range that ends past the export is cut at its end, and one without an end reads to it', () => {
  const past = exportRange(exported, `bytes=${exported.length - 10}-${exported.length + 1000}`);
  assert.equal(past.status, 206);
  assert.ok(past.bytes.equals(exported.subarray(exported.length - 10)));
  assert.equal(past.headers['content-range'], `bytes ${exported.length - 10}-${exported.length - 1}/${exported.length}`);
  const huge = exportRange(exported, `bytes=0-${'9'.repeat(40)}`);
  assert.equal(huge.status, 206);
  assert.ok(huge.bytes.equals(exported));
  const open = exportRange(exported, 'bytes=25-');
  assert.equal(open.status, 206);
  assert.ok(open.bytes.equals(exported.subarray(25)));
  assert.equal(open.headers['content-range'], `bytes 25-${exported.length - 1}/${exported.length}`);
  const last = exportRange(exported, `bytes=${exported.length - 1}-${exported.length - 1}`);
  assert.equal(last.status, 206);
  assert.ok(last.bytes.equals(exported.subarray(exported.length - 1)));
});

test('a range that is not one range inside the export is 416 with the length of the export, and nothing that a client could take for a piece', () => {
  const refused = [
    `bytes=${exported.length}-`, `bytes=${exported.length + 100}-${exported.length + 200}`, `bytes=${'9'.repeat(40)}-`,
    'bytes=5-4', 'bytes=-10', 'bytes=0-1,5-9', 'bytes=0-1, 5-9', 'items=0-9', 'xbytes=0-9', 'bytes=', 'bytes=-', 'bytes=a-b', 'bytes=0--1', 'bytes 0-9', '',
  ];
  for (const range of refused) {
    const reply = exportRange(exported, range);
    assert.equal(reply.status, 416, JSON.stringify(range));
    assert.equal(reply.headers['content-range'], `bytes */${exported.length}`);
    assert.equal(reply.headers['content-type'], 'text/plain; charset=utf-8');
    for (const name of ['etag', 'content-digest', 'repr-digest']) assert.equal(reply.headers[name], undefined, name);
  }
  assert.equal(exportRange(Buffer.alloc(0), 'bytes=0-').status, 416);
  assert.equal(exportRange(Buffer.alloc(0), 'bytes=0-').headers['content-range'], 'bytes */0');
});

test('If-Match names the export to read from: its ETag, a list holding it or * are served, any other tag is 412', () => {
  const etag = etagOf(exported);
  for (const ifMatch of [etag, `"x", ${etag}`, `${etag},"x"`, `  ${etag}  `, '*']) {
    assert.equal(exportRange(exported, 'bytes=0-9', ifMatch).status, 206, ifMatch);
  }
  // The condition only admits the range: a range outside the export is still 416.
  assert.equal(exportRange(exported, 'bytes=5-4', etag).status, 416);
  assert.equal(exportRange(exported, 'bytes=5-4', '*').status, 416);
  for (const ifMatch of [etagOf(other), `W/${etag}`, etag.slice(1, -1), '', 'x', `${etag}x`, '**', '"*"']) {
    const reply = exportRange(exported, 'bytes=0-9', ifMatch);
    assert.equal(reply.status, 412, JSON.stringify(ifMatch));
    assert.equal(reply.headers['content-type'], 'text/plain; charset=utf-8');
    for (const name of ['etag', 'content-range', 'content-digest', 'repr-digest']) assert.equal(reply.headers[name], undefined, name);
  }
});

test('an export that changed after the first piece is refused for every range, so two exports are never joined', () => {
  const first = exportRange(exported, 'bytes=0-9');
  assert.equal(first.status, 206);
  const ifMatch = first.headers.etag;
  for (const range of ['bytes=10-19', 'bytes=10-', `bytes=${other.length - 1}-`, `bytes=${other.length}-`, 'bytes=5-4', 'items=0-9']) {
    assert.equal(exportRange(other, range, ifMatch).status, 412, range);
  }
  // The condition is judged before the range: a client that holds the old ETag learns that the export changed, not that its range is off.
  assert.equal(exportRange(other, `bytes=${exported.length + 1000}-`, ifMatch).status, 412);
  assert.equal(exportRange(other, `bytes=${exported.length + 1000}-`).status, 416);
  // The same ETag still reads the unchanged export, which is how a piece that failed is read again alone.
  assert.equal(exportRange(exported, 'bytes=10-19', ifMatch).status, 206);
});
