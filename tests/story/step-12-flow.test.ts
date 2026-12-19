// Story step 12, the whole flow: the workflow script itself, with the real tools of the pack for every command it runs, on the
// story's Hub and bed, and scripted subagents in the place of the models (support/flow.ts).
//
// On 2026-12-14 the first compile of more than one batch reached the devices on production. Both batches were judged, merged,
// run and read back, sixteen failures were analysed, and the rework could not make one writer task: the brief tool pairs the plan
// that ran with the device returns by their plan run, the rework stamped the plan with the compile's plan run, and since batches
// are judged in plan runs of their own the job of a batch names another run. A retry then ended the whole call with a sentence
// that named no cause and without saving the state, so every launch after it stopped at the same place. No test had run the
// workflow, pipeline.ts, the brief tool and the Hub together: this one does, through the rework to the delivery.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-12-flow.test.ts
import assert from 'node:assert/strict';
import { createRequestService } from '../../hub/requests/api.ts';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { openBatchRunsToFile } from '../../packs/workflow/case-compile/functions/open-batch.ts';
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from './support/compile.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;
let bed: CompileBed;

before(async () => {
  if (!skip) bed = await openCompileBed();
}, { timeout: 300_000 });
beforeEach(async () => {
  if (!skip) await bed.tidy();
});
after(async () => {
  await closeCompileBed();
});

const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
const all = (n: number) => ({ cases: n, accepted: n, failed: 0, unsettled: 0, unrun: 0 });

