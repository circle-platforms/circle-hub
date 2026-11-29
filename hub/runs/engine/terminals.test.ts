import {partitionItems} from './partitions.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REASON, SOURCE_ROLE } from '../../../contracts/generated/vocabulary.ts';
import type { RequirementTemplate } from '../../../contracts/src/pack.ts';
import { LayerResult, deliveryCountsOf, ieee1044ForAttribution } from '../../../contracts/src/validation.ts';
import type { CheckOutcome } from '../../rules/api.ts';
import {
  applyRouting,
  bindRecovery,
  attributionByReason,
  attributionByRole,
  dynamicLayer,
  expectationFor,
  isUnsettled,
  itemCell,
  repairRounds,
  requirementStatus,
  staticLayer,
  staticTerminal,
  type Expectation,
  type JudgedOutcome,
} from './terminals.ts';

const support = (extra: Partial<CheckOutcome> = {}): CheckOutcome => ({ verdict: 'pass', statement: '一致', grounds: [], tier: 'blocking', ...extra });
const refute = (code: string, extra: Partial<CheckOutcome> = {}): CheckOutcome => ({ verdict: 'fail', code, statement: `反驳 ${code}`, grounds: [], tier: 'blocking', ...extra });
const unknown = (reason: CheckOutcome['reason'], extra: Partial<CheckOutcome> = {}): CheckOutcome => ({ verdict: reason === 'check_error' || reason === 'budget_exhausted' || reason === 'output_failed' ? 'error' : 'inconc', reason, statement: '未知', grounds: [], tier: 'blocking', ...extra });
const judged = (outcome: CheckOutcome, judges: JudgedOutcome['judges'] = 'subject', check = 'c'): JudgedOutcome => ({ outcome, judges, check });
const SUPPORT: Expectation = { outcome: 'pass', codes: [] };

function template(extra: Partial<RequirementTemplate> = {}): RequirementTemplate {
  return {
    key: 'r',
    name: 'r',
    description: 'r',
    target: 'item',
    required: true,
    done_rule: 'bookkeeping',
    layers: ['static'],
    accepted_producer: 'fact',
    checks: ['c'],
    error_handling: [],
    ...extra,
  };
}

const fact = (outcomes: JudgedOutcome[], expectation = SUPPORT, checks = 1) =>
  staticTerminal({ producer: 'fact', hasProducer: true, checks, outcomes, handling: null, expectation });

test('fact verdicts: all pass, any fail, inconc/error by reason (V01 R[6]), no check no_check', () => {
  assert.equal(fact([judged(support()), judged(support())]).verdict, 'pass');
  const v = fact([judged(support()), judged(refute('core.structure.required_empty'))]);
  assert.equal(v.verdict, 'fail');
  assert.equal(v.code, 'core.structure.required_empty');
  assert.equal(v.tier, 'blocking');
  const u = fact([judged(unknown('missing_input'))]);
  assert.deepEqual([u.verdict, u.reason], ['inconc', 'missing_input']);
  // pass next to an inconc is not a pass: unknown is never hidden (V03 R[3])
  assert.equal(fact([judged(support()), judged(unknown('integrity_unproven'))]).verdict, 'inconc');
  // a check that errs or times out in the sandbox is inconc/error, not pending (V01 R[2], R[6]; V03 R[4])
  const s = fact([judged(unknown('timeout', { data: { sandbox: 'SANDBOX_TIMEOUT' } }))]);
  assert.deepEqual([s.verdict, s.reason], ['inconc', 'timeout']);
  const e = fact([judged(unknown('check_error', { data: { sandbox: 'FUNCTION_THREW' } })), judged(support())]);
  assert.deepEqual([e.verdict, e.reason], ['error', 'check_error']);
  // the same reason without the sandbox marker gives the same verdict: a pack function's data cannot steer it
  assert.deepEqual(fact([judged(unknown('check_error'))]), fact([judged(unknown('check_error', { data: { sandbox: 'FUNCTION_THREW' } }))]));
  // an error (budget_exhausted) combines with inconc (missing_input) according to precedence
  for (const data of [undefined, { sandbox: 'SANDBOX_UNAVAILABLE', reason: 'queue_full' }]) {
    const b = fact([judged(unknown('missing_input')), judged(unknown('budget_exhausted', data === undefined ? {} : { data }))]);
    assert.deepEqual([b.verdict, b.reason], ['error', 'budget_exhausted']);
  }
  // error outranks fail (TTCN-3 precedence), while fail outranks inconc
  assert.equal(fact([judged(unknown('check_error', { data: { sandbox: 'FUNCTION_THREW' } })), judged(refute('core.catalog.not_member'))]).verdict, 'error');
  assert.equal(fact([judged(unknown('budget_exhausted')), judged(refute('core.catalog.not_member'))]).verdict, 'error');
  assert.equal(fact([judged(unknown('missing_input')), judged(refute('core.catalog.not_member'))]).verdict, 'fail');
  assert.deepEqual([fact([], SUPPORT, 0).verdict, fact([], SUPPORT, 0).reason], ['inconc', 'no_check']);
  assert.deepEqual([fact([], SUPPORT, 2).verdict, fact([], SUPPORT, 2).reason], ['error', 'check_error']);
});

