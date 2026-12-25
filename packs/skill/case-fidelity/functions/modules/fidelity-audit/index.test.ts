import assert from 'node:assert/strict';
import { test } from 'node:test';
import BRIEF_FORM from '../../../tables/fidelity-brief.output.schema.json' with { type: 'json' };
import {
  authorStepCoverage, briefText, earlierBriefDigest, embedFidelity, estimateTokens, FIDELITY_MAX_EST_TOKENS, fidelityBrief, fidelityJudgmentProblems,
  fidelityProblems, fidelityState, formatBlockForFidelity, isFidelityBrief, literalLengths, partitionFidelityBlocks, renderFidelityStepState,
  shortenRepeatedLiterals, unknownAuthorStepRefs, uncoveredAuthorStep, uncoveredAuthorStepText, validateModelDisclosure, validateModelJudgment,
} from './index.ts';

const RECORD = {
  schema: 'recompose-record@2',
  test_objective: { text: '验证接口地址与对端互通配置' },
  traceability: {
    source_atoms: [
      { id: 'a1', kind: 'action', text: '进入接口 eth0 视图' },
      { id: 'a2', kind: 'action', text: '配置接口地址 192.0.2.30/24 并启用' },
      { id: 'e1', kind: 'expectation', text: '接口 eth0 显示 192.0.2.30 UP' },
    ],
  },
  test_inputs: {
    actions: [
      { atom_id: 'a1', text: '进入接口 eth0 视图', quote_ref: 'q:1', parameter_bindings: [] },
      { atom_id: 'a2', text: '配置接口地址 192.0.2.30/24 并启用', quote_ref: 'q:2', parameter_bindings: [] },
    ],
  },
  preconditions: [],
};
const LONG_NAME = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');
const JEV_BUDGET = 32_768;

test('fidelityBrief handles both human-written standalone cases and structured records cleanly', () => {
  const given = [{ intent: '人工用例测试', author_steps: ['开启服务', { n: 's2', text: '校验回显' }], expectations: ['状态正常'] }, {
    steps: [{ object: 'dut0', method: 'cmd_config', args: ['service enable'], keywords: {}, author_step_refs: ['1'] }, { object: 'dut0', method: 'cmd_show', args: ['show service'], keywords: {}, author_step_refs: ['s2'] }],
    expects: [{ text: 'normal', after: 2 }],
  }] as const;
  const brief = fidelityBrief('h-1', ...given)!, human = fidelityState('h-1', ...given)!;
  assert.equal(brief.schema, 'scenario-fidelity-brief@4');
  assert.deepEqual([brief.intent, brief.author_steps], ['人工用例测试', [{ n: '1', text: '开启服务' }, { n: 's2', text: '校验回显' }]]);
  assert.equal(earlierBriefDigest('@2', 'h-1', ...given), 'a9fa6956b20d59e56611905674db0bf16fb3e0f1f65d09e5e872a29fd8b74360');
  assert.deepEqual(human.author_steps.map((s) => s.n), ['1', 's2']);
  assert.deepEqual(unknownAuthorStepRefs(brief, { blocks: [], steps: [{ author_step_refs: ['missing'] }] }), [{ pointer: '/steps/0/author_step_refs/0', value: 'missing' }]);
  const cov = authorStepCoverage(human, { steps: [{ author_step_refs: ['1'] }] });
  assert.deepEqual(cov.uncovered.map((s) => s.n), ['s2']);
  assert.match(uncoveredAuthorStepText(human, cov, cov.uncovered[0]!), /author_step_refs/);
  assert.match(uncoveredAuthorStep(human, cov, cov.uncovered[0]!).english, /^no step of the plan says that it carries out the test step s2 \("校验回显"\): .* \(at \/steps\/<n>\/author_step_refs; got "1" in \/steps\/0; allowed: 1, s2\)\. Only the ids of the test steps of the case h-1 go into author_step_refs\. Next: add "s2" to /);
  assert.equal(fidelityBrief('empty', { author_steps: [] }, {}), null);
});

test('an action chosen as the objective cannot hide a constraint in the authored title', () => {
  const record = structuredClone(RECORD);
  record.test_objective.text = record.test_inputs.actions[0]!.text;
  const withoutTitle = fidelityBrief('doc:1', record, {})!;
  assert.equal(withoutTitle.intent, undefined, 'a title that says no more than a step stands there once');
  const title = { kind: 'intent', id: 'title', text: '合成'.repeat(500) + '限定区域' };
  record.traceability.source_atoms.unshift(title);
  const brief = fidelityBrief('doc:1', record, {})!;
  assert.equal(brief.intent, title.text);
  assert.deepEqual(brief.author_steps, withoutTitle.author_steps);
  assert.notEqual(brief.brief_sha256, withoutTitle.brief_sha256);
  const state = fidelityState('doc:1', record, {})!, blocks = partitionFidelityBlocks(state);
  const full = renderFidelityStepState(state, 0, blocks);
  assert.ok(!full.overBudget && full.state.includes(title.text));
  const tight = renderFidelityStepState(state, 0, blocks, full.estTokensAfter - 1);
  assert.ok(tight.overBudget && tight.state.includes(title.text));
});

