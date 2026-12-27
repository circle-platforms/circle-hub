// Registering an environment through the Hub backing binds it to the verification program an administrator registered at the address the
// environment names, or says plainly why not (D06 R[8], decisions 1 and 8): the registration stands either way, the environment's copy of
// the program's runtime profile names the environment and only devices it has, and what the member reads says what is missing and who
// supplies it. The environments port is the scripted one (scripted-booking.ts); the real binding is hub/server/assemble/environments.test.ts.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { LeaseService } from '../../../hub/leases/api.ts';
import type { HostedEnvironments } from '../../../hub/ports.ts';
import { Database, createPool } from '../../../hub/records/api.ts';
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

const ENDPOINT = 'http://127.0.0.1:1/mcp';
const inventory = (bedId: string, endpoint = ENDPOINT, names = ['lb0', 'client0']): AutomationBedInventory => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bedId,
  jump_host: '192.0.2.250',
  gateway_endpoint: endpoint,
  devices: names.map((name, index) => ({ name, role: index === 0 ? 'load-balancer' : 'client', management_ip: `192.0.2.${10 + index}`, interfaces: [`192.0.2.${10 + index}/26`], dispatch_target: index === 0, health: 'healthy' as const })),
  capabilities: { labels: {}, licenses: [] },
  reserved_ips: [],
});
const PROFILE = { schema: 'runtime-profile@1', bed: 'program-bed', device_count: 2, seats: [{ object: 'seat-object', device: 'lb0', ordinal: 0 }], hosts: [{ object: 'host-object', method: 'run', device: 'client0' }], case_addresses: ['192.0.2.20-192.0.2.21'] };
const CONTRACT = Buffer.from(JSON.stringify({ schema: 'runner-contract@1' }));

async function world(t: { after(fn: () => unknown): void }) {
  const records = await openTestRecords({ postgres });
  t.after(() => records.close());
  const db = new Database(createPool(records.database, 2));
  t.after(() => db.end());
  const leases = new LeaseService(db, { records: records.store });
  const admin = (await records.principals.bootstrapAdmin('合成管理员')).user;
  const member = await records.principals.createUser({ id: admin.id, name: admin.name, role: admin.role }, '合成成员甲', 'user');
  const scripted = scriptedBooking(leases);
  scripted.programs.push({ id: 'exe_scripted_program', endpoint: ENDPOINT, documents: { contract: CONTRACT, profile: Buffer.from(JSON.stringify(PROFILE)) } });
  const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, runs: scripted.runs, environments: scripted.environments }) });
  await store.init();
  const owner: CallerIdentity = { user_id: member.id, display_name: member.name, teams: [], is_admin: false };
  return { store, scripted, owner };
}

test('an environment that names the address of a registered program is bound to it, with its own copy of the profile', async (t) => {
  const w = await world(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x') });
  assert.ok(registered.ok, registered.text);
  assert.match(registered.text, /bound to its verification program\. Test execution is possible\./);
  assert.deepEqual((registered.data as { on_device_verification: { bound: boolean } }).on_device_verification.bound, true);
  assert.equal(w.scripted.bound.length, 1);
  const bound = w.scripted.bound[0]!;
  assert.deepEqual([bound.environment, bound.program, bound.devices, bound.resources], ['bed-x', 'exe_scripted_program', ['lb0', 'client0'], ['bed/bed-x/lb0', 'bed/bed-x/client0']]);
  const { case_addresses: _others, ...rules } = PROFILE;
  assert.deepEqual(JSON.parse(Buffer.from(bound.documents.profile!).toString()), { ...rules, bed: 'bed-x' }, 'the profile names the environment, and has no address that is free in another one');
  assert.deepEqual(Buffer.from(bound.documents.contract!), CONTRACT, 'any other document is copied as it is');
});

test('an address no administrator registered leaves the environment registered and says what is missing and who can supply it', async (t) => {
  const w = await world(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', 'http://127.0.0.1:2/mcp') });
  assert.ok(registered.ok, registered.text);
  assert.match(registered.text, /^The environment bed-x is registered in the name of /);
  assert.match(registered.text, /The environment bed-x is registered\. No test execution on this environment yet\. No verification program is registered at http:\/\/127\.0\.0\.1:2\/mcp/);
  assert.match(registered.text, /administrator/);
  assert.equal((registered.data as { on_device_verification: { bound: boolean } }).on_device_verification.bound, false);
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')?.owner.user_id, w.owner.user_id, 'it is registered, and it is his');
});

test('a profile that names devices the environment lacks is not copied: the devices are named, the environment stays registered', async (t) => {
  const w = await world(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', ENDPOINT, ['lb0', 'other0']) });
  assert.ok(registered.ok, registered.text);
  assert.match(registered.text, /names devices that the environment bed-x does not have: client0/);
  assert.deepEqual(w.scripted.bound, []);
  assert.ok(w.store.getRaw('bed-x') !== null);
});

test('registering the same environment again binds it again, and it is still the registered environment', async (t) => {
  const w = await world(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x') })).ok);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x') })).ok);
  assert.equal(w.scripted.bound.length, 2, 'the Hub is asked each time; it is the Hub that makes it one executor');
});