test('the fail shows a blocking failure first, and an unexpected one before an expected one', () => {
  const r = fact([judged(refute('core.catalog.param_out_of_range', { tier: 'advisory' })), judged(refute('core.catalog.not_member'))]);
  assert.equal(r.code, 'core.catalog.not_member');
  assert.equal(r.tier, 'blocking');
  const negative: Expectation = { outcome: 'fail', codes: ['core.catalog.param_out_of_range'] };
  const mixed = fact([judged(refute('core.catalog.param_out_of_range', { tier: 'advisory' })), judged(refute('core.catalog.arity_mismatch', { tier: 'advisory' }))], negative);
  assert.equal(mixed.code, 'core.catalog.arity_mismatch');
  assert.equal(mixed.expectedFailure, false);
  const expected = fact([judged(refute('core.catalog.param_out_of_range', { tier: 'advisory' }))], negative);
  assert.equal(expected.expectedFailure, true);
  assert.equal(expected.unexpected.length, 0);
});

test('a skipped fact requirement is inconc at every declared layer (W07 R[2])', () => {
  const skipped = staticTerminal({ producer: 'fact', hasProducer: true, checks: 1, outcomes: [judged(support())], handling: 'skipped', expectation: SUPPORT });
  assert.deepEqual([skipped.verdict, skipped.reason], ['inconc', 'declared_skip']);
  const unproduced = staticTerminal({ producer: 'independent_judgment', hasProducer: false, checks: 0, outcomes: [], handling: 'skipped', expectation: SUPPORT });
  assert.deepEqual([unproduced.verdict, unproduced.reason], ['inconc', 'declared_skip']);
});

test('a missing fact requirement is inconc because the submission did not cover it (W07 R[3])', () => {
  const missing = staticTerminal({ producer: 'fact', hasProducer: true, checks: 1, outcomes: [judged(support())], handling: 'not_covered', expectation: SUPPORT });
  assert.deepEqual([missing.verdict, missing.reason], ['inconc', 'not_covered']);
  const unproduced = staticTerminal({ producer: 'independent_judgment', hasProducer: false, checks: 0, outcomes: [], handling: 'not_covered', expectation: SUPPORT });
  assert.deepEqual([unproduced.verdict, unproduced.reason], ['inconc', 'not_covered']);
});

