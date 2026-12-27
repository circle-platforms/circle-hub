// Taking, letting go and force-releasing an environment through the Hub backing is a run of the booking workflow with the member as its
// runner (D06 R[8], decision 5): what the run is asked, whose it is, what the member is told when the engine refuses it, and what a booking
// made before bookings were runs does. The run port is the scripted one (scripted-booking.ts) over the real leases and records; the real
// engine and the real documents are tests/acceptance/64 and 65.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { LeaseService } from '../../../hub/leases/api.ts';
import type { HostedRuns } from '../../../hub/ports.ts';
import { Database, createPool, newId, type Principal } from '../../../hub/records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { openTestRecords } from '../../../hub/testing/records.ts';
import { createHubAutomationBacking } from './hub-backing.ts';
import { scriptedBooking } from './scripted-booking.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, CallerIdentity } from './types.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const inventory = (bedId: string): AutomationBedInventory => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bedId,
  jump_host: '192.0.2.250',
  gateway_endpoint: 'http://127.0.0.1:1/mcp',
  devices: [
    { name: 'lb0', role: 'load-balancer', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], dispatch_target: true, health: 'healthy' },
    { name: 'lb1', role: 'load-balancer', management_ip: '192.0.2.11', interfaces: ['192.0.2.11/26'], dispatch_target: true, health: 'healthy' },
    { name: 'client0', role: 'client', management_ip: '192.0.2.80', interfaces: ['192.0.2.80/26'], dispatch_target: false, health: 'healthy' },
  ],
  capabilities: { labels: {}, licenses: [] },
  reserved_ips: [],
});

async function world(t: { after(fn: () => unknown): void }, runsOf?: (scripted: ReturnType<typeof scriptedBooking>) => HostedRuns) {
  const records = await openTestRecords({ postgres });
  t.after(() => records.close());
  const db = new Database(createPool(records.database, 2));
  t.after(() => db.end());
  const leases = new LeaseService(db, { records: records.store });
  const admin = (await records.principals.bootstrapAdmin('合成管理员')).user;
  const adminPrincipal: Principal = { id: admin.id, name: admin.name, role: admin.role };
  const member = await records.principals.createUser(adminPrincipal, '合成成员甲', 'user');
  const caller = (user: { id: string; name: string }, isAdmin = false): CallerIdentity => ({ user_id: user.id, display_name: user.name, teams: [], is_admin: isAdmin });
  const scripted = scriptedBooking(leases);
  const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, runs: runsOf?.(scripted) ?? scripted.runs, environments: scripted.environments }) });
  await store.init();
  /** An enabled executor covers the environment: it is bound, and what is taken, released and forced is the booking workflow's runs. */
  const bound = (environment: string) =>
    scripted.known.push({ environment, executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [], teams: [], everyone: false } });
  return { records, leases, store, scripted, member, admin, caller, bound };
}

test('the booking is a run of the booking workflow for the member: the document is the environment\'s, the need is all of it, and the run\'s number is the booking number', async (t) => {
  const w = await world(t);
  w.bound('bed-x');
  const owner = w.caller(w.member);
  assert.equal((await w.store.registerAsync(owner, { inventory: inventory('bed-x') })).ok, true);
  assert.deepEqual([...w.scripted.manifests.keys()], ['member-bed-bed-x'], 'the Hub was asked to publish the inventory at registration');
  const taken = await w.store.acquireAsync(owner, { bed_id: 'bed-x' });
  assert.ok(taken.ok, taken.text);
  assert.deepEqual(w.scripted.started.map((run) => [run.user, run.parameters, run.predecessor]), [
    [w.member.id, { action: 'acquire', bed: 'bed-x', need: { devices: [{ type: 'load-balancer', count: 2 }, { type: 'client', count: 1 }] } }, undefined],
  ]);
  const booking = String((taken.data as { booking_id: string }).booking_id);
  assert.match(booking, /^run_[0-9a-z]{26}$/);
  assert.deepEqual((await w.leases.view('bed/', true)).entries.map((row) => [row.key, row.user, row.run]), [
    ['bed/bed-x/client0', w.member.id, booking],
    ['bed/bed-x/lb0', w.member.id, booking],
    ['bed/bed-x/lb1', w.member.id, booking],
  ]);
  assert.equal(w.store.getRaw('bed-x')?.occupancy?.booking_id, booking);
});

