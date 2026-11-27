import assert from 'node:assert/strict';
import { cp, mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ExternalRead, ExternalReadContext, ExternalReaderPort } from '../ports.ts';
import { sha256Hex } from '../records/api.ts';
import { createTestParserRegistry } from '../testing/parsers.ts';
import { openTestRecords } from '../testing/records.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import {
  findManifest,
  listProductManifests,
  manifestPath,
  readCacheMeta,
  versionKeyOf,
} from './cache-manifests.ts';
import { createKnowledge } from './service.ts';
import {
  BASE_CATALOG,
  FakeExternal,
  catalogXml,
  makeWorld,
  sandboxIsolation,
  standardSite,
  startPostgres,
} from './test-support.ts';
import { TEST_KNOWLEDGE_READ_PORTS } from './testing/read-ports.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

test('syncProduct writes Layer 1 objects and Layer 2 knowledge-version-manifest@1 and restores Layer 3 offline with 0 external calls', async (t) => {
  const firstKit = await openTestRecords({ postgres });
  t.after(() => firstKit.close());

  const w = await makeWorld(postgres, {
    knowledge: { dataDir: firstKit.dataDir },
  });
  t.after(w.close);

  // Use a separate world whose Knowledge instance uses w.kit.dataDir as Layer 1+2 root.
  const knowledge1 = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: firstKit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: w.external,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: null,
    dataDir: firstKit.dataDir,
  });
  const admin1 = (await firstKit.principals.bootstrapAdmin('admin1')).user;
  const external1 = new FakeExternal(firstKit);
  standardSite(external1);

  const k1 = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: firstKit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: external1,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: admin1,
    dataDir: firstKit.dataDir,
  });
  assert.ok(knowledge1);

  const sync = await k1.syncProduct(w.product, { by: admin1, lines: ['1.2'] });
  assert.equal(sync.error, null);
  const built = sync.builds.find((b) => b.name === 'Rel_ACME_1_2_15');
  assert.ok(built && built.root);

  const manifests = await listProductManifests(firstKit.dataDir, w.product.product.id);
  assert.ok(manifests.some((m) => m.version_key === 'Rel_ACME_1_2_15'));
  const mPath = manifestPath(firstKit.dataDir, w.product.product.id, 'Rel_ACME_1_2_15');
  const rawManifest = JSON.parse(await readFile(mPath, 'utf8')) as { schema: string; originals: Array<{ sha256: string; uri: string; system: string }> };
  assert.equal(rawManifest.schema, 'knowledge-version-manifest@1');
  const treeOrig = rawManifest.originals.find((o) => o.system === 'site');
  assert.ok(treeOrig);
  assert.match(treeOrig.uri, /^circle-knowledge:\/\/site\//);

  // Read back Layer 1 object bytes directly from objects dir before DB reset.
  const meta = await readCacheMeta(k1.__context, manifests.find((m) => m.version_key === 'Rel_ACME_1_2_15')!);
  assert.ok(meta !== null && meta.build?.name === 'Rel_ACME_1_2_15');

  // Simulate DB reset: new empty PG DB + fresh dataDir receiving only Layer 1 objects/ and Layer 2 knowledge-cache/manifests/.
  const rebuiltKit = await openTestRecords({ postgres });
  t.after(() => rebuiltKit.close());
  const { user: admin2 } = await rebuiltKit.principals.bootstrapAdmin('admin2');
  await cp(join(firstKit.dataDir, 'objects'), join(rebuiltKit.dataDir, 'objects'), { recursive: true });
  await mkdir(join(rebuiltKit.dataDir, 'knowledge-cache'), { recursive: true });
  await cp(join(firstKit.dataDir, 'knowledge-cache', 'manifests'), join(rebuiltKit.dataDir, 'knowledge-cache', 'manifests'), { recursive: true });

  let networkCalls = 0;
  const blockedExternal: ExternalReaderPort = {
    accepts: async () => true,
    read: async (id) => {
      networkCalls++;
      return { ok: false, id, reason: 'network disabled during offline restore' };
    },
  };

  const k2 = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: rebuiltKit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: blockedExternal,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: admin2,
    dataDir: rebuiltKit.dataDir,
  });

  const restored = await k2.restoreFromCache!(admin2);
  const hit = restored.find((r) => r.version_key === 'Rel_ACME_1_2_15');
  assert.ok(hit && hit.restored && hit.root === built.root);
  assert.equal(networkCalls, 0);

  // Post-rebuild ensureVersionReady serves the offline-restored root with 0 external calls.
  const ensured = await k2.ensureVersionReady!(w.product.product.id, { build: 'Rel_ACME_1_2_15' }, admin2);
  assert.equal(ensured.ok, true);
  assert.equal(ensured.offline_restored, true);
  assert.equal(ensured.root?.root, built.root);
  assert.equal(networkCalls, 0);

  // Original raw bytes copied in Layer 1 remain readable after DB rebuild.
  const storedArtifact = await rebuiltKit.artifacts.records(treeOrig.sha256);
  assert.ok(storedArtifact.length >= 1);
  const objStat = await stat(join(rebuiltKit.dataDir, 'objects', treeOrig.sha256.slice(0, 2), treeOrig.sha256));
  assert.ok(objStat.isFile());
});