// ---------------------------------------------------------------- the member installs the program himself (D06 R[9], decision 214)
//
// When no program is registered for the environment at all and the Hub holds a kit, the answer of the registration carries the command that
// installs one on the jump host, and the receipt of that installation is handed in with bed/program (the store's programAsync). The environments
// port is scripted again; what the real one checks before it registers a program is hub/server/assemble/environments.test.ts, and the tool as a
// model calls it is component.test.ts.

const ORIGIN = 'http://192.0.2.1:7420';
/** What the real port makes of a command: it carries quotes, a digest and a pipe, and the member copies it as it stands. */
const COMMAND = 'S="$(curl -fsSk \'' + ORIGIN + '/program-kits/' + 'k'.repeat(43) + '/bootstrap.sh\')" && [ "$(printf \'%s\' "$S" | sha256sum | cut -d" " -f1)" = \'' + 'd'.repeat(64) + '\' ] || { echo \'STOP: the install script was not fetched\'; false; } && bash -c "$S"';
const EXPIRES = '2026-12-02T01:00:00.000Z';
const RECEIVED = { endpoint: 'https://192.0.2.250:8443/mcp', certificate_sha256: 'c'.repeat(64) };
type Verification = { bound: boolean; said: string; install?: { command: string; expires_at: string } };

