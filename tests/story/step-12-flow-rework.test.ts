// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): more than one batch, a case of each fails its first round: failure analysis, rework and a second round on the devices, delivered in one launch.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-rework.test.ts
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { openBatchRunsToFile } from '../../packs/workflow/case-compile/functions/open-batch.ts';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf, mergesOf, type MergeOf } from './support/runs.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：多于一批的脑图，每批各有一条第一轮没有通过；失败分析、返工、第二轮分批上机之后全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.batch_items, count = size + 2, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), width: 12, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }] });
  assert.equal(ran.schedule, undefined, 'the entire selection is one compile even though it exceeds Circle concurrency');
  assert.equal(json(join(ran.folder, 'pipeline.json')).width, 12);
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  // The second round runs only the two that failed. Then each batch runs as a whole, and all cases together.
  assert.equal(ran.failed.length, 2);
  assertRuns(ran.runs, { batches: batchesOf(ran.folder), delivered: ids });
  assertLastIsDelivered(ran);

  // the rework: the two that did not pass were analysed and written again, each with the plan that ran, stamped with the run its batch was judged in
  const analysed = ran.agents.filter((label) => label.startsWith('失败分析 ')), rewritten = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([analysed.length, rewritten.length], [2, count + 2], '两条做了失败分析，这两条各多写了一次');
  // what the client shows of the launch: each subagent is named by its stage, its case's number and the mind map's id of the case, and the
  // total last said for a stage is the number of subagents the stage was sent
  const stages = ['重组', '编写', '审计', '失败分析'];
  assert.deepEqual(ran.agents.filter((label) => !/^(重组|编写|审计|失败分析) \d+ · \d+$/.test(label)), [], '每个子代理的名字带着它那条用例的脑图 id');
  assert.deepEqual(ran.totals, Object.fromEntries(stages.map((stage) => [stage, ran.agents.filter((label) => label.startsWith(stage + ' ')).length])), '各阶段报的总数就是派出的子代理数：' + JSON.stringify(ran.totals));
  // The first batch can go to the devices in two parts in the first round. What is left of the round goes under a plan run that is opened for it then.
  const opened = json(join(ran.folder, 'open-compile.json')), merges = mergesOf(ran.folder), roundOne = merges.filter(({ dir }) => !/^(rework|deliver)-/.test(dir)), [ofOne, ofTwo] = [1, 2].map((batch) => roundOne.filter((one) => one.batch === batch)) as [MergeOf[], MergeOf[]];
  assert.ok([1, 2].includes(ofOne.length) && ofOne.some((one) => one.plan_run === opened.plan_run) && ofTwo.length === 1 && roundOne.length === ofOne.length + 1, JSON.stringify(roundOne));
  assert.ok(roundOne.every((one) => typeof one.batch_plan_run === 'string' && one.batch_plan_run !== one.plan_run) && new Set(roundOne.map((one) => one.batch_plan_run)).size === roundOne.length, '每一批在自己的脚本编写运行里核对');
  const state = json(join(ran.folder, 'pipeline.json'));
  // The plan that failed is stamped with the run in which its workbook was judged.
  const stamps = ran.failed.map((autoid) => {
    const c = state.cases.find((one: any) => one.autoid === autoid), failedIn = json(join(ran.folder, c.prior[0].returns, 'index.json')).run as string;
    return [json(join(ran.folder, 'rework-2', 'prior-plans', c.plan.index + '.json')).plan_run as string, roundOne.find((one) => one.merge_run === failedIn)?.batch_plan_run];
  });
  assert.ok(stamps.length === 2 && stamps.every(([stamp, run]) => run !== undefined && stamp === run), '上一轮的计划各盖它没有通过的那一份的脚本编写运行：' + JSON.stringify(stamps));

  // Decision 252: the second batch has a recomposition run and a plan run of its own, kept beside the open record. Its cases were handed
  // in to that run alone and its plans were judged against it in both rounds; the first batch stayed on the runs the compile was opened with.
  const second = json(join(ran.folder, 'open-compile.batches.json')).batches['2'] as { plan_run: string; recompose_run: string; recompose_record: string; late_run: string };
  assert.deepEqual([second.plan_run, second.recompose_run !== opened.recompose_run], [opened.plan_run, true]);
  // The run that was opened for it with its recomposition belongs to the plan run of the compile. It is judged there unless its round went on under another one.
  assert.equal(ofTwo[0]!.batch_plan_run === second.late_run, ofTwo[0]!.plan_run === opened.plan_run, '第二批第一次就在它自己的脚本编写运行里核对');
  const scopeOf = async (run: string) => ((await bed.runRecord(run)).parameters as { scope?: { cases?: string[] } } | undefined)?.scope?.cases;
  assert.deepEqual(await scopeOf(second.recompose_run), opened.batches[1].cases, '第二批的用例重组运行只有这一批的用例');
  const boundTo = async (run: string) => ((await bed.runRecord(run)).sources as Array<{ slot: string; reference?: string }>).find((source) => source.slot === 'recomposition_run')?.reference;
  const laterMerge = merges.filter(({ dir, batch }) => dir.startsWith('rework-2/') && batch === 2);
  assert.equal(laterMerge.length, 1, '返工那一轮第二批合并了一次：' + readdirSync(join(ran.folder, 'rework-2')).join(', '));
  assert.ok(![second.late_run, ofTwo[0]!.batch_plan_run].includes(laterMerge[0]!.batch_plan_run), '返工那一轮为第二批新开了核对的运行');
  const bound = await Promise.all(merges.filter(({ dir }) => !dir.startsWith('deliver-')).map(async (one) => [one.dir, one.batch, await boundTo(one.batch_plan_run)] as const));
  assert.deepEqual(bound.filter(([, batch, record]) => record !== (batch === 2 ? second.recompose_record : opened.recompose_record)), [], '各批的自动化用例对着各自的用例重组运行核对，返工那一轮也是');
  const recordOf = (autoid: string) => state.cases.find((one: any) => one.autoid === autoid).recompose.index + '.json';
  const handedIn = (dir: string) => readdirSync(join(ran.folder, dir)).filter((name) => /^\d+\.json$/.test(name)).sort();
  const ofSecond = (opened.batches[1].cases as string[]).map(recordOf).sort();
  assert.deepEqual([handedIn('records-submit').filter((name) => ofSecond.includes(name)), handedIn('records-submit-b2')], [[], ofSecond], '第二批的重组记录只提交到它自己的用例重组运行');
  // A call that opened the runs of a batch and lost the answer gets the same runs when it is sent again: here no register answers for it.
  const lost = mkdtempSync(join(bed.scratch, 'lost-answer-'));
  copyFileSync(join(ran.folder, 'open-compile.json'), join(lost, 'open-compile.json'));
  const replayed = await openBatchRunsToFile({ hub: bed.world.hub.mcpUrl, bearer: bed.member.token, openFile: join(lost, 'open-compile.json'), batch: 2 });
  assert.deepEqual([replayed.recompose_run, replayed.late_run], [second.recompose_run, second.late_run], '回答丢了的那次调用再发一遍，得到的是同一对运行');

  // the delivery: one Excel of all the cases, and nothing of the bed left held
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  assert.ok(existsSync(join(delivery, 'case.xlsx')) && existsSync(join(delivery, 'delivery_report.md')), '交付目录里有 Excel 和报告：' + readdirSync(delivery).join(', '));
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// On 2026-12-15 a compile of a mind map of 156 cases was in its fourth batch, six hours in, when two pages of the product's manual got a new
// revision: the Hub read it at the next start_run, and from then on the version line had another knowledge root. The runs of the first four batches
// had locked the root before. The plan run a batch is judged in, its merge run and the runs of a rework are opened later, and a run opened then locked
// the new root: the workflow compares the root of the recomposition with its own (functions/recomposition.ts) and refuses every case whose
// recomposition was accepted on the other one. A run that takes the accepted results of earlier runs now locks the root they locked (K01 R[6],
// hub/runs/engine/target.ts): the batches before the revision go on with the knowledge they were recomposed with, the batches after it have the newer one.
//
// That left the writers. Every plan of a compile is written in the plan run the compile was opened with, so what a writer cites of the product's
// knowledge names the root that run locked, whichever batch the case is in. On 2026-12-16 the fifth batch of that compile, opened after the revision,
// was judged in a run that had locked the new root, and its 24 plans were refused whole: 1,378 references to manual pages and commands whose content
// was the same in both roots. This story did not see it, because its scripted writer cited the mind map alone. It now cites the entry of the command
// a case configures as a real writer does (support/flow.ts), and a reference to a root the run did not lock is read at the same path of the root it
// did lock (B03 R[10], hub/runs/engine/exact.ts): the revision here makes every command entry anew, with another digest and the same words.
//
// The plans of that batch were then judged, and not one passed: the pack filled the knowledge root into every checkpoint a writer sets for an
// expectation (`criteria[].scope_root`, 985 of them in 145 of the 156 plans) and required it to be the root of the run that judged the plan
// (functions/block-expected.ts). Two roots in one compile could not work, and the sentence above that allowed it was wrong. The runs of a later
// batch now name the plan run of the compile when they are opened (`knowledge_of`, functions/open-batch.ts and tools/open-merge.ts), and the
// Hub locks for them the roots that run locked (K01 R[6]): every run of a compile reads the tree it was opened with. The pack no longer compares
// roots either (decision 260).
// The plans of this story have no blocks and no checkpoints of that kind; what it holds is that no run of the compile is on another root.
