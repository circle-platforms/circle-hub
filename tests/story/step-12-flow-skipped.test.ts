// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): six cases the writer declares skipped, each with a reason of some thousand characters: the tool answer the client cuts is read back in parts.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-skipped.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPILE_SKIP, SMALL_BATCH, autoids, standardCases } from './support/compile.ts';
import { bed } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：几条用例被编写模型声明跳过、理由各有几千字，工具的回答超过客户端交回的长度，分段读回，其余用例照常交付', { skip, timeout: 1_500_000 }, async () => {
  // On production 28 cases with a reason of some hundred characters each made the answer too long. Six do with longer ones: what is asked is an answer longer than the client hands back.
  const ids = autoids(SMALL_BATCH + 2), cases = standardCases(ids), skipped = ids.slice(2);
  const reason = '资料定不了：' + '作者原句要的应答地址不在测试环境里，换成测试环境的地址就落不进作者写的网段，用例测的边界就没有了；'.repeat(110);
  const ran = await runCompileFlow(bed, { cases, width: ids.length, skip: { cases: skipped, reason } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动做完：' + JSON.stringify([ran.result.reason ?? ran.result.totals, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, { cases: ids.length, accepted: 2, failed: 0, unsettled: 0, unrun: skipped.length });
  assert.ok(ran.commands.some((one) => one.ran === 'pipeline.ts answer'), '有回答长过客户端交回的长度，分段读了回来');
  assert.deepEqual(ran.submissions, [2], '写出来的两条上了机');
  for (const id of skipped) assert.equal(ran.agents.filter(label => label.startsWith('编写 ') && label.endsWith(id)).length, 1, '主动跳过后没有重复派发');
});

// A compile reads its own earlier results, and their size grows with the mind map. On 2026-12-14 the whole mind map of 156 cases was written on
// production for the first time, and the first batch of plans was refused: the recomposition result was one record of 15.7 MB (about 100 KB a
// case), every plan names that record, and judging the batch read it whole against the 16 MiB one evaluation could read. The recomposition records
// the plan run hands to its cases were 7.3 MB against the 8 MiB one pack function could write, and a result a later run binds was parsed with the
// 16 MiB of an uploaded JSON file. The story reaches these sizes with fewer and heavier records: 26 cases whose records hold about 340 KB each.
