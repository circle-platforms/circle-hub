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
const TOKEN_A = 'syn-ap-token-member-a';
const TOKEN_B = 'syn-ap-token-member-b';
const TOKEN_OUTSIDER = 'syn-ap-token-outsider';
const VS_TOKEN = 'syn-vs-bearer-token-value-2';

const MEMBER_A: CallerIdentity = { user_id: 'usr_syn_a', display_name: '成员甲', teams: ['tm_net'], is_admin: false };
const MEMBER_B: CallerIdentity = { user_id: 'usr_syn_b', display_name: '同事乙', teams: ['tm_net'], is_admin: false };
const OUTSIDER: CallerIdentity = { user_id: 'usr_syn_c', display_name: '无关人员', teams: ['tm_other'], is_admin: false };
const DEFAULT_TOKENS: Record<string, CallerIdentity> = {
  [AUTO_TOKEN]: MEMBER_A,
  [TOKEN_A]: MEMBER_A,
  [TOKEN_B]: MEMBER_B,
  [TOKEN_OUTSIDER]: OUTSIDER,
};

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
    const srv = await startAutomationPlatformHttp({ store, tokens: DEFAULT_TOKENS });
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

describe('automation-platform 14 MCP tools, annotations, sharing, force_release, precheck & upgrade', () => {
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

    const apSrv = await startAutomationPlatformHttp({ store, tokens: DEFAULT_TOKENS, versionClient: vsClient, upgradeExecutor });
    const apMcp = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: TOKEN_A });
    const apMcpB = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: TOKEN_B });
    const apMcpOutsider = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: TOKEN_OUTSIDER });

    try {
      // 1. All 14 tools & strict MCP annotations for T12.5 safety
      const listedTools = await apMcp.listTools();
      assert.deepEqual(
        listedTools.tools.map((t) => t.name).sort(),
        [
          'bed/acquire',
          'bed/clean',
          'bed/force_release',
          'bed/list',
          'bed/match',
          'bed/onboarding_progress',
          'bed/precheck',
          'bed/program',
          'bed/recheck',
          'bed/register',
          'bed/release',
          'bed/repair',
          'bed/share',
          'bed/upgrade',
        ],
      );
      for (const t of listedTools.tools) {
        const props = ((t.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties) ?? {};
        assert.equal('caller' in props, false, `${t.name} must not advertise caller in inputSchema`);
        const ann = (t.annotations ?? {}) as Record<string, unknown>;
        const meta = (t._meta ?? {}) as Record<string, unknown>;
        if (['bed/list', 'bed/match', 'bed/recheck', 'bed/precheck'].includes(t.name)) {
          assert.equal(ann.readOnlyHint, true, `${t.name} readOnlyHint`);
          assert.equal(ann.destructiveHint, false, `${t.name} destructiveHint`);
        }
        if (t.name === 'bed/force_release' || t.name === 'bed/upgrade' || t.name === 'bed/clean') {
          assert.equal(ann.destructiveHint, true, `${t.name} destructiveHint`);
        }
        if (t.name === 'bed/force_release' || t.name === 'bed/clean') {
          // The call that only shows who holds it, or what the devices hold, is not put to the person; the argument that carries his decision is marked.
          assert.equal(meta['circle/requiresUserInteraction'], undefined, `${t.name} is not put to the person at every call`);
          assert.deepEqual(meta['circle/confirmationArguments'], t.name === 'bed/clean' ? ['confirmed', 'residual_cleanup_confirmed'] : ['confirmed']);
        }
        assert.equal(meta['circle/requiresUserInteraction'], undefined, `${t.name}: no tool of the component is put to the person at every call`);
        if (t.name === 'bed/upgrade') {
          // An install of the build he asked for is not put to the person at every call; the argument that carries his decision is marked.
          assert.equal(meta['circle/requiresUserInteraction'], undefined, `${t.name} is not put to the person at every call`);
          assert.deepEqual(meta['circle/confirmationArguments'], ['confirmed']);
        }
        if (t.name === 'bed/register') {
          assert.deepEqual(meta['circle/confirmationArguments'], ['foreign_activity_confirmed', 'topology_diff_confirmed']);
        }
        if (t.name === 'bed/acquire') {
          assert.deepEqual(meta['circle/confirmationArguments'], ['allow_partial_cases']);
        }
      }

      // HTTP auth & caller spoofing guards (Category 1)
      const noTokenRes = await fetch(`${apSrv.origin}/automation/beds`);
      assert.equal(noTokenRes.status, 401);
      const badTokenRes = await fetch(`${apSrv.origin}/automation/beds`, { headers: { authorization: 'Bearer wrong-token' } });
      assert.equal(badTokenRes.status, 401);

      // 2. Register with 11-4 foreign activity check & S11-13 ownership protection
      const haltedForeign = await apMcp.call('bed/register', {
        inventory: sampleBed('bed-one'),
        foreign_activity: ['外部进程 runner-legacy 正在占用'],
      });
      assert.equal(haltedForeign.isError, true);

      const registered = await apMcp.call('bed/register', {
        inventory: sampleBed('bed-one', 'Rel_SYN_10_8_1'),
        rules_identity_sha256: 'a'.repeat(64),
        foreign_activity: ['外部进程 runner-legacy 正在占用'],
        foreign_activity_confirmed: true,
      });
      assert.equal(registered.isError, false);

      // Spoofed caller arg (outsider claiming to be MEMBER_A) must fail PERMISSION_DENIED
      const spoofed = await apMcpOutsider.call('bed/list', { caller: MEMBER_A });
      assert.equal(spoofed.isError, true);
      assert.equal((spoofed.structuredContent as { code?: string }).code, 'permission_denied');

      // HTTP GET /automation/beds filters strictly by Bearer caller
      const httpOutsider = await fetch(`${apSrv.origin}/automation/beds`, { headers: { authorization: `Bearer ${TOKEN_OUTSIDER}` } });
      assert.equal(httpOutsider.status, 200);
      assert.equal(((await httpOutsider.json()) as { data: { beds: unknown[] } }).data.beds.length, 0);
      const httpForbiddenDetail = await fetch(`${apSrv.origin}/automation/beds/bed-one`, { headers: { authorization: `Bearer ${TOKEN_OUTSIDER}` } });
      assert.equal(httpForbiddenDetail.status, 403);

      // Outsider or B cannot steal an already-owned bed even with confirmation flags
      const hijackAttempt = await apMcpB.call('bed/register', {
        inventory: sampleBed('bed-one'),
        foreign_activity_confirmed: true,
      });
      assert.equal(hijackAttempt.isError, true);
      assert.match(String((hijackAttempt.structuredContent as { message?: string }).message), /无权限/);

      // 3. Before sharing, B sees nothing; after sharing (14-1), B sees & matches bed-one + gap detection (09-4)
      const listBeforeShare = await apMcpB.call('bed/list', {});
      assert.equal(((listBeforeShare.structuredContent as { beds: unknown[] }).beds).length, 0);

      const shared = await apMcp.call('bed/share', { bed_id: 'bed-one', target_kind: 'team', target_id: 'tm_net', op: 'grant' });
      assert.equal(shared.isError, false);

      const outsiderList = await apMcpOutsider.call('bed/list', {});
      assert.equal(((outsiderList.structuredContent as { beds: unknown[] }).beds).length, 0);

      const matched = await apMcpB.call('bed/match', {
        need: {
          cases: [
            { autoid: 'TC-OK', devices: { 'load-balancer': 1, client: 1 }, licenses: ['LIC_HTTP2'] },
            { autoid: 'TC-MISSING-LIC', devices: { 'load-balancer': 1 }, licenses: ['LIC_WAF'] },
            { autoid: 'TC-MISSING-HA', devices: { 'load-balancer': 2 }, licenses: [] },
            { autoid: 'TC-WRONG-MODEL', devices: { 'load-balancer': 1 }, models: { 'load-balancer': 'LB-9999' }, licenses: [] },
          ],
        },
      });
      assert.equal(matched.isError, false);
      const matchData = matched.structuredContent as { schema: string; available_count: number; capability_gaps: Array<{ blocked_autoids: string[]; missing_licenses: string[] }> };
      assert.equal(matchData.schema, 'automation-bed-match-output@1');
      assert.equal(matchData.available_count, 0); // cases require LIC_WAF, 2 load-balancers, and LB-9999
      assert.deepEqual(matchData.capability_gaps[0]?.blocked_autoids, ['TC-MISSING-LIC', 'TC-MISSING-HA', 'TC-WRONG-MODEL']);
      assert.ok(matchData.capability_gaps[0]?.missing_licenses.includes('LIC_WAF'));

      // 4. Non-queued acquire & 14-2 authorized-user force_release with confirmation + active remote job guard
      const acquiredA = await apMcp.call('bed/acquire', { bed_id: 'bed-one', booking_id: 'run_booking_a' });
      assert.equal(acquiredA.isError, false);

      clockMs += 90_000;
      const acquireBlocked = await apMcpB.call('bed/acquire', { bed_id: 'bed-one' });
      assert.equal(acquireBlocked.isError, true);
      assert.match(String((acquireBlocked.structuredContent as { message?: string }).message), /成员甲.*90 秒/);

      // S15-2 colleague occupancy blocks upgrade (isError: true)
      const upgradeBlockedByOcc = await apMcpB.call('bed/upgrade', { bed_id: 'bed-one', target_build: 'Rel_SYN_10_8_2', confirmed: true });
      assert.equal(upgradeBlockedByOcc.isError, true);
      assert.equal((upgradeBlockedByOcc.structuredContent as { code?: string }).code, 'occupied');

      // Unconfirmed force_release returns holder & duration confirmation prompt
      const needConfirm = await apMcpB.call('bed/force_release', { bed_id: 'bed-one', reason: '急用回归测试', confirmed: false });
      assert.equal(needConfirm.isError, true);
      assert.equal((needConfirm.structuredContent as { confirmation_required?: boolean }).confirmation_required, true);
      assert.match(String((needConfirm.structuredContent as { message?: string }).message), /成员甲/);

      // Active remote job blocks force_release
      const liveBed = store.getRaw('bed-one')!;
      liveBed.active_remote_jobs.push('job_remote_99');
      store.seed(liveBed);
      const blockedByJob = await apMcpB.call('bed/force_release', { bed_id: 'bed-one', reason: '急用回归测试', confirmed: true });
      assert.equal(blockedByJob.isError, true);
      assert.equal((blockedByJob.structuredContent as { code?: string }).code, 'occupied');

      // Clear active job -> authorized shared team member B completes force_release
      liveBed.active_remote_jobs = [];
      store.seed(liveBed);
      const forcedOk = await apMcpB.call('bed/force_release', { bed_id: 'bed-one', reason: '确认抢占继续测试', confirmed: true });
      assert.equal(forcedOk.isError, false);

      // 5. 13-2 recheck (credential failure vs hardware fault with owner name) & 11-3 precheck
      const authFailed = await apMcpB.call('bed/recheck', {
        bed_id: 'bed-one',
        probe: { devices: [{ name: 'lb0', management_ip: '192.0.2.20', reachable: true, auth_ok: false }] },
      });
      assert.equal(authFailed.isError, true);
      assert.match(String((authFailed.structuredContent as { message?: string }).message), /lb0.*认证失败/);

      const hwDown = await apMcpB.call('bed/recheck', {
        bed_id: 'bed-one',
        probe: { devices: [{ name: 'lb0', management_ip: '192.0.2.20', reachable: false, error_reason: 'ICMP timeout', stage: 'health_probe' }] },
      });
      assert.equal(hwDown.isError, true);
      assert.match(String((hwDown.structuredContent as { message?: string }).message), /lb0.*成员甲/);

      const precheckUnknown = await apMcp.call('bed/precheck', {
        bed_id: 'bed-one',
        probe: { checker_error: 'gateway exited 1' },
      });
      assert.equal(precheckUnknown.isError, false);
      assert.equal((precheckUnknown.structuredContent as { ready: boolean; findings: Array<{ unknown_from_checker_error?: boolean }> }).ready, false);
      assert.equal((precheckUnknown.structuredContent as { findings: Array<{ unknown_from_checker_error?: boolean }> }).findings[0]?.unknown_from_checker_error, true);

      // S11-10 onboarding progress checkpoint across reconnects
      const savedStep = await apMcp.call('bed/onboarding_progress', {
        bed_id: 'bed-one',
        action: 'set',
        completed_step: 'inventory',
        current_step: 'precheck',
        pending_steps: ['precheck', 'register'],
      });
      assert.equal(savedStep.isError, false);
      const resumedStep = await apMcp.call('bed/onboarding_progress', { bed_id: 'bed-one', action: 'get' });
      assert.equal(resumedStep.isError, false);
      assert.equal(((resumedStep.structuredContent as { progress: { current_step: string } }).progress).current_step, 'precheck');

      // 6. 09-3 / Step 15 collaborative upgrade via version-server: first call discloses duration without touching devices!
      const upGated = await apMcp.call('bed/upgrade', {
        bed_id: 'bed-one',
        target_build: 'Rel_SYN_10_8_2',
      });
      assert.equal(upGated.isError, false);
      assert.equal(((upGated.structuredContent as { upgrade: { awaiting_confirmation: boolean } }).upgrade).awaiting_confirmation, true);
      assert.match(String((upGated.content as Array<{ text?: string }>)[0]?.text ?? ''), /150 秒/);

      const upDone = await apMcp.call('bed/upgrade', {
        bed_id: 'bed-one',
        target_build: 'Rel_SYN_10_8_2',
        confirmed: true,
      });
      assert.equal(upDone.isError, false);
      assert.equal(store.getRaw('bed-one')?.inventory.devices[0]?.installed_build, 'Rel_SYN_10_8_2');
    } finally {
      await apMcpOutsider.close();
      await apMcpB.close();
      await apMcp.close();
      await apSrv.close();
      await vsClient.close();
      await vsSrv.close();
    }
  });
});

