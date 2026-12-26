import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withDefaults, withoutDefaults } from './plan-defaults.ts';

const hex = (n: number): string => String(n).repeat(64), UP = `src:${hex(1)}/n/up`, THREE = `src:${hex(1)}/n/three`;
const caseOf = (results: Array<[string, string, string]>): { item: unknown; record: unknown } => ({
  item: { id: 'doc:01', fields: { expected_nodes: results.map(([, reference, text]) => ({ reference, text })), source_atoms: [{ id: 'a1', kind: 'action', text: 'ask', reference: `src:${hex(1)}/n/ask` }, ...results.map(([id, reference, text]) => ({ id, kind: 'expectation', text, reference }))] } },
  record: { traceability: { source_atoms: results.map(([id, quote_ref]) => ({ id, quote_ref })) }, expected_results: { slots: results.map(([id], n) => ({ slot_id: `e${n + 1}`, atom_id: id })) } },
});
const ONE = caseOf([['a2', UP, 'the widget is up']]), TWO = caseOf([['a2', UP, 'the widget is up'], ['a3', THREE, 'three hits']]);
const call = { object: 'ORBIT_0', method: 'command', args: ['demo show'], keywords: {} };
type Rows = Record<string, any>;

test('a check in a block needs its text alone where the case has one expected result, and the tables that repeat it are written', () => {
  const draft = { schema: 'plan-ir@1', item: 'doc:01', handling: 'handled', blocks: [{ id: 'look', kind: 'OBSERVE_ASSERT', description: '查看部件', call, assertions: [{ literal: 'state: up' }] }] };
  const { plan, problems } = withDefaults(draft, ONE.item, ONE.record) as { plan: Rows; problems: unknown[] };
  assert.deepEqual(problems, []);
  const criterion = plan.criteria[0].id;
  assert.deepEqual(plan.blocks[0].assertions, [{ id: 'look_1', output: 'look', op: 'found', literal: 'state: up', locator: { reference: UP }, expectation: UP, criterion }]);
  assert.deepEqual(plan.criteria, [{ id: criterion, expectation: UP, locator: { reference: UP }, kind: 'literal', operator: 'found', literal: 'state: up', rationale: '查看部件' }]);
  assert.deepEqual([plan.obligations, plan.slot_bindings], [[{ expectation: UP, status: 'asserted', assertions: ['look_1'] }], [{ slot: 'e1', assertions: ['look_1'] }]]);
  assert.equal((draft.blocks[0] as Rows).assertions[0].id, undefined, 'the draft itself stays as it was written');
});

test('what the program writes is left out of a draft for its next writer, and comes back the same; a table that says something else stays', () => {
  const counted = { literal: 'hit', count: 3, rationale: '三次命中', locator: { atom_id: 'a3' } }, aged = { literal: 's', op: 'number_before', min: 4, max: 9, locator: { atom_id: 'a3' } }, draft = { schema: 'plan-ir@1', item: 'doc:01', handling: 'handled', blocks: [{ id: 'look', kind: 'OBSERVE_ASSERT', description: '查看部件', call, assertions: [{ literal: 'state: up', locator: { atom_id: 'a2' } }, counted, aged] }] };
  const whole = withDefaults(draft, TWO.item, TWO.record).plan as Rows, short = withoutDefaults(whole, TWO.item, TWO.record) as Rows;
  assert.deepEqual([whole.criteria.map((one: Rows) => [one.kind, one.count, one.min, one.max]), Object.keys(short).sort()], [[['literal', undefined, undefined, undefined], ['count', 3, undefined, undefined], ['literal', undefined, 4, 9]], ['blocks', 'handling', 'item', 'schema']]);
  assert.deepEqual(withDefaults(short, TWO.item, TWO.record).plan, whole);
  const other = { ...whole, criteria: whole.criteria.map((one: Rows, n: number) => (n ? one : { ...one, literal: 'state: down' })) };
  assert.deepEqual((withoutDefaults(other, TWO.item, TWO.record) as Rows).criteria.map((one: Rows) => one.literal), ['state: down'], 'the check of the plan refuses it, and its writer sees it');
  const wider = { ...whole, criteria: whole.criteria.map((one: Rows) => (one.max === undefined ? one : { ...one, max: 90 })) };
  assert.deepEqual((withoutDefaults(wider, TWO.item, TWO.record) as Rows).criteria.map((one: Rows) => one.max), [90]);
  assert.equal(withoutDefaults(short, TWO.item, TWO.record), short, 'a draft that holds no copy is the same draft');
});

