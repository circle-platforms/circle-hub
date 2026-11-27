import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { SystemProfile } from '../../../contracts/src/resources.ts';
import { createConnectors, osIsolationAvailable, type Connectors } from '../../../hub/connectors/api.ts';
import { fakePacks } from '../../../hub/connectors/testing/api.ts';
import { manifestDigest, readPackDirectory, validatePack } from '../../../hub/runs/api.ts';
import { createTestParserRegistry } from '../../../hub/testing/parsers.ts';
import { startPostgres, type TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { openTestRecords, type TestRecordsKit } from '../../../hub/testing/records.ts';
import { manifestProblems, readManifest, stagePack } from '../../workflow/case-review/packaging.ts';
import { InMemoryVersionRepository, makeSyntheticVersionBuild, sha256Hex } from './catalog.ts';
import { parseVersionCatalogXml } from './functions/reads.ts';
import { connectVersionServerMcpClient, startVersionServerHttp } from './mcp-server.ts';
import type { UpgradeExecutorHooks } from './types.ts';
import { executeBedVersionUpgrade } from './upgrade.ts';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const TEST_TOKEN = 'syn-vs-bearer-token-value-1';

async function unusedPortOrigin(): Promise<string> {
  const srv = createServer();
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', () => res()));
  const addr = srv.address();
  const port = addr !== null && typeof addr === 'object' ? addr.port : 0;
  await new Promise<void>((res) => srv.close(() => res()));
  return `http://127.0.0.1:${port}`;
}

describe('version-server pack & validation', () => {
  test('manifest and staged directory satisfy pack validation with read-only GET routes', async () => {
    assert.deepEqual(await manifestProblems(HERE), []);
    const temp = await mkdtemp(join(tmpdir(), 'version-server-stage-'));
    try {
      const staged = await stagePack(HERE, join(temp, 'version-server'));
      const read = await readPackDirectory(staged);
      assert.equal(read.ok, true, read.ok ? '' : JSON.stringify(read.problems));
      if (!read.ok) return;
      const validated = await validatePack(read.pack);
      assert.equal(validated.ok, true, validated.ok ? '' : JSON.stringify(validated.problems));
      if (!validated.ok || validated.pack.declarations.kind !== 'system') return;
      const profile = SystemProfile.parse(validated.pack.declarations.system);
      for (const route of profile.routes) {
        assert.equal(route.method, 'GET');
        assert.equal(route.read, true);
        assert.equal(route.body, undefined);
      }
      assert.equal(profile.auth.kind, 'static_header');
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
});

describe('version-server Hub connector integration & verifyConnection', () => {
  let postgres: TemporaryPostgres;
  let records: TestRecordsKit;
  let connectors: Connectors;
  let tempRoot: string;

  before(async () => {
    postgres = await startPostgres();
    records = await openTestRecords({ postgres });
    tempRoot = await mkdtemp(join(tmpdir(), 'version-server-kit-'));
    const stagedDir = await stagePack(HERE, join(tempRoot, 'version-server'));
    const manifest = await readManifest(stagedDir);
    const packs = fakePacks([
      { id: manifest.id, version: manifest.version, digest: manifestDigest(manifest), kind: manifest.kind, directory: stagedDir },
    ]);
    connectors = createConnectors({
      records,
      packs,
      parsers: createTestParserRegistry(),
      log: () => {},
      sandbox: { requireOsIsolation: await osIsolationAvailable() },
      resourceCacheMs: 0,
    });
  });

  after(async () => {
    await records?.close();
    await postgres?.stop();
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  });

  test('verifySystemConnection enforces reachability, plaintext rule, and Bearer credential before resource add, then reads XML & SHA-256 verified artifact', async () => {
    const { user: admin } = await records.principals.bootstrapAdmin('vs-admin');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };

    const goodBuild = makeSyntheticVersionBuild({
      product: 'SYNTH',
      version_line: '10.8',
      build: 'Rel_SYN_10_8_1',
      version: '10.8.1',
      estimated_install_seconds: 95,
      target_models: ['LB-2000'],
      payloadText: 'synthetic-image-payload-10-8-1',
    });
    const corruptBuild = makeSyntheticVersionBuild({
      product: 'SYNTH',
      version_line: '10.8',
      build: 'Rel_SYN_10_8_99_BAD',
      version: '10.8.99',
      payloadText: 'actual-corrupt-bytes',
      declaredSha256Override: '0'.repeat(64),
    });

    const repo = new InMemoryVersionRepository([goodBuild, corruptBuild]);
    const srv = await startVersionServerHttp({ repository: repo, token: TEST_TOKEN });
    try {
      const deadOrigin = await unusedPortOrigin();
      const unreachable = await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'version-server',
        environment: 'test',
        origins: { 'version-server': deadOrigin },
        allow_plaintext: [deadOrigin],
        credentials: { access_token: TEST_TOKEN },
      });
      assert.equal(unreachable.ok, false);
      assert.equal(unreachable.code, 'SOURCE_UNREACHABLE');

      const noPlaintext = await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'version-server',
        environment: 'test',
        origins: { 'version-server': srv.origin },
        credentials: { access_token: TEST_TOKEN },
      });
      assert.equal(noPlaintext.ok, false);
      assert.equal(noPlaintext.code, 'PLAINTEXT_REFUSED');

      const badCred = await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'version-server',
        environment: 'test',
        origins: { 'version-server': srv.origin },
        allow_plaintext: [srv.origin],
        credentials: { access_token: 'wrong-token' },
      });
      assert.equal(badCred.ok, false);
      assert.equal(badCred.code, 'SOURCE_LOGIN_EXPIRED');

      const missingVaultCred = await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'version-server',
        environment: 'test',
        origins: { 'version-server': srv.origin },
        allow_plaintext: [srv.origin],
        credential_names: { access_token: 'MISSING_VS_TOKEN' },
      });
      assert.equal(missingVaultCred.ok, false);
      assert.equal(missingVaultCred.code, 'CREDENTIAL_MISSING');

      await records.variables.setSecrets(
        adminPrincipal,
        [{ name: 'VS_TOKEN', value: TEST_TOKEN }],
        '版本服务器测试凭据',
      );
      const verified = await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'version-server',
        environment: 'test',
        origins: { 'version-server': srv.origin },
        allow_plaintext: [srv.origin],
        credential_names: { access_token: 'VS_TOKEN' },
      });
      assert.equal(verified.ok, true, verified.reason ?? '');

      const res = await connectors.admin.addResource(adminPrincipal, {
        system_pack: 'version-server',
        name: '合成版本服务器',
        environment: 'test',
        origins: { 'version-server': srv.origin },
        allow_plaintext: [srv.origin],
        credentials: { access_token: 'VS_TOKEN' },
      });
      await records.authorizations.grant(adminPrincipal, { permission: 'resource_assign', subject: '*', object: res.id });

      const readContentJson = async (result: Awaited<ReturnType<Connectors['reader']['read']>>): Promise<unknown> => {
        if (!result.ok) assert.fail(result.reason);
        const entry = result.artifacts.find((a) => a.name === 'content');
        assert.ok(entry, 'content artifact present');
        const raw = await records.objects.get(entry.artifact.body.sha256);
        assert.ok(raw, 'content object bytes present');
        return JSON.parse(new TextDecoder().decode(raw));
      };

      const catalogContent = (await readContentJson(
        await connectors.reader.read('versionserver:catalog:line:10.8', { principal: adminPrincipal, run: null, purpose: 'test' }),
      )) as { schema: string; entries: Array<{ build: string; sha256: string }> };
      assert.equal(catalogContent.schema, 'version-catalog@1');
      assert.ok(catalogContent.entries.some((e) => e.build === 'Rel_SYN_10_8_1' && e.sha256 === goodBuild.entry.sha256));

      const artifactContent = (await readContentJson(
        await connectors.reader.read('versionserver:artifact:Rel_SYN_10_8_1', { principal: adminPrincipal, run: null, purpose: 'test' }),
      )) as { verified: boolean; verified_sha256: string; estimated_install_seconds: number };
      assert.equal(artifactContent.verified, true);
      assert.equal(artifactContent.verified_sha256, goodBuild.entry.sha256);
      assert.equal(artifactContent.estimated_install_seconds, 95);

      const corruptRead = await connectors.reader.read('versionserver:artifact:Rel_SYN_10_8_99_BAD', { principal: adminPrincipal, run: null, purpose: 'test' });
      assert.equal(corruptRead.ok, false);
    } finally {
      await srv.close();
    }
  });
});

