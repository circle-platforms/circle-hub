import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseSiblings, commandWords, neededShapes, planCommandLines, provedPlan, siblingNote } from './sibling-reference.ts';

const cited = ['alpha zone sign', 'show alpha zone'];
const record = { receipt: 'rec:synthetic', record: { preconditions: [{ atom_id: 'a1', status: 'missing', prerequisites: ['alpha on', 'alpha listen 192.0.2.70', 'alpha pool name "p" 1', '由测试环境提供上级服务'], source_refs: [] }] } };
const flat = (...lines: string[]) => ({ slots: { plan: [{ data: { blocks: [], steps: lines.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line] })) } }] } });
const blocks = (...lines: string[]) => ({ slots: { plan: [{ data: { steps: [], blocks: lines.map((line, index) => ({ id: 'b' + index, kind: 'CONFIG', call: { object: 'dut0', method: 'cmd_config', args: [line] } })) } }] } });

test('command words stop at the first value', () => {
  assert.deepEqual(commandWords('alpha pool name "p" 1'), ['alpha', 'pool', 'name']);
  assert.deepEqual(commandWords('alpha listen 192.0.2.70'), ['alpha', 'listen']);
  assert.deepEqual(commandWords('"quoted first"'), []);
});

test('what a case needs is the commands its brief cites, as the writer handed them over, and the prerequisites of its record', () => {
  const needed = neededShapes(cited, record);
  for (const shape of ['alpha zone sign', 'show alpha zone', 'alpha on', 'alpha listen', 'alpha pool name']) assert.ok(needed.has(shape), shape);
  assert.equal(needed.size, 5, 'one shape for each command');
  assert.equal([...needed].some((shape) => /由测试环境/.test(shape)), false, 'prose is no command');
  assert.deepEqual([...neededShapes([], null)], []);
});

test('the command texts of a plan are read from flat steps and from blocks', () => {
  assert.deepEqual(planCommandLines(flat('alpha on', 'alpha listen 192.0.2.70')), ['alpha on', 'alpha listen 192.0.2.70']);
  assert.deepEqual(planCommandLines(blocks('alpha on')), ['alpha on']);
  assert.deepEqual(planCommandLines({}), []);
});

test('plans that passed on the device and share at least two command shapes are offered, at most two', () => {
  const needed = neededShapes(cited, record);
  const siblings = [
    { path: 'cases/00/plan/00.json', lines: planCommandLines(flat('alpha on', 'alpha listen 192.0.2.71', 'alpha pool name "q" 1', 'alpha zone sign "z"')), devicePassed: true },
    { path: 'cases/01/plan/01.json', lines: planCommandLines(blocks('alpha on', 'alpha listen 192.0.2.72')), devicePassed: true },
    { path: 'cases/02/plan/02.json', lines: planCommandLines(flat('beta on', 'alpha on')), devicePassed: true },
    { path: 'cases/04/plan/04.json', lines: planCommandLines(flat('alpha on', 'alpha listen 192.0.2.73', 'alpha pool name "r" 2')), devicePassed: false },
  ];
  const chosen = chooseSiblings(needed, siblings);
  assert.deepEqual(chosen.map((row) => row.path), ['cases/00/plan/00.json', 'cases/01/plan/01.json']);
  assert.equal(chosen[0].devicePassed, true);
  const note = siblingNote(chosen)!;
  const at = (path: string) => note.indexOf(path);
  assert.ok(at('cases/00/plan/00.json') >= 0 && at('cases/00/plan/00.json') < at('cases/01/plan/01.json'), 'the plan that shares more commands is named first');
  for (const path of ['cases/02/plan/02.json', 'cases/04/plan/04.json']) assert.equal(note.includes(path), false, `${path} is not named: it shares too little, or it has not passed on the device`);
  assert.equal(siblingNote(chooseSiblings(needed, siblings.slice(2, 3))), undefined, 'one shared shape is not enough to name a plan');
});

test('of a plan that passed on the device its calls, its checks and its scripts are shown, and no sentence of its writer', () => {
  const said = '合成的一句话', packed = 'QUJD'.repeat(60), call = { object: 'dut0', method: 'cmd_config', args: ['alpha listen 192.0.2.70'], keywords: { timeout: 5 } };
  const draft = { schema: 'plan-ir@1', item: 'n/c1', handling: 'handled', text: said, address_bindings: { '192.0.2.70': 'bed-a' }, block_context: { preconditions: [{ state: said }] },
    steps: [{ id: 's1', ...call, description: said, author_step_refs: ['a1'], precondition_locator: { reference: said } }, { object: 'host1', method: 'shell', args: [`printf %s ${packed} | base64 -d > /x`], cleanup: true, description: said }],
    scripts: [{ name: 'peer.py', purpose: said, program: 'print(1)\n' }], expects: [{ text: 'up', after: 1, op: 'found', count: 2, basis: said, rationale: said, locator: { atom_id: said } }],
    blocks: [{ id: 'b1', kind: 'OBSERVE_ASSERT', description: said, call, assertions: [{ id: 'a1', output: 'b1', op: 'found', literal: 'up', expectation: said, criterion: said }] }] };
  const shown = provedPlan(draft);
  assert.deepEqual(JSON.parse(shown), { address_bindings: draft.address_bindings, steps: [call, { object: 'host1', method: 'shell', args: ['printf %s ... (240 characters of a packed file) ... | base64 -d > /x'], cleanup: true }],
    scripts: [{ name: 'peer.py', program: 'print(1)\n' }], expects: [{ text: 'up', after: 1, op: 'found', count: 2 }], blocks: [{ id: 'b1', kind: 'OBSERVE_ASSERT', call, assertions: [{ id: 'a1', output: 'b1', op: 'found', literal: 'up' }] }] });
  assert.equal(shown.split('\n').filter((line) => line.startsWith('  {')).length, 5, 'one line for each step, script, check and block');
  assert.deepEqual(JSON.parse(provedPlan({ slots: { plan: [{ text: said, data: { steps: [{ ...call, description: said }], blocks: [] } }] } })), { steps: [call] }, 'the plan as it was sent is read as well');
});

test('a related case can be found from a secondary prerequisite of the same action', () => {
  const parts = [{source_refs:['widget open a']}, {source_refs:['widget enable b']}];
  assert.deepEqual([...neededShapes([], {record:{preconditions:[{...parts[0],parts}]}})], ['widget open a','widget enable b']);
});
