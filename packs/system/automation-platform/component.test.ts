// The component as a Hub hosts it, over a real PostgreSQL, real leases and a fake dispatch service: what it keeps in the Hub's records,
// what it reads from the Hub's leases when asked, what it asks of dispatch before a release, and who it answers as. Members are real
// accounts of the temporary Hub; each call builds a server for the member as the host does and closes it after the call.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../../../hub/testing/shared-validator.ts';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LeaseService } from '../../../hub/leases/api.ts';
import type { HostedCallContext, HostedComponent, HostedEnvironments } from '../../../hub/ports.ts';
import { Database, createPool, newId, type Principal } from '../../../hub/records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { openTestRecords, type TestRecordsKit } from '../../../hub/testing/records.ts';
import { COMPONENT_ID, COMPONENT_TITLE, createAutomationPlatformComponent } from './component.ts';
import { scriptedBooking } from './scripted-booking.ts';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS } from './mcp-server.ts';
import type { AutomationBedInventory, BedAuditEntry } from './types.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

function inventory(bedId: string, names: { dut?: string; client?: string } = {}): AutomationBedInventory {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bedId,
    jump_host: '192.0.2.50',
    gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [
      { name: names.dut ?? 'dut0', role: 'load-balancer', model: 'M-1', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], installed_build: 'Rel_SYN_1', dispatch_target: true, health: 'healthy' },
      { name: names.client ?? 'client0', role: 'client', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], dispatch_target: false, health: 'healthy' },
    ],
    capabilities: { labels: {}, licenses: ['LIC_SYN'] },
    reserved_ips: [],
  };
}

interface Answer { isError: boolean; text: string; data: Record<string, unknown>; code: string | null }

/** One Hub: records, leases over their own pool, a dispatch service whose answer the test sets, and the members. */
async function launch(t: { after(fn: () => unknown): void }, options: { postgres?: TemporaryPostgres } = {}) {
  const records: TestRecordsKit = await openTestRecords({ postgres: options.postgres ?? postgres });
  t.after(() => records.close());
  const leaseDb = new Database(createPool(records.database, 2));
  t.after(() => leaseDb.end());
  const realLeases = new LeaseService(leaseDb, { records: records.store });
  const control = { unreadable: false, jobs: [] as Array<{ key: string; job: string }>, logs: [] as string[] };
  const leases = new Proxy(realLeases, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if ((property === 'view' || property === 'registrations') && typeof value === 'function') {
        return (...args: unknown[]) => (control.unreadable ? Promise.reject(new Error('synthetic: the leases cannot be read')) : (value as (...a: unknown[]) => unknown).apply(target, args));
      }
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as LeaseService;
  const { user: adminUser } = await records.principals.bootstrapAdmin('组件管理员');
  const admin: Principal = { id: adminUser.id, name: adminUser.name, role: adminUser.role };
  const member = async (name: string): Promise<Principal> => {
    const user = await records.principals.createUser(admin, name, 'user');
    return { id: user.id, name: user.name, role: user.role };
  };
  const [owner, colleague, outsider] = [await member('甲'), await member('乙'), await member('丙')];
  const booking = scriptedBooking(realLeases);
  const start = (options: { environments?: HostedEnvironments } = {}): Promise<HostedComponent> =>
    createAutomationPlatformComponent({
      records,
      leases,
      dispatch: { activeLeaseJobs: async (keys: readonly string[]) => control.jobs.filter((row) => keys.includes(row.key)) },
      runs: booking.runs,
      environments: options.environments ?? booking.environments,
      now: () => new Date(),
      log: (line) => control.logs.push(line),
    });
  return { records, leases: realLeases, control, admin, owner, colleague, outsider, start, member, booking };
}

/** One call of one member, as the host makes it: a server for him alone, closed afterwards. */
async function ask(component: HostedComponent, as: Principal, name: string, args: Record<string, unknown> = {}, context?: HostedCallContext): Promise<Answer> {
  const server = await component.serverFor(as, context);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'synthetic', version: '0' }, sharedValidator);
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const raw = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content?: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown> };
    const data = raw.structuredContent ?? {};
    return {
      isError: raw.isError === true,
      text: (raw.content ?? []).map((block) => block.text ?? '').join('\n'),
      data,
      code: typeof data.code === 'string' ? data.code : null,
    };
  } finally {
    await client.close();
    await server.close();
  }
}

/** What was done to one environment, as the Hub's records keep it, oldest first. */
async function trail(records: TestRecordsKit, bedId: string): Promise<BedAuditEntry[]> {
  const page = await records.store.find<{ detail: { audit: BedAuditEntry } }>({ kind: 'action', key: 'automation.audit', value: bedId, limit: 200 });
  return page.items.map((record) => record.body.detail.audit);
}

