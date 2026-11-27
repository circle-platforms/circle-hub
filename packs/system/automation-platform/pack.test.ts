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
import { InMemoryVersionRepository, makeSyntheticVersionBuild } from '../version-server/catalog.ts';
import { connectVersionServerMcpClient, startVersionServerHttp } from '../version-server/mcp-server.ts';
import type { UpgradeExecutorHooks } from '../version-server/types.ts';
import { connectAutomationPlatformMcpClient, startAutomationPlatformHttp } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, CallerIdentity } from './types.ts';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const AUTO_TOKEN = 'syn-ap-bearer-token-value-1';
const VS_TOKEN = 'syn-vs-bearer-token-value-2';

const MEMBER_A: CallerIdentity = { user_id: 'usr_syn_a', display_name: '成员甲', teams: ['tm_net'], is_admin: false };
const MEMBER_B: CallerIdentity = { user_id: 'usr_syn_b', display_name: '同事乙', teams: ['tm_net'], is_admin: false };
const OUTSIDER: CallerIdentity = { user_id: 'usr_syn_c', display_name: '无关人员', teams: ['tm_other'], is_admin: false };

function sampleBed(bedId = 'bed-alpha', build = 'Rel_SYN_10_8_1'): AutomationBedInventory {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bedId,
    jump_host: '192.0.2.50',
    gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [
      {
        name: 'lb0',
        role: 'load-balancer',
        model: 'LB-2000',
        management_ip: '192.0.2.20',
        interfaces: ['192.0.2.20/26', '192.0.2.65/26'],
        installed_build: build,
        dispatch_target: true,
        health: 'healthy',
      },
      {
        name: 'client0',
        role: 'client',
        management_ip: '192.0.2.10',
        interfaces: ['192.0.2.10/26'],
        dispatch_target: false,
        health: 'healthy',
      },
    ],
    capabilities: {
      labels: { ha: 'single', protocol: 'http2' },
      licenses: ['LIC_SSL', 'LIC_HTTP2'],
    },
    reserved_ips: ['192.0.2.1-192.0.2.9'],
  };
}

async function unusedPortOrigin(): Promise<string> {
  const srv = createServer();
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', () => res()));
  const addr = srv.address();
  const port = addr !== null && typeof addr === 'object' ? addr.port : 0;
  await new Promise<void>((res) => srv.close(() => res()));
  return `http://127.0.0.1:${port}`;
}