test('the path, the cited unmet condition and the runtime value chain survive a limited audit budget', () => {
  const path = ['合成', '上级标题下的条件', '取表格中选定的值'];
  const quote = { reference: 'src:synthetic', text: '原始条件' };
  const pre = { state: 'unmet', for: 'use', established_by: [], quote, missing: 'writer hypothesis', next_action: 'writer suggestion' };
  const blocks = [
    { kind: 'CAPTURE', id: 'read', register: 'table_text', call: { object: 'dut', method: 'show', args: ['show table'] } },
    { kind: 'SELECT_CELL', id: 'cell', from: 'table_text', register: 'selected', column: 2, select: { row: 3 }, table: { columns: 2 } },
    { kind: 'STEP', id: 'use', call: { object: 'dut', method: 'set', args: ['set {}'] }, input_register: 'selected' },
  ];
  const plan = { blocks, block_context: { preconditions: [pre] } };
  const brief = fidelityBrief('test', RECORD, plan, { path })!, state = fidelityState('test', RECORD, plan, { path })!;
  assert.deepEqual(state.unmet, [{ for: 'use', established_by: [], quote }]);
  assert.deepEqual(state.exemptions, []);
  assert.doesNotMatch(JSON.stringify([brief, state]), /writer (hypothesis|suggestion)/);
  assert.deepEqual(brief.path, path);
  const sample = fidelityBrief('test', RECORD, { blocks: [{ kind: 'STEP', id: 'use', call: { object: 'dut', method: 'set', args: ['set 10'] } }], block_context: plan.block_context }, { path })!;
  assert.notEqual(sample.brief_sha256, brief.brief_sha256);
  const rendered = renderFidelityStepState(state, 1, partitionFidelityBlocks(state), 1);
  assert.ok(rendered.overBudget && rendered.state.includes(JSON.stringify(path)) && rendered.state.includes(JSON.stringify(quote)));
  for (const value of ['table_text', 'selected', 'set {}', JSON.stringify({ row: 3 }), JSON.stringify({ columns: 2 })])
    assert.ok(rendered.state.includes(value), value);
});

test('a condition after a long prefix changes the audit and survives the sequence budget', () => {
  const prefix = '长'.repeat(2000), observed = prefix + '使用本次返回的值', literal = prefix + '使用固定示例';
  const make = <T>(of: (item: string, original: unknown, plan: unknown) => T | null, value: string): T[] => [
    { intent: value, author_steps: [value], expectations: [value] },
    { traceability: { source_atoms: [{ kind: 'action', id: 'a1', text: value }, { kind: 'expectation', id: 'e1', text: value }] } },
    { test_inputs: { actions: [{ atom_id: 'a1', text: value, adaptation: { adapted_text: literal } }] }, expected_results: { statement: { text: value } } },
  ].map(original => of('case', original, {})!);
  const changed = make(fidelityBrief, literal), states = make(fidelityState, observed);
  for (const [i, brief] of make(fidelityBrief, observed).entries()) {
    assert.equal(brief.author_steps[0].text, observed);
    assert.equal(brief.expectations[0].text, observed);
    assert.notEqual(brief.brief_sha256, changed[i].brief_sha256);
    const rendered = renderFidelityStepState(states[i], 0, partitionFidelityBlocks(states[i]));
    assert.ok(rendered.overBudget && rendered.state.includes(observed));
  }
});

test('a stored digest is checked against the actual review material, independent of JSON key order', () => {
  const brief = fidelityBrief('case', RECORD, { steps: [{ method: 'show', args: ['show table'] }] })!;
  assert.ok(isFidelityBrief(Object.fromEntries(Object.entries(brief).reverse())));
  for (const changed of [{ intent: 'different' }, { author_steps: [] }, { question: [] }, { blocks: [] }, { brief_sha256: '0'.repeat(64) }])
    assert.equal(isFidelityBrief({ ...brief, ...changed }), false);
});

test('fidelityBrief populates exemptions, guards unknown refs/shapes/stale digests, and validates metadata', () => {
  const plan = {
    bucket: 'bed-1', blocks: [],
    steps: [
      { object: 'dut0', method: 'cmd_config', args: ['widget peer 192.0.2.2'], keywords: {}, description: '内部描述', precondition_source: { reference: 'knowledge:manual#peer', text: 'Configure peer' } },
      { object: 'dut0', method: 'cmd_config', args: ['interface eth0'], keywords: {}, author_step_refs: ['a1', 'a2'] },
      { object: 'dut0', method: 'cmd_config', args: ['no widget peer 192.0.2.2'], keywords: {}, cleanup: true, precondition_source: { reference: 'knowledge:manual#peer', text: 'Remove peer' } },
    ],
    expects: [{ text: 'UP', after: 2 }], replacements: [],
  };
  const brief = fidelityBrief('doc:1', RECORD, plan)!, state = fidelityState('doc:1', RECORD, plan)!;
  assert.equal(state.exemptions.length, 2);
  const part = partitionFidelityBlocks(state);
  assert.deepEqual(part.candidateBlocks.map((b) => b.index), [1, 2, 3]);
  const rendered = renderFidelityStepState(state, 1, part);
  assert.ok(!rendered.overBudget && !rendered.state.includes('内部描述') && rendered.state.includes('block[2]'));
  assert.deepEqual(fidelityProblems(brief, undefined).problems.map((p) => p.code), ['fidelity_missing']);
  assert.deepEqual(fidelityProblems(brief, { brief_sha256: '0'.repeat(64), steps: [{ n: 'a1', verdict: 'preserved', step_indices: [2], rationale: 'ok' }, { n: 'a2', verdict: 'preserved', step_indices: [2], rationale: 'ok' }], disclosure: 'ok' }).problems.map((p) => p.code), ['fidelity_stale']);
  const j = { steps: [{ n: 'a1', verdict: 'changed', step_indices: [], rationale: 'changed' }, { n: 'a2', verdict: 'preserved', step_indices: [], rationale: 'missing idx' }], disclosure: '汇总' };
  assert.deepEqual(fidelityJudgmentProblems(brief, j).problems.map((p) => p.code), ['scenario_changed', 'author_step_unbound']);
  const env = embedFidelity(brief, j);
  assert.equal(env.brief_sha256, brief.brief_sha256);
  // What was recorded with an earlier text of the audit still answers the same plan: @2 of the releases before 3.31, and @3 as 3.39.0 and as 3.40.0 wrote it.
  const recorded = (['@2', '1.3.0', '1.4.0'] as const).map((form) => earlierBriefDigest(form, 'doc:1', RECORD, plan));
  assert.deepEqual(recorded, ['2b5c3c2b0768062834a54fc37817310fac36075ac81de7ff37d39289bddfa98d', 'b56f77f5e1b5c76875a028bcc48ecd431ffb4f38dd9c9bc6fbeed9f55e36e679', '3cdc62758d15b42820ecdec334035306233652cb1f43be8ca7dccfd5b3bad732']);
  for (const brief_sha256 of recorded) assert.deepEqual(
    fidelityProblems(brief, { brief_sha256, steps: [{ n: 'a1', verdict: 'preserved', step_indices: [2], rationale: 'ok' }, { n: 'a2', verdict: 'preserved', step_indices: [2], rationale: 'ok' }], disclosure: '汇总' }).problems,
    [],
  );
  assert.ok(validateModelDisclosure({ status: 'unconfirmed', decided_by: 'model', model_version: 'm1' }, '/md').ok);
  assert.ok(validateModelDisclosure({ status: '未确认', decided_by: '模型', model_version: 'm1' }, '/md').ok);
  assert.ok(validateModelJudgment({ status: 'unconfirmed', decided_by: 'model', model_version: 'm1', task: 'sequence', choice: 'preserved', confidence: 0.9 }, '/mj').ok);
  assert.ok(validateModelJudgment({ status: '未确认', decided_by: '模型', model_version: 'm1', task: 'sequence', choice: '保持', confidence: 0.9 }, '/mj').ok);
  assert.ok(!validateModelJudgment({ status: '已确认', decided_by: '模型', model_version: 'm1', task: 'sequence', choice: '保持', confidence: 0.9 }, '/mj').ok);
});

