// Concurrency invariants of unregistering (decision 222): a store is one in-memory instance for a Hub process and tool calls interleave
// at every await. The backing here is a stub that only orders the moments; everything is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, AutomationPlatformBacking, CallerIdentity } from './types.ts';

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};
const caller: CallerIdentity = { user_id: 'usr_0' + 'a'.repeat(25), display_name: '合成成员', teams: [], is_admin: false };
const inventory = (bedId: string): AutomationBedInventory => ({ schema: 'automation-bed-inventory@1', bed_id: bedId, jump_host: '192.0.2.1', gateway_endpoint: 'http://192.0.2.1:9/mcp', devices: [], capabilities: { labels: {}, licenses: [] }, reserved_ips: [] });
const turn = (): Promise<void> => new Promise((done) => setTimeout(done, 10));

test('a look at the leases that overlapped a registration drops nothing: the environment registered meanwhile stays listed', async () => {
  const registered = new Set<string>();
  const registrationMayCommit = deferred();
  const lookMayReturn = deferred();
  let looks = 0;
  const backing: AutomationPlatformBacking = {
    knownBeds: async () => [],
    leaseStates: async (beds) => {
      // The registrations are read first; the rest of the look (names, the executors) takes longer.
      const states = beds.map((bed) => ({ bed_id: bed.bed_id, occupancy: null, owner: null, ...(registered.has(bed.bed_id) ? {} : { unregistered: true as const }) }));
      if (looks++ === 0) await lookMayReturn.promise;
      return states;
    },
    onRegister: async ({ bed }) => {
      await registrationMayCommit.promise;
      registered.add(bed.inventory.bed_id);
      return { ok: true };
    },
    syncBed: async () => {},
  };
  const store = new AutomationPlatformStore({ backing });
  const registering = store.registerAsync(caller, { inventory: inventory('bed-new') });
  await turn();
  const looking = store.refresh();
  await turn();
  registrationMayCommit.resolve();
  assert.equal((await registering).ok, true);
  lookMayReturn.resolve();
  await looking;
  assert.notEqual(store.getRaw('bed-new'), null, 'a reading taken before the registration was done says nothing of it');
  // A later look, with no registration under way, still drops what the leases do not hold.
  registered.delete('bed-new');
  await store.refresh();
  assert.equal(store.getRaw('bed-new'), null);
});

test('the registration and the unregistration of one name do not cross: the second begins when the first has ended', async () => {
  const order: string[] = [];
  const registered = new Set<string>();
  const registrationMayCommit = deferred();
  const backing: AutomationPlatformBacking = {
    onRegister: async ({ bed }) => {
      order.push('register begins');
      await registrationMayCommit.promise;
      registered.add(bed.inventory.bed_id);
      order.push('register ends');
      return { ok: true };
    },
    onUnregister: async ({ bed }) => {
      order.push('unregister begins');
      registered.delete(bed.inventory.bed_id);
      return { ok: true };
    },
    syncBed: async () => {},
  };
  const store = new AutomationPlatformStore({ backing });
  const registering = store.registerAsync(caller, { inventory: inventory('bed-one') });
  const unregistering = store.unregisterAsync(caller, { bed_id: 'bed-one', reason: '合成：登记错了' });
  await turn();
  assert.deepEqual(order, ['register begins'], 'the unregistration waits for the registration of the same name');
  registrationMayCommit.resolve();
  assert.equal((await registering).ok, true);
  assert.equal((await unregistering).ok, true);
  assert.deepEqual(order, ['register begins', 'register ends', 'unregister begins']);
  assert.equal(store.getRaw('bed-one'), null);
  assert.equal(registered.size, 0);
});

