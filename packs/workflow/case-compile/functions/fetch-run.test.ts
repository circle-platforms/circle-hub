import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packRunInputs, unpackRunInputs, type RunInputs } from './fetch-run.ts';

const inputs = (): RunInputs => ({
  run: { run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', items: [{ id: 'a' }] }, result: { run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', acceptance: 'accepted' }, submission: { run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', items: [] },
  originals: { contract: Buffer.from([0, 255, 128, 10, 13]), profile: Buffer.from('{"synthetic":true}'), inventory: Buffer.alloc(0) },
  run_reference: `rec:${'1'.repeat(64)}`, accepted_result_reference: null, materials: [{ slot: 'contract', role: 'expected', reference: `src:${'2'.repeat(64)}`, label: null, media_type: null, sha256: '2'.repeat(64), file: 'contract.json' }],
});

test('the inputs of a run read back from the file a tool kept them in, bytes and all', () => {
  const given = inputs();
  const kept = JSON.parse(JSON.stringify(packRunInputs(given))) as unknown;
  const back = unpackRunInputs(kept);
  assert.ok(back);
  if (!back) return;
  for (const slot of ['contract', 'profile', 'inventory'] as const) assert.deepEqual(Buffer.from(back.originals[slot]), Buffer.from(given.originals[slot]), slot);
  assert.deepEqual({ ...back, originals: null }, { ...given, originals: null }, 'everything else is what it was, a reference that is null included');
});

test('what is not the inputs of a run is not taken for them: a value cut short or written by something else', () => {
  const kept = JSON.parse(JSON.stringify(packRunInputs(inputs()))) as Record<string, unknown>;
  for (const bad of [undefined, null, 'text', 3, {}, { ...kept, run: null }, { ...kept, result: [] }, { ...kept, submission: undefined }, { ...kept, originals: null }, { ...kept, originals: { contract: 'AA==', profile: 'AA==' } }, { ...kept, originals: { contract: 1, profile: 'AA==', inventory: 'AA==' } }]) assert.equal(unpackRunInputs(bad), null, JSON.stringify(bad)?.slice(0, 80));
});
