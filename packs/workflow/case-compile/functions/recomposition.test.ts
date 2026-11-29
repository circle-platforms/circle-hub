import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recompositionGaps, admittedRecomposition } from './recomposition.ts';
import { fixture, pair, bound } from '../testing/recompose.ts';
import { readSlots } from './slots.ts';
import { positiveBlocks } from '../testing/blocks.ts';
const use = (f: ReturnType<typeof fixture>) => ({ record: f.record, receipt: 'rec:' + 'a'.repeat(64) });
test('all recomposed expectation slots need distinct actual B1 assertions with the complete original quote', () => { const f = fixture(), raw = positiveBlocks().OBSERVE_ASSERT, exp = f.record.traceability.source_atoms.find((a: any) => a.kind === 'expectation'); raw.blocks[0].assertions[0].quote = { reference: exp.quote_ref, text: exp.text }; raw.blocks[0].assertions[0].expectation = exp.quote_ref; raw.recomposition = { receipt: use(f).receipt, case_id: f.record.test_case_identifier.id, slots: [{ slot: 'e1', assertions: ['assertA'] }], rebindings: [] }; const p = readSlots(raw); assert.ok(p.ok); if (!p.ok)
    return; assert.deepEqual(recompositionGaps(p.slots, use(f)), []); p.slots.recomposition!.slots[0].assertions = ['invented']; assert.ok(recompositionGaps(p.slots, use(f)).some(i => i.verdict === 'fail')); });
test('a review receipt and a copied upload cannot substitute for a satisfied recomposition', () => { const f = fixture(), review = pair('case-compile-criterion-review', []); assert.equal(admittedRecomposition(review.run, review.result, f.context, f.record.test_case_identifier.source_ref, f.record.test_case_identifier.node), null); const uploaded = { external: null, meta: null, model: { kind: 'run', body: {} } }; assert.equal(admittedRecomposition(uploaded, review.result, f.context, f.record.test_case_identifier.source_ref, f.record.test_case_identifier.node), null); });
