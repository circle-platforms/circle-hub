// A version the Hub does not hold yet is read from the source systems when a run first names it, which takes as long as those systems
// take. One call waits a bounded time and is then told that it is still being read; the reading goes on, a later call joins it, and
// what it ended with is there for the call that comes back: two minutes when it may be passing, and as long as the reading took
// (within two minutes and thirty) when it is what the source systems say. The reading after that says when the one before it ended.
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
function gated(inner: ExternalReaderPort): { external: ExternalReaderPort; open: () => void; reads: () => number; started: Promise<void> } {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  let signal!: () => void;
  const started = new Promise<void>((resolve) => { signal = resolve; });
  let reads = 0;
  const external: ExternalReaderPort = {
    accepts: (id, ctx) => inner.accepts(id, ctx),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      reads++;
      if (reads === 1) signal();
      await gate;
      return inner.read(id, ctx);
    },
  };
  return { external, open, reads: () => reads, started };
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

  // The caller can time out during preparation. Observe the first source read while the gate is still closed.
  const [first] = await Promise.all([k.ensureVersionReady!(product, target, w.user), slow.started]);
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

test('what a reading that a caller was told to wait for ended with, when it found no such version, is answered to the call that comes back without reading again; one page of the build source could not be read, so it is kept two minutes and no longer', { timeout: 120_000 }, async (t) => {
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

  // The answer says which reading it comes from and until when the Hub answers with it. One listing page of the synthetic site
  // answers 404, so that the build is not listed is not the whole of what the build source has: the answer may be passing.
  assert.equal(ended.definite, undefined);
  assert.match(ended.reason ?? '', /^同步计划有 1 个页面没有读到，其中 site:page:rel_acme_1_3_special：/);
  assert.equal(ended.reason_code, undefined);
  assert.deepEqual(ended.read, { since: '2026-11-01T00:00:00.000Z', ended: '2026-11-01T00:20:00.000Z', again_at: '2026-11-01T00:22:00.000Z' });
  const again = await k.ensureVersionReady!(product, target, w.user);
  assert.deepEqual(again, ended);
  assert.equal(slow.reads(), readsOfOne, 'asking again right away did not read the source systems again');
  // Kept two minutes however long the reading took: what an administrator changes meanwhile reaches the member who asks again.
  minutes(1.9);
  assert.deepEqual(await k.ensureVersionReady!(product, target, w.user), ended);
  assert.equal(slow.reads(), readsOfOne);
  minutes(0.2);
  let later = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(later.root, null);
  // The reading that call started is queued, and on a crowded runner its first read of the source systems can come after the
  // call's own wait has run out. The reading is waited for: how soon it reads is not what is checked.
  for (let asked = 0; later.pending !== undefined && slow.reads() <= readsOfOne && asked < 2000; asked++) later = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(slow.reads() > readsOfOne, 'after that the source systems are asked again');
});

test('a reading that follows one which ended without a root says, while it goes on, when the one before it ended', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  // Reads pass or wait as the test says.
  let hold: Promise<void> | null = null;
  const external: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => { if (hold !== null) await hold; return w.external.read(id, ctx); },
  };
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  const minutes = (n: number): void => { now += n * 60_000; };
  const k = createKnowledge({
    clock: () => new Date(now),
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_9_9_99' };
  let open!: () => void;
  hold = new Promise<void>((resolve) => { open = resolve; });
  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(first.pending);
  assert.equal(first.pending.previous, undefined, 'the first reading has none before it');
  minutes(5);
  open();
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(ended.root, null);
  assert.equal(ended.read?.ended, '2026-11-01T00:05:00.000Z');

  // Past the time the answer is kept, the Hub reads again; the caller whose wait runs out is told what the reading before ended with.
  minutes(5.1);
  hold = new Promise<void>((resolve) => { open = resolve; });
  const second = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(second.pending, 'the second reading is going on');
  assert.equal(second.pending.since, '2026-11-01T00:10:06.000Z');
  assert.equal(second.pending.previous?.ended, '2026-11-01T00:05:00.000Z');
  open();
  let last = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; last.pending !== undefined && asked < 2000; asked++) last = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(last.root, null);
});

