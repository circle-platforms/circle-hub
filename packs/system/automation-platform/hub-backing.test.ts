import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ExecutorRegistry } from '../../../hub/dispatch/api.ts';
import { definition } from '../../../hub/dispatch/testing/definition.ts';
import { LeaseService } from '../../../hub/leases/api.ts';
import { Database, createPool } from '../../../hub/records/api.ts';
import { startPostgres } from '../../../hub/testing/postgres.ts';
import { openTestRecords } from '../../../hub/testing/records.ts';
import { connectAutomationPlatformMcpClient, startAutomationPlatformHttp } from './mcp-server.ts';
import { createClaimGuard, notGivenSentence } from '../../../hub/server/assemble/claim-guard.ts';
import { SYNTHETIC_CONSOLE_PASSWORD } from '../../../hub/server/testing.ts';
import { createHubAutomationBacking, createHubTokenCallerResolver } from './hub-backing.ts';
import { scriptedBooking } from './scripted-booking.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory } from './types.ts';

function sampleBed(bedId = 'bed-pg-1'): AutomationBedInventory {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bedId,
    jump_host: '192.0.2.50',
    gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [
      {
        name: 'dut0',
        role: 'load-balancer',
        model: 'LB-2000',
        management_ip: '192.0.2.20',
        interfaces: ['192.0.2.20/26'],
        installed_build: 'Rel_SYN_10_8_1',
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
    capabilities: { labels: { tier: 'ha' }, licenses: ['LIC_HTTP2'] },
    reserved_ips: [],
  };
}

describe('automation-platform Hub PostgreSQL, LeaseService & Bearer token backing', () => {
  test('real Hub tokens authenticate callers, reject spoofing, persist beds/onboarding, and share LeaseService ownership without split-brain', async (t) => {
    const postgres = await startPostgres();
    t.after(() => postgres.stop());
    const records = await openTestRecords({ postgres });
    t.after(() => records.close());
    const leaseDb = new Database(createPool(records.database, 2));
    t.after(() => leaseDb.end());
    const leases = new LeaseService(leaseDb, { records: records.store });

    const { user: admin } = await records.principals.bootstrapAdmin('ap-pg-admin');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };
    const owner = await records.principals.createUser(adminPrincipal, 'pg-owner', 'user');
    const { token: ownerToken } = await records.principals.issueToken(adminPrincipal, owner.id, 'owner-cli');
    const colleague = await records.principals.createUser(adminPrincipal, 'pg-colleague', 'user');
    const { token: colleagueToken } = await records.principals.issueToken(adminPrincipal, colleague.id, 'colleague-cli');
    const outsider = await records.principals.createUser(adminPrincipal, 'pg-outsider', 'user');
    const { token: outsiderToken } = await records.principals.issueToken(adminPrincipal, outsider.id, 'outsider-cli');
    const team = await records.teams.create(adminPrincipal, 'team-pg-net');
    await records.teams.add(adminPrincipal, team.id, owner.id);
    await records.teams.add(adminPrincipal, team.id, colleague.id);

    const backing = createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) });
    const store = new AutomationPlatformStore({ backing });
    await store.init();
    const resolveCaller = createHubTokenCallerResolver(records);

    const srv = await startAutomationPlatformHttp({ store, resolveCaller });
    t.after(() => srv.close());
    const ownerMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: ownerToken });
    const colleagueMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: colleagueToken });
    const outsiderMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: outsiderToken });
    t.after(async () => {
      await outsiderMcp.close();
      await colleagueMcp.close();
      await ownerMcp.close();
    });

    // Register via MCP -> creates real Hub lease_registration (`bed/bed-pg-1/`) & PG record
    const reg = await ownerMcp.call('bed/register', { inventory: sampleBed('bed-pg-1'), rules_identity_sha256: 'a'.repeat(64) });
    assert.equal(reg.isError, false, JSON.stringify(reg));
    const regs = await leases.registrations('bed/');
    assert.equal(regs.some((r) => r.prefix === 'bed/bed-pg-1/' && r.owner === owner.id), true);

    // Outsider cannot spoof owner identity via args.caller
    const spoof = await outsiderMcp.call('bed/list', {
      caller: { user_id: owner.id, display_name: owner.name, teams: [team.id], is_admin: false },
    });
    assert.equal(spoof.isError, true);
    assert.equal((spoof.structuredContent as { code?: string }).code, 'permission_denied');

    // Share with team & acquire via MCP -> holds real PG device lease keys (`bed/<bed_id>/<device>`) shared with test-bed!
    await ownerMcp.call('bed/share', { bed_id: 'bed-pg-1', target_kind: 'team', target_id: team.id, op: 'grant' });
    const acq = await ownerMcp.call('bed/acquire', { bed_id: 'bed-pg-1' });
    assert.equal(acq.isError, false, JSON.stringify(acq));
    const liveLeases = await leases.view('bed/', true);
    assert.equal(liveLeases.entries.some((e) => e.key === 'bed/bed-pg-1/dut0' && e.user === owner.id), true);
    assert.equal(liveLeases.entries.some((e) => e.key === 'bed/bed-pg-1/client0' && e.user === owner.id), true);

    // test-bed format lease acquire on dut0 is blocked while automation-platform holds bed-pg-1
    const tbConflict = await leases.acquire({ keys: ['bed/bed-pg-1/dut0'], prefix: 'bed/', holder: { user: colleague.id, run: 'run_01m5h9zh07x7amhg4bwmye5yhw' } });
    assert.equal(tbConflict.ok, false);

    // Colleague cannot acquire while held in shared PG LeaseService
    const blocked = await colleagueMcp.call('bed/acquire', { bed_id: 'bed-pg-1' });
    assert.equal(blocked.isError, true);
    assert.equal((blocked.structuredContent as { code?: string }).code, 'occupied');

    // Onboarding checkpoint saved & reloaded into a fresh AutomationPlatformStore over the same PG!
    await ownerMcp.call('bed/onboarding_progress', {
      bed_id: 'bed-pg-1',
      action: 'set',
      completed_step: 'inventory',
      current_step: 'register',
    });

    const reloaded = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) }) });
    await reloaded.init();
    const rawReloaded = reloaded.getRaw('bed-pg-1');
    assert.ok(rawReloaded);
    assert.equal(rawReloaded.owner.user_id, owner.id);
    assert.equal(rawReloaded.occupancy?.holder_id, owner.id);
    const reloadedProgress = await reloaded.onboardingProgress({ user_id: owner.id, display_name: owner.name, teams: [team.id], is_admin: false }, { bed_id: 'bed-pg-1', action: 'get' });
    assert.equal(reloadedProgress.ok, true);
    if (reloadedProgress.ok) {
      assert.equal((reloadedProgress.data.progress as { current_step: string }).current_step, 'register');
    }

    // Release via MCP -> test-bed LeaseService acquire succeeds, and blocks automation-platform bed/acquire & shows up in init()
    const rel = await ownerMcp.call('bed/release', { bed_id: 'bed-pg-1' });
    assert.equal(rel.isError, false, JSON.stringify(rel));
    const tbRun = 'run_01m5h9zh07x7amhg4bwmye5yhx';
    const tbAcquire = await leases.acquire({ keys: ['bed/bed-pg-1/dut0'], prefix: 'bed/', holder: { user: colleague.id, run: tbRun } });
    assert.equal(tbAcquire.ok, true);
    const apAfterTb = await ownerMcp.call('bed/acquire', { bed_id: 'bed-pg-1' });
    assert.equal(apAfterTb.isError, true);
    assert.equal((apAfterTb.structuredContent as { code?: string }).code, 'occupied');
    const seenAfterTb = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) }) });
    await seenAfterTb.init();
    assert.equal(seenAfterTb.getRaw('bed-pg-1')?.occupancy?.holder_id, colleague.id);
  });

  test('a name that is not his stops a member at registration, saying whose it is: an administrator\'s executor that was not given to him, or another member\'s environment', async (t) => {
    const postgres = await startPostgres();
    t.after(() => postgres.stop());
    const records = await openTestRecords({ postgres });
    t.after(() => records.close());
    const leaseDb = new Database(createPool(records.database, 2));
    t.after(() => leaseDb.end());
    const registry = new ExecutorRegistry(records);
    const leases = new LeaseService(leaseDb, { records: records.store, claimGuard: createClaimGuard({ records, executors: registry }) });
    const { user: admin } = await records.principals.bootstrapAdmin('ap-pg-admin-claims');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };
    const owner = await records.principals.createUser(adminPrincipal, 'pg-claims-owner', 'user');
    const { token: ownerToken } = await records.principals.issueToken(adminPrincipal, owner.id, 'owner-cli');
    const other = await records.principals.createUser(adminPrincipal, 'pg-claims-other', 'user');
    const { token: otherToken } = await records.principals.issueToken(adminPrincipal, other.id, 'other-cli');
    const given = await records.principals.createUser(adminPrincipal, 'pg-claims-given', 'user');
    const { token: givenToken } = await records.principals.issueToken(adminPrincipal, given.id, 'given-cli');
    // An environment the administrator registered by hand: an executor over the devices of bed-pg-1.
    const executor = await registry.add(adminPrincipal, { ...definition('http://127.0.0.1:1/mcp'), target: 'bed-pg-1', resources: ['bed/bed-pg-1/dut0', 'bed/bed-pg-1/client0'] });
    await records.authorizations.assignResource(adminPrincipal, executor.id, given.id);
    const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) }) });
    await store.init();
    const srv = await startAutomationPlatformHttp({ store, resolveCaller: createHubTokenCallerResolver(records) });
    t.after(() => srv.close());
    const ownerMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: ownerToken });
    const otherMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: otherToken });
    const givenMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: givenToken });
    t.after(async () => { await givenMcp.close(); await otherMcp.close(); await ownerMcp.close(); });

    // He was never given it: the name stays the administrator's, with the invented devices he wrote.
    const takeover = await ownerMcp.call('bed/register', { inventory: sampleBed('bed-pg-1') });
    assert.equal(takeover.isError, true, JSON.stringify(takeover));
    assert.match(JSON.stringify(takeover), new RegExp(notGivenSentence('bed-pg-1').slice(0, 30)));
    assert.deepEqual(await leases.registrations('bed/'), [], 'nobody owns the prefix');
    assert.equal((((await ownerMcp.call('bed/list')).structuredContent ?? {}) as { count?: number }).count, 0, 'and it is not in his list');
    // The member who was given it may register it (the design the page keeps: an environment of his own is his).
    assert.equal((await givenMcp.call('bed/register', { inventory: sampleBed('bed-pg-1') })).isError, false);
    // A name another member registered stops the next one, with the name of the owner.
    assert.equal((await ownerMcp.call('bed/register', { inventory: sampleBed('bed-own-1') })).isError, false);
    const second = await otherMcp.call('bed/register', { inventory: sampleBed('bed-own-1') });
    assert.equal(second.isError, true, JSON.stringify(second));
    assert.ok(JSON.stringify(second).includes(owner.name), 'the owner is named');
    assert.deepEqual((await leases.registrations('bed/')).map((row) => [row.prefix, row.owner]), [['bed/bed-own-1/', owner.id], ['bed/bed-pg-1/', given.id]]);
  });

  test('onboarding progress is kept in the Hub records for each member and environment name: one name written by two members and reset by an administrator gives each member his own record back after a restart', async (t) => {
    const postgres = await startPostgres();
    t.after(() => postgres.stop());
    const records = await openTestRecords({ postgres });
    t.after(() => records.close());
    const leaseDb = new Database(createPool(records.database, 2));
    t.after(() => leaseDb.end());
    const leases = new LeaseService(leaseDb, { records: records.store });

    const { user: admin } = await records.principals.bootstrapAdmin('ap-pg-admin-progress');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };
    const { token: adminToken } = await records.principals.issueToken(adminPrincipal, admin.id, 'admin-cli');
    const owner = await records.principals.createUser(adminPrincipal, 'pg-progress-owner', 'user');
    const { token: ownerToken } = await records.principals.issueToken(adminPrincipal, owner.id, 'owner-cli');
    const colleague = await records.principals.createUser(adminPrincipal, 'pg-progress-colleague', 'user');
    const { token: colleagueToken } = await records.principals.issueToken(adminPrincipal, colleague.id, 'colleague-cli');

    const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) }) });
    await store.init();
    const srv = await startAutomationPlatformHttp({ store, resolveCaller: createHubTokenCallerResolver(records) });
    t.after(() => srv.close());
    const ownerMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: ownerToken });
    const colleagueMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: colleagueToken });
    const adminMcp = await connectAutomationPlatformMcpClient({ mcpUrl: srv.mcpUrl, token: adminToken });
    t.after(async () => {
      await adminMcp.close();
      await colleagueMcp.close();
      await ownerMcp.close();
    });

    // The colleague uses the name first; the owner, who is onboarding the environment, is not turned away from it.
    const theirs = await colleagueMcp.call('bed/onboarding_progress', { bed_id: 'bed-shared-name', action: 'set', completed_step: 'login', current_step: 'install', step_data: { jump_host: '192.0.2.99' } });
    assert.equal(theirs.isError, false, JSON.stringify(theirs));
    const mine = await ownerMcp.call('bed/onboarding_progress', { bed_id: 'bed-shared-name', action: 'set', completed_step: 'login', current_step: 'install', step_data: { jump_host: '192.0.2.77' } });
    assert.equal(mine.isError, false, JSON.stringify(mine));
    await ownerMcp.call('bed/onboarding_progress', { bed_id: 'bed-shared-name', action: 'set', completed_step: 'install', current_step: 'read_devices' });
    // An administrator who resets the name starts his own record over.
    const reset = await adminMcp.call('bed/onboarding_progress', { bed_id: 'bed-shared-name', action: 'reset' });
    assert.equal(reset.isError, false, JSON.stringify(reset));

    // After a restart (a fresh store over the same records) each of them reads his own record, and only his own.
    const reloaded = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) }) });
    await reloaded.init();
    const read = async (who: { id: string; name: string }, isAdmin = false) => {
      const told = await reloaded.onboardingProgress({ user_id: who.id, display_name: who.name, teams: [], is_admin: isAdmin }, { bed_id: 'bed-shared-name', action: 'get' });
      assert.equal(told.ok, true, told.text);
      return told.ok ? (told.data.progress as { owner_id: string; completed_steps: string[]; current_step: string; step_data: Record<string, unknown> } | null) : null;
    };
    const ownerNow = await read(owner);
    assert.deepEqual(ownerNow?.completed_steps, ['login', 'install']);
    assert.equal(ownerNow?.current_step, 'read_devices');
    assert.deepEqual(ownerNow?.step_data, { jump_host: '192.0.2.77' });
    assert.equal(ownerNow?.owner_id, owner.id);
    const colleagueNow = await read(colleague);
    assert.deepEqual(colleagueNow?.completed_steps, ['login']);
    assert.deepEqual(colleagueNow?.step_data, { jump_host: '192.0.2.99' });
    const adminNow = await read(admin, true);
    assert.deepEqual(adminNow?.completed_steps, []);
    assert.equal(adminNow?.owner_id, admin.id);
  });

  test('the resolver of a token takes an access token only, as /mcp does: the token of a console session stands for nobody here', async (t) => {
    const postgres = await startPostgres();
    t.after(() => postgres.stop());
    const records = await openTestRecords({ postgres });
    t.after(() => records.close());
    const { user: admin } = await records.principals.bootstrapAdmin('ap-pg-admin-session');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };
    const member = await records.principals.createUser(adminPrincipal, 'pg-session-member', 'user', { password: SYNTHETIC_CONSOLE_PASSWORD, mustChange: false });
    const { token } = await records.principals.issueToken(adminPrincipal, member.id, 'member-cli');
    const verified = await records.principals.verifyPassword(member.name, SYNTHETIC_CONSOLE_PASSWORD);
    assert.ok(verified);
    const session = await records.principals.openConsoleSession(member.id, verified.revision);
    assert.ok(session);
    const resolve = createHubTokenCallerResolver(records);
    assert.equal((await resolve(token))?.user_id, member.id);
    assert.equal(await resolve(session.token), null, 'a console session is not a caller of the component');
    assert.equal(await resolve('chub_not-a-token-of-this-hub'), null);
  });

  test('a start reads the list of environments and the newest state of each: what it costs is the number of environments, not of the changes made to them, and the state does not say who holds one', async (t) => {
    const postgres = await startPostgres();
    t.after(() => postgres.stop());
    const records = await openTestRecords({ postgres });
    t.after(() => records.close());
    const leaseDb = new Database(createPool(records.database, 2));
    t.after(() => leaseDb.end());
    const leases = new LeaseService(leaseDb, { records: records.store });
    const { user: admin } = await records.principals.bootstrapAdmin('ap-pg-admin-start');
    const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };
    const owner = await records.principals.createUser(adminPrincipal, 'pg-start-owner', 'user');
    const other = await records.principals.createUser(adminPrincipal, 'pg-start-other', 'user');
    const caller = { user_id: owner.id, display_name: owner.name, teams: [], is_admin: false };
    const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, ...scriptedBooking(leases) }) });
    await store.init();
    for (const id of ['bed-one', 'bed-two']) assert.equal((await store.registerAsync(caller, { inventory: sampleBed(id) })).ok, true);
    for (let round = 0; round < 12; round++) {
      for (const op of ['grant', 'revoke'] as const) await store.shareAsync(caller, { bed_id: 'bed-one', target_kind: 'user', target_id: other.id, op });
    }
    assert.equal((await store.acquireAsync(caller, { bed_id: 'bed-two' })).ok, true);
    const reads: string[] = [];
    const counting = {
      ...records,
      store: new Proxy(records.store, {
        get(target, property) {
          const value = Reflect.get(target, property, target) as unknown;
          if (property === 'find' && typeof value === 'function') return (query: { key: string }) => (reads.push(query.key), (value as (q: unknown) => unknown).call(target, query));
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      }),
    };
    const reloaded = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records: counting, leases, ...scriptedBooking(leases) }) });
    await reloaded.init();
    assert.deepEqual(reads.sort(), ['automation.bed_state', 'automation.bed_state', 'automation.beds'], 'one page of the list, one read of the newest state of each environment');
    assert.deepEqual(reloaded.getRaw('bed-one')?.shared_users, [], 'the newest state: the last change was a revoke');
    assert.equal(reloaded.getRaw('bed-two')?.occupancy?.holder_id, owner.id, 'who holds it is the leases\' word');
    const states = await records.store.find<{ detail: { bed: { occupancy: unknown; active_remote_jobs: unknown[] } } }>({ kind: 'action', key: 'automation.bed_state', value: 'bed-two', newestFirst: true, limit: 1 });
    assert.equal(states.items[0]?.body.detail.bed.occupancy, null, 'the saved state does not say who holds it');
    assert.deepEqual(states.items[0]?.body.detail.bed.active_remote_jobs, []);
  });
});
