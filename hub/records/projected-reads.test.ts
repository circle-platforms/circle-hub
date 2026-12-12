import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectedReads } from './projected-reads.ts';

test('the store bounds both the count and size of projections across distinct functions', () => {
  const cache = new ProjectedReads();
  const first = cache.group(() => 'one'), second = cache.group(() => 'two');
  const row = (n: number) => ({
    seq: String(n), id: String(n), digest: n.toString(16).padStart(64, '0'), kind: 'action', schema: 'action@1',
    provenance: 'observed', created_at: '2026-12-13T00:00:00.000Z', body: '{}',
  });
  cache.remember(first, row(0), 'one');
  for (let n = 1; n <= 32_768; n++) cache.remember(second, row(n), 'two');
  assert.equal(first.size, 0);
  assert.equal(second.size, 32_768);
  const large = 'x'.repeat(4096);
  for (let n = 1; n <= 2048; n++) cache.remember(first, row(n), large);
  assert.equal(second.size, 0);
  assert.ok(first.size < 2048);
  assert.equal(first.get(row(2048).digest)?.value, large);
});