test('a root that has appeared since a reading ended without one is what the caller gets, not the answer kept from before it', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  // The build is not on the site while the first reading runs, and is there afterwards.
  let hidden = true;
  let hold: Promise<void> | null = null;
  const external: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      if (hold !== null) await hold;
      if (hidden) return { ok: false, id, reason: 'SOURCE_ABSENT' } as ExternalRead;
      return w.external.read(id, ctx);
    },
  };
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  const minutes = (n: number): void => { now += n * 60_000; };
  const k = createKnowledge({
    clock: () => new Date(now),
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_1_2_15' };
  let open!: () => void;
  hold = new Promise<void>((resolve) => { open = resolve; });
  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(first.pending);
  minutes(20);
  open();
  hold = null;
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(ended.root, null, 'the source systems did not have the build');
  assert.ok(ended.read, 'the answer is kept');

  // An administrator's sync makes the root while the answer is still kept.
  hidden = false;
  const report = await k.syncProduct(w.product, { by: w.admin, includeUnreleased: true });
  assert.ok(report.counts.produced >= 1, JSON.stringify(report.counts));
  minutes(1);
  const after = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(after.pending, undefined);
  assert.equal(after.ok, true);
  assert.ok(after.root, 'the caller gets the root there is now');
});

for (const status of [404, 403]) test(`a build whose source the systems answer HTTP ${status} for: ${status === 404 ? 'the answer says a source is definitely absent and is kept as long as the reading took' : 'the answer is not a definite absence and is kept two minutes, it may be passing'}`, { timeout: 120_000 }, async (t) => {
  const { ReadManifest } = await import('../../contracts/src/resources.ts');
  const { newId } = await import('../records/api.ts');
  const name = 'Rel_ACME_10_6_1_71';
  const listed = { name, family: 'ACME', line: '10.6.1', base: name, platform: null, built_at: null, released_at: '2026-10-01T00:00:00.000Z', sources: { tree: 'site:tree:synthetic' } };
  const w = await makeWorld(postgres, { pack: { functions: { 'plan.ts': `export default input=>({fetch:[],builds:${JSON.stringify([listed])},done:true});` } } });
  t.after(w.close);
  w.external.set('site:page:index', { bytes: '<p>synthetic index</p>', mediaType: 'text/html' });
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  const minutes = (n: number): void => { now += n * 60_000; };
  let hold: Promise<void> | null = null;
  const external: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      if (hold !== null) await hold;
      if (id !== 'site:tree:synthetic') return w.external.read(id, ctx);
      // The build's command tree is refused by the source system, with the read manifest that records the HTTP status.
      const at = new Date(now).toISOString(), code = status === 404 ? 'SOURCE_ABSENT' : 'SOURCE_FORBIDDEN';
      const body = ReadManifest.parse({ action: 'read', run: null, item: null, inputs: [], component: 'connectors@1', lease: null, started_at: at, ended_at: at, result: 'error', error_code: code, external: id, revision: null, resource: newId('res'), environment: 'test', system_pack: { id: 'synthetic-site', version: '1.0.0', digest: 'b'.repeat(64) }, read: 'tree', principal: w.admin.id, purpose: 'synthetic source refusal', requests: [{ key: 'page', round: 1, route: 'page', method: 'GET', path: '/synthetic', query: {}, started_at: at, ended_at: at, status, ok: false, error: code, sha256: null, size: null, media_type: null, etag: null, artifact: null, after_login: false }], reads: [], original: null, artifacts: [], coverage: { complete: false, examined: 0, total: 1 }, reason: 'synthetic failure', warnings: [] });
      const record = await w.kit.store.put({ kind: 'action', schema: 'read-manifest@1', provenance: 'observed', body });
      return { ok: false, id, reason: 'unrelated free text', manifest: record.digest };
    },
  };
  const k = createKnowledge({
    clock: () => new Date(now),
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: name };
  let open!: () => void;
  hold = new Promise<void>((resolve) => { open = resolve; });
  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(first.pending);
  minutes(20);
  open();
  hold = null;
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(ended.root, null);
  assert.ok(ended.reason, 'the report of the build asked for gives the reason');
  if (status === 404) {
    assert.equal(ended.reason_code, 'SOURCE_ABSENT');
    assert.equal(ended.definite, true);
    assert.deepEqual(ended.read, { since: '2026-11-01T00:00:00.000Z', ended: '2026-11-01T00:20:00.000Z', again_at: '2026-11-01T00:40:00.000Z' });
    // Nineteen minutes on, the answer is still the kept one; past the twenty the reading took, the Hub reads again.
    minutes(19);
    assert.deepEqual(await k.ensureVersionReady!(product, target, w.user), ended);
    minutes(2);
  } else {
    assert.equal(ended.reason_code, undefined);
    assert.equal(ended.definite, undefined);
    assert.deepEqual(ended.read, { since: '2026-11-01T00:00:00.000Z', ended: '2026-11-01T00:20:00.000Z', again_at: '2026-11-01T00:22:00.000Z' });
    minutes(1.9);
    assert.deepEqual(await k.ensureVersionReady!(product, target, w.user), ended);
    minutes(0.2);
  }
  // The reading after the kept time is another reading: while it goes on, its answer names when the one before it ended and
  // carries that one's reason and code.
  hold = new Promise<void>((resolve) => { open = resolve; });
  const later = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(later.pending, 'the reading after the kept time is going on');
  assert.deepEqual(later.pending.previous, { ended: '2026-11-01T00:20:00.000Z', reason: ended.reason, ...(status === 404 ? { reason_code: 'SOURCE_ABSENT' } : {}) });
  open();
  hold = null;
});