describe('automation-platform 09-2 / 09-4 / 13-2+T13 matching, capacity blocking, and self-healing recheck', () => {
  test('09-4 case_requirements block pre-acquire without claiming lease; 09-2 model auto-selects free bed or discloses occupancy; 13-2+T13 self-heals topology without admin', async () => {
    let clockMs = Date.parse('2026-11-27T09:00:00.000Z');
    const store = new AutomationPlatformStore({ now: () => new Date(clockMs) });
    store.register(MEMBER_A, { inventory: sampleBed('bed-a', 'Rel_SYN_10_8_2'), rules_identity_sha256: '1'.repeat(64) });
    store.register(MEMBER_A, { inventory: sampleBed('bed-b', 'Rel_SYN_10_8_2'), rules_identity_sha256: '1'.repeat(64) });
    store.share(MEMBER_A, { bed_id: 'bed-a', target_kind: 'team', target_id: 'tm_net', op: 'grant' });
    store.share(MEMBER_A, { bed_id: 'bed-b', target_kind: 'team', target_id: 'tm_net', op: 'grant' });

    const apSrv = await startAutomationPlatformHttp({ store, tokens: DEFAULT_TOKENS });
    const apMcpA = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: TOKEN_A });
    const apMcpB = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: TOKEN_B });

    try {
      // 1. 09-4: hard capacity gap on case_requirements blocks bed/acquire before claiming occupancy
      const gapAcquire = await apMcpB.call('bed/acquire', {
        bed_id: 'bed-a',
        case_requirements: [
          { autoid: 'TC-1', devices: { 'load-balancer': 1 }, licenses: ['LIC_HTTP2'] },
          { autoid: 'TC-2', devices: { 'load-balancer': 2 }, licenses: ['LIC_WAF'] },
        ],
      });
      assert.equal(gapAcquire.isError, true);
      assert.equal((gapAcquire.structuredContent as { code?: string }).code, 'invalid_parameters');
      assert.deepEqual((gapAcquire.structuredContent as { blocked_autoids?: string[] }).blocked_autoids, ['TC-2']);
      assert.deepEqual((gapAcquire.structuredContent as { compileable_autoids?: string[] }).compileable_autoids, ['TC-1']);
      assert.ok((gapAcquire.structuredContent as { missing_licenses?: string[] }).missing_licenses?.includes('LIC_WAF'));
      assert.equal(store.getRaw('bed-a')?.occupancy, null, 'must leave bed-a unoccupied when blocked by capacity gap');

      // Explicit allow_partial_cases=true permits acquiring for compileable subset
      const partialAcquire = await apMcpB.call('bed/acquire', {
        bed_id: 'bed-a',
        booking_id: 'run_partial_1',
        allow_partial_cases: true,
        case_requirements: [
          { autoid: 'TC-1', devices: { 'load-balancer': 1 }, licenses: ['LIC_HTTP2'] },
          { autoid: 'TC-2', devices: { 'load-balancer': 2 }, licenses: ['LIC_WAF'] },
        ],
      });
      assert.equal(partialAcquire.isError, false);

      // 2. 09-2: compact summary lets model pick free bed-b without human selection gate
      const freeMatch = await apMcpB.call('bed/match', {
        case_requirements: [{ autoid: 'TC-1', devices: { 'load-balancer': 1 }, licenses: ['LIC_HTTP2'] }],
      });
      assert.equal(freeMatch.isError, false);
      const freeData = freeMatch.structuredContent as {
        available_count: number;
        selection_mode: string;
        beds: Array<{ bed_id: string; owner_display: string; capability_labels: Record<string, string>; ips: string[]; installed_builds: string[]; licenses: string[]; occupancy: unknown }>;
      };
      assert.equal(freeData.available_count, 1);
      assert.equal(freeData.selection_mode, 'model_auto_select');
      const bedBView = freeData.beds.find((b) => b.bed_id === 'bed-b')!;
      assert.equal(bedBView.owner_display, '成员甲');
      assert.deepEqual(bedBView.capability_labels, { ha: 'single', protocol: 'http2' });

      // Acquire bed-b as MEMBER_A, advance clock 120s -> match shows holder/since/duration with no queueing
      clockMs += 60_000;
      const acquireB = await apMcpA.call('bed/acquire', { bed_id: 'bed-b', booking_id: 'run_b_hold' });
      assert.equal(acquireB.isError, false);
      clockMs += 120_000;
      const allBusyMatch = await apMcpB.call('bed/match', {
        case_requirements: [{ autoid: 'TC-1', devices: { 'load-balancer': 1 }, licenses: ['LIC_HTTP2'] }],
      });
      assert.equal(allBusyMatch.isError, false);
      const busyData = allBusyMatch.structuredContent as { available_count: number; occupied_beds: Array<{ bed_id: string; holder: string; duration_seconds: number }> };
      assert.equal(busyData.available_count, 0);
      assert.equal(busyData.occupied_beds.length, 2);
      const textOut = ((allBusyMatch.content as Array<{ text?: string }>)[0]?.text ?? '');
      assert.match(textOut, /无排队/);
      assert.match(textOut, /成员甲/);

      // 3. 13-2 + T13: S13-5 self-healing updates devices by default without admin; S11-2 preserves registered rules_identity_sha256 unless explicitly opted in
      const releaseB = await apMcpA.call('bed/release', { bed_id: 'bed-b' });
      assert.equal(releaseB.isError, false);

      // Jump host auth failure explicitly names jump host (not generic unreachable)
      const jhFail = await apMcpB.call('bed/recheck', { bed_id: 'bed-b', probe: { jump_host_auth_ok: false } });
      assert.equal(jhFail.isError, true);
      assert.match(String((jhFail.structuredContent as { message?: string }).message ?? ''), /192\.0\.2\.50.*认证失败/);

      // Default S13-5 recheck updates device IP/model/build without overwriting required rules_identity_sha256
      const defaultHealed = await apMcpB.call('bed/recheck', {
        bed_id: 'bed-b',
        probe: {
          rules_identity_sha256: '2'.repeat(64),
          replace_devices: true,
          devices: [
            { name: 'lb0', role: 'load-balancer', model: 'LB-3000', management_ip: '192.0.2.25', interfaces: ['192.0.2.25/26'], installed_build: 'Rel_SYN_10_8_2', reachable: true },
            { name: 'client0', role: 'client', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], reachable: true },
          ],
          case_requirements: [{ autoid: 'TC-1', devices: { 'load-balancer': 1 }, licenses: ['LIC_HTTP2'] }],
        },
      });
      assert.equal(defaultHealed.isError, false);
      const defaultHealData = defaultHealed.structuredContent as { rules_changed: boolean; updates_applied: boolean; rules_identity_sha256: string; diffs: Array<{ device: string; kind: string }> };
      assert.equal(defaultHealData.rules_changed, true);
      assert.equal(defaultHealData.updates_applied, true);
      assert.equal(defaultHealData.rules_identity_sha256, '1'.repeat(64));
      assert.equal(store.getRaw('bed-b')?.inventory.devices[0]?.management_ip, '192.0.2.25');
      assert.equal(store.getRaw('bed-b')?.inventory.devices[0]?.model, 'LB-3000');
      assert.doesNotMatch(((defaultHealed.content as Array<{ text?: string }>)[0]?.text ?? ''), /management_ip|installed_build|rules_identity_sha256/);

      // Explicit self_heal / apply_rules_identity also updates rules_identity_sha256
      const rulesHealed = await apMcpB.call('bed/recheck', {
        bed_id: 'bed-b',
        probe: {
          rules_identity_sha256: '2'.repeat(64),
          apply_rules_identity: true,
        },
      });
      assert.equal(rulesHealed.isError, false);
      assert.equal(store.getRaw('bed-b')?.rules_identity_sha256, '2'.repeat(64));
    } finally {
      await apMcpB.close();
      await apMcpA.close();
      await apSrv.close();
    }
  });
});

