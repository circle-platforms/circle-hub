import assert from 'node:assert/strict';
import {test} from 'node:test';
import {recompositionGaps} from './recomposition.ts';
import {bindObservationSlots} from './plan-ir.ts';
import type {PlanSlots} from './slots.ts';
import {saidToBoth} from '../testing/both-readers.ts';

const SOURCE = 'src:' + 'a'.repeat(64);
const QUOTE_REF = SOURCE + '/kityminder@1/n/f5c66ca69c44';
const QUOTE_TEXT = '对端同步完整';
const RECEIPT = 'rec:' + '9'.repeat(64);
const CASE_ID = '980000000000044789';
const ITEM = 'c8op2ikg2ao0:911edce9e217';
const DECLARED = '/slots/plan/0/data/recomposition';

const proof = (record: Record<string, unknown> = {}): any => ({
  receipt: RECEIPT, run: 'run_synthetic_recompose', source: SOURCE, conditional_on_judgment: true,
  record: {
    test_case_identifier: { id: CASE_ID, node: 'n/911edce9e217', source_ref: SOURCE },
    traceability: { source_atoms: [{ id: 'a6', kind: 'expectation', quote_ref: QUOTE_REF, span: [0, 6], text: QUOTE_TEXT }] },
    expected_results: { slots: [{ slot_id: 'e1', atom_id: 'a6', evidence_refs: [], knowledge_location: 'has_verification_knowledge', proposal: null }] },
    ...record,
  },
});
const expect = (over: Record<string, unknown> = {}): any => ({ text: QUOTE_TEXT, quote: { reference: QUOTE_REF, text: QUOTE_TEXT }, after: 1, ...over });
const plan = (recomposition?: unknown, expects: any[] = [expect(), expect({ after: 2 })]): PlanSlots =>
  ({ bucket: '103', blocks: [], steps: [], replacements: [], expects, ...(recomposition === undefined ? {} : { recomposition }) }) as unknown as PlanSlots;
const declared = (slots: Array<{ slot: string; assertions: string[] }>, over: Record<string, unknown> = {}) => ({ receipt: RECEIPT, case_id: CASE_ID, slots, rebindings: [], ...over });
const e1 = (...assertions: string[]) => [{ slot: 'e1', assertions }];

