// The last step of a compile of more than one batch in workflows/compile-flow.js: every case has passed, and all of them run in one workbook, which is delivered (functions/whole-run.ts).
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { autoidOf, LOG_LINE, makeWorld, startArgs, UNJUDGED, WHOLE_RECOMPOSE_RUN, type Options, type Out } from '../testing/flow-bench.ts';
import { commandOf } from '../testing/step-names.ts';
import type { ToolRun } from '../tools/pipeline.ts';
import { kindLine } from '../functions/failure.ts';
import { SYSEXITS } from '../functions/sysexits.ts';
import type { WholeRun } from '../functions/whole-run.ts';

type World = Awaited<ReturnType<typeof makeWorld>>;
interface Row { k: string; stage: string; excluded?: string; passed_in?: string; part?: number; device_rounds?: number; ready_sha256?: string }
const state = () => JSON.parse(readFileSync('pipeline.json', 'utf8')) as { whole?: WholeRun; whole_aside?: string[]; volume?: { n: number; result?: string }; recompose_run: string; plan_run: string; plan_history: unknown[]; cases: Row[] };
const numbersOf = (autoids: readonly string[]): string => autoids.map((autoid) => String(Number(autoid.slice(-4)) - 1000)).join('');
/** The cases of each workbook that went to the devices, in the order of time. */
const workbooks = (w: World): string[] => [...w.merges.values()].map((merge) => numbersOf(merge.cases));
const calls = (w: World, tool: string): string[] => w.pipelineCalls.filter((call) => call.includes('/' + tool + ' '));
const startsOf = (w: World, name: string): string[] => w.started.filter((label) => label.startsWith(name));
/** What people are told that the devices are at work on, one after the other. */
const waitedFor = (w: World): string[] => [...new Set(w.labels.filter((_, n) => commandOf(w.commands[n]!) === 'download-returns.ts'))].map((name) => name.replace('正在等设备执行', ''));
/** Four cases in two batches, whose workbooks fit into one. */
const world = (options: Options = {}) => makeWorld({ cases: 4, batchSize: 2, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), ...options });
/** The case fails in these runs, and every other passes in every one. */
const failsIn = (n: number, ...runs: number[]): Options['verdict'] => (run, autoid) => (runs.includes(run) && autoid === autoidOf(n) ? 'fail' : 'pass');
const finding = (attribution: string) => ({ judged: '未通过', cause: '合成', root_cause: '合成的原因。', remedy: '合成', evidence: LOG_LINE, attribution });
const plan = (k: string): string => readFileSync(join('cases', k, 'ready', k + '.json'), 'utf8');

test('when every case has passed, all cases run in one workbook on the records of all batches, and that run is delivered', async () => {
  const w = await world(), done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  const { whole, recompose_run, cases } = state();
  assert.deepEqual([workbooks(w), whole?.n, whole?.result, recompose_run], [['01', '23', '0123'], 1, undefined, WHOLE_RECOMPOSE_RUN]);
  // One recomposition run has the records of both batches, and one plan run was opened on it, which the Hub is asked to put into one batch.
  assert.equal(calls(w, 'submit-records.ts').filter((call) => call.includes(WHOLE_RECOMPOSE_RUN)).length, 1);
  assert.deepEqual(calls(w, 'open-compile.ts').map((call) => [call.includes('--recompose-run ' + WHOLE_RECOMPOSE_RUN), call.includes('--whole ')]), [[true, true]]);
  assert.deepEqual([w.delivered.length, cases.map((c) => c.stage)], [1, ['ready', 'ready', 'ready', 'ready']]);
  assert.ok(w.logs.some((line) => line.startsWith('第 1 次把全部用例合在一起执行：4 条用例合成 1 份 Excel。')), w.logs.join('\n'));
  assert.deepEqual(waitedFor(w), ['第 1 份', '第 2 份', '全部用例']);
});

test('no batch runs as a whole before the run of all cases: that comes as soon as each case has passed, in whatever runs', async () => {
  const w = await world({ cases: 5, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) || run === 2 && autoid === autoidOf(2) || run < 8 && autoid === autoidOf(4) ? 'fail' : 'pass') });
  assert.equal((await w.run(startArgs())).status, 'done');
  // Case 4 fails three times and is out.
  assert.ok(w.logs.some((line) => line.includes('4 条用例都已经通过，1 条不再执行（用例 ' + autoidOf(4) + ' 合成用例 04）')), w.logs.join('\n'));
  assert.deepEqual([workbooks(w), state().cases.map((c) => c.stage)], [['01', '23', '4', '1', '2', '4', '4', '0123'], ['ready', 'ready', 'ready', 'ready', 'excluded']]);
});

