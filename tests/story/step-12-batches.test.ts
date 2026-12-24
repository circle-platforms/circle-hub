// Story step 12, a mind map of more cases than one batch holds: it is judged, verified on the devices and delivered a batch at a time.
//
// On 2026-12-13 a member's Circle compiled a mind map of 156 cases, 151 of which were written. The workflow handed the plans of all of
// them to one plan run (the result was 69 MB, more than a tool reads back) and meant to verify them in batches that all followed that one run. On a Hub the
// second batch cannot be merged that way: once the merge run of the first batch follows the plan run, the Hub takes no plans for it
// again. And a delivery counted one verification only, so the cases of every other batch were left without a verdict.
// Each batch is now judged in a plan run of its own, merged and verified after the batch before it has come back, and the delivery
// takes each case from the volume that verified it, into the one file that the owner asked for (decision 383).
//
// The real tools of the workflow run here against the story's Hub: open-merge.ts, download-returns.ts and assemble-delivery.ts.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-12-batches.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import { COMPILE_SKIP, autoids, closeCompileBed, lastJsonLine, openCompileBed, standardCases, type Compile, type CompileBed } from './support/compile.ts';
import { readBatchRuns } from '../../packs/workflow/case-compile/functions/batch-runs.ts';
import type { PipelineState, Step } from '../../packs/workflow/case-compile/tools/pipeline.ts';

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

/** One batch of cases more than a batch holds: two batches, the second of two cases. */
const CASES = DISPATCH.batch_items + 2;
interface Batch { batch: number; cases: string[] }
interface Merged { batch: number; planRun: string; mergeRun: string }

/** A work folder with the plans of a compile collected in it and the record that opened it, as the workflow's first steps leave it; the plans are handed in to no run. */
async function folderOf(compile: Compile, booking: string): Promise<{ folder: string; batches: Batch[] }> {
  const folder = await mkdtemp(join(bed.scratch, 'batches-'));
  await bed.writePlans(compile, join(folder, 'plans-1'));
  // The batches are the Hub's: the record of the plan run names them (the start answer leaves a run's groups out), and the open tool reads them there.
  const batches = (await bed.runRecord(compile.planRun) as { groups: Array<{ batches: Batch[] }> }).groups[0].batches;
  await writeFile(join(folder, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: compile.planRun, recompose_run: compile.recomposition!.run, product: bed.product.names[0], build: bed.site.RELEASED, booking, items: compile.items.size, batches }));
  return { folder, batches };
}

/** Merges one batch with the merge tool, a step a call as the workflow runs it, and returns the runs it opened. */
async function merge(folder: string, batch: Batch): Promise<Merged> {
  const out = batch.batch === 1 ? 'merge-1' : 'merge-1-b' + batch.batch;
  for (let step = 1; step <= 8; step++) {
    const ran = await bed.inFolder(folder, 'open-merge.ts', ['--hub', '%HUB_URL%', '--open', 'open-compile.json', '--plans', 'plans-1', '--model', 'synthetic-scripted-model', '--out', out, '--batch', String(batch.batch)], bed.member);
    assert.equal(ran.code, 0, 'batch ' + batch.batch + ', step ' + step + ' of the merge: ' + ran.stdout + ran.stderr);
    const said = lastJsonLine(ran.stdout) as { done?: boolean } | null;
    if (said?.done === true) {
      const record = JSON.parse(await readFile(join(folder, out, 'open-merge.json'), 'utf8')) as { batch: number; batch_plan_run: string; merge_run: string };
      return { batch: record.batch, planRun: record.batch_plan_run, mergeRun: record.merge_run };
    }
  }
  throw new Error('the merge of batch ' + batch.batch + ' did not end in 8 steps');
}

