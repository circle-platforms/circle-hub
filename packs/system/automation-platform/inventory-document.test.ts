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
  assert.match(built.message, /^Invalid parameters: /);
  assert.match(built.message, /host0 \(“host”\)/);
  assert.match(built.message, /dispatch_target/);
  for (const type of ['load-balancer', 'router', 'client', 'server', 'console']) assert.match(built.message, new RegExp(type));
  assert.doesNotMatch(built.message, /more device/, 'one device is named and no more are meant');
  // More devices than the message names: it says how many there are, so nobody reads the three it names as all of them.
  const many = inventoryDocumentOf(inventory({ devices: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ ...inventory().devices[2]!, name: `host-${name}`, role: 'unknown' })) }));
  assert.ok(!many.ok);
  assert.match(many.message, /host-a \(“unknown”\), host-b \(“unknown”\), host-c \(“unknown”\) and 2 more devices/);
  assert.doesNotMatch(many.message, /host-d/);
});

test('what the workflow\'s own parser refuses is refused with its reason: a device without an interface address, an address on two devices', () => {
  const bare = inventoryDocumentOf(inventory({ devices: [{ ...inventory().devices[2]!, interfaces: [] }] }));
  assert.ok(!bare.ok);
  assert.match(bare.message, /client_0 has no interface address/);
  const twice = inventoryDocumentOf(inventory({ devices: [inventory().devices[1]!, { ...inventory().devices[2]!, interfaces: ['192.0.2.11/26'] }] }));
  assert.ok(!twice.ok);
  assert.match(twice.message, /192\.0\.2\.11 is on the device .* and on the device/);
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
  assert.match(missingHost.message, /^Invalid parameters: /);
  assert.match(missingHost.message, /server_missing.* is not a device of the test environment/);

  const wrongHostIp = inventoryDocumentOf(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.10', proto: 'tcp', port: 80 }],
  }));
  assert.ok(!wrongHostIp.ok);
  assert.match(wrongHostIp.message, /^Invalid parameters: /);
  assert.match(wrongHostIp.message, /192\.0\.2\.10 of a service is not an interface address of the device client_0/);

  const prefixedIp = inventoryDocumentOf(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.80/26', proto: 'tcp', port: 80 }],
  }));
  assert.ok(!prefixedIp.ok);
  assert.match(prefixedIp.message, /^Invalid parameters: /);
  assert.match(prefixedIp.message, /192\.0\.2\.80\/26.* is not a valid address/);

  assert.equal(AutomationBedInventorySchema.safeParse(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.80', proto: 'icmp' as never, port: 80 }],
  })).success, false);
  assert.equal(AutomationBedInventorySchema.safeParse(inventory({
    services: [{ host: 'client_0', ip: '192.0.2.80', proto: 'tcp', port: 70000 }],
  })).success, false);
});

test('a service declaration follows its registered interface through search and acquisition', async () => {
  const { acquirePlan, readParameters } = await import('../../workflow/test-bed/functions/conclude.ts');
  const { AutomationBedInventorySchema } = await import('./types.ts');
  const service = { name: 'files', host: 'client_0', ip: '192.0.2.80', proto: 'tcp' as const, port: 8443,
    application: 'https', auth_ref: 'vault:client', file: { path: '/blob', bytes: 8_000_000_000, sha256: 'a'.repeat(64) } };
  const checked = AutomationBedInventorySchema.parse(inventory({ services: [service] }));
  const made = inventoryDocumentOf(checked);
  assert.ok(made.ok);
  const parsed = parseManifest(made.manifest);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.beds[0].services, [service]);
  const wanted = readParameters({ action: 'acquire', need: { services: ['files'] } });
  assert.ok('need' in wanted);
  const take = (services: string[]) => acquirePlan(parsed.beds, { devices: [], services }, null, null, {},
    '2026-02-01T00:00:00Z', { installed: {}, builds: {} });
  const acquired = take(wanted.need.services!);
  assert.ok(acquired.ok);
  assert.deepEqual(acquired.plan.devices, ['client_0']);
  assert.equal(take(['missing']).ok, false);
  assert.equal(inventoryDocumentOf(inventory({ services: [{...service, ip: '192.0.2.11'}] })).ok, false);
  assert.equal(inventoryDocumentOf(inventory({ services: [service, service] })).ok, false);
  assert.equal(AutomationBedInventorySchema.safeParse(inventory({ services: [{...service, auth_ref:'embedded'}] })).success, false);
  assert.equal(AutomationBedInventorySchema.safeParse(inventory({ services: [{...service, file: {...service.file, path: '../file'}}] })).success, false);
});

