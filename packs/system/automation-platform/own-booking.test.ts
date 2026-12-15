// A member who already holds an environment is handed that booking back (and not refused as if it were somebody else's), and what a
// member is told of the holder of an environment is what his assignment lets him know: the store without a Hub behind it. The member's
// side over a real Hub is component.test.ts; this file is the rule itself, with a clock the test moves. Everything is synthetic: names are
// invented and addresses are from 192.0.2.0/24.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { labelOf } from '../../../contracts/generated/vocabulary.ts';
import { localMinute } from './occupancy-text.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, CallerIdentity, StoredBedRecord } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '成员甲', teams: [], is_admin: false };
const HOLDER: CallerIdentity = { user_id: 'usr_holder', display_name: '成员乙', teams: [], is_admin: false };
const COLLEAGUE: CallerIdentity = { user_id: 'usr_colleague', display_name: '成员丙', teams: ['tm_net'], is_admin: false };
const OUTSIDER: CallerIdentity = { user_id: 'usr_outsider', display_name: '成员丁', teams: [], is_admin: false };
const ADMIN: CallerIdentity = { user_id: 'usr_admin', display_name: '管理员', teams: [], is_admin: true };

function inventory(bed: string): AutomationBedInventory {
  return {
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
  };
}

/**
 * A store with a clock the test moves (built from local time, so that the minute the text writes does not depend on the zone the test
 * runs in), and three environments of the owner: bed-a is shared with the holder and the colleague, bed-b only with the colleague's
 * team, bed-c with nobody.
 */
function scene() {
  let now = new Date(2026, 10, 29, 16, 0, 0).getTime();
  const store = new AutomationPlatformStore({ now: () => new Date(now) });
  for (const bed of ['bed-a', 'bed-b', 'bed-c']) assert.equal(store.register(OWNER, { inventory: inventory(bed) }).ok, true);
  for (const member of [HOLDER, COLLEAGUE]) assert.equal(store.share(OWNER, { bed_id: 'bed-a', target_kind: 'user', target_id: member.user_id, op: 'grant' }).ok, true);
  assert.equal(store.share(OWNER, { bed_id: 'bed-b', target_kind: 'team', target_id: 'tm_net', op: 'grant' }).ok, true);
  return { store, advance: (minutes: number) => void (now += minutes * 60_000) };
}

/** The line of a listing that names an environment. */
const lineOf = (text: string, bed: string): string => text.split('\n').find((line) => line.startsWith(bed + '：')) ?? '';

test('target builds cover every dispatch device, including for partial selection and an existing booking', async () => {
  const need = { target_build: 'Rel_SYN_1' };
  for (const [second, client, eligible] of [
    ['Rel_SYN_2', 'Rel_SYN_1', false],
    [undefined, 'Rel_SYN_1', false],
    ['Rel_SYN_1', 'Other', true],
  ] as const) {
    const store = new AutomationPlatformStore();
    const bed = inventory('bed-a');
    bed.devices[1]!.installed_build = client;
    bed.devices.push({ ...bed.devices[0]!, name: 'dut1', management_ip: '192.0.2.22',
      interfaces: ['192.0.2.22/26'], installed_build: second });
    assert.ok(store.register(OWNER, { inventory: bed }).ok);
    const free = store.match(OWNER, need);
    assert.ok(free.ok);
    assert.equal(free.data.available_count, Number(eligible));
    assert.deepEqual((free.data.beds as Array<{ build_checks: unknown }>)[0]!.build_checks, [
      { device: 'dut0', installed_build: 'Rel_SYN_1', matched: true },
      { device: 'dut1', installed_build: second ?? null, matched: second ? eligible : null },
    ]);
    const booked = await store.acquireAsync(OWNER, { bed_id: bed.bed_id });
    assert.ok(booked.ok);
    const held = store.match(OWNER, need);
    assert.ok(held.ok);
    assert.deepEqual(held.data.own_bookings, [{ bed_id: bed.bed_id, booking_id: booked.data.booking_id,
      since: booked.data.since, eligible }]);
    const again = await store.acquireAsync(OWNER, { bed_id: bed.bed_id, need, allow_partial_cases: true });
    assert.equal(again.ok, eligible);
    const stillHeld = await store.acquireAsync(OWNER, { bed_id: bed.bed_id });
    assert.ok(stillHeld.ok);
    assert.equal(stillHeld.data.booking_id, booked.data.booking_id);
  }
});

