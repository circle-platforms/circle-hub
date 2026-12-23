import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSlots } from './slots.ts';
import { expandText } from './length-literals.ts';
import { addressesOf, callStrings, lengthAdvice, planAdvice } from './plan-advice.ts';

const TREE = new Set(['/commands/alpha/on', '/commands/alpha/off', '/commands/alpha/listen', '/commands/alpha/sub/enable', '/commands/alpha/sub/disable', '/commands/alpha/sub/key', '/commands/beta/listen']);
const base = { has: (path: string) => TREE.has(path), pairs: [['on', 'off'], ['enable', 'disable']] as Array<[string, string]> };

test('addresses are read as whole literals', () => {
  assert.deepEqual(addressesOf('probe @192.0.2.70 name A'), ['192.0.2.70']);
  assert.deepEqual(addressesOf('probe http://192.0.2.70:8080/x and 2001:db8::70'), ['192.0.2.70', '2001:db8::70']);
  assert.deepEqual(addressesOf('version 1.2.3.4.5 at 12:30:45'), []);
  assert.deepEqual(addressesOf('alpha listen 192.0.2.701'), []);
});

test('a slice of a script is no address, however short an address can be', () => {
  for (const text of ['print(x[::2])', 'd = data[1::2]', 'raw[5::]', 'y = x[a::b]', 'out = bytes(range(9))[::2]', 'm[0][::4]', "rows['k'][::2]", 'a[:, ::2]', 'a[len(b)::2]', 'v[i+1::2]', 'f"{x[::2]}"', 'x = "0a1b"[::2]', "p = 'a', '0a1b'[::2]", "echo 'h=d[::2]' >>/tmp/x.py", 'python3 -c "print(d[::8])"']) assert.deepEqual(addressesOf(text), [], text);
  for (const [text, address] of [['s.connect(("::2", 80))', '::2'], ["hosts['::2'] = 1", '::2'], ['PEERS = ["2001:db8::2", "::2"]', '2001:db8::2'], ['curl -g http://[::2]:80/', '::2'], ['curl -g http://[2001:db8::70]/x', '2001:db8::70'], ['connect("[::2]:80")', '::2'], ["for p in ('a', '[::2]:80'):", '::2'], ['socat - TCP6:[::2]:80', '::2'], ['ping6 fe80::2%eth0', 'fe80::2'], ['nc -6 ::2 80', '::2'], ['x[1:2] # at 2001:db8::2', '2001:db8::2'], ['peer[2001:db8::2]', '2001:db8::2']] as const) assert.equal(addressesOf(text)[0], address, text);
  assert.deepEqual(planAdvice({ ...base, device: ['alpha listen 192.0.2.70'], other: ['import socket\nframe = bytes(range(9))\nprint(frame[::2], frame[1::2])\n'] }), []);
});

test('a host that reaches an address configured under a feature whose switch was never set is told so once', () => {
  const advice = planAdvice({ ...base, device: ['alpha sub enable', 'alpha listen 192.0.2.70', 'alpha sub key "k" 1024', 'alpha sub disable'], other: ['probe @192.0.2.70 name', 'probe @192.0.2.70 other'] });
  assert.equal(advice.length, 1);
  assert.match(advice[0], /Host command accesses 192\.0\.2\.70/);
  assert.match(advice[0], /runs neither "alpha on" nor "alpha off"/);
  assert.doesNotMatch(advice[0], /\bmust\b|\bnever\b|\bdo not\b|\bforbid/i);
  assert.match(advice[0], /configured by "alpha listen"/);
});

test('the switch command itself, with either value, answers the advice', () => {
  for (const value of ['on', 'off']) assert.deepEqual(planAdvice({ ...base, device: ['alpha ' + value, 'alpha listen 192.0.2.70'], other: ['probe @192.0.2.70 name'] }), []);
});

test('a switch that names the object of the command answers the advice, one that names another does not', () => {
  const device = ['alpha listen vs1 192.0.2.70'], other = ['probe 192.0.2.70'];
  assert.deepEqual(planAdvice({ ...base, device: ['alpha on vs1', ...device], other }), []);
  assert.equal(planAdvice({ ...base, device: ['alpha on vs2', ...device], other }).length, 1);
});