test('S12 整条流程：多于一批的脑图，每批各有一条第一轮没有通过；失败分析、返工、第二轮分批上机之后全部交付，一次启动做完', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  assert.deepEqual([ran.submissions, ran.failed.length], [[size, 2, size, 2], 2], '两轮各分两批发到设备上，第一轮有两条在设备上没有通过');

  // the rework: the two that did not pass were analysed and written again, each with the plan that ran, stamped with the run its batch was judged in
  const analysed = ran.agents.filter((label) => label.startsWith('失败分析 ')), rewritten = ran.agents.filter((label) => label.startsWith('编写 '));
  assert.deepEqual([analysed.length, rewritten.length], [2, count + 2], '两条做了失败分析，这两条各多写了一次');
  // what the client shows of the launch: each subagent is named by its stage, its case's number and the mind map's id of the case, and the
  // total last said for a stage is the number of subagents the stage was sent
  const stages = ['重组', '编写', '审计', '失败分析'];
  assert.deepEqual(ran.agents.filter((label) => !/^(重组|编写|审计|失败分析) \d+ · \d+$/.test(label)), [], '每个子代理的名字带着它那条用例的脑图 id');
  assert.deepEqual(ran.totals, Object.fromEntries(stages.map((stage) => [stage, ran.agents.filter((label) => label.startsWith(stage + ' ')).length])), '各阶段报的总数就是派出的子代理数：' + JSON.stringify(ran.totals));
  const opened = json(join(ran.folder, 'open-compile.json')), merges = ['merge-1', 'merge-1-b2'].map((dir) => json(join(ran.folder, dir, 'open-merge.json')));
  assert.deepEqual(merges.map((one) => [one.plan_run, one.batch]), [[opened.plan_run, 1], [opened.plan_run, 2]]);
  const judged = merges.map((one) => one.batch_plan_run as string);
  assert.ok(judged.every((run) => typeof run === 'string' && run !== opened.plan_run) && judged[0] !== judged[1], '每一批在自己的脚本编写运行里核对');
  const state = json(join(ran.folder, 'pipeline.json'));
  const stamps = ran.failed.map((autoid) => json(join(ran.folder, 'rework-2', 'prior-plans', state.cases.find((one: any) => one.autoid === autoid).plan.index + '.json')).plan_run as string);
  assert.deepEqual(stamps, judged, '上一轮的计划各盖它那一批的脚本编写运行');

  // Decision 252: the second batch has a recomposition run and a plan run of its own, kept beside the open record. Its cases were handed
  // in to that run alone and its plans were judged against it in both rounds; the first batch stayed on the runs the compile was opened with.
  const second = json(join(ran.folder, 'open-compile.batches.json')).batches['2'] as { plan_run: string; recompose_run: string; recompose_record: string; late_run: string };
  assert.deepEqual([second.plan_run, second.recompose_run !== opened.recompose_run, judged[1]], [opened.plan_run, true, second.late_run], '第二批第一次就在它自己的脚本编写运行里核对');
  const scopeOf = async (run: string) => ((await bed.runRecord(run)).parameters as { scope?: { cases?: string[] } } | undefined)?.scope?.cases;
  assert.deepEqual(await scopeOf(second.recompose_run), opened.batches[1].cases, '第二批的用例重组运行只有这一批的用例');
  const boundTo = async (run: string) => ((await bed.runRecord(run)).sources as Array<{ slot: string; reference?: string }>).find((source) => source.slot === 'recomposition_run')?.reference;
  const laterMerge = readdirSync(join(ran.folder, 'rework-2')).filter((name) => /^merge-\d+-b2$/.test(name) && existsSync(join(ran.folder, 'rework-2', name, 'open-merge.json')));
  assert.equal(laterMerge.length, 1, '返工那一轮第二批合并了一次：' + readdirSync(join(ran.folder, 'rework-2')).join(', '));
  const again = json(join(ran.folder, 'rework-2', laterMerge[0]!, 'open-merge.json')).batch_plan_run as string;
  assert.ok(again !== second.late_run, '返工那一轮为第二批新开了核对的运行');
  assert.deepEqual([await boundTo(judged[0]!), await boundTo(judged[1]!), await boundTo(again)], [opened.recompose_record, second.recompose_record, second.recompose_record], '各批的自动化用例对着各自的用例重组运行核对，返工那一轮也是');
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
  const size = DISPATCH.max_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), fail: [{ batch: 1, at: 3, rounds: 1 }, { batch: 2, at: 0, rounds: 1 }], revision: { batch: 2 } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  assert.deepEqual([ran.submissions, ran.failed.length], [[size, 2, size, 2], 2], '两轮各分两批发到设备上，第一轮有两条在设备上没有通过');
  const roots = ran.roots;
  assert.ok(roots !== undefined && roots.before !== roots.after, '编到第二批时这个构建换了知识根');

  const rootsOf = async (runs: string[]) => [...new Set(await Promise.all(runs.map(async (run) => (await bed.runRecord(run)).root as string)))];
  const opened = json(join(ran.folder, 'open-compile.json')), second = json(join(ran.folder, 'open-compile.batches.json')).batches['2'] as { recompose_run: string; late_run: string };
  const mergesOf = (dir: string, named: RegExp) => readdirSync(join(ran.folder, dir)).filter((name) => named.test(name) && existsSync(join(ran.folder, dir, name, 'open-merge.json'))).map((name) => json(join(ran.folder, dir, name, 'open-merge.json')) as { batch_plan_run: string; merge_run: string });
  const first = [...mergesOf('.', /^merge-\d+$/), ...mergesOf('rework-2', /^merge-\d+$/)], later = [...mergesOf('.', /^merge-\d+-b2$/), ...mergesOf('rework-2', /^merge-\d+-b2$/)];
  assert.deepEqual([first.length, later.length], [2, 2], '每一批在第一轮和返工那一轮各合并一次');
  // The first batch: the runs the compile was opened with, and every run opened for it after the revision (the plan run it is judged in and its merge run, in both rounds).
  // The plan run of the rework round was opened after the revision too, on the recomposition run of the compile, which it names.
  const reworked = json(join(ran.folder, 'rework-2', 'open-compile.json')) as { recompose_run: string; plan_run: string };
  assert.ok(reworked.recompose_run === opened.recompose_run && reworked.plan_run !== opened.plan_run, '返工那一轮开了新的脚本编写运行，沿用开编时的用例重组运行');
  assert.deepEqual(await rootsOf([opened.recompose_run, opened.plan_run, reworked.plan_run, ...first.flatMap((one) => [one.batch_plan_run, one.merge_run])]), [roots.before], '第一批的每个运行和返工那一轮的脚本编写运行，锁定的都是开编时的知识根');
  // The second batch was opened after the revision. Its runs name the plan run of the compile (knowledge_of) and locked the root that run
  // locked, in both rounds: one compile reads one tree, whatever revisions the version line gets while it is under way.
  assert.deepEqual(await rootsOf([second.recompose_run, second.late_run, ...later.flatMap((one) => [one.batch_plan_run, one.merge_run])]), [roots.before], '第二批的每个运行锁定的也是开编时的知识根');
  // The writers of both batches work in the plan run the compile was opened with: what they cite of the product's knowledge names the root that run locked.
  assert.deepEqual(ran.cited, [roots.before], '两批的计划引用的命令条目，都是在开编时的知识根下读到的');

  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  assert.ok(existsSync(join(delivery, 'case.xlsx')) && existsSync(join(delivery, 'delivery_report.md')), '交付目录里有 Excel 和报告：' + readdirSync(delivery).join(', '));
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// A launch asks for the cases it names. Two sequences are on record, both in one work folder and both after a delivery. On 2026-12-14 three cases
// of a mind map were delivered and the whole mind map was asked for next, with the same workflow pack: the launch compared the mind map and the build
// with the folder's compile, not the cases, and would have handed the delivery of the three back. On 2026-12-10 two cases were delivered and two
// others asked for two and a half hours later, in another scope file: it went well by chance, the workflow pack having been replaced in between.
test('S12 整条流程：交付之后在同一个目录里换用例再启动，上一次的编译收起，编的是这次写的用例；同样的用例再写一遍，不收起也不再上机', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, only: [ids[0]!] });
  assert.deepEqual([first.result.status, first.result.totals], ['done', all(1)], '第一次只编一条：' + JSON.stringify(first.result).slice(0, 1500));
  const folder = first.folder, scopeOf = (dir: string): unknown => json(join(folder, dir, 'open-compile.json')).scope?.cases;

  // then the whole mind map: no case named
  const whole = await runCompileFlow(bed, { cases, folder });
  assert.deepEqual([whole.result.status, whole.result.totals], ['done', all(3)], '第二次编的是全部三条：' + JSON.stringify(whole.result).slice(0, 1500));
  assert.deepEqual([scopeOf('previous-compile-1'), scopeOf('.')], [[ids[0]], undefined], '只编一条的那次收在 previous-compile-1 里');
  assert.notEqual(String(whole.result.delivery), String(first.result.delivery), '第二次有自己的交付目录');

  // then two of the cases, named in another scope file
  const other = await runCompileFlow(bed, { cases, only: [ids[1]!, ids[2]!], folder });
  assert.deepEqual([other.result.status, other.result.totals], ['done', all(2)], '第三次编的是点名的两条：' + JSON.stringify(other.result).slice(0, 1500));
  assert.deepEqual([scopeOf('previous-compile-2'), scopeOf('.')], [undefined, [ids[1], ids[2]]], '编全部的那次收在 previous-compile-2 里');

  // the same two again, in a new scope file and the other order: the delivered compile answers
  const again = await runCompileFlow(bed, { cases, only: [ids[2]!, ids[1]!], folder });
  assert.deepEqual([again.result.status, again.result.totals, again.submissions, existsSync(join(folder, 'previous-compile-3'))], ['done', all(2), [], false], '同样的两条：不收起，不再上机：' + JSON.stringify(again.result).slice(0, 1500));
});

