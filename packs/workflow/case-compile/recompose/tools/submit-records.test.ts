import '../../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runLocalChecks } from '../functions/local-checks.ts';
import { englishCallError, formatCallError, type CallFailure } from '../functions/text.ts';
import { assertEnglish } from '../../testing/english.ts';
import { main, recordFor, submissionFor, withRecordsLock } from './submit-records.ts';

const atom = (id: string, kind: string, text: string, after: string[] = []) => ({ id, kind, text, content: text, reference: `src:${'a'.repeat(64)}/kityminder@1/n/${id}`, selector: `n/${id}`, node_id: id, start: 0, end: text.length, labels: [], explicit_labels: [], number_label: null, after });
const item = (id = 'n/case') => ({ id, fields: { case_id: 'ORBIT-1', source_ref: 'src:' + 'a'.repeat(64), node: 'n/case', atoms: [atom('a1', 'action', '合成动作一'), atom('a2', 'action', '合成动作二'), atom('a3', 'expectation', '合成期望', ['a2'])] } });
const method = { kind: 'declared', text: '合成方法', sources: ['ref'], basis: '合成依据' };

async function runCapture(argv: string[], token: string, retry?: Parameters<typeof main>[2]) {
  const out: string[] = [], err: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout), stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { err.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { return { code: await main(argv, async () => token, retry), out: out.join(''), err: err.join('') }; } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
}

async function checkSent(run: { run: string; items: ReturnType<typeof item>[] }, sent: ReturnType<typeof submissionFor>, seal: 'inconc' | 'pass') {
  assert.equal(sent.run, run.run);
  const checks = await runLocalChecks({ run, items: sent.items, complete: true, nodes: new Map() });
  assert.deepEqual(checks.checks, ['record', 'full_set']);
  assert.deepEqual(checks.outcomes.filter(row => row.check === 'full_set').map(row => row.outcome.verdict), [seal]);
  for (const entry of sent.items) {
    const outcomes = checks.outcomes.filter(row => row.check === 'record' && row.item === entry.item);
    const expected = entry.slots.record.length > 0
      ? [['inconc', 'missing_input', '/record/expected_results/method/sources/0'], ['inconc', 'missing_input', '/record']]
      : [['inconc', 'missing_input', '/record']];
    assert.deepEqual(outcomes.map(({ outcome }) => [outcome.verdict, outcome.reason, outcome.pointer]), expected);
  }
}

test('the compact record preserves the path quote and does not infer a context from a label', () => {
  const quote = '合成分区 area-a，身份 role-a';
  const execution_context = { segment: 'area-a', identity: 'role-a', depth: 1, quote };
  const projected = item();
  Object.assign(projected.fields, { path: ['合成', quote, '标题'] });
  assert.deepEqual(recordFor(projected, { method, execution_context }, 'scripted').execution_context, execution_context);
  assert.equal(recordFor(projected, { method }, 'scripted').execution_context, undefined);
});

test('the tool fills what the projection knows, so the model never retypes author text', () => {
  const record = recordFor(item(), { method }, 'scripted');
  assert.equal(record.schema, 'recompose-record@2');
  assert.deepEqual(record.traceability.source_atoms.map((a: any) => a.text), ['合成动作一', '合成动作二', '合成期望']);
  assert.deepEqual(record.test_inputs.actions.map((a: any) => a.atom_id), ['a1', 'a2']);
  assert.deepEqual(record.test_objective, { text: '合成动作一', quote_ref: atom('a1', 'action', '').reference, verbatim: true });
  assert.equal(record.expected_results.statement.text, '合成期望');
  assert.deepEqual(record.traceability.coverage, { author_atoms: ['a1', 'a2', 'a3'], mapped: { a2: ['e1'], a3: ['e1'] }, unmapped: ['a1'] });
  assert.deepEqual(record.expected_results.slots.map((s: any) => [s.slot_id, s.atom_id, s.knowledge_location]), [['e1', 'a3', 'has_verification_knowledge']]);
  assert.deepEqual(record.preconditions.map((s: any) => s.adjudication_state), ['settled', 'settled', 'settled']);
  assert.equal(record.status, 'pass');
});

test('what the model judged replaces only the atom it names', () => {
  const record = recordFor(item(), { method, preconditions: [{ atom_id: 'a2', adjudication_state: 'missing_prerequisite', summary: '功能默认关闭', source_refs: ['先打开'] }], slots: [{ atom_id: 'a3', knowledge_location: 'genuinely_missing', proposal: '只有结果标签' }], open_issues: [{ missing: 'x', next_action: 'y', audience: 'z', due: 'w' }] }, 'scripted');
  assert.deepEqual(record.preconditions.map((s: any) => s.adjudication_state), ['settled', 'missing_prerequisite', 'settled']);
  assert.equal(record.preconditions[1].exit.owner, '编写模型');
  assert.deepEqual(record.preconditions[1].source_refs, ['先打开']);
  assert.equal(record.expected_results.slots[0].knowledge_location, 'genuinely_missing');
  assert.equal(record.expected_results.slots[0].slot_id, 'e1');
  assert.equal(record.open_issues.length, 1);
});