test('local file bindings have no network endpoint and sibling listeners on the same interface survive', async () => {
  const { AutomationBedInventorySchema } = await import('./types.ts');
  const { bedFacts } = await import('../../workflow/test-bed/functions/facts.ts');
  const file = { path: '/sample.txt', bytes: 320, sha256: 'b'.repeat(64) };
  const local = { name: 'input', application: 'file', proto: 'local' as const, host: 'lb0', ip: '192.0.2.10', port: 0, file };
  const socket = { name: 'peer', application: 'telnet', proto: 'tcp' as const, host: 'client_0', ip: '192.0.2.80', port: 1024 };
  const source = inventory({ services: [local, socket, { ...socket, name: 'archive', port: 1025, application: 'scp', auth_ref: 'vault:synthetic', file }] });
  const made = inventoryDocumentOf(AutomationBedInventorySchema.parse(source));
  assert.ok(made.ok);
  const parsed = parseManifest(made.manifest);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.beds[0].services,source.services);
  assert.deepEqual(bedFacts(parsed.beds[0]).backends.map(b => b.service).sort(), ['client_0:1024/tcp','client_0:1025/tcp']);
  for (const patch of [{ port: 20 }, { proto: 'tcp' }, { application: 'http' }, { auth_ref: 'vault:test' },
    { file: undefined }, { file: { ...file, path: 'relative' } }, { file: { ...file, path: '//outside' } }]) {
    const bad = { ...local, ...patch };
    assert.ok(!AutomationBedInventorySchema.safeParse({ ...source, services: [bad] }).success);
    assert.ok(!parseManifest({ ...made.manifest, beds: [{ ...made.manifest.beds[0], services: [bad] }] }).ok);
  }
  const { serviceFinding } = await import('./precheck.ts');
  const reading = { reference: 'src:' + 'a'.repeat(64), available: null, ok: false, clientProtocols: ['http'] };
  assert.equal(serviceFinding(local, reading).severity, '严重问题');
  assert.equal(serviceFinding(local, { ...reading, clientProtocols: ['file'] }).unknown_from_checker_error, true);
  assert.equal(serviceFinding(socket, { ...reading, available: true }).severity, '严重问题');
});

test('a declared endpoint alone cannot attest to authentication, transfer size or content', async () => {
  const { serviceFinding } = await import('./precheck.ts');
  const file = { path: '/blob', bytes: 8192, sha256: 'a'.repeat(64) };
  const service = { name: 'files', application: 'sftp', host: 'client_0', ip: '192.0.2.80', port: 22, proto: 'tcp' as const, auth_ref: 'vault:client', file };
  const reading = { reference: 'src:' + 'b'.repeat(64), available: true, authenticated: true, file };
  assert.equal(serviceFinding(service).unknown_from_checker_error, true);
  assert.equal(serviceFinding(service, { ...reading, file: undefined }).unknown_from_checker_error, true);
  assert.equal(serviceFinding(service, { ...reading, reference: '' }).unknown_from_checker_error, true);
  for (const change of [{ available: false }, { authenticated: false }, { file: { ...file, bytes: 8191 } }, { file: { ...file, sha256: 'c'.repeat(64) } }]) {
    const actual = serviceFinding(service, { ...reading, ...change });
    assert.equal(actual.severity, '严重问题');
    assert.ok(!actual.unknown_from_checker_error);
  }
  assert.equal(serviceFinding(service, reading).severity, '正常');
});