test('judgment verdicts: handled unconfirmed pass, skipped declared_skip, missing not_covered, no slot no_check', () => {
  const base = { producer: 'independent_judgment' as const, hasProducer: true, checks: 2, expectation: SUPPORT };
  assert.deepEqual(
    [staticTerminal({ ...base, outcomes: [judged(support(), 'artifact_under_verification')], handling: 'handled' }).verdict, staticTerminal({ ...base, outcomes: [judged(support(), 'artifact_under_verification')], handling: 'handled' }).confirmed],
    ['pass', false],
  );
  assert.deepEqual(
    [staticTerminal({ ...base, outcomes: [], handling: 'handled' }).verdict, staticTerminal({ ...base, outcomes: [], handling: 'handled' }).confirmed],
    ['pass', false],
  );
  const violated = staticTerminal({ ...base, outcomes: [judged(refute('core.catalog.membership_contradicted'), 'artifact_under_verification')], handling: 'handled' });
  assert.deepEqual([violated.verdict, violated.code], ['fail', 'core.catalog.membership_contradicted']);
  const skipped = staticTerminal({ ...base, outcomes: [], handling: 'skipped' });
  assert.deepEqual([skipped.verdict, skipped.reason], ['inconc', 'declared_skip']);
  const missing = staticTerminal({ ...base, outcomes: [], handling: 'not_covered' });
  assert.deepEqual([missing.verdict, missing.reason], ['inconc', 'not_covered']);
  const orphan = staticTerminal({ ...base, hasProducer: false, outcomes: [], handling: 'handled' });
  assert.deepEqual([orphan.verdict, orphan.reason], ['inconc', 'no_check']);
});

test('negative-case expectations come from the template overrides on the item fields', () => {
  const t = template({ expected: { overrides: [{ when: { pointer: '/negative', equals: true }, outcome: 'fail', codes: ['core.catalog.param_out_of_range'] }] } });
  assert.deepEqual(expectationFor(t, { negative: true }), { outcome: 'fail', codes: ['core.catalog.param_out_of_range'] });
  assert.deepEqual(expectationFor(t, { negative: false }), SUPPORT);
  assert.deepEqual(expectationFor(t, {}), SUPPORT);
  assert.deepEqual(expectationFor(template(), { negative: true }), SUPPORT);
});