test('where the whole is given up each batch runs as a whole, unless it has passed so, and the batches are delivered', async () => {
  // Case 1 fails in the first round, and case 3 whenever all of them run together.
  const w = await world({ verdict: (run, autoid, _plan, merge) => (run === 1 && autoid === autoidOf(1) || autoid === autoidOf(3) && w.merges.get(merge)!.cases.length === 4 ? 'fail' : 'pass') });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, volume, cases } = state();
  assert.deepEqual([workbooks(w), whole!.result, volume], [['01', '23', '1', '0123', '0123', '0123', '01'], 'failed', { n: 1 }]);
  assert.ok(w.logs.some((line) => line.includes('；不再合在一起执行，各份分开执行，通过后交付')), w.logs.join('\n'));
  assert.deepEqual(cases.map((c) => [c.stage, c.passed_in]), [['ready', undefined], ['ready', undefined], ['ready', 'returns-1-b2'], ['ready', 'returns-1-b2']]);
  assert.deepEqual(state().whole_aside, [...w.merges.keys()].slice(3, 6));
});

test('a batch that no other goes with runs as a whole beside the workbook of the others, and one that has passed so does not', async () => {
  for (const failing of [true, false]) {
    const w = await world({ cases: 6, whole: (batches) => ({ workbooks: [{ batches: batches.slice(0, 2), seconds: 1200 }, { batches: batches.slice(2), seconds: 600 }], apart: { rows: true } }), verdict: (run, autoid) => (failing && run === 3 && autoid === autoidOf(5) ? 'fail' : 'pass') });
    assert.equal((await w.run(startArgs())).status, 'done');
    assert.deepEqual([workbooks(w), state().whole!.result], [failing ? ['01', '23', '45', '5', '0123', '45'] : ['01', '23', '45', '0123'], undefined]);
  }
});

test('a batch beside the workbook of the others that loses its last case does not end the run of all cases', async () => {
  // Case 4 fails in three rounds and is out, case 5 in two; it fails for the third time in the workbook of its own. Case 1 fails in the first run of the others.
  const w = await world({ cases: 6, whole: (batches) => ({ workbooks: [{ batches: batches.slice(0, 2), seconds: 1200 }, { batches: batches.slice(2), seconds: 600 }], apart: { rows: true } }), verdict: (run, autoid) => (autoid === autoidOf(4) || autoid === autoidOf(5) && run !== 5 || run === 6 && autoid === autoidOf(1) ? 'fail' : 'pass') });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), state().whole!.n, state().whole!.result], [['01', '23', '45', '45', '45', '0123', '5', '0123'], 2, undefined]);
  assert.deepEqual(state().cases.map((c) => c.stage), ['ready', 'ready', 'ready', 'ready', 'excluded', 'excluded']);
});

test('a compile of one batch has run as a whole already and has no further run', async () => {
  const w = await world({ batchSize: 4 });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), state().whole, waitedFor(w)], [['0123'], undefined, ['自动化用例']]);
});

test('a case that fails with all the others is analysed with that fact and written again, and the whole runs again', async () => {
  const prompts: string[] = [], w = await world({ verdict: failsIn(2, 3), attributor: ({ prompt }) => { prompts.push(prompt); return undefined; } });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), prompts.length, startsOf(w, '编写 ').map((label) => numbersOf([label]))], [['01', '23', '0123', '0123'], 1, ['0', '1', '2', '3', '2']]);
  assert.match(prompts[0]!, /4 cases of this compile stood in one workbook in this run\. The same plan passed before in a workbook of 2 cases\. The log of that run: returns-1-b2\/\S+\/log\.txt\./);
  const { whole, volume, cases } = state();
  assert.deepEqual([whole!.n, whole!.result, whole!.missed, whole!.written, volume!.result, cases[2]!.device_rounds], [2, undefined, ['02'], ['02'], undefined, 1]);
});

// Matrix row 606. On 2026-12-25 the 72 cases of a compile had passed in one workbook, and the Hub could not prove it.
test('a run of all cases whose results the Hub cannot prove runs once more with the same plans: nobody analyses a case or writes one again, no round is counted, and the next run is delivered', async () => {
  const w = await world({ unproven: (run) => run === 3 });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, volume, cases } = state();
  assert.deepEqual([workbooks(w), startsOf(w, '失败分析'), startsOf(w, '编写 ').length, w.delivered.length], [['01', '23', '0123', '0123'], [], 4, 1]);
  assert.deepEqual([whole!.n, whole!.result, whole!.missed, whole!.written, volume!.result, cases.map((c) => [c.stage, c.device_rounds])], [2, undefined, [], [], undefined, cases.map(() => ['ready', undefined])]);
  for (const said of ['的测试执行已结束：通过 0 条，没有得出结论 4 条', '正在安排没有得出结论的 4 条用例的下一步']) assert.ok(w.logs.some((line) => line.includes(said)), w.logs.join('\n'));

  // Where it never can, the workbooks are delivered as they had passed, and no case is said to have failed.
  const never = await world({ unproven: (run) => run > 2 });
  assert.equal((await never.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(never), startsOf(never, '失败分析'), startsOf(never, '编写 ').length, state().whole!.result, state().whole!.missed, state().cases.map((c) => c.stage)], [['01', '23', '0123', '0123', '0123'], [], 4, 'failed', [], ['ready', 'ready', 'ready', 'ready']]);
  assert.ok(never.logs.some((line) => line.includes('第 3 次把全部用例合在一起执行，4 条没有得出结论；不再合在一起执行，')), never.logs.join('\n'));
});