// The other side of the same rule, and its guard: a compile still under way is not put away by a launch that names other cases. No record shows
// such a launch; a session that is asked to go on may leave the cases out, and putting the compile away would cost what it had already done.
test('S12 整条流程：一次没做完的编译，再启动时没有写范围，接着做完原来那一条，不收起', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = [ids[0]!];
  bed.gateway.behaviour.loginRefused.add(1);
  const first = await runCompileFlow(bed, { cases, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，什么都没有发到设备上，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  bed.gateway.behaviour.loginRefused.clear();
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(1), [1]], '接着做完的是原来那一条：' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  assert.deepEqual(json(join(first.folder, 'open-compile.json')).scope.cases, part);
});

// Decision 261 (the owner's word of 2026-12-16): a workflow pack that is published again does not put a compile away. Until then every fix of
// the pack cost the compile under way: a launch that found another pack version set the folder's compile aside and compiled from the start, a
// day of writing for 156 cases, also when the fix touched nothing a written case depends on. What the folder holds is now kept and judged again:
// a plan run is opened anew under the pack as it is, the plans that were ready are carried into it as they are and the Hub judges them at the
// merge, and a case the earlier pack had left out is taken in again and written (a fix reaches it).
test('S12 整条流程：一次没做完的编译，工作流包发布了新版本之后再启动，不收起：写好的计划原样带进新开的运行、由 Hub 重新核对，此前没有放进编译的那条重新编写，全部交付', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  // the writer declares the third case skipped, so the flow leaves it out; then the devices refuse the login and the launch stops
  bed.gateway.behaviour.loginRefused.add(1);
  const first = await runCompileFlow(bed, { cases, skip: { cases: [ids[2]!], reason: '资料定不了：合成的理由' } });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  bed.gateway.behaviour.loginRefused.clear();
  const before = json(join(first.folder, 'pipeline.json')) as { plan_run: string; cases: Array<{ autoid: string; stage: string }> };
  assert.deepEqual(before.cases.map((one) => one.stage).sort(), ['excluded', 'ready', 'ready'], '两条写好了，一条没有放进编译');

  // The pack is published again. A compile under way holds its test environment, and the Hub publishes over it only once that is released:
  // the booking is given back, the pack published, and the environment booked again for the next launch.
  for (const booking of new Set((await bed.held()).map((row) => row.run))) assert.equal((await bed.release(booking)).isError, false);
  await bed.newerPack();
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false, '重新预订：' + booked.answer.text);

  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: booked.run });
  const failedCommands = second.commands.filter((one) => one.code !== 0);
  assert.deepEqual([second.result.status, failedCommands], ['done', []], '接着做完：' + JSON.stringify([second.result.reason ?? second.result.totals, failedCommands]).slice(0, 2000));
  assert.deepEqual([second.result.totals, second.submissions], [all(3), [3]], '三条都交付，一次上机');
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  const after = json(join(first.folder, 'pipeline.json')) as { plan_run: string; plan_dir: string };
  assert.ok(after.plan_run !== before.plan_run && after.plan_dir.startsWith('renew-1'), '新开了脚本编写运行：' + after.plan_dir);
  // what the second launch had the models do: the case that had been left out is written (and audited); nothing is recomposed, and the two plans that were ready are not written again
  const written = second.agents.filter((label) => label.startsWith('编写 ')), recomposed = second.agents.filter((label) => label.startsWith('重组 '));
  assert.deepEqual([written.length, recomposed.length], [1, 0], '只编写了此前没有放进编译的那一条：' + JSON.stringify(second.agents));
  // the new run is a run of the pack as it is now, on the recomposition the compile had
  const [old, renewed] = await Promise.all([bed.runRecord(before.plan_run), bed.runRecord(after.plan_run)]);
  assert.notEqual(renewed.pack_digest, old.pack_digest, '新开的运行锁定的是新发布的包');
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// The same at the shape a real compile has when its pack is replaced: two batches, each with runs of its own from the second on, a round that some
// cases failed and a rework after it, one case given up after the last round and left out of the delivery. Launched again under the newer pack, the
// compile opens one plan run anew, carries every ready plan from the plan run it was written in (the case given up from the run it was last written
// in, the rest from the run of the delivery), merges and verifies both batches again, and delivers the case that had been given up with the others.
test('S12 整条流程：两批的编译交付以后（一条每一轮都没有通过、被放下），工作流包发布了新版本之后再启动，不收起：所有就绪的计划原样带进新开的运行，两批各自重新合并、重新上机验证，放下的那条也交付', { skip, timeout: 2_400_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2, never = 9;
  const cases = standardCases(autoids(count));
  const first = await runCompileFlow(bed, { cases, fail: [{ batch: 1, at: 0, rounds: never }, { batch: 2, at: 0, rounds: 1 }] });
  assert.deepEqual([first.result.status, first.result.totals], ['done', { cases: count, accepted: count - 1, failed: 1, unsettled: 0, unrun: 0 }], '第一次启动交付，一条放下：' + JSON.stringify(first.result.reason ?? first.result.totals).slice(0, 1500));
  assert.deepEqual(await bed.held(), [], '交付以后测试环境已释放');
  const before = json(join(first.folder, 'pipeline.json')) as { plan_run: string; plan_history: Array<{ dir: string }> };

  await bed.newerPack();
  const second = await runCompileFlow(bed, { cases, folder: first.folder, fail: [{ batch: 1, at: 1, rounds: 1 }] });
  const failedCommands = second.commands.filter((one) => one.code !== 0);
  assert.deepEqual([second.result.status, failedCommands], ['done', []], '接着做完：' + JSON.stringify([second.result.reason ?? second.result.totals, failedCommands]).slice(0, 2000));
  assert.deepEqual([second.result.totals, second.submissions], [{ cases: count, accepted: count, failed: 0, unsettled: 0, unrun: 0 }, [size, 2, size, 2]], '每条用例都交付，第一轮失败一条后返工一轮，两批各上机两次');
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  assert.equal(existsSync(join(first.folder, 'rework-4', 'open-compile.json')), true, '续跑后返工避开已有的 rework-2、rework-3，新开 rework-4');
  const after = json(join(first.folder, 'pipeline.json')) as { plan_run: string; plan_dir: string; renewed: number };
  assert.deepEqual([after.plan_dir, after.renewed], [join('rework-4', 'plan-run'), before.plan_history.length + 1], '续跑后新开了脚本编写运行并完成了一轮返工，此前的各轮不再算进交付');
  assert.deepEqual(second.agents.filter((label) => label.startsWith('重组 ')), [], '没有一条用例重新重组：' + JSON.stringify(second.agents));
  assert.equal(second.agents.filter((label) => label.startsWith('编写 ')).length, 1, '只有续跑后第一轮上机失败的那一条在返工时重新编写：' + JSON.stringify(second.agents));
  assert.notEqual((await bed.runRecord(after.plan_run)).pack_digest, (await bed.runRecord(before.plan_run)).pack_digest, '新开的运行锁定的是新发布的包');
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// The owner's rule, said again on 2026-12-16 (decision 254): the manuals and the other reference material of a product inform a compile and are no
// condition of it; however they change while a compile is under way, nothing of the compile is refused, put away or made again. Until then a launch
// asked the Hub whether a run opened now would seal the same knowledge root, and the root of a version line moves when a page of its manual gets a
// new revision: on 2026-12-15 two pages did, six hours into a compile of 156 cases, and every launch after that would have put the compile away and
// compiled from the start. What a compile depends on of the product's knowledge is what its workflow is bound to, the command catalog: the Hub now
// answers "changed" for the knowledge when that catalog or the product pack changed, and says of the rest only that it did.
test('S12 整条流程：一次没做完的编译，产品的参考资料有了新修订之后再启动，接着做完，不收起；命令变了，Hub 才说资料变了', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = [ids[0]!];
  bed.gateway.behaviour.loginRefused.add(1);
  const first = await runCompileFlow(bed, { cases, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  bed.gateway.behaviour.loginRefused.clear();
  const opened = json(join(first.folder, 'open-compile.json')) as { recompose_run: string; plan_run: string };

  // the description of a command gets a newer revision: another knowledge root, the same commands
  const reference = await bed.newerReference();
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(1), [1]], '接着做完的是原来那一条：' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '参考资料有了新修订，这次编译没有被收起');
  const told = (await bed.inputsNow(opened.recompose_run)).knowledge;
  assert.deepEqual([told?.sealed.root, told?.now?.root, told?.changed, told?.reference_changed], [reference.before, reference.after, false, true], 'Hub 说这个运行依赖的资料没有变，变的是参考资料');
  // every run of the compile, those the second launch opened too, locked the root the compile was opened on (decision 253)
  const merges = readdirSync(first.folder).filter((name) => /^merge-\d+/.test(name) && existsSync(join(first.folder, name, 'open-merge.json'))).map((name) => json(join(first.folder, name, 'open-merge.json')) as { batch_plan_run?: string; merge_run: string });
  const runs = [opened.recompose_run, json(join(first.folder, 'open-compile.json')).plan_run as string, ...merges.flatMap((one) => [...(one.batch_plan_run ? [one.batch_plan_run] : []), one.merge_run])];
  assert.deepEqual([...new Set(await Promise.all(runs.map(async (run) => (await bed.runRecord(run)).root as string)))], [reference.before], '这次编译的每个运行锁定的都是开编时的知识根');
  // Decision 257 (W06 R[5]): the maintenance that finds a run locked to a root that is not its build's root now asks the runner to run it
  // again on the new root, unless the two roots differ only in what the run does not depend on (decision 254). After a newer manual page
  // no run of the compile is asked; after a command changed, a run that no later run of its pack continued is.
  const rootRequests = async () => (await Promise.all(runs.map(async (run) => (await createRequestService(bed.world.hub.records).all(run))
    .filter((one) => one.answered_by === null && one.code === 'awaiting_step' && one.missing.includes(reference.before))))).flat();
  await bed.world.hub.hub.runs.maintain();
  assert.deepEqual(await rootRequests(), [], '参考资料有了新修订，维护没有为这次编译的运行记重跑请求');

  // What the workflow is bound to is the command catalog. A command whose access level is another is another command for a compile (the
  // level decides whether a step owes its undoing), and so is a tree with one command more: the Hub says the knowledge changed.
  const access = await bed.newerAccess();
  const levelled = (await bed.inputsNow(opened.recompose_run)).knowledge;
  assert.deepEqual([levelled?.now?.root, levelled?.changed, levelled?.reference_changed], [access.after, true, undefined], '一条命令的权限级别变了，Hub 说这个运行依赖的资料变了');
  await bed.world.hub.hub.runs.maintain();
  assert.ok((await rootRequests()).length > 0, '一条命令的权限级别变了，维护照旧请运行者在新根上重跑');
  const tree = await bed.newerKnowledge();
  const after = (await bed.inputsNow(opened.recompose_run)).knowledge;
  assert.deepEqual([after?.now?.root, after?.changed, after?.reference_changed], [tree.after, true, undefined], '命令树多了一条命令，Hub 说这个运行依赖的资料变了');
});

// The first compile that reached the failure analyses at the size of a real mind map (2026-12-16: 96 cases, 53 of which failed their first device
// round) asked for all 53 analyses at once. The model service gives an account so many tokens a minute and refused 46 of them, Circle ends an agent the
// service refuses, and those cases went to the rework without an analysis. The writers are never more at a time than the pipeline's width; the analyses
// are now no more either. A real compile also ends with cases that fail every round, which no story of the whole flow had: they are given up after the
// last round, and what is delivered is the rest, verified on the devices again without them, with the cases given up told one by one.
test('S12 整条流程：九条第一轮没有通过，同时在做的失败分析不超过流水线的并发数；其中三条每一轮都没有通过，最后一轮之后放下，其余的重新上机验证后交付', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2, never = 9;
  const fail = [...Array.from({ length: 8 }, (_, at) => ({ batch: 1, at, rounds: at < 2 ? never : 1 })), { batch: 2, at: 0, rounds: never }];
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), fail });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result.totals, failedCommands]).slice(0, 2000));
  const width = json(join(ran.folder, 'pipeline.json')).width as number;
  assert.ok(fail.length > width, '第一轮没有通过的条数多于流水线的并发数');
  assert.equal(ran.analysing, width, '同时在做的失败分析，最多是流水线的并发数');
  assert.deepEqual(ran.result.totals, { cases: count, accepted: count - 3, failed: 3, unsettled: 0, unrun: 0 });
  const rounds = ran.submissions.length / 2 - 1;
  assert.deepEqual(ran.submissions, [...Array.from({ length: rounds }, () => [size, 2]).flat(), size - 2, 1], '每一轮两批都上机；放下三条之后，其余的分两批重新上机验证');
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  for (const name of ['case.xlsx', 'delivery_report.md', 'unsuccessful_cases.xlsx', 'unsuccessful_cases.md']) assert.ok(existsSync(join(delivery, name)), '交付目录里有 ' + name + '：' + readdirSync(delivery).join(', '));
  const told = ran.result.cases as Array<{ autoid: string; status: string }>;
  assert.deepEqual([told.filter((one) => one.status === 'accepted').length, told.filter((one) => one.status === 'failed').length], [count - 3, 3], '逐条写明哪些交付、哪些没有通过');
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

