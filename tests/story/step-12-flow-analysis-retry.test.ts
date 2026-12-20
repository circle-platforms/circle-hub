// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a failure analysis that ends without its conclusion is asked again, and the others' conclusions are kept.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-analysis-retry.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：一条的失败分析子代理第一次没有交回结论，别的结论照常记下，这一条再问一次；返工和第二轮之后全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }], slip: { batch: 1, at: 3, times: 1 } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  assert.equal(ran.agents.filter((label) => label.startsWith('失败分析 ')).length, 3, '两条各问一次，没有交回结论的那一条再问一次');
  assert.equal(ran.commands.filter((one) => one.label.startsWith('记下失败分析 ')).length, 2, '两条的结论都记下了');
  assert.deepEqual([ran.submissions, ran.failed.length], [[size, 2, size, 2], 2], '两轮各分两批发到设备上');
});
