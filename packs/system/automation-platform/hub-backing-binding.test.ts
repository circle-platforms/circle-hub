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
  assert.match(registered.text, /绑定了验证程序，测试执行可以做了/);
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
  assert.match(registered.text, /^已将测试环境 bed-x 登记到/);
  assert.match(registered.text, /环境 bed-x 已登记。现在还不能测试执行：Hub 里没有登记地址是 http:\/\/127\.0\.0\.1:2\/mcp 的验证程序/);
  assert.match(registered.text, /管理员/);
  assert.equal((registered.data as { on_device_verification: { bound: boolean } }).on_device_verification.bound, false);
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')?.owner.user_id, w.owner.user_id, 'it is registered, and it is his');
});

test('a profile that names devices the environment lacks is not copied: the devices are named, the environment stays registered', async (t) => {
  const w = await world(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', ENDPOINT, ['lb0', 'other0']) });
  assert.ok(registered.ok, registered.text);
  assert.match(registered.text, /点名了环境 bed-x 里没有的设备：client0/);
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
const COMMAND = 'S="$(curl -fsSk \'' + ORIGIN + '/program-kits/' + 'k'.repeat(43) + '/bootstrap.sh\')" && [ "$(printf \'%s\' "$S" | sha256sum | cut -d" " -f1)" = \'' + 'd'.repeat(64) + '\' ] || { echo \'停止：安装脚本没有从 Hub 取到\'; false; } && bash -c "$S"';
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
  assert.match(registered.text, /^已将测试环境 bed-x 登记到/);
  assert.match(registered.text, /环境 bed-x 已登记。现在还不能测试执行：这套环境的跳板机上还没有 Hub 登记的验证程序。Hub 备有安装包（合成验证程序），不需要管理员/);
  assert.match(registered.text, /在跳板机 192\.0\.2\.250 上，以运行测试框架的那个账户执行下面这一条命令；/);
  assert.match(registered.text, /最后一行以 RECEIPT 开头，把这一行原样填进 bed\/program 的 receipt，Hub 验证后自己登记验证程序并绑定这套环境。/);
  assert.match(registered.text, /命令停在 STOP 或“停止”时，按那一行写的原因改正后重新执行。命令在 \d{4}-\d{2}-\d{2} \d{2}:\d{2} 前有效：\n/);
  assert.ok(registered.text.endsWith('：\n' + COMMAND), 'the command is the last line, to be copied as it stands');
  assert.doesNotMatch(registered.text, /要管理员来做/);
  assert.doesNotMatch(registered.text, /跳转机/, 'the word is 跳板机');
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
  assert.match(registered.text, /缺的是这个验证程序的登记，要管理员来做/);
  assert.doesNotMatch(registered.text, /bed\/program/);
  assert.deepEqual(w.prepared, []);
});

test('when the Hub cannot offer an installation either, the member is told that too, after what the administrator would have to do', async (t) => {
  const w = await installingWorld(t);
  w.say.prepare = async () => ({ ok: false, said: 'Hub 上没有验证程序的安装包。缺的是管理员把安装包放到 Hub 上。' });
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, false);
  assert.equal(verificationOf(registered).install, undefined);
  assert.match(registered.text, /环境 bed-x 已登记。现在还不能测试执行：Hub 里没有登记地址是 http:\/\/127\.0\.0\.1:2\/mcp 的验证程序。缺的是这个验证程序的登记，要管理员来做/);
  assert.match(registered.text, / 用户自己安装现在也做不了：Hub 上没有验证程序的安装包。缺的是管理员把安装包放到 Hub 上。$/);
  assert.doesNotMatch(registered.text, /RECEIPT/);
  assert.equal(w.prepared.length, 1);
});

