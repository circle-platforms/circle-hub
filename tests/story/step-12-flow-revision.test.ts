// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): an unfinished compile launched again after the product's reference material got a new revision goes on; only a changed command makes the Hub say the material changed.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-revision.test.ts
import assert from 'node:assert/strict';
import { createRequestService } from '../../hub/requests/api.ts';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：一次没做完的编译，产品的参考资料有了新修订之后再启动、没有写范围，接着做完原来那一条，不收起；命令变了，Hub 才说资料变了', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = [ids[0]!];
  const first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  assert.ok(bed.gateway.behaviour.deniedLogins.includes(1), '编写之后确有设备拒绝登录');
  // Decision 219, changed by the owner on 2026-12-23: the flow hands the plans in three times more by itself before it stops, and no more than that.
  assert.deepEqual([first.commands.filter((one) => one.ran === 'submit-plans.ts').length, Object.values(json(join(first.folder, 'compile-checkpoint.json')).unsent_tries).map((one: any) => one.n)], [3, [3]]);
  const prepared = json(join(first.folder, 'pipeline.json')).cases;
  assert.deepEqual(prepared.map((row: { autoid: string; stage: string }) => [row.autoid, row.stage]), [[part[0], 'ready']]);
  for (const stage of ['重组', '编写', '审计']) {
    assert.equal(first.agents.filter(label => label.startsWith(stage + ' ') && label.endsWith(part[0]!)).length, 1);
  }
  bed.gateway.behaviour.loginRefused.clear();
  const opened = json(join(first.folder, 'open-compile.json')) as { recompose_run: string; plan_run: string };

  // the description of a command gets a newer revision: another knowledge root, the same commands
  const reference = await bed.newerReference();
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(1), [1]], '接着做完的是原来那一条：' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '参考资料有了新修订，这次编译没有被收起');
  assert.deepEqual(second.agents.filter(label => /^(重组|编写|审计) /.test(label)), [], '已经过关的计划从设备结果继续，不再次派发');
  assert.deepEqual(json(join(first.folder, 'open-compile.json')).scope.cases, part, '这次启动没有写范围，编的还是原来那一条');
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
