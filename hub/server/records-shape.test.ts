// records verify --shape, the two cases a count must keep apart: a record kept under another schema is outside the check,
// and a record the store lists and then does not return is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecordStore, StoredRecord } from '../records/api.ts';
import { verifyShapes } from './records-shape.ts';

const LISTED = 'a'.repeat(64), OTHER = 'b'.repeat(64);

function store(returned: ReadonlyArray<StoredRecord>): RecordStore {
  const byDigest = new Map(returned.map((record) => [record.digest, record]));
  return {
    list: async () => ({ items: [{ digest: LISTED }, { digest: OTHER }] as StoredRecord[], next: null }),
    getMany: async (digests: readonly string[]) => new Map(digests.flatMap((digest) => (byDigest.has(digest) ? [[digest, byDigest.get(digest)!] as const] : []))),
    get: async (digest: string) => byDigest.get(digest) ?? null,
  } as unknown as RecordStore;
}

const elsewhere = { id: 'rcd_synthetic', digest: OTHER, kind: 'claim', schema: 'synthetic-build@1', body: { build: 'x' } } as unknown as StoredRecord;

test('a record the store lists and does not return is refused by its digest; a record under another schema is counted outside the check', async () => {
  const report = await verifyShapes(store([elsewhere]), { kinds: ['claim'] });
  assert.deepEqual(report.counts, [{ kind: 'claim', read: 1, converted: 0, current: 0, refused: 1, outside: 1 }]);
  assert.equal(report.refused, 1);
  assert.deepEqual(report.refusals, [{ id: '（未知）', digest: LISTED, kind: 'claim', reason: '存储列出了这条记录，读取时没有返回它' }]);
});

test('with every listed record returned, another schema alone refuses nothing', async () => {
  const report = await verifyShapes(store([elsewhere, { ...elsewhere, digest: LISTED } as StoredRecord]), { kinds: ['claim'] });
  assert.deepEqual(report.counts, [{ kind: 'claim', read: 0, converted: 0, current: 0, refused: 0, outside: 2 }]);
  assert.equal(report.refused, 0);
});