test('status: pending while unsettled, outcome_mismatch when a settled verdict misses, satisfied otherwise, no_producer', () => {
  const pass: LayerResult = { layer: 'static', verdict: 'pass' };
  const violation: LayerResult = { layer: 'static', verdict: 'fail', code: 'core.catalog.param_out_of_range', tier: 'advisory', ...ieee1044ForAttribution('author_input') };
  const base = { hasProducer: true, expectation: SUPPORT, expectedRefutation: false, independence: null, acceptsDeclared: false };
  assert.deepEqual(requirementStatus({ ...base, layers: [pass] }), { status: 'satisfied' });
  assert.deepEqual(requirementStatus({ ...base, layers: [violation] }), { status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch' });
  assert.deepEqual(requirementStatus({ ...base, layers: [{ layer: 'static', verdict: 'inconc', reason: 'no_check', ...ieee1044ForAttribution('unattributed') }] }), { status: 'pending' });
  assert.deepEqual(requirementStatus({ ...base, layers: [{ layer: 'static', verdict: 'inconc', reason: 'timeout', ...ieee1044ForAttribution('transient') }] }), { status: 'pending' });
  // a declared dynamic layer that is not run keeps the requirement pending even when the static layer passes
  assert.deepEqual(requirementStatus({ ...base, layers: [pass, dynamicLayer()] }), { status: 'pending' });
  // a negative case: the expected fail is satisfied, a pass is not
  const negative: Expectation = { outcome: 'fail', codes: ['core.catalog.param_out_of_range'] };
  assert.deepEqual(requirementStatus({ ...base, expectation: negative, expectedRefutation: true, layers: [violation] }), { status: 'satisfied' });
  assert.deepEqual(requirementStatus({ ...base, expectation: negative, expectedRefutation: false, layers: [violation] }), { status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch' });
  assert.deepEqual(requirementStatus({ ...base, expectation: negative, layers: [pass] }), { status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch' });
  assert.deepEqual(requirementStatus({ ...base, hasProducer: false, layers: [{ layer: 'static', verdict: 'inconc', reason: 'no_check', ...ieee1044ForAttribution('unattributed') }] }), { status: 'unsatisfied', unsatisfied_reason: 'no_producer' });
});

test('status of an independent judgment: satisfied only when independent and declared independence is accepted', () => {
  const judgment: LayerResult = { layer: 'static', verdict: 'pass', confirmed: false };
  const base = { hasProducer: true, expectation: SUPPORT, expectedRefutation: false, layers: [judgment] };
  assert.deepEqual(requirementStatus({ ...base, independence: 'independent', acceptsDeclared: true }), { status: 'satisfied' });
  assert.deepEqual(requirementStatus({ ...base, independence: 'independent', acceptsDeclared: false }), { status: 'unsatisfied', unsatisfied_reason: 'independence_unknown' });
  assert.deepEqual(requirementStatus({ ...base, independence: 'not_independent', acceptsDeclared: true }), { status: 'unsatisfied', unsatisfied_reason: 'independence_unknown' });
  assert.deepEqual(requirementStatus({ ...base, independence: 'unknown', acceptsDeclared: true }), { status: 'unsatisfied', unsatisfied_reason: 'independence_unknown' });
  // a mismatch is reported before independence
  const violated = { ...base, layers: [{ layer: 'static', verdict: 'fail', code: 'x.y', ...ieee1044ForAttribution('unattributed') } as LayerResult] };
  assert.deepEqual(requirementStatus({ ...violated, independence: 'independent', acceptsDeclared: true }), { status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch' });
});

test('attribution only on non-pass verdicts that miss the expectation, by rule tables', () => {
  for (const reason of REASON) assert.ok(typeof attributionByReason(reason) === 'string');
  for (const role of SOURCE_ROLE) assert.ok(typeof attributionByRole(role) === 'string');
  const t = template();
  const subjectViolation = applyRouting(fact([judged(refute('core.structure.required_empty'), 'subject')]), t, 0);
  assert.equal(staticLayer(subjectViolation, SUPPORT).attribution, 'author_input');
  const producerViolation = applyRouting(fact([judged(refute('core.catalog.membership_contradicted'), 'artifact_under_verification')]), t, 0);
  assert.equal(staticLayer(producerViolation, SUPPORT).attribution, 'producer_error');
  const negative: Expectation = { outcome: 'fail', codes: ['core.catalog.param_out_of_range'] };
  const expected = applyRouting(fact([judged(refute('core.catalog.param_out_of_range', { tier: 'advisory' }))], negative), t, 0);
  const layer = staticLayer(expected, negative);
  assert.equal(layer.verdict, 'fail');
  assert.equal(layer.attribution, undefined);
  assert.equal(layer.tier, 'advisory');
  assert.equal(staticLayer(applyRouting(fact([judged(support())]), t, 0), SUPPORT).attribution, undefined);
  assert.equal(staticLayer(applyRouting(fact([judged(unknown('timeout', { data: { sandbox: 'SANDBOX_TIMEOUT' } }))]), t, 0), SUPPORT).attribution, 'transient');
  assert.equal(staticLayer(applyRouting(fact([judged(unknown('missing_input'))]), t, 0), SUPPORT).attribution, 'data_gap');
  const judgment = staticLayer(applyRouting(staticTerminal({ producer: 'judgment', hasProducer: true, checks: 0, outcomes: [], handling: 'handled', expectation: SUPPORT }), t, 0), SUPPORT);
  assert.equal(judgment.attribution, undefined);
  // every layer the functions build is a valid layer result of the contract
  for (const l of [layer, judgment, dynamicLayer()]) assert.ok(LayerResult.safeParse(bindRecovery(l,{runner:'usr_00000000000000000000000001',owner:'usr_00000000000000000000000002',administrator:'usr_00000000000000000000000003',due:'2026-10-25T00:00:00.000Z',location:'synthetic'})).success, JSON.stringify(l));
});

test('error routing: repair with rounds left and exhaustion, request waits, unknown records unknown, reject keeps the fail', () => {
  const rows = (action: 'repair' | 'reject' | 'request' | 'unknown') =>
    template({ error_handling: [action === 'repair' ? { code: 'core.catalog.membership_contradicted', action, max_rounds: 2 } : { code: 'core.catalog.membership_contradicted', action }] });
  const raw = fact([judged(refute('core.catalog.membership_contradicted'), 'artifact_under_verification')]);
  const first = applyRouting(raw, rows('repair'), 0);
  assert.deepEqual([first.verdict, first.action, first.routed[0].roundsLeft], ['fail', 'repair', 2]);
  assert.equal(applyRouting(raw, rows('repair'), 1).routed[0].roundsLeft, 1);
  const exhausted = applyRouting(raw, rows('repair'), 2);
  assert.deepEqual([exhausted.verdict, exhausted.reason, exhausted.code, exhausted.routed[0].roundsLeft], ['inconc', 'repair_exhausted', 'core.catalog.membership_contradicted', 0]);
  const request = applyRouting(raw, rows('request'), 0);
  assert.deepEqual([request.verdict, request.reason], ['inconc', 'awaiting_step']);
  const unknownRow = applyRouting(raw, rows('unknown'), 0);
  assert.deepEqual([unknownRow.verdict, unknownRow.reason, unknownRow.code, unknownRow.action], ['fail', undefined, 'core.catalog.membership_contradicted', 'unknown']);
  assert.equal(staticLayer(unknownRow, SUPPORT).attribution, 'unattributed');
  const reject = applyRouting(raw, rows('reject'), 0);
  assert.deepEqual([reject.verdict, reject.action], ['fail', 'reject']);
  // '*' matches any other code; no row leaves the fail as it is
  const star = applyRouting(raw, template({ error_handling: [{ code: '*', action: 'request' }] }), 0);
  assert.equal(star.verdict, 'inconc');
  const none = applyRouting(raw, template(), 0);
  assert.deepEqual([none.verdict, none.action, none.routed.length], ['fail', null, 0]);
  // an expected fail is never routed
  const negative: Expectation = { outcome: 'fail', codes: ['core.catalog.membership_contradicted'] };
  const quiet = applyRouting(fact([judged(refute('core.catalog.membership_contradicted'))], negative), rows('repair'), 5);
  assert.deepEqual([quiet.verdict, quiet.routed.length], ['fail', 0]);
  assert.equal(repairRounds(rows('repair')), 2);
  assert.equal(repairRounds(rows('reject')), 0);
});

test('a row applies by the role the failing check judges: repair and reject only to the artifact under verification (T03 R[4], W02 F[7])', () => {
  const star = (action: 'repair' | 'reject' | 'request' | 'unknown') => template({ error_handling: [action === 'repair' ? { code: '*', action, max_rounds: 1 } : { code: '*', action }] });
  const onSubject = fact([judged(refute('core.structure.required_empty'), 'subject')]);
  for (const used of [0, 1, 5]) {
    // a defect of the target is accepted content: nobody can repair the target through a submission, no round is counted
    const repaired = applyRouting(onSubject, star('repair'), used);
    assert.deepEqual([repaired.verdict, repaired.action, repaired.routed.length], ['fail', null, 0], `used ${used}`);
    assert.equal(staticLayer(repaired, SUPPORT).attribution, 'author_input');
  }
  for (const role of ['expected', 'hint', 'reported_actual'] as const) {
    assert.deepEqual(applyRouting(fact([judged(refute('p.code'), role)]), star('repair'), 0).routed, [], role);
  }
  // reject only for a blocking check on the artifact under verification
  assert.equal(applyRouting(onSubject, star('reject'), 0).action, null);
  assert.equal(applyRouting(fact([judged(refute('p.code', { tier: 'advisory' }), 'artifact_under_verification')]), star('reject'), 0).action, null);
  const rejected = applyRouting(fact([judged(refute('p.code'), 'artifact_under_verification')]), star('reject'), 0);
  assert.deepEqual([rejected.action, rejected.lead?.outcome.code], ['reject', 'p.code']);
  // request and unknown apply to any role
  assert.deepEqual([applyRouting(onSubject, star('request'), 0).verdict, applyRouting(onSubject, star('request'), 0).reason], ['inconc', 'awaiting_step']);
  const unknownOnSubject = applyRouting(onSubject, star('unknown'), 0);
  assert.equal(unknownOnSubject.verdict, 'fail');
  assert.equal(staticLayer(unknownOnSubject, SUPPORT).attribution, 'unattributed');
  // the primary fail leads when its row applies, else the first routed one decides the verdict and shows its code
  const mixed = fact([judged(refute('core.structure.required_empty'), 'subject', 's'), judged(refute('p.statement'), 'artifact_under_verification', 'a')]);
  const early = applyRouting(mixed, star('repair'), 0);
  assert.deepEqual([early.verdict, early.code, early.lead?.check, early.routed.map((r) => r.outcome.check)], ['fail', 'core.structure.required_empty', 'a', ['a']]);
  const late = applyRouting(mixed, star('repair'), 1);
  assert.deepEqual([late.verdict, late.reason, late.code, late.primary?.check], ['inconc', 'repair_exhausted', 'p.statement', 'a']);
});

test('a requirement unsettled at every declared layer: skipped, not covered, repair exhausted; budget_exhausted on static check alone leaves dynamic layer none', () => {
  const base = { producer: 'independent_judgment' as const, hasProducer: true, checks: 1, expectation: SUPPORT };
  const skipped = applyRouting(staticTerminal({ ...base, outcomes: [], handling: 'skipped' }), template(), 0);
  assert.deepEqual(dynamicLayer(skipped), { layer: 'dynamic', verdict: 'inconc', reason: 'declared_skip', ...ieee1044ForAttribution('unattributed') });
  const missing = applyRouting(staticTerminal({ ...base, outcomes: [], handling: 'not_covered' }), template(), 0);
  assert.deepEqual(dynamicLayer(missing), { layer: 'dynamic', verdict: 'inconc', reason: 'not_covered', ...ieee1044ForAttribution('producer_error') });
  const repairRow = template({ error_handling: [{ code: 'p.code', action: 'repair', max_rounds: 1 }] });
  const exhausted = applyRouting(staticTerminal({ ...base, outcomes: [judged(refute('p.code'), 'artifact_under_verification')], handling: 'handled' }), repairRow, 1);
  assert.deepEqual(dynamicLayer(exhausted), { layer: 'dynamic', verdict: 'inconc', reason: 'repair_exhausted', ...ieee1044ForAttribution('producer_error') });
  assert.equal(dynamicLayer(applyRouting(fact([judged(unknown('budget_exhausted'))]), template(), 0)).verdict, 'none');
  // a request waiting, an inconc, a pass: the dynamic layer has no check of its own, none
  for (const raw of [fact([judged(unknown('timeout'))]), fact([judged(support())]), staticTerminal({ ...base, outcomes: [], handling: 'handled' })]) {
    assert.deepEqual(dynamicLayer(applyRouting(raw, template(), 0)), dynamicLayer());
  }
  assert.equal(dynamicLayer(applyRouting(fact([judged(refute('p.code'), 'subject')]), template({ error_handling: [{ code: '*', action: 'request' }] }), 0)).verdict, 'none');
  for (const l of [dynamicLayer(skipped), dynamicLayer(exhausted)]) assert.ok(LayerResult.safeParse(bindRecovery(l,{runner:'usr_00000000000000000000000001',owner:'usr_00000000000000000000000002',administrator:'usr_00000000000000000000000003',due:'2026-10-25T00:00:00.000Z',location:'synthetic'})).success, JSON.stringify(l));
});

test('item cell: strongest verdict per layer with the counts of the other non-pass verdicts; undeclared layers have none', () => {
  const r = (requirement: string, layers: LayerResult[]) => ({ requirement, layers, status: 'pending' as const, claims: [] });
  const cell = itemCell([
    r('a', [{ layer: 'static', verdict: 'pass' }]),
    r('b', [{ layer: 'static', verdict: 'inconc', reason: 'no_check', ...ieee1044ForAttribution('unattributed') }]),
    r('c', [{ layer: 'static', verdict: 'pass', confirmed: false }]),
  ]);
  assert.equal(cell.static?.verdict, 'inconc');
  assert.deepEqual(cell.static?.counts, { inconc: 1 });
  assert.equal(cell.dynamic, undefined);
  const worst = itemCell([
    r('a', [{ layer: 'static', verdict: 'inconc', reason: 'timeout', ...ieee1044ForAttribution('transient') }, dynamicLayer()]),
    r('b', [{ layer: 'static', verdict: 'fail', code: 'x.y', ...ieee1044ForAttribution('unattributed') }]),
  ]);
  assert.equal(worst.static?.verdict, 'fail');
  assert.deepEqual(worst.static?.counts, { inconc: 1, fail: 1 });
  assert.equal(worst.dynamic?.verdict, 'none');
  assert.equal(itemCell([r('a', [{ layer: 'static', verdict: 'pass' }])]).static?.verdict, 'pass');
  assert.ok(isUnsettled({ verdict: 'inconc' }));
  assert.ok(!isUnsettled({ verdict: 'pass' }));
});

test('a known expectation miss outranks an unsettled layer without changing facts or delivery counts',()=>{
  const dynamic=bindRecovery(dynamicLayer(),{runner:'usr_00000000000000000000000001',owner:'usr_00000000000000000000000002',administrator:'usr_00000000000000000000000003',due:'2026-10-25T00:00:00.000Z',location:'synthetic'});
  const layers:LayerResult[]=[{layer:'static',verdict:'fail',code:'synthetic.violation',...ieee1044ForAttribution('unattributed')},dynamic];
  const before=structuredClone(layers);
  const status=requirementStatus({layers,hasProducer:true,expectation:SUPPORT,expectedRefutation:false,independence:null,acceptsDeclared:false});
  assert.deepEqual(status,{status:'unsatisfied',unsatisfied_reason:'outcome_mismatch'});
  assert.deepEqual(layers,before);
  const make=(value:{status:'pending'}|typeof status)=>partitionItems([{item:'synthetic',label:'合成条目',location:'src:'+'a'.repeat(64),requirements:[{requirement:'r',layers,claims:[],...value}],required:new Set(['r']),notCovered:false,rejection:null}],['synthetic']);
  const pending=make({status:'pending'}),unmet=make(status);
  assert.deepEqual(Object.keys(unmet).map(key=>unmet[key as keyof typeof unmet].map(item=>item.item)),Object.keys(pending).map(key=>pending[key as keyof typeof pending].map(item=>item.item)));
  assert.deepEqual(deliveryCountsOf(unmet),deliveryCountsOf(pending));assert.equal(deliveryCountsOf(unmet).unknown,1);
  assert.deepEqual(requirementStatus({layers,hasProducer:true,expectation:{outcome:'fail',codes:['synthetic.violation']},expectedRefutation:true,independence:null,acceptsDeclared:false}),{status:'pending'},'a matching known verdict leaves the other layer pending');
});

test('a judgment cannot satisfy a requirement that accepts facts only',()=>{
  const common={layers:[{layer:'static' as const,verdict:'pass' as const,confirmed:false as const}],hasProducer:true,expectation:SUPPORT,expectedRefutation:false,independence:null,acceptsDeclared:false};
  assert.deepEqual(requirementStatus({...common,producer:'fact'}),{status:'unsatisfied',unsatisfied_reason:'outcome_mismatch'});
  assert.equal(requirementStatus({...common,producer:'judgment'}).status,'satisfied');
  assert.equal(requirementStatus({...common,producer:'fact',layers:[{layer:'static',verdict:'pass'}]}).status,'satisfied');
});