test('letting go is a release run that names the booking as its predecessor; the leases are free after it', async (t) => {
  const w = await world(t);
  w.bound('bed-x');
  const owner = w.caller(w.member);
  await w.store.registerAsync(owner, { inventory: inventory('bed-x') });
  const booking = String(((await w.store.acquireAsync(owner, { bed_id: 'bed-x' })).ok && w.store.getRaw('bed-x')!.occupancy!.booking_id));
  const released = await w.store.releaseAsync(owner, { bed_id: 'bed-x', booking_id: booking });
  assert.ok(released.ok, released.text);
  assert.deepEqual(w.scripted.started.slice(1).map((run) => [run.user, run.parameters, run.predecessor]), [[w.member.id, { action: 'release', booking }, booking]]);
  assert.deepEqual((await w.leases.view('bed/', true)).entries, []);
});

test('forcing an environment free is a run of the workflow too, with the reason the member gave', async (t) => {
  const w = await world(t);
  w.bound('bed-x');
  const owner = w.caller(w.member);
  await w.store.registerAsync(owner, { inventory: inventory('bed-x') });
  const administrator = w.caller(w.admin, true);
  assert.ok((await w.store.acquireAsync(administrator, { bed_id: 'bed-x' })).ok);
  // He is shown who holds it first: the call without his confirmation releases nothing and starts no run of its own.
  const shown = await w.store.forceReleaseAsync(owner, { bed_id: 'bed-x', reason: '合成：占用人不在' });
  assert.equal(shown.ok, false, shown.text);
  assert.equal(w.scripted.started.length, 1, 'only the booking run was started so far');
  assert.equal((await w.leases.view('bed/', true)).entries.length > 0, true, 'the environment is still held');
  const forced = await w.store.forceReleaseAsync(owner, { bed_id: 'bed-x', reason: '合成：占用人不在', confirmed: true });
  assert.ok(forced.ok, forced.text);
  assert.deepEqual(w.scripted.started.slice(1).map((run) => [run.user, run.parameters]), [[w.member.id, { action: 'force_release', bed: 'bed-x', reason: '合成：占用人不在' }]]);
  assert.deepEqual((await w.leases.view('bed/', true)).entries, []);
});

test('a booking made before bookings were runs is let go by its lease rows, with no run', async (t) => {
  const w = await world(t);
  const owner = w.caller(w.member);
  await w.store.registerAsync(owner, { inventory: inventory('bed-x') });
  const legacy = newId('run');
  assert.ok((await w.leases.acquire({ keys: ['bed/bed-x/lb0', 'bed/bed-x/lb1', 'bed/bed-x/client0'], prefix: 'bed/', holder: { user: w.member.id, run: legacy } })).ok);
  await w.store.refresh();
  assert.equal(w.store.getRaw('bed-x')?.occupancy?.booking_id, legacy);
  const released = await w.store.releaseAsync(owner, { bed_id: 'bed-x', booking_id: legacy });
  assert.ok(released.ok, released.text);
  assert.deepEqual(w.scripted.started, [], 'no run was started');
  assert.deepEqual((await w.leases.view('bed/', true)).entries, []);
});

test('a run the engine refuses leaves the environment free and out of what was done, and the member is told in the words of the refusal\'s kind', async (t) => {
  for (const [code, category, lead] of [
    ['LEASE_UNAVAILABLE', 'occupied', 'Occupied: '],
    ['SOURCE_NOT_PERMITTED', 'permission_denied', 'Permission denied: '],
    ['SOURCE_ABSENT', 'not_found', 'Not found: '],
    ['SUBMISSION_SCHEMA_VIOLATION', 'invalid_parameters', 'Invalid parameters: '],
    ['SOMETHING_ELSE', 'temporarily_unavailable', 'Temporarily unavailable: '],
  ] as const) {
    const w = await world(t, () => ({
      startRun: async () => ({ call_result: 'error', errors: [{ code, message: 'A synthetic reason', fix: 'A synthetic step' }] }) as never,
      getRun: async () => null,
    }));
    const owner = w.caller(w.member);
    w.bound('bed-x');
    await w.store.registerAsync(owner, { inventory: inventory('bed-x') });
    const refused = await w.store.acquireAsync(owner, { bed_id: 'bed-x' });
    assert.ok(!refused.ok, code);
    assert.equal(refused.code, category, code);
    assert.ok(refused.text.startsWith(lead), refused.text);
    assert.match(refused.text, /A synthetic reason\. A synthetic step\./);
    assert.equal(w.store.getRaw('bed-x')?.occupancy, null);
    assert.deepEqual(w.store.auditLog.map((entry) => entry.action), ['register'], 'the refused booking is not in what was done');
  }
});

