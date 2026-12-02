// A version the Hub does not hold yet is read from the source systems when a run first names it, which takes as long as those systems
// take. One call waits a bounded time and is then told that it is still being read; the reading goes on, a later call joins it, and
// what it ended with is there for the call that comes back.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ExternalRead, ExternalReadContext, ExternalReaderPort } from '../ports.ts';
import { createTestParserRegistry } from '../testing/parsers.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { createKnowledge } from './service.ts';
import { makeWorld, sandboxIsolation, standardSite, startPostgres } from './test-support.ts';
import { TEST_KNOWLEDGE_READ_PORTS } from './testing/read-ports.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/** A reader whose reads all wait until the gate is opened, and that counts them. */
function gated(inner: ExternalReaderPort): { external: ExternalReaderPort; open: () => void; reads: () => number } {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  let reads = 0;
  const external: ExternalReaderPort = {
    accepts: (id, ctx) => inner.accepts(id, ctx),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      reads++;
      await gate;
      return inner.read(id, ctx);
    },
  };
  return { external, open, reads: () => reads };
}

test('a call waits a bounded time for a version that is being read, a later call joins that reading, and the root is there when it has ended', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  const slow = gated(w.external);
  const k = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: slow.external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_1_2_15' };

  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(first.ok, false);
  assert.equal(first.root, null);
  assert.ok(first.pending, 'the call was told that the version is still being read');
  assert.ok(Date.parse(first.pending.retry_at) > Date.parse(first.pending.since));
  const readsOfOne = slow.reads();
  assert.ok(readsOfOne >= 1, 'the reading has begun');

  // The later call joins the reading that is going on: it names the same beginning and starts no reading of its own behind it.
  const second = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(second.pending);
  assert.equal(second.pending.since, first.pending.since);
  assert.equal(slow.reads(), readsOfOne);

  // Another version of the product is another reading (it waits its own bounded time behind the first).
  const other = await k.ensureVersionReady!(product, { build: 'Rel_ACME_9_9_99' }, w.user);
  assert.ok(other.pending);
  assert.notEqual(other.pending.since, undefined);

  slow.open();
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(ended.pending, undefined);
  assert.equal(ended.ok, true);
  assert.ok(ended.root, 'the version that was read has its root');
});

test('what a reading that a caller was told to wait for ended with, when it found no such version, is answered to the call that comes back without reading again, for twice as long as the reading took', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  const slow = gated(w.external);
  // The clock is the test's: the reading takes twenty minutes of it.
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  const minutes = (n: number): void => { now += n * 60_000; };
  const k = createKnowledge({
    clock: () => new Date(now),
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: slow.external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_9_9_99' };

  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(first.pending);
  assert.equal(first.pending.since, '2026-11-01T00:00:00.000Z');
  minutes(20);
  slow.open();
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(ended.pending, undefined);
  assert.equal(ended.root, null, 'there is no such version');
  const readsOfOne = slow.reads();

  const again = await k.ensureVersionReady!(product, target, w.user);
  assert.deepEqual(again, ended);
  assert.equal(slow.reads(), readsOfOne, 'asking again right away did not read the source systems again');
  // Twenty minutes of reading are kept forty: still answered from what was kept after thirty-nine, read again after forty-one.
  minutes(39);
  assert.deepEqual(await k.ensureVersionReady!(product, target, w.user), ended);
  assert.equal(slow.reads(), readsOfOne);
  minutes(2);
  const later = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(later.root, null);
  assert.ok(slow.reads() > readsOfOne, 'after that the source systems are asked again');
});

test('a reading that ends within the time a call waits is answered as before, and the next call reads again', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  let reads = 0;
  const counting: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: (id, ctx) => { reads++; return w.external.read(id, ctx); },
  };
  const k = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: counting,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_9_9_99' };
  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(first.pending, undefined);
  assert.equal(first.root, null);
  const readsOfOne = reads;
  assert.ok(readsOfOne >= 1);
  // Nobody was told to wait, so nothing is kept: the source systems are asked again, as they always were.
  const second = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(second.pending, undefined);
  assert.ok(reads > readsOfOne);
});