/** Waits for the device returns of a batch with the returns tool and gives what it printed last. */
async function returnsOf(folder: string, merged: Merged): Promise<{ verdicts: Record<string, number> }> {
  const out = merged.batch === 1 ? 'returns-1' : 'returns-1-b' + merged.batch;
  for (let slice = 1; slice <= 10; slice++) {
    const ran = await bed.inFolder(folder, 'download-returns.ts', ['--hub', '%HUB_URL%', '--run', merged.mergeRun, '--out', out, '--wait', '30'], bed.member);
    const said = lastJsonLine(ran.stdout) as { done?: boolean; response?: { verdicts: Record<string, number> } } | null;
    if (ran.code === 0 && said?.done === true && said.response) return said.response;
    assert.equal(ran.code, 75, 'the returns of batch ' + merged.batch + ': ' + ran.stdout + ran.stderr);
  }
  throw new Error('the devices did not answer for batch ' + merged.batch);
}

test('S12 batches: recomposers that ended are handed in together, once for each batch, in the run of their batch; the ones still at work are not handed in, and a restart hands in only what was kept', { skip, timeout: 900_000 }, async () => {
  const booked = await bed.book();
  const before = process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
  process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = String(CASES);
  try {
    const opened = await bed.openByTool({ cases: standardCases(autoids(CASES)), booking: booked.run });
    assert.equal(opened.code, 0, opened.stdout + opened.stderr);
    const first = opened.record as unknown as { recompose_run: string; plan_run: string };
    const hub = ['--hub', '%HUB_URL%'];
    const command = async (tool: string, argv: string[]) => {
      const ran = await bed.inFolder(opened.folder, tool, argv, bed.member);
      assert.equal(ran.code, 0, ran.stdout + ran.stderr);
      return lastJsonLine(ran.stdout) as unknown;
    };
    await writeFile(join(opened.folder, 'scope.md'), '# 用户原话\n\n整份脑图。\n');
    for (const [name, id] of [['recompose-run', first.recompose_run], ['plan-run', first.plan_run]]) await command('download-run.ts', [...hub, '--run', id, '--out', name]);
    const where = ['--state', 'pipeline.json'];
    // Every recomposer is at work from the start, the last two of them in the second batch.
    await command('pipeline.ts', ['init', ...where, '--recompose-run', 'recompose-run', '--plan-run', 'plan-run', '--open', 'open-compile.json', '--model', 'synthetic-scripted-model']);
    const state = JSON.parse(await readFile(join(opened.folder, 'pipeline.json'), 'utf8')) as PipelineState;
    assert.deepEqual(state.cases.map((c) => c.batch ?? 1), state.cases.map((_, n) => (n < DISPATCH.batch_items ? 1 : 2)));
    await mkdir(join(opened.folder, 'records'), { recursive: true });
    const kept: string[] = [];
    const write = async (n: number): Promise<string> => {
      const c = state.cases[n];
      const item = JSON.parse(await readFile(join(opened.folder, 'recompose-run', 'items', c.recompose.index + '.json'), 'utf8'));
      const content = JSON.stringify({ item: c.recompose.item, method: { kind: 'declared', text: '配置健康检查命令后核对预期输出', sources: [item.fields.atoms[0].reference], basis: '作者步骤已给出可执行命令和预期输出' } });
      await writeFile(join(opened.folder, 'records', c.recompose.index + '.json'), content);
      kept[n] = content;
      return c.recompose.index + '.json';
    };
    const second = state.cases.length - 1;
    /** The hand-ins a run has had, oldest first, each as the items that carried a record. */
    const handedIn = async (run: string) => (await bed.world.hub.records.store.find({ key: 'runs.submission.run', value: run, kind: 'submission' })).items
      .map((s) => (s.body as { items: Array<{ item: string; slots: { record: unknown[] } }> }).items.filter((row) => row.slots.record.length > 0).map((row) => row.item))
      .sort((a, b) => a.length - b.length);
    const finish = async (n: number, defer = false): Promise<Step> => command('pipeline.ts', ['next', ...where, ...hub, '--finished', '重组 ' + state.cases[n].k, ...(defer ? ['--defer', 'yes'] : [])]) as Promise<Step>;
    const resume = async (): Promise<Step> => command('pipeline.ts', ['resume', ...where, ...hub]) as Promise<Step>;
    const record = (n: number) => state.cases[n].recompose.item;

    const firstFile = await write(0);
    await write(second - 1); await write(second); await write(3);
    // The ones that ended are only checked and kept: nothing is handed in, and no place is given while they wait for the others.
    assert.deepEqual((await finish(0, true)).actions, []);
    assert.deepEqual((await finish(second - 1, true)).actions, []);
    assert.deepEqual(await handedIn(first.recompose_run), []);
    // A record file that is written again after the check changes nothing of what is handed in.
    await writeFile(join(opened.folder, 'records', firstFile), '{}');
    // The last one ends without defer: the kept ones go in with it, a hand-in for the first batch and one for the second, the second in a run of its own that is opened now.
    const together = await finish(second);
    assert.deepEqual(together.actions.map((a) => a.label), ['编写 00', '编写 ' + state.cases[second - 1].k, '编写 ' + state.cases[second].k]);
    assert.deepEqual(await handedIn(first.recompose_run), [[record(0)]]);
    const own = readBatchRuns(join(opened.folder, 'open-compile.json')).get(2)!.recompose_run;
    assert.deepEqual(await handedIn(own), [[record(second - 1), record(second)]]);
    assert.equal(await readFile(join(opened.folder, 'records-accepted', firstFile), 'utf8'), kept[0], 'what the Hub judged is what was kept');

    // A launch that ends between the check and the hand-in finds the kept record and hands in only that one; the case that was not finished (3) is not handed in.
    await write(1);
    assert.deepEqual((await finish(1, true)).actions, []);
    assert.deepEqual((await resume()).actions.map((a) => a.label).filter((label) => label.startsWith('编写')).sort(), ['编写 00', '编写 01', '编写 ' + state.cases[second - 1].k, '编写 ' + state.cases[second].k].sort());
    assert.deepEqual(await handedIn(first.recompose_run), [[record(0)], [record(0), record(1)]]);
    assert.deepEqual(await handedIn(own), [[record(second - 1), record(second)]]);
  } finally {
    if (before === undefined) delete process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
    else process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = before;
    await bed.release(booked.run);
  }
});