test('renderFidelityStepState truncates oldest steps first, folds repeated >=32-char literals, and keeps Jev budget high', () => {
  assert.deepEqual(literalLengths([{ a: `cmd "${LONG_NAME}"` }]), [{ literal: LONG_NAME, length: 253, labels: [63, 63, 63, 61] }]);
  const atoms = Array.from({ length: 35 }, (_, i) => ({ id: String(i + 1), kind: 'action', text: `第 ${i + 1} 步参数 ${'alpha '.repeat(55)}` }));
  const big = fidelityState('doc:big', { traceability: { source_atoms: atoms }, test_objective: { text: '长流程' } }, { steps: [{ object: 'dut1', method: 'cmd_show', args: ['show run'], keywords: {} }] })!;
  const res = renderFidelityStepState(big, 34, partitionFidelityBlocks(big));
  assert.ok(res.truncated && !res.overBudget && res.estTokensAfter <= FIDELITY_MAX_EST_TOKENS);

  const manyAtoms = Array.from({ length: 420 }, (_, i) => ({ id: String(i + 1), kind: 'action', text: `第 ${i + 1} 步参数 ${'alpha '.repeat(55)}` }));
  const longFlow = fidelityState('doc:flow', { traceability: { source_atoms: manyAtoms } }, { steps: [{ object: 'dut1', method: 'cmd_show', args: ['show run'], keywords: {} }] })!;
  assert.equal(renderFidelityStepState(longFlow, 99, partitionFidelityBlocks(longFlow), JEV_BUDGET).truncated, false);
  assert.equal(renderFidelityStepState(longFlow, 419, partitionFidelityBlocks(longFlow), JEV_BUDGET).truncated, true);

  const repSteps = Array.from({ length: 60 }, (_, i) => ({ object: 'dut1', method: 'cmd_config', args: [i % 4 === 0 ? `host "${LONG_NAME}" 60` : `feature ${i} option ${i * 7} profile ${i * 13}`], keywords: {}, author_step_refs: [String((i % 2) + 1)] }));
  const rep = fidelityState('doc:rep', { traceability: { source_atoms: [{ id: '1', kind: 'action', text: '配域名' }, { id: '2', kind: 'action', text: '启功能' }] } }, { steps: repSteps })!;
  const folded = renderFidelityStepState(rep, 1, partitionFidelityBlocks(rep));
  assert.ok(!folded.overBudget && folded.substitutions.length === 1 && folded.state.includes('[Long literal legend]') && folded.state.split(LONG_NAME).length - 1 === 1);

  const huge = fidelityState('doc:huge', RECORD, { steps: [{ object: 'dut1', method: 'cmd_config', args: ['cmd ' + 'longtoken '.repeat(900)], keywords: {} }] })!;
  const ov = renderFidelityStepState(huge, 0, partitionFidelityBlocks(huge));
  assert.ok(ov.overBudget && ov.estTokensAfter > FIDELITY_MAX_EST_TOKENS && formatBlockForFidelity(huge.blocks[0]!).length > 0 && estimateTokens(ov.state) > FIDELITY_MAX_EST_TOKENS);

  const sh = shortenRepeatedLiterals([`a "${LONG_NAME}"`, `b ${LONG_NAME}`, 'c short']);
  assert.equal(sh.substitutions[0]?.occurrences, 2);
  assert.match(sh.legend, /«L1» = /);

  const recWithPre = {
    ...RECORD,
    preconditions: [{ id: 'p1', atom_id: 'a2', summary: '手册要求开启 peer', status: 'missing', source_refs: ['tree:1111/manual#peer'], missing_fact: 'missing' }],
  };
  const preState = fidelityState('doc:pre', recWithPre, { steps: [{ object: 'dut0', method: 'cmd_config', args: ['widget peer'], keywords: {} }] })!;
  assert.equal(preState.exemptions[0]?.origin, 'record.preconditions');
  assert.deepEqual(preState.exemptions[0]?.prerequisites, ['tree:1111/manual#peer']);
});

