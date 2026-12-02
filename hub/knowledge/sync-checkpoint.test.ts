import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { MAX_GENERATED_INPUTS } from '../records/api.ts';
import { saveSyncCheckpoint } from './sync-checkpoint.ts';

interface Ingested { bytes: Uint8Array; inputs: string[]; name: string }

/** A context that keeps what is ingested and refuses an origin as the artifact store does: more inputs than an origin may name. */
function contextOf() {
  const ingested: Ingested[] = [];
  const actions: Array<{ inputs: string[]; detail: Record<string, unknown> }> = [];
  const context = {
    now: () => new Date('2026-12-02T00:00:00.000Z'),
    records: {
      artifacts: {
        async ingest(input: { bytes: Uint8Array; origin: { generated: { inputs: string[] } }; name: string }) {
          if (input.origin.generated.inputs.length > MAX_GENERATED_INPUTS) throw new TypeError('origin.generated.inputs must be references');
          ingested.push({ bytes: input.bytes, inputs: [...input.origin.generated.inputs], name: input.name });
          const sha256 = createHash('sha256').update(input.bytes).digest('hex');
          return { digest: createHash('sha256').update('record ' + sha256).digest('hex'), body: { sha256 } };
        },
      },
    },
    store: { async putAction(body: { inputs: string[]; detail: Record<string, unknown> }) { actions.push({ inputs: body.inputs, detail: body.detail }); } },
  };
  return { context: context as never, ingested, actions };
}

const pagesOf = (count: number) => Array.from({ length: count }, (_, at) => ({ id: 'synthetic:page:' + at, artifact: createHash('sha256').update('page ' + at).digest('hex'), sha256: 'unused', revision: null, manifest: null }));
const loaderOf = (count: number) => ({ captured: async () => pagesOf(count) }) as never;
const options = { pending: ['synthetic:page:next'], required_builds: [], done: false, sync: 'synthetic-sync' };

test('a sync that read no more pages than an origin names writes one checkpoint made from those pages', async () => {
  const { context, ingested, actions } = contextOf();
  await saveSyncCheckpoint(context, 'synthetic/key', loaderOf(MAX_GENERATED_INPUTS), options);
  assert.equal(ingested.length, 1);
  assert.equal(ingested[0]!.inputs.length, MAX_GENERATED_INPUTS);
  assert.ok(ingested[0]!.inputs.every((input) => /^rec:[0-9a-f]{64}$/.test(input)));
  assert.equal(actions.length, 1);
});

test('a sync that read more pages than an origin names still saves its checkpoint: the pages are named by lists and the checkpoint by the lists', async () => {
  const count = 2 * MAX_GENERATED_INPUTS + 50;
  const { context, ingested, actions } = contextOf();
  await saveSyncCheckpoint(context, 'synthetic/key', loaderOf(count), options);
  const lists = ingested.filter((one) => one.name === 'knowledge-sync-pages.json');
  const checkpoint = ingested.filter((one) => one.name === 'knowledge-sync-checkpoint.json');
  assert.deepEqual(lists.map((list) => list.inputs.length), [MAX_GENERATED_INPUTS, MAX_GENERATED_INPUTS, 50]);
  assert.equal(checkpoint.length, 1);
  // Every page is an input of exactly one list, and every list an input of the checkpoint.
  const named = lists.flatMap((list) => list.inputs);
  assert.equal(new Set(named).size, count);
  assert.deepEqual(named, pagesOf(count).map((page) => 'rec:' + page.artifact));
  assert.deepEqual(checkpoint[0]!.inputs, lists.map((list) => 'src:' + createHash('sha256').update(list.bytes).digest('hex')));
  // What a resumed sync reads is unchanged: the checkpoint's own bytes list every page.
  const saved = JSON.parse(Buffer.from(checkpoint[0]!.bytes).toString('utf8')) as { pending: string[]; captured: Array<{ id: string; artifact: string }> };
  assert.equal(saved.captured.length, count);
  assert.deepEqual(saved.pending, options.pending);
  assert.equal(actions.length, 1);
  assert.equal(actions[0]!.detail.sha256, createHash('sha256').update(checkpoint[0]!.bytes).digest('hex'));
});
