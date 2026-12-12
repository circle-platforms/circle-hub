// The workflow drives the staged tools against a real scratch Hub. Only the model and the device gateway are scripted.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, GOOD_EXPECTED, GOOD_STEP, autoids, closeCompileBed, mindmapOf, openCompileBed, standardCases } from './support/compile.ts';
import { goodData } from '../../packs/workflow/case-compile/functions/test-support.ts';
import { attachRecompositionFields } from '../../packs/workflow/case-compile/testing/recompose-hub-helper.ts';
import type { PipelineState } from '../../packs/workflow/case-compile/tools/pipeline.ts';
import type { Schedule } from '../../packs/workflow/case-compile/functions/compile-schedule.ts';

test('S12 两份独立范围的第一份先交付，第二份提交后断开，再启动只读回传，验收原件逐份保留', { skip: COMPILE_SKIP, timeout: 600_000 }, async t => {
  const bed = await openCompileBed();
  t.after(closeCompileBed);
  const ids = autoids(3), cases = standardCases(ids), booking = (await bed.book()).run;
  const subject = await (await bed.connect(bed.member)).upload(mindmapOf(cases), 'synthetic.json');
  const folder = join(bed.scratch, 'scopes');
  await mkdir(folder);
  await symlink(resolve('packs/skill/mindmap-format'), join(bed.scratch, 'mindmap-format'));
  await writeFile(join(folder, 'scope.md'), '# 使用者原话，由主会话记录\n\n整份脑图。\n');
  const json = async (path: string) => JSON.parse(await readFile(join(folder, path), 'utf8'));
  const write = async (path: string, value: unknown) => {
    await mkdir(join(folder, dirname(path)), { recursive: true });
    await writeFile(join(folder, path), JSON.stringify(value));
  };
  let stateFile = '', interrupt = true;
  const execute = async (command: string) => {
    const line = command.split('\n')[0].split(' <<')[0];
    const words = [...line.matchAll(/'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2]);
    const [node, path, ...args] = words;
    assert.equal(node, 'node');
    const tool = /^\/(case-compile|recompose)\/tools\/([a-z-]+\.ts)$/.exec(path);
    assert.ok(tool, path);
    if (tool[2] === 'pipeline.ts' && args[0] === 'resume') stateFile = args[args.indexOf('--state') + 1];
    if (tool[2] === 'download-returns.ts' && interrupt && stateFile.startsWith('compile-scopes/')) {
      interrupt = false;
      return { code: 70, output: '' };
    }
    const ran = await bed.inFolder(folder, tool[1] === 'recompose' ? '../../recompose/tools/' + tool[2] : tool[2], args, bed.member);
    return { code: ran.code, output: ran.stderr + ran.stdout };
  };
  let outage = true, siblingCalls = 0;
  const agent = async (_text: string, options: { agentType: string; label: string }) => {
    if (options.label === '重组 00' && outage) { outage = false; return null; }
    if (options.label === '重组 01') siblingCalls++;
    const state: PipelineState = await json(stateFile);
    const c = state.cases.find(row => row.k === options.label.split(' ')[1])!;
    if (options.agentType === 'case-compile:compile-recomposer') {
      const item = await json(join(state.recompose_dir, 'items', c.recompose.index + '.json'));
      await write(join(state.records_dir, c.recompose.index + '.json'), { item: item.id, method: { kind: 'declared', text: '配置健康检查命令后核对预期输出', sources: [item.fields.atoms[0].reference], basis: '作者步骤已给出可执行命令和预期输出' } });
    } else if (options.agentType === 'case-compile:compile-writer') {
      const spec = cases.find(row => row.autoid === c.autoid)!, item = await json(join(state.plan_dir, 'items', c.plan.index + '.json'));
      const late = await json(join(state.plan_dir, 'late.json'));
      const proof = late.items.find((row: { id: string }) => row.id === item.id).late.recomposition;
      const data: ReturnType<typeof goodData> & { fidelity?: unknown } = goodData();
      data.steps[0].args = [GOOD_STEP];
      data.steps.push({ object: 'widget-seat', method: 'configure', args: ['no ' + GOOD_STEP.split(' ').slice(0, -1).join(' ')], keywords: {}, cleanup: true });
      data.expects[0].text = GOOD_EXPECTED;
      data.expects[0].quote = { reference: subject + '/kityminder@1/n/expected-' + spec.key, text: GOOD_EXPECTED };
      attachRecompositionFields({ ...item, fields: { ...item.fields, recomposition: proof } }, proof.receipt, data);
      const { fidelity: _audit, ...plan } = data;
      plan.recomposition!.record_sha256 = proof.record_sha256;
      await write(join('cases', c.k, 'plan', c.plan.index + '.json'), { item: item.id, handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [data.expects[0].quote], data: plan }] } });
    } else {
      assert.equal(options.agentType, 'case-fidelity:fidelity-auditor');
      const dir = join('cases', c.k, 'audit'), file = (await readdir(join(folder, dir))).find(name => name.endsWith('.brief.json'))!;
      const brief = await json(join(dir, file));
      await write(join(dir, file.replace('.brief.json', '.verdict.json')), {
        steps: brief.author_steps.map((step: { n: string }) => ({ n: step.n, verdict: 'preserved', step_indices: [1], rationale: '合成审计：第一步设置了作者要求的间隔' })),
        disclosure: '合成审计，核对了作者步骤。',
      });
    }
    return 'done';
  };
  const source = await readFile(join(bed.scratch, 'case-compile/workflows/compile-flow.js'), 'utf8');
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;
  const flow = new AsyncFunction('agent', 'execute', 'args', 'log', 'phase', source.replace(/^export const meta = /, 'const meta = '));
  const args = { skill: '/case-compile', subject, booking, booking_acquired: true, product: bed.product.names[0], build: bed.site.RELEASED, judge: 'model', model: 'synthetic-scripted-model', max_items: 2 };
  const launch = () => flow(agent, execute, args, () => {}, () => {});
  const lost = await launch();
  assert.equal(lost.status, 'stopped');
  assert.equal(bed.gateway.submissions.length, 0);
  const interrupted: PipelineState = await json(stateFile);
  assert.equal(interrupted.cases[0].stage, 'recomposing');
  assert.equal(interrupted.cases[1].record_accepted, true, 'a concurrent completed assignment must survive an unrelated model outage');
  const first = await launch();
  assert.equal(siblingCalls, 1, 'resume must not repeat the completed sibling');
  assert.equal(first.status, 'stopped', JSON.stringify(first).slice(0, 600));
  assert.equal(first.completed_scopes, 1, first.reason);
  const partial: Schedule = await json(first.partial_delivery);
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.scopes.map(row => row.cases), [ids.slice(0, 2), ids.slice(2)]);
  assert.equal(partial.scopes[1].delivery, undefined);
  assert.ok((await bed.held()).length);
  const done = await launch();
  assert.equal(done.status, 'done', done.reason);
  assert.deepEqual(done.totals, { cases: 3, accepted: 3, failed: 0, unrun: 0, unsettled: 0 });
  const index: Schedule = await json(first.partial_delivery);
  assert.equal(index.complete, true);
  assert.deepEqual(index.scopes[0], partial.scopes[0]);
  assert.notEqual(index.scopes[0].plan_run, index.scopes[1].plan_run);
  assert.notEqual(index.scopes[0].recompose_run, index.scopes[1].recompose_run);
  assert.deepEqual(bed.gateway.submissions.map(s => s.ids), [ids.slice(0, 2), ids.slice(2)]);
  for (const [i, row] of index.scopes.entries()) {
    const receipt = await readFile(join(folder, row.delivery!, 'delivery.json'));
    assert.equal(createHash('sha256').update(receipt).digest('hex'), row.sha256);
    const volume = JSON.parse(receipt.toString()).pass_volume;
    assert.equal(volume.sha256, bed.gateway.submissions[i].digest);
    assert.deepEqual(await readFile(join(folder, row.delivery!, volume.file)), bed.gateway.submissions[i].payload);
  }
  assert.deepEqual(await bed.held(), []);
  const position = () => bed.inFolder(folder, 'pipeline.ts', ['position', '--state', 'pipeline.json', '--open', 'open-compile.json']);
  assert.deepEqual(JSON.parse((await position()).stdout).schedule.summary.totals, done.totals);
  const inspect = (as: typeof bed.member) => bed.inFolder(folder, 'pipeline.ts', ['inputs','--state','pipeline.json','--open','open-compile.json','--hub','%HUB_URL%'], as);
  const owner = await inspect(bed.member);
  assert.equal(owner.code, 0, owner.stderr);
  assert.notEqual((await inspect(bed.other)).code, 0);
  const file = join(folder, index.scopes[0].delivery!, 'case.xlsx');
  await writeFile(file, 'tampered');
  assert.notEqual((await position()).code, 0, 'a changed delivered workbook no longer proves a pass');
  assert.equal(bed.gateway.submissions.length, 2);
});