test('what a host calls itself is no address of the device', () => {
  assert.deepEqual(planAdvice({ ...base, device: ['alpha sub key "k" 1024'], other: [`s.bind(('${[0, 0, 0, 0].join('.')}', 80))`, 'probe 127.0.0.1', 'probe 127.0.1.1:80', 'listen ::1'] }), []);
});

test('an address the host has itself reaches nothing of the device; from another host it does', () => {
  const device = ['alpha listen 192.0.2.70'], text = 'serve --bind 192.0.2.70 --also 192.0.2.99';
  assert.deepEqual(planAdvice({ ...base, device, other: [{ text, own: ['192.0.2.70', '192.0.2.99'] }] }), []);
  assert.equal(planAdvice({ ...base, device, other: [{ text, own: ['192.0.2.70'] }] }).length, 1);
  assert.equal(planAdvice({ ...base, device, other: [{ text, own: [] }] }).length, 2);
});

test('a nested switch is asked for only by a command under it', () => {
  const advice = planAdvice({ ...base, device: ['alpha on', 'alpha sub key 192.0.2.70'], other: ['probe 192.0.2.70'] });
  assert.equal(advice.length, 1);
  assert.match(advice[0], /"alpha sub enable" nor "alpha sub disable"/);
});

test('a feature without a switch in the tree gives no advice', () => {
  assert.deepEqual(planAdvice({ ...base, device: ['beta listen 192.0.2.70'], other: ['probe @192.0.2.70'] }), []);
});

test('an address no device command of the case configured is named, and the plan is not refused for it', () => {
  const advice = planAdvice({ ...base, device: ['alpha on', 'alpha listen 192.0.2.71'], other: ['probe name @192.0.2.70', 'probe @2001:db8::70 name'] });
  assert.equal(advice.length, 2);
  assert.match(advice[0], /192\.0\.2\.70, which does not appear in any device command/);
  for (const line of advice) assert.doesNotMatch(line, /\bmust\b|\bnever\b|\bdo not\b|\bforbid/i);
  assert.match(advice[1], /2001:db8::70/);
});

test('an address no device command of the plan holds is said together with the ready plans of the same compilation that do hold it', () => {
  const siblings = [
    { path: 'cases/01/ready/01.json', device: ['alpha on', 'alpha listen 192.0.2.70'] },
    { path: 'cases/02/ready/02.json', device: ['alpha on', 'alpha listen 192.0.2.71'] },
    { path: 'cases/03/ready/03.json', device: ['alpha listen 192.0.2.70 53'] },
    { path: 'cases/05/ready/05.json', device: ['alpha listen 192.0.2.70'] },
  ];
  const advice = planAdvice({ ...base, device: ['alpha sub key "k" 1024'], other: ['probe @192.0.2.70 name', 'probe @192.0.2.99 name'], siblings });
  assert.equal(advice.length, 2);
  assert.equal(advice[0], 'Host command accesses 192.0.2.70, which does not appear in any device command of this plan; devices are reset before each case. Ready plans in this compile containing 192.0.2.70: cases/01/ready/01.json, cases/03/ready/03.json.');
  assert.equal(advice[1], 'Host command accesses 192.0.2.99, which does not appear in any device command of this plan; devices are reset before each case.', 'no ready plan holds this one, so nothing is added');
  for (const line of advice) assert.doesNotMatch(line, /\bmust\b|\bnever\b|\bdo not\b|\bforbid/i);
});

test('a plan without host commands or without addresses gives no advice', () => {
  assert.deepEqual(planAdvice({ ...base, device: ['alpha listen 192.0.2.70'], other: [] }), []);
  assert.deepEqual(planAdvice({ ...base, device: ['alpha listen 192.0.2.70'], other: ['wait 5'] }), []);
});

// Long names of a fixed length: the same fixed parts with two lengths in one plan are said once, with where each length is used.
const NEXT_STEP = 'Use one placeholder if they name the same object, or keep them distinct if intentional.';
const long = (placeholder: string) => expandText(placeholder).text;
const at = (path: string) => `/slots/plan/0/data/${path}`;

