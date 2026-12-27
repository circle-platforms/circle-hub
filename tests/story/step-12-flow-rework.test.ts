// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): more than one batch, a case of each fails its first round: failure analysis, rework and a second round on the devices, delivered in one launch.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-rework.test.ts
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { openBatchRunsToFile } from '../../packs/workflow/case-compile/functions/open-batch.ts';
import { COMPILE_SKIP, SMALL_BATCH, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';
import { assertLastIsDelivered, assertRuns, batchesOf, mergesOf, type MergeOf } from './support/runs.ts';

const skip = COMPILE_SKIP;

/**
 * One launch for the three stories below, which ask different things of the same compile: more than one batch, one case of each fails its first round, the manuals get a newer revision before the runs of the second batch
 * are opened, and a case that had passed in its batch fails the first time that all cases run together. Each of them was a launch of its own until 2026-12-26.
 */
interface Finished { ran: FlowRun; count: number; ids: string[]; /** The two that failed in their batch. */ wrote: string[]; /** The one that failed in the run of all cases. */ together: string }
let launch: Promise<Finished> | undefined;
const finished = (): Promise<Finished> => (launch ??= (async () => {
  const count = SMALL_BATCH + 2, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), width: 5, revision: { batch: 2 }, fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }, { batch: 1, at: 5, rounds: 1, passes: 1 }] });
  const [first, second] = batchesOf(ran.folder) as [string[], string[]], wrote = [first[3]!, second[0]!], together = first[5]!;
  assert.deepEqual([...ran.failed].sort(), [...wrote, together].sort());
  return { ran, count, ids, wrote, together };
})());

test('S12 整条流程：多于一批的脑图，每批各有一条第一轮没有通过；失败分析、返工、第二轮分批上机之后全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const { ran, count, ids, wrote } = await finished();
  assert.equal(ran.schedule, undefined, 'the entire selection is one compile even though it exceeds Circle concurrency');
  assert.equal(json(join(ran.folder, 'pipeline.json')).width, 5);
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  // The second round runs only the two that failed. Then all cases run together.
  assertRuns(ran.runs, { batches: batchesOf(ran.folder), delivered: ids, together: 2 });
  assertLastIsDelivered(ran);

  // the rework: the two that did not pass in their batch, and the one that did not pass in the run of all cases, were analysed and written again, each with the plan that ran, stamped with the run its batch was judged in
  const analysed = ran.agents.filter((label) => label.startsWith('失败分析 ')), rewritten = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([analysed.length, rewritten.length], [3, count + 3], '三条做了失败分析，这三条各多写了一次');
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
  const stamps = wrote.map((autoid) => {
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
test('S12 整条流程：编到第二批时产品资料有了新修订、这个构建换了知识根，两批都仍按开编时的知识根合并、上机和返工，全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const { ran } = await finished();
  const roots = ran.roots;
  assert.ok(roots !== undefined && roots.before !== roots.after, '编到第二批时这个构建换了知识根');

  const rootsOf = async (runs: string[]) => [...new Set(await Promise.all(runs.map(async (run) => (await bed.runRecord(run)).root as string)))];
  const opened = json(join(ran.folder, 'open-compile.json')), second = json(join(ran.folder, 'open-compile.batches.json')).batches['2'] as { recompose_run: string; late_run: string };
  // In the first round the first batch can go to the devices in two parts, and what is left of the round goes under a plan run that is opened for it then. The second batch is too small for that.
  const merges = mergesOf(ran.folder).filter(({ dir }) => !dir.startsWith('deliver-')), [first, later] = [1, 2].map((batch) => merges.filter((one) => one.batch === batch)) as [typeof merges, typeof merges];
  const inRework = (all: typeof merges) => all.filter(({ dir }) => dir.startsWith('rework-2/')).length;
  assert.ok([1, 2].includes(first.length - inRework(first)), JSON.stringify(merges));
  assert.deepEqual([later.length - inRework(later), inRework(first), inRework(later)], [1, 1, 1], '每一批在第一轮和返工那一轮都合并过');
  // The first batch: the runs the compile was opened with, and every run opened for it after the revision (the plan run it is judged in and its merge run, in both rounds).
  // The plan run of the rework round was opened after the revision too, on the recomposition run of the compile, which it names.
  const reworked = json(join(ran.folder, 'rework-2', 'open-compile.json')) as { recompose_run: string; plan_run: string };
  assert.ok(reworked.recompose_run === opened.recompose_run && reworked.plan_run !== opened.plan_run, '返工那一轮开了新的脚本编写运行，沿用开编时的用例重组运行');
  assert.deepEqual(await rootsOf([opened.recompose_run, opened.plan_run, reworked.plan_run, ...first.flatMap((one) => [one.plan_run, one.batch_plan_run, one.merge_run])]), [roots.before], '第一批的每个运行和返工那一轮的脚本编写运行，锁定的都是开编时的知识根');
  // The second batch was opened after the revision. Its runs name the plan run of the compile (knowledge_of) and locked the root that run
  // locked, in both rounds: one compile reads one tree, whatever revisions the version line gets while it is under way.
  assert.deepEqual(await rootsOf([second.recompose_run, second.late_run, ...later.flatMap((one) => [one.plan_run, one.batch_plan_run, one.merge_run])]), [roots.before], '第二批的每个运行锁定的也是开编时的知识根');
  // The writers of both batches work in the plan run the compile was opened with: what they cite of the product's knowledge names the root that run locked.
  assert.deepEqual(ran.cited, [roots.before], '两批的计划引用的命令条目，都是在开编时的知识根下读到的');
});

// As soon as every case has passed all of them run in one workbook (functions/whole-run.ts). A case that had passed in its batch fails there: it is analysed and written again, the whole runs again, and the delivered workbook is the one of that run.
test('S12 整条流程：两批的用例都通过以后，全部用例合成一份执行；一条在这一份里没有通过，分析、重新编写以后再执行一次，交付的就是最后这一次执行的文件', { skip, timeout: 1_500_000 }, async () => {
  const { ran, count, together: missed } = await finished();
  // One recomposition run has the records of every batch, and the plan run of all cases was opened on it; each of the two runs of the whole is one batch of the Hub.
  const state = json(join(ran.folder, 'pipeline.json')), opened = json(join(ran.folder, 'open-compile.json')), together = json(join(ran.folder, state.open));
  assert.deepEqual([state.whole.n, state.whole.result, state.whole.missed.length, state.recompose_run === opened.recompose_run, together.recompose_run], [2, undefined, 1, false, state.recompose_run]);
  const record = await bed.runRecord(state.plan_run) as { parameters: { whole?: boolean }; items: unknown[] };
  assert.deepEqual([record.parameters.whole, record.items.length], [true, count]);
  assert.deepEqual([...new Set((together.batches as Array<{ of?: number; batch: number; cases: string[] }>).map((row) => [row.of, row.cases.length].join(' of ')))], ['1 of ' + count]);

  // The delivered file is the last one that went to the devices, byte for byte, and the report says that its cases passed in one run.
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  const summary = json(join(delivery, 'delivery.json')), said = count + ' 条在同一次测试执行里全部通过';
  assert.deepEqual([summary.pass_volume.items.length, summary.pass_volume.sha256, summary.whole_run], [count, ran.sent.at(-1)!.digest, { runs: 2, missed: [missed], set_aside: [] }]);
  assert.ok(readFileSync(join(delivery, 'delivery_report.md'), 'utf8').includes(said) && String(ran.result.reply).includes(said), String(ran.result.reply));
});
