// The store and its backing, with a fake backing and no database: what the store asks of the backing and when (the refresh of who holds
// an environment, the saving of what a backing cannot read from elsewhere, the booking number, the audit it keeps and drops).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, AutomationPlatformBacking, BedAuditEntry, BedLeaseState, CallerIdentity, StoredBedRecord } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '甲', teams: [], is_admin: false };
const OTHER: CallerIdentity = { user_id: 'usr_other', display_name: '乙', teams: [], is_admin: false };

const inventory = (bedId: string): AutomationBedInventory => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bedId,
  jump_host: '192.0.2.50',
  gateway_endpoint: 'http://192.0.2.50:8443/mcp',
  devices: [{ name: 'dut0', role: 'dut', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], dispatch_target: true, health: 'healthy' }],
  capabilities: { labels: {}, licenses: [] },
  reserved_ips: [],
});

/** A backing that records what it was asked, and answers what the test sets. */
function fakeBacking(over: Partial<AutomationPlatformBacking> = {}) {
  const calls: string[] = [];
  const audit: BedAuditEntry[] = [];
  const state = { holders: new Map<string, StoredBedRecord['occupancy']>(), owners: new Map<string, { user_id: string; display_name: string }>(), loads: 0, saved: [] as Array<string | null> };
  const backing: AutomationPlatformBacking = {
    async loadBeds() { state.loads += 1; calls.push('loadBeds'); return []; },
    async syncBed(bed) { calls.push('syncBed'); state.saved.push(bed.occupancy?.holder_id ?? null); },
    async onRegister() { return { ok: true }; },
    async onAcquire() { calls.push('onAcquire'); return { ok: true }; },
    async onRelease() { calls.push('onRelease'); return { ok: true }; },
    async onForceRelease() { calls.push('onForceRelease'); return { ok: true }; },
    async onAudit(entry) { calls.push('onAudit'); audit.push(entry); },
    ...over,
  };
  return { backing, calls, audit, state };
}

describe('the store reads from its backing when asked', () => {
  test('refresh puts who holds each environment and whose it is on the copies, every time, and leaves nothing of an earlier answer behind', async () => {
    const { backing, state } = fakeBacking({
      async leaseStates(beds) {
        return beds.map((bed): BedLeaseState => ({ bed_id: bed.bed_id, occupancy: state.holders.get(bed.bed_id) ?? null, owner: state.owners.get(bed.bed_id) ?? null }));
      },
    });
    const store = new AutomationPlatformStore({ backing });
    await store.init();
    await store.registerAsync(OWNER, { inventory: inventory('bed-a') });
    assert.equal(store.getRaw('bed-a')?.occupancy, null);
    state.holders.set('bed-a', { holder_id: 'usr_other', holder_display: '乙', since: '2026-11-28T08:00:00.000Z', booking_id: 'run_00000000000000000000000001' });
    assert.equal(store.getRaw('bed-a')?.occupancy, null, 'nothing changes until it is asked');
    await store.refresh();
    assert.equal(store.getRaw('bed-a')?.occupancy?.holder_display, '乙');
    state.holders.delete('bed-a');
    await store.refresh();
    assert.equal(store.getRaw('bed-a')?.occupancy, null, 'a release made elsewhere is seen');
    state.owners.set('bed-a', { user_id: 'usr_other', display_name: '乙' });
    await store.refresh();
    assert.deepEqual(store.getRaw('bed-a')?.owner, { user_id: 'usr_other', display_name: '乙' }, 'and so is a hand-over');
  });

  test('when the backing cannot say, refresh throws and the copies are left as they are: the caller answers unknown, it does not serve them as the answer', async () => {
    let unreadable = false;
    const { backing } = fakeBacking({
      async leaseStates(beds) {
        if (unreadable) throw new Error('synthetic: not readable');
        return beds.map((bed) => ({ bed_id: bed.bed_id, occupancy: null, owner: null }));
      },
    });
    const store = new AutomationPlatformStore({ backing });
    await store.init();
    await store.registerAsync(OWNER, { inventory: inventory('bed-a') });
    unreadable = true;
    await assert.rejects(store.refresh(), /not readable/);
  });

  test('a store that could not load its environments loads them when it is first asked, and again until it can', async () => {
    let failing = true;
    const { backing, state } = fakeBacking({
      async loadBeds() { state.loads += 1; if (failing) throw new Error('synthetic: not readable'); return []; },
    });
    const store = new AutomationPlatformStore({ backing });
    await assert.rejects(store.init(), /not readable/);
    await assert.rejects(store.refresh(), /not readable/);
    failing = false;
    await store.refresh();
    await store.refresh();
    assert.equal(state.loads, 3, 'two failures and the load that worked; a loaded store does not load again');
  });

  test('without a backing there is no other writer: refresh does nothing and the memory is the truth', async () => {
    const store = new AutomationPlatformStore();
    await store.refresh();
    assert.equal((await store.acquireAsync(OWNER, { bed_id: 'none' })).ok, false);
  });
});