test('a device refusing a protocol is distinct from an absent file and a failed network service', async () => {
  const { rejectedProtocols } = await import('./types.ts');
  const { serviceFinding, verifiedServices } = await import('./precheck.ts');
  const file = { path: '/fixture', bytes: 120, sha256: 'a'.repeat(64) };
  const service = { name: 'sample', host: 'dut', ip: '192.0.2.1', application: 'file', proto: 'local' as const, port: 0, file };
  const declaration = { source: 'src:' + 'b'.repeat(64), response_sha256: 'd'.repeat(64), applications: ['alternate','file'] };
  const reply = { ok: false, available: false, client_read: true, source_device: 'dut', file_read: true,
    file_truncated: false, file_syntax_error: false, file_command_sha256: 'c'.repeat(64),
    client_rejection: declaration, response_sha256: declaration.response_sha256 };
  const protocols = rejectedProtocols(service,reply);
  assert.deepEqual(protocols,declaration.applications);
  const actual = { reference: 'src:'+'f'.repeat(64), ok: false, available: false, rejectedProtocols: protocols };
  const finding = serviceFinding(service,actual);
  assert.equal(finding.severity,'严重问题');
  assert.ok(finding.evidence.includes('alternate') && finding.evidence.includes(actual.reference));
  assert.deepEqual(verifiedServices([service],new Map([[service.name, actual]])),[]);
  for (const patch of [
    { file }, { source_device:'other' }, { file_syntax_error:true }, { file_truncated:true }, { file_read:false },
    { available:true }, { ok:true }, { response_sha256:'f'.repeat(64) }, { file_command_sha256:'' },
    { client_rejection:{...declaration, applications:['other']} }, { client_rejection:{...declaration, source:''} },
  ]) assert.equal(rejectedProtocols(service,{ ...reply, ...patch }),undefined);
  assert.equal(rejectedProtocols({...service,proto:'tcp',port:22},reply),undefined);
});

test('a client reading text sees the services actually verified, without credentials or injected successes', async () => {
  const { verifiedServices, formatAutomationPrecheckReport, runAutomationPrecheck, serviceFinding } = await import('./precheck.ts');
  const file = { path: '/sample', bytes: 73, sha256: '7'.repeat(64) };
  const origin = { name: 'archive', application: 'scp', host: 'peer', ip: '192.0.2.13', proto: 'tcp' as const,
    port: 2122, file, auth_ref: 'vault:synthetic-transfer' };
  const peer = { ...origin, name: 'peerfiles', application: 'sftp' };
  const observed = { reference: 'src:' + '1'.repeat(64), ok: true, authenticated: true, available: true, file };
  const forged = serviceFinding(peer, observed);
  const check = await runAutomationPrecheck({ bed_id: 'bed-x', layer: 'pre_dispatch_bed_6', extra_findings: [forged] });
  for (const patch of [{ ok: false }, { available: false }, { reference: '' }, { authenticated: false },
      { file: { ...file, bytes: 99 } }, { file: { ...file, sha256: '6'.repeat(64) } }]) {
    const listed = verifiedServices([origin, peer], new Map([['archive', observed], ['peerfiles', { ...observed, ...patch }]]));
    assert.deepEqual(listed, [{ name: origin.name, host: origin.host, application: origin.application,
      authenticated: true, file: { bytes: file.bytes, sha256: file.sha256 }, reference: observed.reference }]);
    const text = formatAutomationPrecheckReport(check, listed);
    assert.ok(text.includes(origin.name) && text.includes(String(file.bytes)));
    assert.ok(!text.includes(origin.auth_ref) && !text.includes(peer.name));
  }
});
