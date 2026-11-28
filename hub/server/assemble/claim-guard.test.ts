// The claim guard (hub/server/assemble/claim-guard.ts): a member who was not given the environment of an administrator's executor
// that the administrator gave to others cannot make it his by registering its name, and with it cannot assign the executor to
// anybody; an administrator, a member who was given the executor (by himself, by his team or by everyone), a member who claims the
// name of an executor nobody was given yet (the environment is still being onboarded) and a member who claims a name no executor
// covers are not stopped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Database, createPool, type Principal } from '../../records/api.ts';
import { LeaseService } from '../../leases/api.ts';
import { ExecutorRegistry } from '../../dispatch/api.ts';
import { definition } from '../../dispatch/testing/definition.ts';
import { openTestRecords } from '../../testing/records.ts';
import { coveringExecutors, createClaimGuard, isGiven, notGivenSentence, unassignedOwners, everGiven } from './claim-guard.ts';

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
  assert.equal(refused.message, notGivenSentence('synthetic-bed'));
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

test('an executor an administrator gave to nobody is an environment still being onboarded: its first claimant is its owner, as the page says', async (t) => {
  const w = await world(t);
  assert.ok((await w.claim(w.member, 'synthetic-bed')).ok, 'the member who set it up registers it to his name');
  const second = await w.claim(w.stranger, 'synthetic-bed');
  assert.ok(!second.ok);
  assert.match(second.message, /已经有主人/, 'the second claimant meets the registration, not the guard');
  // The administrator who gave it to somebody afterwards does not take the registration away; the report names it.
  const directDb = new Database(createPool(w.records.database));
  t.after(() => directDb.end());
  const rows = await unassignedOwners(w.records, await w.registry.bindings(), await new LeaseService(directDb).registrations('bed/'));
  assert.deepEqual(rows, [{ prefix: 'bed/synthetic-bed/', owner: w.member.id, executors: [w.executor.id] }]);
});

test('taking every assignment back opens nothing: an executor that was given to somebody once is claimed only by one it is given to', async (t) => {
  const w = await world(t);
  await w.records.authorizations.assignResource(w.admin, w.executor.id, w.friend.id);
  assert.ok(!(await w.claim(w.member, 'synthetic-bed')).ok);
  await w.records.authorizations.unassignResource(w.admin, w.executor.id, w.friend.id);
  assert.equal(await isGiven(w.records, w.executor.id), false, 'nobody has it now');
  assert.equal(await everGiven(w.records, w.executor.id), true, 'and it was given once');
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
  assert.match(String(await guard({ prefix: 'bed/free/', declaredPrefix: 'bed/', owner: w.stranger.id, by: w.stranger.id })), /不能登记环境/);
  assert.match(String(await guard({ prefix: 'bed/free/', declaredPrefix: 'bed/', owner: 'usr_0123456789abcdefghjkmnpqrs', by: 'usr_0123456789abcdefghjkmnpqrs' })), /不能登记环境/);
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