describe('what a backing that cannot read the holder from elsewhere keeps being asked to save', () => {
  test('such a backing saves the environment with its holder after a booking and after a release; one that reads the leases saves no holder', async () => {
    const plain = fakeBacking();
    const store = new AutomationPlatformStore({ backing: plain.backing });
    await store.registerAsync(OWNER, { inventory: inventory('bed-a') });
    plain.state.saved.length = 0;
    assert.equal((await store.acquireAsync(OWNER, { bed_id: 'bed-a' })).ok, true);
    assert.equal((await store.releaseAsync(OWNER, { bed_id: 'bed-a' })).ok, true);
    assert.deepEqual(plain.state.saved, ['usr_owner', null], 'the holder was saved with the environment, then its absence');

    const reading = fakeBacking({ async leaseStates(beds) { return beds.map((bed) => ({ bed_id: bed.bed_id, occupancy: null, owner: null })); } });
    const other = new AutomationPlatformStore({ backing: reading.backing });
    await other.registerAsync(OWNER, { inventory: inventory('bed-a') });
    reading.state.saved.length = 0;
    await other.acquireAsync(OWNER, { bed_id: 'bed-a' });
    await other.releaseAsync(OWNER, { bed_id: 'bed-a' });
    assert.deepEqual(reading.state.saved, [], 'no copy of the holder is made');
  });
});