async function installingWorld(t: { after(fn: () => unknown): void }, options: { withoutAttach?: boolean } = {}) {
  const records = await openTestRecords({ postgres });
  t.after(() => records.close());
  const db = new Database(createPool(records.database, 2));
  t.after(() => db.end());
  const leases = new LeaseService(db, { records: records.store });
  const admin = (await records.principals.bootstrapAdmin('合成管理员')).user;
  const adminPrincipal = { id: admin.id, name: admin.name, role: admin.role };
  const caller = async (name: string): Promise<CallerIdentity> => {
    const user = await records.principals.createUser(adminPrincipal, name, 'user');
    return { user_id: user.id, display_name: user.name, teams: [], is_admin: false };
  };
  const owner = await caller('合成成员甲');
  const other = await caller('合成成员乙');
  const scripted = scriptedBooking(leases);
  const prepared: Array<Parameters<NonNullable<HostedEnvironments['prepareProgram']>>[0]> = [];
  const attached: Array<Parameters<NonNullable<HostedEnvironments['attachProgram']>>[0]> = [];
  const say: {
    prepare: HostedEnvironments['prepareProgram'];
    attach: HostedEnvironments['attachProgram'];
    /** What the Hub answers when asked to publish the inventory of the environment, or null: it publishes. */
    unpublishable: string | null;
    /** What the Hub answers when asked which program the environment means, or null: as the scripted Hub does. */
    program: Awaited<ReturnType<HostedEnvironments['program']>> | null;
  } = {
    prepare: async () => ({ ok: true, command: COMMAND, expires_at: EXPIRES, title: '合成验证程序' }),
    // As the Hub does once the program answers: it is registered at the address the receipt names.
    attach: async (input) => {
      scripted.programs.push({ id: 'exe_installed_program', endpoint: input.endpoint, documents: { contract: CONTRACT, profile: Buffer.from(JSON.stringify(PROFILE)) } });
      return { ok: true, endpoint: input.endpoint };
    },
    unpublishable: null,
    program: null,
  };
  const environments: HostedEnvironments = {
    ...scripted.environments,
    program: async (input) => say.program ?? scripted.environments.program(input),
    publishInventory: async (input) => (say.unpublishable === null ? scripted.environments.publishInventory(input) : { ok: false, message: say.unpublishable }),
    prepareProgram: async (input) => { prepared.push(input); return say.prepare!(input); },
    ...(options.withoutAttach === true ? {} : { attachProgram: async (input: Parameters<NonNullable<HostedEnvironments['attachProgram']>>[0]) => { attached.push(input); return say.attach!(input); } }),
  };
  const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records, leases, runs: scripted.runs, environments }) });
  await store.init();
  return { store, scripted, owner, other, administrator: { user_id: admin.id, display_name: admin.name, teams: [], is_admin: true } satisfies CallerIdentity, prepared, attached, say };
}

const verificationOf = (answer: { data?: unknown }): Verification => (answer.data as { on_device_verification: Verification }).on_device_verification;
const UNREGISTERED = 'http://127.0.0.1:2/mcp';
const RECEIPT = { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 };

test('where no program is registered for the environment and the Hub holds a kit, the registration carries the command, says where the receipt goes and asks nothing of an administrator', async (t) => {
  const w = await installingWorld(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, false);
  assert.deepEqual(verificationOf(registered).install, { command: COMMAND, expires_at: EXPIRES });
  assert.match(registered.text, /^The environment bed-x is registered in the name of /);
  assert.match(registered.text, /The environment bed-x is registered\. No test execution on it yet: its jump host has no verification program that the Hub knows\. The Hub has an installation kit \(“合成验证程序”\), and no administrator is needed/);
  assert.match(registered.text, /On the jump host 192\.0\.2\.250, run the command below with the account that runs the test framework\./);
  assert.match(registered.text, /The last line of its output starts with RECEIPT: pass that line unchanged to bed\/program as receipt\. The Hub checks it, registers the program and binds this environment\./);
  assert.match(registered.text, /When the command stops with STOP, correct what that line says and run it again\. The command is valid until \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\n/);
  assert.ok(registered.text.endsWith(':\n' + COMMAND), 'the command is the last line, to be copied as it stands');
  assert.doesNotMatch(registered.text, /An administrator registers it/);
  // What the Hub was asked: the member, the environment, its jump host, its devices as the inventory says them, and the address of the Hub.
  assert.deepEqual(w.prepared, [{
    owner: { id: w.owner.user_id, name: w.owner.display_name },
    environment: 'bed-x',
    host: '192.0.2.250',
    devices: [
      { name: 'lb0', type: 'load-balancer', addresses: ['192.0.2.10/26'], build: null },
      { name: 'client0', type: 'client', addresses: ['192.0.2.11/26'], build: null },
    ],
    origin: ORIGIN,
  }]);
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')?.owner.user_id, w.owner.user_id, 'it is registered, and it is his');
});

test('a device that reports its build is told to the Hub with it', async (t) => {
  const w = await installingWorld(t);
  const named = inventory('bed-x', UNREGISTERED);
  named.devices[0]!.installed_build = 'Rel_SYN_1';
  assert.ok((await w.store.registerAsync(w.owner, { inventory: named }, { origin: ORIGIN })).ok);
  assert.deepEqual(w.prepared[0]!.devices.map((device) => [device.name, device.build]), [['lb0', 'Rel_SYN_1'], ['client0', null]]);
});

