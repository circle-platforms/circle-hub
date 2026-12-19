// The inventory a member registers as the document the booking workflow reads (inventory-document.ts): the same inventory is the same
// document, the workflow's own parser has the last word, and what it would refuse is refused here with the reason, before a booking.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseManifest } from '../../workflow/test-bed/functions/manifest.ts';
import { DEVICE_NAME, ENVIRONMENT_NAME, inventoryDocumentOf } from './inventory-document.ts';
import { AutomationBedInventorySchema, type AutomationBedInventory } from './types.ts';

const inventory = (patch: Partial<AutomationBedInventory> = {}): AutomationBedInventory => ({
  schema: 'automation-bed-inventory@1',
  bed_id: 'bed-x',
  jump_host: '192.0.2.250',
  gateway_endpoint: 'http://127.0.0.1:1/mcp',
  devices: [
    { name: 'lb0', role: 'load-balancer', model: 'lb-1', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26', '2001:db8::10/64'], installed_build: 'Rel_SYN_1', dispatch_target: true, health: 'healthy' },
    { name: 'lb1', role: 'load-balancer', management_ip: '192.0.2.11', interfaces: ['192.0.2.11/26'], dispatch_target: true, health: 'healthy' },
    { name: 'client_0', role: 'client', management_ip: '192.0.2.80', interfaces: ['192.0.2.80/26'], dispatch_target: false, health: 'healthy' },
  ],
  capabilities: { labels: {}, licenses: [] },
  reserved_ips: ['192.0.2.1-192.0.2.9', '192.0.2.2'],
  ...patch,
});

test('the inventory becomes one bed of the workflow\'s manifest that the workflow\'s parser accepts, and the need is the whole bed', () => {
  const built = inventoryDocumentOf(inventory());
  assert.ok(built.ok);
  assert.equal(built.manifest.schema, 'test-bed-manifest@1');
  assert.equal(built.manifest.beds.length, 1);
  assert.equal(built.manifest.beds[0]!.name, 'bed-x');
  assert.deepEqual(built.need, [{ type: 'load-balancer', count: 2 }, { type: 'client', count: 1 }]);
  assert.equal(parseManifest(built.manifest).ok, true);
  const devices = built.manifest.beds[0]!.devices as Array<{ name: string; type: string; installed?: { build: string }; ipv4: string[]; ipv6: string[]; interfaces: string[] }>;
  // No build is written, whatever the registration says the device runs (decision 223): the build is what the Hub read on the device.
  assert.deepEqual(devices[0], { name: 'lb0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: ['2001:db8::10/64'], interfaces: ['192.0.2.10/26', '2001:db8::10/64'] });
  assert.deepEqual(built.manifest.beds[0]!.reserved, ['192.0.2.1-192.0.2.9', '192.0.2.2-192.0.2.2'], 'a single address is the range of itself');
  assert.deepEqual(inventoryDocumentOf(inventory()), built, 'the same inventory is the same document');
});

test('a device under test is a load balancer whatever its role is called; any other role the workflow does not know is refused naming the device and the five it knows', () => {
  const dut = inventoryDocumentOf(inventory({ devices: [{ ...inventory().devices[0]!, role: 'dut' }, inventory().devices[2]!] }));
  assert.ok(dut.ok);
  assert.deepEqual(dut.need, [{ type: 'load-balancer', count: 1 }, { type: 'client', count: 1 }]);
  assert.equal((dut.manifest.beds[0]!.devices[0] as { type: string }).type, 'load-balancer');
  const built = inventoryDocumentOf(inventory({ devices: [{ ...inventory().devices[2]!, name: 'host0', role: 'host' }] }));
  assert.ok(!built.ok);
  assert.match(built.message, /^参数无效：/);
  assert.match(built.message, /host0（角色 host）/);
  assert.match(built.message, /dispatch_target/);
  for (const type of ['load-balancer', 'router', 'client', 'server', 'console']) assert.match(built.message, new RegExp(type));
  assert.doesNotMatch(built.message, /等 \d+ 台设备/, 'one device is named and no more are meant');
  // More devices than the message names: it says how many there are, so nobody reads the three it names as all of them.
  const many = inventoryDocumentOf(inventory({ devices: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ ...inventory().devices[2]!, name: `host-${name}`, role: 'unknown' })) }));
  assert.ok(!many.ok);
  assert.match(many.message, /设备 host-a（角色 unknown）、host-b（角色 unknown）、host-c（角色 unknown） 等 5 台设备 的角色/);
  assert.doesNotMatch(many.message, /host-d/);
});

