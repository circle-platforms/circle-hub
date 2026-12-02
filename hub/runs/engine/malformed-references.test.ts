// A string of a submission that the contract takes for a ground and the reference parser refuses (an escape where none is
// needed) is an error of the submission, told by name: where it is, what is wrong with it and how it is spelled. Before, the
// checks passed, the audience check of the accepted result met the string, and the validation was reported as interrupted
// on every attempt, with a note that the same submission could be sent again unchanged.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { actionsOf } from './store.ts';
import { sandboxSkip, type Harness } from './testing/harness.ts';
import { standardDocument, toyMap } from './testing/mindmap.ts';
import { openRetryHarness } from './testing/retry-harness.ts';

let pg: TemporaryPostgres;
const skip = await sandboxSkip();
before(async () => { pg = await startPostgres(); });
after(async () => { await pg?.stop(); });

const ROOT = 'a'.repeat(64);
/** `%62` is the letter b: an escape the canonical spelling does not use. */
const loose = (n: number) => `tree:${ROOT}/manual/%62ook-${n}`;
const canonical = (n: number) => `tree:${ROOT}/manual/book-${n}`;

/** The slot data of a finding here: a list of strings the workflow gives no reference check to, as a pack's own fields are. */
const RELATED = { type: 'object', properties: { related: { type: 'array', items: { type: 'string' } } }, additionalProperties: false };

/** One run of the review workflow on one case, and a submission that is accepted but for the references put into its slot data. */
async function oneCase(h: Harness) {
  const doc = standardDocument(); doc.groups = [{ ...doc.groups[0], cases: [doc.groups[0].cases[0]] }];
  const source = await h.upload(h.alice, toyMap(doc));
  const run = (await h.service.startRun(h.alice, { pack: 'toy-review', product: 'Meadow', version: '10.6.1', build: 'Rel_MEADOW_10_6_1_7', inputs: { map: { reference: source } } }, h.call('synthetic-session'))).run!;
  const submission = (related: string[]) => ({ run: run.run, model: 'synthetic-model', items: [{ item: run.items[0].id, handling: 'handled', slots: { findings: [{ text: '合成引文', code: 'edge_case_gap', rank: 'major', quotes: [{ reference: run.items[0].location, text: run.items[0].label }], data: { related } }] } }], cross_item: [{ epistemic: 'model_judgment', statement: '一般', grounds: [], code: 'draft_level', rank: 'P4' }] });
  return { run, submission };
}

test('a reference with an escape it does not need is refused by name, with its place and its canonical spelling; nothing is interrupted and the corrected submission is accepted', { skip }, async () => {
  const h = await openRetryHarness(pg, { review: { dynamicFindings: true, findingsData: RELATED } });
  try {
    const { run, submission } = await oneCase(h);
    const refused = await h.service.submitResult(h.alice, submission([canonical(0), loose(1)]), h.call('synthetic-session'));
    assert.equal(refused.acceptance, 'not_accepted');
    assert.deepEqual(refused.errors.map((error) => [error.code, error.path]), [['REFERENCE_UNRESOLVED', '/items/0/slots/findings/0/data/related/1']], JSON.stringify(refused.errors));
    assert.match(refused.errors[0].message, /U\+0062/, 'the character that needs no escape is named');
    assert.ok(refused.errors[0].fix?.includes(canonical(1)), 'the canonical spelling is given: ' + refused.errors[0].fix);
    assert.equal(refused.errors[0].requirement, 'findings', 'the error belongs to the requirement of its slot');
    // Maintenance finds nothing to validate again and asks no administrator for a repair.
    for (let n = 0; n < 4; n++) await h.service.maintain();
    const actions = await actionsOf(h.kit.store, run.run);
    assert.deepEqual(actions.filter((action) => action.body.detail.hub_error === true || typeof action.body.detail.recovery_submission === 'string'), [], 'no interrupted validation and no recovery attempt');
    assert.deepEqual((await h.service.listRequests!(h.admin, run.run)).filter((request) => request.code === 'check_error'), []);
    const view = (await h.service.getRun(h.alice, run.run))!;
    assert.equal(view.submissions[0].acceptance, 'not_accepted', 'the run shows a refusal, not an unvalidated submission');
    const corrected = await h.service.submitResult(h.alice, submission([canonical(0), canonical(1)]), h.call('synthetic-session'));
    assert.equal(corrected.acceptance, 'accepted', JSON.stringify(corrected.errors));
  } finally { await h.close(); }
});

