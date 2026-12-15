import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerStatuses } from './answer-statuses.ts';

const claim = (text: string, verdict: string) => ({ statement: { text, verdict, data: { large: true } } });
const whole = {
  acceptance: 'accepted',
  result: { partitions: {
    accepted: [{ item: 'case-1', requirements: [{ requirement: 'plan', status: 'satisfied', claims: [claim('合成说明：计划通过', 'pass')] }] }],
    rejected: [],
    quarantined: [],
    pending: [{ item: 'case-2', requirements: [{ requirement: 'plan', status: 'unsatisfied', claims: [claim('合成说明：命令不在命令树里', 'fail'), claim('合成说明：通过的一条', 'pass')] }, { requirement: 'workbook_verified', status: 'pending', claims: [] }] }],
  } },
};
const minimal = {
  acceptance: 'accepted',
  item_statuses: [
    { item: 'case-1', disposition: 'accepted', requirements: [{ requirement: 'plan', status: 'satisfied' }] },
    { item: 'case-2', disposition: 'pending', requirements: [{ requirement: 'plan', status: 'unsatisfied', statements: [{ text: '合成说明：命令不在命令树里', verdict: 'fail' }] }, { requirement: 'workbook_verified', status: 'pending' }] },
  ],
};

test('an answer says the same of each item whether it carries the item statuses or the whole result', () => {
  const expected = [
    { item: 'case-1', disposition: 'accepted', requirements: [{ requirement: 'plan', status: 'satisfied', statements: [] }] },
    { item: 'case-2', disposition: 'pending', requirements: [{ requirement: 'plan', status: 'unsatisfied', statements: ['合成说明：命令不在命令树里'] }, { requirement: 'workbook_verified', status: 'pending', statements: [] }] },
  ];
  assert.deepEqual(answerStatuses(minimal), expected);
  assert.deepEqual(answerStatuses(whole), expected);
  assert.deepEqual(answerStatuses(null), []);
  assert.deepEqual(answerStatuses({ acceptance: 'not_accepted', errors: [] }), [], 'an answer with no result names no item');
});