test('a unique structured observation can serve its own source without an invented checkpoint', () => {
  const actual = plan(declared(e1(QUOTE_REF)), []);
  actual.steps = [{object:'fixture',method:'read',args:[],keywords:{context:'outside'}}];
  const rule = { after:1,expectation:QUOTE_REF,criterion:'observed@1' };
  actual.execution_requirements = [rule];
  const input = {execution_requirements:[rule]};
  assert.deepEqual(bindObservationSlots(input,proof().record).slot_bindings,e1(QUOTE_REF));
  assert.equal(bindObservationSlots(input,proof().record).execution_requirements,input.execution_requirements);
  assert.deepEqual(bindObservationSlots({...input,slot_bindings:e1('bad')},proof().record).slot_bindings,e1('bad'));
  assert.equal(bindObservationSlots({execution_requirements:[rule,rule]},proof().record).slot_bindings,undefined);
  assert.deepEqual(recompositionGaps(actual,proof()),[]);
  const source = proof();
  source.record.expected_results.slots[0].criterion_id = rule.criterion;
  assert.deepEqual(recompositionGaps(actual,source),[]);
  for (const rules of [[{...rule,expectation:SOURCE}],[{...rule,after:2}],[{...rule,criterion:'other'}],[rule,rule]]) {
    assert.ok(recompositionGaps({...actual,execution_requirements:rules},source).length);
  }
  assert.ok(recompositionGaps({...actual,steps:[{...actual.steps[0],cleanup:true}]},source).length);
  assert.ok(recompositionGaps({...actual,recomposition:declared(e1('1'))},source).length);
  assert.ok(recompositionGaps({...actual,recomposition:declared(e1())},source).length);
  assert.ok(recompositionGaps({...actual,recomposition:declared([])},source).length);
  source.record.expected_results.slots.push({...source.record.expected_results.slots[0],slot_id:'e2'});
  assert.ok(recompositionGaps({...actual,recomposition:declared([...e1(),{slot:'e2',assertions:[]}])},source).length);
});
test('a structured observation that is bound to a cell of the source serves every sentence of it', () => {
  const several = proof({ traceability: { source_atoms: [{ id: 'a6', kind: 'expectation', quote_ref: QUOTE_REF, text: QUOTE_TEXT }, { id: 'a7', kind: 'expectation', quote_ref: QUOTE_REF, text: '合成的第二句' }] }, expected_results: { slots: [{ slot_id: 'e1', atom_id: 'a6' }, { slot_id: 'e2', atom_id: 'a7' }] } });
  const rule = { after: 1, expectation: QUOTE_REF, criterion: 'observed@1' }, both = [...e1(QUOTE_REF), { slot: 'e2', assertions: [QUOTE_REF] }];
  assert.deepEqual(bindObservationSlots({ execution_requirements: [rule] }, several.record).slot_bindings, both);
  const actual = { ...plan(declared(both), []), steps: [{ object: 'fixture', method: 'read', args: [], keywords: { context: 'outside' } }], execution_requirements: [rule] } as unknown as PlanSlots;
  assert.deepEqual(recompositionGaps(actual, several), []);
  // One sentence that another check is named for, or none, is still open, and an assertion is still for one slot alone.
  for (const slots of [e1(QUOTE_REF), [...e1(QUOTE_REF), { slot: 'e2', assertions: ['1'] }]]) assert.ok(recompositionGaps({ ...actual, recomposition: declared(slots) } as unknown as PlanSlots, several).length);
  assert.ok(recompositionGaps({ ...actual, execution_requirements: undefined } as unknown as PlanSlots, several).some((gap) => gap.verdict === 'fail'));
});
const only = (issues: Array<{ message: string; verdict: string }>) => { assert.equal(issues.length, 1, JSON.stringify(issues)); return issues[0]!; };
const has = (text: string, ...parts: string[]) => { for (const part of parts) assert.ok(text.includes(part), `missing ${JSON.stringify(part)} in: ${text}`); };

test('a plan without the declaration is told its position, the values to copy and where they are disclosed', () => {
  const gap = only(recompositionGaps(plan(), proof(), { item: ITEM }));
  assert.equal(gap.verdict, 'inconc');
  has(gap.message, DECLARED, JSON.stringify(RECEIPT), JSON.stringify(CASE_ID), '/fields/recomposition', '/fields/recomposition/receipt', '/fields/recomposition/record/test_case_identifier/id', '/fields/recomposition/record/expected_results/slots', ITEM, '"slot":"e1"', '"assertions":["1","2"]', '下一步');
});

test('without the item the position and the values are still named', () => {
  const gap = only(recompositionGaps(plan(), proof()));
  assert.equal(gap.verdict, 'inconc');
  has(gap.message, DECLARED, JSON.stringify(RECEIPT), JSON.stringify(CASE_ID), '/fields/recomposition');
});

test('the assertions offered for a slot are those whose quotation is the slot\'s sentence, and a slot nothing quotes says so', () => {
  const other = expect({ quote: { reference: SOURCE + '/kityminder@1/n/other', text: '别的原句' } });
  const gap = only(recompositionGaps(plan(undefined, [other, expect(), other]), proof(), { item: ITEM }));
  has(gap.message, '"assertions":["2"]');
  const none = only(recompositionGaps(plan(undefined, [other]), proof(), { item: ITEM }));
  has(none.message, QUOTE_REF, QUOTE_TEXT, 'e1');
});