test('names that share their fixed parts and differ in length are one line: the lengths, where each is used, and what to do about it', () => {
  const advice = lengthAdvice([
    { pointer: at('steps/0/args/0'), text: `widget host ${long('{{domain:200|pfx|sfx}}')}` },
    { pointer: at('steps/1/args/0'), text: `show ${long('{{domain:200|pfx|sfx}}')} ${long('{{domain:200|pfx|sfx}}')}` },
    { pointer: at('steps/2/args/0'), text: `no widget host ${long('{{domain:204|pfx|sfx}}')}` },
    { pointer: at('steps/3/keywords/name'), text: long('{{domain:204|pfx|sfx}}') },
    { pointer: at('steps/4/args/0'), text: 'show host example.com' },
  ]);
  assert.deepEqual(advice, [`Fixed-length names with identical fixed parts appear in 2 lengths: 200 chars ({{domain:200|pfx|sfx}}) at ${at('steps/0/args/0')}, ${at('steps/1/args/0')}; 204 chars ({{domain:204|pfx|sfx}}) at ${at('steps/2/args/0')}, ${at('steps/3/keywords/name')}. ${NEXT_STEP}`]);
  assert.doesNotMatch(advice[0]!, /\bmust\b|\bnever\b|\bdo not\b|\bforbid/i, 'it says what the plan holds and leaves the decision to the writer');
});

test('one length, other fixed parts, ordinary names and a name used twice in one string give no advice', () => {
  const same = long('{{domain:200|pfx|sfx}}');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: same }, { pointer: '/b', text: `x ${same}` }, { pointer: '/c', text: `${same} ${same}` }]), [], 'the same length everywhere');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: long('{{domain:200|pfx|sfx}}') }, { pointer: '/b', text: long('{{domain:204|other|sfx}}') }]), [], 'another prefix is another name');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: long('{{domain:200|pfx|sfx}}') }, { pointer: '/b', text: long('{{domain:204|pfx|end}}') }]), [], 'and so is another suffix');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: long('{{domain:200|pfx|sfx}}') }, { pointer: '/b', text: long('{{name:204|pfx.|.sfx}}') }]), [], 'and another kind');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: long('{{name:64}}') }, { pointer: '/b', text: long('{{name:70}}') }, { pointer: '/c', text: 'a'.repeat(10) }]).length, 1, 'plain names are told apart by their length too');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: 'pool_1 pool_22' }, { pointer: '/b', text: 'a.b.c.example.com' }, { pointer: '/c', text: long('{{name:15}}') }]), [], 'short names are not long names');
  assert.deepEqual(lengthAdvice([]), []);
});

test('each group of names is its own line, in order of their lengths, and a long list of places is cut with the count said', () => {
  const lines = lengthAdvice([
    { pointer: '/a', text: long('{{name:70|pool_}}') }, { pointer: '/b', text: long('{{name:64|pool_}}') },
    { pointer: '/c', text: long('{{domain:100|pfx|sfx}}') }, { pointer: '/d', text: long('{{domain:101|pfx|sfx}}') },
  ]);
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.startsWith('Fixed-length names with identical fixed parts appear in 2 lengths: 64 chars ({{name:64|pool_}}) at /b; 70 chars ({{name:70|pool_}}) at /a.'), lines[0]);
  assert.ok(lines[1]!.includes('100 chars ({{domain:100|pfx|sfx}}) at /c; 101 chars'), lines[1]);
  const many = lengthAdvice([...Array.from({ length: 8 }, (_, n) => ({ pointer: `/p/${n}`, text: long('{{name:64}}') })), { pointer: '/q', text: long('{{name:65}}') }]);
  assert.ok(many[0]!.includes('64 chars ({{name:64}}) at /p/0, /p/1, /p/2, /p/3, /p/4, /p/5 (8 total); 65 chars'), many[0]);
});

