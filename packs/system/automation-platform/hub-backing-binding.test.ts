// Registering an environment through the Hub backing binds it to the verification program an administrator registered at the address the
// environment names, or says plainly why not (D06 R[8], decisions 1 and 8): the registration stands either way, the environment's copy of
// the program's runtime profile names the environment and only devices it has, and what the member reads says what is missing and who
// supplies it. The environments port is the scripted one (scripted-booking.ts); the real binding is hub/server/assemble/environments.test.ts.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { LeaseService } from '../../../hub/leases/api.ts';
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
const PROFILE = { schema: 'runtime-profile@1', bed: 'program-bed', device_count: 2, seats: [{ object: 'seat-object', device: 'lb0', ordinal: 0 }], hosts: [{ object: 'host-object', method: 'run', device: 'client0' }] };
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
  assert.match(registered.text, /绑定了管理员登记的验证程序，上机验证可以做了/);
  assert.deepEqual((registered.data as { on_device_verification: { bound: boolean } }).on_device_verification.bound, true);
  assert.equal(w.scripted.bound.length, 1);
  const bound = w.scripted.bound[0]!;
  assert.deepEqual([bound.environment, bound.program, bound.devices, bound.resources], ['bed-x', 'exe_scripted_program', ['lb0', 'client0'], ['bed/bed-x/lb0', 'bed/bed-x/client0']]);
  assert.deepEqual(JSON.parse(Buffer.from(bound.documents.profile!).toString()), { ...PROFILE, bed: 'bed-x' }, 'the profile names the environment, and nothing else of it changes');
  assert.deepEqual(Buffer.from(bound.documents.contract!), CONTRACT, 'any other document is copied as it is');
});

test('an address no administrator registered leaves the environment registered and says what is missing and who can supply it', async (t) => {
  const w = await world(t);
  const registered = await w.store.registerAsync(w.owner, { inventory: inventory('bed-x', 'http://127.0.0.1:2/mcp') });
  assert.ok(registered.ok, registered.text);
  assert.match(registered.text, /^已将自动化测试环境 bed-x 登记到/);
  assert.match(registered.text, /环境 bed-x 已登记。现在还不能上机验证：Hub 里没有登记地址是 http:\/\/127\.0\.0\.1:2\/mcp 的验证程序/);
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