test('only where no program is registered for the environment at all is an installation offered: a program that is there and cannot be bound is said as it is, and the Hub is not asked for a command', async (t) => {
  const w = await installingWorld(t);
  // A program is registered but is already bound to another environment: it is the administrator's to sort out, and nobody installs over it.
  const said = '现在还不能测试执行：这个验证程序已经绑给了另一套环境，一个验证程序只绑一套环境。缺的是另一个验证程序，或让那套环境先解除绑定（管理员来做）。';
  w.say.program = { ok: false, said };
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  assert.equal(verificationOf(registered).bound, false);
  assert.equal(verificationOf(registered).install, undefined);
  assert.ok(registered.text.endsWith('环境 bed-x 已登记。' + said), registered.text);
  assert.doesNotMatch(registered.text, /RECEIPT|bed\/program|用户自己安装/);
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
  assert.equal(done.text, '环境 bed-x 的验证程序已登记（Hub 在登记的跳板机上读到的证书与回执一致，并用为它生成的密钥调用成功），环境已绑定它，测试执行可以做了。');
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
  assert.match(changed.text, /测试执行可以做了。 Hub 现在备的验证程序安装包（合成验证程序）不是这套环境的验证程序登记时用的那一份。要换成现在这一份，在跳板机 192\.0\.2\.250 上以运行测试框架的那个账户执行下面这一条命令；它输出的最后一行以 RECEIPT 开头，把这一行原样填进 bed\/program 的 receipt。命令在 \d{4}-\d{2}-\d{2} \d{2}:\d{2} 前有效：\n/);
  assert.ok(changed.text.endsWith('：\n' + COMMAND));
  assert.equal(w.prepared.length, asked + 1);
  // Installed before the Hub kept which files: said as that, with the same command.
  w.say.program = { ok: true, program: { id: 'exe_installed_program', documents, reinstall: 'unrecorded' } };
  const unrecorded = await registerAgain(ORIGIN);
  assert.match(unrecorded.text, /这套环境的验证程序登记时，Hub 没有记下用的是哪一份安装包；Hub 现在备的是合成验证程序。要换成现在这一份，/);
  assert.deepEqual(verificationOf(unrecorded).install, { command: COMMAND, expires_at: EXPIRES });
  // Without the address of the Hub it is not asked for a command; when it can make none, nothing is added: the environment is bound either way.
  const before = w.prepared.length;
  const quiet = await registerAgain();
  assert.deepEqual([verificationOf(quiet).bound, verificationOf(quiet).install, w.prepared.length], [true, undefined, before]);
  w.say.prepare = async () => ({ ok: false, said: '这个 Hub 没有可以由用户安装的验证程序。' });
  const none = await registerAgain(ORIGIN);
  assert.deepEqual([verificationOf(none).bound, verificationOf(none).install], [true, undefined]);
  assert.doesNotMatch(none.text, /安装包/);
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
  assert.equal(done.text, '环境 bed-x 的验证程序已登记（Hub 在登记的跳板机上读到的证书与回执一致，并用为它生成的密钥调用成功），环境已绑定它，测试执行可以做了。'
    + ' 注意：这套环境现在的预订 ' + booking + ' 是绑定之前做的，它只占着设备，编译和测试执行用不了它；先用 bed/release 释放，再用 bed/acquire 重新预订。');
  // Registered again while that booking still holds it, the same is said; released and booked again, the booking is a run and nothing is added.
  const bound = w.store.getRaw('bed-x')!.inventory.gateway_endpoint;
  const held = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', bound) }, { origin: ORIGIN });
  assert.ok(held.ok, held.text);
  assert.match(held.text, new RegExp('这套环境现在的预订 ' + booking + ' 是绑定之前做的'));
  const released = await w.store.releaseAsync(w.owner, { bed_id: 'bed-x' });
  assert.ok(released.ok, released.text);
  // What the Hub knows once the environment is bound (the scripted Hub is told it): an enabled executor covers it, so the booking is a run.
  w.scripted.known.push({ environment: 'bed-x', executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [w.owner.user_id], teams: [], everyone: false } });
  const later = await w.store.acquireAsync(w.owner, { bed_id: 'bed-x' });
  assert.ok(later.ok, later.text);
  assert.notEqual(String((later.data as { booking_id: string }).booking_id), booking);
  const again = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', bound) }, { origin: ORIGIN });
  assert.ok(again.ok, again.text);
  assert.doesNotMatch(again.text, /绑定之前做的/);
});

test('a program that is registered but cannot be bound to the environment is registered all the same: the member is told what is missing and the address is kept', async (t) => {
  const w = await installingWorld(t);
  // The profile of the program names a device the environment does not have.
  const lacking = inventory('bed-x', UNREGISTERED, ['lb0', 'other0']);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: lacking }, { origin: ORIGIN })).ok);
  const done = await w.store.programAsync(w.owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(done.ok, done.text);
  assert.equal(verificationOf(done).bound, false);
  assert.match(done.text, /^环境 bed-x 的验证程序已登记（Hub 在登记的跳板机上读到的证书与回执一致，并用为它生成的密钥调用成功），但环境还没有绑上：环境 bed-x 已登记。现在还不能测试执行：验证程序的运行配置（profile）点名了环境 bed-x 里没有的设备：client0/);
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')!.inventory.gateway_endpoint, RECEIVED.endpoint, 'the program is registered, so the address is the environment\'s');
});

