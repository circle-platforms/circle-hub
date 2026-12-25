import assert from 'node:assert/strict';
import { test } from 'node:test';
import { absentOnly } from './absent-only.ts';
import { planDisclosuresOf } from './delivery.ts';
import { goodData } from './test-support.ts';

const step = (line: string, object = 'dut0') => ({ object, method: 'cmd', args: [line], keywords: {} }), quote = { reference: `src:${'a'.repeat(64)}/kityminder@1/n/e`, text: '合成期望' };
const of = (steps: object[], ...expects: Array<[number, string, 'not_found'?]>) => absentOnly({ steps, expects: expects.map(([after, text, op]) => ({ after, text, quote, ...(op ? { op } : {}) })) } as unknown as Parameters<typeof absentOnly>[0]).map((one) => [one.step, one.object, one.command, one.text]);

test('a check that a text is absent is listed where the plan does not show that the output could have had it', () => {
  const steps = [step('widget rule r1'), step('show rule'), step('no widget rule r1'), step('show log'), step('show rule'), step('show rule', 'dut1')];
  assert.deepEqual(of(steps, [4, 'r1', 'not_found']), [[4, 'dut0', 'show log', 'r1']], 'a log that is off has it no more either');
  assert.deepEqual(of(steps, [2, 'r1'], [4, 'r1', 'not_found'], [5, 'r1', 'not_found'], [6, 'r1', 'not_found']), [[4, 'dut0', 'show log', 'r1'], [6, 'dut1', 'show rule', 'r1']], 'the same command on the same object had it before');
  assert.deepEqual(of([step('show rule'), step('widget rule r1'), step('show rule')], [1, 'r1', 'not_found'], [3, 'r1']), [], 'looked for before the rule was made, and found then');
  assert.deepEqual(of(steps, [4, 'started'], [4, 'r1', 'not_found']), [], 'an empty output does not pass');
  assert.deepEqual(of(steps, [2, 'r2'], [5, 'r1', 'not_found'], [5, 'r1', 'not_found']).length, 2, 'another text says nothing of this one');
});

test('what a delivery tells of its plans has these checks, of a plan in steps and of one that says nothing of them', () => {
  const submission = (expects: object[]) => ({ items: [{ item: 'doc:1', slots: { plan: [{ data: { ...goodData(), steps: [step('show log')], expects } }] } }] });
  assert.deepEqual(planDisclosuresOf(submission([{ after: 1, op: 'not_found', text: 'r1', quote }]), 'doc:1').absent, [{ step: 1, object: 'dut0', command: 'show log', text: 'r1' }]);
  assert.deepEqual(planDisclosuresOf(submission([{ after: 1, text: 'r1', quote }]), 'doc:1').absent, []);
  assert.deepEqual(planDisclosuresOf({ items: [] }, 'doc:1').absent, []);
});