test('the rendered state keeps a declared binding and the author step a command implements', () => {
  const command = 'show demo peer "http://192.0.2.200/a.txt"';
  const record = (bindings: unknown[]) => ({
    schema: 'recompose-record@2',
    test_objective: { text: '查看对端' },
    traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: command }, { id: 'e1', kind: 'expectation', text: 'server ready' }] },
    test_inputs: { actions: [{ atom_id: 'a1', text: command, parameter_bindings: bindings }] },
  });
  const plan = (rebindings: unknown[], refs: string[]) => ({
    steps: [{ object: 'widget-seat', method: 'configure', args: [command], keywords: {}, author_step_refs: refs }],
    replacements: [],
    expects: [{ after: 1, text: 'server ready' }],
    recomposition: { rebindings },
  });
  const stateOf = (state: NonNullable<ReturnType<typeof fidelityState>>) => renderFidelityStepState(state, 0, partitionFidelityBlocks(state)).state;
  const declared = fidelityState('syn', record([]), plan([{ slot: '192.0.2.200', from: '192.0.2.200', to: '192.0.2.90', source_of_value: 'backend_server' }], ['a1']))!;
  const none = fidelityState('syn', record([]), plan([], ['a1']))!;
  const licensed = fidelityState('syn', record([{ slot: 'server', kind: 'seat_address', seat: 'server', address_family: 'ipv4', original_literal: '192.0.2.200' }]), plan([], ['a1']))!;
  const declaredState = stateOf(declared), noneState = stateOf(none), licensedState = stateOf(licensed);
  assert.notEqual(declaredState, noneState);
  assert.notEqual(licensedState, noneState);
  assert.match(declaredState, /from=192\.0\.2\.200/);
  assert.match(declaredState, /to=192\.0\.2\.90/);
  assert.match(licensedState, /original_literal=192\.0\.2\.200/);
  assert.equal(noneState.includes('from=192.0.2.200'), false);
  assert.equal(noneState.includes('original_literal=192.0.2.200'), false);
  assert.match(declaredState, /show demo peer "http:\/\/192\.0\.2\.200\/a\.txt"/);
  const other = fidelityState('syn', record([]), plan([], ['a2']))!;
  const otherState = stateOf(other);
  assert.notEqual(otherState, noneState);
  assert.match(otherState, /author_step_refs: a2/);
  assert.match(noneState, /author_step_refs: a1/);
});

test('a plan in steps and a plan in blocks read alike: what runs where, and each assertion with the block whose output it reads', () => {
  const call = (...args: string[]) => ({ object: 'dut0', method: 'cmd', args, keywords: { timeout: 20 } });
  const flat = fidelityBrief('r-1', RECORD, { steps: [call('interface eth0'), call('show interface eth0')], expects: [{ text: 'UP', after: 2 }, { text: 'eth0', after: 1, op: 'not_found' }] })!;
  const blocks = fidelityBrief('r-1', RECORD, { blocks: [{ id: 'b1', kind: 'OBSERVE_ASSERT', call: call('interface eth0'), assertions: [{ id: 'x', output: 'b1', op: 'not_found', literal: 'eth0' }] }, { id: 'b2', kind: 'STEP', call: call('show interface eth0'), output: 'o2' }, { id: 'b3', kind: 'OBSERVE_ASSERT', call: call('show version'), assertions: [{ id: 'y', output: 'o2', op: 'found', literal: 'UP' }, { id: 'z', output: 'o9', op: 'found_times', literal: 'v', count: 3 }] }] })!;
  const read = (id?: string) => [{ index: 1, ...(id ? { id: 'b1' } : {}), host: 'dut0', method: 'cmd', commands: ['interface eth0'], asserts: [{ op: 'not_found', text: 'eth0' }] }, { index: 2, ...(id ? { id: 'b2' } : {}), host: 'dut0', method: 'cmd', commands: ['show interface eth0'], asserts: [{ op: 'found', text: 'UP' }] }];
  assert.deepEqual(flat.blocks, read());
  assert.deepEqual(blocks.blocks, [...read('b1'), { index: 3, id: 'b3', host: 'dut0', method: 'cmd', commands: ['show version'], asserts: [{ op: 'found_times', text: 'v', count: 3, reads: 'no output of this plan' }] }]);
  assert.ok(isFidelityBrief(blocks));
  // Which text counts as found, and what a count means, decide whether a check fails; a brief says it of the checks that its plan has.
  assert.deepEqual([Object.keys(flat.an_entry_holds_when!), Object.keys(blocks.an_entry_holds_when!)], [['not_found', 'found'], ['not_found', 'found', 'found_times']]);
  assert.deepEqual([flat.blocks_left_out, fidelityBrief('r-1', RECORD, { steps: [call('show version')] })!.an_entry_holds_when], [undefined, undefined]);
});

// A plan in blocks shows the op in its assertions. One in steps showed "DOWN" for a text that must be absent and for one that must be there.
test('a judgment service is told how a check of a plan in steps looks for its text, and a digest of an earlier brief is not touched by it', () => {
  const step = { object: 'dut0', method: 'cmd', args: ['show interface eth0'], keywords: {} }, bare = [{ text: 'DOWN', after: 1 }, { text: 'UP', after: 1 }, { text: 'eth0', after: 1 }];
  const plan = { steps: [step], expects: [{ ...bare[0], op: 'not_found' }, { ...bare[1], op: 'found_times', count: 2 }, bare[2]] };
  assert.deepEqual(fidelityState('r-1', RECORD, plan)!.blocks[0]!.asserts, ['not_found: DOWN', 'found_times 2: UP', 'eth0']);
  for (const form of ['@2', '1.3.0'] as const) assert.equal(earlierBriefDigest(form, 'r-1', RECORD, plan), earlierBriefDigest(form, 'r-1', RECORD, { steps: [step], expects: bare }), form);
  // The number beside a text is the device's own, also where the plan gave the device the text in the format of its log.
  const range = { op: 'number_after', min: 1, max: 9 }, log = { object: 'dut0', method: 'cmd_config', args: ['log format "took=%T"'], keywords: {} }, aged = { steps: [log, { ...step, args: ['show log'] }], expects: [{ text: 'took=', after: 2 }, { ...range, text: 'took=', after: 2 }] };
  assert.deepEqual(fidelityBrief('r-1', RECORD, aged)!.blocks[1]!.asserts, [{ op: 'found', text: 'took=', printed_for_every_request: ['took (block 1)'] }, { ...range, text: 'took=' }]);
  assert.deepEqual(fidelityState('r-1', RECORD, aged)!.blocks[1]!.asserts, ['took=', 'number_after from 1 to 9: took=']);
  assert.ok(formatBlockForFidelity({ index: 1, kind: 'OBSERVE_ASSERT', assertions: [{ ...range, literal: 'took=' }] }).includes('assert: number_after from 1 to 9: took='));
  // How a range is judged is said where a plan has one, and nowhere else.
  const asked = (of: unknown): readonly string[] => fidelityBrief('r-1', RECORD, of)!.question;
  assert.deepEqual(asked(aged).slice(0, -1), asked(plan));
});