test('a candidate never signs, and an atom the case does not have is refused', () => {
  assert.equal(recordFor(item(), { method, candidates: [{ ref: 'x', signing_authority: true }] }, 'scripted').traceability.candidates[0].signing_authority, false);
  // The refusal names the row, what stands there and which atoms can stand there.
  const known = { atom_id: 'a1', adjudication_state: 'settled' };
  for (const [fields, path, place, allowed] of [
    [{ preconditions: [known, { atom_id: 'a9', adjudication_state: 'conflict' }] }, '/preconditions/1/atom_id', 'preconditions[1].atom_id is "a9", which is no atom', 'a1, a2, a3'],
    [{ preconditions: [{ adjudication_state: 'settled', summary: 's' }] }, '/preconditions/0/atom_id', 'preconditions[0].atom_id is absent, which is no atom', 'a1, a2, a3'],
    [{ slots: [{ atom_id: 'a3' }, { atom_id: 'a1' }] }, '/slots/1/atom_id', 'slots[1].atom_id is "a1", which is no expectation', 'a3'],
    [{ adapted: [{ atom: 'a3', action: 'equivalent_form', equivalence_reason: 'r' }] }, '/adapted/0/atom_id', 'adapted[0].atom_id is "a3", which is no action', 'a1, a2'],
    [{ parameter_bindings: [{ atom_id: 'a8', slot: 's' }] }, '/parameter_bindings/0/atom_id', 'parameter_bindings[0].atom_id is "a8", which is no atom', 'a1, a2, a3'],
    [{ open_issues: [{ missing: 'm' }, { atom_id: 'a7', missing: 'm' }] }, '/open_issues/1/atom_id', 'open_issues[1].atom_id is "a7", which is no atom', 'a1, a2, a3'],
  ] as const) assert.throws(() => recordFor(item(), { method, ...fields }, 'scripted'),
    (error: any) => error.path === path && error.fact.includes(place) && error.next_action === `Allowed: ${allowed}`, path);
  // Records of earlier packs have conditions of the whole case, with an id and a status of their own: they are taken as before.
  assert.equal(recordFor(item(), { method, preconditions: [{ id: 'p', status: 'missing', summary: 's', source_refs: [] }] }, 'scripted').preconditions.length, 4);
});

test('what cannot be a record is refused with its place, what stands there and what is taken, and nothing of a row is left out without a word', () => {
  for (const [file, fact, taken] of [
    [{}, 'method is absent', 'It takes an object with kind (declared, recomposed, missing), text, sources and basis'],
    [{ method: null }, 'method is null', 'It takes an object with kind (declared, recomposed, missing), text, sources and basis'],
    [{ method: { kind: 'read' } }, 'method.kind is "read"', 'Allowed: declared, recomposed, missing'],
    [{ method, adapted: { a1: 'x' } }, 'adapted is {"a1":"x"}', 'It takes a list of rows'],
    [{ method, open_issues: [{ missing: 'm' }, null] }, 'open_issues[1] is null', 'It takes an object'],
    [{ method, parameter_bindings: [{ atom_id: 'a1', literal: '192.0.2.10' }] }, 'parameter_bindings[0].original_literal is absent', 'It takes an address as the author wrote it, without a mask or a port'],
  ] as const) assert.throws(() => recordFor(item(), file, 'scripted'), (error: any) => error.fact.endsWith(`: ${fact}`) && error.next_action === taken, fact);
  assert.throws(() => recordFor(item(), { method, prerequisites: [] }, 'scripted'), (error: any) => error.fact.includes('has prerequisites, which the file does not take') && error.next_action.startsWith('Allowed: item, method, '));
  // What a row has in a wrong form goes on into the record, whose shape is checked with the place in the file. It used to be dropped, and a text of the tool took the place of a summary that is absent.
  const [row] = recordFor(item(), { method, preconditions: [{ atom_id: 'a1', adjudication_state: 'settled', source_refs: 'src:x' }] }, 'scripted').preconditions;
  assert.deepEqual([row.source_refs, 'summary' in row], ['src:x', false]);
});

