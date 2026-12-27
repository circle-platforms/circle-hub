// A node with many entries is read with one query for up to 256 of them. Until 2026-12-26 each entry was a query of its own: an acceptance test of 96 entries asked 64,000 times.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PgRecordStore } from '../records/store.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { catalogXml, DEFAULT_PRODUCERS, extraProducer, makeWorld, startPostgres } from './test-support.ts';

let postgres: TemporaryPostgres;
before(async () => { postgres = await startPostgres(); });
after(() => postgres?.stop());

test('the entries of a node are looked up together', { timeout: 120_000 }, async (t) => {
  const many = 300;
  const entries = Array.from({ length: many }, (_, i) => ({ kind: 'case', path: '/notes', statement: `Synthetic case ${i}`, data: { node: `node-${i}` }, fragments: [{ parser: 'xml@1', selector: 'x/catalog' }], applicability: null }));
  const w = await makeWorld(postgres, { pack: { declaration: { producers: [...DEFAULT_PRODUCERS, extraProducer('extra', { entries })] } } });
  t.after(() => w.close());
  w.external.set('site:tree:many', { bytes: catalogXml({ synthetic: [{ name: 'command' }] }), mediaType: 'application/xml' });
  const built = await w.knowledge.produceTree({ product: w.product, build: { name: 'Rel_ACME_10_6_20', family: 'ACME', line: '10.6', base: 'Rel_ACME_10_6_20', platform: null, built_at: null, released_at: null, sources: { tree: 'site:tree:many' }, root: null } });
  assert.ok(built.ok, built.reason ?? '');
  const asked = { find: 0, findFirstMany: 0 };
  const prototype = PgRecordStore.prototype as unknown as Record<keyof typeof asked, (this: unknown, query: { key: string }, ...rest: unknown[]) => unknown>;
  const original = { find: prototype.find, findFirstMany: prototype.findFirstMany };
  for (const name of ['find', 'findFirstMany'] as const) prototype[name] = function (query, ...rest) { if (query.key === 'knowledge.entry') asked[name]++; return original[name].call(this, query, ...rest); };
  t.after(() => { Object.assign(prototype, original); });
  const page = await w.knowledge.getNodes({ root: built.root!, paths: ['/notes'], depth: 0 }, w.user);
  assert.equal(page!.nodes[0]!.entries.length, many);
  assert.deepEqual(new Set(page!.nodes[0]!.entries.map(({ statement }) => statement)), new Set(entries.map(({ statement }) => statement)));
  assert.deepEqual(asked, { find: 0, findFirstMany: 2 });
});