test('a product pack published since a reading ended is read at once: the answer kept from the pack before it is not given', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  const slow = gated(w.external);
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  const minutes = (n: number): void => { now += n * 60_000; };
  // The same pack until the test publishes another: only the digest of what is published changes.
  let digest: string | null = null;
  const packs = new Proxy(w.packs, {
    get: (inner, property) => {
      if (property === 'products') return async () => (await inner.products()).map((handle) => (digest === null ? handle : { ...handle, digest }));
      const value = Reflect.get(inner, property, inner) as unknown;
      return typeof value === 'function' ? value.bind(inner) : value;
    },
  });
  const k = createKnowledge({
    clock: () => new Date(now),
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs,
    external: slow.external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_9_9_99' };
  const first = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(first.pending);
  minutes(20);
  slow.open();
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(ended.read, 'the answer is kept');
  const readsOfOne = slow.reads();
  minutes(1);
  assert.deepEqual(await k.ensureVersionReady!(product, target, w.user), ended);
  assert.equal(slow.reads(), readsOfOne);
  digest = 'f'.repeat(64);
  let after = await k.ensureVersionReady!(product, target, w.user);
  // As above: the reading that call started is waited for, not timed.
  for (let asked = 0; after.pending !== undefined && slow.reads() <= readsOfOne && asked < 2000; asked++) after = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(slow.reads() > readsOfOne, 'the source systems are read for the pack published since');
  assert.notDeepEqual(after.read, ended.read);
});

test('two calls that find a root has appeared since the kept answer start one reading between them', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  let hidden = true;
  let hold: Promise<void> | null = null;
  // A reading of a version the Hub holds checks each of its sources against the source systems: these reads count the readings.
  let checks = 0;
  const external: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      if (ctx.purpose === 'knowledge cache revalidate') checks++;
      if (hold !== null) await hold;
      if (hidden) return { ok: false, id, reason: 'SOURCE_ABSENT' } as ExternalRead;
      return w.external.read(id, ctx);
    },
  };
  const now = Date.parse('2026-11-01T00:00:00.000Z');
  const k = createKnowledge({
    clock: () => new Date(now),
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, target = { build: 'Rel_ACME_1_2_15' };
  // Readings of one product go one at a time, and so does a sync: when this one has ended, every reading queued before it has.
  const settled = async (): Promise<void> => { await k.syncProduct(w.product, { by: w.admin, dryRun: true }); };
  let open!: () => void;
  hold = new Promise<void>((resolve) => { open = resolve; });
  assert.ok((await k.ensureVersionReady!(product, target, w.user)).pending);
  open();
  hold = null;
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  assert.equal(ended.root, null);
  assert.ok(ended.read, 'the answer is kept');
  hidden = false;
  assert.ok((await k.syncProduct(w.product, { by: w.admin, includeUnreleased: true })).counts.produced >= 1);
  // Both calls find the kept answer and the root that has appeared, while the source systems are slow to answer.
  hold = new Promise<void>((resolve) => { open = resolve; });
  const before = checks;
  const [one, two] = await Promise.all([k.ensureVersionReady!(product, target, w.user), k.ensureVersionReady!(product, target, w.user)]);
  assert.ok(one.root && two.root);
  assert.equal(one.root.root, two.root.root);
  open();
  hold = null;
  await settled();
  const ofThePair = checks - before;
  // What one call alone makes the Hub check is what the two made it check between them.
  await k.ensureVersionReady!(product, target, w.user);
  await settled();
  const ofOne = checks - before - ofThePair;
  assert.ok(ofOne >= 1, 'a reading of a held version checks its sources');
  assert.equal(ofThePair, ofOne, 'one reading between the two calls, not one each');
});