test('without the address of the Hub no command is offered, the Hub is not asked for one, and the answer is the administrator\'s as it was', async (t) => {
  const w = await installingWorld(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, false);
  assert.equal(verificationOf(registered).install, undefined);
  assert.match(registered.text, /An administrator registers it/);
  assert.doesNotMatch(registered.text, /bed\/program/);
  assert.deepEqual(w.prepared, []);
});

test('when the Hub cannot offer an installation either, the member is told that too, after what the administrator would have to do', async (t) => {
  const w = await installingWorld(t);
  w.say.prepare = async () => ({ ok: false, said: 'The Hub has no installation kit. An administrator puts one on the Hub.' });
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, false);
  assert.equal(verificationOf(registered).install, undefined);
  assert.match(registered.text, /The environment bed-x is registered\. No test execution on this environment yet\. No verification program is registered at http:\/\/127\.0\.0\.1:2\/mcp\. An administrator registers it\./);
  assert.match(registered.text, / A user cannot install one either: The Hub has no installation kit\. An administrator puts one on the Hub\.$/);
  assert.doesNotMatch(registered.text, /RECEIPT/);
  assert.equal(w.prepared.length, 1);
});

test('only where no program is registered for the environment at all is an installation offered: a program that is there and cannot be bound is said as it is, and the Hub is not asked for a command', async (t) => {
  const w = await installingWorld(t);
  // A program is registered but is already bound to another environment: it is the administrator's to sort out, and nobody installs over it.
  const said = 'No test execution on this environment yet. This verification program is bound to another environment.';
  w.say.program = { ok: false, said };
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, false);
  assert.equal(verificationOf(registered).install, undefined);
  assert.ok(registered.text.endsWith('The environment bed-x is registered. ' + said), registered.text);
  assert.doesNotMatch(registered.text, /RECEIPT|bed\/program|A user cannot install/);
  assert.deepEqual(w.prepared, [], 'the Hub was not asked for a command');
  // The same program, said to be none at all: the command is offered.
  w.say.program = null;
  const none = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN });
  assert.deepEqual(verificationOf(none).install, { command: COMMAND, expires_at: EXPIRES });
  assert.equal(w.prepared.length, 1);
});

test('an address a program is registered at is bound as it always was, and no installation is asked for', async (t) => {
  const w = await installingWorld(t);
  w.scripted.programs.push({ id: 'exe_scripted_program', endpoint: ENDPOINT, documents: { contract: CONTRACT, profile: Buffer.from(JSON.stringify(PROFILE)) } });
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x') }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, true);
  assert.equal(verificationOf(registered).install, undefined);
  assert.deepEqual(w.prepared, []);
  assert.equal(w.scripted.bound.length, 1);
});

