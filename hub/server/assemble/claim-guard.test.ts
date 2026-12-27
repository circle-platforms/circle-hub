// The claim guard (hub/server/assemble/claim-guard.ts): a member cannot make the environment of an administrator's executor his by
// registering its name, and with it cannot assign the executor to anybody. A prefix an executor covers is claimed only by a member
// who may use it (it is given to him, to a team of his or to everyone), whether or not the executor was ever given to anybody and
// whether or not it is enabled; an administrator, a member who may use the executor and a member who claims a name no executor
// covers are not stopped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Database, createPool, type Principal } from '../../records/api.ts';
import { LeaseService } from '../../leases/api.ts';
import { ExecutorRegistry } from '../../dispatch/api.ts';
import { definition } from '../../dispatch/testing/definition.ts';
import { openTestRecords } from '../../testing/records.ts';
import { coveringExecutors, createClaimGuard, notGiven, unassignedOwners } from './claim-guard.ts';

async function world(t: import('node:test').TestContext) {
  const records = await openTestRecords();
  t.after(() => records.close());
  const db = new Database(createPool(records.database));
  t.after(() => db.end());
  const registry = new ExecutorRegistry(records);
  const leases = new LeaseService(db, { claimGuard: createClaimGuard({ records, executors: registry }) });
  const admin = (await records.principals.bootstrapAdmin('合成管理员')).user;
  const member = await records.principals.createUser(admin, '合成成员甲');
  const friend = await records.principals.createUser(admin, '合成成员乙');
  const stranger = await records.principals.createUser(admin, '合成成员丙');
  const team = await records.teams!.create(admin, '合成环境组');
  await records.teams!.add(admin, team.id, friend.id);
  // An environment the administrator registered: an executor whose resources are the devices of the environment.
  const executor = await registry.add(admin, { ...definition('http://127.0.0.1:1/mcp'), target: 'synthetic-bed', resources: ['bed/synthetic-bed/a', 'bed/synthetic-bed/b'] });
  const claim = (by: Principal, name: string) => leases.register({ prefix: `bed/${name}/`, declaredPrefix: 'bed/', owner: by.id, by: by.id, reason: '合成登记' });
  return { records, registry, leases, admin, member, friend, stranger, team, executor, claim };
}

test('a member who was not given the environment cannot register its name, and so cannot assign the executor to a friend', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.friend.id);
  const refused = await w.claim(w.member, 'synthetic-bed');
  assert.ok(!refused.ok && refused.code === 'LEASE_UNAVAILABLE');
  assert.equal(refused.message, notGiven('synthetic-bed').message);
  assert.deepEqual(await w.leases.registrations('bed/'), [], 'nothing was registered');
  assert.ok(!refused.message.includes(w.executor.id), 'the answer names no executor');
  // Without the registration the member owns no prefix: the rule that lets an owner assign an executor does not apply to him.
  await assert.rejects(w.records.authorizations.assignResource(w.member, w.executor.id, w.stranger.id), /只有管理员/);
  await assert.rejects(w.records.authorizations.assignResource(w.member, w.executor.id, w.member.id), /只有管理员/, 'nor to himself');
  assert.equal(await w.records.authorizations.isActive('resource_assign', w.stranger.id, w.executor.id), false);
  assert.equal(await w.records.authorizations.isActive('resource_assign', w.member.id, w.executor.id), false);
});

test('the name is covered by the target of an executor as well as by its resources, and a disabled executor covers it too', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.friend.id);
  const other = await w.registry.add(w.admin, { ...definition('http://127.0.0.1:2/mcp'), target: 'target-only', resources: ['bed/else/x'] });
  await w.records.authorizations.assignResource(w.admin, other.id, w.friend.id);
  await w.registry.disable(w.admin, other.id);
  const bindings = await w.registry.bindings();
  assert.deepEqual(coveringExecutors(bindings, 'bed/target-only/', 'bed/').map((b) => b.id), [other.id], 'by its target');
  assert.deepEqual(coveringExecutors(bindings, 'bed/else/', 'bed/').map((b) => b.id), [other.id], 'by a resource under the prefix');
  assert.deepEqual(coveringExecutors(bindings, 'bed/synthetic-bed/', 'bed/').map((b) => b.id), [w.executor.id]);
  assert.deepEqual(coveringExecutors(bindings, 'bed/free/', 'bed/'), []);
  const refused = await w.claim(w.member, 'target-only');
  assert.ok(!refused.ok);
  assert.ok(!(await w.claim(w.member, 'else')).ok, 'by a resource under the prefix');
  assert.ok(!(await w.claim(w.member, 'synthetic-bed')).ok);
});