describe('the component hosted by a Hub', () => {
  test('it is named for the Hub, and has the tools of the pack and no others', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    assert.equal(component.id, COMPONENT_ID);
    assert.equal(component.title, COMPONENT_TITLE);
    assert.match(component.id, /^[a-z0-9][a-z0-9-]{0,63}$/);
    assert.ok(component.title.length > 0 && component.title.length <= 120);
    const server = await component.serverFor(hub.owner);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'synthetic', version: '0' }, sharedValidator);
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    t.after(() => client.close());
    const manifest = JSON.parse(await readFile(new URL('./pack.json', import.meta.url), 'utf8'));
    assert.deepEqual(client.getServerVersion(), { name: manifest.id, version: manifest.version });
    const listed = (await client.listTools()).tools.map((tool) => tool.name).sort();
    assert.deepEqual(listed, AUTOMATION_PLATFORM_TOOL_DEFINITIONS.map((tool) => tool.name).sort());
    assert.equal(listed.length, 15);
  });

  test('list and match disclose declared file and protocol bindings to their owner without a credential name or a readiness claim', async t => {
    const hub = await launch(t);
    const component = await hub.start();
    const file = { path: '/sample.txt', bytes: 61, sha256: '0'.repeat(64) };
    const bed = inventory('bed-files');
    bed.services = [
      { name: 'bulk', application: 'scp', host: 'client0', ip: '192.0.2.10', proto: 'tcp', port: 2022, auth_ref: 'vault:synthetic-private', file },
      { name: 'resident', application: 'file', host: 'dut0', ip: '192.0.2.20', proto: 'local', port: 0, file },
    ];
    assert.ok(!(await ask(component, hub.owner, 'bed/register', { inventory: bed })).isError);
    for (const tool of ['bed/list', 'bed/match']) {
      const answer = await ask(component, hub.owner, tool);
      assert.ok(!answer.isError);
      const entries = answer.data.beds as Array<{ services: Record<string,unknown>[] }>;
      assert.deepEqual(entries[0].services.map(row => [row.name, row.requires_authentication, row.file]), [
        ['bulk', true, file], ['resident', false, file],
      ]);
      assert.ok(!JSON.stringify(answer).includes('synthetic-private'));
      assert.ok(entries[0].services.every(row => !('available' in row) && !('auth_ref' in row)));
      assert.ok(!JSON.stringify(await ask(component, hub.outsider, tool)).includes('sample.txt'));
    }
  });

  test('a member sees the environments that are his or shared with him and no others; an administrator sees all; nobody is shown the jump host or the gateway', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') })).isError, false);
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-b') })).isError, false);
    const team = await hub.records.teams.create(hub.admin, 'team-net');
    await hub.records.teams.add(hub.admin, team.id, hub.outsider.id);
    const beds = async (who: Principal) => ((await ask(component, who, 'bed/list')).data.beds as Array<{ bed_id: string }>).map((bed) => bed.bed_id);
    assert.deepEqual(await beds(hub.owner), ['bed-a', 'bed-b']);
    assert.deepEqual(await beds(hub.colleague), []);
    assert.deepEqual(await beds(hub.outsider), []);
    // Shared with a member: he sees it and no more; shared with a team: its members do.
    assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' })).isError, false);
    assert.deepEqual(await beds(hub.colleague), ['bed-a']);
    assert.deepEqual(await beds(hub.outsider), []);
    assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-b', target_kind: 'team', target_id: team.id, op: 'grant' })).isError, false);
    assert.deepEqual(await beds(hub.outsider), ['bed-b']);
    assert.deepEqual(await beds(hub.admin), ['bed-a', 'bed-b']);
    // Only the owner or an administrator changes who may use it.
    const refused = await ask(component, hub.colleague, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.outsider.id, op: 'grant' });
    assert.equal(refused.code, 'permission_denied');
    assert.deepEqual(await beds(hub.outsider), ['bed-b']);
    const listing = JSON.stringify((await ask(component, hub.colleague, 'bed/list')).data);
    assert.equal(/192\.0\.2\.50|8443/.test(listing), false, 'the jump host and the gateway are not for the colleague');
    // Somebody else's environment is not to be taken over by registering it again.
    const taken = await ask(component, hub.outsider, 'bed/register', { inventory: inventory('bed-a') });
    assert.equal(taken.isError, true);
    assert.equal((await ask(component, hub.owner, 'bed/list')).data.count, 2);
  });

  test('a booking is the lease: its number is the run the lease rows are held under, the other members are told who holds it, and it is the same after a restart', async (t) => {
    const hub = await launch(t);
    let component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    const booked = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(booked.isError, false, booked.text);
    const booking = String(booked.data.booking_id);
    assert.match(booking, /^run_[0-9a-z]{26}$/);
    const rows = (await hub.leases.view('bed/', true)).entries;
    assert.deepEqual(rows.map((row) => [row.key, row.user, row.run]), [['bed/bed-a/client0', hub.owner.id, booking], ['bed/bed-a/dut0', hub.owner.id, booking]]);
    // The colleague is told who holds it and since when, by name.
    const blocked = await ask(component, hub.colleague, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(blocked.code, 'occupied');
    assert.match(blocked.text, /甲/);
    assert.equal(/usr_[0-9a-z]{26}/.test(blocked.text), false, 'an account number is not an answer');
    const seen = (await ask(component, hub.colleague, 'bed/list')).data.beds as Array<{ occupancy: { holder: string } | null }>;
    assert.equal(seen[0]?.occupancy?.holder, '甲');
    // A new process over the same Hub knows the booking by the same number and releases it by that number.
    component = await hub.start();
    const again = (await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ occupancy: { holder: string } | null }>;
    assert.equal(again[0]?.occupancy?.holder, '甲');
    assert.equal((await ask(component, hub.owner, 'bed/release', { bed_id: 'bed-a', booking_id: 'run_00000000000000000000000000' })).isError, true, 'another number is not this booking');
    const released = await ask(component, hub.owner, 'bed/release', { bed_id: 'bed-a', booking_id: booking });
    assert.equal(released.isError, false, released.text);
    assert.deepEqual((await hub.leases.view('bed/', true)).entries, []);
    // Nobody picks the number: it is the lease's own.
    const chosen = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a', booking_id: newId('run') });
    assert.equal(chosen.code, 'invalid_parameters');
    assert.deepEqual((await hub.leases.view('bed/', true)).entries, []);
  });

  test('a booking made through the test-bed workflow on the same devices is held here without a restart, and so is its end', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    const free = (await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ occupancy: unknown }>;
    assert.equal(free[0]?.occupancy, null);
    // The workflow books the device under its own run, by the lease service, as a run of the engine does.
    const testBedRun = newId('run');
    const taken = await hub.leases.acquire({ keys: ['bed/bed-a/dut0'], prefix: 'bed/', holder: { user: hub.colleague.id, run: testBedRun } });
    assert.equal(taken.ok, true);
    const held = (await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ occupancy: { holder: string; duration_seconds: number } | null }>;
    assert.equal(held[0]?.occupancy?.holder, '乙', 'the component shows what the leases hold now');
    const blocked = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(blocked.code, 'occupied');
    assert.match(blocked.text, /乙/);
    const match = await ask(component, hub.owner, 'bed/match', {});
    assert.equal((match.data.occupied_beds as Array<{ holder: string }>)[0]?.holder, '乙');
    // The member who holds it may let it go from either side; here the workflow lets it go and the component sees that too.
    const released = await hub.leases.release({ keys: ['bed/bed-a/dut0'], holder: { user: hub.colleague.id, run: testBedRun } });
    assert.equal(released.ok, true);
    const after = (await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ occupancy: unknown }>;
    assert.equal(after[0]?.occupancy, null);
    assert.equal((await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' })).isError, false);
    // An administrator frees it from the command line: the next question sees it free.
    const held2 = await hub.leases.forceRelease({ keys: ['bed/bed-a/client0', 'bed/bed-a/dut0'], by: hub.admin.id, reason: '合成：管理员在命令行释放' });
    assert.equal(held2.ok, true);
    assert.equal(((await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ occupancy: unknown }>)[0]?.occupancy, null);
  });

  test('the owner is the Hub\'s: when an administrator hands an environment to another member, the next question names the new owner and he may share it', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    assert.equal((await ask(component, hub.colleague, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.outsider.id, op: 'grant' })).code, 'permission_denied');
    const moved = await hub.leases.transferRegistrations({ from: hub.owner.id, to: hub.colleague.id, by: hub.admin.id, reason: '合成：成员离职，环境移交' });
    assert.deepEqual(moved, ['bed/bed-a/']);
    const named = (await ask(component, hub.colleague, 'bed/list')).data.beds as Array<{ owner: string }>;
    assert.equal(named[0]?.owner, '乙');
    assert.equal((await ask(component, hub.colleague, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.outsider.id, op: 'grant' })).isError, false, 'the new owner shares it');
    assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.outsider.id, op: 'revoke' })).code, 'permission_denied', 'and the former owner no longer does (it is still shared with him)');
  });
});

describe('what a release asks of the Hub', () => {
  test('while the dispatch service says a job still runs on the lease, release and force release are refused naming the job, the lease stays held and the refused change is not in what was done', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    const booked = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    const booking = String(booked.data.booking_id);
    hub.control.jobs = [{ key: 'bed/bed-a/dut0', job: 'job_synthetic_one' }];
    const refused = await ask(component, hub.owner, 'bed/release', { bed_id: 'bed-a' });
    assert.equal(refused.code, 'occupied');
    assert.match(refused.text, /job_synthetic_one/);
    const forced = await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-a', reason: '合成：同事要用', confirmed: true });
    assert.equal(forced.code, 'occupied');
    assert.match(forced.text, /job_synthetic_one/);
    assert.deepEqual((await hub.leases.view('bed/', true)).entries.map((row) => row.run), [booking, booking], 'still held by the booking');
    assert.deepEqual((await trail(hub.records, 'bed-a')).map((entry) => entry.action), ['register', 'share', 'acquire'], 'neither refusal is a thing that was done');
    // The job ends: he is shown who holds it (the refusal above used up nothing of what he is shown), and the release then goes through.
    hub.control.jobs = [];
    const shown = await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-a', reason: '合成：同事要用' });
    assert.equal(shown.data.confirmation_required, true);
    assert.deepEqual((await hub.leases.view('bed/', true)).entries.map((row) => row.run), [booking, booking], 'being shown releases nothing');
    const done = await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-a', reason: '合成：同事要用', confirmed: true });
    assert.equal(done.isError, false, done.text);
    assert.deepEqual((await hub.leases.view('bed/', true)).entries, []);
    assert.deepEqual((await trail(hub.records, 'bed-a')).map((entry) => entry.action), ['register', 'share', 'acquire', 'force_release']);
  });

  test('anyone who may use the environment may force its release after the holder is shown, and not before; only the holder releases', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    // Somebody who may not use it is told so, and is told nothing of the booking: not since when, not for how long.
    const stranger = await ask(component, hub.outsider, 'bed/force_release', { bed_id: 'bed-a', reason: '合成', confirmed: true });
    assert.equal(stranger.code, 'permission_denied');
    assert.match(stranger.text, /owner “甲”, held by “甲”/, 'he is told whose it is and who holds it, and that is all he is told');
    assert.doesNotMatch(stranger.text, / since | seconds/);
    assert.equal(stranger.data.occupancy, undefined);
    assert.equal((await hub.leases.view('bed/', true)).entries.length, 2);
    // The colleague may, but first he is shown who holds it and since when, and nothing is released.
    const shown = await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-a', reason: '合成：同事要用' });
    assert.equal(shown.isError, true);
    assert.match(shown.text, /甲/);
    assert.equal(shown.data.confirmation_required, true);
    assert.equal((await hub.leases.view('bed/', true)).entries.length, 2);
    // Releasing is for the holder: the colleague is pointed to the forced release; an administrator is too.
    const notHolder = await ask(component, hub.colleague, 'bed/release', { bed_id: 'bed-a' });
    assert.equal(notHolder.code, 'permission_denied');
    assert.match(notHolder.text, /bed\/force_release/);
    const byAdmin = await ask(component, hub.admin, 'bed/release', { bed_id: 'bed-a' });
    assert.equal(byAdmin.code, 'permission_denied');
    assert.equal((await hub.leases.view('bed/', true)).entries.length, 2, 'the booking was not touched');
    const forced = await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-a', reason: '合成：同事要用', confirmed: true });
    assert.equal(forced.isError, false, forced.text);
    assert.deepEqual((await hub.leases.view('bed/', true)).entries, []);
    const entry = (await trail(hub.records, 'bed-a')).find((one) => one.action === 'force_release');
    assert.equal(entry?.actor_id, hub.colleague.id);
    assert.equal(entry?.detail.previous_holder, '甲');
    assert.equal(entry?.detail.reason, '合成：同事要用');
  });
});