// The digests are those that the released pack made. Its list of assertions had the op of a check of a step, the two kinds of blocks that are a check themselves, and the checks of the executor.
test('the brief of 1.4.0 is recomputed for plans of every kind, with the scope of the case and without it', () => {
  const call = (line: string) => ({ object: 'dut0', method: 'cmd', args: [line], keywords: {} });
  const blocks = { blocks: [
    { id: 'c', kind: 'CAPTURE', call: call('show table'), register: 'out' },
    { id: 'd', kind: 'CAPTURE_COMPARE', left: 'out', right: 'later', relation: 'differs', output: 'c', expectation: 'src:e1' },
    { id: 'o', kind: 'OBSERVE_ASSERT', call: call('show interface eth0'), assertions: [{ id: 'x', output: 'o', op: 'found_times', literal: 'UP', count: 2, expectation: 'src:e1' }] },
    { id: 'e', kind: 'EXPECT_FROM', call: call('show table'), expected_from: 'out', op: 'not_found', output: 'e', expectation: 'src:e1' },
    { id: 'n', kind: 'EXPECT_FROM', call: call('show table'), expected_from: 'out', op: 'equals', count: 1 },
  ] };
  const steps = { steps: [call('show interface eth0')], expects: [{ text: 'DOWN', after: 1, op: 'not_found' }, { text: 'UP', after: 1, op: 'found_times', count: 2 }, { text: 'eth0', after: 1 }, { text: 'v', op: 'found' }] };
  const scope = { path: ['a', 'b'], declared: { segment: null, identity: 'admin' }, sessions: new Map([[1, { segment: 's', identity: 'i' }]]), checks: new Map([[1, [{ text: 'the check of the executor', expectation: 'src:e1' }, { text: 'one more' }]]]) };
  const made = [[blocks, {}], [blocks, scope], [steps, {}], [steps, scope], [{ steps: steps.steps }, {}]] as const;
  assert.deepEqual(made.map(([plan, where]) => earlierBriefDigest('1.4.0', 'doc:1', RECORD, plan, where)), [
    'b33f2a446e48d78752b1218e23eb87952999244c3b2c4eef321730b4cb9964fb', '74eb2312926a89f52b0c7034350bcee17db77b560e887bc29c5b8fd130b4327e', '7b8b2d7939bc4692a75696d6c14c0a21541dd585d43961ba2eb8e48e076880c5',
    '8b09fb5809f2610bed2db979d6696833cf08515fa86218ce650d1d18ad809ddd', '77c37a257c7231a0faee88c5a06d19a1081ac8f24b86439ecf3a8d1531b0e08d',
  ]);
});

const reading = (atom_id: string, summary: string) => ({ id: `p-${atom_id}`, atom_id, summary, status: 'declared', adjudication_state: 'settled', source_refs: [] });
test('an expected result stands with what the recomposition made of it, as a step does, and nothing is said where it made nothing of it', () => {
  const plan = { steps: [{ object: 'dut0', method: 'cmd', args: ['show interface eth0'], keywords: {} }], expects: [{ text: 'UP', after: 1 }] }, of = (...preconditions: object[]) => fidelityBrief('doc:1', { ...RECORD, preconditions }, plan)!;
  const told = of(reading('e1', '合成依据：UP 是接口的状态'), reading('a1', '合成前置'), reading('e1', '不看对端')), silent = of(reading('e1', '模型没有提出缺口')), says = (brief: { question: readonly string[] }) => brief.question.filter((line) => line.startsWith('read_as'));
  assert.deepEqual(told.expectations, [{ expectation_id: 'e1', text: '接口 eth0 显示 192.0.2.30 UP', read_as: '合成依据：UP 是接口的状态\n不看对端' }]);
  assert.deepEqual(told.author_steps, silent.author_steps, 'what has to be in place for a step is no reading of it');
  assert.deepEqual([says(told).length, says(silent).length, silent.brief_sha256], [1, 0, of().brief_sha256]);
  assert.deepEqual(told.question.toSpliced(3, 1), silent.question, 'and the question says behind the three paragraphs on the plan and on the conditions what a reading is');
});