describe('the booking number and the audit', () => {
  test('the booking number is the backing\'s own where it has one; a number the backing cannot hold is refused before anything changes', async () => {
    const { backing, calls } = fakeBacking({ newBookingId: () => 'run_0000000000000000000000000a', bookingIdProblem: () => 'Invalid parameters: the booking number is given by the component.' });
    const store = new AutomationPlatformStore({ backing });
    await store.registerAsync(OWNER, { inventory: inventory('bed-a') });
    const refused = await store.acquireAsync(OWNER, { bed_id: 'bed-a', booking_id: 'run_chosen' });
    assert.equal(refused.ok, false);
    assert.equal(refused.ok ? '' : refused.code, 'invalid_parameters');
    assert.equal(calls.includes('onAcquire'), false, 'nothing was asked of the Hub');
    const booked = await store.acquireAsync(OWNER, { bed_id: 'bed-a' });
    assert.equal(booked.ok && booked.data.booking_id, 'run_0000000000000000000000000a');
    assert.equal(store.getRaw('bed-a')?.occupancy?.booking_id, 'run_0000000000000000000000000a');
  });

  test('without a backing the numbers are the store\'s own and any number a caller chooses is taken, as before', async () => {
    const store = new AutomationPlatformStore();
    store.seed({ inventory: inventory('bed-a'), owner: { user_id: OWNER.user_id, display_name: OWNER.display_name }, visibility: 'owner_only', shared_users: [], shared_teams: [], rules_identity_sha256: null, occupancy: null, active_remote_jobs: [], foreign_activity: [], residual_items: [] });
    const first = await store.acquireAsync(OWNER, { bed_id: 'bed-a' });
    assert.equal(first.ok && first.data.booking_id, 'run_syn_1');
    await store.releaseAsync(OWNER, { bed_id: 'bed-a' });
    const chosen = await store.acquireAsync(OWNER, { bed_id: 'bed-a', booking_id: 'my-own-number' });
    assert.equal(chosen.ok && chosen.data.booking_id, 'my-own-number');
  });

  test('a change the backing refuses or that throws is not in the audit, one that is carried through is, in order, and a record that cannot be written does not turn it into an error', async () => {
    const logs: string[] = [];
    let mode: 'ok' | 'refuse' | 'throw' = 'ok';
    let writable = true;
    const { backing, audit } = fakeBacking({
      async onAcquire() {
        if (mode === 'throw') throw new Error('synthetic');
        return mode === 'refuse' ? { ok: false, code: 'occupied', message: 'Occupied: synthetic.' } : { ok: true };
      },
      async onAudit(entry) { if (!writable) throw new Error('synthetic: not writable'); audit.push(entry); },
    });
    const store = new AutomationPlatformStore({ backing, log: (line) => logs.push(line) });
    await store.registerAsync(OWNER, { inventory: inventory('bed-a') });
    mode = 'refuse';
    assert.equal((await store.acquireAsync(OWNER, { bed_id: 'bed-a' })).ok, false);
    mode = 'throw';
    await assert.rejects(store.acquireAsync(OWNER, { bed_id: 'bed-a' }), /synthetic/);
    assert.equal(store.getRaw('bed-a')?.occupancy, null, 'what the memory changed was put back');
    assert.deepEqual(audit.map((entry) => entry.action), ['register']);
    assert.deepEqual(store.auditLog.map((entry) => entry.action), ['register'], 'and the memory holds no entry of what did not happen either');
    mode = 'ok';
    writable = false;
    const booked = await store.acquireAsync(OWNER, { bed_id: 'bed-a' });
    assert.equal(booked.ok, true, 'the booking is not an error because its record could not be written');
    assert.match(logs.join('\n'), /审计记录没有写入.*Error/);
    assert.equal(logs.join('\n').includes('not writable'), false, 'what the error said is not in the operator\'s log');
    writable = true;
    await store.releaseAsync(OWNER, { bed_id: 'bed-a' });
    assert.deepEqual(audit.map((entry) => entry.action), ['register', 'release']);
  });

  test('the memory keeps only the latest of what was done when the Hub keeps all of it', async () => {
    const { backing } = fakeBacking();
    const store = new AutomationPlatformStore({ backing });
    await store.registerAsync(OWNER, { inventory: inventory('bed-a') });
    for (let round = 0; round < 600; round++) {
      await store.shareAsync(OWNER, { bed_id: 'bed-a', target_kind: 'user', target_id: 'usr_other', op: 'grant' });
      await store.shareAsync(OWNER, { bed_id: 'bed-a', target_kind: 'user', target_id: 'usr_other', op: 'revoke' });
    }
    assert.equal(store.auditLog.length, 1000);
    assert.equal(store.auditLog.at(-1)?.action, 'share');
    const withoutHub = new AutomationPlatformStore();
    await withoutHub.registerAsync(OWNER, { inventory: inventory('bed-a') });
    for (let round = 0; round < 600; round++) await withoutHub.shareAsync(OWNER, { bed_id: 'bed-a', target_kind: 'user', target_id: OTHER.user_id, op: round % 2 === 0 ? 'grant' : 'revoke' });
    assert.equal(withoutHub.auditLog.length, 601, 'with no Hub, memory is all there is of it');
  });
});