describe('what was done is kept in the Hub', () => {
  test('the trail of an environment survives a restart, in order, with who did each thing; a refused change is not in it', async (t) => {
    const hub = await launch(t);
    let component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.outsider, 'bed/acquire', { bed_id: 'bed-a' });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    await ask(component, hub.colleague, 'bed/acquire', { bed_id: 'bed-a' });
    await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    component = await hub.start();
    await ask(component, hub.colleague, 'bed/release', { bed_id: 'bed-a' });
    await ask(component, hub.owner, 'bed/onboarding_progress', { bed_id: 'bed-a', action: 'set', completed_step: 'inventory', current_step: 'register' });
    const kept = await trail(hub.records, 'bed-a');
    assert.deepEqual(kept.map((entry) => [entry.action, entry.actor_id]), [
      ['register', hub.owner.id],
      ['share', hub.owner.id],
      ['acquire', hub.colleague.id],
      ['release', hub.colleague.id],
      ['onboarding_progress', hub.owner.id],
    ]);
    assert.ok(kept.every((entry) => entry.bed_id === 'bed-a' && !Number.isNaN(Date.parse(entry.at))));
    assert.deepEqual(kept.map((entry) => entry.at), [...kept.map((entry) => entry.at)].sort(), 'in the order it was done');
    assert.equal(kept[2]?.detail.booking_id !== undefined, true);
    assert.equal(hub.control.logs.length, 0, 'nothing the operator needs to hear of');
  });
});

