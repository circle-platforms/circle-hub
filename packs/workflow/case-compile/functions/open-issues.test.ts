import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordFor } from '../recompose/tools/submit-records.ts';
import { earlierBriefDigest, fidelityBrief } from './fidelity.ts';
import { authorQuestions, contradictionsOf, openIssueLine } from './open-issues.ts';

const [FIRST, SECOND] = ['响应里只有合成地址甲', '响应里没有任何地址'];
const atom = (id: string, kind: string, text: string) => ({ id, kind, text, content: text, reference: `src:${'a'.repeat(64)}/kityminder@1/n/${id}`, start: 0, end: text.length, after: [] });
const item = { id: 'n/case', fields: { case_id: '990000000000000001', source_ref: 'src:' + 'a'.repeat(64), node: 'n/case', atoms: [atom('a1', 'action', '合成动作'), atom('a2', 'expectation', `${FIRST}，\n${SECOND}`), atom('a3', 'expectation', '合成的第二个预期')] } };
const SPECIFICATION = 'src:' + 'c'.repeat(64), OTHERWISE = { missing: '规格书说不报错', source_ref: SPECIFICATION, quote: '超过上限后不报错。' };
/** The record as the recomposer's file makes it. */
const recordOf = (open_issues: Record<string, unknown>[]) => recordFor(item, { method: { kind: 'missing' }, open_issues }, 'scripted');
const record = recordOf([
  { atom_id: 'a2', missing: '两句互相排斥', contradicting_sentences: [FIRST, SECOND] },
  { atom_id: 'a2', missing: '没有写怎么看', conclusion: '推断：看列表的第二列' },
  { missing: '规格书不支持', specification_unsupported: true, source_ref: SPECIFICATION, quote: '合成功能不受支持。' },
  { atom_id: 'a3', ...OTHERWISE },
]);

test('an open point reaches the writer with what the recomposer concludes, what the specification says and what the author said each named as that', () => {
  const [asked, concluded, excluded, otherwise] = record.open_issues.map(openIssueLine);
  assert.equal(concluded, '[atom a2] 没有写怎么看 | The recomposer concludes, and no source says: 推断：看列表的第二列');
  assert.equal(excluded, `规格书不支持 | The recomposer judges that the specification does not support the function under test: “合成功能不受支持。” (${SPECIFICATION}). The plan checks what the author expects`);
  assert.equal(otherwise, `[atom a3] 规格书说不报错 | The recomposer judges that the specification says otherwise than the author expects: “超过上限后不报错。” (${SPECIFICATION}). The plan checks what the author expects`);
  for (const words of [`“${FIRST}” and “${SECOND}”`, 'The recomposer judges that these two sentences of the author exclude each other: ', 'The plan checks one of them, and its text says which']) assert.ok(asked!.includes(words), asked);
  // What a record of an earlier pack says of the next step is its recomposer's own; whose turn it is says nothing to the writer.
  assert.equal(openIssueLine({ atom: 'a1', missing: '缺口', next_action: '先查这个', audience: '编写模型', due: '脚本编写之前' }), '[atom a1] 缺口 | next: 先查这个');
  assert.equal(openIssueLine('a plain sentence'), 'a plain sentence');
});

test('the closing reply asks the author which of two sentences holds: his own two, or what he expects and the specification, each case with both sides on one line', () => {
  // That a function is not supported is settled by what the device says (unsupported.ts), and is no question to the author.
  assert.deepEqual(contradictionsOf(record), [{ sentences: [FIRST, SECOND] }, { expected: '合成的第二个预期', specification: OTHERWISE.quote }]);
  assert.deepEqual(authorQuestions({ b: [], a: contradictionsOf(record) }), ['有 1 条用例的原话互相矛盾，或者和规格书不一致（模型的判断，未经确认），请作者确认以哪一句为准：', `- a：用例的“${FIRST}”和“${SECOND}”互相排斥`, `- a：用例写“合成的第二个预期”，规格书写“${OTHERWISE.quote}”`]);
  // A row that names no expected result, or a step in its place, is about the expected result that the record is made for. Its sides were empty, or the step stood there.
  for (const row of [OTHERWISE, { atom_id: 'a1', ...OTHERWISE }]) assert.deepEqual(authorQuestions({ a: contradictionsOf(recordOf([row])) }).slice(1), [`- a：用例写“${FIRST}， ${SECOND}”，规格书写“${OTHERWISE.quote}”`]);
  for (const none of [undefined, {}, { open_issues: [{ missing: '缺口' }, { contradicting_sentences: [FIRST] }, OTHERWISE] }]) assert.deepEqual(contradictionsOf(none), []);
  assert.deepEqual(authorQuestions({}), []);
});

test('the auditor of the plan is told which two sentences exclude each other, so that it does not send the plan back for the one it leaves out', () => {
  const plan = { item: 'n/case', steps: [{ object: 'dut', method: 'command', args: ['show pool'] }], expects: [{ after: 1, op: 'found', text: 'pool' }] };
  const asked = (of: typeof record) => fidelityBrief('n/case', of, plan)!.expectations.flatMap((row) => row.contradiction ?? []);
  assert.deepEqual(asked(record), [`The recomposition judges that “${FIRST}” and “${SECOND}” exclude each other, so that a plan can check only one of them`], 'one row of the record says so');
  // No release before this one knew of the row: what a judgment recorded with their brief is bound to stays the same.
  const without = { ...record, open_issues: record.open_issues.slice(1) };
  for (const version of ['@2', '1.3.0', '1.4.0'] as const) assert.equal(earlierBriefDigest(version, 'n/case', record, plan), earlierBriefDigest(version, 'n/case', without, plan));
  // Any other record has the brief it had, and with it the digest that a verdict is bound to.
  assert.ok(fidelityBrief('n/case', without, plan)!.expectations.every((row) => !('contradiction' in row)));
});

test('the auditor reads the words of a source that a condition quotes before those of the recomposer, and a condition without a quote as it was', () => {
  const plan = { item: 'n/case', steps: [{ object: 'dut', method: 'command', args: ['show pool'] }], expects: [{ after: 1, op: 'found', text: 'pool' }] };
  const read_as = (row: Record<string, unknown>) => fidelityBrief('n/case', recordFor(item, { method: { kind: 'missing' }, open_issues: [], preconditions: [{ atom_id: 'a2', adjudication_state: 'settled', source_refs: [SPECIFICATION], ...row }] }, 'scripted'), plan)!.expectations[0]!.read_as;
  assert.equal(read_as({ quote: '列一：合成的定义。', summary: '合成的读法' }), '“列一：合成的定义。” 合成的读法');
  assert.equal(read_as({ quote: '列一：合成的定义。' }), '“列一：合成的定义。”');
  assert.equal(read_as({ summary: '合成的读法' }), '合成的读法');
});