test('the strings a plan sends are found at the place they have in the plan file, for steps as for blocks', () => {
  const quote = { reference: `src:${'a'.repeat(64)}/kityminder@1/n/exp`, text: 'OK' };
  const flat = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [{ object: 'dut0', method: 'exec', args: ['one', 'two'], keywords: { name: 'three', wait: 5, 'a/b': 'four' } }] };
  const flatSlots = readSlots(flat);
  assert.ok(flatSlots.ok);
  assert.deepEqual(callStrings(flatSlots.slots, { slots: { plan: [{ data: flat }] } }), [
    { pointer: '/slots/plan/0/data/steps/0/args/0', text: 'one' }, { pointer: '/slots/plan/0/data/steps/0/args/1', text: 'two' },
    { pointer: '/slots/plan/0/data/steps/0/keywords/name', text: 'three' }, { pointer: '/slots/plan/0/data/steps/0/keywords/a~1b', text: 'four' },
  ]);
  assert.equal(callStrings(flatSlots.slots, { slots: { plan: { data: flat } } })[0]!.pointer, '/slots/plan/data/steps/0/args/0', 'a plan that is not in a list');
  assert.equal(callStrings(flatSlots.slots, { slots: { plan: [flat] } })[0]!.pointer, '/slots/plan/0/steps/0/args/0', 'and one that holds its slots itself');
  const blocks = {
    bucket: 'bed-a', steps: [], expects: [], replacements: [], block_context: { preconditions: [], causal_links: [{ from: 'b1', to: 'observe', quote }], responders: [] }, criteria: [],
    obligations: [{ expectation: quote.reference, status: 'asserted', assertions: ['a1'] }],
    blocks: [
      { id: 'b1', kind: 'CONFIG', call: { object: 'widget-seat', method: 'configure', args: ['widget health one'], keywords: {} } },
      { id: 'observe', kind: 'OBSERVE_ASSERT', call: { object: 'widget-seat', method: 'show', args: ['show widget'], keywords: {} }, assertions: [{ id: 'a1', output: 'observe', op: 'abs_found', literal: 'OK', quote, expectation: quote.reference }] },
    ],
  };
  const blockSlots = readSlots(blocks);
  assert.ok(blockSlots.ok, JSON.stringify(blockSlots));
  assert.deepEqual(callStrings(blockSlots.slots, { slots: { plan: [{ data: blocks }] } }), [
    { pointer: '/slots/plan/0/data/blocks/0/call/args/0', text: 'widget health one' }, { pointer: '/slots/plan/0/data/blocks/1/call/args/0', text: 'show widget' },
  ]);
});

test('the advice names both lengths of the shape of a real run: the shorter name alone and inside a longer token, the longer one only inside a longer token', () => {
  const right = long('{{domain:200|pfx|sfx}}'), wrong = long('{{domain:204|pfx|sfx}}');
  const advice = lengthAdvice([
    { pointer: at('steps/0/args/0'), text: `widget host ${right}` },
    { pointer: at('steps/1/args/0'), text: `widget host x1.${right}` },
    { pointer: at('steps/2/args/0'), text: `widget host x1.${wrong}` },
    { pointer: at('steps/3/args/0'), text: `widget host ${right}` },
  ]);
  assert.deepEqual(advice, [`Fixed-length names with identical fixed parts appear in 2 lengths: 200 chars ({{domain:200|pfx|sfx}}) at ${at('steps/0/args/0')}, ${at('steps/1/args/0')}, ${at('steps/3/args/0')}; 204 chars ({{domain:204|pfx|sfx}}) at ${at('steps/2/args/0')}. ${NEXT_STEP}`]);
  assert.equal(lengthAdvice([{ pointer: '/a', text: `x1.${right}` }, { pointer: '/b', text: `x1.${wrong}` }]).length, 1, 'tokens with the same extra characters and no name alone are one group of fixed parts as well');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: right }, { pointer: '/b', text: `x1.${right}` }]), [], 'the same name behind other characters is the same name');
  assert.deepEqual(lengthAdvice([{ pointer: '/a', text: right }, { pointer: '/b', text: `z${wrong}` }]), [], 'a name glued to a word is another name');
  assert.equal(lengthAdvice([{ pointer: '/a', text: right }, { pointer: '/b', text: `${right},${wrong}` }]).length, 1, 'and a token that holds both');
});