describe('what the leases and the Hub cannot hold or say', () => {
  test('an environment or a device the leases could not hold keys under is refused when it is registered, naming what is wrong; one that fits is booked', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    for (const [label, inv] of [
      ['an upper-case environment name', inventory('Bed-A')],
      ['a slash in the name', inventory('bed/a')],
      ['a dot in the name (the booking workflow\'s inventory names an environment with letters, digits and hyphens)', inventory('bed-a.1')],
      ['a name that does not fit in the names of the documents the Hub makes', inventory('b'.repeat(41))],
      ['a role the booking workflow does not know on a device that is not under test', { ...inventory('bed-r'), devices: [{ ...inventory('bed-r').devices[1]!, role: 'host' }] }],
      ['an upper-case device name', inventory('bed-a', { dut: 'DUT0' })],
      ['two devices of one name', inventory('bed-a', { client: 'dut0' })],
      ['a name that makes the key too long', inventory('b'.repeat(120), { dut: 'd'.repeat(100) })],
    ] as const) {
      const answer = await ask(component, hub.owner, 'bed/register', { inventory: inv });
      assert.equal(answer.code, 'invalid_parameters', label);
      assert.match(answer.text, /^Invalid parameters: /, label);
    }
    assert.equal(((await ask(component, hub.owner, 'bed/list')).data.beds as unknown[]).length, 0, 'none of them is registered');
    assert.deepEqual(await hub.leases.registrations('bed/'), [], 'and none of them took a lease prefix');
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a-1', { dut: 'dut_0', client: 'client-0' }) })).isError, false);
    assert.equal((await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a-1' })).isError, false);
  });

  test('when the leases cannot be read the answer is unknown, and never an environment shown as free from a copy made earlier', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    hub.control.unreadable = true;
    for (const [name, args] of [['bed/list', {}], ['bed/match', {}], ['bed/acquire', { bed_id: 'bed-a' }], ['bed/release', { bed_id: 'bed-a' }]] as const) {
      const answer = await ask(component, hub.owner, name, args);
      assert.equal(answer.isError, true, name);
      assert.equal(answer.code, 'temporarily_unavailable', name);
      assert.match(answer.text, /^Temporarily unavailable: .* not known/, name);
    }
    hub.control.unreadable = false;
    const back = (await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ occupancy: { holder: string } | null }>;
    assert.equal(back[0]?.occupancy?.holder, '甲', 'once the Hub can be read again it is what the leases say');
  });

  test('two members who ask for the same free environment at once: one has it, the other is told who does, and the lease and the booking number agree', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    const [a, b] = await Promise.all([ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' }), ask(component, hub.colleague, 'bed/acquire', { bed_id: 'bed-a' })]);
    assert.deepEqual([a.isError, b.isError].sort(), [false, true], JSON.stringify([a.text, b.text]));
    const winner = a.isError ? b : a;
    const loser = a.isError ? a : b;
    assert.equal(loser.code, 'occupied');
    const rows = (await hub.leases.view('bed/', true)).entries;
    assert.equal(new Set(rows.map((row) => row.user)).size, 1, 'one holder');
    assert.deepEqual([...new Set(rows.map((row) => row.run))], [String(winner.data.booking_id)]);
    assert.deepEqual((await trail(hub.records, 'bed-a')).filter((entry) => entry.action === 'acquire').length, 1, 'one acquisition was done');
  });

  test('an account that is disabled between the check of its token and the call is nobody; one named in an argument other than the caller is refused, for a member and for an administrator', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    const claim = (who: Principal) => ({ user_id: who.id, display_name: who.name, teams: [], is_admin: who.role === 'admin' });
    for (const [caller, claimed] of [[hub.outsider, hub.owner], [hub.colleague, hub.admin], [hub.admin, hub.owner], [hub.owner, hub.admin]] as const) {
      const answer = await ask(component, caller, 'bed/list', { caller: claim(claimed) });
      assert.equal(answer.code, 'permission_denied', caller.name + ' as ' + claimed.name);
      assert.deepEqual(answer.data.beds, [], 'and no environment is shown in the refusal');
    }
    assert.deepEqual(((await ask(component, hub.owner, 'bed/list', { caller: claim(hub.owner) })).data.beds as unknown[]).length, 1, 'naming himself is not an offence');
    await hub.records.principals.setDisabled(hub.admin, hub.colleague.id, true);
    await assert.rejects(component.serverFor(hub.colleague), /disabled or gone/);
  });

  test('an environment registered before an unreadable moment at start is loaded when the first tool is asked for, and until then the answer is unknown', async (t) => {
    const hub = await launch(t);
    const first = await hub.start();
    await ask(first, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    hub.control.unreadable = true;
    const second = await hub.start();
    assert.match(hub.control.logs.join('\n'), /启动时没有读到环境清单/);
    const unknown = await ask(second, hub.owner, 'bed/list');
    assert.equal(unknown.code, 'temporarily_unavailable');
    hub.control.unreadable = false;
    assert.equal(((await ask(second, hub.owner, 'bed/list')).data.beds as unknown[]).length, 1, 'loaded now');
  });
});

describe('what the component says of itself on the administrator\'s page of components', () => {
  const REGISTERED = '已登记的环境';
  const HELD = '现在被占用的环境';
  const asked = async (component: HostedComponent, who: Principal) => Object.fromEntries((await component.facts!(who)).map((fact) => [fact.label, fact.value]));

  test('how many environments are registered and how many are held now, counted as the caller may see them: an administrator sees every one', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    assert.deepEqual(await asked(component, hub.admin), { [REGISTERED]: 0, [HELD]: 0 }, 'none yet: that is known, and it is zero');
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-b') });
    await ask(component, hub.colleague, 'bed/register', { inventory: inventory('bed-c') });
    assert.deepEqual(await asked(component, hub.admin), { [REGISTERED]: 3, [HELD]: 0 });
    assert.equal((await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' })).isError, false);
    assert.deepEqual(await asked(component, hub.admin), { [REGISTERED]: 3, [HELD]: 1 });
    // A member's own count is what he may see: his own two, one of them held; the colleague's one is not his.
    assert.deepEqual(await asked(component, hub.owner), { [REGISTERED]: 2, [HELD]: 1 });
    assert.deepEqual(await asked(component, hub.colleague), { [REGISTERED]: 1, [HELD]: 0 });
    assert.deepEqual(await asked(component, hub.outsider), { [REGISTERED]: 0, [HELD]: 0 });
  });

  test('who holds an environment is what the leases say now: a booking made through the test-bed workflow is counted without a restart, and so is its end', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    assert.equal((await asked(component, hub.admin))[HELD], 0);
    const run = newId('run');
    assert.equal((await hub.leases.acquire({ keys: ['bed/bed-a/dut0'], prefix: 'bed/', holder: { user: hub.colleague.id, run } })).ok, true);
    assert.equal((await asked(component, hub.admin))[HELD], 1);
    assert.equal((await hub.leases.release({ keys: ['bed/bed-a/dut0'], holder: { user: hub.colleague.id, run } })).ok, true);
    assert.equal((await asked(component, hub.admin))[HELD], 0);
  });

  test('what cannot be read is unknown and never zero: not the leases, and not the environments of a start that could not load them', async (t) => {
    const hub = await launch(t);
    const first = await hub.start();
    await ask(first, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(first, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    hub.control.unreadable = true;
    assert.deepEqual(await asked(first, hub.admin), { [REGISTERED]: null, [HELD]: null }, 'the leases cannot be read: neither number is a copy made earlier');
    // A component that started while the Hub could not be read has loaded nothing: its two numbers are not zero either.
    const second = await hub.start();
    assert.match(hub.control.logs.join('\n'), /启动时没有读到环境清单/);
    assert.deepEqual(await asked(second, hub.admin), { [REGISTERED]: null, [HELD]: null });
    hub.control.unreadable = false;
    assert.deepEqual(await asked(second, hub.admin), { [REGISTERED]: 1, [HELD]: 1 }, 'and once the Hub can be read they are what it holds');
  });

  test('only labels in Chinese and numbers or nothing; an account that is disabled or gone is nobody it answers', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    for (const fact of await component.facts!(hub.admin)) {
      assert.match(fact.label, /^[\p{Script=Han}]+$/u);
      assert.ok(fact.value === null || typeof fact.value === 'number');
    }
    await hub.records.principals.setDisabled(hub.admin, hub.colleague.id, true);
    await assert.rejects(component.facts!(hub.colleague), /disabled or gone/);
  });
});

// ---------------------------------------------------------------------------------------------------- what a member is told of the environments he may use

/** The minute a text names for an instant: the local time of the Hub, written as people write it. */
const minuteOf = (iso: string): string => {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return at.getFullYear() + '-' + two(at.getMonth() + 1) + '-' + two(at.getDate()) + ' ' + two(at.getHours()) + ':' + two(at.getMinutes());
};
/** The line of a listing that names an environment. */
const lineOf = (text: string, bed: string): string => text.split('\n').find((line) => line.startsWith(bed + ': ')) ?? '';
/** Since when the leases hold an environment, as the Hub's leases say it: the earliest of its rows. */
const heldSince = async (hub: { leases: LeaseService }, bed: string): Promise<string> =>
  (await hub.leases.view('bed/', true)).entries.filter((row) => row.key.startsWith('bed/' + bed + '/')).map((row) => row.since).sort()[0]!;
/** What says since when or for how long an environment is held: told to a member who may use it, never to one who may not. */
const SINCE_OR_LENGTH = / since | seconds|\d{4}-\d{2}-\d{2}|T\d\d:\d\d/;

describe('what the text of bed/list says (a model that reads the text alone has to be able to answer)', () => {

  test('one line for each environment he may use: its name, whether it is available or in use, who holds it and since when; his own booking is said to be his own, and no number or address is in it', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    for (const bed of ['bed-a', 'bed-b', 'bed-c']) assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory(bed) })).isError, false);
    for (const bed of ['bed-b', 'bed-c']) assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: bed, target_kind: 'user', target_id: hub.colleague.id, op: 'grant' })).isError, false);
    assert.equal((await ask(component, hub.colleague, 'bed/acquire', { bed_id: 'bed-b' })).isError, false);
    assert.equal((await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-c' })).isError, false);
    const [sinceB, sinceC] = [await heldSince(hub, 'bed-b'), await heldSince(hub, 'bed-c')];

    const owner = await ask(component, hub.owner, 'bed/list');
    assert.equal(owner.isError, false, owner.text);
    assert.equal(owner.text.split('\n')[0], '3 test environments that you may use:');
    assert.equal(lineOf(owner.text, 'bed-a'), 'bed-a: free.');
    assert.equal(lineOf(owner.text, 'bed-b'), 'bed-b: in use by “乙” since ' + minuteOf(sinceB) + '.');
    assert.equal(lineOf(owner.text, 'bed-c'), 'bed-c: in use by you since ' + minuteOf(sinceC) + '.');
    assert.doesNotMatch(owner.text, /run_|usr_|192\.0\.2\./);
    assert.equal(owner.data.count, 3);

    // The same environments, read by the colleague: what is his own booking is his, and what is not listed to him is not in the text.
    const colleague = await ask(component, hub.colleague, 'bed/list');
    assert.equal(colleague.text.split('\n')[0], '2 test environments that you may use:');
    assert.equal(lineOf(colleague.text, 'bed-b'), 'bed-b: in use by you since ' + minuteOf(sinceB) + '.');
    assert.equal(lineOf(colleague.text, 'bed-c'), 'bed-c: in use by “甲” since ' + minuteOf(sinceC) + '.');
    assert.equal(colleague.text.includes('bed-a'), false);

    // Let go, it is available again.
    assert.equal((await ask(component, hub.colleague, 'bed/release', { bed_id: 'bed-b' })).isError, false);
    assert.equal(lineOf((await ask(component, hub.owner, 'bed/list')).text, 'bed-b'), 'bed-b: free.');
  });

  test('a member who may use none is told so and what he can do; an administrator is told of all', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-b') });
    const none = await ask(component, hub.outsider, 'bed/list');
    assert.equal(none.isError, false, none.text);
    assert.equal(none.data.count, 0);
    assert.match(none.text, /^There is no test environment that you may use\./);
    assert.equal(none.text.includes('bed-'), false);
    const everything = await ask(component, hub.admin, 'bed/list');
    assert.equal(everything.text.split('\n')[0], '2 test environments that you may use:');
    assert.deepEqual(['bed-a', 'bed-b'].map((bed) => lineOf(everything.text, bed)), ['bed-a: free.', 'bed-b: free.']);
  });

  test('the tool says what its text holds', () => {
    const tool = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.find((one) => one.name === 'bed/list')!;
    assert.match(tool.description, /text names each environment/);
  });
});