test('a member whose account was disabled since he registered starts no run', async (t) => {
  const w = await world(t);
  w.bound('bed-x');
  const owner = w.caller(w.member);
  await w.store.registerAsync(owner, { inventory: inventory('bed-x') });
  await w.records.principals.setDisabled({ id: w.admin.id, name: w.admin.name, role: w.admin.role }, w.member.id, true);
  const refused = await w.store.acquireAsync(owner, { bed_id: 'bed-x' });
  assert.ok(!refused.ok);
  assert.equal(refused.code, 'permission_denied');
  assert.deepEqual(w.scripted.started, []);
});

test('an environment no enabled executor covers is taken and forced free by its lease rows, with no run: there is no verification for a compile to find it for', async (t) => {
  const w = await world(t);
  const owner = w.caller(w.member);
  assert.ok((await w.store.registerAsync(owner, { inventory: inventory('bed-x') })).ok);
  const taken = await w.store.acquireAsync(owner, { bed_id: 'bed-x' });
  assert.ok(taken.ok, taken.text);
  const booking = String((taken.data as { booking_id: string }).booking_id);
  assert.match(booking, /^run_[0-9a-z]{26}$/);
  assert.deepEqual((await w.leases.view('bed/', true)).entries.map((row) => [row.user, row.run]), [[w.member.id, booking], [w.member.id, booking], [w.member.id, booking]]);
  // He is shown who holds it first; his confirmation after that releases it.
  const shown = await w.store.forceReleaseAsync(owner, { bed_id: 'bed-x', reason: '合成：释放' });
  assert.equal(shown.ok, false, shown.text);
  assert.equal((await w.leases.view('bed/', true)).entries.length, 3, 'nothing was released by the call that only shows');
  const forced = await w.store.forceReleaseAsync(owner, { bed_id: 'bed-x', reason: '合成：释放', confirmed: true });
  assert.ok(forced.ok, forced.text);
  assert.deepEqual(w.scripted.started, [], 'no run was started');
  assert.deepEqual((await w.leases.view('bed/', true)).entries, []);
});

test('a refusal because somebody holds it says who and since when', async (t) => {
  const w = await world(t, () => ({
    startRun: async () => ({ call_result: 'error', errors: [{ code: 'LEASE_UNAVAILABLE', message: 'The lease key bed/bed-x/lb0 is held' }] }) as never,
    getRun: async () => null,
  }));
  w.bound('bed-x');
  const owner = w.caller(w.member);
  await w.store.registerAsync(owner, { inventory: inventory('bed-x') });
  assert.ok((await w.leases.acquire({ keys: ['bed/bed-x/lb0'], prefix: 'bed/', holder: { user: w.member.id, run: newId('run') } })).ok);
  const refused = await w.store.acquireAsync(w.caller(w.member), { bed_id: 'bed-x' });
  assert.ok(!refused.ok);
  assert.match(refused.text, new RegExp('^Occupied: .* bed-x .*“' + w.member.name + '” since '));
  // Since when is written as people read it: the local time to the minute, and not the instant in UTC with milliseconds.
  const since = new Date((await w.leases.view('bed/', true)).entries.find((row) => row.key === 'bed/bed-x/lb0')!.since), two = (value: number): string => String(value).padStart(2, '0');
  const minute = `${since.getFullYear()}-${two(since.getMonth() + 1)}-${two(since.getDate())} ${two(since.getHours())}:${two(since.getMinutes())}`;
  assert.ok(refused.text.includes('in use by “' + w.member.name + '” since ' + minute), refused.text);
  assert.doesNotMatch(refused.text, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'no instant in UTC');
});

test('an instance with no Hub to run anything books by lease rows and says plainly that on-device verification is not possible', async (t) => {
  const records = await openTestRecords({ postgres });
  t.after(() => records.close());
  const db = new Database(createPool(records.database, 2));
  t.after(() => db.end());
  const leases = new LeaseService(db, { records: records.store });
  const admin = (await records.principals.bootstrapAdmin('合成管理员')).user;
  const member = await records.principals.createUser({ id: admin.id, name: admin.name, role: admin.role }, '合成成员甲', 'user');
  const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases }) });
  await store.init();
  const owner: CallerIdentity = { user_id: member.id, display_name: member.name, teams: [], is_admin: false };
  const registered = await store.registerAsync(owner, { inventory: inventory('bed-x') });
  assert.ok(registered.ok, registered.text);
  assert.match(registered.text, /No test execution on it yet/);
  assert.equal((registered.data as { on_device_verification: { bound: boolean } }).on_device_verification.bound, false);
  const taken = await store.acquireAsync(owner, { bed_id: 'bed-x' });
  assert.ok(taken.ok, taken.text);
  assert.equal((await leases.view('bed/', true)).entries.length, 3);
  assert.ok((await store.releaseAsync(owner, { bed_id: 'bed-x' })).ok);
  assert.deepEqual((await leases.view('bed/', true)).entries, []);
});
