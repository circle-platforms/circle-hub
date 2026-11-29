import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createHash } from 'node:crypto';
import type { ChecksFile, RequirementsFile, SlotsFile, WorkflowFile } from '../../../contracts/src/pack.ts';
import { SpaceSourceBody } from '../../../contracts/src/spaces.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { storeLegacyHeld } from '../../testing/records.ts';
import { writePack } from '../packs/testing/builder.ts';
import { openHarness, sandboxSkip, type Harness } from './testing/harness.ts';
import { sourceReaderFor } from '../../server/readers.ts';
import { standardDocument, toyMap } from './testing/mindmap.ts';

let postgres: TemporaryPostgres;
let h: Harness;
const dirs: string[] = [];
const skip = await sandboxSkip();

before(async () => {
  postgres = await startPostgres();
  if (skip) return;
  h = await openHarness(postgres);
  const packDir = await mkdtemp(join(tmpdir(), 'circle-hub-private-qa-'));
  dirs.push(packDir);
  const written = await writePack(packDir, {
    id: 'toy-lookup',
    version: '1.0.0',
    kind: 'workflow',
    title: '合成私有问答检索',
    description: '0 要求项无产品版本检索包',
    files: {
      'workflow.json': {
        schema: 'workflow@1',
        inputs: [
          {
            slot: 'doc',
            role: 'subject',
            description: '待检索原文',
            accepts: ['text/plain'],
            required: true,
            many: false,
          },
        ],
        parameters: [],
        product: { catalogs: [] },
        subject: 'doc',
        projection: { module: 'functions/project.ts' },
      } satisfies WorkflowFile,
      'requirements.json': { schema: 'requirements@1', requirements: [] } satisfies RequirementsFile,
      'checks.json': { schema: 'checks@1', checks: [] } satisfies ChecksFile,
      'slots.schema.json': { schema: 'slots@1', item: {}, run: {} } satisfies SlotsFile,
      'SKILL.md': '# 合成私有问答\n\n仅返回检索条目。\n',
      'functions/project.ts': [
        'export default function () {',
        "  return { items: [{ id: 'item-1', label: '问答条目', summary: '合成私有问答条目', location: { parser: 'text@1', selector: 'l/1' }, fields: {} }], warnings: [] };",
        '}',
        '',
      ].join('\n'),
    },
  });
  await h.workflows.add(written.dir);
  h.workflows.assign(h.alice.id, 'toy-lookup');
  h.workflows.assign(h.admin.id, 'toy-lookup');
});