describe('a member who already holds an environment', () => {
  test('is handed that booking back by bed/acquire, in a later session too, and nothing is taken or done again; another member is refused and never given its number', async (t) => {
    const hub = await launch(t);
    let component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    const first = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(first.isError, false, first.text);
    assert.equal(first.data.already_held, undefined);
    const booking = String(first.data.booking_id);
    const rows = (await hub.leases.view('bed/', true)).entries;
    // A later session: another process over the same Hub, and the member asks for the environment he booked this morning.
    component = await hub.start();
    const again = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.booking_id, booking, 'his booking, with its number');
    assert.equal(again.data.already_held, true);
    assert.equal(again.text, 'You hold the environment bed-a already (booking ' + booking + ', since ' + minuteOf(String(first.data.since)) + '). That booking stands, and nothing was booked again.');
    assert.deepEqual((await hub.leases.view('bed/', true)).entries, rows, 'the lease rows are what they were');
    assert.deepEqual((await trail(hub.records, 'bed-a')).map((entry) => entry.action), ['register', 'share', 'acquire'], 'asking again is not something that was done');
    // The colleague is told who holds it, not the number of a booking that is not his.
    const refused = await ask(component, hub.colleague, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(refused.code, 'occupied');
    assert.match(refused.text, /甲/);
    assert.equal((refused.text + JSON.stringify(refused.data)).includes(booking), false);
    // After he let it go it is a new booking.
    assert.equal((await ask(component, hub.owner, 'bed/release', { bed_id: 'bed-a' })).isError, false);
    const next = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(next.isError, false, next.text);
    assert.notEqual(next.data.booking_id, booking);
    assert.equal(next.data.already_held, undefined);
  });

  test('is handed back the booking he made through the test-bed workflow on the same devices, with the number of that booking', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') });
    const workflow = newId('run');
    assert.equal((await hub.leases.acquire({ keys: ['bed/bed-a/client0', 'bed/bed-a/dut0'], prefix: 'bed/', holder: { user: hub.owner.id, run: workflow } })).ok, true);
    const answer = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(answer.isError, false, answer.text);
    assert.equal(answer.data.booking_id, workflow);
    assert.equal(answer.data.already_held, true);
    assert.ok(answer.text.includes(workflow), 'the number is said in the text');
    assert.doesNotMatch(answer.text, /Occupied|force_release/);
    assert.equal((await hub.leases.view('bed/', true)).entries.length, 2, 'no row was added');
  });

  test('is handed back the run that is the booking of an environment an executor covers: no second run is started', async (t) => {
    const hub = await launch(t);
    hub.booking.known.push({ environment: 'bed-a', executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [], teams: [], everyone: false } });
    const component = await hub.start();
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') })).isError, false);
    const first = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(first.isError, false, first.text);
    const again = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.booking_id, first.data.booking_id);
    assert.equal(again.data.already_held, true);
    assert.deepEqual(hub.booking.started.map((run) => run.parameters.action), ['acquire'], 'one run was started, the booking itself');
  });

  test('is handed it back by bed/match too: the number and whether the environment fits are in own_bookings and in the text, free environments are counted as before, and nobody else is given the number', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    for (const bed of ['bed-a', 'bed-b']) {
      await ask(component, hub.owner, 'bed/register', { inventory: inventory(bed) });
      await ask(component, hub.owner, 'bed/share', { bed_id: bed, target_kind: 'user', target_id: hub.colleague.id, op: 'grant' });
    }
    const booked = await ask(component, hub.owner, 'bed/acquire', { bed_id: 'bed-a' });
    assert.equal(booked.isError, false, booked.text);
    const booking = String(booked.data.booking_id);
    const since = await heldSince(hub, 'bed-a');
    const mine = await ask(component, hub.owner, 'bed/match', { need: { devices: { 'load-balancer': 1 } } });
    assert.equal(mine.isError, false, mine.text);
    assert.deepEqual(mine.data.own_bookings, [{ bed_id: 'bed-a', booking_id: booking, since, eligible: true }]);
    assert.ok(mine.text.includes('Your bookings: bed-a (booking ' + booking + ', since ' + minuteOf(since) + '; it fits: use it, and do not book again)'), mine.text);
    assert.equal(mine.data.available_count, 1, 'bed-b is free');
    const lacking = await ask(component, hub.owner, 'bed/match', { need: { devices: { 'load-balancer': 3 } } });
    assert.deepEqual(lacking.data.own_bookings, [{ bed_id: 'bed-a', booking_id: booking, since, eligible: false }]);
    assert.match(lacking.text, /bed-a \(booking .*, since .*; it does not fit this need\)/);
    // The colleague sees the booking as somebody else's: who holds it and since when, and not its number.
    const colleague = await ask(component, hub.colleague, 'bed/match', {});
    assert.deepEqual(colleague.data.own_bookings, []);
    assert.equal((colleague.text + JSON.stringify(colleague.data)).includes(booking), false);
    const seen = (colleague.data.beds as Array<{ bed_id: string; occupancy: { holder: string; held_by_caller: boolean } | null }>).find((bed) => bed.bed_id === 'bed-a')!;
    assert.deepEqual([seen.occupancy?.holder, seen.occupancy?.held_by_caller], ['甲', false]);
  });
});

describe('what a member is told of who holds an environment that is not assigned to him', () => {
  /** Three environments of the owner, all held by him: bed-a is shared with the colleague, bed-b with a team of the outsider, bed-c with nobody. */
  async function threeHeld(t: { after(fn: () => unknown): void }) {
    const hub = await launch(t);
    const component = await hub.start();
    const team = await hub.records.teams.create(hub.admin, 'team-net');
    await hub.records.teams.add(hub.admin, team.id, hub.outsider.id);
    for (const bed of ['bed-a', 'bed-b', 'bed-c']) assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory(bed) })).isError, false);
    assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' })).isError, false);
    assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-b', target_kind: 'team', target_id: team.id, op: 'grant' })).isError, false);
    for (const bed of ['bed-a', 'bed-b', 'bed-c']) assert.equal((await ask(component, hub.owner, 'bed/acquire', { bed_id: bed })).isError, false);
    return { hub, component };
  }
  const bedsOf = (answer: Answer, key: string): string[] => ((answer.data[key] as Array<{ bed_id: string }> | undefined) ?? []).map((bed) => bed.bed_id);
  const saidBy = (answer: Answer): string => answer.text + JSON.stringify(answer.data);

  test('a list and a match show the occupancy of what is assigned to him, shared with him or given to his team, with who holds it and since when, and not a word of the others', async (t) => {
    const { hub, component } = await threeHeld(t);
    const colleague = [await ask(component, hub.colleague, 'bed/list'), await ask(component, hub.colleague, 'bed/match', {})] as const;
    assert.deepEqual([bedsOf(colleague[0], 'beds'), bedsOf(colleague[1], 'beds'), bedsOf(colleague[1], 'occupied_beds')], [['bed-a'], ['bed-a'], ['bed-a']]);
    assert.match(lineOf(colleague[0].text, 'bed-a'), /by “甲” since /, 'what is his shows who holds it and since when');
    for (const answer of colleague) assert.equal(/bed-b|bed-c/.test(saidBy(answer)), false, 'nothing of what is not his');
    const member = [await ask(component, hub.outsider, 'bed/list'), await ask(component, hub.outsider, 'bed/match', {})] as const;
    assert.deepEqual([bedsOf(member[0], 'beds'), bedsOf(member[1], 'beds'), bedsOf(member[1], 'occupied_beds')], [['bed-b'], ['bed-b'], ['bed-b']], 'what his team was given is his');
    for (const answer of member) assert.equal(/bed-a|bed-c/.test(saidBy(answer)), false);
    const nobody = [await ask(component, await hub.member('丁'), 'bed/list'), await ask(component, await hub.member('戊'), 'bed/match', {})] as const;
    assert.deepEqual([bedsOf(nobody[0], 'beds'), nobody[1].code], [[], 'permission_denied']);
    for (const answer of nobody) assert.equal(/bed-|甲/.test(saidBy(answer)), false, 'a member who may use none is told nothing of who holds what');
    assert.deepEqual(bedsOf(await ask(component, hub.admin, 'bed/list'), 'beds'), ['bed-a', 'bed-b', 'bed-c'], 'an administrator sees every one');
  });

  test('somebody who may not use an environment that is held is told, when he tries to book it, force it free or register it, whose it is and who holds it, and never since when or for how long', async (t) => {
    const { hub, component } = await threeHeld(t);
    const refusals = [
      await ask(component, hub.colleague, 'bed/acquire', { bed_id: 'bed-c' }),
      await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-c', reason: '合成：同事要用', confirmed: true }),
      await ask(component, hub.colleague, 'bed/register', { inventory: inventory('bed-c') }),
    ];
    for (const refused of refusals) {
      assert.equal(refused.code, 'permission_denied');
      assert.match(refused.text, /甲/);
      assert.match(refused.text, /held by “甲”/);
      assert.doesNotMatch(saidBy(refused), SINCE_OR_LENGTH);
    }
    assert.equal((await hub.leases.view('bed/', true)).entries.filter((row) => row.key.startsWith('bed/bed-c/')).every((row) => row.user === hub.owner.id), true, 'nothing was taken from the holder');
    // Somebody it is shared with is told since when: it is his to know.
    const shared = await ask(component, hub.colleague, 'bed/force_release', { bed_id: 'bed-a', reason: '合成：同事要用' });
    assert.match(shared.text, /in use by .* since /);
  });

  test('an environment the Hub knows through executors that somebody holds: a member it is not given to is told who holds it by his registration, and not since when; the member it is given to is told since when', async (t) => {
    const hub = await launch(t);
    hub.booking.known.push({
      environment: 'declared-bed',
      executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }],
      owner: null,
      document: 'bed-topology',
      devices: [{ name: 'lb0', type: 'load-balancer', addresses: ['192.0.2.30/26'], build: 'Rel_X_1' }],
      assigned: { users: [hub.colleague.id], teams: [], everyone: false },
    });
    const component = await hub.start();
    assert.equal((await hub.leases.acquire({ keys: ['bed/declared-bed/lb0'], prefix: 'bed/', holder: { user: hub.owner.id, run: newId('run') } })).ok, true);
    const declared = inventory('declared-bed', { dut: 'lb0' });
    const stranger = await ask(component, hub.outsider, 'bed/register', { inventory: declared });
    assert.equal(stranger.code, 'permission_denied');
    assert.match(stranger.text, /held by “甲”/);
    assert.doesNotMatch(stranger.text + JSON.stringify(stranger.data), SINCE_OR_LENGTH);
    const given = await ask(component, hub.colleague, 'bed/register', { inventory: declared });
    assert.equal(given.code, 'occupied');
    assert.match(given.text, /by “甲” since /);
  });
});