// The digests are those that the published packs made.
test('the briefs of 1.5.0, 1.6.0 and 1.7.0 are recomputed, and what was recorded with them still answers its plan', () => {
  const call = (line: string) => ({ object: 'dut0', method: 'cmd', args: [line], keywords: {} });
  const read = { ...RECORD, test_inputs: { actions: RECORD.test_inputs.actions.map((one) => ({ ...one, adaptation: { adapted_text: `在设备上${one.text}`, commands: ['set eth0'], equivalence_reason: '合成依据' } })) } };
  const steps = { steps: [call('show interface eth0')], expects: [{ text: 'DOWN', after: 1, op: 'not_found' }, { text: 'UP', after: 1, op: 'found_times', count: 2 }, { text: 'eth0', after: 1 }, { text: 'took=', after: 1, op: 'number_after', min: 1, max: 9 }] };
  const scope = { path: ['a', 'b'], notes: [{ below: 'b', text: '合成说明' }], declared: { segment: null, identity: 'admin' }, sessions: new Map([[1, { segment: 's', identity: 'i' }]]) };
  const moved = { ...steps, recomposition: { rebindings: [{ slot: 's', from: '192.0.2.30', to: '192.0.2.99' }] } };
  const explained = { ...RECORD, preconditions: [reading('e1', '合成依据：UP 是接口的状态')] };
  // Two sentences of the author that exclude each other are told since 1.7.0.
  const excluding = { ...RECORD, open_issues: [{ audience: '用户', missing: '合成', next_action: '合成', due: '合成', atom: 'e1', contradicting_sentences: ['合成甲', '合成乙'] }] };
  // That of 1.5.0, that of 1.6.0, that of 1.6.0 for a plan that goes to a service and has another address, and the same two of 1.7.0: what is said of services and of placed addresses was not said by 1.5.0.
  const made = [
    [excluding, steps, {}, '2ab3344b0a81d980e66700b8c107fb87f85072b091b16863cb938c94aa29f2e8', '9c9fbf09623bf65272b51edb7cd9716f4935b4a796775d7c46078068aa4a13fc', 'afcdde58379674bd6998b4fbb43a00bb3987b9f5e79807ee726f5554e58a55b5',
      '46b7cf59938dfc3cd557a560e19714d7408aacf9022fbdae32eb90ed47d357db', 'ab7856a62cf507060a22a584abf979e848036df502f97cbd9dac2610b445e3a2'],
    [RECORD, steps, {}, '2ab3344b0a81d980e66700b8c107fb87f85072b091b16863cb938c94aa29f2e8', '9c9fbf09623bf65272b51edb7cd9716f4935b4a796775d7c46078068aa4a13fc', 'afcdde58379674bd6998b4fbb43a00bb3987b9f5e79807ee726f5554e58a55b5',
      'a63a92a0cd9468d2cb395a82a196ac5a0684df05d05068b740af28df6805db50', '950fde5ee65f0f28ed1d369da4d3bbbcc2ca4b0511c15c1328ca32b7eed1a7a9'],
    [explained, steps, {}, '2ab3344b0a81d980e66700b8c107fb87f85072b091b16863cb938c94aa29f2e8', '50ae5bfd46ec1fb71664a5204edfc65c29b3a9f30ec0714374be2a03882039da', 'f08e154563e7e9fa7581e0516e09ee7d8840deb760e09a555c497104695465fc',
      'e1ac9a0b186a750e96cfd08dea6400b6c6dff64e216fce023f8fe3cc4a1fe678', '3ea11bdc4c34209e4d93a100fe883a6564e296fd86794da56a21cd9604cf8c98'],
    [read, steps, {}, '43d8254b91e804a546ef817a49bdf9facbbdcf1f46eaa147d6b6baa75a4f1911', '950ccbd804999eff3f0a9f270000c992543153a9948527144669aad793a7ec71', '778159c8ff8b6e97fb463e28f56d91454b69eac109bbe2790d4627b946a7a027',
      'a951c69061db08571d9e77e5aa18b4a3c7cda5aadebfd293f1f7f9a7b2faefc8', '79f2981e36915c8b8d4e8e28701599bc846f511b8064e7894a84d4fecdadcbcb'],
    [RECORD, steps, scope, '4b0da97c6e85f191b43da0b2fcba1609b13d6f6bcf2878ad6c11f58112b24ce1', '70146a5fcde318dc90bd0ec899b4d9dc27290acd050a2efe7bd50d373053a275', 'ccec799d5d9cf9081477aa649c0b9a16a754e268593f157e603adeae9f7a86ff',
      '0f65937d9283c4f0b2392c4a9a030ecf8224f352b72b3f8e793819f4975527b1', '222acf7efa4ce2eb9cd43998f17f8797c9b661bc80d0bbe68b808e46fc7cf8fa'],
    [RECORD, moved, {}, '0abd2eac93ef25b417d8a920a1ef6425ee3ae9b7e7b605eaf87c276968de3632', '8abe56baeb3389269350c23d0a1f4d201cd56d42580e6364fddaff3d3cbf129c', 'afcdde58379674bd6998b4fbb43a00bb3987b9f5e79807ee726f5554e58a55b5',
      'd1637b9494c529a01dc8f5b1ab567a4dd0c746aaeb99255dd9e37999f98f4db6', '950fde5ee65f0f28ed1d369da4d3bbbcc2ca4b0511c15c1328ca32b7eed1a7a9'],
  ] as const;
  const row = (n: string) => ({ n, verdict: 'preserved', step_indices: [1], rationale: 'ok' });
  for (const [record, plan, where, of150, of160, told160, of170, told170] of made) for (const [today, ...before] of [[where, of160, of170], [{ ...where, services: ['http service s at 192.0.2.5:80'], placed: [{ from: '192.0.2.30', to: '192.0.2.77' }] }, told160, told170]] as const) {
    assert.deepEqual((['1.5.0', '1.6.0', '1.7.0'] as const).map((form) => earlierBriefDigest(form, 'doc:1', record, plan, today)), [of150, ...before]);
    const brief = fidelityBrief('doc:1', record, plan, today)!;
    for (const brief_sha256 of [of150, ...before]) {
      assert.notEqual(brief.brief_sha256, brief_sha256);
      assert.deepEqual(fidelityProblems(brief, { brief_sha256, steps: [row('a1'), row('a2')], disclosure: '合成说明' }).problems, []);
    }
  }
});

