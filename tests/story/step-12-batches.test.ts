// One plan run, several workbooks. The same small dispatch limit is published to the scratch Hub and used by the member's tools.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from './support/compile.ts';
import type { PipelineState, Step } from '../../packs/workflow/case-compile/tools/pipeline.ts';

let bed: CompileBed;
const T = { skip: COMPILE_SKIP, timeout: 300_000 };
before(async () => { if (!COMPILE_SKIP) bed = await openCompileBed({ batchSize: 2 }); }, { timeout: 300_000 });
after(closeCompileBed);

test('S12 已结束的重组记录一起提交，未结束的不交，重启只补交已结束的记录', T, async () => {
  const booked = await bed.book();
  try {
    const opened = await bed.openByTool({ cases: standardCases(autoids(5)), booking: booked.run });
    assert.equal(opened.code, 0, opened.stderr);
    const dir = opened.folder, run = String(opened.record?.recompose_run);
    const hub = ['--hub', '%HUB_URL%'];
    const command = async (tool: string, argv: string[]) => {
      const ran = await bed.inFolder(dir, tool, argv, bed.member);
      assert.equal(ran.code, 0, ran.stderr);
      return JSON.parse(ran.stdout);
    };
    await writeFile(join(dir, 'scope.md'), '# 使用者原话\n\n整份脑图。\n');
    for (const [name, id] of [['recompose-run', run], ['plan-run', String(opened.record?.plan_run)]]) {
      await command('download-run.ts', [...hub, '--run', id, '--out', name]);
    }
    const where = ['--state', 'pipeline.json'];
    await command('pipeline.ts', ['init', ...where, '--recompose-run', 'recompose-run', '--plan-run', 'plan-run', '--open', 'open-compile.json', '--model', 'synthetic-scripted-model']);
    const state = JSON.parse(await readFile(join(dir, 'pipeline.json'), 'utf8')) as PipelineState;
    await mkdir(join(dir, 'records'), { recursive: true });
    const snapshots: string[] = [];
    for (const c of state.cases) {
      const file = c.recompose.index + '.json';
      const item = JSON.parse(await readFile(join(dir, 'recompose-run', 'items', file), 'utf8'));
      const content = JSON.stringify({ item: c.recompose.item, method: { kind: 'declared', text: '配置健康检查命令后核对预期输出', sources: [item.fields.atoms[0].reference], basis: '作者步骤已给出可执行命令和预期输出' } });
      snapshots.push(content);
      await writeFile(join(dir, 'records', file), content);
    }
    const submitted = async () => (await bed.world.hub.records.store.find({ key: 'runs.submission.run', value: run, kind: 'submission' })).items;
    const finish = (n: number, defer = false): Promise<Step> => command('pipeline.ts', ['next', ...where, ...hub, '--finished', '重组 ' + state.cases[n].k, ...(defer ? ['--defer', 'yes'] : [])]);
    assert.deepEqual((await finish(0, true)).actions, []);
    assert.equal((await submitted()).length, 0);
    const firstFile = state.cases[0].recompose.index + '.json';
    await writeFile(join(dir, 'records', firstFile), '{}');
    const together = await finish(1);
    assert.deepEqual(together.actions.map(a => a.label), ['编写 00', '编写 01']);
    assert.equal((await submitted()).length, 1);
    assert.equal(await readFile(join(dir, 'records-accepted', firstFile), 'utf8'), snapshots[0]);
    assert.deepEqual((await finish(2, true)).actions, []);
    const resume = (): Promise<Step> => command('pipeline.ts', ['resume', ...where, ...hub]);
    assert.deepEqual((await resume()).actions.map(a => a.label), ['编写 00', '编写 01', '编写 02', '重组 03', '重组 04']);
    await resume();
    assert.equal((await submitted()).length, 2);
    assert.deepEqual((await finish(3, true)).actions, []);
    const lastFile = join(dir, 'records', state.cases[4].recompose.index + '.json');
    await writeFile(lastFile, snapshots[3]);
    assert.deepEqual((await finish(4)).actions.map(a => a.label).sort(), ['编写 03', '重组 04'].sort());
    await writeFile(lastFile, snapshots[4]);
    assert.deepEqual((await finish(4)).actions.map(a => a.label), ['编写 04']);
    const counts = (await submitted()).map(s => (s.body as { items: Array<{ slots: { record: unknown[] } }> }).items.map(item => item.slots.record.length));
    assert.deepEqual(counts, [[1, 1, 0, 0, 0], [1, 1, 1, 0, 0], [1, 1, 1, 1, 0], [1, 1, 1, 1, 1]]);
  } finally {
    await bed.release(booked.run);
  }
});

test('S09-7 续 开编译给出的批次服从已发布的派发上限', T, async () => {
  const ids = autoids(3);
  const booked = await bed.book();
  try {
    const opened = await bed.openByTool({ cases: standardCases(ids), booking: booked.run });
    assert.equal(opened.code, 0, opened.stderr);
    assert.deepEqual(opened.record?.batches?.map(row => row.cases), [ids.slice(0, 2), ids.slice(2)]);
  } finally {
    await bed.release(booked.run);
  }
});

test('S09-7 续 同一份计划分三批上机，每条只发一次，交付的每份工作簿与实际发出的字节相同', T, async () => {
  const ids = autoids(5);
  const booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases(ids), booking: booked.run });
  assert.ok(compile.planRun, JSON.stringify(compile.started.errors));
  const jobs = await bed.verifyBatches(compile);
  const expected = [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)];
  const sent = bed.gateway.submissions;
  assert.deepEqual(sent.map(batch => batch.ids), expected);
  assert.deepEqual(jobs.map(job => job.items), expected);
  for (const job of jobs) {
    assert.equal(job.plan_run, compile.planRun);
    assert.deepEqual(job.rows?.map(row => [row.item, row.verdict]), job.items.map(id => [id, 'pass']));
  }
  const delivery = await bed.deliver(compile, jobs.map(job => job.verification_run));
  assert.equal(delivery.code, 0, delivery.stderr);
  assert.equal(delivery.summary?.incomplete, false);
  assert.deepEqual(delivery.summary.cases.map(row => [row.autoid, row.status]), ids.map(id => [id, 'accepted']));
  assert.deepEqual(delivery.summary.dispatches, jobs.map((job, index) => ({
    run: job.verification_run, job: job.job, plan_run: compile.planRun, sha256: sent[index].digest, items: job.items,
  })));
  const workbooks = await Promise.all(delivery.files.filter(name => name.endsWith('.xlsx')).map(name => readFile(join(delivery.dir, name))));
  assert.equal(workbooks.length, sent.length);
  for (const batch of sent) assert.ok(workbooks.some(bytes => bytes.equals(batch.payload)), batch.digest);
  assert.deepEqual(await bed.held(), []);
});