// ---------------------------------------------------------------- the member installs the verification program of his environment himself (D06 R[9])

describe('a member whose environment has no verification program installs one himself', () => {
  type Hub = Awaited<ReturnType<typeof launch>>;
  const ORIGIN = 'http://192.0.2.1:7420';
  const CODE = 'k'.repeat(43);
  const EXPIRES = '2026-12-02T01:00:00.000Z';
  /** Where the installation reports its program: on the jump host the inventories of this file name. */
  const ENDPOINT = 'https://192.0.2.50:8443/mcp';
  const DIGEST = 'c'.repeat(64);
  /** What the real port makes of a command: quotes, a digest and a pipe, which the member copies as they stand. */
  const commandOf = (origin: string): string => 'S="$(curl -fsSk \'' + origin + '/program-kits/' + CODE + '/bootstrap.sh\')" && [ "$(printf \'%s\' "$S" | sha256sum | cut -d" " -f1)" = \'' + 'd'.repeat(64) + '\' ] || { echo \'STOP: the install script was not fetched\'; false; } && bash -c "$S"';
  const receipt = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({ ok: true, endpoint: ENDPOINT, certificate_sha256: DIGEST, ...patch });
  /** The last line the installation prints. */
  const printed = (patch: Record<string, unknown> = {}): string => `RECEIPT ${JSON.stringify(receipt(patch))}`;
  const PROFILE = { schema: 'runtime-profile@1', bed: 'program-bed', device_count: 2, seats: [{ object: 'seat-object', device: 'dut0', ordinal: 0 }], hosts: [{ object: 'host-object', method: 'run', device: 'client0' }] };
  type Verification = { bound: boolean; said: string; install?: { command: string; expires_at: string } };
  const verificationOf = (answer: Answer): Verification => answer.data.on_device_verification as Verification;

  /**
   * The environments port of the scripted Hub with what the member's installation asks of the real one: a command for the jump host, and a
   * program that is registered at the address the receipt names (the checks the Hub makes before it is hub/server/assemble/environments.test.ts).
   */
  function withKit(hub: Hub) {
    const prepared: Array<Parameters<NonNullable<HostedEnvironments['prepareProgram']>>[0]> = [];
    const attached: Array<Parameters<NonNullable<HostedEnvironments['attachProgram']>>[0]> = [];
    const bindings: Array<{ owner: { id: string; name: string }; environment: string; program: string }> = [];
    const behaviour: { refuse: { kind: 'receipt' | 'unreachable' | 'setup'; said: string } | null; program: Awaited<ReturnType<HostedEnvironments['program']>> | null } = { refuse: null, program: null };
    const environments: HostedEnvironments = {
      ...hub.booking.environments,
      async program(input) {
        return behaviour.program ?? hub.booking.environments.program(input);
      },
      async prepareProgram(input) {
        prepared.push(input);
        return { ok: true, command: commandOf(input.origin), expires_at: EXPIRES, title: '合成验证程序' };
      },
      async attachProgram(input) {
        attached.push(input);
        if (behaviour.refuse !== null) return { ok: false, kind: behaviour.refuse.kind, said: behaviour.refuse.said };
        hub.booking.programs.push({ id: `exe_installed_${input.environment}`, endpoint: input.endpoint, documents: { contract: Buffer.from(JSON.stringify({ schema: 'runner-contract@1' })), profile: Buffer.from(JSON.stringify(PROFILE)) } });
        return { ok: true, endpoint: input.endpoint };
      },
      async bind(input) {
        bindings.push({ owner: input.owner, environment: input.environment, program: input.program });
        return hub.booking.environments.bind(input);
      },
    };
    return { environments, prepared, attached, bindings, behaviour };
  }

  /** The address of the verification program an environment is kept with, as the Hub's records hold it now. */
  async function storedEndpoint(records: TestRecordsKit, bedId: string): Promise<string | undefined> {
    const page = await records.store.find<{ detail: { bed: { inventory: { gateway_endpoint: string } } } }>({ kind: 'action', key: 'automation.bed_state', value: bedId, newestFirst: true, limit: 1 });
    return page.items[0]?.body.detail.bed.inventory.gateway_endpoint;
  }

  test('the registration is given the command and where to hand in the receipt when the Hub holds a kit and the request carries the address of the Hub, and nothing of the kind when it does not', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    const component = await hub.start({ environments: kit.environments });
    const registered = await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN });
    assert.equal(registered.isError, false, registered.text);
    assert.equal(verificationOf(registered).bound, false);
    assert.deepEqual(verificationOf(registered).install, { command: commandOf(ORIGIN), expires_at: EXPIRES });
    assert.ok(registered.text.includes(commandOf(ORIGIN)), 'the member reads the command in the text as well');
    assert.match(registered.text, /bed\/program/);
    assert.match(registered.text, /RECEIPT/);
    assert.match(registered.text, /192\.0\.2\.50/, 'the jump host the command is for');
    assert.deepEqual(kit.prepared.map((call) => [call.origin, call.environment, call.host, call.owner.id]), [[ORIGIN, 'bed-a', '192.0.2.50', hub.owner.id]]);
    assert.deepEqual(((await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ bed_id: string }>).map((bed) => bed.bed_id), ['bed-a'], 'the environment is registered all the same');
    // A request that carries no address of the Hub is offered nothing: the jump host would have nowhere to fetch from.
    const without = await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-b') });
    assert.equal(without.isError, false, without.text);
    assert.equal(verificationOf(without).install, undefined);
    assert.doesNotMatch(without.text, /bed\/program/);
    assert.equal(kit.prepared.length, 1, 'the Hub was not asked for a command');
  });

  test('bed/program takes the line the installation printed, or the object in it, and the environment is bound to the program the Hub registered; the address is kept with the environment', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    let component = await hub.start({ environments: kit.environments });
    for (const bed of ['bed-a', 'bed-b', 'bed-c']) assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory(bed) }, { origin: ORIGIN })).isError, false);
    const other = 'https://192.0.2.50:9443/mcp';
    const third = 'https://192.0.2.50:7443/mcp';
    const answers = [
      await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-a', receipt: `  ${printed()}\n` }),
      await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-b', receipt: { ...receipt({ endpoint: other }), program_version: 'more than the Hub reads' } }),
      await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-c', receipt: `RECEIPT${JSON.stringify(receipt({ endpoint: third }))}` }),
    ];
    for (const answer of answers) {
      assert.equal(answer.isError, false, answer.text);
      assert.equal(verificationOf(answer).bound, true);
      assert.match(answer.text, /^The verification program of the environment bed-[abc] is registered: .* The environment is bound to it\. Test execution is possible\.$/);
    }
    // What the Hub was asked to register: the program at the address of the receipt, for the member who owns the environment, on his jump host.
    assert.deepEqual(kit.attached, [
      { owner: { id: hub.owner.id, name: '甲' }, environment: 'bed-a', host: '192.0.2.50', endpoint: ENDPOINT, certificateSha256: DIGEST },
      { owner: { id: hub.owner.id, name: '甲' }, environment: 'bed-b', host: '192.0.2.50', endpoint: other, certificateSha256: DIGEST },
      { owner: { id: hub.owner.id, name: '甲' }, environment: 'bed-c', host: '192.0.2.50', endpoint: third, certificateSha256: DIGEST },
    ]);
    assert.deepEqual(hub.booking.bound.map((one) => [one.environment, one.program]), [['bed-a', 'exe_installed_bed-a'], ['bed-b', 'exe_installed_bed-b'], ['bed-c', 'exe_installed_bed-c']]);
    // The environment keeps the address, as the Hub's records hold it, also for a process that starts afterwards.
    assert.deepEqual([await storedEndpoint(hub.records, 'bed-a'), await storedEndpoint(hub.records, 'bed-b')], [ENDPOINT, other]);
    component = await hub.start({ environments: kit.environments });
    assert.deepEqual(((await ask(component, hub.owner, 'bed/list')).data.beds as Array<{ bed_id: string }>).map((bed) => bed.bed_id), ['bed-a', 'bed-b', 'bed-c']);
    assert.equal(await storedEndpoint(hub.records, 'bed-b'), other);
    // Registered again at that address, the environment is bound again and no new installation is offered.
    const asked = kit.prepared.length;
    const again = await ask(component, hub.owner, 'bed/register', { inventory: { ...inventory('bed-b'), gateway_endpoint: other } }, { origin: ORIGIN });
    assert.equal(again.isError, false, again.text);
    assert.equal(verificationOf(again).bound, true, again.text);
    assert.equal(verificationOf(again).install, undefined);
    assert.equal(kit.prepared.length, asked);
  });

  test('a receipt that cannot be used is refused as invalid parameters that name the field, and the Hub is asked nothing', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    const component = await hub.start({ environments: kit.environments });
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN })).isError, false);
    const refusals: Array<[string, Record<string, unknown>, RegExp]> = [
      ['an installation that did not succeed, as the line', { bed_id: 'bed-a', receipt: 'RECEIPT {"ok":false,"error":"synthetic"}' }, /^Invalid parameters: \/receipt says that the install did not succeed \(ok is false\).*STOP.*fill in the new RECEIPT line\.$/],
      ['an installation that did not succeed, as the object', { bed_id: 'bed-a', receipt: receipt({ ok: false }) }, /^Invalid parameters: \/receipt says that the install did not succeed \(ok is false\)/],
      ['text that is not the line', { bed_id: 'bed-a', receipt: 'hello' }, /^Invalid parameters: \/receipt is not the RECEIPT line of the install command/],
      ['the word and nothing after it', { bed_id: 'bed-a', receipt: 'RECEIPT' }, /^Invalid parameters: \/receipt is not the RECEIPT line of the install command/],
      ['the line with something that is no JSON after the word', { bed_id: 'bed-a', receipt: 'RECEIPT {"ok":true' }, /^Invalid parameters: \/receipt is not the RECEIPT line of the install command/],
      ['an empty text', { bed_id: 'bed-a', receipt: '' }, /^Invalid parameters: \/receipt is not the RECEIPT line of the install command/],
      ['no receipt', { bed_id: 'bed-a' }, /^Invalid parameters: \/receipt is required/],
      ['a receipt that is a number', { bed_id: 'bed-a', receipt: 5 }, /^Invalid parameters: \/receipt must be an object/],
      ['a receipt that is a list', { bed_id: 'bed-a', receipt: [] }, /^Invalid parameters: \/receipt must be an object/],
      ['a digest that is not hexadecimal', { bed_id: 'bed-a', receipt: receipt({ certificate_sha256: 'xyz' }) }, /^Invalid parameters: \/receipt\/certificate_sha256 /],
      ['a digest of upper-case digits', { bed_id: 'bed-a', receipt: receipt({ certificate_sha256: 'C'.repeat(64) }) }, /^Invalid parameters: \/receipt\/certificate_sha256 /],
      ['a digest one digit short', { bed_id: 'bed-a', receipt: receipt({ certificate_sha256: 'c'.repeat(63) }) }, /^Invalid parameters: \/receipt\/certificate_sha256 /],
      ['no digest', { bed_id: 'bed-a', receipt: { ok: true, endpoint: ENDPOINT } }, /^Invalid parameters: \/receipt\/certificate_sha256 is required/],
      ['no address', { bed_id: 'bed-a', receipt: { ok: true, certificate_sha256: DIGEST } }, /^Invalid parameters: \/receipt\/endpoint is required/],
      ['an address that is empty', { bed_id: 'bed-a', receipt: receipt({ endpoint: '' }) }, /^Invalid parameters: \/receipt\/endpoint /],
      ['an address that is too long', { bed_id: 'bed-a', receipt: receipt({ endpoint: `https://192.0.2.50/${'x'.repeat(300)}` }) }, /^Invalid parameters: \/receipt\/endpoint /],
      ['an address that is a number', { bed_id: 'bed-a', receipt: receipt({ endpoint: 5 }) }, /^Invalid parameters: \/receipt\/endpoint must be a string/],
      ['no statement that it succeeded', { bed_id: 'bed-a', receipt: { endpoint: ENDPOINT, certificate_sha256: DIGEST } }, /^Invalid parameters: \/receipt\/ok /],
      ['a statement that is the word', { bed_id: 'bed-a', receipt: receipt({ ok: 'true' }) }, /^Invalid parameters: \/receipt\/ok /],
      ['no environment', { receipt: printed() }, /^Invalid parameters: \/bed_id is required/],
      ['an empty environment', { bed_id: '', receipt: printed() }, /^Invalid parameters: \/bed_id is required/],
      ['an environment that is a number', { bed_id: 5, receipt: printed() }, /^Invalid parameters: \/bed_id is required/],
    ];
    for (const [label, args, said] of refusals) {
      const refused = await ask(component, hub.owner, 'bed/program', args);
      assert.equal(refused.isError, true, label);
      assert.equal(refused.code, 'invalid_parameters', label);
      assert.match(refused.text, said, label);
    }
    // What is wrong with a field is also said as data, by the pointer of the field.
    const digest = await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-a', receipt: receipt({ certificate_sha256: 'xyz' }) });
    assert.deepEqual((digest.data.problems as Array<{ path: string }>).map((problem) => problem.path), ['/receipt/certificate_sha256']);
    assert.match(digest.text, /inputSchema/);
    assert.equal(kit.attached.length, 0, 'none of them reached the Hub');
    assert.equal(hub.booking.bound.length, 0);
  });

  test('only the owner of the environment or an administrator hands in a receipt, and an environment nobody registered is not found', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    const component = await hub.start({ environments: kit.environments });
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN })).isError, false);
    // Somebody it is shared with uses the environment; the program on its jump host is not his to register.
    assert.equal((await ask(component, hub.owner, 'bed/share', { bed_id: 'bed-a', target_kind: 'user', target_id: hub.colleague.id, op: 'grant' })).isError, false);
    for (const who of [hub.colleague, hub.outsider]) {
      const refused = await ask(component, who, 'bed/program', { bed_id: 'bed-a', receipt: printed() });
      assert.equal(refused.code, 'permission_denied', who.name);
      assert.match(refused.text, /^Permission denied: .* Next: Ask its owner\.$/);
    }
    const missing = await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-zzz', receipt: printed() });
    assert.equal(missing.code, 'not_found');
    assert.match(missing.text, /^Not found: There is no environment “bed-zzz”/);
    assert.match(missing.text, /bed\/register/);
    assert.equal(kit.attached.length, 0, 'the Hub was asked to register nothing');
    assert.equal(await storedEndpoint(hub.records, 'bed-a'), 'http://192.0.2.50:8443/mcp', 'the environment is as it was');
    const done = await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-a', receipt: printed() });
    assert.equal(done.isError, false, done.text);
    assert.equal(kit.attached.length, 1);
  });

  test('an administrator hands in the receipt for a member\'s environment: the Hub names the member whose environment it is, binds it for him and gives him its executor', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    const component = await hub.start({ environments: kit.environments });
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN })).isError, false);
    const byAdmin = await ask(component, hub.admin, 'bed/program', { bed_id: 'bed-a', receipt: printed() });
    assert.equal(byAdmin.isError, false, byAdmin.text);
    assert.equal(verificationOf(byAdmin).bound, true);
    assert.deepEqual(kit.attached.map((call) => call.owner), [{ id: hub.owner.id, name: '甲' }], 'the program is registered for the member whose environment it is');
    assert.deepEqual(kit.bindings.map((call) => [call.environment, call.owner]), [['bed-a', { id: hub.owner.id, name: '甲' }]], 'and the environment is bound for him: his is the executor it is given to');
  });

  test('a receipt the Hub cannot take is answered as invalid parameters and a program that does not answer as temporarily unavailable, each with what the Hub said: the address is not kept and nothing is bound; when it is registered it is bound', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    const component = await hub.start({ environments: kit.environments });
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN })).isError, false);
    const cases: Array<['receipt' | 'unreachable' | 'setup', string, string, string]> = [
      ['receipt', 'The certificate of the program is not the one in the receipt.', 'invalid_parameters', 'Invalid parameters: '],
      ['unreachable', 'The Hub cannot reach the verification program on the jump host.', 'temporarily_unavailable', 'Temporarily unavailable: '],
      ['setup', 'The Hub has no installation kit.', 'temporarily_unavailable', 'Temporarily unavailable: '],
    ];
    for (const [kind, said, code, prefix] of cases) {
      kit.behaviour.refuse = { kind, said };
      const refused = await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-a', receipt: printed() });
      assert.equal(refused.isError, true, kind);
      assert.equal(refused.code, code, kind);
      assert.equal(refused.text, prefix + 'The verification program of the environment bed-a is not registered. ' + said, kind);
      assert.equal(await storedEndpoint(hub.records, 'bed-a'), 'http://192.0.2.50:8443/mcp', kind + ': the address he registered the environment with');
      assert.deepEqual(hub.booking.bound, [], kind);
    }
    assert.equal(kit.attached.length, 3, 'the Hub was asked each time');
    kit.behaviour.refuse = null;
    const done = await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-a', receipt: printed() });
    assert.equal(done.isError, false, done.text);
    assert.equal(verificationOf(done).bound, true, done.text);
    assert.equal(await storedEndpoint(hub.records, 'bed-a'), ENDPOINT);
    assert.equal(hub.booking.bound.length, 1);
  });

  test('an installation is offered only where no program is registered for the environment at all: a program that is there and cannot be bound is said as it is, and nobody is told to install over it', async (t) => {
    const hub = await launch(t);
    const kit = withKit(hub);
    const component = await hub.start({ environments: kit.environments });
    // A program is registered at the address the environment names, and its profile names a device the environment does not have.
    const named = { ...PROFILE, seats: [{ object: 'seat-object', device: 'ghost0', ordinal: 0 }] };
    hub.booking.programs.push({ id: 'exe_registered', endpoint: 'http://192.0.2.50:8443/mcp', documents: { contract: Buffer.from(JSON.stringify({ schema: 'runner-contract@1' })), profile: Buffer.from(JSON.stringify(named)) } });
    const registered = await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN });
    assert.equal(registered.isError, false, registered.text);
    assert.equal(verificationOf(registered).bound, false);
    assert.equal(verificationOf(registered).install, undefined);
    assert.match(registered.text, /names devices that the environment bed-a does not have: ghost0/);
    assert.doesNotMatch(registered.text, /bed\/program|RECEIPT|A user cannot install/);
    assert.equal(kit.prepared.length, 0, 'the Hub was not asked for a command');
    // A program that is registered and bound to another environment is the administrator's to sort out: it is said as it is.
    kit.behaviour.program = { ok: false, said: 'No test execution on this environment yet. This verification program is bound to another environment.' };
    const taken = await ask(component, hub.owner, 'bed/register', { inventory: { ...inventory('bed-c'), gateway_endpoint: 'http://192.0.2.52:8443/mcp' } }, { origin: ORIGIN });
    assert.equal(taken.isError, false, taken.text);
    assert.equal(verificationOf(taken).install, undefined);
    assert.ok(taken.text.endsWith('The environment bed-c is registered. No test execution on this environment yet. This verification program is bound to another environment.'), taken.text);
    assert.doesNotMatch(taken.text, /bed\/program|RECEIPT|A user cannot install/);
    assert.equal(kit.prepared.length, 0, 'nor was it asked for this one');
    kit.behaviour.program = null;
    // An environment whose program is no program anywhere is offered one.
    const bare = await ask(component, hub.owner, 'bed/register', { inventory: { ...inventory('bed-b'), gateway_endpoint: 'http://192.0.2.51:8443/mcp' } }, { origin: ORIGIN });
    assert.equal(verificationOf(bare).install?.command, commandOf(ORIGIN));
    assert.deepEqual(kit.prepared.map((call) => call.environment), ['bed-b']);
  });

  test('a Hub whose environments port cannot register a program says it cannot, and registers nothing', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    assert.equal((await ask(component, hub.owner, 'bed/register', { inventory: inventory('bed-a') }, { origin: ORIGIN })).isError, false);
    const refused = await ask(component, hub.owner, 'bed/program', { bed_id: 'bed-a', receipt: printed() });
    assert.equal(refused.isError, true);
    assert.equal(refused.code, 'temporarily_unavailable');
    assert.match(refused.text, /^Temporarily unavailable: /);
    assert.equal(await storedEndpoint(hub.records, 'bed-a'), 'http://192.0.2.50:8443/mcp');
  });

  test('the tool tells what it takes: the environment and the receipt, as the line or as the object; it changes the Hub, can be repeated, and is not put to the person at every call', async (t) => {
    const hub = await launch(t);
    const component = await hub.start();
    const server = await component.serverFor(hub.owner);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'synthetic', version: '0' }, sharedValidator);
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    t.after(() => client.close());
    const tool = (await client.listTools()).tools.find((one) => one.name === 'bed/program')!;
    assert.ok(tool !== undefined);
    assert.match(tool.description ?? '', /bed\/register/);
    assert.match(tool.description ?? '', /RECEIPT/);
    const schema = tool.inputSchema as { type: string; required: string[]; additionalProperties: boolean; properties: Record<string, { anyOf?: Array<{ type?: string; maxLength?: number; required?: string[]; properties?: Record<string, { pattern?: string }> }> }> };
    assert.equal(schema.type, 'object');
    assert.deepEqual([...schema.required].sort(), ['bed_id', 'receipt']);
    assert.equal(schema.additionalProperties, false);
    const forms = schema.properties.receipt!.anyOf!;
    assert.equal(forms.length, 2);
    assert.deepEqual(forms.map((form) => form.type).sort(), ['object', 'string']);
    assert.equal(forms.find((form) => form.type === 'string')!.maxLength, 4000);
    const object = forms.find((form) => form.type === 'object')!;
    assert.deepEqual([...object.required!].sort(), ['certificate_sha256', 'endpoint', 'ok']);
    assert.equal(object.properties!.certificate_sha256!.pattern, '^[0-9a-f]{64}$');
    assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
    assert.equal(tool._meta?.['circle/requiresUserInteraction'], undefined);
    assert.equal(tool._meta?.['circle/confirmationArguments'], undefined);
  });
});
