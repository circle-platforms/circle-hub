import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTRIBUTION_TO_IEEE1044, CALL_ERROR_CATEGORY_BY_CODE, PROTOCOL_CODES, callErrorCategory } from '../generated/protocol.ts';
import { REASON, VERDICT } from '../generated/vocabulary.ts';
import { Claim } from './claim.ts';
import { RunRecord } from './run.ts';
import { Submission } from './submission.ts';
import {
  DISPOSITION_BY_OLD_PARTITION,
  EPISTEMIC_BY_OLD_NATURE,
  StoredVocabularyError,
  VERDICT_BY_OLD_MAPPED_TERMINAL,
  VERDICT_BY_OLD_ROUND_TERMINAL,
  VERDICT_BY_OLD_VERDICT,
  RETIRED_VERDICTS,
  STORED_VOCABULARY_CODE,
  retiredVerdictsReturned,
  retiredVocabularyInPackFile,
  translateRecordPointer,
  upcastExecutorDefinition,
  upcastProjection,
  upcastRecordBody,
} from './stored-vocabulary.ts';
import { REASON_VERDICT, StoredValidationResult } from './validation.ts';

// Decision 206 of docs/hub-r4-progress.md: records of the Hub before model 97 are converted when they are read. Every case the
// conversion cannot take from one old word alone has a test of its own below, and none of them has a default.

const SHA = 'a'.repeat(64);
const clone = <T>(value: T): T => structuredClone(value);
const convert = (kind: string, schema: string, body: unknown) => upcastRecordBody(kind, schema, body);
const refused = (problem: 'mixed' | 'undecidable') => (error: unknown) => error instanceof StoredVocabularyError && error.problem === problem;

const oldClaim = (over: { verdict?: string; reason?: string; nature: string; provenance?: string; warrant?: Record<string, unknown>; data?: Record<string, unknown> }) => ({
  statement: { text: '合成陈述', ...(over.verdict === undefined ? {} : { verdict: over.verdict }), ...(over.reason === undefined ? {} : { reason: over.reason }), ...(over.data === undefined ? {} : { data: over.data }) },
  qualifier: { nature: over.nature, provenance: over.provenance ?? 'projected', marks: [] as string[] },
  grounds: [] as string[],
  warrant: over.warrant ?? { producer: 'function', id: 'rule@1' },
  validity: { status: 'valid', bound: [] as string[], premises: [] as string[] },
});
const claimOf = (body: unknown) => (convert('claim', 'claim@1', body).body as ReturnType<typeof oldClaim>);

const exit = { action: 'request', request_kind: 'repair', audience: { user: 'usr_01jacd5z8q3w7v9h2k4m6n8p0t' }, due: '2026-11-01T12:00:00.000Z' };
const resultWith = (layers: unknown[], claims: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  schema: 'validation@1', run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', submission: SHA, acceptance: 'accepted', errors: [], rounds: { used: 0, max: 1 },
  partitions: {
    delivered: [{ item: 'i1', label: 'l', location: 'src:' + SHA + '/mindmap@1/n1', requirements: [{ requirement: 'r', layers, status: 'pending', claims }] }],
    rejected: [], quarantined: [], incomplete: [],
  },
  cross_item: [], coverage: { complete: true, examined: 1, total: 1 }, locks: { pack: 'p@1.0.0', pack_digest: SHA }, trace: '4bf92f3577b34da6a3ce929d0e0e4736', ...extra,
});
const layersOf = (result: unknown) => ((result as { partitions: { accepted: Array<{ requirements: Array<{ layers: unknown[] }> }> } }).partitions.accepted[0].requirements[0].layers);
const upgradeLayer = (layer: Record<string, unknown>) => layersOf(convert('validation_result', 'validation@1', resultWith([layer])).body)[0] as Record<string, unknown>;

// ---------------------------------------------------------------- the tables

test('every old word is named in one table or decided by the body, and every table lands on a current word', () => {
  for (const verdict of Object.values(VERDICT_BY_OLD_VERDICT)) assert.ok((VERDICT as readonly string[]).includes(verdict));
  for (const verdict of Object.values(VERDICT_BY_OLD_ROUND_TERMINAL)) assert.ok((VERDICT as readonly string[]).includes(verdict));
  for (const verdict of Object.values(VERDICT_BY_OLD_MAPPED_TERMINAL)) assert.ok((VERDICT as readonly string[]).includes(verdict));
  assert.deepEqual(Object.keys(VERDICT_BY_OLD_VERDICT).sort(), ['abstain', 'refute', 'support'], 'unknown is decided by the reason, not by a row');
  assert.deepEqual(Object.keys(EPISTEMIC_BY_OLD_NATURE).sort(), ['fact', 'judgment'], 'unknown is decided by the provenance, not by a row');
  assert.deepEqual(Object.keys(VERDICT_BY_OLD_MAPPED_TERMINAL).sort(), ['fail', 'no_verdict', 'not_run', 'pass'], 'incomplete is not mapped: nothing says inconc or error');
  assert.deepEqual(DISPOSITION_BY_OLD_PARTITION, { delivered: 'accepted', rejected: 'rejected', quarantined: 'quarantined', incomplete: 'pending' });
});

test('the reason table is the one the engine uses: every reason has exactly one of inconc and error', () => {
  for (const reason of REASON) assert.ok(REASON_VERDICT[reason] === 'inconc' || REASON_VERDICT[reason] === 'error', reason);
});