// The Hub gives no verdict of the batch three times, as in the workbook of all cases.
test('a batch whose results the Hub cannot prove runs again as it is, without an analysis or a round, and after the third time people are told why its cases go no further', async () => {
  const once = await world({ cases: 2, unproven: (run) => run === 1 });
  assert.equal((await once.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(once), startsOf(once, '失败分析'), startsOf(once, '编写 ').length, state().cases.map((c) => [c.stage, c.device_rounds])], [['01', '01'], [], 2, [['ready', undefined], ['ready', undefined]]]);
  const never = await world({ cases: 2, unproven: () => true });
  await never.run(startArgs());
  assert.deepEqual([workbooks(never), startsOf(never, '失败分析'), state().cases.map((c) => c.excluded)], [['01', '01', '01'], [], Array(2).fill('同一份自动化用例 3 次测试执行都没有得出结论，Hub 没能证实最后一次的结果；请管理员检查后再编译这一条')]);
});

test('a plan written for the whole run is not told to have passed before', async () => {
  const prompts: string[] = [], w = await world({ verdict: failsIn(2, 3, 4), attributor: ({ prompt }) => { prompts.push(prompt); return undefined; } });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual(prompts.map((prompt) => /passed before/.test(prompt)), [true, false]);
  assert.match(prompts[1]!, /4 cases of this compile stood in one workbook in this run\.\n/);
});

test('a case whose failure the analysis lays on something that passes goes into the next whole run as it is', async () => {
  const w = await world({ verdict: failsIn(2, 3), attributor: () => finding('transient') });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([workbooks(w), startsOf(w, '编写 ').length, whole!.missed, whole!.written, cases[2]!.device_rounds], [['01', '23', '0123', '0123'], 4, ['02'], [], undefined]);
});

test('when none of three whole runs passes, the workbooks are delivered as they had passed one by one, with the plans that passed in them', async () => {
  let passed = '';
  const w = await world({ verdict: failsIn(2, 3, 4, 5), handedIn: (cases) => { if (cases.length === 4 && passed === '') passed = plan('02'); } });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, volume, cases } = state();
  assert.deepEqual([workbooks(w), whole!.n, whole!.result, whole!.missed, volume!.result], [['01', '23', '0123', '0123', '0123'], 3, 'failed', ['02'], 'passed']);
  assert.deepEqual(cases.map((c) => [c.stage, c.passed_in, c.part]), [['ready', 'returns-1', undefined], ['ready', 'returns-1', undefined], ['ready', 'returns-1-b2', undefined], ['ready', 'returns-1-b2', undefined]]);
  assert.equal(plan('02'), passed);
  assert.deepEqual(state().whole_aside, [...w.merges.keys()].slice(2));
  assert.ok(w.logs.some((line) => line.includes('第 3 次把全部用例合在一起执行，1 条没有通过（用例 ' + autoidOf(2) + ' 合成用例 02）；不再合在一起执行，用各份分开执行时通过的 Excel 交付')), w.logs.join('\n'));
});

test('a case that the user ruled a defect of the device for its failure in a whole run is delivered as it had passed when the whole is given up, and the ruling stays with that run', async () => {
  const w = await world({ verdict: (run, autoid) => (run > 2 && [autoidOf(1), autoidOf(2)].includes(autoid) ? 'fail' : 'pass'), ran: (rows) => { if (rows.length === 4) writeFileSync('scope.md', '# 使用者原话，由主会话记录\n\n整份脑图。\n\n## 用例 ' + autoidOf(2) + '\n\n用户决定（设备缺陷）：合成的决定\n'); } });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([workbooks(w), whole!.result, whole!.missed, whole!.ruled], [['01', '23', '0123', '013', '013'], 'failed', ['01', '02'], { '02': ['合成的决定'] }]);
  assert.deepEqual(cases.map((c) => [c.stage, c.passed_in]), [['ready', 'returns-1'], ['ready', 'returns-1'], ['ready', 'returns-1-b2'], ['ready', 'returns-1-b2']]);
});