test('every malformed reference is named up to a bound, and the rest are counted', { skip }, async () => {
  const h = await openRetryHarness(pg, { review: { dynamicFindings: true, findingsData: RELATED } });
  try {
    const { submission } = await oneCase(h);
    const refused = await h.service.submitResult(h.alice, submission(Array.from({ length: 40 }, (_, n) => loose(n))), h.call('synthetic-session'));
    assert.equal(refused.acceptance, 'not_accepted');
    assert.equal(refused.errors.length, 33);
    assert.deepEqual(refused.errors.slice(0, 32).map((error) => error.path), Array.from({ length: 32 }, (_, n) => `/items/0/slots/findings/0/data/related/${n}`), 'in the order of the submission');
    assert.ok(refused.errors.every((error) => error.code === 'REFERENCE_UNRESOLVED'));
    assert.match(refused.errors[32].message, /另有 8 处/);
  } finally { await h.close(); }
});

test('what the checks found is told in the same answer, and a reference the exact checks already reported is not told twice', { skip }, async () => {
  const h = await openRetryHarness(pg, { review: { dynamicFindings: true, findingsData: RELATED } });
  try {
    const { run, submission } = await oneCase(h);
    const body = submission([loose(1)]);
    // The quote does not say what the case says, and its own reference is written with the same needless escape.
    const finding = body.items[0].slots.findings[0];
    finding.quotes = [{ reference: run.items[0].location, text: '合成的、原文里没有的一句' }, { reference: loose(2), text: run.items[0].label }];
    const refused = await h.service.submitResult(h.alice, body, h.call('synthetic-session'));
    assert.equal(refused.acceptance, 'not_accepted');
    const told = refused.errors.map((error) => [error.code, error.path]);
    assert.ok(told.some(([code, path]) => code === 'QUOTE_MISMATCH' && path?.startsWith('/items/0/slots/findings/0/quotes/0')), JSON.stringify(refused.errors));
    assert.deepEqual(told.filter(([code]) => code === 'REFERENCE_UNRESOLVED').map(([, path]) => path).sort(), ['/items/0/slots/findings/0/data/related/0', '/items/0/slots/findings/0/quotes/1/reference'], JSON.stringify(refused.errors));
  } finally { await h.close(); }
});

test('a submission the checks accepted with notes keeps the notes beside the reference that refuses it', { skip }, async () => {
  const h = await openRetryHarness(pg, { review: { dynamicFindings: true, findingsData: RELATED } });
  try {
    const doc = standardDocument(); doc.groups = [{ ...doc.groups[0], cases: doc.groups[0].cases.slice(0, 2) }];
    const source = await h.upload(h.alice, toyMap(doc));
    const run = (await h.service.startRun(h.alice, { pack: 'toy-review', product: 'Meadow', version: '10.6.1', build: 'Rel_MEADOW_10_6_1_7', inputs: { map: { reference: source } } }, h.call('synthetic-session'))).run!;
    const body = (related: string[]) => ({ run: run.run, model: 'synthetic-model', items: [
      { item: run.items[0].id, handling: 'handled', slots: { findings: [{ text: '合成引文', code: 'edge_case_gap', rank: 'major', quotes: [{ reference: run.items[0].location, text: run.items[0].label }], data: { related } }] } },
      { item: run.items[1].id, handling: 'skipped', reason: '合成：这条先不看' },
    ], cross_item: [{ epistemic: 'model_judgment', statement: '一般', grounds: [], code: 'draft_level', rank: 'P4' }] });
    const refused = await h.service.submitResult(h.alice, body([loose(1)]), h.call('synthetic-session'));
    assert.equal(refused.acceptance, 'not_accepted');
    assert.deepEqual(refused.errors.map((error) => [error.code, error.path]), [['REFERENCE_UNRESOLVED', '/items/0/slots/findings/0/data/related/0'], ['declared_skip', '/items/1']], JSON.stringify(refused.errors));
    const accepted = await h.service.submitResult(h.alice, body([canonical(1)]), h.call('synthetic-session'));
    assert.equal(accepted.acceptance, 'accepted', JSON.stringify(accepted.errors));
    assert.ok(accepted.errors.some((error) => error.code === 'declared_skip'), 'the same note, on the accepted result');
  } finally { await h.close(); }
});