// ---------------------------------------------------------------- verdict: unknown is decided by the reason (V01 R[2])

for (const reason of REASON) {
  test('a claim whose verdict was unknown for ' + reason + ' is ' + REASON_VERDICT[reason], () => {
    const next = claimOf(oldClaim({ verdict: 'unknown', reason, nature: 'unknown' }));
    assert.equal(next.statement.verdict, REASON_VERDICT[reason]);
    assert.equal(next.statement.reason, reason);
    assert.ok(Claim.safeParse(next).success);
  });
}

test('support, refute and abstain have one current word each, and a verdict written in the current words is left as it is', () => {
  assert.equal(claimOf(oldClaim({ verdict: 'support', nature: 'fact' })).statement.verdict, 'pass');
  assert.equal(claimOf(oldClaim({ verdict: 'refute', nature: 'fact' })).statement.verdict, 'fail');
  assert.equal(claimOf(oldClaim({ verdict: 'abstain', nature: 'fact' })).statement.verdict, 'none');
  const current = { ...oldClaim({ verdict: 'pass', nature: 'fact' }), qualifier: { epistemic: 'verified', provenance: 'projected', marks: [] } };
  const result = convert('claim', 'claim@1', current);
  assert.equal(result.body, current, 'the same object comes back');
  assert.equal(result.converted, false);
});

test('an unknown verdict with no reason beside it is refused, except in the summary of rounds the Hub itself writes for a dispatched job', () => {
  assert.throws(() => convert('claim', 'claim@1', oldClaim({ verdict: 'unknown', nature: 'unknown' })), refused('undecidable'));
  const summary = oldClaim({ verdict: 'unknown', nature: 'unknown', warrant: { producer: 'function', id: 'dispatch@1' }, data: { distribution: { pass: 1, fail: 0, no_verdict: 2, not_run: 0, incomplete: 1 }, count: 4 } });
  const next = claimOf(summary);
  assert.equal(next.statement.verdict, 'inconc');
  assert.equal(next.qualifier.nature, undefined);
  assert.deepEqual((next.statement.data as { distribution: unknown }).distribution, { none: 0, pass: 1, inconc: 3, fail: 0, error: 0 }, 'no_verdict and incomplete are counted together under inconc');
});

// ---------------------------------------------------------------- nature: unknown is decided by the provenance

test('nature fact is verified and nature judgment is a model judgment', () => {
  assert.equal((claimOf(oldClaim({ nature: 'fact' })).qualifier as unknown as { epistemic: string }).epistemic, 'verified');
  assert.equal((claimOf(oldClaim({ nature: 'judgment', provenance: 'declared' })).qualifier as unknown as { epistemic: string }).epistemic, 'model_judgment');
});

test('nature unknown of a conclusion the Hub could not reach (a check, an observation, a dispatched round) is verified: the missing conclusion is the verdict', () => {
  for (const provenance of ['projected', 'observed']) {
    const next = claimOf(oldClaim({ verdict: 'unknown', reason: 'missing_input', nature: 'unknown', provenance }));
    assert.equal((next.qualifier as unknown as { epistemic: string }).epistemic, 'verified');
    assert.equal(next.statement.verdict, 'inconc');
  }
});

test('nature unknown of what a client declared (an operation record of Circle) is a model judgment: the Hub concluded nothing', () => {
  const declared = oldClaim({ nature: 'unknown', provenance: 'client_captured' });
  declared.qualifier.marks = ['semantics_unasserted'];
  const next = claimOf(declared);
  assert.deepEqual(next.qualifier, { epistemic: 'model_judgment', provenance: 'client_captured', marks: ['semantics_unasserted'] });
  assert.ok(Claim.safeParse(next).success);
});

test('an unrecognized nature is left for the strict shape to refuse, not guessed', () => {
  const odd = oldClaim({ nature: 'rumour' });
  const result = convert('claim', 'claim@1', odd);
  assert.equal(result.converted, false);
  assert.equal(result.body, odd);
  assert.equal(Claim.safeParse(result.body).success, false);
});

// ---------------------------------------------------------------- layers (V03)

test('a static pass and a static violation have one verdict each; a violation keeps its code, tier and attribution, and gains the anomaly code that attribution pairs with', () => {
  assert.deepEqual(upgradeLayer({ layer: 'static', terminal: 'pass' }), { layer: 'static', verdict: 'pass' });
  const fail = upgradeLayer({ layer: 'static', terminal: 'violation', code: 'core.catalog.param_out_of_range', tier: 'blocking', attribution: 'producer_error' });
  assert.deepEqual(fail, { layer: 'static', verdict: 'fail', code: 'core.catalog.param_out_of_range', tier: 'blocking', attribution: 'producer_error', anomaly_code: ATTRIBUTION_TO_IEEE1044.producer_error.anomalyCode });
});

test('a static judgment is a pass that is not confirmed', () => {
  assert.deepEqual(upgradeLayer({ layer: 'static', terminal: 'judgment' }), { layer: 'static', verdict: 'pass', confirmed: false });
});

for (const reason of REASON) {
  for (const terminal of ['unchecked', 'incomplete']) {
    test('a static ' + terminal + ' layer with reason ' + reason + ' is ' + REASON_VERDICT[reason] + ' (V01 R[2]), the reason kept', () => {
      const next = upgradeLayer({ layer: 'static', terminal, reason, attribution: 'unattributed', missing: 'm', exit });
      assert.equal(next.verdict, REASON_VERDICT[reason]);
      assert.equal(next.reason, reason);
      assert.equal(next.anomaly_code, ATTRIBUTION_TO_IEEE1044.unattributed.anomalyCode);
      assert.equal('terminal' in next, false);
    });
  }
}

