import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resultPieces, shownIn, type Row } from '../lib/answer.ts';
import type { StoryGold } from '../gold/trace-stories.ts';
import { runTexts, turnsOf } from '../testing/hub-answer.ts';
import scenario from './story-traceability.ts';
const gold: StoryGold = { product: 'synthetic', build: 'Synthetic_10_6', scope: 'declared', status_nonscalar: 0, stage_nonscalar: 0, documents: 1, documents_without_cases: 0, missing_documents: [], traced: 1, untraced: 1, plm_unread: 1, statuses: [{ status: 'synthetic-state', count: 1 }], stories: [
  { story: '21', status: 'synthetic-state', stage: 'synthetic-stage', plm_returned: true, cases: [{ id: '91:c1', title: '合成用例' }] },
  { story: '22', status: null, stage: null, plm_returned: false, cases: [] },
] };
const linked = { story: '21', status: 'synthetic-state', stage: 'synthetic-stage', plm_returned: true, plm_responded: true, fields_absent: [], fields_nonscalar: [], case_count: 1, indexed_match_count: 1, case_count_lower_bound: false, cases: [{ case: 'c1', title: '合成用例', document: '91' }], coverage: { complete: true } };
const alone = { story: '22', status: null, stage: null, plm_returned: false, plm_responded: true, fields_absent: [], fields_nonscalar: [], case_count: 0, indexed_match_count: 0, case_count_lower_bound: false, cases: [], coverage: { complete: true } };
const counted = { stories: 2, traced: 1, untraced: 1, plm_unread: 1, plm_unavailable: 0, status_nonscalar: 0, stage_nonscalar: 0, statuses: [{ status: 'synthetic-state', count: 1 }], scope: 'declared' };
interface Changes { linked?: Row; alone?: Row; counted?: Row; verdict?: string }
const textsOf = ({ linked: one = {}, alone: two = {}, counted: totals = {}, verdict = 'pass' }: Changes = {}) => runTexts({
  stored: [{ item: '21', claims: { traced: [{ verdict, data: { ...linked, ...one } }] } }, { item: '22', claims: { traced: [{ verdict: 'pass', data: { ...alone, ...two } }] } }],
  whole: { counts: [{ verdict: 'pass', data: { ...counted, ...totals } }] },
});
const failed = (input: StoryGold, changes?: Changes) => scenario(input).check(turnsOf(textsOf(changes))).filter(check => !check.ok);

test('scenario checks individual rows and counts without disclosing ids, titles, state or build in check output', () => {
  assert.deepEqual(failed(gold), []);
  assert.doesNotMatch(JSON.stringify(scenario(gold).check(turnsOf(textsOf()))), /91:c1|synthetic-state|Synthetic_10_6|合成用例|需求 21|需求 22/);
  const bad: Changes[] = [
    { linked: { cases: [{ case: 'wrong', document: '91' }] } }, { linked: { case_count: 2 } }, { linked: { case_count_lower_bound: true } }, { linked: { stage: 'wrong' } }, { verdict: 'fail' },
    { alone: { case_count: 2, indexed_match_count: 2 } }, { alone: { coverage: { complete: false } } }, { alone: { plm_responded: false } },
    { counted: { plm_unread: 0 } }, { counted: { plm_unavailable: 1 } }, { counted: { scope: 'observed' } }, { counted: { statuses: [{ status: 'wrong', count: 1 }] } },
  ];
  for (const changes of bad) assert.ok(failed(gold, changes).length > 0, JSON.stringify(changes));
  assert.ok(scenario(gold).check(turnsOf(textsOf().slice(0, 1))).some(check => !check.ok), 'a result that was not read proves nothing');
});
test('scenario starts batches and reads each piece of the stored result', () => {
  const s = scenario(gold), texts = textsOf(), turn = (index: number, given: string[] = []) => ({ index, system: null, messages: [], tools: [], toolResults: given.map(text => ({ id: '1', text, isError: false })) });
  const first = s.respond(turn(0)) as any;
  assert.equal(first[0].input.inputs.stories[0].external, 'plm:stories:21+22');
  const second = s.respond(turn(1, texts.slice(0, 1))) as any[];
  assert.deepEqual(second.map(call => call.input.reference), resultPieces(shownIn(turnsOf(texts)).started!));
  assert.ok('text' in (s.respond(turn(2, texts.slice(1))) as any[])[0]);
});

test('non-scalar states must be counted separately and may not silently enter the null group', () => {
  const observed: StoryGold = { ...gold, status_nonscalar: 1, stage_nonscalar: 1, statuses: [], stories: [
    { ...gold.stories[0]!, status: null, stage: null, fields_nonscalar: ['status', 'stage'] }, gold.stories[1]!,
  ] };
  const shown: Changes = { linked: { status: null, stage: null, fields_nonscalar: ['status', 'stage'] }, counted: { status_nonscalar: 1, stage_nonscalar: 1, statuses: [] } };
  assert.deepEqual(failed(observed, shown), []);
  for (const totals of [{ status_nonscalar: 0 }, { statuses: [{ status: null, count: 1 }] }, { statuses: undefined }]) assert.ok(failed(observed, { ...shown, counted: { ...shown.counted, ...totals } }).length > 0);
  assert.ok(failed(observed, { counted: shown.counted! }).length > 0);
});
