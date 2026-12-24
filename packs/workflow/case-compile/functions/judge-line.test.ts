import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fidelityJudgeOf, judgeLine } from './delivery.ts';

const planned = (item: string, steps: unknown[] | null) => ({ item, slots: { plan: [{ data: steps === null ? {} : { fidelity: { steps } } }] } });
const byJudge = { n: 'a1', verdict: 'preserved', model_judgment: { model_version: 'synthetic' } }, byAudit = { n: 'a1', verdict: 'preserved' };

test('who judged the scenario fidelity is read from each plan, and the report counts it instead of naming the judge the compile was opened with', () => {
  const submission = { items: [planned('one', [byJudge, byJudge]), planned('two', [byAudit]), planned('three', [byJudge, byAudit]), planned('four', null), planned('five', [])] };
  assert.deepEqual(['one', 'two', 'three', 'four', 'five', 'absent'].map((id) => fidelityJudgeOf(submission, id)), ['judge', 'blind', 'blind', null, null, null]);
  assert.equal(judgeLine('plumb'), '判断方式：Plumb');
  assert.equal(judgeLine('plumb', { a: 'judge' }), '判断方式：Plumb');
  assert.equal(judgeLine('plumb', { a: 'judge', b: 'blind', c: 'blind' }), '判断方式：命令验证由 Plumb 判断。场景保真（自动化用例测的是不是作者要测的）：1 条由 Plumb 判断，2 条由独立审核（通用大模型）判断。Plumb 只收题面不超过 2400 token 的用例，超过的和它拿不准的都交独立审核');
  assert.match(judgeLine('plumb', { b: 'blind' }), /：1 条全部由独立审核（通用大模型）判断/);
  assert.match(judgeLine('jev', { a: 'judge', b: 'blind' }), /^判断方式：Jev（.*）。场景保真.*：1 条由 Jev 判断，1 条由独立审核（通用大模型）判断$/);
  assert.equal(judgeLine('model', { a: 'blind' }), judgeLine('model'));
});