test('a static unchecked or incomplete layer without a reason is refused: nothing in the body says inconc or error', () => {
  for (const terminal of ['unchecked', 'incomplete']) {
    assert.throws(() => convert('validation_result', 'validation@1', resultWith([{ layer: 'static', terminal }])), refused('undecidable'));
  }
});

test('a dynamic not_run is none and carries no attribution; a dynamic no_verdict or incomplete follows its reason', () => {
  assert.deepEqual(upgradeLayer({ layer: 'dynamic', terminal: 'not_run', reason: 'no_check', attribution: 'unattributed', missing: 'm', exit }), { layer: 'dynamic', verdict: 'none', reason: 'no_check', missing: 'm', exit });
  assert.equal(upgradeLayer({ layer: 'dynamic', terminal: 'no_verdict', reason: 'integrity_unproven', attribution: 'transient', missing: 'm', exit }).verdict, 'inconc');
  assert.equal(upgradeLayer({ layer: 'dynamic', terminal: 'no_verdict', reason: 'check_error', attribution: 'transient', missing: 'm', exit }).verdict, 'error');
  assert.equal(upgradeLayer({ layer: 'dynamic', terminal: 'incomplete', reason: 'declared_skip', attribution: 'unattributed', missing: 'm', exit }).verdict, 'inconc');
  assert.equal(upgradeLayer({ layer: 'dynamic', terminal: 'incomplete', reason: 'output_failed', attribution: 'unattributed', missing: 'm', exit }).verdict, 'error');
  assert.equal(upgradeLayer({ layer: 'dynamic', terminal: 'pass' }).verdict, 'pass');
  assert.equal(upgradeLayer({ layer: 'dynamic', terminal: 'fail', code: 'x.y' }).verdict, 'fail');
  assert.throws(() => convert('validation_result', 'validation@1', resultWith([{ layer: 'dynamic', terminal: 'incomplete' }])), refused('undecidable'));
});

test('the rounds of a dynamic layer and their distribution are converted; two old terminals that land on one verdict are counted together', () => {
  const next = upgradeLayer({
    layer: 'dynamic', terminal: 'no_verdict', reason: 'integrity_unproven', attribution: 'transient', missing: 'm', exit,
    rounds: [{ round: 1, terminal: 'pass', meets: true }, { round: 2, terminal: 'no_verdict', meets: null }, { round: 3, terminal: 'not_run', meets: null }, { round: 4, terminal: 'incomplete', meets: null }],
    distribution: { count: 4, by_terminal: { pass: 1, fail: 0, no_verdict: 1, not_run: 1, incomplete: 1 }, early_stop: 1 }, observation: 'o', intermittent: true,
  });
  assert.deepEqual(next.rounds, [{ round: 1, verdict: 'pass', meets: true }, { round: 2, verdict: 'inconc', meets: null }, { round: 3, verdict: 'none', meets: null }, { round: 4, verdict: 'inconc', meets: null }]);
  assert.deepEqual(next.distribution, { count: 4, by_verdict: { none: 1, pass: 1, inconc: 2, fail: 0, error: 0 }, early_stop: 1 });
  assert.equal(next.observation, 'o');
});

// ---------------------------------------------------------------- the validation result as a whole (V05)

test('the partitions become delivery dispositions: delivered is accepted and incomplete is pending, empty ones included', () => {
  const old = resultWith([{ layer: 'static', terminal: 'pass' }]);
  old.partitions.incomplete = [{ item: 'i2', label: 'l', location: 'src:' + SHA + '/mindmap@1/n2', reason: 'declared_skip', requirements: [] } as never];
  const next = convert('validation_result', 'validation@1', old).body as { partitions: Record<string, unknown[]> };
  assert.deepEqual(Object.keys(next.partitions), ['accepted', 'pending', 'quarantined', 'rejected'], 'the members stand in canonical order, as in a record written now');
  assert.equal(next.partitions.accepted.length, 1);
  assert.equal(next.partitions.pending.length, 1);
  const empty = convert('validation_result', 'validation@1', { ...resultWith([]), acceptance: 'not_accepted', partitions: { delivered: [], rejected: [], quarantined: [], incomplete: [] } });
  assert.deepEqual(empty.body && (empty.body as { partitions: unknown }).partitions, { accepted: [], rejected: [], quarantined: [], pending: [] });
});

test('a converted result passes the shape the Hub reads stored results with', () => {
  const old = resultWith(
    [{ layer: 'static', terminal: 'unchecked', reason: 'no_check', attribution: 'unattributed' }, { layer: 'dynamic', terminal: 'not_run', reason: 'no_check', attribution: 'unattributed' }],
    [oldClaim({ verdict: 'unknown', reason: 'no_check', nature: 'unknown' })],
    { cross_item: [oldClaim({ nature: 'judgment', provenance: 'declared', warrant: { producer: 'model', id: 'm@1', independence: 'judge_not_author' } })] },
  );
  const next = convert('validation_result', 'validation@1', old);
  assert.equal(next.converted, true);
  const parsed = StoredValidationResult.safeParse(next.body);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
});