test('a check of a step takes the sentence of its step as the reason, and asks for one where there is none', () => {
  const draft = (step: Rows, expect: Rows) => withDefaults({ schema: 'plan-ir@1', item: 'doc:01', handling: 'handled', steps: [{ ...call, ...step }], expects: [{ after: 1, ...expect }] }, ONE.item, ONE.record) as { plan: Rows; problems: Array<{ pointer: string; message: string }> };
  assert.deepEqual(draft({ description: '查看部件' }, { text: 'state: up' }).plan.expects, [{ after: 1, text: 'state: up', locator: { reference: UP }, basis: 'model_judgment', rationale: '查看部件' }]);
  assert.deepEqual(draft({}, { text: 'widget is up' }).plan.expects, [{ after: 1, text: 'widget is up', locator: { reference: UP } }], 'words of the author need no reason');
  // So does a check with an op of its own, and one whose text the author wrote but not the range beside it.
  const reasoned = (expect: Rows): unknown[] => draft({ description: '查看部件' }, expect).plan.expects.map((one: Rows) => one.basis);
  assert.deepEqual([{ text: 'state: up', op: 'found_times', count: 2 }, { text: 'widget', op: 'number_after', min: 1, max: 9 }, { text: 'widget', op: 'found_times', count: 2 }].map(reasoned), [['model_judgment'], ['model_judgment'], [undefined]]);
  assert.match(draft({}, { text: 'widget', op: 'number_after', min: 1, max: 9 }).problems[0]!.message, /"widget" with a number from 1 to 9 does not stand in the expected result/);
  const [problem] = draft({}, { text: 'state: up' }).problems;
  assert.equal(problem!.pointer, '/expects/0/rationale');
  assert.match(problem!.message, /"state: up" does not stand in the expected result/);
});

test('with several expected results a check names its own, and one that nothing checks is named', () => {
  const draft = (assertions: Rows[]) => withDefaults({ schema: 'plan-ir@1', item: 'doc:01', handling: 'handled', blocks: [{ id: 'look', kind: 'OBSERVE_ASSERT', description: '查看部件', call, assertions }] }, TWO.item, TWO.record).problems.map((one) => [one.code, one.pointer, one.message]);
  const [unnamed] = draft([{ literal: 'state: up' }, { literal: 'hit', locator: { atom_id: 'a3' } }]);
  assert.deepEqual(unnamed!.slice(0, 2), ['invalid_ir', '/blocks/0/assertions/0/locator']);
  assert.match(unnamed![2]!, /a2 \("the widget is up"\), a3 \("three hits"\)/);
  const [open] = draft([{ literal: 'state: up', locator: { atom_id: 'a2' } }]);
  assert.deepEqual(open!.slice(0, 2), ['expectation_unchecked', '/blocks']);
  assert.match(open![2]!, /a3 \("three hits"\)/);
});

