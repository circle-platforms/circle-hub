// Why a case has no solution, where the last question on its plan (functions/plan-fault.ts) found that at fault before the case could end as a defect of the device: the answer to it stands in the report, and not what an analysis had laid on the device.
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { countOf } from '../functions/device-defect.ts';
import { keepFault } from '../functions/plan-fault.ts';
import { runsOf } from '../functions/plan-runs.ts';
import { finalNotes, unsettledOf } from './assemble-delivery.ts';

const AUTOID = '990000000000001000', PLAN = { item: 'doc:1', slots: { plan: [{ data: { steps: [{ object: 'dut0', method: 'cmd_config', args: ['widget on'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {} }], expects: [{ after: 2, text: 'state up' }] } }] } };
const LOG = ['#######   step2: ', '192.0.2.70 - sends command in config: widget on', '#######   step3: ', '192.0.2.70 - sends command in enable: show widget', '#### Fail Num 1: fail to find state up in : ', 'show widget', 'widget is on', 'state down', 'DUT#', '################# The failed check point num:   1   ####', '#### Fail Num 1: fail to find: state up'].map((line) => `2026-12-25 08:00:00 ${line}`).join('\n');

test('of a case without a solution the report has the fault that the last question found in its plan, and of one where that found none what the analysis had said', async (t) => {
  const home = process.cwd(), root = await mkdtemp(join(tmpdir(), 'final-notes-fault-')), put = async (file: string, value: unknown) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  t.after(async () => { process.chdir(home); await rm(root, { recursive: true, force: true }); });
  process.chdir(root);
  const c = { k: '1', autoid: AUTOID, title: '合成用例', recompose: { index: '1', item: 'n/1' }, plan: { index: '1', item: 'doc:1' }, stage: 'excluded', excluded: '模型未找到解决方案：测试执行 3 轮仍未通过', gave_up: '模型未找到解决方案：测试执行 3 轮仍未通过', device_rounds: 3, attempts: { recompose: 1, write: 1 } }, state = { schema: 'compile-pipeline@1', plan_run: 'run_01' + 'a'.repeat(24), plan_dir: 'plan-run', open: 'open-compile.json', plan_history: [], cases: [c] };
  await put('open-compile.json', { build: 'b1' }); await put('pipeline.json', state);
  await put('plans-1/1.json', PLAN); await put('returns-1/1/log.txt', LOG);
  await put('returns-1/index.json', { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: state.plan_run, rows: [{ item: AUTOID, verdict: 'fail', log: '1/log.txt', sessions: {} }] }] });
  await put('notes/1.json', { round: 1, cases: { [AUTOID]: { judged: '合成判断', cause: '合成原因', root_cause: '设备没有报告新状态。', remedy: '合成下一步', attribution: 'target_side', defect_candidate: { repro: '打开窗口后查看。', expected: '窗口打开后状态为 up', actual: 'state down', in_force: 'widget is on' } } } });
  const noted = async () => { const { root_cause, attribution, defect_candidate } = (await finalNotes({ state: 'pipeline.json', returns: 'returns-1' })).notes.cases[AUTOID]!; return [root_cause, attribution, defect_candidate?.expected]; };
  const runs = await runsOf(state, c), answer = async (step: string | null, lines: string[]) => keepFault(c, { step, lines, why: 'The rule of the window is missing.', root_cause: '少了打开窗口的那一步。' }, { runs, outputs: [LOG], author: [] });
  assert.equal((await countOf(state, c))?.work, runs[0]!.work);
  assert.deepEqual(await noted(), ['设备没有报告新状态。', 'target_side', '窗口打开后状态为 up']);
  await answer(null, []);
  assert.deepEqual(await noted(), ['设备没有报告新状态。', 'target_side', '窗口打开后状态为 up']);
  await answer('1', ['widget on']);
  assert.deepEqual(await noted(), ['少了打开窗口的那一步。', 'producer_error', undefined]);
});

test('what a writer could not settle is read from the plan as he handed it in, for the finished one that goes to the Hub has it no more', async (t) => {
  const home = process.cwd(), root = await mkdtemp(join(tmpdir(), 'unsettled-')), put = async (file: string, value: unknown) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(value)); };
  t.after(async () => { process.chdir(home); await rm(root, { recursive: true, force: true }); });
  process.chdir(root);
  // 00: a draft that no audit has accepted yet. 01: one that has been accepted, so that the converted plan stands in its place. 03: a plan written in the form that is sent, beside a draft of an earlier round.
  const draft = { schema: 'plan-ir@1', item: 'doc:00', handling: 'handled' };
  await put('cases/00/plan/000.json', { ...draft, unsettled: ['没有写明等多久', ' '] }); await put('cases/00/source/000.json', { ...draft, unsettled: ['上一轮的话'] }); await put('cases/01/plan/001.json', PLAN); await put('cases/01/source/001.json', { ...draft, unsettled: ['没有写明端口'] });
  await put('cases/03/plan/003.json', { ...PLAN, unsettled: [] }); await put('cases/03/source/003.json', { ...draft, unsettled: ['上一轮的话'] });
  assert.deepEqual(await unsettledOf(['00', '01', '02', '03'].map((k) => ({ k, autoid: k, plan: { index: `0${k}`, item: k } }))), { '00': ['没有写明等多久'], '01': ['没有写明端口'] });
});