test('S12 batches: the tool that opens a compile takes the batches from the Hub\'s record of the plan run', { skip, timeout: 300_000 }, async () => {
  const booked = await bed.book();
  const opened = await bed.openByTool({ cases: standardCases(autoids(CASES)), booking: booked.run });
  assert.equal(opened.code, 0, opened.stdout + opened.stderr);
  const record = opened.record as unknown as { plan_run: string; items: number; batches: Batch[] };
  assert.equal(record.items, CASES);
  assert.deepEqual(record.batches.map((b) => [b.batch, b.cases.length]), [[1, DISPATCH.batch_items], [2, 2]]);
  assert.deepEqual(record.batches, (await bed.runRecord(record.plan_run) as { groups: Array<{ batches: Batch[] }> }).groups[0].batches);
});

test('S12 batches: a mind map of more cases than a batch holds is judged and verified a batch at a time, each in runs of its own, and each batch is delivered in the workbook that ran', { skip, timeout: 900_000 }, async () => {
  const booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases(autoids(CASES)), booking: booked.run });
  assert.ok(compile.recomposition, 'the recomposition of the whole mind map was accepted');
  const { folder, batches } = await folderOf(compile, booked.run);
  assert.deepEqual(batches.map((b) => b.cases.length), [DISPATCH.batch_items, 2]);

  const merged: Merged[] = [];
  for (const batch of batches) {
    // The second batch is merged after the first has been verified: its plans go to a plan run of its own, not to the one the first merge run follows.
    const one = await merge(folder, batch);
    merged.push(one);
    assert.deepEqual((await returnsOf(folder, one)).verdicts, { pass: batch.cases.length });
  }
  assert.equal(new Set([compile.planRun, ...merged.flatMap((one) => [one.planRun, one.mergeRun])]).size, 5, 'the compile, and for each batch a plan run and a merge run: ' + JSON.stringify(merged));

  const delivery = await bed.deliver(compile, merged.map((one) => one.mergeRun));
  assert.equal(delivery.code, 0, delivery.stderr + JSON.stringify(delivery.out));
  assert.deepEqual(delivery.summary?.totals, { cases: CASES, accepted: CASES, failed: 0, unsettled: 0, unrun: 0 });
  assert.deepEqual(delivery.files.filter((name) => name.endsWith('.xlsx')).sort(), ['case-1.xlsx', 'case.xlsx']);
  const volume = delivery.summary?.pass_volume as { items: string[]; workbooks: Array<{ file: string; run: string; sha256: string; items: string[] }> };
  const digest = async (file: string): Promise<string> => createHash('sha256').update(await readFile(file)).digest('hex');
  assert.deepEqual([volume.items.length, volume.workbooks.map((one) => one.file)], [CASES, ['case.xlsx', 'case-1.xlsx']]);
  for (const one of merged) {
    const ran = volume.workbooks.find((v) => v.run === one.mergeRun)!;
    assert.deepEqual([...ran.items].sort(), [...batches[one.batch - 1].cases].sort());
    assert.equal(ran.sha256, await digest(join(folder, one.batch === 1 ? 'merge-1' : 'merge-1-b' + one.batch, 'case.xlsx')), 'the bytes that ran');
    assert.equal(ran.sha256, await digest(join(delivery.dir, ran.file)), 'and are delivered');
  }
  assert.ok(delivery.report?.includes(`case.xlsx、case-1.xlsx：通过的 ${CASES} 条用例分在 ${merged.length} 份里，每一份各执行一次，就是执行通过的文件。`), String(delivery.report));
});