test('an unregistration that stops after the binding was dissolved leaves the environment its owner\'s alone, and saves that', async () => {
  const saved: Array<{ shared_users: string[]; visibility: string }> = [];
  const backing: AutomationPlatformBacking = {
    onRegister: async () => ({ ok: true }),
    onShare: async () => ({ ok: true }),
    onUnregister: async () => ({ ok: false, code: 'occupied', message: 'Occupied: synthetic.', dissolved: true }),
    syncBed: async (bed) => { saved.push({ shared_users: [...bed.shared_users], visibility: bed.visibility }); },
  };
  const store = new AutomationPlatformStore({ backing });
  assert.equal((await store.registerAsync(caller, { inventory: inventory('bed-two') })).ok, true);
  assert.equal((await store.shareAsync(caller, { bed_id: 'bed-two', target_kind: 'user', target_id: 'usr_0' + 'b'.repeat(25), op: 'grant' })).ok, true);
  assert.equal(store.getRaw('bed-two')!.visibility, 'shared');
  const stopped = await store.unregisterAsync(caller, { bed_id: 'bed-two', reason: '合成：不用了' });
  assert.equal(stopped.ok, false);
  const kept = store.getRaw('bed-two')!;
  assert.deepEqual([kept.shared_users, kept.shared_teams, kept.visibility], [[], [], 'owner_only'], 'still listed, and nobody\'s but the owner\'s');
  assert.deepEqual(saved.at(-1), { shared_users: [], visibility: 'owner_only' });
  assert.equal(store.auditLog.some((entry) => entry.action === 'unregister'), false, 'what did not happen is not in what was done');
});

for (const operation of ['recheckAsync', 'acquireAsync'] as const) {
  test(`a device reading during ${operation} cannot overwrite a replacement registration of the same environment`, async () => {
    const started = deferred();
    const mayFinish = deferred();
    const bedId = 'bed-replaced';
    const store = new AutomationPlatformStore({ backing: {
      readDevices: async () => {
        started.resolve();
        await mayFinish.promise;
        return [{ name: 'dut', build: 'observed-old', addresses: null }];
      },
    } });
    const withDevice = (ip: string, build: string): AutomationBedInventory => ({
      ...inventory(bedId),
      devices: [{ name: 'dut', role: 'load-balancer', management_ip: ip, interfaces: [ip + '/24'], dispatch_target: true, health: 'healthy', installed_build: build }],
    });
    assert.equal((await store.registerAsync(caller, { inventory: withDevice('192.0.2.10', 'old') })).ok, true);
    const reading = store[operation](caller, { bed_id: bedId });
    await started.promise;
    const replacement = store.registerAsync(caller, { inventory: withDevice('192.0.2.11', 'replacement') });
    await new Promise<void>((done) => setImmediate(done));
    mayFinish.resolve();
    const [read, registered] = await Promise.all([reading, replacement]);
    assert.equal(read.ok, true, read.text);
    assert.equal(registered.ok, true, registered.text);
    const device = store.getRaw(bedId)!.inventory.devices[0]!;
    assert.deepEqual([device.management_ip, device.installed_build], ['192.0.2.11', 'replacement']);
  });
}

test('a booking returns the lease number when a concurrent list reads the still-free environment before the lease commits', async () => {
  const started = deferred();
  const mayCommit = deferred();
  const bedId = 'bed-booking';
  const bookingId = 'run_' + 'a'.repeat(26);
  const store = new AutomationPlatformStore({ backing: {
    leaseStates: async () => [{ bed_id: bedId, owner: null, occupancy: null }],
    onAcquire: async () => {
      started.resolve();
      await mayCommit.promise;
      return { ok: true, bookingId };
    },
  } });
  assert.equal((await store.registerAsync(caller, { inventory: inventory(bedId) })).ok, true);
  const booking = store.acquireAsync(caller, { bed_id: bedId });
  await started.promise;
  await store.refresh();
  mayCommit.resolve();
  const result = await booking;
  assert.equal(result.ok, true, result.text);
  assert.equal(result.data?.booking_id, bookingId);
  assert.equal(store.getRaw(bedId)!.occupancy?.booking_id, bookingId);
});