test('a case without a round left leaves the whole, and the others run again without it', async () => {
  // It uses two rounds in its batch, and the third in the whole run.
  const w = await world({ verdict: (run, autoid, _plan, merge) => (autoid === autoidOf(2) && (run === 2 || run === 3 || w.merges.get(merge)!.cases.length === 4) ? 'fail' : 'pass') });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([workbooks(w).slice(-2), whole!.n, whole!.result, whole!.missed, cases.map((c) => c.stage)], [['0123', '013'], 2, undefined, ['02'], ['ready', 'ready', 'excluded', 'ready']]);
  assert.match(cases[2]!.excluded!, /第 1 次整份执行没有通过，轮次已经用完/);
});

test('where one workbook of all cases would take longer than a job may, there is no whole run, and the log says so with both times', async () => {
  const w = await world({ whole: (batches) => ({ workbooks: [{ batches, seconds: 4914 }], apart: {} }) });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, plan_history } = state();
  assert.deepEqual([workbooks(w), whole!.result, whole!.why, plan_history ?? []], [['01', '23'], 'none', { kind: 'time', seconds: 4914, limit: 2400 }, []]);
  assert.ok(w.logs.some((line) => line.startsWith('全部用例合在一起要执行约 82 分钟，超过这套测试环境一次执行的时限 40 分钟；用各份分开执行时通过的 Excel 交付。')), w.logs.join('\n'));
  assert.deepEqual([calls(w, 'open-batch.ts').some((call) => call.includes('--whole')), calls(w, 'open-compile.ts')], [false, []]);
});

test('a whole run goes ahead where it is not known how long its workbooks took, and is over when the executor ends it at the time limit', async () => {
  const w = await world({ whole: (batches) => ({ workbooks: [{ batches, seconds: null }], apart: {} }), cutAfter: (run) => (run === 3 ? 2 : undefined), verdict: failsIn(1, 3) });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([workbooks(w), whole!.n, whole!.not_passed, whole!.result, whole!.why, whole!.missed], [['01', '23', '0123'], 1, 1, 'failed', { kind: 'cut', limit: 2400 }, ['01']]);
  assert.deepEqual([cases.map((c) => c.passed_in), startsOf(w, '失败分析')], [['returns-1', 'returns-1', 'returns-1-b2', 'returns-1-b2'], []]);
  assert.ok(w.logs.some((line) => line.includes('全部用例合在一起执行，到了这套测试环境一次执行的时限 40 分钟还没有执行完')), w.logs.join('\n'));
});

test('what one workbook cannot hold runs in as few as can, each as a whole, and one of them that has passed does not run again', async () => {
  const w = await world({ cases: 6, whole: (batches) => ({ workbooks: [{ batches: batches.slice(0, 2), seconds: 1200 }, { batches: batches.slice(2), seconds: 600 }], apart: { rows: true } }), batchSize: 2, verdict: failsIn(1, 4) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), state().whole!.split], [['01', '23', '45', '0123', '0123'], { rows: true }]);
});

test('of two whole workbooks the one that passed stays, and the cases of the one that never does go back to the workbooks they had passed in', async () => {
  const w = await world({ cases: 8, whole: (batches) => ({ workbooks: [{ batches: batches.slice(0, 2), seconds: 1200 }, { batches: batches.slice(2), seconds: 1200 }], apart: { rows: true } }), verdict: failsIn(5, 6, 7, 8) });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([workbooks(w), whole!.result, whole!.passed, whole!.missed], [['01', '23', '45', '67', '0123', '4567', '4567', '4567'], 'failed', 1, ['05']]);
  assert.ok(w.logs.some((line) => line.includes('第 3 次把全部用例合在一起执行，1 条没有通过（用例 ' + autoidOf(5) + ' 合成用例 05）；不再合在一起执行，已经全部通过的 1 份照这样交付，其余用例用各份分开执行时通过的 Excel 交付')), w.logs.join('\n'));
  assert.deepEqual(cases.map((c) => c.part), [5, 5, 5, 5, undefined, undefined, undefined, undefined]);
  // The run of the first of them holds, and the three of the other are set aside.
  assert.deepEqual(state().whole_aside, [...w.merges.keys()].slice(5));
  assert.deepEqual([new Set(cases.slice(0, 4).map((c) => c.passed_in)).size, cases.slice(4).map((c) => c.passed_in)], [1, ['returns-1-b3', 'returns-1-b3', 'returns-1-b4', 'returns-1-b4']]);
});