test('what the workflow\'s own parser refuses is refused with its reason: a device without an interface address, an address on two devices', () => {
  const bare = inventoryDocumentOf(inventory({ devices: [{ ...inventory().devices[2]!, interfaces: [] }] }));
  assert.ok(!bare.ok);
  assert.match(bare.message, /client_0.*没有接口地址/);
  const twice = inventoryDocumentOf(inventory({ devices: [inventory().devices[1]!, { ...inventory().devices[2]!, interfaces: ['192.0.2.11/26'] }] }));
  assert.ok(!twice.ok);
  assert.match(twice.message, /192\.0\.2\.11.*同时属于设备/);
});

test('the names are the workflow\'s: letters, digits and hyphens for an environment (short enough for the Hub\'s document name), and underscores too for a device', () => {
  for (const good of ['bed-a', 'a', '0', 'b'.repeat(40)]) assert.ok(ENVIRONMENT_NAME.test(good), good);
  for (const bad of ['', 'Bed-a', 'bed.a', 'bed_a', 'bed/a', 'b'.repeat(41)]) assert.ok(!ENVIRONMENT_NAME.test(bad), bad);
  for (const good of ['afamx0', 'client_0', '0abc', 'a-b']) assert.ok(DEVICE_NAME.test(good), good);
  for (const bad of ['', 'DUT0', '_a', 'a.b', 'a/b', 'a'.repeat(65)]) assert.ok(!DEVICE_NAME.test(bad), bad);
});

test('omitted and empty services both produce an empty services list byte-for-byte identical to before', () => {
  const omitted = inventory();
  const empty = inventory({ services: [] });
  const builtOmitted = inventoryDocumentOf(omitted);
  const builtEmpty = inventoryDocumentOf(empty);
  assert.ok(builtOmitted.ok);
  assert.ok(builtEmpty.ok);
  assert.deepEqual(builtOmitted.manifest.beds[0]!.services, []);
  assert.deepEqual(builtEmpty.manifest.beds[0]!.services, []);
  assert.equal(JSON.stringify(builtOmitted.manifest), JSON.stringify(builtEmpty.manifest));

  const parsed = AutomationBedInventorySchema.safeParse(omitted);
  assert.equal(parsed.success, true);
  if (parsed.success) assert.deepEqual(parsed.data.services, []);
});

test('declared services are preserved in the workflow manifest and accepted by parseManifest', () => {
  const services = [
    { host: 'client_0', ip: '192.0.2.80', proto: 'tcp' as const, port: 80 },
    { host: 'lb0', ip: '2001:db8::10', proto: 'udp' as const, port: 53 },
  ];
  const parsedInput = AutomationBedInventorySchema.safeParse(inventory({ services }));
  assert.equal(parsedInput.success, true);
  assert.ok(parsedInput.success);

  const built = inventoryDocumentOf(parsedInput.data);
  assert.ok(built.ok);
  assert.deepEqual(built.manifest.beds[0]!.services, services);
  const parsedManifest = parseManifest(built.manifest);
  assert.equal(parsedManifest.ok, true);
  if (parsedManifest.ok) assert.deepEqual(parsedManifest.beds[0]!.services, services);
});

test('a service whose host is missing or whose ip is not on that host is refused by inventoryDocumentOf', () => {
  const missingHost = inventoryDocumentOf(inventory({
    services: [{ host: 'server_missing', ip: '192.0.2.90', proto: 'tcp', port: 80 }],
  }));
  assert.ok(!missingHost.ok);
  assert.match(missingHost.message, /^参数无效：/);
  assert.match(missingHost.message, /server_missing.*不是.*里的设备/);

  const wrongHostIp = inventoryDocumentOf(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.10', proto: 'tcp', port: 80 }],
  }));
  assert.ok(!wrongHostIp.ok);
  assert.match(wrongHostIp.message, /^参数无效：/);
  assert.match(wrongHostIp.message, /192\.0\.2\.10.*不是设备 client_0 的接口地址/);

  const prefixedIp = inventoryDocumentOf(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.80/26', proto: 'tcp', port: 80 }],
  }));
  assert.ok(!prefixedIp.ok);
  assert.match(prefixedIp.message, /^参数无效：/);
  assert.match(prefixedIp.message, /192\.0\.2\.80\/26.*不是合法地址/);

  assert.equal(AutomationBedInventorySchema.safeParse(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.80', proto: 'icmp' as never, port: 80 }],
  })).success, false);
  assert.equal(AutomationBedInventorySchema.safeParse(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.80', proto: 'tcp', port: 70000 }],
  })).success, false);
});