test('a condition keeps the words of a source apart from those of the recomposer, and the quoted places of the manual are cited for the Hub to read', () => {
  const manual = `tree:${'b'.repeat(64)}/manual/widget@${'d'.repeat(64)}`, other = `tree:${'b'.repeat(64)}/manual/other@${'e'.repeat(64)}`, row = { atom_id: 'a3', adjudication_state: 'settled', source_refs: [manual] };
  const [, , , ...none] = recordFor(item(), { method, preconditions: [] }, 'scripted').preconditions, built = (one: Record<string, unknown>) => recordFor(item(), { method, preconditions: [one] }, 'scripted').preconditions[2];
  assert.deepEqual(none, []);
  assert.deepEqual([built({ ...row, quote: '合成定义', summary: '合成读法' })].map(({ quote, summary }) => [quote, summary]), [['合成定义', '合成读法']]);
  assert.deepEqual([built({ ...row, quote: '合成定义' })].map(({ quote, summary }) => [quote, summary]), [['合成定义', '“合成定义”']], 'without words of its own the quote is what other readers are shown');
  const cited = (preconditions: unknown[]) => submissionFor({ run: 'run_x', items: [item('one')] }, [{ item: 'one', method, preconditions }], 'scripted').items[0].slots.record[0].grounds;
  // A ground that the Hub cannot read has the whole hand-in refused: the places of rows without a quote are not among them.
  assert.deepEqual([cited([{ ...row, quote: '合成定义' }, { ...row, source_refs: [other], summary: '合成' }]), cited([{ ...row, summary: '合成' }])], [[manual], undefined]);
});

test('what a record says of the lines of a note goes to the Hub as it stands, with the places it quotes, and a record without the list is built as it was before there was one', () => {
  const manual = `tree:${'b'.repeat(64)}/manual/widget@${'d'.repeat(64)}`, rows = [{ line: '探测发到 8081 端口', summary: '合成读法', quote: '合成定义', source_refs: [manual] }, { line: '每 10 秒探测一次', summary: '合成读法', replaced_by: 'a1' }];
  const [sent] = submissionFor({ run: 'run_x', items: [item('one')] }, [{ item: 'one', method, branch_conditions: rows }], 'scripted').items[0].slots.record;
  assert.deepEqual([sent.data.branch_conditions, sent.grounds], [rows, [manual]]);
  const { branch_conditions: _rows, ...rest } = sent.data, before = recordFor(item(), { method }, 'scripted');
  assert.deepEqual([Object.hasOwn(before, 'branch_conditions'), rest], [false, before], 'its digest stays, and so do the plans that name it');
});

test('an open issue says what is missing; who settles it and when is filled in, and what the file says of it stays', () => {
  const issues = (rows: unknown[]) => recordFor(item(), { method, open_issues: rows }, 'scripted').open_issues;
  assert.deepEqual(issues([{ atom_id: 'a3', missing: '没有写怎么看', conclusion: '推断：看列表的第二列' }]),
    [{ atom: 'a3', missing: '没有写怎么看', conclusion: '推断：看列表的第二列', next_action: '编写时确定', audience: '编写模型', due: '脚本编写之前' }]);
  const [asked] = issues([{ missing: '两句互相排斥', contradicting_sentences: ['甲', '乙'] }]);
  assert.deepEqual([asked.audience, asked.next_action], ['用例作者', '确认以哪一句为准'], 'the author settles what his own sentences leave open');
  // So he does where the specification says otherwise than he expects. That it does not have the function at all is settled by the device.
  const quoted = { missing: '规格书说不报错', source_ref: 'src:' + 'c'.repeat(64), quote: '超过上限后不报错。' };
  assert.deepEqual(issues([quoted, { ...quoted, specification_unsupported: true }]).map((row: any) => row.audience), ['用例作者', '编写模型']);
  const whole = { atom: 'a1', missing: 'x', next_action: 'y', audience: 'z', due: 'w', specification_unsupported: true };
  assert.deepEqual(issues([whole]), [whole], 'a record made before is built as it was, so its digest stays');
});

test('an address of the author is bound by its literal alone, and a method that nobody states needs no words of its own', () => {
  const bindings = (rows: unknown[]) => recordFor(item(), { method, parameter_bindings: rows }, 'scripted').test_inputs.actions[1].parameter_bindings;
  assert.deepEqual(bindings([{ atom_id: 'a2', original_literal: '192.0.2.10' }, { atom_id: 'a2', original_literal: '2001:db8::9' }]), [
    { slot: 'address_1', kind: 'seat_address', seat: 'author_host', address_family: 'ipv4', original_literal: '192.0.2.10' },
    { slot: 'address_2', kind: 'seat_address', seat: 'author_host', address_family: 'ipv6', original_literal: '2001:db8::9' },
  ]);
  const whole = { slot: 'server', kind: 'seat_address', seat: 'srv0', address_family: 'ipv4', original_literal: '192.0.2.10' };
  assert.deepEqual(bindings([{ atom: 'a2', ...whole }]), [whole]);
  assert.deepEqual(bindings([{ atom_id: 'a2', slot: 'needed', kind: 'seat_address' }]), [{ slot: 'needed', kind: 'seat_address' }], 'without an address nothing is known of it');
  for (const literal of ['vip1', '192.0.2.10/32', '192.0.2.10:80']) assert.throws(() => bindings([{ atom_id: 'a2', original_literal: literal }]), (error: any) => error.path === '/parameter_bindings/0/original_literal' && error.fact.includes(`parameter_bindings[0].original_literal is ${JSON.stringify(literal)}, which is no IP address`) && error.next_action.includes('without a mask or a port'), literal);
  assert.deepEqual(recordFor(item(), { method: { kind: 'missing' } }, 'scripted').expected_results.method, { text: null, sources: [], basis: null, kind: 'missing' });
});

