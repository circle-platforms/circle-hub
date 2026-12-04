// What a reading of a device's addresses does to its registered interfaces (device-readings.ts): the rule alone, on plain values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interfacesAfter } from './device-readings.ts';
import type { AutomationBedInventory, BedDevice } from './types.ts';

const device = (name: string, interfaces: string[]): BedDevice => ({ name, role: 'load-balancer', management_ip: interfaces[0]!.split('/')[0]!, interfaces, dispatch_target: true, health: 'healthy' });
const inventory = (devices: BedDevice[]): AutomationBedInventory => ({ schema: 'automation-bed-inventory@1', bed_id: 'bed-x', jump_host: '192.0.2.250', gateway_endpoint: 'http://127.0.0.1:1/mcp', devices, capabilities: { labels: {}, licenses: [] }, reserved_ips: [] });

test('a reading that shows what is registered changes nothing, whatever the order and with or without prefix lengths', () => {
  const lb = device('lb0', ['192.0.2.10/26', '192.0.2.74/26']);
  assert.equal(interfacesAfter(lb, ['192.0.2.74', '192.0.2.10'], inventory([lb])), null);
  assert.equal(interfacesAfter(lb, ['192.0.2.10/26', '192.0.2.74/26'], inventory([lb])), null);
});

test('an address the device shows and its registration lacks takes the prefix length of the registered network it lies in, of any device, the narrowest', () => {
  // As on 2026-12-03: the second device was registered with its management address alone and showed the two addresses the test framework gives it.
  const first = device('lb0', ['192.0.2.10/26', '192.0.2.70/26', '192.0.2.130/26']);
  const second = device('lb1', ['192.0.2.11/26']);
  assert.deepEqual(interfacesAfter(second, ['192.0.2.131', '192.0.2.71', '192.0.2.11'], inventory([first, second])), { interfaces: ['192.0.2.11/26', '192.0.2.71/26', '192.0.2.131/26'] });
  const wide = device('console', ['192.0.2.200/24']);
  assert.deepEqual(interfacesAfter(second, ['192.0.2.11', '192.0.2.12'], inventory([first, second, wide])), { interfaces: ['192.0.2.11/26', '192.0.2.12/26'] }, 'the /26 that holds it, not the /24 around it');
});

test('an address it no longer shows leaves the registration; the order of what stays is kept', () => {
  const lb = device('lb0', ['192.0.2.10/26', '192.0.2.74/26', '192.0.2.130/26']);
  assert.deepEqual(interfacesAfter(lb, ['192.0.2.130', '192.0.2.10'], inventory([lb])), { interfaces: ['192.0.2.10/26', '192.0.2.130/26'] });
});

test('an address that lies in no registered network is not written: nothing changes for the device, and the address is named', () => {
  const lb = device('lb0', ['192.0.2.10/26']);
  assert.deepEqual(interfacesAfter(lb, ['192.0.2.10', '198.51.100.7', '192.0.2.11'], inventory([lb])), { unplaced: ['198.51.100.7'] });
});

test('only the families a reading holds are compared: a probe that reads IPv4 alone leaves the registered IPv6 addresses, and a reading with no address changes nothing', () => {
  const lb = device('lb0', ['192.0.2.10/26', '2001:db8::10/64']);
  assert.equal(interfacesAfter(lb, ['192.0.2.10'], inventory([lb])), null);
  assert.deepEqual(interfacesAfter(lb, ['192.0.2.10', '192.0.2.11'], inventory([lb])), { interfaces: ['192.0.2.10/26', '2001:db8::10/64', '192.0.2.11/26'] });
  assert.deepEqual(interfacesAfter(lb, ['192.0.2.10', '2001:db8::11'], inventory([lb])), { interfaces: ['192.0.2.10/26', '2001:db8::11/64'] }, 'an IPv6 address read replaces the one no longer shown');
  assert.equal(interfacesAfter(lb, [], inventory([lb])), null);
  assert.equal(interfacesAfter(lb, ['not an address'], inventory([lb])), null);
});
