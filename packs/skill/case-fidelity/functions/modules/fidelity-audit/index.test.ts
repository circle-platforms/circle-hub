import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  authorStepCoverage, briefDigestV2, embedFidelity, estimateTokens, FIDELITY_MAX_EST_TOKENS, fidelityBrief, fidelityJudgmentProblems,
  fidelityProblems, formatBlockForFidelity, isFidelityBrief, literalLengths, partitionFidelityBlocks, renderFidelityStepState,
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
  const human = fidelityBrief('h-1', { intent: '人工用例测试', author_steps: ['开启服务', { n: 's2', text: '校验回显' }], expectations: ['状态正常'] }, {
    steps: [{ object: 'dut0', method: 'cmd_config', args: ['service enable'], keywords: {}, author_step_refs: ['1'] }, { object: 'dut0', method: 'cmd_show', args: ['show service'], keywords: {}, author_step_refs: ['s2'] }],
    expects: [{ text: 'normal', after: 2 }],
  })!;
  assert.equal(human.schema, 'scenario-fidelity-brief@3');
  assert.equal(
    briefDigestV2('h-1', { intent: '人工用例测试', author_steps: ['开启服务', { n: 's2', text: '校验回显' }], expectations: ['状态正常'] }, {
      steps: [{ object: 'dut0', method: 'cmd_config', args: ['service enable'], keywords: {}, author_step_refs: ['1'] }, { object: 'dut0', method: 'cmd_show', args: ['show service'], keywords: {}, author_step_refs: ['s2'] }],
      expects: [{ text: 'normal', after: 2 }],
    }),
    'a9fa6956b20d59e56611905674db0bf16fb3e0f1f65d09e5e872a29fd8b74360',
  );
  assert.deepEqual(human.author_steps.map((s) => s.n), ['1', 's2']);
  assert.deepEqual(unknownAuthorStepRefs(human, { blocks: [], steps: [{ author_step_refs: ['missing'] }] }), [{ pointer: '/steps/0/author_step_refs/0', value: 'missing' }]);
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
  assert.equal(withoutTitle.intent, record.test_objective.text);
  const title = { kind: 'intent', id: 'title', text: '合成'.repeat(500) + '限定区域' };
  record.traceability.source_atoms.unshift(title);
  const brief = fidelityBrief('doc:1', record, {})!;
  assert.equal(brief.intent, title.text);
  assert.deepEqual(brief.author_steps, withoutTitle.author_steps);
  assert.notEqual(brief.brief_sha256, withoutTitle.brief_sha256);
  const blocks = partitionFidelityBlocks(brief);
  const full = renderFidelityStepState(brief, 0, blocks);
  assert.ok(!full.overBudget && full.state.includes(title.text));
  const tight = renderFidelityStepState(brief, 0, blocks, full.estTokensAfter - 1);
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
  const brief = fidelityBrief('test', RECORD, plan, { path })!;
  assert.deepEqual(brief.mechanical.unmet, [{ for: 'use', established_by: [], quote }]);
  assert.deepEqual(brief.mechanical.exemptions, []);
  assert.ok(!JSON.stringify(brief).includes('writer'));
  const sample = fidelityBrief('test', RECORD, { blocks: [{ kind: 'STEP', id: 'use', call: { object: 'dut', method: 'set', args: ['set 10'] } }], block_context: plan.block_context }, { path })!;
  assert.notEqual(sample.brief_sha256, brief.brief_sha256);
  const rendered = renderFidelityStepState(brief, 1, partitionFidelityBlocks(brief), 1);
  assert.ok(rendered.overBudget && rendered.state.includes(JSON.stringify(path)) && rendered.state.includes(JSON.stringify(quote)));
  for (const value of ['table_text', 'selected', 'set {}', JSON.stringify({ row: 3 }), JSON.stringify({ columns: 2 })])
    assert.ok(rendered.state.includes(value), value);
});

