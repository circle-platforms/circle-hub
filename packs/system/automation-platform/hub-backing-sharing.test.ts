// Sharing an environment through the Hub backing (D06 R[8], decision 3 and the page of step 14): a colleague or a team is named by name as well
// as by number, a name that is nobody's is never answered as granted, a name that is a member and a team is not guessed between, and the
// environments the Hub knows through executors that nobody registered here are listed for the members they are given to.
// The runs and the executors are the scripted ones (scripted-booking.ts); the assignment itself is tests/acceptance/65.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { LeaseService } from '../../../hub/leases/api.ts';
import { Database, createPool, type Principal } from '../../../hub/records/api.ts';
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
    { name: 'client0', role: 'client', management_ip: '192.0.2.80', interfaces: ['192.0.2.80/26'], dispatch_target: false, health: 'healthy' },
  ],
  capabilities: { labels: {}, licenses: [] },
  reserved_ips: [],
});

async function world(t: { after(fn: () => unknown): void }) {
  const records = await openTestRecords({ postgres });
  t.after(() => records.close());
  const db = new Database(createPool(records.database, 2));
  t.after(() => db.end());
  const leases = new LeaseService(db, { records: records.store });
  const adminUser = (await records.principals.bootstrapAdmin('合成管理员')).user;
  const admin: Principal = { id: adminUser.id, name: adminUser.name, role: adminUser.role };
  const make = async (name: string) => records.principals.createUser(admin, name, 'user');
  const [owner, friend, outsider] = [await make('合成成员甲'), await make('合成成员乙'), await make('合成成员丙')];
  const scripted = scriptedBooking(leases);
  const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, runs: scripted.runs, environments: scripted.environments }) });
  await store.init();
  const caller = (user: { id: string; name: string }, isAdmin = false): CallerIdentity => ({ user_id: user.id, display_name: user.name, teams: [], is_admin: isAdmin });
  assert.ok((await store.registerAsync(caller(owner), { inventory: inventory('bed-x') })).ok);
  const sees = async (user: { id: string; name: string }) => (await store.refresh(), store.list(caller(user)).map((bed) => bed.bed_id));
  return { records, store, scripted, admin, owner, friend, outsider, caller, sees };
}

test('a colleague is named by his name or by his number, and both give him the environment', async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.sees(w.friend), []);
  const byName = await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_kind: 'user', target_id: w.friend.name, op: 'grant' });
  assert.ok(byName.ok, byName.text);
  assert.match(byName.text, new RegExp('bed-x is shared with the user “' + w.friend.name + '”'));
  assert.deepEqual(await w.sees(w.friend), ['bed-x']);
  assert.deepEqual(await w.sees(w.outsider), []);
  assert.ok((await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_kind: 'user', target_id: w.friend.name, op: 'revoke' })).ok);
  assert.deepEqual(await w.sees(w.friend), []);
  assert.ok((await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_kind: 'user', target_id: w.friend.id, op: 'grant' })).ok);
  assert.deepEqual(await w.sees(w.friend), ['bed-x']);
});

test('the kind may be left out: the name finds whoever it is', async (t) => {
  const w = await world(t);
  const told = await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_id: w.friend.name, op: 'grant' });
  assert.ok(told.ok, told.text);
  assert.deepEqual(await w.sees(w.friend), ['bed-x']);
});

test('a name that is nobody\'s is refused as not existing and nothing is granted', async (t) => {
  const w = await world(t);
  for (const kind of ['user', 'team', undefined] as const) {
    const told = await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', ...(kind === undefined ? {} : { target_kind: kind }), target_id: '没有这个人', op: 'grant' });
    assert.ok(!told.ok, String(kind));
    assert.equal(told.code, 'not_found');
    assert.match(told.text, /^Not found: There is no .* called “没有这个人”/);
    assert.match(told.text, /shared with nobody/);
  }
  assert.deepEqual(w.store.getRaw('bed-x')?.shared_users, []);
  assert.deepEqual(w.store.getRaw('bed-x')?.shared_teams, []);
});