test('the time a reading waits behind another reading of the product is not part of the reading: the kept answer names when it began', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  const slow = gated(w.external);
  let now = Date.parse('2026-11-01T00:00:00.000Z');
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
  const product = w.product.product.id, ahead = { build: 'Rel_ACME_9_9_99' }, behind = { build: 'Rel_ACME_8_8_88' };
  assert.ok((await k.ensureVersionReady!(product, ahead, w.user)).pending);
  const queued = await k.ensureVersionReady!(product, behind, w.user);
  assert.ok(queued.pending, 'the second reading waits its turn');
  assert.equal(queued.pending.since, '2026-11-01T00:00:00.000Z');
  // Ten minutes pass before the source systems answer the first reading; the second then begins, and takes no time.
  now += 10 * 60_000;
  slow.open();
  let ended = await k.ensureVersionReady!(product, behind, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, behind, w.user);
  assert.equal(ended.root, null);
  assert.deepEqual(ended.read, { since: '2026-11-01T00:10:00.000Z', ended: '2026-11-01T00:10:00.000Z', again_at: '2026-11-01T00:12:00.000Z' });
});

const EMPTY_COMPLETE_PLAN = 'export default input=>({fetch:[],builds:[],done:true});';
const minutesBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / 60_000;

/** A reading that takes `took` minutes of the test's clock and ends without a root, as the call that comes back is answered. */
async function readingOf(t: { after: (fn: () => Promise<void> | void) => void }, plan: string | null, target: { build?: string; line?: string }, took: number): Promise<{ ended: Awaited<ReturnType<NonNullable<ReturnType<typeof createKnowledge>['ensureVersionReady']>>> }> {
  const w = await makeWorld(postgres, plan === null ? {} : { pack: { functions: { 'plan.ts': plan } } });
  t.after(w.close);
  // The standard site has a listing page that answers 404; a plan of its own reads the start page alone.
  if (plan === null) standardSite(w.external); else w.external.set('site:page:index', { bytes: '<p>synthetic index</p>', mediaType: 'text/html' });
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  let hold: Promise<void> | null = null;
  const external: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => { if (hold !== null) await hold; return w.external.read(id, ctx); },
  };
  const k = createKnowledge({ clock: () => new Date(now), ...TEST_KNOWLEDGE_READ_PORTS, records: w.kit, parsers: createTestParserRegistry(), packs: w.packs, external, sandbox: { requireOsIsolation: await sandboxIsolation() }, admin: w.admin, dataDir: w.kit.dataDir, versionWaitMs: 40 });
  const product = w.product.product.id;
  let open!: () => void;
  hold = new Promise<void>((resolve) => { open = resolve; });
  assert.ok((await k.ensureVersionReady!(product, target, w.user)).pending);
  now += took * 60_000;
  open();
  hold = null;
  let ended = await k.ensureVersionReady!(product, target, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, target, w.user);
  return { ended };
}

for (const [took, kept] of [[0.5, 2], [20, 20], [45, 30]] as const) {
  test(`a plan that read every page and does not list the build: the answer is what the build source says, and a reading of ${took} minutes is kept ${kept}`, { timeout: 120_000 }, async (t) => {
    const { ended } = await readingOf(t, EMPTY_COMPLETE_PLAN, { build: 'Rel_ACME_9_9_99' }, took);
    assert.equal(ended.root, null);
    assert.equal(ended.definite, true);
    assert.equal(minutesBetween(ended.read!.ended, ended.read!.again_at), kept);
  });
}

test('a plan that did not run to its end leaves open what the build source has: the answer is kept two minutes', { timeout: 120_000 }, async (t) => {
  // It asks for another page each round until the rounds run out, then it says it is not done without a page to read.
  for (const plan of ["export default input=>({fetch:['site:page:more-'+Object.keys(input.read).length],builds:[],done:false});", 'export default input=>({fetch:[],builds:[],done:false});']) {
    const { ended } = await readingOf(t, plan, { build: 'Rel_ACME_9_9_99' }, 20);
    assert.equal(ended.root, null);
    assert.equal(ended.definite, undefined, plan);
    assert.equal(minutesBetween(ended.read!.ended, ended.read!.again_at), 2, plan);
  }
});

