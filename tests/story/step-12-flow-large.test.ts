// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a recomposition of tens of megabytes and more than 8 MiB of records carried to the cases: every batch still merges.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-large.test.ts
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from './support/compile.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf } from './support/runs.ts';

const skip = COMPILE_SKIP;
const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
// The size of a batch is the subject here, so the bed is not the one of support/flow-bed.ts, whose batches are small: it has the pack as it is published.
let bed: CompileBed;
before(async () => { if (!skip) bed = await openCompileBed(); }, { timeout: 300_000 });
after(closeCompileBed);

test('S12 整条流程：用例重组的结果有几十 MB、脚本编写运行带给各条用例的重组记录超过 8 MiB，每一批的脚本合并照常核对，全部交付', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), width: count, weight: { record: 340_000, plan: 70_000 } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, { cases: count, accepted: count, failed: 0, unsettled: 0, unrun: 0 });
  assertRuns(ran.runs, { batches: batchesOf(ran.folder), delivered: ids });
  assertLastIsDelivered(ran);
  // the sizes were reached: what the plan run hands its cases of the recomposition, and the recomposition result every plan names
  const late = join(ran.folder, 'plan-run', 'late.json');
  const result = await bed.world.hub.records.store.get(String(json(late).late.inputs[0].reference).slice('rec:'.length));
  assert.ok(result !== null, '重组结果的记录在 Hub 里');
  const MIB = 1024 * 1024, handed = statSync(late).size, stored = Buffer.byteLength(JSON.stringify(result.body));
  assert.ok(handed > 8 * MIB && stored > 16 * MIB, `带给各条用例的重组记录 ${handed} 字节，重组结果 ${stored} 字节`);
});

// A subagent that ends without its conclusion is that case's own matter. On 2026-12-15 the first device round of the whole mind map left 122 cases to analyse. Two of the 122
// analysts ended without handing a conclusion back; the workflow took that for a subagent the client cannot make and ended the launch with a sentence about installing a skill
// that was installed, and since the conclusions were noted only once all had answered, the next launch analysed all 122 again.
