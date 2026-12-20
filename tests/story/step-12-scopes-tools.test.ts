// Story step 12, the tools of a compile cut into scopes: open-compile.ts --schedule and pipeline.ts as a member's client runs them against the story's Hub,
// without the workflow script (the whole flow with scopes is step-12-scopes.test.ts). The first open reads the mind map through the installed reader, cuts the
// selection into as many cases to a scope as Circle runs subagents at once and opens the first scope; the open of the next scope takes everything else from
// the first record and the index, follows the first plan run for its knowledge and reads the frozen mind map, and its cases are keyed by their place in the selection.
//
// Run: TZ=UTC node --test tests/story/step-12-scopes-tools.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, mindmapOf, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';

const skip = COMPILE_SKIP;

test('S12 编译范围的工具：首次创建运行读脑图、按 Circle 同时运行的子代理数切成编译范围；下一个编译范围从首个记录和索引取一切，跟着首个脚本编写运行的知识，读冻结的脑图，用例的序号接着往下排', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(5), cases = standardCases(ids);
  const folder = mkdtempSync(join(bed.scratch, 'scopes-'));
  // the card of the user's words, which the main session keeps: no task file is written without it
  writeFileSync(join(folder, 'scope.md'), '# 使用者原话，由主会话记录\n\n把这份合成脑图的全部用例编成自动化用例并上机验证。\n');
  // the member's machine has the skills side by side: the reader is the mindmap-format skill beside the compile skill
  if (!existsSync(join(bed.scratch, 'mindmap-format'))) cpSync(join(import.meta.dirname, '..', '..', 'packs', 'skill', 'mindmap-format'), join(bed.scratch, 'mindmap-format'), { recursive: true });
  const subject = await (await bed.connect(bed.member)).upload(mindmapOf(cases), 'synthetic-cases.json');
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false, '预订：' + booked.answer.text);
  const hub = bed.world.hub.mcpUrl;
  // the Hub of the story answers in this process: a command is waited for without stopping it
  const tool = (skill: string, name: string, args: string[], agents = '2') => new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(process.execPath, [join(bed.scratch, skill, 'tools', name), ...args], { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, TZ: 'UTC', CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS: agents } });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => done({ code, out }));
    child.stdin.end(bed.member.token + '\n');
  });
  try {
    const open = (out: string) => tool('case-compile', 'open-compile.ts', ['--hub', hub, '--subject', subject, '--product', bed.product.names[0]!, '--build', bed.site.RELEASED, '--booking', booked.run, '--booking-acquired', 'yes', '--judge', 'model', '--out', out, '--schedule', 'open-compile.json']);

    // the first open: five cases at two to a scope are three scopes, and the first is opened
    const first = await open('open-compile.json');
    assert.equal(first.code, 0, first.out);
    const record = json(join(folder, 'open-compile.json')), index = json(join(folder, 'compile-scopes', 'index.json'));
    assert.deepEqual(index.scopes.map((one: { cases: string[] }) => one.cases), [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]);
    assert.deepEqual([record.scope.cases, record.selection.cases, index.first, index.booking, record.source, index.source], [ids.slice(0, 2), ids, record.plan_run, booked.run, index.source, record.source]);
    assert.match(index.source, /^src:[0-9a-f]{64}$/);
    assert.equal(record.items, 2, 'the Hub opened the first scope with its two cases');
    // the same call again does not write over the compile
    assert.notEqual((await open('open-compile.json')).code, 0);
    assert.ok(!existsSync(join(folder, 'compile-scopes', '2')), 'nothing of the second scope yet');

    // the first scope ends with every case left out: finish-scope records it, and the second scope is the one that is next
    writeFileSync(join(folder, 'pipeline.json'), JSON.stringify({ plan_run: record.plan_run, recompose_run: record.recompose_run, cases: ids.slice(0, 2).map((autoid) => ({ autoid, stage: 'excluded', excluded: '合成原因' })) }));
    const done = await tool('case-compile', 'pipeline.ts', ['finish-scope', '--state', 'pipeline.json', '--open', 'open-compile.json']);
    assert.deepEqual([done.code, JSON.parse(done.out.trim().split('\n').at(-1)!)], [0, { complete: false }], done.out);
    const position = async () => JSON.parse((await tool('case-compile', 'pipeline.ts', ['position', '--state', 'pipeline.json', '--open', 'open-compile.json'])).out.trim().split('\n').at(-1)!);
    const where = await position();
    assert.deepEqual([where.schedule.number, where.schedule.total, where.schedule.open, where.opened.exists], [2, 3, join('compile-scopes', '2', 'open-compile.json'), false]);

    // the open of the second scope: the same booking, build and documents, the frozen mind map, the first plan run for its knowledge
    const second = await open(where.schedule.open);
    assert.equal(second.code, 0, second.out);
    const later = json(join(folder, where.schedule.open));
    assert.deepEqual([later.scope.cases, later.scope_offset, later.source, later.booking, later.build, later.subject, later.contract, later.profile, later.items], [ids.slice(2, 4), 2, index.source, record.booking, record.build, record.subject, record.contract, record.profile, 2]);
    assert.notEqual(later.plan_run, record.plan_run);
    // what the Hub holds of the two runs: the cases of the scope, the frozen mind map, and the root of the first plan run
    const held = async (run: string) => { const out = join(folder, 'held-' + run); mkdirSync(out); const got = await tool('case-compile', 'download-run.ts', ['--hub', hub, '--run', run, '--out', out]); assert.equal(got.code, 0, got.out); return json(join(out, 'run.json')); };
    const [heldPlan, firstPlan] = [await held(later.plan_run), await held(record.plan_run)];
    assert.deepEqual(heldPlan.parameters.scope.cases, ids.slice(2, 4));
    assert.ok(JSON.stringify(heldPlan.sources).includes(index.source), 'the run reads the frozen mind map');
    assert.equal(heldPlan.root, firstPlan.root, 'one tree: the later scope locked the root the first plan run locked');

    // the pipeline of the second scope: its cases are keyed by their place in the selection, and its files are in its own folder
    const recomposeDir = join('compile-scopes', '2', 'recompose-run'), planDir = join('compile-scopes', '2', 'plan-run');
    assert.equal((await tool('recompose', 'download-run.ts', ['--hub', hub, '--run', later.recompose_run, '--out', recomposeDir])).code, 0);
    assert.equal((await tool('case-compile', 'download-run.ts', ['--hub', hub, '--run', later.plan_run, '--out', planDir])).code, 0);
    const init = await tool('case-compile', 'pipeline.ts', ['init', '--recompose-run', recomposeDir, '--plan-run', planDir, '--open', where.schedule.open, '--model', 'synthetic-model', '--state', where.schedule.state]);
    assert.equal(init.code, 0, init.out);
    const state = json(join(folder, where.schedule.state));
    assert.deepEqual([state.cases.map((one: { k: string }) => one.k), state.cases.map((one: { autoid: string }) => one.autoid), state.records_dir], [['02', '03'], ids.slice(2, 4), join('compile-scopes', '2', 'records')]);
    const now = await position();
    assert.deepEqual([now.schedule.number, now.state.counts.cases, now.state.delivery.dir], [2, 2, join('compile-scopes', '2', 'delivery-1')], '第二个编译范围的位置：它自己的两条用例，交付目录编在它自己的文件夹里');
    assert.deepEqual(['02-1.md', '03-1.md'].map((name) => existsSync(join(folder, 'tasks', 'recompose', name))), [true, true], '任务书按用例在所选用例里的位置编号');

    // what a launch asks the Hub: the runs of the scope that is next and of the first scope, and nothing of them has changed
    const inputs = JSON.parse((await tool('case-compile', 'pipeline.ts', ['inputs', '--state', 'pipeline.json', '--open', 'open-compile.json', '--hub', hub])).out.trim().split('\n').at(-1)!);
    assert.deepEqual([inputs.schema, inputs.changed], ['compile-inputs@1', []], JSON.stringify(inputs));
    // a stop is about the scope that is next: its jobs and its booking are that scope's
    const stop = await tool('case-compile', 'pipeline.ts', ['stop', '--state', 'pipeline.json', '--open', 'open-compile.json', '--hub', hub, '--keep-booking', 'yes']);
    const stopped = JSON.parse(stop.out.trim().split('\n').at(-1)!);
    assert.deepEqual([stop.code, stopped.schema, stopped.active_remote_jobs, stopped.booking.run, stopped.booking.state], [0, 'compile-stop@1', [], booked.run, 'kept'], stop.out);
    assert.ok(existsSync(join(folder, 'compile-scopes', '2', 'compile-checkpoint.json')), 'what the stop recorded is in the checkpoint of the scope');

    // a set-aside takes the scopes along
    const aside = JSON.parse((await tool('case-compile', 'pipeline.ts', ['set-aside', '--state', 'pipeline.json', '--open', 'open-compile.json'])).out.trim().split('\n').at(-1)!);
    assert.deepEqual([aside.into, existsSync(join(folder, 'compile-scopes')), existsSync(join(folder, aside.into, 'compile-scopes', '2', 'open-compile.json'))], ['previous-compile-1', false, true]);
  } finally { await bed.release(booked.run); }
});