test('a wrong receipt or case id is failed with the value seen and the value expected', () => {
  const wrongReceipt = 'rec:' + 'b'.repeat(64);
  const both = only(recompositionGaps(plan(declared(e1('1'), { receipt: wrongReceipt, case_id: '999' })), proof(), { item: ITEM }));
  assert.equal(both.verdict, 'fail');
  has(both.message, DECLARED + '/receipt', JSON.stringify(wrongReceipt), JSON.stringify(RECEIPT), DECLARED + '/case_id', JSON.stringify('999'), JSON.stringify(CASE_ID), '下一步');
  const caseOnly = only(recompositionGaps(plan(declared(e1('1'), { case_id: '999' })), proof(), { item: ITEM }));
  assert.equal(caseOnly.verdict, 'fail');
  has(caseOnly.message, JSON.stringify('999'), JSON.stringify(CASE_ID));
  assert.ok(!caseOnly.message.includes(DECLARED + '/receipt'), caseOnly.message);
});

test('an assertion the plan does not have is named with the assertion ids the plan has', () => {
  const issues = recompositionGaps(plan(declared(e1('expect_1', 'expect_2'))), proof(), { item: ITEM });
  assert.equal(issues.length, 2, JSON.stringify(issues));
  assert.ok(issues.every(issue => issue.verdict === 'fail'));
  has(issues[0]!.message, DECLARED + '/slots/0/assertions/0', JSON.stringify('expect_1'), '1、2', 'e1');
  has(issues[1]!.message, DECLARED + '/slots/0/assertions/1', JSON.stringify('expect_2'));
  assert.notEqual(issues[0]!.message, issues[1]!.message, 'two different assertions are two different refusals');
});

test('an assertion whose quotation is not the slot\'s sentence shows the reference and the text seen and expected', () => {
  const wrongRef = SOURCE + '/kityminder@1/n/other';
  const reference = only(recompositionGaps(plan(declared(e1('1')), [expect({ quote: { reference: wrongRef, text: QUOTE_TEXT } })]), proof(), { item: ITEM }));
  assert.equal(reference.verdict, 'fail');
  has(reference.message, '/slots/plan/0/data/expects/0/quote', JSON.stringify(wrongRef), JSON.stringify(QUOTE_REF));
  const text = only(recompositionGaps(plan(declared(e1('1')), [expect({ quote: { reference: QUOTE_REF, text: '另一句' } })]), proof(), { item: ITEM }));
  has(text.message, JSON.stringify('另一句'), JSON.stringify(QUOTE_TEXT));
  const criterion = only(recompositionGaps(plan(declared(e1('1')), [expect({ criterion: 'c2' })]), proof({ expected_results: { slots: [{ slot_id: 'e1', atom_id: 'a6', criterion_id: 'c1' }] } }), { item: ITEM }));
  has(criterion.message, JSON.stringify('c2'), JSON.stringify('c1'));
});

test('a slot the record does not have, a shared assertion and a slot without an assertion are failed with their allowed sets', () => {
  const outside = only(recompositionGaps(plan(declared([...e1('1'), { slot: 'e9', assertions: ['2'] }])), proof(), { item: ITEM }));
  assert.equal(outside.verdict, 'fail');
  has(outside.message, DECLARED + '/slots/1/slot', JSON.stringify('e9'), 'e1');
  const twice = proof({ expected_results: { slots: [{ slot_id: 'e1', atom_id: 'a6' }, { slot_id: 'e2', atom_id: 'a6' }] } });
  const shared = recompositionGaps(plan(declared([{ slot: 'e1', assertions: ['1'] }, { slot: 'e2', assertions: ['1'] }])), twice, { item: ITEM });
  assert.ok(shared.some(issue => issue.verdict === 'fail' && issue.message.includes(JSON.stringify('1')) && issue.message.includes('e1') && issue.message.includes('e2')), JSON.stringify(shared));
  const empty = recompositionGaps(plan(declared([{ slot: 'e1', assertions: [] }])), proof(), { item: ITEM });
  const gap = empty.find(issue => issue.verdict === 'inconc')!;
  assert.ok(gap, JSON.stringify(empty));
  has(gap.message, DECLARED + '/slots', 'e1', '"assertions":["1","2"]');
});