test('recordFor retains every precondition of an atom and uses its most conservative declared part', () => {
  const rows = [
    { atom: 'a2', id: 'author-pre', state: 'settled', status: 'declared', reason: '合成前置一', prerequisites: ['ref-a'] },
    { atom_id: 'a2', adjudication_state: 'missing_prerequisite', summary: '合成前置二', source_refs: ['ref-b'], missing_fact: '合成依据' },
    { atom_id: 'a2', id: 'conflict-part', adjudication_state: 'conflict', status: 'declared', summary: '较弱的冲突状态', conflicts: ['ref-c'] },
    { atom: 'a2', adjudication_state: 'conflict', status: 'missing', summary: '先出现的不利状态', conflicts: ['ref-d', 'ref-c'], conflict_field: 'parameter', adjudicated_by: 'rec:test', exit: { action: '记录', object: 'a2', owner: '编写模型', due: '编写提交之前' } },
    { atom_id: 'a2', adjudication_state: 'conflict', status: 'unmet', summary: '后出现的不利状态', conflicts: ['ref-e'], exit: null },
    { atom_id: 'a2', adjudication_state: 'underdetermined', summary: '缺少资料', next_action: '合成下一步' },
  ];
  const extra = { id: 'extra-pre', summary: '未绑定原句的前置', status: 'missing', source_refs: ['ref-extra'] };
  const record = recordFor(item(), { method, preconditions: [...rows, extra] }, 'scripted');
  const expected = rows.map((row, index) => ({
    ...recordFor(item(), { method, preconditions: [row] }, 'scripted').preconditions[1],
    ...(row.id === undefined ? { id: `pre-a2-${index + 1}` } : {}),
  }));
  assert.deepEqual(record.preconditions[1], { ...expected[3], parts: expected });
  assert.deepEqual(record.preconditions[0], recordFor(item(), { method }, 'scripted').preconditions[0]);
  assert.deepEqual(record.preconditions[2], recordFor(item(), { method }, 'scripted').preconditions[2]);
  assert.deepEqual(record.preconditions[3], extra);

  for (const part of rows) assert.equal(recordFor(item(), { method, preconditions: [part] }, 'scripted').preconditions[1].parts, undefined);
});

test('recordFor preserves explicit precondition IDs and chooses reproducible IDs only for missing IDs', () => {
  const rows = [
    { atom_id: 'a1', id: 'pre-a1-2', summary: '合成前置甲' },
    { atom_id: 'a1', summary: '合成前置乙' },
    { atom_id: 'a1', id: 'pre-a1-2', summary: '合成前置丙' },
  ];
  const data = { method, preconditions: rows };
  const lowered = recordFor(item(), data, 'scripted');
  const parts = lowered.preconditions[0].parts;
  assert.deepEqual(parts.map((part: any) => part.id), ['pre-a1-2', 'pre-a1-2-2', 'pre-a1-2']);
  assert.deepEqual(parts.map((part: any) => part.summary), rows.map(row => row.summary));
  assert.equal(JSON.stringify(lowered), JSON.stringify(recordFor(item(), data, 'scripted')));
});

test('recordFor retains every same-action adaptation and combines compatible facts without dropping repeated evidence', () => {
  const ref = atom('a2', 'action', '').reference;
  const change = { role: 'asserted_value', from_ref: 'ref-from', to_ref: 'ref-to' };
  const rows = [
    { atom: 'a2', action: 'parameter_change', text: '合成改写甲', commands: ['widget name peer', 'widget mode full'], command_refs: ['cmd-ref-a'], equivalence_reason: '合成理由甲', equivalence_refs: ['ref-a', 'ref-shared'], load_bearing: false, conditions: ['条件甲'], authority: 'manual', changes: [change] },
    { atom_id: 'a2', action: 'parameter_change', adapted_text: '合成改写乙', commands: ['widget name peer'], command_refs: ['cmd-ref-b', 'cmd-ref-a'], equivalence_reason: '合成理由乙', equivalence_refs: ['ref-shared', 'ref-b'], load_bearing: true, conditions: ['条件甲', '条件乙'], source_of_value: ref, authority: 'manual', changes: [change] },
    { atom: 'a2', action: 'parameter_change', commands: [], equivalence_reason: '合成理由丙', authority: 'manual' },
  ];
  const expected = rows.map(row => recordFor(item(), { method, adapted: [row] }, 'scripted').test_inputs.actions[1].adaptation);
  const record = recordFor(item(), { method, adapted: rows }, 'scripted');
  const { parts, ...parent } = record.test_inputs.actions[1].adaptation;
  assert.deepEqual(parts, expected);
  assert.deepEqual(parent, {
    ...expected[0],
    commands: ['widget name peer', 'widget mode full', 'widget name peer'],
    command_refs: ['cmd-ref-a', 'cmd-ref-b', 'cmd-ref-a'],
    equivalence_refs: ['ref-a', 'ref-shared', 'ref-shared', 'ref-b'],
    equivalence_reason: '合成理由甲\n合成理由乙\n合成理由丙',
    conditions: ['条件甲', '条件甲', '条件乙'],
    load_bearing: true,
    adapted_text: '合成改写甲\n合成改写乙',
    changes: [change, change],
  });
  assert.ok(expected.every(part => !Object.hasOwn(part, 'parts')));
});