test('a result already in the current words, and a body of a kind the model did not touch, come back as the same object', () => {
  const current = convert('validation_result', 'validation@1', resultWith([{ layer: 'static', terminal: 'pass' }])).body;
  const again = convert('validation_result', 'validation@1', current);
  assert.equal(again.body, current);
  assert.equal(again.converted, false);
  const other = { anything: { terminal: 'pass', nature: 'fact' } };
  assert.equal(convert('knowledge_space_entry', 'knowledge-space-entry@1', other).body, other);
  assert.equal(convert('validation_result', 'validation@2', other).body, other, 'another schema is not this shape');
});

test('converting twice gives the same value as converting once', () => {
  const old = resultWith([{ layer: 'static', terminal: 'incomplete', reason: 'repair_exhausted', attribution: 'producer_error' }], [oldClaim({ verdict: 'refute', nature: 'fact' })]);
  const once = convert('validation_result', 'validation@1', old).body;
  assert.deepEqual(convert('validation_result', 'validation@1', once).body, once);
});

test('a body that holds both vocabularies is refused, wherever the two meet', () => {
  const layerBoth = resultWith([{ layer: 'static', terminal: 'pass', verdict: 'pass' }]);
  assert.throws(() => convert('validation_result', 'validation@1', layerBoth), refused('mixed'));
  const partitionsBoth = resultWith([]);
  (partitionsBoth.partitions as Record<string, unknown>).accepted = [];
  assert.throws(() => convert('validation_result', 'validation@1', partitionsBoth), refused('mixed'));
  const oldLayerInCurrentResult = convert('validation_result', 'validation@1', resultWith([{ layer: 'static', terminal: 'pass' }])).body as ReturnType<typeof resultWith>;
  (oldLayerInCurrentResult as unknown as { partitions: { accepted: Array<{ requirements: Array<{ layers: unknown[] }> }> } }).partitions.accepted[0].requirements[0].layers.push({ layer: 'dynamic', terminal: 'not_run', reason: 'no_check' });
  assert.throws(() => convert('validation_result', 'validation@1', oldLayerInCurrentResult), refused('mixed'));
  const claimBoth = oldClaim({ nature: 'fact' });
  (claimBoth.qualifier as Record<string, unknown>).epistemic = 'verified';
  assert.throws(() => convert('claim', 'claim@1', claimBoth), refused('mixed'));
  const siblings = resultWith([{ layer: 'static', terminal: 'pass' }], [oldClaim({ nature: 'fact', verdict: 'support' }), { ...oldClaim({ nature: 'fact' }), qualifier: { epistemic: 'verified', provenance: 'projected', marks: [] } }]);
  assert.throws(() => convert('validation_result', 'validation@1', siblings), refused('mixed'));
});

// ---------------------------------------------------------------- a verdict that is not the V01 verdict (the scenario fidelity audit)

test('a body that holds both kinds of verdict converts the V01 one by its position and leaves the fidelity one as it is', () => {
  const fidelity = { brief_sha256: SHA, steps: [{ n: 'a1', verdict: 'preserved', step_indices: [1], rationale: 'r' }, { n: 'a2', verdict: 'changed', step_indices: [2], rationale: 'r' }], disclosure: 'd' };
  // a claim: the statement's verdict is V01, the data of the statement is the pack's own
  const claim = oldClaim({ verdict: 'support', nature: 'fact', data: { fidelity } });
  const converted = claimOf(claim);
  assert.equal(converted.statement.verdict, 'pass');
  assert.deepEqual((converted.statement.data as { fidelity: unknown }).fidelity, fidelity);
  // a submission: the expected outcomes of a check are V01, the slot data of an item is the pack's own
  const submission = {
    run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', model: 'm@1',
    items: [{ item: 'i1', handling: 'submitted', slots: { plan: [{ text: 't', data: { fidelity } }] } }],
    checks: [{ requirement: 'r', interpreter: 'values', table: { kind: 'values' }, samples: [{ item: 'i1', expect: [{ verdict: 'support', tier: 'blocking' }, { verdict: 'refute', code: 'x.y', tier: 'blocking' }] }] }],
    cross_item: [{ nature: 'fact', statement: 's', grounds: ['src:' + SHA + '/mindmap@1/n1'] }],
  };
  const next = convert('submission', 'submission@1', submission).body as typeof submission & { cross_item: unknown[] };
  assert.deepEqual(next.checks[0].samples[0].expect.map((row) => row.verdict), ['pass', 'fail']);
  assert.deepEqual((next.items[0].slots.plan[0].data as { fidelity: unknown }).fidelity, fidelity);
  assert.deepEqual(next.cross_item, [{ epistemic: 'verified', statement: 's', grounds: ['src:' + SHA + '/mindmap@1/n1'] }]);
  // a run and a result: the same
  const result = resultWith([{ layer: 'static', terminal: 'pass' }], [claim]);
  const next2 = convert('validation_result', 'validation@1', result).body as { partitions: { accepted: Array<{ requirements: Array<{ claims: Array<typeof claim> }> }> } };
  const held = next2.partitions.accepted[0].requirements[0].claims[0];
  assert.equal(held.statement.verdict, 'pass');
  assert.deepEqual((held.statement.data as { fidelity: unknown }).fidelity, fidelity);
});

test('a key named verdict is converted only where the shape says it is a V01 verdict', () => {
  // a dispatch row's data is converted by its position; a claim of another warrant keeps a data key named terminal or verdict as it is
  const other = oldClaim({ verdict: 'support', nature: 'fact', data: { terminal: 'no_verdict', verdict: 'preserved', distribution: { no_verdict: 1 } } });
  assert.deepEqual(claimOf(other).statement.data, { terminal: 'no_verdict', verdict: 'preserved', distribution: { no_verdict: 1 } });
});

