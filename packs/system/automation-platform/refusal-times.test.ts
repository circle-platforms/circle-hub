// Every refusal of the component that says since when somebody holds an environment writes the local time to the minute, as the text of the
// list does (occupancy-text.ts), and not the instant in UTC with milliseconds, which is for machines and stays in the data. The store without
// a Hub behind it, and the backing's refusals where a lease was taken a moment before. Everything is synthetic: names are invented.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { newId } from '../../../hub/records/api.ts';
import { createHubAutomationBacking } from './hub-backing.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, CallerIdentity, StoredBedRecord } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '成员甲', teams: [], is_admin: false };
const HOLDER: CallerIdentity = { user_id: 'usr_holder', display_name: '成员乙', teams: [], is_admin: false };
const COLLEAGUE: CallerIdentity = { user_id: 'usr_colleague', display_name: '成员丙', teams: [], is_admin: false };

const inventory = (bed: string): AutomationBedInventory => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bed,
  jump_host: '192.0.2.50',
  gateway_endpoint: 'http://192.0.2.50:8443/mcp',
  devices: [
    { name: 'dut0', role: 'dut', model: 'M-1', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], installed_build: 'Rel_SYN_1', dispatch_target: true, health: 'healthy' },
    { name: 'client0', role: 'client', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], dispatch_target: false, health: 'healthy' },
  ],
  capabilities: { labels: {}, licenses: ['LIC_SYN'] },
  reserved_ips: [],
});

/** The moment every booking here was taken, built from local time: the minute the text writes does not depend on the zone the test runs in. */
const TAKEN = new Date(2026, 10, 29, 16, 0, 0);
const MINUTE = '2026-11-29 16:00';
/** An instant written the way machines do, with its date, its T and its seconds. */
const INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** The owner's environment bed-a, shared with the holder and the colleague, taken by `by` at 16:00 and looked at 135 minutes later. */
async function held(by: CallerIdentity = OWNER) {
  let now = TAKEN.getTime();
  const store = new AutomationPlatformStore({ now: () => new Date(now) });
  assert.equal(store.register(OWNER, { inventory: inventory('bed-a') }).ok, true);
  for (const member of [HOLDER, COLLEAGUE]) assert.equal(store.share(OWNER, { bed_id: 'bed-a', target_kind: 'user', target_id: member.user_id, op: 'grant' }).ok, true);
  const taken = await store.acquireAsync(by, { bed_id: 'bed-a' });
  assert.ok(taken.ok, taken.text);
  now += 135 * 60_000;
  return { store, taken };
}

describe('the store says since when in local time to the minute', () => {
  test('a booking refused because somebody holds the environment; the instant stays in the data', async () => {
    const { store, taken } = await held();
    const refused = await store.acquireAsync(COLLEAGUE, { bed_id: 'bed-a' });
    assert.equal(refused.ok, false);
    assert.ok(refused.text.includes('in use by “成员甲” since ' + MINUTE + ' (8100 seconds)'), refused.text);
    assert.doesNotMatch(refused.text, INSTANT);
    assert.equal((refused.ok ? {} : (refused.data as { occupancy: { since: string } })).occupancy?.since, taken.data.since, 'the data keeps the instant as it was');
  });

  test('a forced release: what he is shown, what it says when it is done, and what it says while a job still runs on the devices', async () => {
    const { store } = await held();
    const shown = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '合成：占用人不在' });
    assert.equal(shown.ok, false);
    assert.ok(shown.text.includes('in use by “成员甲” since ' + MINUTE + ' (8100 seconds)'), shown.text);
    assert.doesNotMatch(shown.text, INSTANT);
    const done = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '合成：占用人不在', confirmed: true });
    assert.ok(done.ok, done.text);
    assert.ok(done.text.includes('“成员甲” held it since ' + MINUTE + '. Reason: “合成：占用人不在”'), done.text);
    assert.doesNotMatch(done.text, INSTANT);
    // A job that still runs: the environment is held by the owner, with a job on its devices.
    const running = new AutomationPlatformStore({ now: () => new Date(TAKEN.getTime() + 60_000) });
    const record: StoredBedRecord = {
      inventory: inventory('bed-b'),
      owner: { user_id: OWNER.user_id, display_name: OWNER.display_name },
      visibility: 'shared',
      shared_users: [COLLEAGUE.user_id],
      shared_teams: [],
      rules_identity_sha256: null,
      occupancy: { holder_id: HOLDER.user_id, holder_display: '成员乙', since: TAKEN.toISOString(), booking_id: 'run_job_1' },
      active_remote_jobs: ['job_synthetic_1'],
      foreign_activity: [],
      residual_items: [],
    };
    running.seed(record);
    const stopped = await running.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-b', reason: '合成：占用人不在', confirmed: true });
    assert.equal(stopped.ok, false);
    assert.ok(stopped.text.includes('in use by “成员乙” since ' + MINUTE), stopped.text);
    assert.doesNotMatch(stopped.text, INSTANT);
  });

  test('a registration of an environment somebody holds: told to the owner who registers it again and to a member it is shared with', async () => {
    const { store: heldByHolder } = await held(HOLDER);
    const again = await heldByHolder.registerAsync(OWNER, { inventory: inventory('bed-a') });
    assert.equal(again.ok, false);
    assert.equal(again.ok ? '' : again.code, 'occupied');
    assert.ok(again.text.includes('in use by “成员乙” since ' + MINUTE + '. Next: Register it again when it is released.'), again.text);
    assert.doesNotMatch(again.text, INSTANT);
    const { store } = await held();
    const claiming = await store.registerAsync(COLLEAGUE, { inventory: inventory('bed-a') });
    assert.equal(claiming.ok, false);
    assert.equal(claiming.ok ? '' : claiming.code, 'permission_denied');
    assert.ok(claiming.text.includes('belongs to “成员甲” already. It is in use by “成员甲” since ' + MINUTE), claiming.text);
    assert.doesNotMatch(claiming.text, INSTANT);
  });

  test('an install refused while somebody else holds the environment', async () => {
    const { store } = await held();
    const refused = await store.upgrade(COLLEAGUE, { bed_id: 'bed-a', target_build: 'Rel_SYN_2', versionClient: {} as never, executor: {} as never });
    assert.equal(refused.ok, false);
    assert.ok(refused.text.includes('in use by “成员甲” since ' + MINUTE + ' (8100 seconds)'), refused.text);
    assert.doesNotMatch(refused.text, INSTANT);
  });
});