test('the rows of one step keep their own kinds, and the step has the one that changes the most of what the author wrote', () => {
  const row = (action: string) => ({ atom: 'a2', action, equivalence_reason: '合成依据 ' + action }), kinds = ['equivalent_form', 'structural_completion', 'parameter_change'];
  for (const [n, first] of kinds.entries()) for (const [m, second] of kinds.entries()) {
    const { action, parts } = recordFor(item(), { method, adapted: [row(first), row(second)] }, 'scripted').test_inputs.actions[1].adaptation;
    assert.deepEqual([action, parts.map((part: any) => part.action)], [kinds[Math.max(n, m)], [first, second]]);
  }
});

test('recordFor refuses incompatible adaptation fields and duplicated slot or postcondition atoms', () => {
  const row = { atom: 'a2', action: 'parameter_change', equivalence_reason: '合成依据', authority: 'manual' };
  for (const [field, value] of [['authority', 'catalog'], ['source_of_value', 'another-ref']])
    assert.throws(() => recordFor(item(), { method, adapted: [row, { ...row, [field]: value }] }, 'scripted'),
      (error: any) => error.category === 'invalid_parameters' && error.path === `/adapted/1/${field}` && error.message.includes(`adapted[1].${field} is "${value}"`) && error.next_action.startsWith('Allowed: '));
  assert.throws(() => recordFor(item(), { method, slots: [{ atom: 'a3', proposal: '甲' }, { atom_id: 'a3', proposal: '乙' }] }, 'scripted'),
    (error: any) => error.category === 'invalid_parameters' && error.message.includes('slots[1].atom_id is "a3", which an earlier row has'));
  assert.throws(() => recordFor(item(), { method, postconditions: [{ action_atom_id: 'a1', policy_expectation: 'keep' }, { action_atom_id: 'a1', policy_expectation: 'restore_to_initial' }] }, 'scripted'),
    (error: any) => error.category === 'invalid_parameters' && error.message.includes('postconditions[1].action_atom_id is "a1", which an earlier row has'));
});

test('recordFor rejects compact input that supplies the generated parts field', () => {
  const cases = [
    { preconditions: [{ atom_id: 'a1', parts: [] }] },
    { preconditions: [{ id: 'extra', parts: [] }] },
    { adapted: [{ atom: 'a2', parts: [] }] },
  ];
  for (const fields of cases) assert.throws(() => recordFor(item(), { method, ...fields }, 'scripted'),
    (error: any) => error.category === 'invalid_parameters' && error.message.includes('[0].parts is []'));
});

test('a submission covers every frozen case, and only those', async () => {
  const run = { run: 'run_x', items: [item('one'), item('two')] };
  assert.throws(() => submissionFor(run, [{ item: 'one', method }], 'scripted'), /Missing recomposed records for 1 test case\(s\)/);
  assert.throws(() => submissionFor(run, [{ item: 'one', method }, { item: 'two', method }, { item: 'three', method }], 'scripted'), /does not belong to this recomposition run/);
  const sent = submissionFor(run, [{ item: 'one', method }, { item: 'two', method }], 'scripted');
  await checkSent(run, sent, 'pass');
  assert.equal(sent.items.length, 2);
  assert.equal(sent.items[0].slots.record[0].quotes.length, 3);
});

test('the record claim says the verification method the record gives, never a placeholder', () => {
  const run = { run: 'run_x', items: [item('one')] };
  const [given] = submissionFor(run, [{ item: 'one', method }], 'scripted').items;
  assert.equal(given.slots.record[0].text, '验证方法：合成方法');
  const [none] = submissionFor(run, [{ item: 'one', method: { ...method, kind: 'missing', text: null } }], 'scripted').items;
  assert.equal(none.slots.record[0].text, '没有写出验证方法');
  assert.doesNotMatch(JSON.stringify([given, none].map((entry) => entry.slots.record[0].text)), /重组判断/);
});

