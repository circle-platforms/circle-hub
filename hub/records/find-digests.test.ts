// RecordStore.findDigests: the digests find() would answer, page for page and with the same cursor, without a record body.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords } from '../testing/records.ts';
import type { Page, StoredRecord } from './api.ts';
import { createPool, Database } from './db.ts';

let postgres: TemporaryPostgres;
before(async () => { postgres = await startPostgres(); });
after(async () => { await postgres?.stop(); });

test('the digests of an indexed page are those of find, in its order, with cursors either may continue from', async (t) => {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  const store = kit.store;
  for (let n = 0; n < 7; n++) await store.put({ kind: n === 3 ? 'claim' : 'submission', schema: 'synthetic-page@1', provenance: 'declared', body: { n }, index: [{ key: 'test.page', value: n === 6 ? 'other' : 'main' }] });
  for (const newestFirst of [false, true]) for (const kind of [undefined, 'submission' as const]) for (const limit of [1, 2, 10]) {
    let cursor: string | null = null, other: string | null = null;
    const seen: string[] = [];
    do {
      const query = { key: 'test.page', value: 'main', limit, newestFirst, ...(kind === undefined ? {} : { kind }) };
      const full: Page<StoredRecord> = await store.find({ ...query, cursor });
      const digests: Page<string> = await store.findDigests!({ ...query, cursor: other });
      assert.deepEqual(digests.items, full.items.map((record) => record.digest));
      assert.equal(digests.next, full.next, 'the same cursor');
      seen.push(...digests.items); cursor = full.next; other = digests.next;
    } while (cursor !== null);
    assert.equal(seen.length, kind === undefined ? 6 : 5);
  }
  assert.deepEqual(await store.findDigests!({ key: 'test.page', value: 'none' }), { items: [], next: null });
  assert.deepEqual(await store.findDigests!({ key: 'test.page', value: 'x'.repeat(2000) }), { items: [], next: null }, 'a value put() would refuse was never indexed');
  await assert.rejects(store.findDigests!({ key: 'Not A Key', value: 'main' }), TypeError);
  await assert.rejects(store.findDigests!({ key: 'test.page', value: 'main', kind: 'no-such-kind' as 'claim' }), TypeError);

  // No body leaves the database for it.
  const original = Database.prototype.query, seen: string[] = [];
  Database.prototype.query = (async function (this: Database, ...args: Parameters<typeof original>) { seen.push(String(args[0])); return original.apply(this, args); }) as typeof original;
  try { await store.findDigests!({ key: 'test.page', value: 'main', limit: 3 }); } finally { Database.prototype.query = original; }
  assert.equal(seen.length, 1);
  assert.ok(!/\bbody\b/.test(seen[0]), seen[0]);
});

test('findDigestsBatch and uniform findBatch preserve order and use index scans without sequential scans', async (t) => {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  const store = kit.store;
  for (let n = 0; n < 160; n++) {
    await store.put({ kind: n % 3 === 0 ? 'claim' : 'action', schema: 'synthetic-batch@1', provenance: 'declared', body: { n }, index: [{ key: 'synthetic.batch', value: n % 2 ? 'odd' : 'even' }] });
  }
  const db = new Database(createPool(kit.database, 1));
  t.after(() => db.end());
  await db.query('ANALYZE records; ANALYZE record_index;');

  const descFirst = await store.find({ key: 'synthetic.batch', value: 'odd', newestFirst: true, limit: 3 });
  const ascFirst = await store.find({ key: 'synthetic.batch', value: 'even', newestFirst: false, limit: 3 });
  const descQueries = [
    { key: 'synthetic.batch', value: 'odd', newestFirst: true, limit: 3, cursor: descFirst.next },
    { key: 'synthetic.batch', value: 'even', newestFirst: true, kind: 'action' as const, limit: 4 },
    { key: 'synthetic.batch', value: 'missing', newestFirst: true, limit: 5 },
  ];
  const ascQueries = [
    { key: 'synthetic.batch', value: 'even', newestFirst: false, limit: 3, cursor: ascFirst.next },
    { key: 'synthetic.batch', value: 'odd', newestFirst: false, kind: 'claim' as const, limit: 4 },
  ];
  const captured: Array<{ sql: string; params: unknown[] }> = [];
  const original = Database.prototype.query;
  let recording = true;
  Database.prototype.query = (async function (this: Database, ...args: Parameters<typeof original>) {
    if (recording && String(args[0]).includes('FROM record_index')) captured.push({ sql: String(args[0]), params: [...((args[1] as unknown[]) ?? [])] });
    return original.apply(this, args);
  }) as typeof original;
  let descBatch: Page<string>[], ascBatch: Page<string>[], fullDesc: Page<StoredRecord>[], fullAsc: Page<StoredRecord>[];
  try {
    descBatch = await store.findDigestsBatch!(descQueries);
    ascBatch = await store.findDigestsBatch!(ascQueries);
    recording = false;
    fullDesc = await store.findBatch!(descQueries);
    fullAsc = await store.findBatch!(ascQueries);
  } finally {
    Database.prototype.query = original;
  }
  assert.equal(captured.length, 2, 'one uniform SQL statement per batch direction');
  for (const [group, full, independent] of [[descBatch, fullDesc, await Promise.all(descQueries.map((q) => store.findDigests!(q)))], [ascBatch, fullAsc, await Promise.all(ascQueries.map((q) => store.findDigests!(q)))]] as const) {
    assert.deepEqual(group, independent);
    assert.deepEqual(group.map((p) => p.items), full.map((p) => p.items.map((r) => r.digest)));
    assert.deepEqual(group.map((p) => p.next), full.map((p) => p.next));
  }
  for (const call of captured) {
    const plan = (await db.query<{ 'QUERY PLAN': Array<{ Plan: unknown }> }>(`EXPLAIN (FORMAT JSON) ${call.sql}`, call.params)).rows[0]['QUERY PLAN'][0].Plan;
    const nodes: Array<Record<string, unknown>> = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const rec = node as Record<string, unknown>;
      nodes.push(rec);
      if (Array.isArray(rec.Plans)) for (const child of rec.Plans) visit(child);
    };
    visit(plan);
    const indexScans = nodes.filter((n) => n['Relation Name'] === 'record_index');
    assert.ok(indexScans.length > 0 && indexScans.every((n) => n['Node Type'] === 'Index Scan' && n['Index Name'] === 'record_index_lookup'), JSON.stringify(plan));
  }
});