describe('version-server Streamable HTTP MCP & upgrade failure protection (09-3 / Step 15)', () => {
  test('MCP tools advertise readOnlyHint, serve XML + verified artifacts + duration estimate, gate multi-version switch, and protect failure recovery claims', async () => {
    const buildA = makeSyntheticVersionBuild({
      product: 'SYNTH',
      version_line: '10.8',
      build: 'Rel_SYN_10_8_1',
      version: '10.8.1',
      estimated_install_seconds: 60,
      target_models: ['LB-2000'],
      payloadText: 'binary-image-10-8-1',
    });
    const buildB = makeSyntheticVersionBuild({
      product: 'SYNTH',
      version_line: '10.8',
      build: 'Rel_SYN_10_8_2',
      version: '10.8.2',
      estimated_install_seconds: 180,
      target_models: ['LB-2000'],
      payloadText: 'binary-image-10-8-2',
    });
    const badDigestBuild = makeSyntheticVersionBuild({
      product: 'SYNTH',
      version_line: '10.8',
      build: 'Rel_SYN_10_8_BAD',
      version: '10.8.BAD',
      estimated_install_seconds: 90,
      payloadText: 'corrupted',
      declaredSha256Override: sha256Hex(new TextEncoder().encode('expected-something-else')),
    });

    const repo = new InMemoryVersionRepository([buildA, buildB, badDigestBuild]);
    const srv = await startVersionServerHttp({ repository: repo, token: TEST_TOKEN });
    const mcp = await connectVersionServerMcpClient({ mcpUrl: srv.mcpUrl, token: TEST_TOKEN });

    try {
      const tools = await mcp.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), ['version/estimate_upgrade', 'version/get_artifact', 'version/lookup_xml']);
      for (const t of tools) {
        assert.equal(t.annotations?.readOnlyHint, true, `${t.name} readOnlyHint`);
        assert.equal(t.annotations?.destructiveHint, false, `${t.name} destructiveHint`);
      }

      const xmlRes = await mcp.lookupXml({ version_line: '10.8' });
      assert.equal(xmlRes.ok, true);
      const parsedXml = parseVersionCatalogXml(xmlRes.xml);
      assert.equal(parsedXml.ok, true);
      assert.equal(xmlRes.entries.length, 3);

      const badGet = await mcp.getArtifact('Rel_SYN_10_8_BAD', { verify_bytes: true });
      assert.equal(badGet.ok, false);

      // Multi-version switch without confirmation discloses duration FIRST and flashes NOTHING.
      let touchedDevices = 0;
      const disclosures: Array<{ build: string; seconds: number; text: string }> = [];
      const noopHooks: UpgradeExecutorHooks = {
        transferToBed: async () => { touchedDevices++; return { ok: true }; },
        preFlashBackup: async () => { touchedDevices++; return { ok: true }; },
        applyImage: async () => { touchedDevices++; return { ok: true }; },
        rebootAndProbeVersion: async () => { touchedDevices++; return { ok: true, observed_build: 'Rel_SYN_10_8_2' }; },
      };
      const gated = await executeBedVersionUpgrade({
        client: mcp,
        bed_id: 'bed-a',
        target_build: 'Rel_SYN_10_8_2',
        devices: [{ device: 'lb0', current_build: 'Rel_SYN_10_8_1', model: 'LB-2000' }],
        executor: noopHooks,
        multi_version_switch: true,
        confirmed: false,
        onPreUpgradeDisclosure: (d) => disclosures.push({ build: d.target_build, seconds: d.estimated_install_seconds, text: d.disclosure }),
      });
      assert.equal(gated.status, 'planned');
      assert.equal(gated.awaiting_confirmation, true);
      assert.equal(gated.estimated_install_seconds, 180);
      assert.equal(touchedDevices, 0);
      assert.equal(disclosures.length, 1);
      assert.match(disclosures[0]!.text, /180 秒/);

      // Mid-stage failure at apply_image aborts immediately, never touches lb1, and forbids claiming rollback without probe.
      const calls: string[] = [];
      const failedAtApply = await executeBedVersionUpgrade({
        client: mcp,
        bed_id: 'bed-a',
        target_build: 'Rel_SYN_10_8_2',
        devices: [
          { device: 'lb0', current_build: 'Rel_SYN_10_8_1', model: 'LB-2000' },
          { device: 'lb1', current_build: 'Rel_SYN_10_8_1', model: 'LB-2000' },
        ],
        confirmed: true,
        multi_version_switch: true,
        executor: {
          transferToBed: async ({ device }) => { calls.push(`transfer:${device}`); return { ok: true }; },
          preFlashBackup: async ({ device }) => { calls.push(`backup:${device}`); return { ok: true }; },
          applyImage: async ({ device }) => {
            calls.push(`apply:${device}`);
            return { ok: false, log_excerpt: 'flash write aborted before commit', partition_intact: true, rollback_ready: true };
          },
          rebootAndProbeVersion: async ({ device }) => { calls.push(`probe:${device}`); return { ok: true, observed_build: 'Rel_SYN_10_8_2' }; },
        },
      });
      assert.equal(failedAtApply.ok, false);
      assert.equal(failedAtApply.failed_step, 'apply_image');
      assert.equal(failedAtApply.failed_device, 'lb0');
      assert.match(failedAtApply.log_excerpt ?? '', /flash write aborted/);
      assert.equal(failedAtApply.recoverable_state.rollback_claim_permitted, false);
      assert.match(failedAtApply.recoverable_state.summary, /未实测回退到原版本/);
      assert.doesNotMatch(failedAtApply.recoverable_state.summary, /已自动回退到原版本/);
      assert.deepEqual(calls, ['transfer:lb0', 'backup:lb0', 'apply:lb0'], 'lb1 was never touched after lb0 failed');

      // When reboot_and_probe_version really observes previous build, rollback_claim_permitted becomes true.
      const observedRollback = await executeBedVersionUpgrade({
        client: mcp,
        bed_id: 'bed-a',
        target_build: 'Rel_SYN_10_8_2',
        devices: [{ device: 'lb0', current_build: 'Rel_SYN_10_8_1', model: 'LB-2000' }],
        confirmed: true,
        executor: {
          transferToBed: async () => ({ ok: true }),
          preFlashBackup: async () => ({ ok: true }),
          applyImage: async () => ({ ok: true }),
          rebootAndProbeVersion: async () => ({ ok: false, observed_build: 'Rel_SYN_10_8_1', log_excerpt: 'boot slot reverted' }),
        },
      });
      assert.equal(observedRollback.ok, false);
      assert.equal(observedRollback.failed_step, 'reboot_and_probe_version');
      assert.equal(observedRollback.recoverable_state.rollback_claim_permitted, true);
      assert.equal(observedRollback.recoverable_state.observed_build, 'Rel_SYN_10_8_1');
    } finally {
      await mcp.close();
      await srv.close();
    }
  });
});