test('a version line asked for without a build: not what the source says while a listing page could not be read, and what it says over a plan that read every page', { timeout: 120_000 }, async (t) => {
  const partial = await readingOf(t, null, { line: '9.9' }, 20);
  assert.equal(partial.ended.root, null);
  assert.equal(partial.ended.definite, undefined, 'one listing page could not be read');
  const whole = await readingOf(t, EMPTY_COMPLETE_PLAN, { line: '9.9' }, 20);
  assert.equal(whole.ended.root, null);
  assert.equal(whole.ended.definite, true);
});

test('a reading that ended with an error: the error is answered for two minutes without reading again, and the reading after it says when that one ended', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  let hold: Promise<void> | null = null;
  let lookups = 0;
  // The reading asks who the administrator is before anything else; that lookup waits, then fails.
  const principals = new Proxy(w.kit.principals, { get: (inner, property) => property === 'get' ? async () => { lookups++; if (hold !== null) await hold; throw new Error('synthetic database failure'); } : Reflect.get(inner, property, inner) as unknown });
  const records = new Proxy(w.kit, { get: (inner, property) => property === 'principals' ? principals : Reflect.get(inner, property, inner) as unknown });
  const k = createKnowledge({ clock: () => new Date(now), ...TEST_KNOWLEDGE_READ_PORTS, records, parsers: createTestParserRegistry(), packs: w.packs, external: w.external, sandbox: { requireOsIsolation: await sandboxIsolation() }, admin: w.admin, dataDir: w.kit.dataDir, versionWaitMs: 40 });
  const product = w.product.product.id, target = { build: 'Rel_ACME_9_9_99' };
  let open!: () => void;
  hold = new Promise<void>((resolve) => { open = resolve; });
  assert.ok((await k.ensureVersionReady!(product, target, w.user)).pending, 'told to wait');
  now += 5 * 60_000;
  open();
  hold = null;
  let thrown: unknown = null;
  for (let asked = 0; thrown === null && asked < 2000; asked++) {
    try { assert.ok((await k.ensureVersionReady!(product, target, w.user)).pending, 'either still pending or the error'); } catch (error) { thrown = error; }
  }
  assert.match(String((thrown as Error).message), /synthetic database failure/);
  const lookupsOfOne = lookups;
  now += 60_000;
  await assert.rejects(k.ensureVersionReady!(product, target, w.user), /synthetic database failure/);
  assert.equal(lookups, lookupsOfOne, 'the kept error is answered without another reading');
  // Past the two minutes the Hub reads again; an error has no reason to pass on, only when it ended.
  now += 70_000;
  hold = new Promise<void>((resolve) => { open = resolve; });
  const again = await k.ensureVersionReady!(product, target, w.user);
  assert.ok(again.pending);
  assert.deepEqual(again.pending.previous, { ended: '2026-11-01T00:05:00.000Z' });
  open();
  hold = null;
});

test('a reading that waited behind another is kept as long as its own run took, not as long as it waited', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres, { pack: { functions: { 'plan.ts': EMPTY_COMPLETE_PLAN } } });
  t.after(w.close);
  w.external.set('site:page:index', { bytes: '<p>synthetic index</p>', mediaType: 'text/html' });
  let now = Date.parse('2026-11-01T00:00:00.000Z');
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  // Only the first read of the source systems waits: the first reading holds the product's turn for ten minutes.
  let first = true;
  const external: ExternalReaderPort = { accepts: (id) => w.external.accepts(id), read: async (id, ctx) => { if (first) { first = false; await gate; } return w.external.read(id, ctx); } };
  const k = createKnowledge({ clock: () => new Date(now), ...TEST_KNOWLEDGE_READ_PORTS, records: w.kit, parsers: createTestParserRegistry(), packs: w.packs, external, sandbox: { requireOsIsolation: await sandboxIsolation() }, admin: w.admin, dataDir: w.kit.dataDir, versionWaitMs: 40 });
  const product = w.product.product.id, behind = { build: 'Rel_ACME_8_8_88' };
  assert.ok((await k.ensureVersionReady!(product, { build: 'Rel_ACME_9_9_99' }, w.user)).pending);
  assert.ok((await k.ensureVersionReady!(product, behind, w.user)).pending);
  now += 10 * 60_000;
  open();
  let ended = await k.ensureVersionReady!(product, behind, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, behind, w.user);
  assert.equal(ended.definite, true);
  assert.equal(ended.read!.since, '2026-11-01T00:10:00.000Z');
  assert.equal(minutesBetween(ended.read!.ended, ended.read!.again_at), 2, 'ten minutes of waiting are not ten minutes of reading');
});

