import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendingOf } from './sending.ts';

test('what the Hub says of sending a workbook is read from the fields of its last note', () => {
  const run = 'run_synthetic', text = '合成', facts = [{ fact: '合成：环境被占用', next_action: '合成：等它空出来' }];
  // As the answers to the hand-ins of 25344 have it (2026-12-26).
  assert.deepEqual(sendingOf({ dispatch: [{ text, ended: null, run }] }), { sending: 'checking' });
  assert.deepEqual(sendingOf({ dispatch: [{ text, ended: 'done', outcome: 'not_dispatched', job: 'a'.repeat(64), run }, { text, ended: null, run }] }), { sending: 'checking' }, 'a job before it is no answer');
  assert.deepEqual(sendingOf({ dispatch: [{ text, ended: null, job: 'a'.repeat(64), run }] }), { sending: 'job' });
  assert.deepEqual(sendingOf({ dispatch: [{ text, outcome: 'not_dispatched', missing_facts: facts, run }] }), { sending: 'refused', missing_facts: facts });
  for (const nothing of [null, {}, { dispatch: [] }, { dispatch: [{ text, run }] }, { dispatch: [{ text, outcome: 'unknown', missing_facts: facts, run }] }]) assert.equal(sendingOf(nothing), null);
});