test('the receipt of an installation registers the program, binds the environment to it and keeps its address with the environment; registered again at that address, the environment is bound again and no command is offered, until the Hub holds other files of the kit than it was installed from', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  const done = await w.store.programAsync(w.owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(done.ok, done.text);
  assert.equal(done.text, 'The verification program of the environment bed-x is registered: the certificate on the jump host is the one in the receipt, and a call with the key made for the program succeeded. The environment is bound to it. Test execution is possible.');
  assert.deepEqual(done.data, { bed_id: 'bed-x', on_device_verification: { bound: true, said: done.text } });
  assert.deepEqual(w.attached, [{ owner: { id: w.owner.user_id, name: w.owner.display_name }, environment: 'bed-x', host: '192.0.2.250', endpoint: RECEIVED.endpoint, certificateSha256: RECEIVED.certificate_sha256 }]);
  // Bound to the program that was registered, with the devices of the environment and the profile that names the environment.
  assert.equal(w.scripted.bound.length, 1);
  const bound = w.scripted.bound[0]!;
  assert.deepEqual([bound.environment, bound.program, bound.devices, bound.resources], ['bed-x', 'exe_installed_program', ['lb0', 'client0'], ['bed/bed-x/lb0', 'bed/bed-x/client0']]);
  assert.equal(JSON.parse(Buffer.from(bound.documents.profile!).toString()).bed, 'bed-x');
  // The address is kept with the environment: what the store holds, and what a store started afterwards reads.
  assert.equal(w.store.getRaw('bed-x')!.inventory.gateway_endpoint, RECEIVED.endpoint);
  const asked = w.prepared.length;
  const again = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', w.store.getRaw('bed-x')!.inventory.gateway_endpoint) }, { origin: ORIGIN });
  assert.ok(again.ok, again.text);
  assert.equal(verificationOf(again).bound, true);
  assert.equal(verificationOf(again).install, undefined);
  assert.equal(w.prepared.length, asked, 'no new installation');
  assert.equal(w.scripted.bound.length, 2, 'the Hub is asked to bind each time; it is the Hub that makes it one executor');
  // The Hub holds other files of the kit by now than the program was installed from: the environment stays bound, and the answer
  // carries the command again, last, to be copied as it stands.
  const documents = { contract: CONTRACT, profile: Buffer.from(JSON.stringify(PROFILE)) };
  const registerAgain = (origin?: string) => w.store.registerAsync(w.owner, { inventory: inventory('bed-x', RECEIVED.endpoint) }, origin === undefined ? {} : { origin });
  w.say.program = { ok: true, program: { id: 'exe_installed_program', documents, reinstall: 'another' } };
  const changed = await registerAgain(ORIGIN);
  assert.ok(changed.ok, changed.text);
  assert.equal(verificationOf(changed).bound, true);
  assert.deepEqual(verificationOf(changed).install, { command: COMMAND, expires_at: EXPIRES });
  assert.match(changed.text, /Test execution is possible\. The installation kit that the Hub has now \(“合成验证程序”\) is not the one from which this verification program was registered\. To change to the present one, run the command below on the jump host 192\.0\.2\.250 with the account that runs the test framework\. The last line of its output starts with RECEIPT: pass that line unchanged to bed\/program as receipt\. The command is valid until \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\n/);
  assert.ok(changed.text.endsWith(':\n' + COMMAND));
  assert.equal(w.prepared.length, asked + 1);
  // Installed before the Hub kept which files: said as that, with the same command.
  w.say.program = { ok: true, program: { id: 'exe_installed_program', documents, reinstall: 'unrecorded' } };
  const unrecorded = await registerAgain(ORIGIN);
  assert.match(unrecorded.text, /The Hub did not keep from which kit this verification program was registered\. Now it has “合成验证程序”\. To change to the present one, /);
  assert.deepEqual(verificationOf(unrecorded).install, { command: COMMAND, expires_at: EXPIRES });
  // Without the address of the Hub it is not asked for a command; when it can make none, nothing is added: the environment is bound either way.
  const before = w.prepared.length;
  const quiet = await registerAgain();
  assert.deepEqual([verificationOf(quiet).bound, verificationOf(quiet).install, w.prepared.length], [true, undefined, before]);
  w.say.prepare = async () => ({ ok: false, said: 'This Hub has no verification program that a user can install.' });
  const none = await registerAgain(ORIGIN);
  assert.deepEqual([verificationOf(none).bound, verificationOf(none).install], [true, undefined]);
  assert.doesNotMatch(none.text, /installation kit/);
});