describe('a member who holds the environment and asks for it again is handed his booking back', () => {
  test('the same booking, said to be his own, with nothing taken and nothing done again; a booking that is new does not say it', async () => {
    const { store, advance } = scene();
    const first = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(first.ok, first.text);
    assert.equal(first.data.already_held, undefined, 'a booking that was just made is not one that was already there');
    const booking = String(first.data.booking_id);
    advance(90);
    const again = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(again.ok, again.text);
    assert.equal(again.data.booking_id, booking);
    assert.equal(again.data.already_held, true);
    assert.equal(again.data.holder, '成员乙');
    assert.equal(again.text, '当前账户已经预订着环境 bed-a（预订号 ' + booking + '，自 ' + localMinute(String(first.data.since)) + ' 起）：这次沿用这一份，没有再订。');
    assert.doesNotMatch(again.text, /已被占用|force_release/);
    assert.equal(store.getRaw('bed-a')?.occupancy?.booking_id, booking, 'still the same booking');
    assert.equal(store.getRaw('bed-a')?.occupancy?.since, first.data.since, 'and the time he took it is not moved');
    assert.deepEqual(store.auditLog.filter((entry) => entry.action === 'acquire').map((entry) => entry.detail.booking_id), [booking], 'one booking was made, and asking again is not another');
  });

  test('somebody else is still refused, told who holds it, and is never given the booking number', async () => {
    const { store } = scene();
    const first = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(first.ok, first.text);
    const booking = String(first.data.booking_id);
    for (const other of [OWNER, COLLEAGUE]) {
      const refused = await store.acquireAsync(other, { bed_id: 'bed-a' });
      assert.equal(refused.ok, false, other.display_name);
      assert.equal(refused.ok ? '' : refused.code, 'occupied');
      assert.match(refused.text, /成员乙/);
      assert.equal(refused.text.includes(booking), false, 'the number of a booking is for its holder');
      assert.equal(JSON.stringify(refused.ok ? {} : refused.data).includes(booking), false);
    }
    assert.equal(store.getRaw('bed-a')?.occupancy?.holder_display, '成员乙');
  });

  test('after he let it go a request books it again, under a number of its own', async () => {
    const { store } = scene();
    const first = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(first.ok, first.text);
    assert.equal((await store.releaseAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    const next = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(next.ok, next.text);
    assert.notEqual(next.data.booking_id, first.data.booking_id);
    assert.equal(next.data.already_held, undefined);
  });

  test('a number he writes is his booking\'s or nothing: another one is refused as a wrong parameter and the booking stays', async () => {
    const { store } = scene();
    const first = await store.acquireAsync(HOLDER, { bed_id: 'bed-a', booking_id: 'run_chosen_1' });
    assert.ok(first.ok, first.text);
    const same = await store.acquireAsync(HOLDER, { bed_id: 'bed-a', booking_id: 'run_chosen_1' });
    assert.ok(same.ok, same.text);
    assert.equal(same.data.booking_id, 'run_chosen_1');
    const other = await store.acquireAsync(HOLDER, { bed_id: 'bed-a', booking_id: 'run_chosen_2' });
    assert.equal(other.ok, false);
    assert.equal(other.ok ? '' : other.code, 'invalid_parameters');
    assert.match(other.text, /^参数无效：/);
    assert.ok(other.text.includes('run_chosen_1'), 'it says which booking he holds');
    assert.equal(store.getRaw('bed-a')?.occupancy?.booking_id, 'run_chosen_1');
  });

  test('what he asks for is still checked against the environment: one that does not fit is refused saying that his booking was not touched, and one that fits comes back with the cases it can compile', async () => {
    const { store } = scene();
    const first = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(first.ok, first.text);
    const booking = String(first.data.booking_id);
    const gap = await store.acquireAsync(HOLDER, { bed_id: 'bed-a', need: { devices: { dut: 3 } } });
    assert.equal(gap.ok, false);
    assert.equal(gap.ok ? '' : gap.code, 'invalid_parameters');
    assert.match(gap.text, /能力不足/);
    assert.match(gap.text, new RegExp('仍预订着它（预订号 ' + booking + '）'));
    assert.doesNotMatch(gap.text, /未占用环境/, 'he does hold it: the refusal does not say that nothing is held');
    assert.equal(gap.ok ? undefined : gap.data?.booking_id, booking);
    assert.equal(store.getRaw('bed-a')?.occupancy?.booking_id, booking, 'the booking was not touched');
    const cases = [
      { autoid: 'TC-1', devices: { dut: 1 }, licenses: [], labels: {} },
      { autoid: 'TC-2', devices: { dut: 3 }, licenses: [], labels: {} },
    ];
    const partial = await store.acquireAsync(HOLDER, { bed_id: 'bed-a', case_requirements: cases, allow_partial_cases: true });
    assert.ok(partial.ok, partial.text);
    assert.equal(partial.data.booking_id, booking);
    assert.deepEqual([partial.data.compileable_autoids, partial.data.blocked_autoids], [['TC-1'], ['TC-2']]);
    const fits = await store.acquireAsync(HOLDER, { bed_id: 'bed-a', need: { devices: { dut: 1, client: 1 }, target_build: 'Rel_SYN_1' } });
    assert.ok(fits.ok, fits.text);
    assert.equal(fits.data.booking_id, booking);
  });

  test('an administrator who holds it is handed his booking back as well; one who does not hold it is refused like anybody else', async () => {
    const { store } = scene();
    const taken = await store.acquireAsync(ADMIN, { bed_id: 'bed-c' });
    assert.ok(taken.ok, taken.text);
    const again = await store.acquireAsync(ADMIN, { bed_id: 'bed-c' });
    assert.ok(again.ok, again.text);
    assert.equal(again.data.booking_id, taken.data.booking_id);
    const refused = await store.acquireAsync(OWNER, { bed_id: 'bed-c' });
    assert.equal(refused.ok, false);
    assert.equal(refused.ok ? '' : refused.code, 'occupied');
  });
});

describe('what a member sees of the booking in a list and in a match', () => {
  test('his own booking says so and carries its number in the list and in the match; another member\'s booking, in the same environment, does not', async () => {
    const { store } = scene();
    const taken = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(taken.ok, taken.text);
    const booking = String(taken.data.booking_id);
    const viewOf = (who: CallerIdentity) => {
      const answer = store.listAnswer(who);
      assert.ok(answer.ok);
      return answer.data.beds as Array<{ bed_id: string; occupancy: { holder: string; held_by_caller?: boolean; booking_id?: string } | null }>;
    };
    const mine = viewOf(HOLDER)[0]!.occupancy!;
    assert.deepEqual([mine.holder, mine.held_by_caller, mine.booking_id], ['成员乙', true, booking]);
    for (const other of [OWNER, COLLEAGUE]) {
      const seen = viewOf(other).find((bed) => bed.bed_id === 'bed-a')!.occupancy!;
      assert.deepEqual([seen.holder, seen.held_by_caller, seen.booking_id], ['成员乙', false, undefined], other.display_name);
      assert.equal(JSON.stringify(viewOf(other)).includes(booking), false, 'the number is not in what he is shown');
      const matched = store.match(other);
      assert.ok(matched.ok, matched.text);
      assert.deepEqual(matched.data.own_bookings, []);
      assert.equal(JSON.stringify(matched.data).includes(booking) || matched.text.includes(booking), false);
    }
  });

  test('the plain list, which the read route of an instance of its own answers with, gives no more than it always did: no marker and no number', async () => {
    const { store } = scene();
    assert.ok((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok);
    const plain = store.list(HOLDER)[0]!.occupancy!;
    assert.deepEqual(Object.keys(plain).sort(), ['duration_seconds', 'holder', 'since']);
  });

  test('a match hands the booking back: in own_bookings with its number and whether it fits, and in the text, saying it can be used instead of booking another', async () => {
    const { store } = scene();
    const taken = await store.acquireAsync(HOLDER, { bed_id: 'bed-a' });
    assert.ok(taken.ok, taken.text);
    const booking = String(taken.data.booking_id);
    const since = String(taken.data.since);
    const fits = store.match(HOLDER, { devices: { dut: 1 } });
    assert.ok(fits.ok, fits.text);
    assert.deepEqual(fits.data.own_bookings, [{ bed_id: 'bed-a', booking_id: booking, since, eligible: true }]);
    assert.match(fits.text, new RegExp('当前账户已预订着：bed-a（预订号 ' + booking + '，自 ' + localMinute(since) + ' 起，能力符合，直接沿用这份预订，不用再订）'));
    assert.equal(fits.data.available_count, 0, 'the count of what is free is what it was: his own booking is not free');
    const misfit = store.match(HOLDER, { devices: { dut: 3 } });
    assert.ok(misfit.ok, misfit.text);
    assert.deepEqual(misfit.data.own_bookings, [{ bed_id: 'bed-a', booking_id: booking, since, eligible: false }]);
    assert.match(misfit.text, new RegExp('bed-a（预订号 ' + booking + '，自 .* 起，但能力不符合这次的需求）'));
    assert.doesNotMatch(misfit.text, /直接沿用/);
  });

  test('a match of a member who holds nothing says nothing of bookings; when nothing is free the occupied environments are told by who holds them and since when, as local time', async () => {
    const { store, advance } = scene();
    assert.ok((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok);
    assert.ok((await store.acquireAsync(OWNER, { bed_id: 'bed-b' })).ok);
    advance(135);
    const seen = store.match(COLLEAGUE);
    assert.ok(seen.ok, seen.text);
    assert.deepEqual(seen.data.own_bookings, []);
    assert.doesNotMatch(seen.text, /已预订着/);
    const since = '2026-11-29 16:00';
    assert.match(seen.text, new RegExp('占用明细（无排队）：bed-a 由 成员乙 自 ' + since + ' 起占用（已持续 8100 秒）；bed-b 由 成员甲 自 ' + since + ' 起占用（已持续 8100 秒）'));
    assert.doesNotMatch(seen.text, /T\d\d:\d\d:\d\d/, 'no instant in UTC with milliseconds');
  });
});

describe('the text of the list names each environment with its state, who holds it and since when', () => {
  const AVAILABLE = labelOf('environment_state', 'available');
  const IN_USE = labelOf('environment_state', 'in_use');

  test('one line each, in the words of the environment states; his own booking is said to be his own and the others are named', async () => {
    const { store, advance } = scene();
    assert.ok((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok);
    advance(75);
    const other = store.listAnswer(COLLEAGUE);
    assert.ok(other.ok);
    assert.equal(other.data.count, 2, 'bed-a is his by a share, bed-b by his team; bed-c is nobody\'s but the owner\'s');
    assert.equal(other.text.split('\n')[0], '当前账户能用的测试环境共 2 套：');
    assert.equal(lineOf(other.text, 'bed-a'), 'bed-a：' + IN_USE + '，由 成员乙 占用，自 2026-11-29 16:00 起');
    assert.equal(lineOf(other.text, 'bed-b'), 'bed-b：' + AVAILABLE + '，现在没有人占用');
    const own = store.listAnswer(HOLDER);
    assert.ok(own.ok);
    assert.equal(own.text, ['当前账户能用的测试环境共 1 套：', 'bed-a：' + IN_USE + '，是当前账户自己预订的，自 2026-11-29 16:00 起'].join('\n'));
    assert.doesNotMatch(own.text, /run_|usr_|192\.0\.2\./, 'no number and no address in the sentence: they are in the data');
    assert.equal(own.data.count, 1);
    assert.equal(Array.isArray(own.data.beds), true);
  });

  test('a member who may use none is told so, and told what to do', () => {
    const { store } = scene();
    const none = store.listAnswer(OUTSIDER);
    assert.ok(none.ok);
    assert.equal(none.data.count, 0);
    assert.match(none.text, /^当前账户现在没有能用的测试环境。/);
    assert.match(none.text, /登记/);
    assert.match(none.text, /分配/);
    assert.doesNotMatch(none.text, /bed-/);
  });
});

describe('the time is written as people read it', () => {
  test('local time to the minute, and a text that is not a time is left as it came', () => {
    assert.equal(localMinute(new Date(2026, 10, 30, 9, 5, 59).toISOString()), '2026-11-30 09:05');
    assert.equal(localMinute(new Date(2027, 0, 2, 23, 59, 0).toISOString()), '2027-01-02 23:59');
    assert.equal(localMinute('not a time'), 'not a time');
  });
});

describe('a member is told about the holder of an environment only as far as his assignment goes', () => {
  /** A held environment that the Hub knows through the executors of an administrator, given to the colleague. */
  function known(store: AutomationPlatformStore): void {
    const record: StoredBedRecord = {
      inventory: inventory('declared-bed'),
      owner: { user_id: '', display_name: '管理员' },
      visibility: 'shared',
      shared_users: [COLLEAGUE.user_id],
      shared_teams: [],
      rules_identity_sha256: null,
      occupancy: { holder_id: HOLDER.user_id, holder_display: '成员乙', since: new Date(2026, 10, 29, 16, 0, 0).toISOString(), booking_id: 'run_declared_1' },
      active_remote_jobs: [],
      foreign_activity: [],
      residual_items: [],
      known: { document: null },
    };
    store.seed(record);
  }
  const SINCE = /自 .* 起|已持续|\d{4}-\d{2}-\d{2}|T\d\d:\d\d/;

  test('a list and a match show what is assigned to him or his team, with who holds it and since when, and not a word of the others', async () => {
    const { store } = scene();
    assert.ok((await store.acquireAsync(OWNER, { bed_id: 'bed-a' })).ok);
    assert.ok((await store.acquireAsync(OWNER, { bed_id: 'bed-b' })).ok);
    assert.ok((await store.acquireAsync(OWNER, { bed_id: 'bed-c' })).ok);
    // The outsider has nothing: nothing is listed, and the match is refused without naming anything.
    assert.equal(store.listAnswer(OUTSIDER).text.includes('bed-'), false);
    const nothing = store.match(OUTSIDER);
    assert.equal(nothing.ok, false);
    assert.doesNotMatch(nothing.text, /bed-|成员甲/);
    // The colleague has bed-a (shared with him) and bed-b (shared with his team) and nothing of bed-c.
    const shown = store.listAnswer(COLLEAGUE);
    assert.ok(shown.ok);
    assert.deepEqual((shown.data.beds as Array<{ bed_id: string }>).map((bed) => bed.bed_id), ['bed-a', 'bed-b']);
    assert.match(lineOf(shown.text, 'bed-a'), /由 成员甲 占用，自 2026-11-29 16:00 起/);
    assert.equal(shown.text.includes('bed-c'), false);
    const matched = store.match(COLLEAGUE);
    assert.ok(matched.ok);
    assert.deepEqual((matched.data.occupied_beds as Array<{ bed_id: string }>).map((bed) => bed.bed_id), ['bed-a', 'bed-b']);
    assert.equal(JSON.stringify(matched.data).includes('bed-c') || matched.text.includes('bed-c'), false);
    // A team member sees the team's environment and no other.
    const teamOnly = store.listAnswer({ ...OUTSIDER, teams: ['tm_net'] });
    assert.ok(teamOnly.ok);
    assert.deepEqual((teamOnly.data.beds as Array<{ bed_id: string }>).map((bed) => bed.bed_id), ['bed-b']);
    // An administrator sees every one.
    const all = store.listAnswer(ADMIN);
    assert.ok(all.ok);
    assert.equal(all.data.count, 3);
  });

  test('somebody who may not use an environment that is held is told whose it is and who holds it, and not since when or for how long: a booking, a forced release and a registration alike', async () => {
    const { store, advance } = scene();
    assert.ok((await store.acquireAsync(OWNER, { bed_id: 'bed-c' })).ok);
    advance(600);
    const booking = await store.acquireAsync(OUTSIDER, { bed_id: 'bed-c' });
    const forcing = await store.forceReleaseAsync(OUTSIDER, { bed_id: 'bed-c', reason: '合成：同事要用', confirmed: true });
    const claiming = await store.registerAsync(OUTSIDER, { inventory: inventory('bed-c') });
    for (const [what, refused] of [['booking', booking], ['forced release', forcing], ['registration', claiming]] as const) {
      assert.equal(refused.ok, false, what);
      assert.equal(refused.ok ? '' : refused.code, 'permission_denied', what);
      assert.match(refused.text, /成员甲/, what + ': whose it is');
      assert.match(refused.text, /现在由 成员甲 占着/, what + ': who holds it');
      assert.doesNotMatch(refused.text, SINCE, what + ': not since when, not for how long');
      assert.equal(JSON.stringify(refused.ok ? {} : refused.data ?? {}).match(SINCE), null, what + ': nor in the data');
    }
    assert.equal(store.getRaw('bed-c')?.owner.display_name, '成员甲', 'and the registration took nothing over');
  });

  test('somebody the environment is shared with is told since when, as before', async () => {
    const { store } = scene();
    assert.ok((await store.acquireAsync(OWNER, { bed_id: 'bed-a' })).ok);
    const claiming = await store.registerAsync(COLLEAGUE, { inventory: inventory('bed-a') });
    assert.equal(claiming.ok, false);
    assert.equal(claiming.ok ? '' : claiming.code, 'permission_denied');
    assert.match(claiming.text, /已归属 成员甲（正由 成员甲 自 .* 起占用）/);
  });

  test('an environment the Hub knows through executors and somebody holds: the member it is not given to is told who holds it and nothing more; the member it is given to is told since when', async () => {
    const { store } = scene();
    known(store);
    const stranger = await store.registerAsync(OUTSIDER, { inventory: inventory('declared-bed') });
    assert.equal(stranger.ok, false);
    assert.equal(stranger.ok ? '' : stranger.code, 'permission_denied');
    assert.match(stranger.text, /^无权限：/);
    assert.match(stranger.text, /主人：管理员；现在由 成员乙 占着/);
    assert.doesNotMatch(stranger.text, SINCE);
    const given = await store.registerAsync(COLLEAGUE, { inventory: inventory('declared-bed') });
    assert.equal(given.ok, false);
    assert.equal(given.ok ? '' : given.code, 'occupied');
    assert.match(given.text, /成员乙 自 .* 起占用/);
  });
});