// On 2026-12-14 a compile of 156 cases wrote every case and then stopped: 28 cases had been declared skipped, each with a reason of several
// hundred characters, and the position the workflow reads after every step had grown to 108,600 bytes. The client hands a workflow the first
// 80,000 bytes of what a command prints, the workflow parsed half an answer, and every launch stopped at the same reading. The rehearsal of that
// compile at its real size had passed: its host handed whole outputs back. The host now cuts them as the client does.
test('S12 整条流程：二十多条用例被编写模型声明跳过、理由各有上千字，工具的回答超过客户端交回的长度，分段读回，其余用例照常交付', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(26), cases = standardCases(ids), skipped = ids.slice(2);
  const reason = '资料定不了：' + '作者原句要的应答地址不在测试环境里，换成测试环境的地址就落不进作者写的网段，用例测的边界就没有了；'.repeat(26);
  const ran = await runCompileFlow(bed, { cases, skip: { cases: skipped, reason } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动做完：' + JSON.stringify([ran.result.reason ?? ran.result.totals, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, { cases: 26, accepted: 2, failed: 0, unsettled: 0, unrun: 24 });
  assert.ok(ran.commands.some((one) => /回答第 \d+\/\d+ 段/.test(one.label)), '有回答长过客户端交回的长度，分段读了回来');
  assert.deepEqual(ran.submissions, [2], '写出来的两条上了机');
});

// A compile reads its own earlier results, and their size grows with the mind map. On 2026-12-14 the whole mind map of 156 cases was written on
// production for the first time, and the first batch of plans was refused: the recomposition result was one record of 15.7 MB (about 100 KB a
// case), every plan names that record, and judging the batch read it whole against the 16 MiB one evaluation could read. The recomposition records
// the plan run hands to its cases were 7.3 MB against the 8 MiB one pack function could write, and a result a later run binds was parsed with the
// 16 MiB of an uploaded JSON file. The story reaches these sizes with fewer and heavier records: 26 cases whose records hold about 340 KB each.
test('S12 整条流程：用例重组的结果有几十 MB、脚本编写运行带给各条用例的重组记录超过 8 MiB，每一批的脚本合并照常核对，全部交付', { skip, timeout: 1_500_000 }, async () => {
  const size = DISPATCH.max_items, count = size + 2;
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(count)), weight: { record: 340_000, plan: 70_000 } });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual(ran.result.totals, all(count));
  assert.deepEqual(ran.submissions, [size, 2], '两批都上了机');
  // the sizes were reached: what the plan run hands its cases of the recomposition, and the recomposition result every plan names
  const state = json(join(ran.folder, 'pipeline.json')), late = join(ran.folder, state.plan_dir, 'late.json');
  const result = await bed.world.hub.records.store.get(String(json(late).late.inputs[0].reference).slice('rec:'.length));
  assert.ok(result !== null, '重组结果的记录在 Hub 里');
  const MIB = 1024 * 1024, handed = statSync(late).size, stored = Buffer.byteLength(JSON.stringify(result.body));
  assert.ok(handed > 8 * MIB && stored > 16 * MIB, `带给各条用例的重组记录 ${handed} 字节，重组结果 ${stored} 字节`);
});

// A subagent that ends without its conclusion is that case's own matter. On 2026-12-15 the first device round of the whole mind map left 122 cases to analyse. Two of the 122
// analysts ended without handing a conclusion back; the workflow took that for a subagent the client cannot make and ended the launch with a sentence about installing a skill
// that was installed, and since the conclusions were noted only once all had answered, the next launch analysed all 122 again.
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