describe('automation-platform pack & validation', () => {
  test('manifest and staged directory satisfy pack validation with read-only GET routes', async () => {
    assert.deepEqual(await manifestProblems(HERE), []);
    const temp = await mkdtemp(join(tmpdir(), 'automation-platform-stage-'));
    try {
      const staged = await stagePack(HERE, join(temp, 'automation-platform'));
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

describe('automation-platform Step 06 Hub connector verification & reads', () => {
  let postgres: TemporaryPostgres;
  let records: TestRecordsKit;
  let connectors: Connectors;
  let tempRoot: string;

  before(async () => {
    postgres = await startPostgres();
    records = await openTestRecords({ postgres });
    tempRoot = await mkdtemp(join(tmpdir(), 'automation-platform-kit-'));
    const stagedDir = await stagePack(HERE, join(tempRoot, 'automation-platform'));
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

  test('verifySystemConnection & resource add connect the 5th universal platform and read bed list/detail', async () => {
    const { user: admin } = await records.principals.bootstrapAdmin('ap-admin');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };

    const store = new AutomationPlatformStore();
    store.register(MEMBER_A, { inventory: sampleBed('bed-alpha') });
    const srv = await startAutomationPlatformHttp({ store, token: AUTO_TOKEN });
    try {
      const dead = await unusedPortOrigin();
      assert.equal((await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'automation-platform',
        environment: 'test',
        origins: { 'automation-api': dead },
        allow_plaintext: [dead],
        credentials: { access_token: AUTO_TOKEN },
      })).code, 'SOURCE_UNREACHABLE');

      assert.equal((await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'automation-platform',
        environment: 'test',
        origins: { 'automation-api': srv.origin },
        credentials: { access_token: AUTO_TOKEN },
      })).code, 'PLAINTEXT_REFUSED');

      assert.equal((await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'automation-platform',
        environment: 'test',
        origins: { 'automation-api': srv.origin },
        allow_plaintext: [srv.origin],
        credentials: { access_token: 'wrong-token' },
      })).code, 'SOURCE_LOGIN_EXPIRED');

      await records.variables.setSecrets(adminPrincipal, [{ name: 'AP_TOKEN', value: AUTO_TOKEN }], '自动化平台测试凭据');
      const okVerify = await connectors.admin.verifyConnection(adminPrincipal, {
        system_pack: 'automation-platform',
        environment: 'test',
        origins: { 'automation-api': srv.origin },
        allow_plaintext: [srv.origin],
        credential_names: { access_token: 'AP_TOKEN' },
      });
      assert.equal(okVerify.ok, true, okVerify.reason ?? '');

      const res = await connectors.admin.addResource(adminPrincipal, {
        system_pack: 'automation-platform',
        name: '通用自动化平台',
        environment: 'test',
        origins: { 'automation-api': srv.origin },
        allow_plaintext: [srv.origin],
        credentials: { access_token: 'AP_TOKEN' },
      });
      await records.authorizations.grant(adminPrincipal, { permission: 'resource_assign', subject: '*', object: res.id });

      const readJson = async (r: Awaited<ReturnType<Connectors['reader']['read']>>) => {
        if (!r.ok) assert.fail(r.reason);
        const entry = r.artifacts.find((a) => a.name === 'content');
        assert.ok(entry);
        const raw = await records.objects.get(entry.artifact.body.sha256);
        assert.ok(raw);
        return JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
      };

      const bedsContent = await readJson(await connectors.reader.read('automation:beds:all', { principal: adminPrincipal, run: null, purpose: 'test' }));
      assert.equal((bedsContent.beds as Array<{ bed_id: string }>)[0]?.bed_id, 'bed-alpha');

      const detailContent = await readJson(await connectors.reader.read('automation:bed:bed-alpha', { principal: adminPrincipal, run: null, purpose: 'test' }));
      assert.equal(detailContent.bed_id, 'bed-alpha');

      const missing = await connectors.reader.read('automation:bed:nonexistent-bed', { principal: adminPrincipal, run: null, purpose: 'test' });
      assert.equal(missing.ok, true);
      if (missing.ok) assert.equal(missing.absent?.code, 'SOURCE_ABSENT');
    } finally {
      await srv.close();
    }
  });
});