test("a user's ruling stays in the fields the file already has: the atom's state reason, the adapted step and who decided the value", () => {
  const ruling = '用户裁定：以手册为准，改成手册允许的写法';
  const record = recordFor(item(), {
    method,
    preconditions: [{ atom_id: 'a2', adjudication_state: 'settled', summary: ruling }],
    adapted: [{ atom: 'a2', action: 'parameter_change', text: '合成动作二（改名）', commands: ['widget name peer_b'], equivalence_reason: ruling, equivalence_refs: [`tree:${'b'.repeat(64)}/manual/guide/names@${'1'.repeat(64)}`] }],
    parameter_bindings: [{ atom_id: 'a2', slot: 'peer_name', value: 'peer_b', value_ref: `tree:${'b'.repeat(64)}/manual/guide/names@${'1'.repeat(64)}`, decided_by: '用户', source_kind: 'catalog' }, { atom_id: 'a2', slot: 'mode', value: 'full', value_ref: 'ref', source_kind: 'catalog' }],
  }, 'scripted');
  assert.deepEqual(record.preconditions.map((s: any) => [s.adjudication_state, s.summary]), [['settled', '模型没有提出缺口'], ['settled', ruling], ['settled', '模型没有提出缺口']]);
  assert.equal(record.preconditions[1].adjudicated_by, null, 'a user’s ruling names no independent adjudication');
  assert.equal(record.test_inputs.actions[1].adaptation.equivalence_reason, ruling);
  assert.deepEqual(record.test_inputs.actions[1].parameter_bindings.map((c: any) => c.decided_by), ['用户', 'scripted'], 'the model’s name is the default, the user is kept when the file names the user');
  const waiting = recordFor(item(), { method, preconditions: [{ atom_id: 'a2', adjudication_state: 'underdetermined', summary: '用户裁定：保留作者原样，这条先不编，待作者裁定' }], open_issues: [{ missing: '作者步骤与手册冲突', next_action: '作者或用户裁定', audience: '作者或用户', due: '交付之前' }] }, 'scripted');
  assert.deepEqual([waiting.preconditions[1].adjudication_state, waiting.status, waiting.open_issues.length], ['underdetermined', 'pass', 1]);
});

test('submit-records main retries GET /run and explicit non-execution 503 on submit, never ambiguous disconnect or 503', async (t) => {
  const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa';
  const TOKEN = 'synthetic-token-1234';
  const makeDir = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rc-submit-'));
    await writeFile(join(dir, '01.json'), JSON.stringify({ item: 'n/case', method }));
    return dir;
  };
  const runPayload = { schema: 'run-export@1', run: { run: RUN, items: [item('n/case')] } };

  const calls: ReturnType<typeof submissionFor>[] = [];
  let gets = 0, posts = 0;
  const serverRecover = createServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${TOKEN}`) { response.statusCode = 401; response.end('unauth'); return; }
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
      gets++;
      if (gets === 1) { response.writeHead(503, { 'retry-after': '4' }); response.end('busy'); return; }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(runPayload));
      return;
    }
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      calls.push(JSON.parse(body).params.arguments);
      posts++;
      if (posts === 1) { response.writeHead(503); response.end('Hub 重启中，这次调用没有执行'); return; }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '受理' }] } }));
    });
  });
  await new Promise<void>((done) => serverRecover.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done) => serverRecover.close(() => done())));
  const recoverUrl = `http://127.0.0.1:${(serverRecover.address() as { port: number }).port}/mcp`;

  let now1 = 0; const pauses1: number[] = [];
  const out1: string[] = [], err1: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout), stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((c: string | Uint8Array) => { out1.push(String(c)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((c: string | Uint8Array) => { err1.push(String(c)); return true; }) as typeof process.stderr.write;
  let code1 = -1;
  try {
    code1 = await main(['--hub', recoverUrl, '--run', RUN, '--model', 'scripted', '--records', await makeDir()], async () => TOKEN, {
      timing: { now: () => now1, pause: async (ms) => { pauses1.push(ms); now1 += ms; } },
    });
  } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
  assert.equal(code1, 0, err1.join(''));
  assert.equal(gets, 2);
  assert.equal(posts, 2);
  assert.deepEqual(calls[0], calls[1]);
  await checkSent(runPayload.run, calls[1]!, 'pass');
  assert.deepEqual(pauses1, [4_000, 2_000]);
  assert.match(out1.join(''), /Submitted 1 recomposed record to Hub/);

  for (const mode of ['ambiguous-503', 'reset'] as const) {
    let failPosts = 0;
    const serverFail = createServer((request, response) => {
      if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(runPayload));
        return;
      }
      failPosts++;
      if (mode === 'reset') { request.socket.destroy(); return; }
      request.resume();
      request.on('end', () => { response.writeHead(503); response.end('连接排队，情况未知'); });
    });
    await new Promise<void>((done) => serverFail.listen(0, '127.0.0.1', done));
    t.after(() => new Promise<void>((done) => serverFail.close(() => done())));
    const failUrl = `http://127.0.0.1:${(serverFail.address() as { port: number }).port}/mcp`;
    let now2 = 0; const pauses2: number[] = [];
    const err2: string[] = [];
    process.stderr.write = ((c: string | Uint8Array) => { err2.push(String(c)); return true; }) as typeof process.stderr.write;
    let code2 = -1;
    try {
      code2 = await main(['--hub', failUrl, '--run', RUN, '--model', 'scripted', '--records', await makeDir()], async () => TOKEN, {
        timing: { now: () => now2, pause: async (ms) => { pauses2.push(ms); now2 += ms; } },
      });
    } finally { process.stderr.write = stderr; }
    assert.equal(code2, 1, mode);
    assert.equal(failPosts, 1, mode);
    assert.deepEqual(pauses2, [], mode);
    assert.match(err2.join(''), /^暂时不可用：.*没有自动重发。请先查回原调用.*。$/m, mode);
  }
});