test('a line of a note stands under it again with what a source says of it and the sentence of the case that says otherwise; without either the brief is the one it was, and the earlier briefs are the same in any case', () => {
  const plan = { steps: [{ object: 'dut0', method: 'cmd', args: ['show interface eth0'], keywords: {} }], expects: [{ text: 'UP', after: 1 }] }, note = { below: 'b', text: '两侧协议相同\n只看一侧\n用默认端口' }, line = (words: string, ...quotes: string[]) => ({ line: words, quotes });
  const scope = (lines?: ReadonlyArray<{ line: string; quotes: string[]; replaced_by?: string[] }>) => ({ path: ['a', 'b'], notes: [{ ...note, ...(lines ? { lines } : {}) }] }), of = (lines?: Parameters<typeof scope>[0]) => fidelityBrief('doc:1', RECORD, plan, scope(lines))!;
  const said = [line('两侧协议相同', '合成手册：不设置时另一侧使用旧协议。'), { ...line('只看一侧'), replaced_by: ['a2'] }, { ...line('用默认端口', '合成：默认端口是 80'), replaced_by: ['title', 'a1', 'a1'] }], told = of(said), bare = of();
  // Which sentences they are, and nothing of what would follow: whether they say anything of the line is for the auditor.
  assert.deepEqual(told.branch_notes, [{ ...note, lines: [{ line: '两侧协议相同', sources_say: ['合成手册：不设置时另一侧使用旧协议。'] }, { line: '只看一侧', otherwise: 'The recomposition judges that a2 says otherwise' }, { line: '用默认端口', sources_say: ['合成：默认端口是 80'], otherwise: 'The recomposition judges that the title and a1 say otherwise' }] }]);
  assert.deepEqual({ ...told, branch_notes: bare.branch_notes, brief_sha256: bare.brief_sha256 }, bare, 'nothing else changes, the question included');
  assert.deepEqual([bare.branch_notes, of([]).brief_sha256, of([line('两侧协议相同')]).brief_sha256, of([{ ...line('两侧协议相同'), replaced_by: [] }]).brief_sha256], [[note], bare.brief_sha256, bare.brief_sha256, bare.brief_sha256]);
  for (const form of ['1.7.0', '1.6.0', '1.5.0', '1.4.0', '1.3.0', '@2'] as const) assert.equal(earlierBriefDigest(form, 'doc:1', RECORD, plan, scope(said)), earlierBriefDigest(form, 'doc:1', RECORD, plan, scope()), form);
  assert.deepEqual(Object.keys(BRIEF_FORM.properties.branch_notes.items.properties.lines.items.properties), ['line', 'sources_say', 'otherwise'], 'the published form of a brief has the same fields');
});

test('a value that a plan keeps, a row that has to be there and a comparison are told in the words of the plan', () => {
  const call = { object: 'dut0', method: 'cmd', args: ['show table'], keywords: {} };
  const brief = fidelityBrief('r-1', RECORD, { blocks: [
    { id: 'c', kind: 'CAPTURE', call, register: 'out' },
    { id: 's', kind: 'SELECT_CELL', call: { object: 'dut0', method: 'table_cell', args: [], keywords: {} }, from: 'out', register: 'cell', table: { format: 'delimited', separator: '|', columns: 2, header: false }, column: 1, select: { row: 100 } },
    { id: 'b', kind: 'SELECT_CELL', call: { object: 'dut0', method: 'table_cell', args: [], keywords: {} }, from: 'out', register: 'count', table: { format: 'blanks', separator: '', columns: 4, header: false }, column: 3, select: { where: [{ column: 1, value: 'demo_refused' }] } },
    { id: 'u', kind: 'STEP', call: { ...call, args: ['set {}'] }, input_register: 'cell' },
    { id: 'd', kind: 'CAPTURE_COMPARE', left: 'out', right: 'later', relation: 'differs' },
    { id: 'e', kind: 'EXPECT_FROM', call, expected_from: 'cell', op: 'found' },
  ] })!;
  assert.deepEqual(brief.blocks.map(({ index: _i, id: _d, host: _h, method: _m, commands: _c, ...rest }) => rest), [
    { keeps_as: 'out' },
    { keeps_as: 'cell', asserts: [{ op: 'has_row', of: 'out', row: 100, split_at: '|', columns: 2, header: false }] },
    { keeps_as: 'count', asserts: [{ op: 'has_row', of: 'out', where: [{ column: 1, value: 'demo_refused' }], split_at: 'every run of blanks', columns: 4, header: false }] },
    { fills_in: 'cell' }, { asserts: [{ op: 'differs', left: 'out', right: 'later' }] }, { asserts: [{ op: 'found', text_kept_as: 'cell' }] },
  ]);
});

test('a file that a plan puts on a host stands once, line by line, with the block that completes it; its parts and the steps of the program are left out', () => {
  const program = 'import sys\nprint("READY")\n', code = Buffer.from(program).toString('base64'), at = Math.ceil(code.length / 8) * 4;
  const put = (host: string, name: string) => [`printf %s ${code.slice(0, at)} >/tmp/${name}.b64`, `printf %s ${code.slice(at)} >>/tmp/${name}.b64 && base64 -d </tmp/${name}.b64 >/tmp/${name} && rm -f /tmp/${name}.b64 && echo FILE_OK`].map((line) => ({ object: host, method: 'cmd', args: [line], keywords: {} }));
  const brief = fidelityBrief('r-1', RECORD, { steps: [{ object: 'h1', method: 'cmd', args: ['stty cols 4000 2>/dev/null || true'], keywords: {} }, ...put('h1', 'a.py'), ...put('h2', 'a.py')] })!;
  assert.deepEqual(brief.blocks, [
    { index: 3, host: 'h1', method: 'cmd', writes: '/tmp/a.py', text: ['import sys', 'print("READY")'] },
    { index: 5, host: 'h2', method: 'cmd', writes: '/tmp/a.py', text: 'the same as in block 3' },
  ]);
  assert.match(brief.blocks_left_out!, /^1-2, 4: /, 'and it says which ones it leaves out');
  // A tool of an earlier pack travels compressed: a brief says what its options do and what its lines count, once.
  const tool = (host: string) => ({ object: host, method: 'cmd', args: ['printf %s H4sIAAAA >/tmp/t.py.b64 && base64 -d </tmp/t.py.b64 | gzip -d >/tmp/t.py && rm -f /tmp/t.py.b64'], keywords: {} });
  const [first, second] = fidelityBrief('r-1', RECORD, { steps: [tool('h1'), tool('h2')] })!.blocks;
  assert.match(String(first!.text), /^a tool of the pack that sends requests .* TX lines are what it sent itself, RX lines what reached it/);
  assert.equal(second!.text, 'the same as in block 1');
  const lines = briefText(brief).split('\n');
  assert.deepEqual(JSON.parse(lines.join('\n')), brief);
  assert.ok(lines.includes('   "print(\\"READY\\")"'), 'a line of a text has a line of its own');
  // A judgment that was recorded with an earlier release names the parts of a file too, and the brief of today does not list them.
  const plan = { steps: [...put('h1', 'a.py')] }, row = (n: string) => ({ n, verdict: 'preserved', step_indices: [1, 2], rationale: 'ok' }), judged = { steps: [row('a1'), row('a2')], disclosure: '合成说明' };
  const today = fidelityBrief('r-1', RECORD, plan)!;
  for (const form of ['1.3.0', '1.4.0'] as const) assert.deepEqual(fidelityProblems(today, { ...judged, brief_sha256: earlierBriefDigest(form, 'r-1', RECORD, plan) }).problems, [], form);
  assert.deepEqual(fidelityProblems(today, { ...judged, brief_sha256: today.brief_sha256 }).problems.map((p) => p.code), ['fidelity_shape']);
});