test('a program that is registered but whose inventory the Hub cannot write down is registered all the same: the answer is that it is not bound and why, and the address is kept', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  w.say.unpublishable = '文档名 member-bed-bed-x 已被别的文档占用，不是 Hub 为环境 bed-x 做的；请换一个环境编号，或请管理员检查这份文档';
  const done = await w.store.programAsync(w.owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(done.ok, done.text);
  assert.equal(verificationOf(done).bound, false);
  assert.equal(done.text, '环境 bed-x 的验证程序已登记（Hub 在登记的跳板机上读到的证书与回执一致，并用为它生成的密钥调用成功），但环境还没有绑上：' + w.say.unpublishable);
  assert.deepEqual(w.scripted.bound, []);
  assert.equal(w.store.getRaw('bed-x')!.inventory.gateway_endpoint, RECEIVED.endpoint);
});

test('a receipt the Hub cannot take is invalid parameters and a program that does not answer is temporarily unavailable, each with what the Hub said: nothing is bound and the address stays as he wrote it', async (t) => {
  const w = await installingWorld(t);
  assert.ok((await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', UNREGISTERED) }, { origin: ORIGIN })).ok);
  const cases: Array<['receipt' | 'unreachable' | 'setup', string, string]> = [
    ['receipt', '这个地址上的程序出示的证书不是安装回执里的那一张，Hub 没有向它发送密钥。请重新执行安装命令，把新的 RECEIPT 填进 receipt。', 'invalid_parameters'],
    ['unreachable', 'Hub 连不上跳板机上的验证程序（192.0.2.250:8443 没有应答）。请确认安装命令执行到了最后一行 RECEIPT、程序在运行，并且 Hub 所在的机器能连到这个地址和端口。', 'temporarily_unavailable'],
    ['setup', 'Hub 上没有验证程序的安装包，登记不了。缺的是管理员把安装包放到 Hub 上。', 'temporarily_unavailable'],
  ];
  for (const [kind, said, code] of cases) {
    w.say.attach = async () => ({ ok: false, kind, said });
    const refused = await w.store.programAsync(w.owner, RECEIPT);
    assert.ok(!refused.ok, kind);
    assert.equal(refused.code, code, kind);
    assert.equal(refused.text, (code === 'invalid_parameters' ? '参数无效：' : '暂时不可用：') + '环境 bed-x 的验证程序没有登记。' + said, kind);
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
  assert.match(stranger.text, /^无权限：环境 bed-x 的验证程序只有登记这套环境的主人或管理员能登记。请联系主人。/);
  const missing = await w.store.programAsync(w.owner, { ...RECEIPT, bed_id: 'bed-none' });
  assert.ok(!missing.ok);
  assert.equal(missing.code, 'not_found');
  assert.match(missing.text, /^未找到：自动化平台里没有环境 bed-none。请先用 bed\/register 登记这套环境。/);
  assert.equal(w.attached.length, 0, 'the Hub was asked about neither');
  // An environment an administrator registered (the Hub knows it through its executors) is not registered by the member.
  w.scripted.known.push({ environment: 'bed-known', executors: [{ id: 'exe_0123456789abcdefghjkmnpqrs', enabled: true }], owner: null, document: null, devices: [], assigned: { users: [w.other.user_id], teams: [], everyone: false } });
  await w.store.refresh();
  const known = await w.store.programAsync(w.administrator, { ...RECEIPT, bed_id: 'bed-known' });
  assert.ok(!known.ok);
  assert.equal(known.code, 'invalid_parameters');
  assert.match(known.text, /^参数无效：环境 bed-known 是管理员登记的，它的验证程序由管理员登记/);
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
  assert.match(refused.text, /^暂时不可用：这里没有接到 Hub 的执行器登记，登记不了验证程序/);
  assert.equal(without.store.getRaw('bed-x')!.inventory.gateway_endpoint, UNREGISTERED);
  // An instance of its own, with no backing at all.
  const alone = new AutomationPlatformStore();
  const owner: CallerIdentity = { user_id: 'usr_synthetic', display_name: '合成成员', teams: [], is_admin: false };
  assert.ok(alone.register(owner, { inventory: inventory('bed-x', UNREGISTERED) }).ok);
  const none = await alone.programAsync(owner, { bed_id: 'bed-x', endpoint: RECEIVED.endpoint, certificate_sha256: RECEIVED.certificate_sha256 });
  assert.ok(!none.ok);
  assert.equal(none.code, 'temporarily_unavailable');
  assert.match(none.text, /^暂时不可用：这里没有接到 Hub，登记不了验证程序/);
});