after(async () => {
  await h?.close();
  await postgres?.stop();
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

test('R1 (08-8): 0-req lookup without product/build marks private_member_run & private_member_artifacts, hiding content from unshared admins while preserving metadata list & team share', { skip }, async () => {
  const secretBytes = Buffer.from('ALICE_PRIVATE_QA_CONTENT_SECRET', 'utf8');
  const sha = createHash('sha256').update(secretBytes).digest('hex');
  const uploadedRef = await h.upload(h.alice, secretBytes, 'text/plain');

  const started = await h.service.startRun(
    h.alice,
    { pack: 'toy-lookup', inputs: { doc: { reference: uploadedRef } } },
    h.call(),
  );
  assert.ok(started.run, 'private lookup run should start: ' + JSON.stringify(started));
  const qRun = started.run!;
  const qDetail = await h.service.getRun(h.alice, qRun.run);
  assert.equal(qDetail?.run.private_member_run, true);
  assert.equal((await h.service.runHeader?.(h.alice, qRun.run))?.private_member_run, true);

  const recordsForSha = await h.kit.artifacts.records(sha);
  assert.equal(recordsForSha.length, 1);
  const rec = recordsForSha[0]!;
  assert.equal(await h.kit.artifacts.isPrivateMemberArtifact?.(rec.digest), true);

  // Runner keeps full visibility over private lookup run & upload.
  assert.ok(qDetail);
  assert.equal(await h.kit.artifacts.canRead(h.alice, rec), true);
  assert.ok(await h.kit.artifacts.source(h.alice, sha));
  assert.ok(await sourceReaderFor(h.kit, h.alice).read(sha, { user: h.alice.id, role: h.alice.role }));
  assert.equal(await sourceReaderFor(h.kit, h.alice).exists?.(sha), true);

  // Unshared admin & other user cannot inspect detail, export, or read private upload; exists() stays neutral (null).
  for (const nonOwner of [h.admin, h.bob]) {
    assert.equal(await h.service.getRun(nonOwner, qRun.run), null);
    assert.equal(await h.service.runHeader?.(nonOwner, qRun.run), null);
    assert.equal(await h.service.exportRun?.(nonOwner, qRun.run), null);
    assert.equal(await h.kit.artifacts.canRead(nonOwner, rec), false);
    assert.equal(await h.kit.artifacts.source(nonOwner, sha), null);
    assert.equal(await sourceReaderFor(h.kit, nonOwner).read(sha, { user: nonOwner.id, role: nonOwner.role }), null);
    assert.equal(await sourceReaderFor(h.kit, nonOwner).exists?.(sha), null);
  }
  assert.deepEqual((await h.service.listRuns(h.bob)).items, []);

  // Admin listRuns (/console/runs) keeps redacted metadata row (run id, pack, runner) without items/sources/product or open_runs disclosure.
  const adminListing = await h.service.listRuns(h.admin);
  const redactedRow = adminListing.items.find((row) => row.run === qRun.run);
  assert.ok(redactedRow, 'admin /console/runs listing keeps private lookup header row');
  assert.equal(redactedRow.runner, h.alice.id);
  assert.equal(redactedRow.pack, 'toy-lookup@1.0.0');
  assert.deepEqual(redactedRow.items, []);
  assert.deepEqual(redactedRow.sources, []);
  assert.deepEqual(redactedRow.target_basis, []);
  assert.equal(redactedRow.product, undefined);
  assert.ok(!(adminListing.open_runs ?? []).includes(qRun.run));

  // Normal team workflow run remains visible to admins and NOT marked private_member_run.
  const mapRef = await h.upload(h.alice, toyMap(standardDocument()));
  const teamRun = (await h.service.startRun(h.alice, { pack: 'toy-review', product: 'Meadow', version: '3.2', inputs: { map: { reference: mapRef } } }, h.call())).run!;
  const teamDetail = await h.service.getRun(h.admin, teamRun.run);
  assert.equal(teamDetail?.run.private_member_run, undefined);
  assert.ok(teamDetail);

  // Legacy retain_only source keeps !isPrivateMemberArtifact so held export gate continues to allow admin export.
  const held = await storeLegacyHeld(h.kit, {
    bytes: Buffer.from('token = "synthetic_secret_1234567890"'),
    mediaType: 'text/plain',
    object: 'agile:doc:HELD-1',
    visibility: { readers: [h.alice.id], admins: true, packs: [], shareable: false },
  });
  assert.equal(await h.kit.artifacts.isPrivateMemberArtifact?.(held.digest), false);

  // Sharing source into team space makes the private upload readable via team knowledge share.
  await h.kit.store.put({
    kind: 'knowledge_space_source',
    schema: 'knowledge-space-source@1',
    provenance: 'declared',
    body: SpaceSourceBody.parse({
      sha256: sha,
      artifact: rec.digest,
      size: secretBytes.byteLength,
      space: 'team',
      path: '/问答分享',
      by: h.alice.id,
      at: new Date().toISOString(),
    }),
    index: [
      { key: 'knowledge.space.source', value: 'team' },
      { key: 'knowledge.space.source_hash', value: sha },
    ],
  });
  assert.equal(await h.kit.artifacts.canRead(h.admin, rec), true);
  assert.ok(await h.kit.artifacts.source(h.bob, sha));
});
