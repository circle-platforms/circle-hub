import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embedFidelity, fidelityBrief, fidelityJudgmentProblems, fidelityProblems, fidelityState, partitionFidelityBlocks } from './fidelity.ts';
import { buildFidelityVerdictDocument, fidelityPromptOf, mapPlumbSequenceToFidelityRow, mapStepIndices, PLUMB_FIDELITY_PROMPT, verdictForWriter } from './fidelity-bind.ts';
import { assertEnglish } from '../testing/english.ts';
import { englishCallError } from './text.ts';
import { renderFidelityStepState } from './fidelity.ts';

const RECORD = {
  schema: 'recompose-record@2',
  test_case_identifier: { id: 'doc:1' },
  test_objective: { text: '验证接口启用与静态路由', verbatim: true },
  traceability: {
    source_atoms: [
      { id: '1', kind: 'action', text: '配置接口 eth0 地址 192.0.2.10/24' },
      { id: '2', kind: 'action', text: '配置静态路由 198.51.100.0/24 下一跳 192.0.2.1' },
    ],
  },
  preconditions: [],
  test_inputs: { actions: [] },
  open_issues: [],
};

const PLAN = {
  bucket: 'bed-1',
  blocks: [],
  steps: [
    { object: 'dut1', method: 'cmd_config', args: ['ip address 192.0.2.10/24'], keywords: {}, author_step_refs: ['1'] },
    { object: 'dut1', method: 'cmd_config', args: ['ip route 198.51.100.0/24 192.0.2.1'], keywords: {}, author_step_refs: ['2'] },
  ],
  expects: [],
  replacements: [],
};

test('mapStepIndices binds explicit references and exact command literals without token or positional inference', () => {
  const brief = fidelityState('doc:1', RECORD, PLAN)!;
  const part = partitionFidelityBlocks(brief);
  assert.deepEqual(mapStepIndices(brief, brief.author_steps[0]!, part), { indices: [1], tier: 'author_step_refs' });
  assert.deepEqual(mapStepIndices(brief, brief.author_steps[1]!, part), { indices: [2], tier: 'author_step_refs' });

  const unannotated = structuredClone(PLAN);
  delete (unannotated.steps[0] as Record<string, unknown>).author_step_refs;
  delete (unannotated.steps[1] as Record<string, unknown>).author_step_refs;
  const briefNoRefs = fidelityState('doc:2', RECORD, unannotated)!;
  const partNoRefs = partitionFidelityBlocks(briefNoRefs);
  assert.throws(()=>mapPlumbSequenceToFidelityRow({brief:briefNoRefs,authorStep:briefNoRefs.author_steps[0],partitioned:partNoRefs,plumb:{kind:'choice',choice:'保持',value:'保持',confidence:0.95,gate:{action:'pass',calibrated:true}},modelVersion:'synthetic'}),(error:Error)=>{
    assert.match(error.message,/在自动化用例里没有能确定对应的步骤/);
    const told=englishCallError(error);assertEnglish(told);for(const fact of ['test step 1 of doc:2','author_step_refs ["1"]','Test steps of this case: 1, 2'])assert.ok(told.includes(fact),`${fact} in ${told}`);
    return true;
  });
  const exact=structuredClone(briefNoRefs);exact.author_steps[0].adapted_commands=['ip address 192.0.2.10/24'];
  assert.deepEqual(mapStepIndices(exact,exact.author_steps[0],partitionFidelityBlocks(exact)),{indices:[1],tier:'command_or_rebinding'});
  exact.author_steps[0].adapted_commands=['ip address 198.51.100.99/24'];
  assert.deepEqual(mapStepIndices(exact,exact.author_steps[0],partitionFidelityBlocks(exact)),{indices:[],tier:'none'});

  assert.deepEqual(mapStepIndices(briefNoRefs, briefNoRefs.author_steps[0]!, partNoRefs).indices, []);
  assert.deepEqual(mapStepIndices(briefNoRefs, briefNoRefs.author_steps[1]!, partNoRefs).indices, []);
});