test('a member who was given the executor may claim the environment: by himself, by his team, or by everyone', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.member.id);
  assert.ok((await w.claim(w.member, 'synthetic-bed')).ok, 'given to him');
  const second = await world(t);
  await second.records.authorizations.assignResource(second.admin, second.executor.id, second.team.id);
  assert.ok((await second.claim(second.friend, 'synthetic-bed')).ok, 'given to his team');
  assert.ok(!(await second.claim(second.stranger, 'synthetic-bed')).ok, 'a member of no such team is stopped (and the name is taken)');
  const third = await world(t);
  await third.records.authorizations.assignResource(third.admin, third.executor.id, '*');
  assert.ok((await third.claim(third.stranger, 'synthetic-bed')).ok, 'given to everyone');
});

test('an executor an administrator registered and gave to nobody is not claimed by the first member who registers its name', async (t) => {
  const w = await world(t);
  assert.equal((await w.records.authorizations.history({ permission: 'resource_assign', object: w.executor.id, limit: 1, cursor: null })).items.length, 0, 'nobody was ever given it');
  for (const who of [w.member, w.stranger]) {
    const refused = await w.claim(who, 'synthetic-bed');
    assert.ok(!refused.ok && refused.code === 'LEASE_UNAVAILABLE');
    assert.equal(refused.message, notGiven('synthetic-bed').message);
    assert.ok(!refused.message.includes(w.executor.id), 'the answer names no executor');
  }
  assert.deepEqual(await w.leases.registrations('bed/'), [], 'nothing was registered');
  // Without the registration he owns no prefix: the rule that lets an owner assign an executor does not reach him.
  await assert.rejects(w.records.authorizations.assignResource(w.member, w.executor.id, w.stranger.id), /只有管理员/);
  assert.equal(await w.records.authorizations.isActive('resource_assign', w.stranger.id, w.executor.id), false);
  // A disabled executor covers its name just the same, whether or not anybody was given it.
  await w.registry.disable(w.admin, w.executor.id);
  assert.ok(!(await w.claim(w.member, 'synthetic-bed')).ok, 'a disabled executor nobody was given covers its name too');
  assert.deepEqual(await w.leases.registrations('bed/'), [], 'still nothing registered');
  // The administrator hands the name over himself (he is never stopped); the report names the owner who was not given the executor.
  const handed = await w.leases.register({ prefix: 'bed/synthetic-bed/', declaredPrefix: 'bed/', owner: w.member.id, by: w.admin.id, reason: '合成：管理员把这个环境名交给成员', admin: true });
  assert.ok(handed.ok);
  const directDb = new Database(createPool(w.records.database));
  t.after(() => directDb.end());
  const rows = await unassignedOwners(w.records, await w.registry.bindings(), await new LeaseService(directDb).registrations('bed/'));
  assert.deepEqual(rows, [{ prefix: 'bed/synthetic-bed/', owner: w.member.id, executors: [w.executor.id] }]);
});

test('taking every assignment back opens nothing: an executor is claimed only by one it is given to', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.friend.id);
  assert.ok(!(await w.claim(w.member, 'synthetic-bed')).ok);
  await w.records.authorizations.unassignResource(w.admin, w.executor.id, w.friend.id);
  assert.equal(await w.records.authorizations.isActive('resource_assign', w.friend.id, w.executor.id), false, 'nobody has it now');
  const after = await w.claim(w.member, 'synthetic-bed');
  assert.ok(!after.ok, 'an environment an administrator withdrew is not free for the first who asks');
  assert.match(after.message, /是管理员登记的，没有分配给你/);
  assert.ok(!(await w.claim(w.friend, 'synthetic-bed')).ok, 'nor for the one it was taken from');
  // The administrator gives it to him: then he may claim it.
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.member.id);
  assert.ok((await w.claim(w.member, 'synthetic-bed')).ok);
});

test('the owner who was given the executor may assign it on, which is the design the guard keeps', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.member.id);
  assert.ok((await w.claim(w.member, 'synthetic-bed')).ok);
  await w.records.authorizations.assignResource(w.member, w.executor.id, w.friend.id);
  assert.equal(await w.records.authorizations.isActive('resource_assign', w.friend.id, w.executor.id), true);
});