describe('the backing says since when in local time to the minute where a lease was taken a moment before', () => {
  const taker = newId('usr');
  const caller: CallerIdentity = { user_id: newId('usr'), display_name: '成员甲', teams: [], is_admin: false };
  const principals = { get: async (id: string) => (id === taker ? { id, name: '成员乙', disabled: false } : null) };
  const bed = (): StoredBedRecord => ({
    inventory: inventory('bed-a'),
    owner: { user_id: caller.user_id, display_name: caller.display_name },
    visibility: 'owner_only',
    shared_users: [],
    shared_teams: [],
    rules_identity_sha256: null,
    occupancy: null,
    active_remote_jobs: [],
    foreign_activity: [],
    residual_items: [],
  });

  test('the leases of the environment are held when the booking is asked for', async () => {
    const row = { key: 'bed/bed-a/dut0', user: taker, run: newId('run'), since: TAKEN.toISOString(), until: null };
    const backing = createHubAutomationBacking({ records: { principals } as never, leases: { view: async () => ({ entries: [row] }) } as never });
    const refused = await backing.onAcquire!({ bed: bed(), caller, bookingId: 'run_unused' });
    assert.equal(refused.ok, false);
    assert.ok(refused.ok === false && refused.message.includes('in use by “成员乙” since ' + MINUTE + '. There is no queue'), JSON.stringify(refused));
    assert.doesNotMatch(refused.ok === false ? refused.message : '', INSTANT);
  });

  test('the booking run is refused because the lease was taken a moment before: the member is told who and since when', async () => {
    let looks = 0;
    const row = { key: 'bed/bed-a/dut0', user: taker, run: newId('run'), since: TAKEN.toISOString(), until: null };
    // Nobody holds it when the look is made, and somebody does when the engine refuses the run.
    const leases = { view: async () => ({ entries: looks++ === 0 ? [] : [row] }) };
    const member = { id: caller.user_id, name: caller.display_name, role: 'user', disabled: false };
    const runs = { getRun: async () => null, startRun: async () => ({ call_result: 'error', errors: [{ code: 'LEASE_UNAVAILABLE', message: 'The lease key bed/bed-a/dut0 is held' }] }) };
    const backing = createHubAutomationBacking({ records: { principals: { get: async (id: string) => (id === taker ? { id, name: '成员乙', disabled: false } : id === member.id ? member : null) } } as never, leases: leases as never, runs: runs as never });
    const refused = await backing.onAcquire!({ bed: { ...bed(), known: { document: 'member-bed-bed-a' } }, caller, bookingId: 'run_unused' });
    assert.equal(refused.ok, false);
    assert.ok(refused.ok === false && refused.message.includes('held by “成员乙” since ' + MINUTE), JSON.stringify(refused));
    assert.doesNotMatch(refused.ok === false ? refused.message : '', INSTANT);
  });

  test('the lease is taken by somebody else between the look and the booking', async () => {
    const leases = {
      view: async () => ({ entries: [] }),
      acquire: async () => ({ ok: false, code: 'LEASE_UNAVAILABLE', message: 'held', keys: [], holder: { user: taker, run: newId('run'), acquired_at: TAKEN.toISOString() } }),
    };
    const backing = createHubAutomationBacking({ records: { principals } as never, leases: leases as never });
    const refused = await backing.onAcquire!({ bed: bed(), caller, bookingId: 'run_unused' });
    assert.equal(refused.ok, false);
    assert.ok(refused.ok === false && refused.message.includes('taken just now by “成员乙” (' + MINUTE + ')'), JSON.stringify(refused));
    assert.doesNotMatch(refused.ok === false ? refused.message : '', INSTANT);
  });
});
