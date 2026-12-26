import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { hostFileLines } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { authorWords, chooseSiblings, commandWords, neededShapes, planCommandLines, provedPlan, siblingNote, ownCommands, planCheckedLines } from './sibling-reference.ts';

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
  assert.equal(note, 'Plans of this compile that passed on the device and send commands of this case, each file with what was sent and checked, as steps and expects or as blocks at its top, and the scripts it names beside it: cases/00/plan/00.json (4 in common), cases/01/plan/01.json (2 in common). A pass says that the device took what the plan sends, not that its checks can fail');
  for (const path of ['cases/02/plan/02.json', 'cases/04/plan/04.json']) assert.equal(note.includes(path), false, `${path} is not named: it shares too little, or it has not passed on the device`);
  assert.equal(siblingNote(chooseSiblings(needed, siblings.slice(2, 3))), undefined, 'one shared shape is not enough to name a plan');
});

test('of a plan that passed on the device its calls, its checks and its scripts are shown, and no sentence of its writer', () => {
  const said = '合成的一句话', packed = 'QUJD'.repeat(60), call = { object: 'dut0', method: 'cmd_config', args: ['alpha listen 192.0.2.70'], keywords: { timeout: 5 } };
  const draft = { schema: 'plan-ir@1', item: 'n/c1', handling: 'handled', text: said, address_bindings: { '192.0.2.70': 'bed-a' }, block_context: { preconditions: [{ state: said }] },
    steps: [{ id: 's1', ...call, description: said, author_step_refs: ['a1'], precondition_locator: { reference: 'tree:synthetic' } }, { object: 'host1', method: 'shell', args: [`printf %s ${packed} | base64 -d > /x`], cleanup: true, description: said }],
    scripts: [{ name: 'peer.py', purpose: said, program: 'print(1)\n' }], expects: [{ text: 'up', after: 1, op: 'found', count: 2, min: 1, max: 9, basis: said, rationale: said, locator: { atom_id: said } }],
    blocks: [{ id: 'b1', kind: 'OBSERVE_ASSERT', description: said, call, assertions: [{ id: 'a1', output: 'b1', op: 'found', literal: 'up', expectation: said, criterion: said }] }] };
  const { text: shown, files } = provedPlan(draft);
  assert.deepEqual(JSON.parse(shown), { address_bindings: draft.address_bindings, steps: [{ ...call, precondition_locator: { reference: 'tree:synthetic' } }, { object: 'host1', method: 'shell', args: ['printf %s ... (240 characters of a packed file) ... | base64 -d > /x'], cleanup: true }],
    scripts: [{ name: 'peer.py' }], expects: [{ text: 'up', after: 1, op: 'found', count: 2, min: 1, max: 9 }], blocks: [{ id: 'b1', kind: 'OBSERVE_ASSERT', call, assertions: [{ id: 'a1', output: 'b1', op: 'found', literal: 'up' }] }] });
  assert.deepEqual(files, [{ name: 'peer.py', text: 'print(1)\n' }], 'a script is a file beside the plan, as in a draft');
  assert.equal(shown.split('\n').filter((line) => line.startsWith('  {')).length, 5, 'one line for each step, script, check and block');
  assert.deepEqual(JSON.parse(provedPlan({ slots: { plan: [{ text: said, data: { steps: [{ ...call, description: said }], blocks: [] } }] } }).text), { steps: [call] }, 'the plan as it was sent is read as well');
});

test('a file that a sent plan carries in parts stands whole beside the plan that is shown, and the checks name their steps without the parts', () => {
  const long = '# a line\n'.repeat(400), short = 'x = 1\n', host = (line: string) => ({ object: 'host1', method: 'shell', args: [line], keywords: {} }), check = (after: number) => ({ text: 'up', after });
  const packed = gzipSync(long).toString('base64'), zipped = ['>', '>>'].map((how, n) => `printf %s ${n === 0 ? packed.slice(0, 20) : packed.slice(20)} ${how}/tmp/b.py.b64${n === 0 ? '' : ' && base64 -d </tmp/b.py.b64 | gzip -d >/tmp/b.py && rm -f /tmp/b.py.b64 && python3 -m py_compile /tmp/b.py'}`);
  const sent = (steps: object[], expects: object[]) => provedPlan({ slots: { plan: [{ text: '', data: { steps, expects, blocks: [] } }] } }), lines = hostFileLines('/tmp/a.py', long);
  assert.ok(lines.length > 1);
  const { text, files } = sent([...lines.map(host), host('ls /tmp'), ...zipped.map(host), ...hostFileLines('/tmp/c.txt', short).map(host), host('cat /tmp/c.txt')], [check(lines.length + 1), check(lines.length + 5)]);
  const file = (value: object) => ({ object: 'host1', method: 'shell', args: [], keywords: {}, file: value });
  assert.deepEqual(JSON.parse(text), { steps: [file({ path: '/tmp/a.py', from: 'a.py' }), host('ls /tmp'), file({ path: '/tmp/b.py', from: 'b.py' }), file({ path: '/tmp/c.txt', content: short }), host('cat /tmp/c.txt')], expects: [check(2), check(5)] });
  assert.deepEqual(files, [{ name: 'a.py', text: long }, { name: 'b.py', text: long }]);
  const both = sent([...hostFileLines('/tmp/a.py', long), ...hostFileLines('/tmp/a.py', long + '# b\n')].map(host), []);
  assert.deepEqual(both.files.map((one) => one.name), ['a.py', '2_a.py'], 'two texts under one name are two files');
  assert.deepEqual(JSON.parse(sent([host(lines[0]!), host('ls')], []).text), { steps: [host('ls')] }, 'of a file that is never completed nothing is shown');
});