test('a booking taken before the environment was bound holds the devices and no run: once it is bound the member is told that a compile cannot use that booking and how to book again', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  // Not bound yet: the booking is lease rows under a number of its own, which no run has.
  const early = await w.store.acquireAsync(w.owner, { bed_id: 'bed-x' });
  assert.ok(early.ok, early.text);
  const booking = String((early.data as { booking_id: string }).booking_id);
  const done = await w.store.programAsync(w.owner, RECEIPT);
  assert.ok(done.ok, done.text);
  assert.equal(done.text, 'The verification program of the environment bed-x is registered: the certificate on the jump host is the one in the receipt, and a call with the key made for the program succeeded. The environment is bound to it. Test execution is possible.'
    + ' The present booking ' + booking + ' of this environment was made before the binding: it only holds the devices, and no compile and no test execution can use it. Release it with bed/release, then book again with bed/acquire.');
  // Registered again while that booking still holds it, the same is said; released and booked again, the booking is a run and nothing is added.
  const bound = w.store.getRaw('bed-x')!.inventory.gateway_endpoint;
  const held = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', bound) }, { origin: ORIGIN });
  assert.ok(held.ok, held.text);
  assert.match(held.text, new RegExp('The present booking ' + booking + ' of this environment was made before the binding'));
  const released = await w.store.releaseAsync(w.owner, { bed_id: 'bed-x' });
  assert.ok(released.ok, released.text);
  // What the Hub knows once the environment is bound (the scripted Hub is told it): an enabled executor covers it, so the booking is a run.
  w.scripted.known.push({ environment: 'bed-x', executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [w.owner.user_id], teams: [], everyone: false } });
  const later = await w.store.acquireAsync(w.owner, { bed_id: 'bed-x' });
  assert.ok(later.ok, later.text);
  assert.notEqual(String((later.data as { booking_id: string }).booking_id), booking);
  const again = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', bound) }, { origin: ORIGIN });
  assert.ok(again.ok, again.text);
  assert.doesNotMatch(again.text, /made before the binding/);
});

test('a program that is registered but cannot be bound to the environment is registered all the same: the member is told what is missing and the address is kept', async (t) => {
  const w = await installingWorld(t);
  // The profile of the program names a device the environment does not have.
  const lacking = inventory('bed-x', UNREGISTERED, ['lb0', 'other0']);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: lacking }, { origin: ORIGIN })).ok);
  const done = await w.store.programAsync(w.owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(done.ok, done.text);
  assert.equal(verificationOf(done).bound, false);
  assert.match(done.text, /^The verification program of the environment bed-x is registered: .* The environment is not bound to it yet\. .*The runtime configuration of the verification program \(profile\) names devices that the environment bed-x does not have: client0/);
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')!.inventory.gateway_endpoint, RECEIVED.endpoint, 'the program is registered, so the address is the environment\'s');
});

test('a program that is registered but whose inventory the Hub cannot write down is registered all the same: the answer is that it is not bound and why, and the address is kept', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  w.say.unpublishable = 'The document name member-bed-bed-x belongs to a document that the Hub did not make for the environment bed-x';
  const done = await w.store.programAsync(w.owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(done.ok, done.text);
  assert.equal(verificationOf(done).bound, false);
  assert.equal(done.text, 'The verification program of the environment bed-x is registered: the certificate on the jump host is the one in the receipt, and a call with the key made for the program succeeded. The environment is not bound to it yet. ' + w.say.unpublishable + '.');
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')!.inventory.gateway_endpoint, RECEIVED.endpoint);
});

test('a receipt the Hub cannot take is invalid parameters and a program that does not answer is temporarily unavailable, each with what the Hub said: nothing is bound and the address stays as he wrote it', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  const cases: Array<['receipt' | 'unreachable' | 'setup', string, string]> = [
    ['receipt', 'The certificate of the program is not the one in the receipt.', 'invalid_parameters'],
    ['unreachable', 'The Hub cannot reach the verification program on the jump host.', 'temporarily_unavailable'],
    ['setup', 'The Hub has no installation kit.', 'temporarily_unavailable'],
  ];
  for (const [kind, said, code] of cases) {
    w.say.attach = async () => ({ ok: false, kind, said });
    const refused = await w.store.programAsync(w.owner, RECEIPT);
    assert.ok(!refused.ok, kind);
    assert.equal(refused.code, code, kind);
    assert.equal(refused.text, (code === 'invalid_parameters' ? 'Invalid parameters: ' : 'Temporarily unavailable: ') + 'The verification program of the environment bed-x is not registered. ' + said, kind);
    assert.deepEqual(w.scripted.bound, [], kind);
    assert.equal(w.store.getRaw('bed-x')!.inventory.gateway_endpoint, UNREGISTERED, kind + ': the address stays as he wrote it');
  }
  // Once the Hub can take it, it is registered and bound.
  w.say.attach = async (input) => {
    w.scripted.programs.push({ id: 'exe_installed_program', endpoint: input.endpoint, documents: { contract: CONTRACT, profile: Buffer.from(JSON.stringify(PROFILE)) } });
    return { ok: true, endpoint: input.endpoint };
  };
  const done = await w.store.programAsync(w.owner, RECEIPT);
  assert.ok(done.ok, done.text);
  assert.equal(verificationOf(done).bound, true);
});