test('S12 batches: a batch whose Excel did not pass as a whole delivers none of its cases, and the batch that passed is delivered as it ran', { skip, timeout: 900_000 }, async () => {
  const booked = await bed.book();
  const cases = standardCases(autoids(CASES));
  const compile = await bed.startCompile({ cases, booking: booked.run });
  const { folder, batches } = await folderOf(compile, booked.run);
  const [failing, beside] = batches[1].cases;
  const SAID = 'synthetic interval was not applied on pool-a';
  bed.gateway.behaviour.verdict.set(failing, 'bad');
  bed.gateway.behaviour.log.set(failing, SAID);

  const merged: Merged[] = [];
  for (const batch of batches) {
    const one = await merge(folder, batch);
    merged.push(one);
    assert.deepEqual((await returnsOf(folder, one)).verdicts, batch.batch === 1 ? { pass: DISPATCH.batch_items } : { fail: 1, pass: 1 });
  }

  const delivery = await bed.deliver(compile, merged.map((one) => one.mergeRun), {
    [failing]: { round: 1, judged: '模型的判断：自动化用例没有让间隔生效', cause: '间隔没有生效', remedy: '由编写模型改写自动化用例后重新上机', evidence: SAID, attribution: 'producer_error' },
    [beside]: { round: 1, judged: '无结论：这一条在这次上机验证里通过，同一份 Excel 里另一条没有通过', remedy: '由编写模型改写没有通过的那一条后，两条一起重新上机', evidence: 'check ' + beside + ' done' },
  });
  assert.deepEqual(delivery.summary?.totals, { cases: CASES, accepted: DISPATCH.batch_items, failed: 1, unsettled: 1, unrun: 0 }, delivery.stderr + JSON.stringify(delivery.out).slice(0, 600));
  assert.ok(delivery.files.includes('case.xlsx') && delivery.files.includes('unsuccessful_cases.xlsx'), delivery.files.join(' '));
  // The Excel delivered is the first batch's own, the bytes that ran on the devices.
  assert.match(delivery.report ?? '', new RegExp('case\\.xlsx：' + DISPATCH.batch_items + ' 条在同一次测试执行里全部通过，就是执行通过的文件'));
  const statusOf = (autoid: string) => delivery.summary?.cases.find((one) => one.autoid === autoid)?.status;
  assert.deepEqual([statusOf(batches[0].cases[0]), statusOf(failing), statusOf(beside)], ['accepted', 'failed', 'unsettled']);
});
