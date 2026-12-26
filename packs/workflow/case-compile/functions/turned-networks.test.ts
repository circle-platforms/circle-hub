import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnedNetworks } from './turned-networks.ts';

const call = (line: string) => ({ object: 'seat0', method: 'command', args: [line], keywords: {} });
const record = (...lines: string[]) => ({ test_inputs: { actions: lines.map((text) => ({ text })) } });
const plan = (lines: string[], changed: Array<[string, string]>) => ({ steps: lines.map(call), replacements: changed.filter(([from]) => !from.includes('/')).map(([from, to]) => ({ case: from, bed: to })), recomposition: { rebindings: changed.map(([from, to]) => ({ slot: 'x', from, to, source_of_value: 'custom' })) } });

test('a plan that puts an address of the author on the other side of a network of the author is told so, with every address that has a place in it', () => {
  const author = record('widget rule r1 "2001:db8:43::9/128" 1');
  const turned = plan(['widget rule r1 "2001:db8:3::71/128" 1', 'widget host 2001:db8:3::71'], [['2001:db8:43::9/128', '2001:db8:3::71'], ['2001:db8:43::20', '2001:db8:3::71']]);
  assert.deepEqual(turnedNetworks(author, turned), ["The plan has 2001:db8:3::71/128 in the place of the author's 2001:db8:43::9/128. The author's 2001:db8:43::20 lies outside 2001:db8:43::9/128, but 2001:db8:3::71, which stands in its place, lies inside 2001:db8:3::71/128."]);
  const right = plan(['widget rule r1 "2001:db8:3::70/128" 1', 'widget host 2001:db8:3::71'], [['2001:db8:43::9/128', '2001:db8:3::70'], ['2001:db8:43::20', '2001:db8:3::71']]);
  assert.deepEqual(turnedNetworks(author, right), []);
  const both = plan(['widget rule r1 198.51.100.0/24 1', 'widget host 198.51.100.7', 'widget host 203.0.113.5'], [['192.0.2.0/24', '198.51.100.0'], ['192.0.2.17', '198.51.100.7'], ['192.0.2.9', '203.0.113.5']]);
  assert.deepEqual(turnedNetworks(record('widget rule r1 192.0.2.0/24 1'), both), ["The plan has 198.51.100.0/24 in the place of the author's 192.0.2.0/24. The author's 192.0.2.9 lies inside 192.0.2.0/24, but 203.0.113.5, which stands in its place, lies outside 198.51.100.0/24. The author's 192.0.2.17 lies inside 192.0.2.0/24, and 198.51.100.7, which stands in its place, lies inside 198.51.100.0/24."], 'an address that keeps its side is named as well');
});

test('nothing is told where the plan keeps the network or the address, changes one into several, or writes the same network in another way', () => {
  const author = record('widget rule r1 192.0.2.0/24 1');
  assert.deepEqual(turnedNetworks(author, plan(['widget rule r1 192.0.2.0/24 1', 'widget host 203.0.113.5'], [['192.0.2.9', '203.0.113.5']])), []);
  assert.deepEqual(turnedNetworks(author, plan(['widget rule r1 198.51.100.0/24 1', 'widget host 192.0.2.9'], [['192.0.2.0/24', '198.51.100.0']])), []);
  assert.deepEqual(turnedNetworks(author, plan(['widget rule r1 198.51.100.0/24 1', 'widget host 203.0.113.5', 'widget host 198.51.100.7'], [['192.0.2.0/24', '198.51.100.0'], ['192.0.2.9', '203.0.113.5'], ['192.0.2.9', '198.51.100.7']])), []);
  assert.deepEqual(turnedNetworks(record('widget rule r1 2001:db8:43::/64 1'), plan(['widget rule r1 2001:db8:43:0::/64 1'], [['2001:db8:43::9', '2001:db8:5::9']])), []);
  for (const data of [null, {}, { steps: [{ args: 'x' }, null] }]) assert.deepEqual(turnedNetworks(null, data), []);
});