test('a team is named by its name, and only its members see the environment', async (t) => {
  const w = await world(t);
  const team = await w.records.teams.create(w.admin, '合成团队');
  await w.records.teams.add(w.admin, team.id, w.friend.id);
  const told = await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_kind: 'team', target_id: '合成团队', op: 'grant' });
  assert.ok(told.ok, told.text);
  assert.match(told.text, /bed-x is shared with the team “合成团队”/);
  // The member sees what his team was given: his identity carries his teams, as the Hub's own resolution of the token gives them.
  await w.store.refresh();
  assert.deepEqual(w.store.list({ ...w.caller(w.friend), teams: [team.id] }).map((bed) => bed.bed_id), ['bed-x']);
  assert.deepEqual(w.store.list({ ...w.caller(w.outsider), teams: [] }).map((bed) => bed.bed_id), []);
});

test('a name that is both a member and a team asks which; saying which settles it; a kind with only the other kind says so', async (t) => {
  const w = await world(t);
  const same = await w.records.principals.createUser(w.admin, '甲乙同名', 'user');
  await w.records.teams.create(w.admin, '甲乙同名');
  const asked = await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_id: '甲乙同名', op: 'grant' });
  assert.ok(!asked.ok);
  assert.equal(asked.code, 'invalid_parameters');
  assert.match(asked.text, /is the name of a user and of a team/);
  assert.match(asked.text, /target_kind/);
  assert.deepEqual(w.store.getRaw('bed-x')?.shared_users, []);
  assert.ok((await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_kind: 'user', target_id: '甲乙同名', op: 'grant' })).ok);
  assert.deepEqual(w.store.getRaw('bed-x')?.shared_users, [same.id]);
  const onlyATeam = await w.records.teams.create(w.admin, '只有团队');
  const hint = await w.store.shareAsync(w.caller(w.owner), { bed_id: 'bed-x', target_kind: 'user', target_id: '只有团队', op: 'grant' });
  assert.ok(!hint.ok);
  assert.match(hint.text, /There is no user called “只有团队”/);
  assert.match(hint.text, /A team has this name/);
  assert.ok(onlyATeam.id.startsWith('tm_'));
});

test('who may change a share is settled before anybody\'s name is looked up', async (t) => {
  const w = await world(t);
  const told = await w.store.shareAsync(w.caller(w.outsider), { bed_id: 'bed-x', target_kind: 'user', target_id: w.friend.name, op: 'grant' });
  assert.ok(!told.ok);
  assert.equal(told.code, 'permission_denied');
  const unknownName = await w.store.shareAsync(w.caller(w.outsider), { bed_id: 'bed-x', target_kind: 'user', target_id: '没有这个人', op: 'grant' });
  assert.equal(unknownName.ok === false && unknownName.code, 'permission_denied', 'he is not told whether the name is anybody\'s');
  assert.ok((await w.store.shareAsync(w.caller(w.admin, true), { bed_id: 'bed-x', target_kind: 'user', target_id: w.friend.name, op: 'grant' })).ok, 'an administrator may');
});

test('an environment the Hub knows through executors, given to a member, is in his list and in nobody else\'s; it is nobody\'s registration here', async (t) => {
  const w = await world(t);
  w.scripted.known.push({
    environment: 'declared-bed',
    executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }],
    owner: null,
    document: 'bed-topology',
    devices: [{ name: 'lb0', type: 'load-balancer', addresses: ['192.0.2.30/26'], build: 'Rel_X_1' }, { name: 'client0', type: 'client', addresses: ['192.0.2.31/26'], build: null }],
    assigned: { users: [w.friend.id], teams: [], everyone: false },
  });
  assert.deepEqual(await w.sees(w.friend), ['declared-bed']);
  assert.deepEqual(await w.sees(w.outsider), []);
  assert.deepEqual(await w.sees(w.owner), ['bed-x'], 'a member sees his own registrations and what he was given, not what was given to others');
  const listed = w.store.list(w.caller(w.friend))[0]!;
  assert.deepEqual([listed.owner, listed.ips, listed.installed_builds], ['an administrator', ['192.0.2.30', '192.0.2.31'], ['Rel_X_1']]);
  assert.deepEqual((await w.store.refresh(), w.store.list(w.caller(w.admin, true)).map((bed) => bed.bed_id)), ['bed-x', 'declared-bed'], 'an administrator sees all');
  // It goes away from the list when the Hub does not know it any more.
  w.scripted.known.length = 0;
  assert.deepEqual(await w.sees(w.friend), []);
});

test('given to everybody, an environment the Hub knows is in everybody\'s list', async (t) => {
  const w = await world(t);
  w.scripted.known.push({ environment: 'for-everyone', executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [], teams: [], everyone: true } });
  assert.deepEqual(await w.sees(w.outsider), ['for-everyone']);
});