test('the binding flow keeps working: a member registers a new name, the executor the Hub makes for it is given to him, and registering the same environment again passes', async (t) => {
  const w = await world(t);
  assert.ok((await w.claim(w.member, 'fresh-bed')).ok, 'no executor covers a new name: he registers it');
  // The Hub then makes the executor of that environment (the first enabled administrator's act, hub/server/assemble/environments.ts) and
  // gives it to the member who registered it, who owns its prefix.
  const made = await w.registry.add(w.admin, { ...definition('http://127.0.0.1:3/mcp'), target: 'fresh-bed', resources: ['bed/fresh-bed/a', 'bed/fresh-bed/b'] });
  await w.records.authorizations.assignResource(w.member, made.id, w.member.id);
  const guard = createClaimGuard({ records: w.records, executors: w.registry });
  const again = { prefix: 'bed/fresh-bed/', declaredPrefix: 'bed/' };
  assert.equal(await guard({ ...again, owner: w.member.id, by: w.member.id }), null, 'he may use the executor, so claiming the name again passes');
  assert.deepEqual(await guard({ ...again, owner: w.friend.id, by: w.friend.id }), notGiven('fresh-bed'), 'a colleague who was not given it is stopped');
  const colleague = await w.claim(w.friend, 'fresh-bed');
  assert.ok(!colleague.ok);
  assert.equal(colleague.message, notGiven('fresh-bed').message);
  assert.deepEqual((await w.leases.registrations('bed/')).map((row) => [row.prefix, row.owner]), [['bed/fresh-bed/', w.member.id]], 'the registration is still his alone');
  // Sharing is the assignment of the executor, which the owner makes: the colleague then may use it.
  await w.records.authorizations.assignResource(w.member, made.id, w.friend.id);
  assert.equal(await guard({ ...again, owner: w.friend.id, by: w.friend.id }), null);
});

test('an administrator is not stopped, and a name no executor covers is claimed as before', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.friend.id);
  assert.ok((await w.claim(w.admin, 'synthetic-bed')).ok, 'an administrator claims without being asked for an assignment');
  assert.ok((await w.claim(w.member, 'nobody-covers-this')).ok);
  assert.deepEqual((await w.leases.registrations('bed/')).map((row) => row.prefix), ['bed/nobody-covers-this/', 'bed/synthetic-bed/']);
});

test('a disabled or unknown account claims nothing', async (t) => {
  const w = await world(t);
  await w.records.principals.setDisabled(w.admin, w.stranger.id, true);
  const guard = createClaimGuard({ records: w.records, executors: w.registry });
  assert.match((await guard({ prefix: 'bed/free/', declaredPrefix: 'bed/', owner: w.stranger.id, by: w.stranger.id }))?.message ?? '', /不能登记环境/);
  assert.match((await guard({ prefix: 'bed/free/', declaredPrefix: 'bed/', owner: 'usr_0123456789abcdefghjkmnpqrs', by: 'usr_0123456789abcdefghjkmnpqrs' }))?.message ?? '', /不能登记环境/);
});

test('the administrator report lists the owners who were never given the executor that covers their prefix, and no one else', async (t) => {
  const w = await world(t);
  // Claims made before the guard existed, or by an administrator for a member: registrations without an assignment.
  const directDb = new Database(createPool(w.records.database));
  t.after(() => directDb.end());
  const direct = new LeaseService(directDb);
  assert.ok((await direct.register({ prefix: 'bed/synthetic-bed/', declaredPrefix: 'bed/', owner: w.member.id, by: w.member.id, reason: '合成早先的登记' })).ok);
  assert.ok((await direct.register({ prefix: 'bed/free-one/', declaredPrefix: 'bed/', owner: w.stranger.id, by: w.stranger.id, reason: '合成登记' })).ok);
  const bindings = await w.registry.bindings();
  const rows = await unassignedOwners(w.records, bindings, await direct.registrations('bed/'));
  assert.deepEqual(rows, [{ prefix: 'bed/synthetic-bed/', owner: w.member.id, executors: [w.executor.id] }], 'only the owner of a covered prefix who may not use the executor');
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.member.id);
  assert.deepEqual(await unassignedOwners(w.records, await w.registry.bindings(), await direct.registrations('bed/')), [], 'after the assignment nothing is reported');
});
