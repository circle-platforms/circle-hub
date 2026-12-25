import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditSaidOf } from './delivery.ts';

const planned = (item: string, steps: unknown[] | null, disclosure?: string) => ({ item, slots: { plan: [{ data: steps === null ? {} : { fidelity: { steps, ...(disclosure === undefined ? {} : { disclosure }) } } }] } });
const byJudge = { n: 'a1', verdict: 'preserved', model_judgment: { model_version: 'synthetic' } }, byAudit = { n: 'a1', verdict: 'preserved' };

test('what an auditor wrote for people is read from the plan it judged, and not what the program made of the answers of a judge', () => {
  const submission = { items: [planned('one', [byAudit], ' 没有检查第二台设备。 '), planned('two', [byJudge], '合成'), planned('three', null), planned('four', [byAudit], ' ')] };
  assert.deepEqual(['one', 'two', 'three', 'four', 'absent'].map((id) => auditSaidOf(submission, id)), ['没有检查第二台设备。', undefined, undefined, undefined, undefined]);
});