const MATRIX: Array<[string, () => PlanSlots, string[]]> = [
  ['no declaration', () => plan(), ['inconc']],
  ['right declaration', () => plan(declared(e1('1', '2'))), []],
  ['wrong receipt', () => plan(declared(e1('1'), { receipt: 'rec:' + 'b'.repeat(64) })), ['fail']],
  ['wrong case id', () => plan(declared(e1('1'), { case_id: '999' })), ['fail']],
  ['wrong receipt and case id', () => plan(declared(e1('1'), { receipt: 'rec:' + 'b'.repeat(64), case_id: '999' })), ['fail']],
  ['unknown assertions', () => plan(declared(e1('x', 'y'))), ['fail', 'fail']],
  ['slot outside the record', () => plan(declared([...e1('1'), { slot: 'e9', assertions: ['2'] }])), ['fail']],
  ['slot without a row', () => plan(declared([])), ['inconc']],
  ['slot with an empty row', () => plan(declared([{ slot: 'e1', assertions: [] }])), ['inconc']],
  ['slot with two rows', () => plan(declared([{ slot: 'e1', assertions: ['1'] }, { slot: 'e1', assertions: ['2'] }])), ['inconc']],
];
test('the verdicts of the declaration check are what they were', () => {
  for (const [label, build, expected] of MATRIX) assert.deepEqual(recompositionGaps(build(), proof(), { item: ITEM }).map(issue => issue.verdict), expected, label);
  for (const [label, build, expected] of MATRIX) assert.deepEqual(recompositionGaps(build(), proof()).map(issue => issue.verdict), expected, label + ' without the item');
});

test('a record the check cannot read is judged as it always was: inconc without a declaration, an error where the old code threw', () => {
  const stub = (record: any): any => ({ receipt: RECEIPT, record });
  const declaredFor = (over: Record<string, unknown> = {}) => plan(declared(e1('1'), over));
  assert.deepEqual(recompositionGaps(plan(), stub({})).map(issue => issue.verdict), ['inconc']);
  assert.deepEqual(recompositionGaps(plan(), stub({ test_case_identifier: { id: CASE_ID }, traceability: { source_atoms: [] } })).map(issue => issue.verdict), ['inconc']);
  assert.deepEqual(recompositionGaps(declaredFor({ receipt: 'rec:' + 'b'.repeat(64) }), stub({})).map(issue => issue.verdict), ['fail']);
  assert.throws(() => recompositionGaps(declaredFor(), stub({})), TypeError);
  assert.throws(() => recompositionGaps(declaredFor(), stub({ test_case_identifier: { id: CASE_ID } })), TypeError);
  assert.throws(() => recompositionGaps(declaredFor(), stub({ test_case_identifier: { id: CASE_ID }, expected_results: { slots: [{ slot_id: 'e1', atom_id: 'a1' }] } })), TypeError);
});

test('a plan checked against no admitted recomposition has nothing to refuse', () => {
  assert.deepEqual(recompositionGaps(plan(), null, { item: ITEM }), []);
});