describe('automation-platform 10 MCP tools, annotations, sharing, force_release, precheck & upgrade', () => {
  test('full lifecycle over Streamable HTTP MCP + version-server upgrade collaboration', async () => {
    const buildOld = makeSyntheticVersionBuild({ product: 'SYNTH', version_line: '10.8', build: 'Rel_SYN_10_8_1', version: '10.8.1', estimated_install_seconds: 60 });
    const buildNew = makeSyntheticVersionBuild({ product: 'SYNTH', version_line: '10.8', build: 'Rel_SYN_10_8_2', version: '10.8.2', estimated_install_seconds: 150 });
    const vsRepo = new InMemoryVersionRepository([buildOld, buildNew]);
    const vsSrv = await startVersionServerHttp({ repository: vsRepo, token: VS_TOKEN });
    const vsClient = await connectVersionServerMcpClient({ mcpUrl: vsSrv.mcpUrl, token: VS_TOKEN });

    let clockMs = Date.parse('2026-11-27T08:00:00.000Z');
    const store = new AutomationPlatformStore({ now: () => new Date(clockMs) });
    const upgradeExecutor: UpgradeExecutorHooks = {
      transferToBed: async () => ({ ok: true }),
      preFlashBackup: async () => ({ ok: true }),
      applyImage: async () => ({ ok: true }),
      rebootAndProbeVersion: async ({ targetBuild }) => ({ ok: true, observed_build: targetBuild }),
    };

    const apSrv = await startAutomationPlatformHttp({ store, token: AUTO_TOKEN, versionClient: vsClient, upgradeExecutor });
    const apMcp = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: AUTO_TOKEN });

    try {
      // 1. All 10 tools & strict MCP annotations for T12.5 safety
      const listedTools = await apMcp.listTools();
      assert.deepEqual(
        listedTools.tools.map((t) => t.name).sort(),
        ['bed/acquire', 'bed/force_release', 'bed/list', 'bed/match', 'bed/precheck', 'bed/recheck', 'bed/register', 'bed/release', 'bed/share', 'bed/upgrade'],
      );
      for (const t of listedTools.tools) {
        const ann = (t.annotations ?? {}) as Record<string, unknown>;
        if (['bed/list', 'bed/match', 'bed/recheck', 'bed/precheck'].includes(t.name)) {
          assert.equal(ann.readOnlyHint, true, `${t.name} readOnlyHint`);
          assert.equal(ann.destructiveHint, false, `${t.name} destructiveHint`);
        }
        if (t.name === 'bed/force_release' || t.name === 'bed/upgrade') {
          assert.equal(ann.destructiveHint, true, `${t.name} destructiveHint`);
          const meta = (t._meta ?? {}) as Record<string, unknown>;
          assert.equal(meta['circle/requiresUserInteraction'], true, `${t.name} _meta.circle/requiresUserInteraction`);
        }
      }

      // 2. Register with 11-4 foreign activity check & S11-13 ownership protection
      const haltedForeign = await apMcp.call('bed/register', {
        caller: MEMBER_A,
        inventory: sampleBed('bed-one'),
        foreign_activity: ['外部进程 runner-legacy 正在占用'],
      });
      assert.equal(haltedForeign.isError, true);

      const registered = await apMcp.call('bed/register', {
        caller: MEMBER_A,
        inventory: sampleBed('bed-one', 'Rel_SYN_10_8_1'),
        rules_identity_sha256: 'a'.repeat(64),
        foreign_activity: ['外部进程 runner-legacy 正在占用'],
        foreign_activity_confirmed: true,
      });
      assert.equal(registered.isError, false);

      // Outsider or B cannot steal an already-owned bed even with confirmation flags
      const hijackAttempt = await apMcp.call('bed/register', {
        caller: MEMBER_B,
        inventory: sampleBed('bed-one'),
        foreign_activity_confirmed: true,
      });
      assert.equal(hijackAttempt.isError, true);
      assert.match(String((hijackAttempt.structuredContent as { message?: string }).message), /无权限/);

      // 3. Before sharing, B sees nothing; after sharing (14-1), B sees & matches bed-one + gap detection (09-4)
      const listBeforeShare = await apMcp.call('bed/list', { caller: MEMBER_B });
      assert.equal(((listBeforeShare.structuredContent as { beds: unknown[] }).beds).length, 0);

      const shared = await apMcp.call('bed/share', { caller: MEMBER_A, bed_id: 'bed-one', target_kind: 'team', target_id: 'tm_net', op: 'grant' });
      assert.equal(shared.isError, false);

      const outsiderList = await apMcp.call('bed/list', { caller: OUTSIDER });
      assert.equal(((outsiderList.structuredContent as { beds: unknown[] }).beds).length, 0);

      const matched = await apMcp.call('bed/match', {
        caller: MEMBER_B,
        need: {
          cases: [
            { autoid: 'TC-OK', devices: { 'load-balancer': 1, client: 1 }, licenses: ['LIC_HTTP2'] },
            { autoid: 'TC-MISSING-LIC', devices: { 'load-balancer': 1 }, licenses: ['LIC_WAF'] },
            { autoid: 'TC-MISSING-HA', devices: { 'load-balancer': 2 }, licenses: [] },
          ],
        },
      });
      assert.equal(matched.isError, false);
      const matchData = matched.structuredContent as { schema: string; available_count: number; capability_gaps: Array<{ blocked_autoids: string[]; missing_licenses: string[] }> };
      assert.equal(matchData.schema, 'automation-bed-match-output@1');
      assert.equal(matchData.available_count, 0); // cases require LIC_WAF and 2 load-balancers
      assert.deepEqual(matchData.capability_gaps[0]?.blocked_autoids, ['TC-MISSING-LIC', 'TC-MISSING-HA']);
      assert.ok(matchData.capability_gaps[0]?.missing_licenses.includes('LIC_WAF'));

      // 4. Non-queued acquire & 14-2 authorized-user force_release with confirmation + active remote job guard
      const acquiredA = await apMcp.call('bed/acquire', { caller: MEMBER_A, bed_id: 'bed-one', booking_id: 'run_booking_a' });
      assert.equal(acquiredA.isError, false);

      clockMs += 90_000;
      const acquireBlocked = await apMcp.call('bed/acquire', { caller: MEMBER_B, bed_id: 'bed-one' });
      assert.equal(acquireBlocked.isError, true);
      assert.match(String((acquireBlocked.structuredContent as { message?: string }).message), /成员甲.*90 秒/);

      // Unconfirmed force_release returns holder & duration confirmation prompt
      const needConfirm = await apMcp.call('bed/force_release', { caller: MEMBER_B, bed_id: 'bed-one', reason: '急用回归测试', confirmed: false });
      assert.equal(needConfirm.isError, true);
      assert.equal((needConfirm.structuredContent as { confirmation_required?: boolean }).confirmation_required, true);
      assert.match(String((needConfirm.structuredContent as { message?: string }).message), /成员甲/);

      // Active remote job blocks force_release
      const liveBed = store.getRaw('bed-one')!;
      liveBed.active_remote_jobs.push('job_remote_99');
      store.seed(liveBed);
      const blockedByJob = await apMcp.call('bed/force_release', { caller: MEMBER_B, bed_id: 'bed-one', reason: '急用回归测试', confirmed: true });
      assert.equal(blockedByJob.isError, true);
      assert.equal((blockedByJob.structuredContent as { code?: string }).code, 'occupied');

      // Clear active job -> authorized shared team member B completes force_release
      liveBed.active_remote_jobs = [];
      store.seed(liveBed);
      const forcedOk = await apMcp.call('bed/force_release', { caller: MEMBER_B, bed_id: 'bed-one', reason: '确认抢占继续测试', confirmed: true });
      assert.equal(forcedOk.isError, false);

      // 5. 13-2 recheck (credential failure vs hardware fault with owner name) & 11-3 precheck
      const authFailed = await apMcp.call('bed/recheck', {
        caller: MEMBER_B,
        bed_id: 'bed-one',
        probe: { devices: [{ name: 'lb0', management_ip: '192.0.2.20', reachable: true, auth_ok: false }] },
      });
      assert.equal(authFailed.isError, true);
      assert.match(String((authFailed.structuredContent as { message?: string }).message), /lb0.*认证失败/);

      const hwDown = await apMcp.call('bed/recheck', {
        caller: MEMBER_B,
        bed_id: 'bed-one',
        probe: { devices: [{ name: 'lb0', management_ip: '192.0.2.20', reachable: false, error_reason: 'ICMP timeout', stage: 'health_probe' }] },
      });
      assert.equal(hwDown.isError, true);
      assert.match(String((hwDown.structuredContent as { message?: string }).message), /lb0.*成员甲/);

      const precheckUnknown = await apMcp.call('bed/precheck', {
        caller: MEMBER_A,
        bed_id: 'bed-one',
        probe: { checker_error: 'gateway exited 1' },
      });
      assert.equal(precheckUnknown.isError, false);
      assert.equal((precheckUnknown.structuredContent as { ready: boolean; findings: Array<{ unknown_from_checker_error?: boolean }> }).ready, false);
      assert.equal((precheckUnknown.structuredContent as { findings: Array<{ unknown_from_checker_error?: boolean }> }).findings[0]?.unknown_from_checker_error, true);

      // 6. 09-3 / Step 15 collaborative upgrade via version-server
      const upGated = await apMcp.call('bed/upgrade', {
        caller: MEMBER_A,
        bed_id: 'bed-one',
        target_build: 'Rel_SYN_10_8_2',
        multi_version_switch: true,
        confirmed: false,
      });
      assert.equal(upGated.isError, false);
      assert.equal(((upGated.structuredContent as { upgrade: { awaiting_confirmation: boolean } }).upgrade).awaiting_confirmation, true);

      const upDone = await apMcp.call('bed/upgrade', {
        caller: MEMBER_A,
        bed_id: 'bed-one',
        target_build: 'Rel_SYN_10_8_2',
        multi_version_switch: true,
        confirmed: true,
      });
      assert.equal(upDone.isError, false);
      assert.equal(store.getRaw('bed-one')?.inventory.devices[0]?.installed_build, 'Rel_SYN_10_8_2');
    } finally {
      await apMcp.close();
      await apSrv.close();
      await vsClient.close();
      await vsSrv.close();
    }
  });
});