// ---------------------------------------------------------------- the run record, the submission, the journal

test('the claims a run record keeps beside its submission are converted', () => {
  const run = { run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', target_basis: [oldClaim({ nature: 'fact', verdict: 'support' })], device_observations: [oldClaim({ nature: 'unknown', verdict: 'unknown', reason: 'missing_input', provenance: 'observed' })], device_help: [], device_reads: [oldClaim({ nature: 'fact' })] };
  const next = convert('run', 'run@1', run).body as typeof run;
  assert.equal((next.target_basis[0].qualifier as unknown as { epistemic: string }).epistemic, 'verified');
  assert.equal(next.device_observations[0].statement.verdict, 'inconc');
  assert.deepEqual(next.device_help, []);
});

test('the determined notes among the groups of a run are converted by the position the engine took them in; the pack\'s other groups are not touched', () => {
  const fidelity = { kind: 'fidelity', steps: [{ n: 'a1', verdict: 'preserved' }, { n: 'a2', verdict: 'changed' }] };
  const other = { kind: 'plan', nature: 'fact', verdict: 'unrealized', message: 'm' };
  const note = { nature: 'fact', verdict: 'support', message: 'm', grounds: ['src:' + SHA + '/mindmap@1/n1'], data: { k: 1 } };
  const run = { run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', groups: [fidelity, other, note, { kind: 'x' }] };
  const next = convert('run', 'run@1', run);
  assert.equal(next.converted, true);
  assert.deepEqual((next.body as typeof run).groups, [fidelity, other, { epistemic: 'verified', verdict: 'pass', message: 'm', grounds: ['src:' + SHA + '/mindmap@1/n1'], data: { k: 1 } }, { kind: 'x' }]);
  const onlyOthers = { run: run.run, groups: [fidelity, other] };
  assert.equal(convert('run', 'run@1', onlyOthers).body, onlyOthers, 'a run whose groups hold no note is the same object');
  assert.equal(convert('run', 'run@1', onlyOthers).converted, false);
});

test('the dispatch journal: a round note, the result event, the terminal event and the admission of a check are converted by their phase', () => {
  const action = (detail: Record<string, unknown>) => ({ action: 'validate', run: null, item: null, inputs: [], component: 'dispatch@1', lease: null, started_at: 't', ended_at: 't', result: 'completed', error_code: null, acceptance: null, codes: [], detail });
  const row = { item: 'a', dynamic_terminal: 'no_verdict', reported_terminal: 'incomplete' as string | undefined, qualifier: { nature: 'unknown', marks: ['target_reported'] }, accepted_as_fact: false, missing_facts: ['report'], reason: 'integrity_unproven', report_check: { condition: 'c', pointer: '/p', declared_pointer: '/d', resolved: true, present: true, actual_sha256: SHA, result_definition_sha256: SHA, mapped_terminal: 'not_run' } };
  assert.throws(() => convert('action', 'action@1', action({ phase: 'round', round: 1, terminal: 'no_verdict', meets: null, rows: [row] })), refused('undecidable'), 'an incomplete the target reported has no single current word');
  row.reported_terminal = 'pass';
  const round = convert('action', 'action@1', action({ phase: 'round', round: 1, terminal: 'no_verdict', meets: null, rows: [row] })).body as { detail: { verdict: string; terminal?: string; rows: Array<Record<string, unknown>> } };
  assert.equal(round.detail.verdict, 'inconc');
  assert.equal(round.detail.terminal, undefined);
  assert.deepEqual(round.detail.rows[0], { item: 'a', verdict: 'inconc', reported_verdict: 'pass', qualifier: { epistemic: 'model_judgment', marks: ['target_reported'] }, accepted_as_fact: false, missing_facts: ['report'], reason: 'integrity_unproven', report_check: { condition: 'c', pointer: '/p', declared_pointer: '/d', resolved: true, present: true, actual_sha256: SHA, result_definition_sha256: SHA, mapped_verdict: 'none' } });
  assert.equal((convert('action', 'action@1', action({ phase: 'round', round: 2, terminal: 'incomplete', meets: null, pending: true })).body as { detail: { verdict: string } }).detail.verdict, 'inconc', 'a round still waiting for its report');
  assert.equal((convert('action', 'action@1', action({ phase: 'round', round: 2, terminal: 'not_run', meets: null, early_stop: true })).body as { detail: { verdict: string } }).detail.verdict, 'none');
  assert.deepEqual((convert('action', 'action@1', action({ phase: 'result', reference: 'src:' + SHA, items: 2, no_verdict: 1 })).body as { detail: unknown }).detail, { phase: 'result', reference: 'src:' + SHA, items: 2, unresolved: 1 });
  assert.deepEqual((convert('action', 'action@1', action({ phase: 'terminal', reported_state: { effect_outcome: 'effective', dynamic_terminal: 'pass' } })).body as { detail: unknown }).detail, { phase: 'terminal', reported_state: { effect_outcome: 'effective', verdict: 'pass' } });
  const unmapped = action({ phase: 'terminal', reported_state: { effect_outcome: 'effective', dynamic_terminal: 'incomplete' } });
  assert.equal(convert('action', 'action@1', unmapped).body, unmapped, 'the evidence of a status the executor mapped to incomplete is left as it was written: no code reads it back');
  const admission = [{ admitted: false, provenance: 'declared', requirement: 'r', interpreter: 'values', table_sha256: SHA, samples: [{ item: 'i1', expect: [{ verdict: 'unknown', reason: 'missing_input' }], outcome: [{ verdict: 'unknown', reason: 'missing_input', missing: 'm', statement: 's', grounds: [], tier: 'blocking' }], passed: true }] }];
  const validate = convert('action', 'action@1', { ...action({ admission }), component: 'runs@1' }).body as { detail: { admission: Array<{ samples: Array<{ expect: Array<{ verdict: string }>; outcome: Array<{ verdict: string }> }> }> } };
  assert.equal(validate.detail.admission[0].samples[0].expect[0].verdict, 'inconc');
  assert.equal(validate.detail.admission[0].samples[0].outcome[0].verdict, 'inconc');
  const untouched = action({ phase: 'precheck', terminal: 'pass' });
  assert.equal(convert('action', 'action@1', untouched).body, untouched, 'a phase that carries no vocabulary is not touched, whatever its keys are called');
});

test('the projection a dispatched job stores: rows and round notes', () => {
  const projection = { job: SHA, sha256: SHA, rows: [{ item: 'a', dynamic_terminal: 'pass', qualifier: { nature: 'judgment', marks: [] }, accepted_as_fact: false }, { item: 'b', dynamic_terminal: 'not_run', qualifier: { nature: 'unknown', marks: [] }, accepted_as_fact: false }], rounds: [{ round: 1, terminal: 'pass', meets: true }] };
  const next = upcastProjection(projection);
  assert.equal(next.converted, true);
  assert.deepEqual(next.value, { job: SHA, sha256: SHA, rows: [{ item: 'a', verdict: 'pass', qualifier: { epistemic: 'model_judgment', marks: [] }, accepted_as_fact: false }, { item: 'b', verdict: 'none', qualifier: { epistemic: 'model_judgment', marks: [] }, accepted_as_fact: false }], rounds: [{ round: 1, verdict: 'pass', meets: true }] });
  const again = upcastProjection(next.value);
  assert.equal(again.converted, false);
  assert.equal(again.value, next.value);
});

test('an executor definition: the verdict of each remote status and each reported outcome; an incomplete is refused', () => {
  const definition = { status: { pointer: '/s', map: { done: { action_result: 'completed', dynamic_terminal: 'pass' }, lost: { effect_outcome: 'unknown' } } }, result: { map: { OK: 'pass', BAD: 'fail', SKIPPED: 'not_run', ODD: 'no_verdict' } } };
  const next = upcastExecutorDefinition(definition);
  assert.equal(next.converted, true);
  assert.deepEqual(next.value, { status: { pointer: '/s', map: { done: { action_result: 'completed', verdict: 'pass' }, lost: { effect_outcome: 'unknown' } } }, result: { map: { OK: 'pass', BAD: 'fail', SKIPPED: 'none', ODD: 'inconc' } } });
  assert.throws(() => upcastExecutorDefinition({ result: { map: { X: 'incomplete' } } }), refused('undecidable'));
  assert.throws(() => upcastExecutorDefinition({ status: { map: { x: { dynamic_terminal: 'incomplete' } } } }), refused('undecidable'));
  assert.throws(() => upcastExecutorDefinition({ status: { map: { x: { dynamic_terminal: 'pass', verdict: 'pass' } } } }), refused('mixed'));
  const plain = { result: { map: { OK: 'pass', BAD: 'fail' } } };
  assert.equal(upcastExecutorDefinition(plain).value, plain, 'a map of pass and fail reads the same in both vocabularies');
});

// ---------------------------------------------------------------- references into older records

test('a pointer written against an older validation result finds the place it named', () => {
  const t = (...tokens: string[]) => translateRecordPointer('validation_result', 'validation@1', tokens);
  assert.deepEqual(t('partitions', 'delivered', '2'), ['partitions', 'accepted', '2']);
  assert.deepEqual(t('partitions', 'incomplete', '0', 'requirements', '1'), ['partitions', 'pending', '0', 'requirements', '1']);
  assert.deepEqual(t('partitions', 'accepted', '2'), ['partitions', 'accepted', '2'], 'a pointer in the current words is the same');
  assert.deepEqual(t('partitions', 'rejected', '0'), ['partitions', 'rejected', '0']);
  assert.deepEqual(t('partitions', 'delivered', '0', 'requirements', '1', 'layers', '0', 'terminal'), ['partitions', 'accepted', '0', 'requirements', '1', 'layers', '0', 'verdict']);
  assert.deepEqual(t('partitions', 'delivered', '0', 'requirements', '1', 'layers', '0', 'rounds', '2', 'terminal'), ['partitions', 'accepted', '0', 'requirements', '1', 'layers', '0', 'rounds', '2', 'verdict']);
  assert.deepEqual(t('partitions', 'delivered', '0', 'requirements', '1', 'claims', '3', 'qualifier', 'nature'), ['partitions', 'accepted', '0', 'requirements', '1', 'claims', '3', 'qualifier', 'epistemic']);
  assert.deepEqual(t('partitions', 'delivered', '0', 'requirements', '1', 'layers', '0', 'distribution', 'by_terminal', 'not_run'), ['partitions', 'accepted', '0', 'requirements', '1', 'layers', '0', 'distribution', 'by_verdict', 'none']);
  assert.equal(t('partitions', 'delivered', '0', 'requirements', '1', 'layers', '0', 'distribution', 'by_terminal', 'no_verdict'), null, 'no_verdict and incomplete are one count now');
  assert.deepEqual(t('cross_item', '1', 'qualifier', 'nature'), ['cross_item', '1', 'qualifier', 'epistemic']);
  assert.deepEqual(translateRecordPointer('run', 'run@1', ['target_basis', '0', 'qualifier', 'nature']), ['target_basis', '0', 'qualifier', 'epistemic']);
  assert.deepEqual(translateRecordPointer('submission', 'submission@1', ['cross_item', '0', 'nature']), ['cross_item', '0', 'epistemic']);
  assert.deepEqual(translateRecordPointer('submission', 'submission@1', ['checks', '0', 'samples']), ['checks', '0', 'samples']);
  assert.deepEqual(translateRecordPointer('knowledge_space_entry', 'x@1', ['partitions', 'delivered']), ['partitions', 'delivered'], 'another kind is not translated');
});

// ---------------------------------------------------------------- the pair of contract fixtures

const fixtures = (name: string) => (JSON.parse(readFileSync(new URL('../../tests/fixtures/legacy-vocabulary/' + name, import.meta.url), 'utf8')) as { values: Record<string, unknown> }).values;
/** The text of a reference into a partition keeps what the older Hub wrote; it resolves through translateRecordPointer. */
const withoutPartitionNames = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replaceAll('#/partitions/delivered/', '#/partitions/*/').replaceAll('#/partitions/accepted/', '#/partitions/*/'));

for (const [name, kind, schema] of [['accepted', 'validation_result', 'validation@1'], ['notAccepted', 'validation_result', 'validation@1'], ['claim', 'claim', 'claim@1'], ['judgment', 'claim', 'claim@1'], ['hubRun', 'run', 'run@1'], ['runRecord', 'run', 'run@1'], ['submission', 'submission', 'submission@1']] as const) {
  test('the contract fixture ' + name + ' of the older Hub converts to the one of the current Hub, apart from the text of references into partitions', () => {
    const old = fixtures('contract-fixtures.old.json')[name], current = fixtures('contract-fixtures.current.json')[name];
    const result = convert(kind, schema, clone(old));
    assert.equal(result.converted, true, name);
    assert.deepEqual(withoutPartitionNames(result.body), withoutPartitionNames(current));
  });
}

test('the converted fixtures read with the strict shapes of the current Hub', () => {
  const old = fixtures('contract-fixtures.old.json');
  assert.ok(StoredValidationResult.safeParse(convert('validation_result', 'validation@1', clone(old.accepted)).body).success);
  assert.ok(Claim.safeParse(convert('claim', 'claim@1', clone(old.claim)).body).success);
  assert.ok(RunRecord.safeParse(convert('run', 'run@1', clone(old.hubRun)).body).success);
  assert.ok(Submission.safeParse(convert('submission', 'submission@1', clone(old.submission)).body).success);
});

// ---------------------------------------------------------------- what is not converted: a pack published before model 97

test('the retired words in a pack file are found by the position the pack shapes give them', () => {
  assert.deepEqual([...RETIRED_VERDICTS], ['support', 'refute', 'unknown', 'abstain']);
  assert.equal(retiredVocabularyInPackFile('samples/positive/a.json', { expect: [{ verdict: 'pass' }, { verdict: 'unknown', reason: 'missing_input' }] }), 'samples/positive/a.json 的 /expect/1/verdict 写着 unknown');
  assert.equal(retiredVocabularyInPackFile('samples/negative/a.json', { expect: [{ verdict: 'fail', code: 'x.y' }] }), null);
  assert.equal(retiredVocabularyInPackFile('requirements.json', { requirements: [{ key: 'a' }, { key: 'b', expected: { overrides: [{ when: {}, outcome: 'refute', codes: ['x'] }] } }] }), 'requirements.json 的 /requirements/1/expected/overrides/0/outcome 写着 refute');
  assert.equal(retiredVocabularyInPackFile('requirements.json', { requirements: [{ key: 'b', expected: { overrides: [{ when: {}, outcome: 'fail', codes: ['x'] }] } }] }), null);
  assert.equal(retiredVocabularyInPackFile('tables/ranges.json', { checks: [{ threshold: { empty: 'support' } }] }), 'tables/ranges.json 的 /checks/0/threshold/empty 写着 support');
  assert.equal(retiredVocabularyInPackFile('tables/ranges.json', { checks: [{ threshold: { empty: 'pass' } }] }), null);
  // by position, not by key name: a verdict of another axis, a file of another place
  assert.equal(retiredVocabularyInPackFile('samples/fidelity.json', { steps: [{ verdict: 'preserved' }, { verdict: 'changed' }] }), null);
  assert.equal(retiredVocabularyInPackFile('policies/x.json', { expect: [{ verdict: 'support' }] }), null);
  assert.deepEqual(retiredVerdictsReturned([{ verdict: 'refute' }, { verdict: 'refute' }, { verdict: 'pass' }, { verdict: 'unknown' }, 'x']), ['refute', 'unknown']);
  assert.deepEqual(retiredVerdictsReturned([{ verdict: 'pass' }]), []);
  assert.deepEqual(retiredVerdictsReturned({ verdict: 'support' }), []);
});

test('the wire takes the current words only: the shapes refuse what the older Hub wrote', () => {
  assert.equal(Claim.safeParse(oldClaim({ verdict: 'support', nature: 'fact' })).success, false);
  assert.equal(Claim.safeParse(oldClaim({ nature: 'fact' })).success, false);
  const submission = { run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', model: 'm@1', items: [], cross_item: [{ nature: 'fact', statement: 's', grounds: ['src:' + SHA + '/mindmap@1/n1'] }] };
  assert.equal(Submission.safeParse(submission).success, false);
  assert.equal(Submission.safeParse({ ...submission, cross_item: [{ epistemic: 'verified', statement: 's', grounds: ['src:' + SHA + '/mindmap@1/n1'] }] }).success, true);
  const withChecks = (verdict: string) => ({ ...submission, cross_item: [], checks: [{ requirement: 'r', interpreter: 'values', table: { kind: 'values' }, samples: [{ item: 'i1', expect: [{ verdict }] }] }] });
  assert.equal(Submission.safeParse(withChecks('support')).success, false);
  const old = JSON.parse(readFileSync(new URL('../../tests/fixtures/legacy-vocabulary/contract-fixtures.old.json', import.meta.url), 'utf8')).values;
  assert.equal(RunRecord.safeParse(old.hubRun).success, false, 'a run of the older words is read through the conversion, never taken from the wire');
  assert.equal(StoredValidationResult.safeParse(old.accepted).success, false);
});

test('the expected verdicts of every pack sample of the older Hub convert to those of the current one', () => {
  const { pairs } = JSON.parse(readFileSync(new URL('../../tests/fixtures/legacy-vocabulary/sample-expects.json', import.meta.url), 'utf8')) as { pairs: Array<{ path: string; old: unknown[]; current: unknown[] }> };
  assert.ok(pairs.length >= 245, 'the samples of every pack, as they were before model 97 (8c7811f104, and the deployed fix branch for four more) and as they are');
  for (const pair of pairs) {
    const converted = convert('submission', 'submission@1', { checks: [{ samples: [{ expect: clone(pair.old) }] }] }).body as { checks: Array<{ samples: Array<{ expect: unknown[] }> }> };
    assert.deepEqual(converted.checks[0].samples[0].expect, pair.current, pair.path);
  }
});

test('every layer the older engine could write reads as a layer the current shape accepts', () => {
  const attributions = Object.keys(ATTRIBUTION_TO_IEEE1044);
  const reasons = [...REASON] as string[];
  const cases: Array<Record<string, unknown>> = [];
  const withReason = (layer: string, terminal: string, attribution?: string) => reasons.map((reason) => ({ layer, terminal, reason, missing: 'm', exit, ...(attribution === undefined ? {} : { attribution }) }));
  cases.push({ layer: 'static', terminal: 'pass' }, { layer: 'static', terminal: 'judgment' }, { layer: 'dynamic', terminal: 'pass' });
  for (const attribution of [undefined, ...attributions]) {
    const extra = attribution === undefined ? {} : { attribution };
    cases.push({ layer: 'static', terminal: 'violation', code: 'core.catalog.param_out_of_range', ...extra }, { layer: 'static', terminal: 'violation', code: 'x.y', tier: 'blocking', reason: 'repair_exhausted', ...extra }, { layer: 'dynamic', terminal: 'fail', ...extra }, { layer: 'dynamic', terminal: 'fail', code: 'x.y', ...extra });
    cases.push(...withReason('static', 'unchecked', attribution), ...withReason('static', 'incomplete', attribution), ...withReason('dynamic', 'no_verdict', attribution), ...withReason('dynamic', 'not_run', attribution), ...withReason('dynamic', 'incomplete', attribution));
  }
  assert.ok(cases.length > 300, String(cases.length));
  for (const layer of cases) {
    const converted = convert('validation_result', 'validation@1', resultWith([layer]));
    const parsed = StoredValidationResult.safeParse(converted.body);
    assert.ok(parsed.success, JSON.stringify(layer) + ' -> ' + JSON.stringify(parsed.error?.issues[0]));
  }
});

// Model 98: the refusal of a record the current vocabulary cannot read has a protocol code of its own, which the error carries.
test('the refusal of a stored record that holds both vocabularies or leaves an old word undecided carries its own registered code', () => {
  assert.equal(STORED_VOCABULARY_CODE, 'RECORD_VOCABULARY_UNREADABLE');
  assert.ok(Object.hasOwn(PROTOCOL_CODES, STORED_VOCABULARY_CODE), 'registered in the model, not borrowed from SOURCE_INTEGRITY_UNPROVEN');
  assert.match(PROTOCOL_CODES[STORED_VOCABULARY_CODE].when, /用词/);
  assert.match(PROTOCOL_CODES[STORED_VOCABULARY_CODE].fix, /records verify --shape/);
  assert.equal(CALL_ERROR_CATEGORY_BY_CODE[STORED_VOCABULARY_CODE], 'temporarily_unavailable');
  assert.equal(callErrorCategory(STORED_VOCABULARY_CODE), 'temporarily_unavailable');
  const mixed = clone(oldClaim({ nature: 'fact' })) as { qualifier: Record<string, unknown> };
  mixed.qualifier.epistemic = 'verified';
  assert.throws(() => convert('claim', 'claim@1', mixed), (error: unknown) => error instanceof StoredVocabularyError && error.problem === 'mixed' && error.code === STORED_VOCABULARY_CODE);
  assert.throws(() => convert('claim', 'claim@1', oldClaim({ verdict: 'unknown', nature: 'fact' })), (error: unknown) => error instanceof StoredVocabularyError && error.problem === 'undecidable' && error.code === STORED_VOCABULARY_CODE);
});