test('each refusal of the declaration is said to both readers', () => {
  const DIGEST = 'd'.repeat(64), OTHER = SOURCE + '/kityminder@1/n/other', IDS = '（平面的自动化用例是 expects 从 1 起的序号写成字符串，分块的是断言自己的 id）';
  const at = `冻结条目文件 items/<序号>.json（里面的 id 是 ${ITEM}）的 /fields/recomposition：receipt 在 /fields/recomposition/receipt，case_id 在 /fields/recomposition/record/test_case_identifier/id，预期结果判断依据在 /fields/recomposition/record/expected_results/slots`;
  const lateAt = `运行目录的 late.json 里 items 中 id 为 ${ITEM} 的条目的 /late/recomposition（late.json 由 download-run.ts 或 refresh-late.ts 写，是 Hub 这次检查时取的最近受理的重组结果）：record_sha256 在 /late/recomposition/record_sha256，case_id 在 /late/recomposition/record/test_case_identifier/id，预期结果判断依据在 /late/recomposition/record/expected_results/slots，receipt 在 /late/recomposition/receipt（只披露，不检查）`;
  const missing = (where: string, ids: string, next: string) => `自动化用例没有声明它消费的重组记录（recomposition）；位置：${DECLARED}；看到：没有这个字段；值都在${where}；编写简报 briefs/<序号>.md 的自动化用例文件外壳里已经填好同样的 recomposition；各预期结果判断依据可用的断言 id（引文与它的用例原句相同，平面的自动化用例是 expects 从 1 起的序号写成字符串，分块的是断言自己的 id）：${ids}；下一步：在 /slots/plan/0/data 里加上 "recomposition": ${next}`;
  const sentence = `reference ${JSON.stringify(QUOTE_REF)}，text ${JSON.stringify(QUOTE_TEXT)}`, late = { ...proof(), late: true, record_sha256: DIGEST };
  const elsewhere = expect({ quote: { reference: OTHER, text: '别的原句' } }), slotsOf = (...slots: unknown[]) => proof({ expected_results: { slots } });
  const cases: Array<[PlanSlots, unknown, string, RegExp]> = [
    [plan(), proof(), missing(at, 'e1 用 1、2', JSON.stringify(declared(e1('1', '2')))), /^the plan does not declare in recomposition which recomposition record it uses \(at \/slots\/plan\/0\/data\/recomposition; got nothing\)\. .*e1 takes 1, 2\. Next: add to /],
    [plan(undefined, [elsewhere]), late, missing(lateAt, `e1 本条自动化用例没有断言引用它的用例原句（${sentence}），先写这样的断言`, JSON.stringify({ receipt: RECEIPT, record_sha256: DIGEST, case_id: CASE_ID, slots: e1('<断言 id>'), rebindings: [] })), /late\.json of the run directory, .*e1 has no assertion in this plan .*"assertions":\["<assertion id>"\]/],
    [plan(declared(e1('1'), { receipt: 'rec:x', case_id: '999' })), proof(), `recomposition 的 receipt、case_id 不是本条用例已受理的重组记录的，不能用评审或别的用例的替代；位置：${DECLARED}/receipt、${DECLARED}/case_id；看到：receipt "rec:x"，case_id "999"；允许：receipt 只能是 "${RECEIPT}"、case_id 只能是 "${CASE_ID}"；这些值披露在${at}；下一步：照允许的值改写`, /^recomposition does not have the receipt and case_id of .*; got receipt "rec:x", case_id "999"; allowed: receipt only "rec:9+", case_id only /],
    [plan(declared(e1('1'), { record_sha256: 'no' })), late, `recomposition 的 record_sha256 不是本条用例已受理的重组记录的，不能用评审或别的用例的替代；位置：${DECLARED}/record_sha256；看到：record_sha256 "no"；允许：record_sha256 只能是 "${DIGEST}"；这些值披露在${lateAt}；这一条的重组记录按 record_sha256 检查：同一重组运行里别的用例被受理只换 receipt，不换这个值；这个值变了，说明这一条的重组记录重新被受理过，自动化用例要按新记录检查改写；下一步：照允许的值改写`, /only receipt changes and not this value\. .* Next: write the allowed values$/],
    [plan(declared([...e1('1'), { slot: 'e9', assertions: ['2'] }])), proof(), `对应关系里有重组记录之外的预期结果判断依据；位置：${DECLARED}/slots/1/slot；看到："e9"；允许：e1；下一步：改成允许的预期结果判断依据，或删去这一行`, /got "e9"; allowed: e1\)\. Next: write one of the allowed slots, or remove this row$/],
    [plan(declared([{ slot: 'e1', assertions: ['1'] }, { slot: 'e2', assertions: ['1'] }])), slotsOf({ slot_id: 'e1', atom_id: 'a6' }, { slot_id: 'e2', atom_id: 'a6' }), `不同的预期结果判断依据不能共用一个断言；位置：${DECLARED}/slots/1/assertions/0；看到：断言 "1" 已经列在 e1 下，又列在 e2 下；下一步：每个断言只列在一个预期结果判断依据下；e2 另选断言 id（本条自动化用例的断言 id：1、2）`, /got assertion "1" under e1 and again under e2\)\. .*assertion ids of this plan: 1, 2\)$/],
    [plan(declared(e1())), proof(), `重组记录里的预期结果判断依据 e1 还没有自己的断言；位置：${DECLARED}/slots；看到：e1 的一行 assertions 是空的；允许：1、2；允许的是本条自动化用例里引文与 e1 的用例原句相同的断言；下一步：为 e1 写且只写一行 {"slot":"e1","assertions":["1","2"]}`, /got a row for e1 with empty assertions; allowed: 1, 2\)\. .* Next: write exactly one row for e1: \{"slot":"e1","assertions":\["1","2"\]\}$/],
    [plan(declared([]), [elsewhere]), proof(), `重组记录里的预期结果判断依据 e1 还没有自己的断言；位置：${DECLARED}/slots；看到：e1 写了 0 行；允许：无；允许的是本条自动化用例里引文与 e1 的用例原句相同的断言；现在没有这样的断言（${sentence}）；下一步：为 e1 写且只写一行 {"slot":"e1","assertions":["<断言 id>"]}，并先在自动化用例里写一条引文是这句原文的断言`, /got 0 rows for e1; allowed: none\)\. .*; before that, write an assertion in the plan whose quote is this sentence$/],
    [plan(declared(e1('x')), [elsewhere, expect()]), proof(), `预期结果判断依据 e1 列的断言不在本条自动化用例里；位置：${DECLARED}/slots/0/assertions/0；看到："x"；允许：1、2；其中引文与 e1 的用例原句相同的是 2；下一步：改成允许的断言 id${IDS}`, /Those that quote the sentence of the case for e1: 2\. Next: /],
    [plan(declared(e1('x')), [elsewhere]), proof(), `预期结果判断依据 e1 列的断言不在本条自动化用例里；位置：${DECLARED}/slots/0/assertions/0；看到："x"；允许：1；其中没有引文与 e1 的用例原句相同的（${sentence}）；下一步：改成允许的断言 id${IDS}`, /None of these quotes the sentence of the case for e1 \(reference /],
    [plan(declared(e1('1')), [elsewhere, expect()]), proof(), `预期结果判断依据 e1 的断言 "1" 与它的用例原句对不上；位置：/slots/plan/0/data/expects/0/quote；看到：quote.reference 是 "${OTHER}"，应是 "${QUOTE_REF}"，quote.text 是 "别的原句"，应是 "${QUOTE_TEXT}"；下一步：把这条断言的引文改成 e1 的用例原句（${sentence}），断言文字不用变；或在 recomposition 里为 e1 改列引文已经是它的断言：2`, /; got quote\.reference ".*" in place of ".*", quote\.text "别的原句" in place of "对端同步完整"\)\. .* that already quotes it: 2$/],
    [plan(declared(e1('1')), [expect({ criterion: 'c2' })]), slotsOf({ slot_id: 'e1', atom_id: 'a6', criterion_id: 'c1' }), `预期结果判断依据 e1 的断言 "1" 与它的用例原句对不上；位置：/slots/plan/0/data/expects/0/quote；看到：criterion 是 "c2"，应是 "c1"；下一步：把这条断言的 criterion 改成 "c1"`, /; got criterion "c2" in place of "c1"\)\. .*write criterion "c1" in this assertion$/],
  ];
  for (const [slots, admitted, chinese, english] of cases) {
    const gaps = recompositionGaps(slots, admitted, { item: ITEM });
    saidToBoth(gaps, [chinese]); assert.match(gaps[0]!.english, english);
  }
});