describe('automation-platform reached over MCP alone: no function to read the devices, so what was not read is unknown (S11-1, S11-7)', () => {
  test('bed/precheck says unknown and not ready, bed/clean says unknown and clears nothing, and a JSON value is no function to read with', async () => {
    const store = new AutomationPlatformStore();
    const apSrv = await startAutomationPlatformHttp({ store, tokens: DEFAULT_TOKENS });
    const member = await connectAutomationPlatformMcpClient({ mcpUrl: apSrv.mcpUrl, token: TOKEN_A });
    const said = (told: unknown): string => (((told as { content?: Array<{ text?: string }> }).content) ?? []).map((block) => block.text ?? '').join('\n');
    try {
      assert.equal((await member.call('bed/register', { inventory: sampleBed('bed-unread'), rules_identity_sha256: 'a'.repeat(64) })).isError, false);
      const jump = { host: '192.0.2.50', user: 'runner', credential_ref: 'JH_KEY', host_key_trusted: true };
      for (const layer of ['pre_compile_19', 'pre_dispatch_bed_6']) {
        const told = await member.call('bed/precheck', { bed_id: 'bed-unread', probe: { layer, jump_host: jump } });
        assert.equal(told.isError, false, layer);
        assert.equal((told.structuredContent as { ready: boolean }).ready, false, layer);
        assert.match(said(told), /环境未知/);
        assert.equal(said(told).includes('预检查通过'), false);
      }
      const inJson = { check_residuals: true, clear_residuals: true, recheck_residuals: true, auto_fix_checks: [{ key: 'framework_mirror', check: true }], check_result_channel: true };
      for (const args of [{}, { confirmed: true }, { confirmed: true, approved_items: ['lb0: acl temp_11'] }, { confirmed: true, probe: inJson }]) {
        const told = await member.call('bed/clean', { bed_id: 'bed-unread', ...args });
        assert.equal(told.isError, true, JSON.stringify(args));
        assert.match(said(told), /环境未知/);
        assert.equal(said(told).includes('当前干净'), false);
        assert.equal((told.structuredContent as { ready: boolean; cleared: string[] }).ready, false);
        assert.deepEqual((told.structuredContent as { cleared: string[] }).cleared, []);
      }
      const precheckInJson = await member.call('bed/precheck', { bed_id: 'bed-unread', probe: { layer: 'pre_compile_19', jump_host: jump, ...inJson } });
      assert.equal((precheckInJson.structuredContent as { ready: boolean }).ready, false);
      assert.match(said(precheckInJson), /环境未知/);
    } finally {
      await member.close();
      await apSrv.close();
    }
  });
});