test('ensureVersionReady performs conditional 304 validation, selectively updates changed sources, notifies URIs, and retains historical sha256', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);

  const v1 = Buffer.from(catalogXml(BASE_CATALOG), 'utf8');
  const v2 = Buffer.from(catalogXml({ ...BASE_CATALOG, net: [...BASE_CATALOG.net, { name: 'trace', params: [] }] }), 'utf8');
  const v1Sha = sha256Hex(v1);
  const v2Sha = sha256Hex(v2);
  assert.notEqual(v1Sha, v2Sha);

  let phase: 1 | 2 = 1;
  const seenIfNoneMatch: Array<string | null | undefined> = [];
  let unconditionalReads = 0;

  const conditionalExternal: ExternalReaderPort = {
    accepts: async (id) => w.external.accepts(id),
    describeExternalTypes: async () => ({ site: '合成构建站（构建站）', 'site:page': '合成构建站（构建站）', 'site:tree': '合成构建站（构建站）' }),
    read: async (id: string, ctx: ExternalReadContext): Promise<ExternalRead> => {
      if (id === 'site:tree:Rel_ACME_1_2_15') {
        seenIfNoneMatch.push(ctx.cachedRevision?.etag ?? null);
        if (phase === 1) {
          const artifact = await w.kit.artifacts.ingest({
            bytes: v1,
            mediaType: 'application/xml',
            origin: { read: { object: id, resource: 'site', action: null } },
            author: { user: null },
            provenanceType: 'observed',
            visibility: { readers: [ctx.principal.id], admins: true, packs: [], shareable: false },
          });
          return {
            ok: true,
            id,
            revision: 'rev-1',
            artifacts: [{ name: 'original', artifact }],
            manifest: artifact.digest,
            http_meta: { etag: '"v1"', last_modified: 'Mon, 01 Jan 2026 00:00:00 GMT', not_modified: false },
          };
        }
        // Phase 2: upstream file changed -> new etag & bytes
        unconditionalReads++;
        const artifact = await w.kit.artifacts.ingest({
          bytes: v2,
          mediaType: 'application/xml',
          origin: { read: { object: id, resource: 'site', action: null } },
          author: { user: null },
          provenanceType: 'observed',
          visibility: { readers: [ctx.principal.id], admins: true, packs: [], shareable: false },
        });
        return {
          ok: true,
          id,
          revision: 'rev-2',
          artifacts: [{ name: 'original', artifact }],
          manifest: artifact.digest,
          http_meta: { etag: '"v2"', last_modified: 'Tue, 02 Jan 2026 00:00:00 GMT', not_modified: false },
        };
      }
      if (ctx.cachedRevision && ctx.purpose === 'knowledge cache revalidate') {
        // Unchanged sources answer 304 Not Modified without downloading a new body.
        const recs = await w.kit.artifacts.records(ctx.cachedRevision.sha256);
        if (recs.length > 0) {
          return {
            ok: true,
            id,
            revision: '304',
            artifacts: [{ name: 'original', artifact: recs[recs.length - 1] }],
            manifest: recs[recs.length - 1].digest,
            http_meta: { etag: ctx.cachedRevision.etag ?? null, last_modified: ctx.cachedRevision.last_modified ?? null, not_modified: true },
          };
        }
      }
      unconditionalReads++;
      return w.external.read(id, ctx);
    },
  };

  standardSite(w.external);
  const updatedNotifications: string[][] = [];
  const k = createKnowledge({
    ...TEST_KNOWLEDGE_READ_PORTS,
    records: w.kit,
    parsers: createTestParserRegistry(),
    packs: w.packs,
    external: conditionalExternal,
    sandbox: { requireOsIsolation: await sandboxIsolation() },
    admin: w.admin,
    dataDir: w.kit.dataDir,
    onCacheUpdated: (uris) => updatedNotifications.push([...uris]),
  });

  // 1. On-demand first read for unsynced Rel_ACME_1_2_15
  const first = await k.ensureVersionReady!(w.product.product.id, { build: 'Rel_ACME_1_2_15' }, w.user);
  assert.equal(first.ok, true);
  assert.ok(first.root);
  const firstRoot = first.root.root;
  const m1 = await findManifest(w.kit.dataDir, w.product.product.id, versionKeyOf(first.root.build, '1.2'), '1.2');
  assert.ok(m1);
  assert.equal(m1.originals.find((o) => o.external_id === 'site:tree:Rel_ACME_1_2_15')?.revision.etag, '"v1"');

  // 2. Upstream changes only site:tree:Rel_ACME_1_2_15 -> conditional revalidation updates selectively
  phase = 2;
  const readsBefore = unconditionalReads;
  const second = await k.ensureVersionReady!(w.product.product.id, { build: 'Rel_ACME_1_2_15' }, w.user);
  assert.equal(second.ok, true);
  assert.equal(second.updated, true);
  assert.ok(second.root && second.root.root !== firstRoot);
  assert.ok(seenIfNoneMatch.includes('"v1"'));
  assert.equal(unconditionalReads - readsBefore, 1, 'only the changed file was downloaded unconditionally');
  assert.ok(second.changed_uris?.includes('circle-knowledge://site/tree/Rel_ACME_1_2_15'));
  assert.ok(updatedNotifications.flat().includes('circle-knowledge://site/tree/Rel_ACME_1_2_15'));

  // 3. Old sha256 original remains readable and recorded in cache-meta history
  const oldArtifact = await w.kit.artifacts.records(v1Sha);
  assert.ok(oldArtifact.length >= 1, 'previous version source_artifact remains intact');
  const m2 = await findManifest(w.kit.dataDir, w.product.product.id, 'Rel_ACME_1_2_15');
  assert.ok(m2);
  const meta2 = await readCacheMeta(k.__context, m2);
  assert.ok(meta2?.history.some((h) => h.sha256 === v1Sha), 'cache-meta history preserves old sha256');
});