test('H1/H3/H4: submit-records checks empty stdin, names --records and offending filename (never --plans or re-export), and enforces single lite shape', async () => {
  const runCaptureHere = runCapture;
  assert.throws(
    () => recordFor(item(), {}, 'scripted'),
    (error: any) => /: method is absent$/.test(error.message) && /declared/.test(error.next_action),
  );
  assert.throws(
    () => recordFor(item(), { method: { kind: 'bogus', text: 'x', sources: [], basis: 'y' } }, 'scripted'),
    /method\.kind/,
  );
  assert.throws(
    () => recordFor(item(), { schema: 'recompose-record@2', test_case_identifier: { id: 'ORBIT-1' }, expected_results: { method } }, 'scripted'),
    /which the file does not take: the tool builds the full recompose-record@2 from it/,
  );
  assert.throws(
    () => recordFor(item(), { method, handling: 'handled' }, 'scripted'),
    /has handling, which the file does not take/,
  );

  const dirBadJson = await mkdtemp(join(tmpdir(), 'cc-rec-bad-'));
  await writeFile(join(dirBadJson, '11.json'), '{"item":"n/case","method":');
  const badJsonRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirBadJson], 'synthetic-token-1234');
  assert.equal(badJsonRes.code, 1);
  assert.match(badJsonRes.err, /^参数无效：/);
  assert.match(badJsonRes.err, /--records/);
  assert.match(badJsonRes.err, /11\.json/);
  assert.doesNotMatch(badJsonRes.err, /--plans/);
  assert.doesNotMatch(badJsonRes.err, /重新导出该运行对应输入的原始字节/);

  const missingDir = join(tmpdir(), 'cc-rec-missing-nonexistent-dir');
  const missingDirRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', missingDir], 'synthetic-token-1234');
  assert.equal(missingDirRes.code, 1);
  assert.match(missingDirRes.err, /--records/);
  assert.doesNotMatch(missingDirRes.err, /--plans/);

  const dirFullSchema = await mkdtemp(join(tmpdir(), 'cc-rec-full-'));
  await writeFile(join(dirFullSchema, '00.json'), JSON.stringify({ item: 'n/case', schema: 'recompose-record@2', expected_results: { method } }));
  const fullRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirFullSchema], 'synthetic-token-1234');
  assert.equal(fullRes.code, 1);
  assert.match(fullRes.err, /--records\/00\.json has schema, expected_results, which the file does not take/);

  const dirHandling = await mkdtemp(join(tmpdir(), 'cc-rec-wrap-'));
  await writeFile(join(dirHandling, '00.json'), JSON.stringify({ item: 'n/case', method, handling: 'handled' }));
  const handlingRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirHandling], 'synthetic-token-1234');
  assert.equal(handlingRes.code, 1);
  assert.match(handlingRes.err, /--records\/00\.json has handling, which the file does not take/);

  const dirValid = await mkdtemp(join(tmpdir(), 'cc-rec-empty-tok-'));
  await writeFile(join(dirValid, '00.json'), JSON.stringify({ item: 'n/case', method }));
  const noTokRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirValid], '');
  assert.equal(noTokRes.code, 1);
  assert.match(noTokRes.err, /^参数无效：标准输入里没有令牌/);
  assert.match(noTokRes.err, /切勿在 <<'EOF' 前换行/);
});