test('a sync the Hub refuses before it reads anything (a variable that is not set) gives its reason, and is not what the source systems say', { timeout: 120_000 }, async (t) => {
  const declaration = { variables: [{ name: 'DEMO_SYNC_NOTE', description: 'Synthetic note', schema: { type: 'string' }, default: 'synthetic default' }], sync: { start: ['site:page:index'], plan: { module: 'functions/plan.ts' }, max_rounds: 6, max_reads: 50, options: { note: '${var:DEMO_SYNC_NOTE}' } } };
  const w = await makeWorld(postgres, { pack: { declaration } });
  t.after(w.close);
  standardSite(w.external);
  const k = createKnowledge({ ...TEST_KNOWLEDGE_READ_PORTS, records: w.kit, parsers: createTestParserRegistry(), packs: w.packs, external: w.external, sandbox: { requireOsIsolation: await sandboxIsolation() }, admin: w.admin, dataDir: w.kit.dataDir, versionWaitMs: 5000 });
  const result = await k.ensureVersionReady!(w.product.product.id, { build: 'Rel_ACME_9_9_99' }, w.user);
  assert.equal(result.root, null);
  assert.match(result.reason ?? '', /DEMO_SYNC_NOTE.*circle-hub var set/);
  assert.equal(result.reason_code, undefined);
  assert.equal(result.definite, undefined);
  assert.equal(result.read, undefined, 'nobody was told to wait, so nothing is kept');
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

test('a version the Hub holds is never told to wait: when the Hub is busy reading for the product, a run of it goes on with the root there is', { timeout: 120_000 }, async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  standardSite(w.external);
  // Reads pass until the test holds them.
  const blocked = gated(w.external);
  let hold = false;
  const external: ExternalReaderPort = {
    accepts: (id) => w.external.accepts(id),
    read: (id, ctx) => (hold ? blocked.external : w.external).read(id, ctx),
  };
  const k = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    versionWaitMs: 40,
  });
  const product = w.product.product.id, held = { build: 'Rel_ACME_1_2_15' }, other = { build: 'Rel_ACME_9_9_99' };
  // The version is read for the first time, however long that takes: asked until it is there.
  let first = await k.ensureVersionReady!(product, held, w.user);
  for (let asked = 0; first.pending !== undefined && asked < 2000; asked++) first = await k.ensureVersionReady!(product, held, w.user);
  assert.ok(first.root, 'the version has its root');
  const root = first.root.root;

  // The source systems stop answering while the Hub reads another version of the product: readings of one product go one at a time.
  // A timeout can see the first root while its reading is still finishing. A sync queues
  // behind it, so that the gate below can be entered only by the other version.
  await k.syncProduct(w.product, { by: w.admin, dryRun: true });
  hold = true;
  t.after(blocked.open);
  const [busy] = await Promise.all([k.ensureVersionReady!(product, other, w.user), blocked.started]);
  assert.ok(busy.pending, 'the version the Hub does not hold is told to wait, as before');

  // A run of the version the Hub holds is behind that reading. Its wait runs out, and it goes on with the root there is.
  const second = await k.ensureVersionReady!(product, held, w.user);
  assert.equal(second.pending, undefined, 'a version that has a root is not told to wait');
  assert.equal(second.ok, true);
  assert.equal(second.root?.root, root);
  // The next one is answered the same way while the Hub is still busy.
  const third = await k.ensureVersionReady!(product, held, w.user);
  assert.equal(third.pending, undefined);
  assert.equal(third.root?.root, root);
  assert.ok(second.reason && third.reason, 'each start that stopped waiting carries the reason for the administrator');

  blocked.open();
  let ended = await k.ensureVersionReady!(product, other, w.user);
  for (let asked = 0; ended.pending !== undefined && asked < 2000; asked++) ended = await k.ensureVersionReady!(product, other, w.user);
  assert.equal(ended.root, null, 'the other version does not exist, which the reading that was waited for says');
});
