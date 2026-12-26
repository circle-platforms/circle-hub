import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bedFacts } from './bed.ts';
import { hostsAway, renderBedFactsLines } from './authoring-brief.ts';
import { assertEnglish } from '../testing/english.ts';

const bed = { name: 'synthetic', devices: [
  { name: 'dut0', type: 'load-balancer', ipv4: [{ address: '192.0.2.70', subnet: '192.0.2.0/24', family: 'ipv4' }, { address: '198.51.100.70', subnet: '198.51.100.0/24', family: 'ipv4' }], ipv6: [] },
  { name: 'client1', type: 'client', ipv4: [{ address: '192.0.2.11', subnet: '192.0.2.0/24', family: 'ipv4' }], ipv6: [] },
  { name: 'router1', type: 'router', ipv4: [{ address: '192.0.2.12', subnet: '192.0.2.0/24', family: 'ipv4' }], ipv6: [] },
], services: [] } as unknown as Parameters<typeof bedFacts>[0];

test('each listener candidate is shown with the hosts of its own segment that can reach it', () => {
  const facts = bedFacts({ ...bed, devices: [...bed.devices, { name: 'spare', type: 'server', ipv4: [], ipv6: [] }] } as unknown as typeof bed);
  const onShared = facts.listeners.find((row) => row.device === 'dut0' && row.address === '192.0.2.70');
  assert.deepEqual(onShared?.triggers.map((row) => `${row.device}@${row.address}`), ['client1@192.0.2.11', 'router1@192.0.2.12']);
  assert.deepEqual(facts.blind.filter((row) => row.address === '198.51.100.70').map((row) => `${row.device}@${row.address}`), ['dut0@198.51.100.70']);
  assert.equal(facts.listeners.some((row) => row.address === '198.51.100.70'), false);
  const lines = renderBedFactsLines({ facts_status: 'ok', bed_name: 'synthetic', segments: facts.segments, listeners: facts.listeners, blind: facts.blind, backends: facts.backends, unknowns: facts.unknowns, trigger_types: ['client', 'router'], forbidden_combinations: [], execution_failure_markers: [] } as unknown as Parameters<typeof renderBedFactsLines>[0]).join('\n');
  assertEnglish(lines);
  assert.match(lines, /spare \(the inventory gives it no interface address/);
  assert.match(lines, /Listeners \(in parentheses: same-subnet trigger hosts\)/);
  assert.match(lines.replace(/\n\s*/g, ''), /dut0@192\.0\.2\.70 \(client1@192\.0\.2\.11, router1@192\.0\.2\.12\)/);
  assert.match(lines.replace(/\n\s*/g, ''), /Blind addresses[^·]*dut0@198\.51\.100\.70/, 'an address no host shares a segment with stays a blind spot');
});

test('a trigger host that shares no segment with the device is named, for the route back that its requests need', () => {
  const member = (device: string, type: string, address: string) => ({ device, type, address });
  const segments = [
    { subnet: '192.0.2.0/24', family: 'ipv4' as const, members: [member('dut0', 'load-balancer', '192.0.2.10'), member('near', 'client', '192.0.2.20'), member('gw', 'router', '192.0.2.1')] },
    { subnet: '198.51.100.0/24', family: 'ipv4' as const, members: [member('far', 'client', '198.51.100.20'), member('near', 'client', '198.51.100.21'), member('gw', 'router', '198.51.100.1')] },
  ];
  assert.deepEqual(hostsAway({ segments, trigger_types: ['client', 'router'] }), [{ device: 'far', addresses: ['198.51.100.20'] }]);
  assert.deepEqual(hostsAway({ segments: [segments[1]!], trigger_types: ['client'] }), [], 'no device under test in the family: nothing is said');
});