test('a related case can be found from a secondary prerequisite of the same action', () => {
  const parts = [{source_refs:['widget open a']}, {source_refs:['widget enable b']}];
  assert.deepEqual([...neededShapes([], {record:{preconditions:[{...parts[0],parts}]}})], ['widget open a','widget enable b']);
});

test('the plans that check the output of the case\'s own commands come first, those that only send them next, and the set-up all cases share decides last', () => {
  const setUp = ['pool create p1', 'pool member p1 192.0.2.7', 'port open 80'], needed = new Set(['pool create p1', 'pool member p1', 'port open']);
  const plan = (reads: string[], checks: string[], more: string[] = []) => ({ slots: { plan: [{ data: { steps: [...setUp, ...more, ...reads, ...checks].map((line) => ({ args: [line] })), expects: checks.map((_, n) => ({ after: setUp.length + more.length + reads.length + n + 1, text: 'x' })) } }] } });
  const sibling = (path: string, one: unknown, devicePassed = true) => ({ path, lines: planCommandLines(one), checked: planCheckedLines(one), devicePassed });
  const siblings = [
    sibling('00', plan(['show pool table 100 "vs=a1"'], [], ['pool weight p1 3', 'pool probe p1 on'])), sibling('05', plan([], ['show pool table'])),
    sibling('62', plan([], ['show pool table 50 "rs=b1"'])), sibling('63', plan([], ['show pool table 100 "vs=c1"'])), sibling('64', plan([], ['show pool table 100 "vs=d1"']), false)];
  const names = (own: string[], limit = 2) => chooseSiblings(needed, siblings, { commands: own }, limit).map((row) => row.path);
  assert.deepEqual(names(['show pool table 100 "vs=v1"'], 4), ['63', '62', '05', '00'], 'the same keyword, then a number, then the same command, then a plan that only sends it; one that never passed is no model');
  assert.deepEqual(names(['show pool table']), ['05', '62'], 'as the case writes it');
  assert.deepEqual(names([]), ['00', '05'], 'without a command of its own the shared set-up decides, as before');
  assert.match(siblingNote(chooseSiblings(needed, siblings, { commands: ['show pool table "vs=v1"'] }))!, /63 \(sends "show pool table", as the steps of this case do; 3 in common\)/);
});

test('the commands of a case are those its recomposition gives for the author\'s steps, and a plan checks what an assertion, a kept text or a comparison reads', () => {
  assert.deepEqual(ownCommands({ record: { test_inputs: { actions: [{ adaptation: { commands: ['show a b', 3] } }, { adaptation: null }, {}] } } }), ['show a b']);
  assert.deepEqual([ownCommands(null), ownCommands({ record: {} })], [[], []]);
  const blocks = [{ id: 'q1', kind: 'OBSERVE_ASSERT', call: { args: ['show one'] }, assertions: [{ text: 'x' }] }, { id: 'q2', kind: 'STEP', call: { args: ['show two'] }, assertions: [] },
    { id: 'q3', kind: 'CAPTURE_OUTPUT', output: 'kept', call: { args: ['show three'] } }, { id: 'q4', kind: 'SELECT_CELL', input_register: 'kept' }];
  assert.deepEqual(planCheckedLines({ slots: { plan: [{ data: { blocks } }] } }), ['show one', 'show three']);
});

test('of plans that check the same command the one whose author asks for the same comes first, then the nearest in the mind map, and the note says what the author of each wrote', () => {
  const item = (steps: string, expected: string, path: string[]) => ({ fields: { path, atoms: [{ kind: 'action', text: steps }, { kind: 'expectation', text: expected }, { kind: 'label', text: 'x' }] } });
  const plan = { slots: { plan: [{ data: { steps: [{ args: ['show pool table'] }], expects: [{ after: 1, text: 'x' }] } }] } };
  const sibling = (path: string, author: unknown) => ({ path, lines: planCommandLines(plan), checked: planCheckedLines(plan), author: authorWords(author), devicePassed: true });
  const siblings = [
    sibling('03', item('检查表格里的端口', '显示正确', ['r', 'table', 'columns'])), sibling('11', item('上限设为 1，服务端开出第二个流', '给出错误码', ['r', 'limits', 'b'])),
    sibling('21', item('上限设为 1，客户端开出第二个流', '给出错误码', ['r', 'limits', 'a'])), sibling('40', item('上限设为 1，客户端开出第二个流', '给出错误码', ['r', 'other', 'a']))];
  const author = authorWords(item('上限设为 1，客户端再开出第二个流', '给出错误码', ['r', 'limits', 'c']));
  const chosen = chooseSiblings(new Set(), siblings, { commands: ['show pool table'], author }, 4);
  assert.deepEqual(chosen.map((row) => row.path), ['21', '40', '11', '03']);
  assert.deepEqual(chooseSiblings(new Set(), siblings, { commands: ['show pool table'] }, 4).map((row) => row.path), ['03', '11', '21', '40'], 'without the sentences the order is that of the numbers');
  assert.deepEqual(chooseSiblings(new Set(), siblings, { author }), [], 'a like sentence alone is no reason to show a plan');
  assert.match(siblingNote(chosen.slice(0, 1))!, /0 in common\. What its author wrote: "上限设为 1，客户端开出第二个流", expected: "给出错误码"\)/);
  assert.deepEqual([authorWords(null), authorWords({ fields: { atoms: [] } })], [null, null]);
});
