import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitInputBatches } from './function-batches.ts';

test('batch limits apply to the exact JSON payload, without charging evaluation metadata or shared objects twice', () => {
  const rows = ['甲', '"', '乙', 'a'.repeat(80), '末'].map((text, index) => ({
    key: String(index), input: { text }, options: { objects: { shared: 's'.repeat(256) } },
  }));
  const inputs = (row: typeof rows[number]) => row.input;
  const budget = Buffer.byteLength(JSON.stringify(rows.slice(0, 2).map(inputs)));
  const batches = splitInputBatches(rows, budget, inputs);
  assert.deepEqual(batches.map(batch => batch.map(row => row.key)), [['0', '1'], ['2'], ['3'], ['4']]);
  assert.deepEqual(batches.flat(), rows);
  assert.equal(splitInputBatches(rows.slice(0, 2), budget - 1, inputs).length, 2);
  assert.deepEqual(splitInputBatches([], budget), []);
});