test('no line of a brief is longer than what read_file shows of one, and the brief that is read back is the one that was made', () => {
  const said = (sign: string): string => sign.repeat(900), reading = { id: 'p1', atom_id: 'e1', summary: said('读'), quote: said('引'), status: 'declared', adjudication_state: 'settled', source_refs: [] };
  const record = { ...RECORD, traceability: { source_atoms: RECORD.traceability.source_atoms.map((atom) => (atom.id === 'e1' ? { ...atom, text: said('望') } : atom)) }, preconditions: [reading] };
  const brief = fidelityBrief('r-1', record, { steps: [{ object: 'dut0', method: 'cmd', args: [said('a'), said('b'), said('c')], keywords: {}, author_step_refs: ['a1', 'a2'] }] })!, text = briefText(brief), lines = text.split('\n');
  assert.ok(JSON.stringify(brief.expectations[0]).length > 2_000 && JSON.stringify(brief.blocks[0]).length > 2_000, 'each was one line');
  assert.deepEqual(lines.filter((line) => line.length > 2_000), []);
  assert.deepEqual(JSON.parse(text), brief);
  assert.ok(isFidelityBrief(JSON.parse(text)), 'the digest is taken of what the brief says, and not of its lines');
});

test('a brief has the length of a long name, the address that stands for one of the author, and which of several expectations an assertion is for', () => {
  const record = { ...RECORD, traceability: { source_atoms: [...RECORD.traceability.source_atoms.map((atom) => (atom.id === 'e1' ? { ...atom, quote_ref: 'src:e1' } : atom)), { id: 'e2', kind: 'expectation', text: '名称完整', quote_ref: 'src:e2' }] } };
  const step = { object: 'dut0', method: 'cmd', args: [`name "${LONG_NAME}"`], keywords: {}, author_step_refs: ['a2'] };
  const brief = fidelityBrief('r-1', record, { steps: [step], expects: [{ after: 1, text: LONG_NAME, quote: { reference: 'src:e2', text: '名称完整' } }], recomposition: { rebindings: [{ slot: 's', from: '192.0.2.30', to: '192.0.2.99' }, { slot: 't', from: '198.51.100.1', to: '192.0.2.98' }] } })!;
  assert.deepEqual(brief.lengths_counted_by_program, [{ literal: LONG_NAME, length: 253, labels: [63, 63, 63, 61] }]);
  assert.deepEqual(brief.addresses, ['the plan has 192.0.2.99 where the author has 192.0.2.30'], 'and none that the author did not write');
  // The recomposition guesses whose address it is. Where the plan says what stands there, the guess would be a second answer: 59 of 108 briefs had one, such as the address of the device for the server of a request.
  const guess = { original_literal: '192.0.2.30', seat: 'dut0', address_family: 'ipv4' }, plan = (more: object) => ({ steps: [step], expects: [], recomposition: { rebindings: [guess] }, ...more }), told = (data: object) => fidelityBrief('r-1', record, data)!.addresses;
  assert.deepEqual([told(plan({ replacements: [{ case: '192.0.2.30', bed: '192.0.2.99' }] })), told(plan({}))], [['the plan has 192.0.2.99 where the author has 192.0.2.30'], ['192.0.2.30 was read as the ipv4 address of dut0']]);
  assert.deepEqual(brief.blocks[0], { index: 1, host: 'dut0', method: 'cmd', commands: step.args, asserts: [{ op: 'found', text: LONG_NAME, for: 'e2' }], author_steps: ['a2'] });
});

test('an assertion on a device whose every word the plan wrote itself, in a log format or a request, says which blocks wrote it', () => {
  const block = (id: string, kind: string, object: string, line: string, literal?: string) => ({ id, kind, call: { object, method: 'cmd', args: [line], keywords: {} }, ...(literal ? { output: id, assertions: [{ id: `${id}-a`, output: id, op: 'found', literal }] } : {}) });
  const reads = (literal: string) => fidelityBrief('r-1', RECORD, { blocks: [block('f', 'CONFIG', 'dut0', 'log query custom "probe %c %n"'), block('r', 'CONFIG', 'dut0', 'filter rule "rule1" drop'), block('q', 'STEP', 'host0', 'lookup www.example.com'), block('l', 'OBSERVE_ASSERT', 'dut0', 'show log', literal)] })!.blocks[3]!.asserts;
  assert.deepEqual(reads('probe .* www\\.example\\.com'), [{ op: 'found', text: 'probe .* www\\.example\\.com', printed_for_every_request: ['probe (block 1)', 'www.example.com (block 3)'] }]);
  assert.deepEqual(reads('rule1'), [{ op: 'found', text: 'rule1' }]);
  // Without a log format of the plan nothing is known of what the device prints for every request: a table of it shows what it did.
  const table = fidelityBrief('r-1', RECORD, { blocks: [block('c', 'CONFIG', 'dut0', 'widget window size 4096'), block('q', 'STEP', 'host0', 'send 4096 bytes'), block('t', 'OBSERVE_ASSERT', 'dut0', 'show widget', '4096')] })!.blocks[2]!.asserts;
  assert.deepEqual(table, [{ op: 'found', text: '4096' }]);
});