test('who may hand in a receipt: the owner of the environment, and an administrator for him; not another member, not for an environment nobody registered, not for one an administrator registered', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  const stranger = await w.store.programAsync(w.other, RECEIPT);
  assert.ok(!stranger.ok);
  assert.equal(stranger.code, 'permission_denied');
  assert.match(stranger.text, /^Permission denied: Only the owner of its registration or an administrator may register the verification program of the environment bed-x\. Next: Ask its owner\.$/);
  const missing = await w.store.programAsync(w.owner, { ...RECEIPT, bed_id: 'bed-none' });
  assert.ok(!missing.ok);
  assert.equal(missing.code, 'not_found');
  assert.match(missing.text, /^Not found: There is no environment “bed-none”\. Next: Register it with bed\/register first\.$/);
  assert.equal(w.attached.length, 0, 'the Hub was asked about neither');
  // An environment an administrator registered (the Hub knows it through its executors) is not registered by the member.
  w.scripted.known.push({ environment: 'bed-known', executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [w.other.user_id], teams: [], everyone: false } });
  await w.store.refresh();
  const known = await w.store.programAsync(w.administrator, { ...RECEIPT, bed_id: 'bed-known' });
  assert.ok(!known.ok);
  assert.equal(known.code, 'invalid_parameters');
  assert.match(known.text, /^Invalid parameters: The environment bed-known was registered by an administrator, who registers its verification program too/);
  assert.equal(w.attached.length, 0);
  // An administrator may, and the Hub is asked in the name of the member whose environment it is: the program is his, and the executor is given to him.
  const byAdmin = await w.store.programAsync(w.administrator, RECEIPT);
  assert.ok(byAdmin.ok, byAdmin.text);
  assert.equal(w.attached.length, 1);
  assert.deepEqual(w.attached[0]!.owner, { id: w.owner.user_id, name: w.owner.display_name });
  assert.deepEqual(w.scripted.bound.map((one) => one.environment), ['bed-x']);
});

test('where the Hub offers no way to register a program, or the component has no Hub, the answer says it is unavailable and nothing changes', async (t) => {
  const without = await installingWorld(t, { withoutAttach: true });
  assert.ok((await without.store.registerAsync(without.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  const refused = await without.store.programAsync(without.owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(!refused.ok);
  assert.equal(refused.code, 'temporarily_unavailable');
  assert.match(refused.text, /^Temporarily unavailable: This component is not connected to the executors of a Hub, so no verification program can be registered/);
  assert.equal(without.store.getRaw('bed-x')!.inventory.gateway_endpoint, UNREGISTERED);
  // An instance of its own, with no backing at all.
  const alone = new AutomationPlatformStore();
  const owner: CallerIdentity = { user_id: 'usr_synthetic', display_name: '合成成员', teams: [], is_admin: false };
  assert.ok(alone.register(owner, { inventory: inventory('bed-x', UNREGISTERED) }).ok);
  const none = await alone.programAsync(owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(!none.ok);
  assert.equal(none.code, 'temporarily_unavailable');
  assert.match(none.text, /^Temporarily unavailable: The component is not connected to a Hub here, so no verification program can be registered/);
});