test('mapPlumbSequenceToFidelityRow implements Option A1 gate mapping and fail-closed unbound guard', () => {
  const brief = fidelityState('doc:1', RECORD, PLAN)!;
  const part = partitionFidelityBlocks(brief);

  const d1 = mapPlumbSequenceToFidelityRow({
    brief,
    authorStep: brief.author_steps[0]!,
    partitioned: part,
    plumb: { kind: 'choice', choice: '保持', value: '保持', confidence: 0.95, gate: { action: 'pass', calibrated: true } },
    modelVersion: 'plumb-27b-0.5.0',
    requestSha256: 'a'.repeat(64),
  });
  assert.equal(d1.row.verdict, 'preserved');
  assert.equal(d1.reviewRequired, false);
  assert.equal(d1.row.model_judgment?.status, 'unconfirmed');
  assert.equal(d1.row.model_judgment?.decided_by, 'model');

  const dReview = mapPlumbSequenceToFidelityRow({
    brief,
    authorStep: brief.author_steps[1]!,
    partitioned: part,
    plumb: { kind: 'choice', choice: '保持', value: '保持', confidence: 0.62, gate: { action: 'review', calibrated: true } },
    modelVersion: 'plumb-27b-0.5.0',
    requestSha256: 'b'.repeat(64),
  });
  assert.equal(dReview.row.verdict, 'preserved');
  assert.equal(dReview.reviewRequired, true);
  assert.match(dReview.row.rationale, /需人工复核/);

  const dStrict = mapPlumbSequenceToFidelityRow({
    brief,
    authorStep: brief.author_steps[1]!,
    partitioned: part,
    plumb: { kind: 'choice', choice: '保持', value: '保持', confidence: 0.62, gate: { action: 'review', calibrated: true } },
    modelVersion: 'plumb-27b-0.5.0',
    strictReview: true,
  });
  assert.equal(dStrict.row.verdict, 'changed');
  assert.equal(dStrict.reviewRequired, true);

  const dReject = mapPlumbSequenceToFidelityRow({
    brief,
    authorStep: brief.author_steps[1]!,
    partitioned: part,
    plumb: { kind: 'choice', choice: '保持', value: '保持', confidence: 0.25, gate: { action: 'reject', calibrated: true } },
    modelVersion: 'plumb-27b-0.5.0',
  });
  assert.equal(dReject.row.verdict, 'changed');

  const doc = buildFidelityVerdictDocument({
    decisions: [d1, dReview],
    partitioned: part,
    modelVersion: 'plumb-27b-0.5.0',
    requestSha256: 'c'.repeat(64),
  });
  assert.match(doc.disclosure, /\[需人工复核：Plumb sequence 落入 review 区\]/);
  assert.deepEqual(doc.model_disclosure.review_required_steps, ['2']);
  const audited = fidelityBrief('doc:1', RECORD, PLAN)!;
  assert.deepEqual(fidelityJudgmentProblems(audited, doc).problems, []);
  assert.deepEqual(fidelityProblems(audited, embedFidelity(audited, doc)).problems, []);
});

test('plumb and jev read the rendered state, and the prompt id changes when that state gains bindings', () => {
  assert.equal(PLUMB_FIDELITY_PROMPT, 'sequence@product-2400-exemptions-v3');
  assert.equal(fidelityPromptOf('plumb'), PLUMB_FIDELITY_PROMPT);
  assert.equal(fidelityPromptOf('jev'), 'jev-choice@fidelity-v2');
  const command = 'show demo peer "http://192.0.2.200/a.txt"';
  const record = (bindings: unknown[]) => ({
    schema: 'recompose-record@2', test_case_identifier: { id: 'syn' }, test_objective: { text: '查看对端' },
    traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: command }] },
    test_inputs: { actions: [{ atom_id: 'a1', text: command, parameter_bindings: bindings }] },
  });
  const plan = (rebindings: unknown[]) => ({
    steps: [{ object: 'widget-seat', method: 'configure', args: [command], keywords: {}, author_step_refs: ['a1'] }],
    replacements: [], expects: [{ after: 1, text: 'server ready' }], recomposition: { rebindings },
  });
  const declared = fidelityState('syn', record([]), plan([{ slot: '192.0.2.200', from: '192.0.2.200', to: '192.0.2.90', source_of_value: 'backend_server' }]))!;
  const none = fidelityState('syn', record([]), plan([]))!;
  const declaredState = renderFidelityStepState(declared, 0, partitionFidelityBlocks(declared)).state;
  const noneState = renderFidelityStepState(none, 0, partitionFidelityBlocks(none)).state;
  assert.notEqual(declaredState, noneState);
  assert.match(declaredState, /from=192\.0\.2\.200/);
  assert.match(declaredState, /author_step_refs: a1/);
  assert.equal(noneState.includes('from=192.0.2.200'), false);
  assert.equal(declaredState.includes(command), true);
  assert.equal(noneState.includes(command), true);
});

test('the reason the program puts together for a step a judge answered is Chinese for people, and the writer of the plan gets the judgment in English', () => {
  const audited = fidelityBrief('doc:1', RECORD, PLAN)!, brief = fidelityState('doc:1', RECORD, PLAN)!, partitioned = partitionFidelityBlocks(brief);
  const answer = (choice: string, action: 'pass' | 'review' | 'reject', confidence: number) => ({ kind: 'choice' as const, choice, value: choice, confidence, gate: { action, calibrated: true } });
  const row = (n: number, choice: string, action: 'pass' | 'review' | 'reject', confidence: number) => mapPlumbSequenceToFidelityRow({ brief, authorStep: brief.author_steps[n]!, partitioned, plumb: answer(choice, action, confidence), modelVersion: 'plumb-synthetic' });
  const verdict = buildFidelityVerdictDocument({ decisions: [row(0, '改变', 'pass', 0.93), row(1, '未实现', 'reject', 0.41)], partitioned, modelVersion: 'plumb-synthetic' });
  assert.match(fidelityJudgmentProblems(audited, verdict).problems[0]!.message, /^审核没有放行测试步骤 1：Plumb\(plumb-synthetic\) sequence=改变/);
  const told = fidelityJudgmentProblems(audited, verdictForWriter(verdict)).problems.map((problem) => problem.english);
  assert.equal(told.length, 2);
  for (const [text, facts] of [[told[0], ['test step 1', 'the plan changes this step', '0.93', 'not confirmed']], [told[1], ['test step 2', 'no step of the plan carries this step out', 'its gate says reject']]] as const) {
    assertEnglish(text); for (const fact of facts) assert.ok(text.includes(fact), `${fact} in ${text}`);
  }
  // What an auditor wrote is not the program's to say in other words.
  const own = { steps: [{ n: '1', verdict: 'changed', step_indices: [1], rationale: '合成理由' }], disclosure: '合成说明' };
  assert.deepEqual(verdictForWriter(own), own);
});