test('a partial submission covers the cases written so far while preserving frozen item slots; a whole one still refuses a missing case', async () => {
  const run = { run: 'run_x', items: [item('one'), item('two'), item('three')] };
  assert.throws(() => submissionFor(run, [{ item: 'one', method }], 'scripted'), /Missing recomposed records for 2 test case\(s\)/);
  const sent = submissionFor(run, [{ item: 'one', method }], 'scripted', true);
  await checkSent(run, sent, 'inconc');
  assert.deepEqual(sent.items.map((row: any) => [row.item, row.slots.record.length]), [['one', 1], ['two', 0], ['three', 0]]);
  const sentTwo = submissionFor(run, [{ item: 'one', method }, { item: 'two', method }], 'scripted', true);
  assert.deepEqual(sentTwo.items.map((row: any) => [row.item, row.slots.record.length]), [['one', 1], ['two', 1], ['three', 0]]);
  assert.throws(() => submissionFor(run, [{ item: 'four', method }], 'scripted', true), /does not belong to this recomposition run/);
});

test('parallel per-case submissions take turns, each reading the directory inside the lock, so the later one holds every record', async () => {
  const RUN = 'run_01lockedlockedlocked0000';
  const run = { run: RUN, items: [item('one'), item('two')] };
  const seen: ReturnType<typeof submissionFor>[] = [];
  let release!: () => void; const firstHeld = new Promise<void>((done) => { release = done; });
  let calls = 0;
  const server = createServer((request, response) => {
    if (request.method === 'GET') { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ schema: 'run-export@1', run })); return; }
    let body = ''; request.on('data', (c) => { body += c; });
    request.on('end', async () => {
      const sent = JSON.parse(body).params.arguments;
      seen.push(sent);
      if (++calls === 1) await firstHeld;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '受理' }] } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  const directory = await mkdtemp(join(tmpdir(), 'records-'));
  await writeFile(join(directory, '00.json'), JSON.stringify({ item: 'one', method }));
  const quiet = process.stdout.write; process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    const args = ['--hub', url, '--run', RUN, '--model', 'scripted', '--records', directory, '--partial', 'yes'];
    const lock = { waitMs: 10_000, staleMs: 60_000, stepMs: 20 };
    const first = main(args, async () => 'synthetic-token-1234', undefined, lock);
    while (seen.length < 1) await new Promise((done) => setTimeout(done, 10));
    await writeFile(join(directory, '01.json'), JSON.stringify({ item: 'two', method }));
    const second = main(args, async () => 'synthetic-token-1234', undefined, lock);
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(seen.length, 1, 'the second submission waits for the lock');
    release();
    assert.deepEqual([await first, await second], [0, 0]);
    assert.deepEqual(seen.map(sent => sent.items.map((row: { item: string; slots: { record: unknown[] } }) => [row.item, row.slots.record.length])), [[['one', 1], ['two', 0]], [['one', 1], ['two', 1]]]);
    await checkSent(run, seen[0]!, 'inconc');
    await checkSent(run, seen[1]!, 'pass');
    await assert.rejects(readFile(join(directory, '.submit.lock')), 'the lock is gone afterwards');
  } finally { process.stdout.write = quiet; server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});

test('the lock of a hand-in whose process is gone is taken over at once, and that of one that is alive is waited for', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'records-')), lock = join(directory, '.submit.lock'), options = { waitMs: -1, staleMs: 60_000, stepMs: 1 };
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  await writeFile(lock, `${gone} 2026-01-01T00:00:00.000Z\n`);
  assert.equal(await withRecordsLock(directory, async () => 'handed in', options), 'handed in');
  await assert.rejects(readFile(lock), 'the lock is gone afterwards');
  await writeFile(lock, `${process.pid} 2026-01-01T00:00:00.000Z\n`);
  await assert.rejects(withRecordsLock(directory, async () => undefined, options), /另一次提交占着/);
});

test('a hand-in that cannot begin is told to the people who read why a compile stopped, with the English beside it for a model that runs the tool', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'records-'));
  await writeFile(join(directory, '.submit.lock'), 'synthetic');
  await assert.rejects(withRecordsLock(directory, async () => undefined, { waitMs: -1, staleMs: 60_000, stepMs: 1 }), (error: CallFailure) => {
    assert.match(formatCallError(error), /^已被占用：另一次提交占着 .*\.submit\.lock（已经等了 \d+ 秒）。等那次提交结束后重试/);
    assertEnglish(englishCallError(error)); assert.match(englishCallError(error), /^Occupied: Another submission holds /);
    return true;
  });
  let said = '';
  const loud = process.stderr.write; process.stderr.write = ((text: string | Uint8Array) => { said += String(text); return true; }) as typeof process.stderr.write;
  try { assert.equal(await main(['--hub', 'http://127.0.0.1:9/mcp', '--run', 'no-run', '--model', 'scripted', '--records', directory], async () => 'synthetic-token-1234'), 1); } finally { process.stderr.write = loud; }
  assert.match(said, /^参数无效：--run 不是运行的编号。用用例重组运行的编号写 --run 后重试。/);
});