test('where the Hub does not take the workbook of all cases, the compile delivers what passed: at a refusal of a plan that had passed, of the workbook, and where it gives no judgement', async () => {
  const refusal = (kind: 'plan' | 'merge') => ({ kind, cases: [{ item: 'doc:01', requirement: 'workbook_verified', words: '合成：工作簿和计划不一致' }] });
  for (const options of [
    { refuse: (_n, { cases, stage }) => (cases.length === 4 && stage === 'plan' ? refusal('plan') : undefined) },
    { refuse: (_n, { cases, stage }) => (cases.length === 4 && stage === 'merge' ? refusal('merge') : undefined) },
    { unjudged: ({ cases, stage }) => (cases.length === 4 && stage === 'merge' ? cases : undefined) },
    // No run is opened at all: the Hub refuses the start of the plan run of all cases, or the records of all batches in one recomposition run.
    { gate: (tool, args) => (tool === 'open-compile.ts' && args.includes('--whole') ? { code: SYSEXITS.EX_DATAERR, stdout: '', stderr: '参数无效：合成的拒绝。', turned_down: true } : undefined) },
    { intercept: (tool, words) => (tool === 'open-merge.ts' && words.includes('3') ? { code: SYSEXITS.EX_DATAERR, output: '参数无效：脚本合并运行开不起来：合成的拒绝。\n' + JSON.stringify({ name: 'operations/merge/x', done: true, metadata: {}, error: { code: SYSEXITS.EX_DATAERR, message: '参数无效：脚本合并运行开不起来：合成的拒绝。', turned_down: true } }) } : undefined) },
    { gate: (tool, args) => (tool === 'submit-records.ts' && args.includes(WHOLE_RECOMPOSE_RUN) ? { code: 0, stdout: '合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { rejected: [{ item: 'n/r02', requirements: [{ requirement: 'record', status: 'failed', claims: [{ statement: { text: '合成：引文对不上', verdict: 'fail' } }] }] }] } } }), stderr: '' } : undefined) },
  ] satisfies Options[]) {
    const w = await world(options), done = await w.run(startArgs()), opened = 'gate' in options ? 0 : 1;
    assert.equal(done.status, 'done', String(done.reason ?? ''));
    const { whole, cases } = state(), why = whole!.why as { kind: string; said: string };
    assert.deepEqual([w.deviceRuns.n, whole!.n, whole!.result, why.kind, cases.map((c) => c.stage), cases.map((c) => c.part)], [2, opened, 'none', 'refused', ['ready', 'ready', 'ready', 'ready'], [undefined, undefined, undefined, undefined]]);
    assert.ok(why.said.length > 0 && (options.unjudged === undefined || why.said.includes(UNJUDGED)), why.said);
    assert.ok(w.logs.some((line) => line.includes('全部用例合在一起的 Excel 没有通过检查；用各份分开执行时通过的 Excel 交付')), w.logs.join('\n'));
  }
});

test('a hand-in that the Hub is still judging when one command has waited its time is waited for in the same launch', async () => {
  let asked = 0;
  const w = await world({ intercept: (tool, words) => (tool === 'open-merge.ts' && words.includes('3') && ++asked === 2 ? { code: 0, output: JSON.stringify({ name: 'operations/merge/x', done: false, metadata: { schema: 'open-merge-operation@1', step: 'submit_plan', next_step: 'submit_plan', still_judging: true, poll_interval_seconds: 0 } }) } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), w.logs.filter((line) => line === '正在等 Hub 检查完全部用例').length], [['01', '23', '0123'], 1]);
});

test('a plan written for the whole run that the Hub judges wrong goes back to a writer, as at any merge', async () => {
  for (const kind of ['plan', 'merge'] as const) {
    let refused = 0;
    const w = await world({ verdict: failsIn(2, 3), refuse: (_n, { cases, stage, plans }) => (cases.length === 4 && stage === kind && plans[autoidOf(2)]!.includes('written again 2') && ++refused ? { kind, cases: [{ item: 'doc:02', requirement: 'commands_known', words: '合成：没有这条命令' }] } : undefined) });
    assert.equal((await w.run(startArgs())).status, 'done');
    const { whole } = state();
    assert.deepEqual([refused, startsOf(w, '编写 02').length, workbooks(w).at(-1), whole!.result, w.deviceRuns.n], [1, 3, '0123', undefined, 4], kind);
  }
});

test('a failure that is none of the workbook stops the launch in the last step, and the next one goes on with it: a Hub that does not answer, a booking that is over, records that were not checked to an end', async () => {
  const outage = { code: SYSEXITS.EX_UNAVAILABLE, stdout: '', stderr: '暂时不可用：合成：Hub 不可达。' }, over = { code: SYSEXITS.EX_DATAERR, stdout: '', stderr: '参数无效：合成：预订已经结束。' };
  let left = 0;
  const once = (failure: Out | ToolRun): any => (left-- > 0 ? failure : undefined);
  for (const options of [
    { intercept: (tool, words) => (tool === 'open-merge.ts' && words.includes('3') ? once({ code: outage.code, output: outage.stderr }) : undefined) },
    { intercept: (tool, words) => (tool === 'open-merge.ts' && words.includes('3') ? once({ code: over.code, output: '参数无效：脚本合并运行开不起来：合成：预订已经结束。\n' + JSON.stringify({ name: 'operations/merge/x', done: true, metadata: {}, error: { code: over.code, message: '参数无效：脚本合并运行开不起来：合成：预订已经结束。' } }) }) : undefined) },
    ...[outage, over].map((failure): Options => ({ gate: (tool, args) => (tool === 'open-compile.ts' && args.includes('--whole') ? once(failure) : undefined) })),
    { gate: (tool, args) => (tool === 'open-batch.ts' && args.includes('--whole') ? once(over) : undefined) },
    { gate: (tool, args) => (tool === 'submit-records.ts' && args.includes(WHOLE_RECOMPOSE_RUN) ? once({ code: 0, stdout: '合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { pending: [{ item: 'n/r02', requirements: [{ requirement: 'record', status: 'pending', claims: [] }] }] } } }), stderr: '' }) : undefined) },
  ] satisfies Options[]) {
    left = 1;
    const w = await world(options), first = await w.run(startArgs());
    assert.deepEqual([first.status, state().whole?.result, workbooks(w)], ['stopped', undefined, ['01', '23']], String(first.reason));
    // The next launch was given another booking: the run of all cases is opened under that one where it is not open yet.
    const opened = state().whole !== undefined, booking = 'run_01otherbookingotherbooki', done = await w.run(startArgs({ booking }));
    assert.deepEqual([done.status, workbooks(w), state().whole!.result], ['done', ['01', '23', '0123'], undefined], String(done.reason ?? ''));
    if (!opened) assert.ok(calls(w, 'open-compile.ts').at(-1)!.includes('--booking ' + booking + ' --booking-acquired yes'), calls(w, 'open-compile.ts').at(-1));
  }
});

test('where no writer leaves a new plan for any case of a workbook of all cases, what had passed before is delivered, with another such workbook that passed', async () => {
  const first = await world({ verdict: (_run, _autoid, _plan, merge) => (first.merges.get(merge)!.cases.length === 4 ? 'fail' : 'pass'), writes: (_label, start) => start === 1 });
  // The next launch finds it so, and begins nothing again.
  for (const launch of [1, 2]) {
    assert.equal((await first.run(startArgs())).status, 'done', 'launch ' + launch);
    const { whole, volume, cases } = state();
    assert.deepEqual([workbooks(first), whole!.result, whole!.missed, volume!.result, cases.map((c) => [c.stage, c.passed_in])], [['01', '23', '0123'], 'failed', ['00', '01', '02', '03'], 'passed', [['ready', 'returns-1'], ['ready', 'returns-1'], ['ready', 'returns-1-b2'], ['ready', 'returns-1-b2']]]);
  }
  const two: World = await world({ batchSize: 1, whole: (batches) => ({ workbooks: [{ batches: batches.slice(0, 2), seconds: 1200 }, { batches: batches.slice(2), seconds: 1200 }], apart: { rows: true } }), verdict: (_run, autoid, _plan, merge) => (two.merges.get(merge)!.cases.length === 2 && [autoidOf(2), autoidOf(3)].includes(autoid) ? 'fail' : 'pass'), writes: (_label, start) => start === 1 });
  assert.equal((await two.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([workbooks(two), whole!.result, cases.map((c) => [c.stage, c.part])], [['0', '1', '2', '3', '01', '23'], 'failed', [['ready', 5], ['ready', 5], ['ready', undefined], ['ready', undefined]]]);
});

test('a workbook of all cases that passed only after a case had left it does not stay when the whole is given up: that case had passed before as well, and each is delivered in the workbook it had passed in', async () => {
  const fails = new Map([[5, 1], [6, 5], [8, 6], [9, 4]]), w = await world({ cases: 8, whole: (batches) => ({ workbooks: [{ batches: batches.slice(0, 2), seconds: 1200 }, { batches: batches.slice(2), seconds: 1200 }], apart: { rows: true } }), verdict: (run, autoid) => (fails.has(run) && autoid === autoidOf(fails.get(run)!) ? 'fail' : 'pass'), writes: (_label, start) => start === 1 });
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, whole_aside, cases } = state();
  assert.deepEqual([workbooks(w), whole!.result, whole!.passed, whole!.missed], [['01', '23', '45', '67', '0123', '4567', '023', '467', '47'], 'failed', undefined, ['01', '05', '06', '04']]);
  assert.deepEqual(cases.map((c) => [c.stage, c.part, c.passed_in]), ['returns-1', 'returns-1-b2', 'returns-1-b3', 'returns-1-b4'].flatMap((dir) => [['ready', undefined, dir], ['ready', undefined, dir]]));
  assert.deepEqual(whole_aside, [...w.merges.keys()].slice(4));
});

test('where one workbook does not hold all cases after all, the compile delivers what passed, and a batch that does not go into its own stops it', async () => {
  const full = (batch: string): Options => ({ intercept: (tool, words) => (tool === 'open-merge.ts' && words.includes(batch) ? { code: SYSEXITS.EX_DATAERR, output: '参数无效：合成：一份自动化用例 Excel 放不下。\n' + kindLine({ kind: 'workbook_full', english: 'Synthetic: one workbook cannot hold them.' }) } : undefined) });
  const w = await world(full('3')), done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  const { whole, cases } = state();
  assert.deepEqual([workbooks(w), whole!.result, whole!.why, cases.map((c) => [c.stage, c.part])], [['01', '23'], 'none', { kind: 'rows' }, Array(4).fill(['ready', undefined])]);
  assert.ok(w.logs.some((line) => line.includes('一份 Excel 放不下全部用例；用各份分开执行时通过的 Excel 交付')), w.logs.join('\n'));
  assert.equal((await (await world(full('1'))).run(startArgs())).status, 'stopped');
});

// 25344 on 2026-12-26: the second start gave the one workbook of 138 cases up because the Hub had not sent it, and went on with seven.
test('a workbook of all cases that the Hub does not send says nothing against it: each start hands it in again and stops with the reason, and the one after the reason is over delivers it', async () => {
  let over = false;
  const w = await world({ unsent: (_n, cases) => (cases.length === 4 && !over ? '合成：没有登记基线' : undefined) }), handedIn: number[] = [];
  for (let start = 1; start <= 3; start++) {
    const stopped = await w.run(startArgs());
    assert.deepEqual([stopped.status, /合成：没有登记基线/.test(String(stopped.reason)), state().whole!.n, state().whole!.result, w.merges.size], ['stopped', true, 1, undefined, 3], 'start ' + start);
    handedIn.push(w.resubmits.length);
  }
  assert.ok(handedIn[0]! < handedIn[1]! && handedIn[1]! < handedIn[2]!, 'each start hands it in again: ' + handedIn.join(', '));
  over = true;
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([w.deviceRuns.n, workbooks(w), state().whole!.result, state().whole!.not_passed], [3, ['01', '23', '0123'], undefined, undefined]);
});

test('a case that the user brings back after the whole run passes by itself first, and then all cases run in one workbook again, also where that had been given up', async () => {
  const decide = () => writeFileSync('scope.md', readFileSync('scope.md', 'utf8') + '\n## 用例 ' + autoidOf(2) + '\n\n用户决定：合成的决定。\n');
  // Case 2 has used up its rounds when the whole runs, in which case 3 fails or does not.
  for (const given of [false, true]) {
    let launch = 1;
    const w = await world({ verdict: (_run, autoid, _plan, merge) => (launch === 1 && (autoid === autoidOf(2) || given && autoid === autoidOf(3) && w.merges.get(merge)!.cases.length === 3) ? 'fail' : 'pass') });
    assert.equal((await w.run(startArgs())).status, 'done');
    const before = state(), runs = [...w.merges.keys()];
    assert.deepEqual([before.whole!.result, before.cases.map((c) => c.stage), workbooks(w).filter((one) => one === '013').length], [given ? 'failed' : undefined, ['ready', 'ready', 'excluded', 'ready'], given ? 3 : 1]);
    launch = 2; decide();
    const done = await w.run(startArgs()), { whole, whole_aside, cases } = state();
    assert.deepEqual([done.status, [...w.merges.values()].slice(runs.length).map((merge) => numbersOf(merge.cases)), whole!.n, whole!.result, cases.map((c) => c.stage)], ['done', ['2', '0123'], 1, undefined, ['ready', 'ready', 'ready', 'ready']], String(done.reason ?? ''));
    // What failed when the first whole run was given up is held against nothing now either, and the records of all cases are in one run already.
    assert.deepEqual([whole_aside ?? [], calls(w, 'open-batch.ts').filter((call) => call.includes('--whole')).length], [given ? runs.filter((run) => w.merges.get(run)!.cases.length === 3) : [], 1]);
  }
});

// Until 2026-12-24 such a case had no round left in the next whole run and was out at its first failure there.
test('the runs of all cases that were given up are not begun anew when nothing has come of a case that was taken up again', async () => {
  // The Hub gives no judgement of the workbook of case 4 in the first two launches, and case 3 fails whenever it runs with the first batch.
  let launch = 1;
  const w = await world({ cases: 5, unjudged: ({ cases }) => (launch < 3 && cases.includes(autoidOf(4)) ? cases : undefined), verdict: (_run, autoid, _plan, merge) => (autoid === autoidOf(3) && w.merges.get(merge)!.cases.length > 2 ? 'fail' : 'pass') }), first = ['01', '23', '0123', '0123', '0123'];
  for (; launch < 3; launch++) {
    assert.equal((await w.run(startArgs())).status, 'done', 'launch ' + launch);
    assert.deepEqual([workbooks(w), state().whole!.n, state().whole!.result, state().cases[4]!.stage, w.delivered.length], [first, 3, 'failed', 'excluded', launch]);
  }
  assert.ok(w.logs.some((line) => line.includes('这些用例以前合在一起执行过 3 次，没有一次全部通过；不再合在一起执行，用各份分开执行时通过的 Excel 交付')), w.logs.join('\n'));
  // With case 4 it is another run.
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual(workbooks(w), [...first, '4', '01234', '01234', '01234']);
});

test('the rounds a case used in a whole run that was given up are not counted: when the user brings another case back, it has those it had before', async () => {
  let launch = 1, last = 0;
  const w = await world({ verdict: (run, autoid, _plan, merge) => (autoid === autoidOf(2) ? launch === 1 : autoid === autoidOf(3) && w.merges.get(merge)!.cases.length > 2 && (launch === 1 || last++ === 0)) ? 'fail' : 'pass' });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([state().whole!.result, state().cases[3]!.device_rounds], ['failed', undefined]);
  launch = 2; writeFileSync('scope.md', readFileSync('scope.md', 'utf8') + '\n## 用例 ' + autoidOf(2) + '\n\n用户决定：合成的决定。\n');
  assert.equal((await w.run(startArgs())).status, 'done');
  const { whole, cases } = state();
  assert.deepEqual([whole!.n, whole!.result, cases.map((c) => c.stage), cases[3]!.device_rounds], [2, undefined, ['ready', 'ready', 'ready', 'ready'], 1]);
});

test('a launch that ends at any command of the last step is followed by one that goes on from there: the same whole runs, and nothing is opened or written twice', async () => {
  const ends: string[] = [];
  for (let at = 1; ends.at(-1) !== 'assemble-delivery.ts'; at++) {
    let seen = 0, off = false, on = false;
    const w = await world({ verdict: failsIn(2, 3), intercept: (tool, argv) => {
      on ||= tool === 'pipeline.ts' && argv[0] === 'whole';
      if (on) off ||= ++seen === at;
      if (off) ends[at - 1] ??= tool + (tool === 'pipeline.ts' ? ' ' + argv[0] : '');
      return off ? Promise.reject(new Error('合成：客户端停下了')) : undefined;
    } });
    assert.equal((await w.run(startArgs())).status, 'stopped');
    off = false; seen = -1000;
    const said = 'ended at ' + at + ', ' + ends[at - 1], done = await w.run(startArgs());
    assert.equal(done.status, 'done', said + ': ' + String(done.reason));
    const { whole } = state();
    assert.deepEqual([workbooks(w), whole!.n, whole!.missed, calls(w, 'open-compile.ts').length, calls(w, 'submit-records.ts').filter((call) => call.includes(WHOLE_RECOMPOSE_RUN)).length], [['01', '23', '0123', '0123'], 2, ['02'], 2, 1], said);
    // A writer whose end the launch did not hear of is sent once more, as in any round.
    assert.equal(startsOf(w, '编写 02').length, ends[at - 1] === 'pipeline.ts next' ? 3 : 2, said);
  }
  for (const command of ['pipeline.ts whole', 'pipeline.ts collect', 'open-merge.ts', 'download-returns.ts', 'pipeline.ts rework']) assert.ok(ends.includes(command), command + ' is not among ' + ends.join(', '));
});

test('a command of the last step that is cut off after it has asked the Hub is made again with the same start, and the whole is not opened as another one', async () => {
  // The command ends where it was about to call this tool: what the ones before it did is done, and the state does not say so.
  for (const tool of ['open-batch.ts', 'submit-records.ts', 'open-compile.ts', 'download-run.ts', 'carry-plans.ts']) {
    let cut = false, armed = false;
    const w: World = await world({ gate: (name, args) => {
      armed ||= name === 'whole-workbooks.ts';
      if (!armed || cut || name !== tool || (name === 'open-batch.ts' && !args.includes('--whole'))) return undefined;
      cut = true;
      throw new Error('合成：客户端停下了');
    } });
    const first = await w.run(startArgs());
    assert.equal(first.status, 'stopped', tool);
    const done = await w.run(startArgs());
    assert.equal(done.status, 'done', tool + ': ' + String(done.reason));
    assert.deepEqual([workbooks(w), state().whole!.n], [['01', '23', '0123'], 1], tool);
    // The start names the plan run it comes after, by which the Hub knows it again.
    const starts = calls(w, 'open-compile.ts').map((call) => /--whole (\S+)/.exec(call)?.[1]);
    assert.ok(starts.length >= 1 && new Set(starts).size === 1, tool + ': ' + starts.join(' '));
  }
  assert.ok(existsSync('deliver-1'));
});