test('each sentence of a cell with several is an expected result of its own, with its own checks', () => {
  const CELL = `src:${hex(1)}/n/cell`, FIRST = '1. the pair is in step\n', SECOND = '2. the widget answers';
  // The cell stands once in expected_nodes. Its sentences are atoms and slots, each with the reference of the cell.
  const both = caseOf([['a4', CELL, FIRST], ['a5', CELL, SECOND]]) as { item: Rows; record: Rows };
  both.item.fields.expected_nodes = [{ reference: CELL, text: FIRST + SECOND }];
  const lower = (draft: Rows, { item, record }: { item: Rows; record: Rows } = both) => withDefaults({ schema: 'plan-ir@1', item: 'doc:01', handling: 'handled', ...draft }, item, record) as { plan: Rows; problems: Array<{ code: string; pointer: string; message: string }> };
  const steps = [{ ...call, description: '查看同步' }, { ...call, description: '查看部件' }], sync = { after: 1, text: 'in step' }, up = { after: 2, text: 'state: up' };

  const flat = lower({ steps, expects: [{ ...sync, locator: { atom_id: 'a4' } }, { ...up, locator: { atom_id: 'a5' } }, { ...up, text: 'answers', locator: { reference: CELL, span: [FIRST.length, (FIRST + SECOND).length] } }, { ...sync, locator: { reference: CELL, line_range: [1, 1] } }, { ...up, text: 'answers', locator: { reference: CELL, line_range: [2, 2], span: [3, 13] } }] });
  assert.deepEqual([flat.problems, flat.plan.slot_bindings], [[], [{ slot: 'e1', assertions: ['1', '4'] }, { slot: 'e2', assertions: ['2', '3', '5'] }]]);
  assert.deepEqual(flat.plan.expects.map((one: Rows) => one.basis), [undefined, 'model_judgment', undefined, undefined, undefined], 'the words of the author are looked for in the sentence that the check serves');

  const whole = lower({ blocks: [{ id: 'look', kind: 'OBSERVE_ASSERT', description: '查看两处', call, assertions: [{ locator: { reference: CELL, line_range: [1, 1] } }, { locator: { atom_id: 'a5' } }] }] });
  assert.deepEqual([whole.problems, whole.plan.slot_bindings], [[], [{ slot: 'e1', assertions: ['look_1'] }, { slot: 'e2', assertions: ['look_2'] }]]);
  assert.deepEqual(whole.plan.criteria.map((one: Rows) => one.literal), ['1. the pair is in step', SECOND], 'the words that a locator picks, where the check has none of its own');

  const blocks = lower({ blocks: [{ id: 'look', kind: 'OBSERVE_ASSERT', description: '查看两处', call, assertions: [{ literal: 'in step', locator: { atom_id: 'a4' } }, { literal: 'state: up', locator: { atom_id: 'a5' } }] }] });
  assert.deepEqual([blocks.problems, blocks.plan.slot_bindings], [[], [{ slot: 'e1', assertions: ['look_1'] }, { slot: 'e2', assertions: ['look_2'] }]]);
  assert.deepEqual(blocks.plan.obligations, [{ expectation: CELL, status: 'asserted', assertions: ['look_1', 'look_2'] }], 'a cell is owed once, by the checks of all its sentences');
  const short = withoutDefaults(blocks.plan, both.item, both.record) as Rows;
  assert.deepEqual([Object.keys(short).sort(), short.blocks[0].assertions.map((one: Rows) => one.locator)], [['blocks', 'handling', 'item', 'schema'], [{ atom_id: 'a4' }, { atom_id: 'a5' }]]);
  assert.deepEqual(withDefaults(short, both.item, both.record).plan, blocks.plan);

  // A check that names no sentence is told which there are, and a sentence that nothing checks is named.
  for (const locator of [undefined, { reference: CELL }, { reference: CELL, span: [3, 30] }, { reference: CELL, line_range: [1, 2] }, { reference: CELL, line_range: [3, 3] }, { atom_id: 'a1' }]) {
    const [problem] = lower({ steps, expects: [{ ...sync, ...(locator ? { locator } : {}) }] }).problems;
    assert.deepEqual([problem!.code, problem!.pointer], ['invalid_ir', '/expects/0/locator']);
    assert.match(problem!.message, /The case has a4 \("1\. the pair is in step\\n"\), a5 \("2\. the widget answers"\): write locator \{"atom_id": "<id>"\} with one of these ids/);
  }
  const [open] = lower({ steps, expects: [{ ...sync, locator: { atom_id: 'a4' } }] }).problems;
  assert.deepEqual([open!.code, /expected result a5 \("2\. the widget answers"\)/.test(open!.message)], ['expectation_unchecked', true]);

  // Where the record has a slot for one of the sentences alone, that one is what a check serves unless it says otherwise.
  const one = structuredClone(both);
  one.record.expected_results.slots = [{ slot_id: 'e1', atom_id: 'a5' }];
  const single = lower({ steps, expects: [up] }, one);
  assert.deepEqual([single.problems, single.plan.expects[0].locator, single.plan.slot_bindings], [[], { atom_id: 'a5' }, [{ slot: 'e1', assertions: ['1'] }]]);
});
