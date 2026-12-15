import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseSiblings, commandWords, neededShapes, planCommandLines, siblingNote } from './sibling-reference.ts';

const brief = ['# Writing brief 03: 合成', '', '## Commands the recomposition names (2)', '', '### alpha zone sign', '# /commands/alpha/zone/sign', '· 引用 tree:…', '### show alpha zone', '', '## Plan-file shell for this case', '### not a command of the record'].join('\n');
const record = { receipt: 'rec:synthetic', record: { preconditions: [{ atom_id: 'a1', status: 'missing', prerequisites: ['alpha on', 'alpha listen 192.0.2.70', 'alpha pool name "p" 1', '由测试环境提供上级服务'], source_refs: [] }] } };
const flat = (...lines: string[]) => ({ slots: { plan: [{ data: { blocks: [], steps: lines.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line] })) } }] } });
const blocks = (...lines: string[]) => ({ slots: { plan: [{ data: { steps: [], blocks: lines.map((line, index) => ({ id: 'b' + index, kind: 'CONFIG', call: { object: 'dut0', method: 'cmd_config', args: [line] } })) } }] } });

test('command words stop at the first value', () => {
  assert.deepEqual(commandWords('alpha pool name "p" 1'), ['alpha', 'pool', 'name']);
  assert.deepEqual(commandWords('alpha listen 192.0.2.70'), ['alpha', 'listen']);
  assert.deepEqual(commandWords('"quoted first"'), []);
});

test('what a case needs is read from its brief section and from the prerequisites of its record', () => {
  const needed = neededShapes(brief, record);
  for (const shape of ['alpha zone sign', 'show alpha zone', 'alpha on', 'alpha listen', 'alpha pool name']) assert.ok(needed.has(shape), shape);
  assert.equal(needed.size, 5, 'one shape for each command');
  assert.equal([...needed].some((shape) => shape.startsWith('not a')), false, 'a heading of another section is not a command of the record');
  assert.equal([...needed].some((shape) => /由测试环境/.test(shape)), false, 'prose is no command');
  assert.deepEqual([...neededShapes('', null)], []);
});

test('the command texts of a plan are read from flat steps and from blocks', () => {
  assert.deepEqual(planCommandLines(flat('alpha on', 'alpha listen 192.0.2.70')), ['alpha on', 'alpha listen 192.0.2.70']);
  assert.deepEqual(planCommandLines(blocks('alpha on')), ['alpha on']);
  assert.deepEqual(planCommandLines({}), []);
});

test('plans that share at least two command shapes are offered, the device-judged first, at most two', () => {
  const needed = neededShapes(brief, record);
  const siblings = [
    { path: 'cases/00/plan/00.json', lines: planCommandLines(flat('alpha on', 'alpha listen 192.0.2.71', 'alpha pool name "q" 1', 'alpha zone sign "z"')), devicePassed: false },
    { path: 'cases/01/plan/01.json', lines: planCommandLines(blocks('alpha on', 'alpha listen 192.0.2.72')), devicePassed: true },
    { path: 'cases/02/plan/02.json', lines: planCommandLines(flat('beta on', 'alpha on')), devicePassed: true },
    { path: 'cases/04/plan/04.json', lines: planCommandLines(flat('alpha on', 'alpha listen 192.0.2.73', 'alpha pool name "r" 2')), devicePassed: false },
  ];
  const chosen = chooseSiblings(needed, siblings);
  assert.deepEqual(chosen.map((row) => row.path), ['cases/01/plan/01.json', 'cases/00/plan/00.json']);
  assert.equal(chosen[0].devicePassed, true);
  const note = siblingNote(chosen)!;
  assert.match(note, /cases\/01\/plan\/01\.json \(2 shared command shapes, passed on the device\), cases\/00\/plan\/00\.json \(4 shared command shapes\)/);
  assert.match(note, /^For reference:/);
  assert.doesNotMatch(note, /\b(?:must|never|always)\b|do not|copy this/i);
  assert.equal(siblingNote(chooseSiblings(needed, siblings.slice(2, 3))), undefined, 'one shared shape is not enough to name a plan');
});