test('a condition after a long prefix changes the audit and survives the sequence budget', () => {
  const prefix = '长'.repeat(2000), observed = prefix + '使用本次返回的值', literal = prefix + '使用固定示例';
  const make = (value: string) => [
    { intent: value, author_steps: [value], expectations: [value] },
    { traceability: { source_atoms: [{ kind: 'action', id: 'a1', text: value }, { kind: 'expectation', id: 'e1', text: value }] } },
    { test_inputs: { actions: [{ atom_id: 'a1', text: value, adaptation: { adapted_text: literal } }] }, expected_results: { statement: { text: value } } },
  ].map(original => fidelityBrief('case', original, {})!);
  const changed = make(literal);
  for (const [i, brief] of make(observed).entries()) {
    assert.equal(brief.author_steps[0].author_text ?? brief.author_steps[0].text, observed);
    assert.equal(brief.expectations[0].text, observed);
    assert.notEqual(brief.brief_sha256, changed[i].brief_sha256);
    const rendered = renderFidelityStepState(brief, 0, partitionFidelityBlocks(brief));
    assert.ok(rendered.overBudget && rendered.state.includes(observed));
  }
});

test('a stored digest is checked against the actual review material, independent of JSON key order', () => {
  const brief = fidelityBrief('case', RECORD, { steps: [{ method: 'show', args: ['show table'] }] })!;
  assert.ok(isFidelityBrief(Object.fromEntries(Object.entries(brief).reverse())));
  for (const changed of [{ intent: 'different' }, { author_steps: [] }, { rules: [] }, { blocks: [] }, { brief_sha256: '0'.repeat(64) }])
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
  const brief = fidelityBrief('doc:1', RECORD, plan)!;
  assert.equal(brief.mechanical.exemptions.length, 2);
  const part = partitionFidelityBlocks(brief);
  assert.deepEqual(part.candidateBlocks.map((b) => b.index), [1, 2, 3]);
  const rendered = renderFidelityStepState(brief, 1, part);
  assert.ok(!rendered.overBudget && !rendered.state.includes('内部描述') && rendered.state.includes('block[2]'));
  assert.deepEqual(fidelityProblems(brief, undefined).problems.map((p) => p.code), ['fidelity_missing']);
  assert.deepEqual(fidelityProblems(brief, { brief_sha256: '0'.repeat(64), steps: [{ n: 'a1', verdict: 'preserved', step_indices: [2], rationale: 'ok' }, { n: 'a2', verdict: 'preserved', step_indices: [2], rationale: 'ok' }], disclosure: 'ok' }).problems.map((p) => p.code), ['fidelity_stale']);
  const j = { steps: [{ n: 'a1', verdict: 'changed', step_indices: [], rationale: 'changed' }, { n: 'a2', verdict: 'preserved', step_indices: [], rationale: 'missing idx' }], disclosure: '汇总' };
  assert.deepEqual(fidelityJudgmentProblems(brief, j).problems.map((p) => p.code), ['scenario_changed', 'author_step_unbound']);
  const env = embedFidelity(brief, j);
  assert.equal(env.brief_sha256, brief.brief_sha256);
  const v2Digest = briefDigestV2('doc:1', RECORD, plan);
  assert.equal(v2Digest, '2b5c3c2b0768062834a54fc37817310fac36075ac81de7ff37d39289bddfa98d');
  assert.deepEqual(
    fidelityProblems(brief, { brief_sha256: v2Digest, steps: [{ n: 'a1', verdict: 'preserved', step_indices: [2], rationale: 'ok' }, { n: 'a2', verdict: 'preserved', step_indices: [2], rationale: 'ok' }], disclosure: '汇总' }).problems,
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
  const big = fidelityBrief('doc:big', { traceability: { source_atoms: atoms }, test_objective: { text: '长流程' } }, { steps: [{ object: 'dut1', method: 'cmd_show', args: ['show run'], keywords: {} }] })!;
  const res = renderFidelityStepState(big, 34, partitionFidelityBlocks(big));
  assert.ok(res.truncated && !res.overBudget && res.estTokensAfter <= FIDELITY_MAX_EST_TOKENS);

  const manyAtoms = Array.from({ length: 420 }, (_, i) => ({ id: String(i + 1), kind: 'action', text: `第 ${i + 1} 步参数 ${'alpha '.repeat(55)}` }));
  const longFlow = fidelityBrief('doc:flow', { traceability: { source_atoms: manyAtoms } }, { steps: [{ object: 'dut1', method: 'cmd_show', args: ['show run'], keywords: {} }] })!;
  assert.equal(renderFidelityStepState(longFlow, 99, partitionFidelityBlocks(longFlow), JEV_BUDGET).truncated, false);
  assert.equal(renderFidelityStepState(longFlow, 419, partitionFidelityBlocks(longFlow), JEV_BUDGET).truncated, true);

  const repSteps = Array.from({ length: 60 }, (_, i) => ({ object: 'dut1', method: 'cmd_config', args: [i % 4 === 0 ? `host "${LONG_NAME}" 60` : `feature ${i} option ${i * 7} profile ${i * 13}`], keywords: {}, author_step_refs: [String((i % 2) + 1)] }));
  const rep = fidelityBrief('doc:rep', { traceability: { source_atoms: [{ id: '1', kind: 'action', text: '配域名' }, { id: '2', kind: 'action', text: '启功能' }] } }, { steps: repSteps })!;
  const folded = renderFidelityStepState(rep, 1, partitionFidelityBlocks(rep));
  assert.ok(!folded.overBudget && folded.substitutions.length === 1 && folded.state.includes('[Long literal legend]') && folded.state.split(LONG_NAME).length - 1 === 1);

  const huge = fidelityBrief('doc:huge', RECORD, { steps: [{ object: 'dut1', method: 'cmd_config', args: ['cmd ' + 'longtoken '.repeat(900)], keywords: {} }] })!;
  const ov = renderFidelityStepState(huge, 0, partitionFidelityBlocks(huge));
  assert.ok(ov.overBudget && ov.estTokensAfter > FIDELITY_MAX_EST_TOKENS && formatBlockForFidelity(huge.blocks[0]!).length > 0 && estimateTokens(ov.state) > FIDELITY_MAX_EST_TOKENS);

  const sh = shortenRepeatedLiterals([`a "${LONG_NAME}"`, `b ${LONG_NAME}`, 'c short']);
  assert.equal(sh.substitutions[0]?.occurrences, 2);
  assert.match(sh.legend, /«L1» = /);

  const recWithPre = {
    ...RECORD,
    preconditions: [{ id: 'p1', atom_id: 'a2', summary: '手册要求开启 peer', status: 'missing', source_refs: ['tree:1111/manual#peer'], missing_fact: 'missing' }],
  };
  const preBrief = fidelityBrief('doc:pre', recWithPre, { steps: [{ object: 'dut0', method: 'cmd_config', args: ['widget peer'], keywords: {} }] })!;
  assert.equal(preBrief.mechanical.exemptions[0]?.origin, 'record.preconditions');
  assert.deepEqual(preBrief.mechanical.exemptions[0]?.prerequisites, ['tree:1111/manual#peer']);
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
  const stateOf = (brief: NonNullable<ReturnType<typeof fidelityBrief>>) => renderFidelityStepState(brief, 0, partitionFidelityBlocks(brief)).state;
  const declared = fidelityBrief('syn', record([]), plan([{ slot: '192.0.2.200', from: '192.0.2.200', to: '192.0.2.90', source_of_value: 'backend_server' }], ['a1']))!;
  const none = fidelityBrief('syn', record([]), plan([], ['a1']))!;
  const licensed = fidelityBrief('syn', record([{ slot: 'server', kind: 'seat_address', seat: 'server', address_family: 'ipv4', original_literal: '192.0.2.200' }]), plan([], ['a1']))!;
  const declaredState = stateOf(declared), noneState = stateOf(none), licensedState = stateOf(licensed);
  assert.notEqual(declared.brief_sha256, none.brief_sha256);
  assert.notEqual(declaredState, noneState);
  assert.notEqual(licensedState, noneState);
  assert.match(declaredState, /from=192\.0\.2\.200/);
  assert.match(declaredState, /to=192\.0\.2\.90/);
  assert.match(licensedState, /original_literal=192\.0\.2\.200/);
  assert.equal(noneState.includes('from=192.0.2.200'), false);
  assert.equal(noneState.includes('original_literal=192.0.2.200'), false);
  assert.match(declaredState, /show demo peer "http:\/\/192\.0\.2\.200\/a\.txt"/);
  const other = fidelityBrief('syn', record([]), plan([], ['a2']))!;
  const otherState = stateOf(other);
  assert.notEqual(otherState, noneState);
  assert.match(otherState, /author_step_refs: a2/);
  assert.match(noneState, /author_step_refs: a1/);
});

test('the auditor is told of every assertion the block whose output it reads; the program lists it and judges nothing', () => {
  const flat = fidelityBrief('r-1', RECORD, { steps: [{ object: 'dut0', method: 'cmd', args: ['interface eth0'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show interface eth0'], keywords: {} }], expects: [{ text: 'UP', after: 2 }, { text: 'eth0', after: 1 }] })!;
  assert.deepEqual(flat.mechanical.assertion_reads, [{ text: 'UP', reads: 2, command: 'show interface eth0' }, { text: 'eth0', reads: 1, command: 'interface eth0' }]);
  const call = (...args: string[]) => ({ object: 'dut0', method: 'cmd', args, keywords: {} });
  const blocks = fidelityBrief('r-1', RECORD, { blocks: [{ id: 'b1', kind: 'OBSERVE_ASSERT', call: call('show interface eth0'), output: 'o1', assertions: [{ id: 'x', output: 'o1', op: 'found', literal: 'UP', expectation: 'e1' }] }, { id: 'b2', kind: 'OBSERVE_ASSERT', call: call('show version'), output: 'o2', assertions: [{ id: 'y', output: 'o9', op: 'found', literal: 'z', expectation: 'e1' }] }] })!;
  assert.deepEqual(blocks.mechanical.assertion_reads, [{ text: 'UP', reads: 1, command: 'show interface eth0', expectation: 'e1' }, { text: 'z', reads: null, command: '', expectation: 'e1' }]);
  assert.ok(isFidelityBrief(blocks));
  // A block that compares with a captured text, and one that compares two of them, are assertions themselves: an empty list says that a plan has none.
  const captured = fidelityBrief('r-1', RECORD, { blocks: [{ id: 'b1', kind: 'CAPTURE', call: call('show interface eth0'), output: 'first' }, { id: 'b2', kind: 'EXPECT_FROM', call: call('show version'), output: 'second', expected_from: 'first', op: 'found', expectation: 'e1' }, { id: 'b3', kind: 'CAPTURE_COMPARE', left: 'first', right: 'second', output: 'second', relation: 'same', expectation: 'e1' }] })!;
  assert.deepEqual(captured.mechanical.assertion_reads, [{ text: 'the text captured as first', reads: 2, command: 'show version', expectation: 'e1', op: 'found' }, { text: 'first and second: same', reads: 2, command: 'show version', expectation: 'e1' }]);
});

// A plan in blocks shows the op in its assertions. One in steps showed "DOWN" for a text that must be absent and for one that must be there.
test('a check of a plan in steps that does more than find its text is shown with what it does', () => {
  const step = { object: 'dut0', method: 'cmd', args: ['show interface eth0'], keywords: {} }, bare = [{ text: 'DOWN', after: 1 }, { text: 'UP', after: 1 }, { text: 'eth0', after: 1 }];
  const plan = { steps: [step], expects: [{ ...bare[0], op: 'not_found' }, { ...bare[1], op: 'found_times', count: 2 }, bare[2]] }, brief = fidelityBrief('r-1', RECORD, plan)!, reads = { reads: 1, command: 'show interface eth0' };
  assert.deepEqual(brief.mechanical.assertion_reads, [{ text: 'DOWN', ...reads, op: 'not_found' }, { text: 'UP', ...reads, op: 'found_times', count: 2 }, { text: 'eth0', ...reads }]);
  assert.deepEqual(brief.blocks[0]!.asserts, ['not_found: DOWN', 'found_times 2: UP', 'eth0']);
  assert.ok(isFidelityBrief(brief));
  assert.equal(briefDigestV2('r-1', RECORD, plan), briefDigestV2('r-1', RECORD, { steps: [step], expects: bare }), 'a verdict kept from the older form of the brief stays bound');
  // The number beside a text is the device's own, also where the plan gave the device the text in the format of its log.
  const range = { op: 'number_after', min: 1, max: 9 }, log = { object: 'dut0', method: 'cmd_config', args: ['log format "took=%T"'], keywords: {} }, steps = [log, { ...step, args: ['show log'] }], aged = fidelityBrief('r-1', RECORD, { steps, expects: [{ text: 'took=', after: 2 }, { ...range, text: 'took=', after: 2 }] })!;
  assert.deepEqual(aged.mechanical.assertion_reads.map(({ op, min, max, printed_for_every_request: own }) => [op, min, max, own?.length]), [[undefined, undefined, undefined, 1], ['number_after', 1, 9, undefined]]);
  assert.deepEqual(aged.blocks[1]!.asserts, ['took=', 'number_after from 1 to 9: took=']);
  assert.ok(formatBlockForFidelity({ index: 1, kind: 'OBSERVE_ASSERT', assertions: [{ ...range, literal: 'took=' }] }).includes('assert: number_after from 1 to 9: took='));
});

test('an assertion on a device whose every word the plan wrote itself, in a log format or a request, is listed with the blocks that wrote it', () => {
  const block = (id: string, kind: string, object: string, line: string, literal?: string) => ({ id, kind, call: { object, method: 'cmd', args: [line], keywords: {} }, ...(literal ? { output: id, assertions: [{ id: `${id}-a`, output: id, op: 'found', literal }] } : {}) });
  const reads = (literal: string) => fidelityBrief('r-1', RECORD, { blocks: [block('f', 'CONFIG', 'dut0', 'log query custom "probe %c %n"'), block('r', 'CONFIG', 'dut0', 'filter rule "rule1" drop'), block('q', 'STEP', 'host0', 'lookup www.example.com'), block('l', 'OBSERVE_ASSERT', 'dut0', 'show log', literal)] })!.mechanical.assertion_reads;
  assert.deepEqual(reads('probe .* www\\.example\\.com'), [{ text: 'probe .* www\\.example\\.com', reads: 4, command: 'show log', printed_for_every_request: ['probe (block 1)', 'www.example.com (block 3)'] }]);
  assert.deepEqual(reads('rule1'), [{ text: 'rule1', reads: 4, command: 'show log' }]);
  // Without a log format of the plan nothing is known of what the device prints for every request: a table of it shows what it did.
  const table = fidelityBrief('r-1', RECORD, { blocks: [block('c', 'CONFIG', 'dut0', 'widget window size 4096'), block('q', 'STEP', 'host0', 'send 4096 bytes'), block('t', 'OBSERVE_ASSERT', 'dut0', 'show widget', '4096')] })!.mechanical.assertion_reads;
  assert.deepEqual(table, [{ text: '4096', reads: 3, command: 'show widget' }]);
});
