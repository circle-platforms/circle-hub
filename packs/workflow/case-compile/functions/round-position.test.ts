import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLOSING, MAX_ROUNDS, MAX_VOLUMES } from './delivery.ts';
import { ATTRIBUTION, labelOf } from './generated/vocabulary.ts';
import { ATTRIBUTION_CAUSE, CLOSED_CAUSE, stopCause, UNSHOWN } from './root-cause.ts';
import { STOPS } from './stop-words.ts';
import { main } from '../tools/pipeline.ts';
import { capturing } from '../testing/flow-bench.ts';
import { batchesOut, batchesToSend, deliveredRoundDirectories, howFar, judgedPlanRun, lastCollection, latestReturns, namedCases, plansWaiting, position, roundDirectories, roundDirectory, settledBatches } from './round-position.ts';

const PLAN = 'run_01planplanplanplanplan00', NEXT = 'run_01planplanplanplanplan01', MERGE = 'run_01mergemergemergemerge01';
const autoid = (n: number) => '99000000000000' + String(1000 + n);
const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: autoid(n), title: '合成用例 0' + n, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
const world = (state: Record<string, unknown> | null, open: unknown = { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN }) => {
  const dir = mkdtempSync(join(tmpdir(), 'position-'));
  process.chdir(dir);
  if (open !== null) writeFileSync('open-compile.json', JSON.stringify(open));
  if (state !== null) writeFileSync('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', width: 6, model: 'synthetic-model', recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json', cases: [c(0)], ...state }));
  return dir;
};
const ask = () => position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' });
const returns = (directory: string, rows: unknown[], extra: Record<string, unknown> = {}) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows, ...extra }] }));
};

test('before anything is opened the position says nothing exists, and the scope card is looked for', async () => {
  world(null, null);
  assert.deepEqual(await ask(), { schema: 'compile-position@1', scope_card: false, opened: { exists: false, record: null }, downloads: { recompose: false, plan: false }, state: null });
  writeFileSync('scope.md', '范围');
  assert.equal((await ask()).scope_card, true);
});

test('the open record and the two downloaded runs are read before there is a state', async () => {
  world(null);
  mkdirSync('recompose-run'); writeFileSync(join('recompose-run', 'run.json'), '{}');
  const found = await ask();
  assert.deepEqual([found.opened, found.downloads, found.state], [{ exists: true, record: { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN } }, { recompose: true, plan: false }, null]);
  writeFileSync('open-compile.json', 'not json');
  assert.deepEqual((await ask()).opened, { exists: true, record: null });
});

test('a state that is not the pipeline\'s is refused, and so is one that is not JSON at all', async () => {
  world({ schema: 'something-else' });
  await assert.rejects(ask(), /--state pipeline\.json 不是流水线的状态文件；用 pipeline\.ts init 建一份/);
});

test('the plan run\'s directory holds what has been done for it: the plans, the merges, the device returns and the notes', async () => {
  world({ cases: [c(0, { device_rounds: 1 }), c(1, { prior: [{ plans: 'rework-2/prior-plans', returns: 'returns-1', notes: 'notes' }] }), c(2, { stage: 'stopped', stopped: '合成：三次没写出' }), c(3, { stage: 'excluded', excluded: '合成：不进卷' }), c(4, { stage: 'writing', review: undefined })] });
  const first = (await ask()).state!;
  assert.deepEqual([first.judge, first.plan_run, first.plan_dir, first.open, first.round_dir, first.limits, first.volume, first.counts, first.device_rounds], ['model', PLAN, 'plan-run', 'open-compile.json', '.', { device_rounds: MAX_ROUNDS, volumes: MAX_VOLUMES }, null, { cases: 5, in_play: 4, ready: 2, in_run: 4, stopped: 1, excluded: 1, unfinished: 1, unsettled: 1 }, 1]);
  assert.deepEqual([first.stopped, first.excluded], [[{ k: '02', autoid: autoid(2), reason: '合成：三次没写出' }], [{ autoid: autoid(3), title: '合成用例 03', reason: '合成：不进卷' }]]);
  // The registered causes with their labels go with the position: the flow puts them into the schema of a failure analysis's hand-back.
  assert.deepEqual(first.attribution_codes.map((one) => one.code), [...ATTRIBUTION]);
  assert.equal(first.attribution_codes.find((one) => one.code === 'target_side')!.label, labelOf('attribution', 'target_side'));
  assert.deepEqual([first.plans, first.merge, first.returns, first.notes, first.delivery], [{ dir: 'plans-1' }, { dir: 'merge-1', run: null, refused: null, cases: 2 }, { dir: 'returns-1', done: null, passed: 0, all_passed: false, rows: [] }, { dir: 'notes', have: [] }, { dir: 'delivery-1' }]);

  mkdirSync('plans-1'); mkdirSync('plans-2'); mkdirSync(join('merge-1'));
  mkdirSync('merge-2'); writeFileSync(join('merge-2', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: MERGE, workbook: 'src:x', xlsx: 'x', items: 1 }));
  returns('returns-1', [{ item: autoid(0), verdict: 'pass', log: 'j/cases/a/log.txt' }, { item: autoid(1), verdict: 'fail', log: 'j/cases/b/log.txt', sessions: { dut0: 'j/cases/b/s.txt' } }]);
  mkdirSync('notes'); writeFileSync(join('notes', '01.json'), '{}'); writeFileSync(join('notes', 'readme.txt'), '');
  const second = (await ask()).state!;
  assert.deepEqual([second.plans, second.merge, second.merge_runs, second.notes], [{ dir: 'plans-3', latest: 'plans-2' }, { dir: 'merge-3', run: MERGE, refused: null, cases: 2 }, [MERGE], { dir: 'notes', have: ['01'] }]);
  assert.deepEqual(second.returns, { dir: 'returns-2', done: 'returns-1', passed: 1, all_passed: false, rows: [{ k: '01', autoid: autoid(1), title: '合成用例 01', index: '01', verdict: 'fail', failed: true, unjudged: false, output: true, log: 'j/cases/b/log.txt', returns: 'returns-1', item_file: join('plan-run', 'items', '01.json'), round_limit: 4, prior: [{ plans: 'rework-2/prior-plans', returns: 'returns-1', notes: 'notes' }] }] });
  returns('returns-2', [{ item: autoid(0), verdict: 'pass' }, { item: autoid(1), verdict: 'pass' }]);
  assert.deepEqual([(await ask()).state!.returns.all_passed, (await ask()).state!.returns.done], [true, 'returns-2']);
});

test('where nothing can be delivered, every case that is out has the sentence that a delivery would give for it, and not the words of the state', async () => {
  const out = (n: number, excluded: string, extra: Record<string, unknown> = {}) => c(n, { stage: 'excluded', excluded, ...extra });
  const cases = [out(0, CLOSING.unsupported), out(1, CLOSING.ruled_defect), out(2, CLOSING.author_conflict), out(3, `${CLOSING.authoring_failure}：测试执行 3 轮仍未通过`), out(4, STOPS.audit_refused, { stopped: '合成：审核的原话', stop_kind: 'audit_refused' }), out(5, STOPS.hub_unjudged, { stopped: '合成：Hub 的答复', stop_kind: 'hub_unjudged' })];
  const told = async () => (await ask()).state!.excluded.map(({ cause, judged, compile_fault }) => [cause, judged === true, compile_fault === true]), refused = [stopCause('audit_refused'), true, false], unjudged = [stopCause('hub_unjudged'), false, true];
  world({ cases });
  mkdirSync('notes'); writeFileSync(join('notes', '03.json'), JSON.stringify({ cases: { [autoid(3)]: { judged: '合成的长说明', remedy: '合成下一步', root_cause: '设备丢弃了合成请求。', attribution: 'target_side' } } }));
  assert.deepEqual(await told(), [[CLOSED_CAUSE.unsupported, true, false], [CLOSED_CAUSE.device_defect, false, false], [ATTRIBUTION_CAUSE.author_input, true, false], [UNSHOWN, false, false], refused, unjudged], 'that the rounds are used up shows nothing of the device, whatever an analysis said');
  // Another case is delivered: its report has the sentences.
  world({ cases: [c(6), ...cases] });
  assert.deepEqual(await told(), [...Array(4).fill([undefined, false, false]), refused, unjudged]);
});

test('a round in which everything that ran has passed is not the last one while a case the audit sent back waits for its next round', async () => {
  world({ cases: [c(0), c(1, { stage: 'excluded', excluded: '合成：审核退回', stop_kind: 'audit_refused', next_round: true, prior: [{ plans: 'p', returns: 'r' }], device_rounds: 1, audit_rounds: 1 }), c(2, { stage: 'excluded', excluded: '合成：不放进' })] });
  returns('returns-1', [{ item: autoid(0), verdict: 'pass' }]);
  const found = (await ask()).state!;
  assert.deepEqual([found.returns.done, found.returns.rows, found.returns.all_passed, found.counts, found.excluded.map((row) => row.autoid)], ['returns-1', [], false, { cases: 3, in_play: 1, ready: 1, in_run: 1, stopped: 0, excluded: 1, next_round: 1, unfinished: 0, unsettled: 1 }, [autoid(2)]]);
  // A round the audit ended is one of the case's, and so is one in which no writer left a new plan: its first run on the device, which failed, is not followed by two others.
  for (const rounds of [{ audit_rounds: 1 }, { unwritten_rounds: 1 }]) {
    world({ cases: [c(0, rounds)] });
    returns('returns-1', [{ item: autoid(0), verdict: 'fail' }]);
    assert.deepEqual((await ask()).state!.returns.rows.map((row) => row.round_limit), [MAX_ROUNDS - 1], JSON.stringify(rounds));
  }
  // The run of a plan as it is uses none: the limit lies behind it, and the task of its analysis names none.
  world({ cases: [c(0, { again: {}, device_rounds: MAX_ROUNDS, prior: Array(MAX_ROUNDS).fill({ plans: 'p', returns: 'r' }) })] });
  returns('returns-1', [{ item: autoid(0), verdict: 'fail' }]);
  assert.deepEqual((await ask()).state!.returns.rows.map((row) => [row.prior.length + 1, row.round_limit]), [[MAX_ROUNDS + 1, MAX_ROUNDS]]);
});

// Decision 252: the Hub cuts the batches before the exclusions, so a plan run opened again with exclusions can hold the third batch
// alone; its plans are judged against that batch's own recomposition run, which the merge finds by the batch number.
test('a case whose record was being handed in again when the command ended is not at its end', async () => {
  world({ cases: [c(0, { stage: 'stopped', stopped: '合成', after_record: { taken: true }, hand_in: { run: 'x' } }), c(1, { stage: 'stopped', stopped: '合成', hand_in: { run: 'x' } }), c(2, { stage: 'stopped', stopped: '合成', after_record: { taken: true } })] });
  assert.deepEqual((({ stopped, unfinished }) => [stopped, unfinished])((await ask()).state!.counts), [3, 1]);
});

test('a later plan run that holds one batch of several is at that batch, under the number the compile cut it with', async () => {
  world({ cases: [c(0, { stage: 'excluded' }), c(1, { stage: 'excluded' }), c(2)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches: [{ batch: 3, total: 3, count: 1, cases: [autoid(2)] }] });
  const s = (await ask()).state!;
  assert.deepEqual([s.merge, { dir: s.returns.dir, done: s.returns.done, batches: s.returns.batches }], [{ dir: 'merge-1-b3', run: null, refused: null, batch: 3, cases: 1 }, { dir: 'returns-1-b3', done: null, batches: { all: 1, back: 0 } }]);
  returns('returns-1-b3', [{ item: autoid(2), verdict: 'pass' }]);
  const back = (await ask()).state!;
  assert.deepEqual([back.returns.done, back.returns.batches, back.returns.passed, back.returns.all_passed], ['returns-1-b3', { all: 1, back: 1 }, 1, true]);
});

test('a compile of several batches is at the first batch that has not come back from the devices, and its round is done when every batch has', async () => {
  const batches = [{ batch: 1, cases: [autoid(0), autoid(1)] }, { batch: 2, cases: [autoid(2)] }];
  world({ cases: [c(0), c(1), c(2)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches });
  const merged = (directory: string, run: string) => { mkdirSync(directory); writeFileSync(join(directory, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: run, workbook: 'src:x', xlsx: 'x', items: 1 })); };
  const at = async () => { const s = (await ask()).state!; return [s.merge, { dir: s.returns.dir, done: s.returns.done, batches: s.returns.batches }, s.merge_runs]; };
  assert.deepEqual(await at(), [{ dir: 'merge-1', run: null, refused: null, batch: 1, cases: 2 }, { dir: 'returns-1', done: null, batches: { all: 2, back: 0 } }, []]);
  merged('merge-1', MERGE);
  assert.deepEqual(await at(), [{ dir: 'merge-2', run: MERGE, refused: null, batch: 1, cases: 2 }, { dir: 'returns-1', done: null, batches: { all: 2, back: 0 } }, [MERGE]]);
  // While the first is on the devices the second can be made ready, with the plans that were collected for the round. Once that has begun, or the first is back, there is nothing to make ready.
  mkdirSync('plans-1'); writeFileSync(join('plans-1', '00.json'), '{}');
  assert.deepEqual((await at())[0], { dir: 'merge-2', run: MERGE, refused: null, batch: 1, cases: 2 }, 'its plan is not among them: the first batch went while it was written');
  writeFileSync(join('plans-1', '02.json'), '{}');
  assert.deepEqual((await at())[0], { dir: 'merge-2', run: MERGE, refused: null, batch: 1, cases: 2, ahead: { dir: 'merge-1-b2', batch: 2 } });
  // Nor where it has nothing to run now: its case has stopped, and the rest of the round is opened anew.
  const whole_ = readFileSync('pipeline.json', 'utf8');
  writeFileSync('pipeline.json', JSON.stringify({ ...JSON.parse(whole_), cases: [c(0), c(1), c(2, { stage: 'stopped', stopped: '合成' })] }));
  assert.deepEqual((await at())[0], { dir: 'merge-2', run: MERGE, refused: null, batch: 1, cases: 2 });
  writeFileSync('pipeline.json', whole_);
  mkdirSync('merge-1-b2');
  assert.deepEqual((await at())[0], { dir: 'merge-2', run: MERGE, refused: null, batch: 1, cases: 2 });
  rmSync('merge-1-b2', { recursive: true });
  // The first batch is back: the round goes on with the second, whose merge and returns are kept under its own number.
  returns('returns-1', [{ item: autoid(0), verdict: 'pass' }, { item: autoid(1), verdict: 'fail', log: 'j/cases/b/log.txt' }]);
  assert.deepEqual(await at(), [{ dir: 'merge-1-b2', run: null, refused: null, batch: 2, cases: 1 }, { dir: 'returns-1-b2', done: null, batches: { all: 2, back: 1 } }, [MERGE]]);
  const half = (await ask()).state!.returns;
  assert.deepEqual([half.rows, half.so_far?.map((row) => [row.autoid, row.failed, row.returns])], [[], [[autoid(1), true, 'returns-1']]], 'the round has no result before it is whole; what failed so far is told apart');
  merged('merge-1-b2', NEXT);
  // A dispatch of the second batch that the Hub did not send is this batch's: the next wait goes to a new directory of the same batch.
  mkdirSync('returns-1-b2'); writeFileSync(join('returns-1-b2', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', missing_facts: [{ fact: '合成：环境被占用', next_action: '合成：等它空出来' }], rows: [] }] }));
  const unsent = (await ask()).state!;
  assert.deepEqual([unsent.merge.run, unsent.returns.dir, unsent.returns.done, unsent.returns.unsent, unsent.returns.unsent_facts], [NEXT, 'returns-2-b2', null, true, [{ fact: '合成：环境被占用', next_action: '合成：等它空出来' }]]);
  returns('returns-2-b2', [{ item: autoid(2), verdict: 'pass' }]);
  const whole = (await ask()).state!;
  assert.equal(whole.returns.so_far, undefined);
  assert.deepEqual([whole.merge.run, whole.returns.done, whole.returns.batches, whole.returns.passed, whole.returns.all_passed, whole.merge_runs], [NEXT, 'returns-1', { all: 2, back: 2 }, 2, false, [MERGE, NEXT]]);
  // A merge of a batch is under way once the Hub judged its plans correct; a checkpoint from before that (its plan run opened, its plans refused) is not gone on with.
  mkdirSync('merge-2-b2'); writeFileSync(join('merge-2-b2', 'merge-state.json'), JSON.stringify({ schema: 'open-merge-state@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, step: 'submit_plan' }));
  assert.deepEqual((await ask()).state!.merge, { dir: 'merge-3-b2', run: NEXT, refused: null, batch: 2, cases: 1 });
  writeFileSync(join('merge-2-b2', 'merge-state.json'), JSON.stringify({ schema: 'open-merge-state@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, step: 'build_and_upload_workbook', plan_submitted: true }));
  assert.deepEqual((await ask()).state!.merge, { dir: 'merge-2-b2', run: NEXT, refused: null, in_progress: true, batch: 2, cases: 1 });
  assert.deepEqual(whole.returns.rows.map((row) => [row.autoid, row.verdict, row.returns, row.log]), [[autoid(1), 'fail', 'returns-1', 'j/cases/b/log.txt']], 'a row names the directory of the batch it ran in');
});

test('a batch can go to the devices while others are written: one whose cases are done, or, where no case waits for its turn, one of which only the last are written', async () => {
  const open = { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches: [{ batch: 1, cases: [0, 1, 2].map(autoid) }, { batch: 2, cases: [3, 4, 5].map(autoid) }, { batch: 3, cases: [autoid(6)] }] };
  const cases = (extra: Record<number, Record<string, unknown>>) => Array.from({ length: 7 }, (_, n) => c(n, extra[n])), writing = { stage: 'writing' };
  const can = (extra: Record<number, Record<string, unknown>>) => settledBatches(cases(extra), open).map((one) => [one.batch, one.without, one.unwritten]);
  assert.deepEqual(can({}), [], 'nothing is written any more, and the round goes on as ever');
  assert.deepEqual(can({ 4: { stage: 'stopped', stopped: '合成' }, 5: { passed_before: 'returns-0' }, 6: writing }), [[1, [], []], [2, [autoid(4), autoid(5)], []]], 'a case that stopped and one that passed before do not run with their batch');
  assert.deepEqual(can({ 2: writing, 6: writing }), [[1, [autoid(2)], ['02']], [2, [], []]]);
  assert.deepEqual([can({ 1: writing, 2: writing, 6: writing }), can({ 2: writing, 6: { stage: 'queued' } }), can({ 2: { stage: 'auditing', audit_waits: true }, 6: writing })].map((rows) => rows.map(([batch]) => batch)), [[2], [2], [2]], 'one case of three is not most of them, and as long as a case waits for its turn the others may');
  assert.deepEqual(settledBatches(cases({ 6: writing }), { ...open, batches: [{ batch: 1, total: 1, cases: Array.from({ length: 7 }, (_, n) => autoid(n)) }] }), [], 'a compile of one batch');

  const merged = (directory: string, run: string, extra: Record<string, unknown> = {}) => { mkdirSync(directory); writeFileSync(join(directory, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: run, workbook: 'src:x', xlsx: 'x', items: 1, ...extra })); };
  const send = () => batchesToSend(JSON.parse(readFileSync('pipeline.json', 'utf8'))), of = async (batch: number) => (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run', batch })).state!;
  world({ cases: cases({ 2: writing, 6: writing }) }, open);
  assert.deepEqual(await send(), { settled: [2], partly: [1] });
  assert.deepEqual([(await of(2)).merge, (await of(1)).merge, (await of(3)).merge], [{ dir: 'merge-1-b2', run: null, refused: null, batch: 2, cases: 3, can_go: true }, { dir: 'merge-1', run: null, refused: null, batch: 1, cases: 2, can_go: true, without: [autoid(2)], unwritten: ['02'] }, { dir: 'merge-1-b3', run: null, refused: null, batch: 3, cases: 0 }]);
  merged('merge-1-b2', NEXT);
  assert.deepEqual([await send(), (await ask()).state!.merge.batch], [{ settled: [2], partly: [1] }, 2], 'the batch on the devices is the one the round is at, also for a launch that finds the first one still written');
  const out = () => batchesOut(JSON.parse(readFileSync('pipeline.json', 'utf8')));
  assert.deepEqual(await out(), [2]);
  returns('returns-1-b2', [3, 4, 5].map((n) => ({ item: autoid(n), verdict: 'pass' })));
  assert.deepEqual(await out(), []);
  assert.deepEqual([await send(), (await of(2)).returns.back, (await ask()).state!.merge.batch], [{ settled: [], partly: [1] }, true, 1]);
  // The first batch went without a case that has been written since. It runs in a run opened for it, and is no case that failed.
  merged('merge-1', MERGE, { without: [autoid(2)] }); returns('returns-1', [0, 1].map((n) => ({ item: autoid(n), verdict: 'pass' })));
  assert.equal((await ask()).state!.counts.left_over, undefined, 'as long as others are written');
  writeFileSync('pipeline.json', JSON.stringify({ ...JSON.parse(readFileSync('pipeline.json', 'utf8')), cases: cases({ 6: { stage: 'stopped', stopped: '合成' } }) }));
  assert.deepEqual([await send(), (await ask()).state!.counts.left_over], [{ settled: [], partly: [] }, 1]);
});

test('the returns of a batch are its newest attempt that reached a device: an older attempt below it, one of an earlier version of the pack included, is not read', async () => {
  world({ cases: [c(0)] });
  mkdirSync('returns-1'); writeFileSync(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', format: 2, jobs: [{ outcome: 'effective', rows: [{ item: autoid(0), verdict: 'no_verdict' }] }] }));
  await assert.rejects(ask(), /returns-1.*是升级前的包下载的测试执行返还/, 'alone, the older download is refused as before');
  returns('returns-2', [{ item: autoid(0), verdict: 'pass' }]);
  const now = (await ask()).state!.returns;
  assert.deepEqual([now.done, now.all_passed, now.dir], ['returns-2', true, 'returns-3']);
});

test('a returns directory counts only when a job of it reached a device, a merge directory only when its record is whole, and a refusal is told from a record', async () => {
  world(null);
  writeFileSync('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN, plan_dir: 'plan-run', open: 'open-compile.json', recompose_run: 'run_01recomposerecompose00', cases: [c(0)] }));
  returns('returns-1', [], { outcome: 'not_dispatched', missing_facts: [{ fact: '合成' }] });
  mkdirSync('returns-2'); writeFileSync(join('returns-2', 'index.json'), '{"schema":"device-returns@1","jobs":[');
  mkdirSync('merge-1'); writeFileSync(join('merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: NEXT, merge_run: MERGE }));
  mkdirSync('merge-2'); writeFileSync(join('merge-2', 'refused.json'), '{}');
  const found = (await ask()).state!;
  assert.deepEqual([found.returns.done, found.returns.unsent, found.returns.dir, found.merge.run, found.merge.refused, found.merge.dir], [null, true, 'returns-3', null, join('merge-2', 'refused.json'), 'merge-3'], 'the record of another plan run is not this one\'s');
  assert.equal(await latestReturns('.'), null);

  mkdirSync('merge-3'); writeFileSync(join('merge-3', 'merge-state.json'), JSON.stringify({ schema: 'open-merge-state@1', plan_run: PLAN, step: 'start_merge_run' }));
  const resuming = (await ask()).state!;
  assert.deepEqual(resuming.merge, { dir: 'merge-3', run: null, refused: join('merge-2', 'refused.json'), in_progress: true, cases: 1 }, 'an incomplete merge checkpoint resumes in the same merge directory');
});

test('a merge under way names the merge run it has opened, and the run its plans were judged in is read from its checkpoint until it has a record', async () => {
  world({ cases: [c(0), c(1)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches: [{ batch: 2, cases: [autoid(0), autoid(1)] }] });
  const at = async (step: string, more: Record<string, unknown> = {}) => { writeFileSync(join('merge-1-b2', 'merge-state.json'), JSON.stringify({ schema: 'open-merge-state@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, step, ...more })); return (await ask()).state!.merge; };
  mkdirSync('merge-1-b2');
  assert.deepEqual(await at('start_merge_run'), { dir: 'merge-1-b2', run: null, refused: null, in_progress: true, batch: 2, cases: 2 });
  assert.equal(await judgedPlanRun('.', PLAN, MERGE), null);
  assert.deepEqual(await at('submit_merge', { merge_run: MERGE }), { dir: 'merge-1-b2', run: null, refused: null, in_progress: true, started: MERGE, batch: 2, cases: 2 });
  assert.deepEqual([await judgedPlanRun('.', PLAN, MERGE), await judgedPlanRun('.', NEXT, MERGE)], [NEXT, null], 'the plan run of the batch, and nothing for another plan run');
  writeFileSync(join('merge-1-b2', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, merge_run: MERGE }));
  assert.deepEqual(await at('done', { merge_run: MERGE }), { dir: 'merge-2-b2', run: MERGE, refused: null, batch: 2, cases: 2 });
});

test('a workbook that was made ready before the plan of one of its cases went to a writer again is not gone on with, nor is one made ready from what was collected then; one that is on its way to the devices is', async () => {
  const batches = [{ batch: 1, cases: [autoid(0)] }, { batch: 2, cases: [autoid(1), autoid(2)] }];
  const OLD = '{"plan":"before"}', NOW = '{"plan":"now"}', digest = createHash('sha256').update(NOW).digest('hex');
  // Case 01 has had another plan since plans-1 was collected; plans-2 has the plan as it is now.
  const kept = (): void => { for (const n of [1, 2]) { mkdirSync(`plans-${n}`); for (const k of ['00', '01', '02']) writeFileSync(join(`plans-${n}`, `${k}.json`), n === 1 ? OLD : NOW); } };
  const at = async (step: string, went: boolean, more: Record<string, unknown> = {}, now: Record<string, unknown> = {}) => {
    world({ cases: [c(0), c(1, { ready_sha256: digest, ...(went ? { uncollected: 0 } : {}), ...now }), c(2)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches });
    returns('returns-1', [{ item: autoid(0), verdict: 'fail' }]); kept();
    mkdirSync('merge-1-b2'); writeFileSync(join('merge-1-b2', 'merge-state.json'), JSON.stringify({ schema: 'open-merge-state@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, step, ...more }));
    const { merge } = (await ask()).state!; return [merge.dir, merge.in_progress, merge.started];
  };
  const on = ['merge-1-b2', true, undefined], anew = ['merge-2-b2', undefined, undefined];
  assert.deepEqual([await at('start_merge_run', false, { plans: 'plans-1' }), await at('start_merge_run', true, { plans: 'plans-1' }), await at('start_merge_run', true, { plans: 'plans-2' })], [on, anew, on]);
  assert.deepEqual([await at('build_and_upload_workbook', false), await at('build_and_upload_workbook', true)], [on, anew], 'one that an earlier version of the pack began does not say what it was made from');
  assert.deepEqual(await at('start_merge_run', true, { plans: 'plans-1', without: [autoid(1)] }), on, 'the case is not in it');
  assert.deepEqual(await at('submit_merge', true, { plans: 'plans-1', merge_run: MERGE }), ['merge-1-b2', true, MERGE]);
  // A case that has left since is in no collection that is made then, and holds nothing up; one that still lies in the collection does.
  const gone = { stage: 'excluded', excluded: '合成' };
  assert.deepEqual(await at('start_merge_run', true, { plans: 'plans-2' }, gone), anew);
  world({ cases: [c(0), c(1, { uncollected: 0, ...gone }), c(2)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches });
  returns('returns-1', [{ item: autoid(0), verdict: 'fail' }]); mkdirSync('plans-1'); writeFileSync(join('plans-1', '02.json'), NOW); mkdirSync('merge-1-b2'); writeFileSync(join('merge-1-b2', 'merge-state.json'), JSON.stringify({ schema: 'open-merge-state@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, step: 'start_merge_run', plans: 'plans-1' }));
  assert.equal((await ask()).state!.merge.in_progress, true);
  // A merge that is done says which collection its workbook has: that one is handed in again where the Hub did not send it, and none for a workbook of an older version, which does not say it.
  const handed = async (plans?: string) => { mkdirSync('merge-1-b2', { recursive: true }); writeFileSync(join('merge-1-b2', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, batch: 2, batch_plan_run: NEXT, merge_run: MERGE, ...(plans === undefined ? {} : { plans }) })); const { run, plans: of } = (await ask()).state!.merge; return [run, of]; };
  assert.deepEqual([await handed('plans-1'), await handed()], [[MERGE, 'plans-1'], [MERGE, undefined]]);
  // While a batch is on the devices the next one is made ready from the last collection, as long as that has the plans as they are now.
  const ahead = async (plan: string) => {
    world({ cases: [c(0), c(1, { uncollected: 1, ready_sha256: digest }), c(2)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches });
    mkdirSync('plans-2'); for (const k of ['00', '01', '02']) writeFileSync(join('plans-2', `${k}.json`), plan);
    mkdirSync('merge-1'); writeFileSync(join('merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: MERGE, workbook: 'src:x', xlsx: 'x', items: 1 }));
    assert.equal(await lastCollection('.'), 2);
    return (await ask()).state!.merge.ahead;
  };
  assert.deepEqual([await ahead(NOW), await ahead(OLD)], [{ dir: 'merge-1-b2', batch: 2 }, undefined]);
  // Where the Hub has judged against the plans of a batch, or has given no judgement of them, that is dealt with first.
  const waiting = async (): Promise<string[]> => (await plansWaiting(JSON.parse(readFileSync('pipeline.json', 'utf8')))).map((one) => one.k);
  assert.deepEqual(await waiting(), ['01', '02']);
  mkdirSync('merge-1-b2');
  for (const name of ['refused.json', 'unjudged.json']) { writeFileSync(join('merge-1-b2', name), '{}'); assert.deepEqual(await waiting(), [], name); rmSync(join('merge-1-b2', name)); }
});

test('a pass that another version of the pack could not read again counts as the pass its run ended with; one with a failure in its log or the reply of another command does not, nor does one kept by the version that checked its plan', async () => {
  world({ cases: [c(0), c(1), c(2), c(3)] });
  const kept = { verdict: 'inconc', runner_verdict: 'pass', missing_fact: '原始期望尚未核实', log: 'j/log.txt' };
  const rows = [{ item: autoid(0), ...kept }, { item: autoid(1), ...kept, pass_review: { where: '运行日志', line: 'Failed' } }, { item: autoid(2), ...kept, misread: ['ls'] }, { item: autoid(3), verdict: 'fail', log: 'j/log.txt' }];
  mkdirSync('returns-1');
  const read = async (unread: string[]) => { writeFileSync(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows }], pass_review: { markers: 4, read: 0, downgraded: 3, wordless: 0, unread } })); const found = (await ask()).state!.returns; return [found.passed, found.rows.map((row) => [row.k, row.verdict, row.failed])]; };
  assert.deepEqual(await read(['合成：没有重读通过结论']), [1, [['01', 'inconc', true], ['02', 'inconc', true], ['03', 'fail', true]]]);
  assert.deepEqual(await read([]), [0, [['00', 'inconc', true], ['01', 'inconc', true], ['02', 'inconc', true], ['03', 'fail', true]]]);
});

test('a case without a row in the returns is a case that failed, and what a volume or a rework opened is read from the state it left', async () => {
  world({ cases: [c(0), c(1)], volume: { n: 1, result: 'failed' }, plan_run: NEXT, plan_dir: join('deliver-1', 'plan-run'), open: join('deliver-1', 'open-compile.json'), plan_history: [{ run: PLAN, dir: 'plan-run' }] });
  returns(join('deliver-1', 'returns-1'), [{ item: autoid(0), verdict: 'pass' }]);
  const found = (await ask()).state!;
  assert.deepEqual([found.round_dir, found.volume, found.returns.done, found.returns.rows.map((row) => [row.autoid, row.verdict, row.failed, row.output])], ['deliver-1', { n: 1, result: 'failed' }, join('deliver-1', 'returns-1'), [[autoid(1), 'missing', true, false]]]);
  assert.deepEqual([roundDirectory(join('deliver-1', 'plan-run')), roundDirectories({ plan_dir: join('deliver-1', 'plan-run'), plan_history: [{ run: PLAN, dir: 'plan-run' }, { run: 'x', dir: join('rework-2', 'plan-run') }] })], ['deliver-1', ['.', 'rework-2', 'deliver-1']]);
});

test('the merge runs of every round are told oldest first, each from the directory of its own plan run', async () => {
  world({ plan_run: NEXT, plan_dir: join('rework-2', 'plan-run'), open: join('rework-2', 'open-compile.json'), plan_history: [{ run: PLAN, dir: 'plan-run' }] });
  mkdirSync('merge-1'); writeFileSync(join('merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: MERGE }));
  mkdirSync(join('rework-2', 'merge-1'), { recursive: true }); writeFileSync(join('rework-2', 'merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: NEXT, merge_run: 'run_01mergemergemergemerge02' }));
  mkdirSync('delivery-1'); mkdirSync('delivery-2');
  const found = (await ask()).state!;
  assert.deepEqual([found.merge_runs, found.merge.run, found.delivery.dir], [[MERGE, 'run_01mergemergemergemerge02'], 'run_01mergemergemergemerge02', 'delivery-3']);
});

test('pipeline.ts position prints it as one line and needs neither a service nor standard input', async () => {
  world({});
  const printed = await capturing(() => main(['position', '--state', 'pipeline.json', '--open', 'open-compile.json'], async () => { throw new Error('no standard input'); }));
  assert.deepEqual([printed.code, printed.output.split('\n').length], [0, 1], 'one line');
  assert.deepEqual(JSON.parse(printed.output), JSON.parse(JSON.stringify(await ask())));
  const refused = await capturing(() => main(['position', '--state', 'pipeline.json'], async () => []));
  assert.equal(refused.code, 64);
  assert.match(refused.output, /^参数无效：缺少必填参数 --open/);

  writeFileSync('open-compile.json', JSON.stringify({ recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:bed-topology' }));
  writeFileSync('compile-checkpoint.json', JSON.stringify({ schema: 'compile-checkpoint@1', node: 'merge_step', idempotency: {}, refusals: 0, verified: 0, counted_refusals: [], resubmitted_merges: {} }));
  mkdirSync(join('plan-run', 'sources'), { recursive: true });
  writeFileSync(join('plan-run', 'sources', 'profile.json'), JSON.stringify({ bed: 'bed-a', seats: [{ object: 'dut0', device: 'dev0' }] }));
  writeFileSync(join('plan-run', 'sources', 'contract.json'), JSON.stringify({ cleanup: { objects: ['dut0'], rules: [{ prefixes: ['w'], line: 1, probe: { command: 'show w', read_only: true } }] } }));
  returns('returns-1', [{ item: autoid(0), verdict: 'fail' }]);
  const withChecks = await ask();
  assert.equal((withChecks.checkpoint as { node: string }).node, 'merge_step');
  assert.deepEqual(withChecks.state!.residue_checks, { booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:bed-topology', bed: 'bed-a', checks: [{ device: 'dev0', line: 'show w', out: join('device-reads', 'cleanup-dev0-show-w.txt') }] });
});

test('a launch is compared with the compile by the cases it names: the order, a repeat and the words do not count, the whole mind map is not a part of it', async () => {
  const [a, b] = [autoid(0), autoid(1)];
  assert.equal(namedCases({ scope: { words: '前两条', cases: [a, b] } }), namedCases({ scope: { words: '换一种说法', cases: [b, a, b] } }));
  assert.equal(namedCases({ autoid: a }), namedCases({ scope: { cases: [a] } }));
  // a scope less the cases it leaves out is the cases that are compiled; of the whole mind map, the ones left out are what is named
  assert.equal(namedCases({ scope: { cases: [a, b] }, exclude: [b] }), namedCases({ scope: { cases: [a] } }));
  assert.equal(namedCases({ exclude: [b, a] }), namedCases({ exclude: `${a}, ${b}` }));
  assert.notEqual(namedCases({}), namedCases({ scope: { cases: [a, b] } }));
  assert.notEqual(namedCases({ scope: { cases: [a] } }), namedCases({ scope: { cases: [a, b] } }));
  assert.notEqual(namedCases({}), namedCases({ exclude: [a] }));

  world(null, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, scope: { words: '前两条', cases: [a, b] } });
  const asks = async (named: { scope?: string; autoid?: string; exclude?: string }) => (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run', asks: named })).opened.other_cases;
  writeFileSync('same.json', JSON.stringify({ words: '同样两条', cases: [b, a] }));
  writeFileSync('other.json', JSON.stringify({ words: '另一条', cases: [autoid(2)] }));
  writeFileSync('broken.json', '{');
  writeFileSync('numbers.json', JSON.stringify({ words: '不是用例号', cases: [1, 2] }));
  assert.deepEqual([await asks({ scope: 'same.json' }), await asks({ scope: 'other.json' }), await asks({}), await asks({ autoid: a }), await asks({ scope: 'same.json', exclude: b })], [undefined, true, true, true, true]);
  // A file the open tool would not take tells nothing, and a caller that does not say what the launch names is not compared.
  assert.deepEqual([await asks({ scope: 'broken.json' }), await asks({ scope: 'missing.json' }), await asks({ scope: 'numbers.json' }), (await ask()).opened.other_cases], [undefined, undefined, undefined, undefined]);
  // On 2026-12-23 a delivered compile of a whole mind map was set aside because the launch after it named the same 27 cases in a scope file.
  world(null, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches: [{ batch: 1, cases: [a] }, { batch: 2, cases: [b] }] });
  writeFileSync('same.json', JSON.stringify({ words: '全部两条', cases: [b, a] })); writeFileSync('part.json', JSON.stringify({ words: '一条', cases: [a] }));
  assert.deepEqual([await asks({ scope: 'same.json' }), await asks({}), await asks({ scope: 'part.json' }), await asks({ scope: 'same.json', exclude: b })], [undefined, undefined, true, true]);
  world(null, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, scope: { words: '前两条', cases: [a, b] } });
  writeFileSync('same.json', JSON.stringify({ words: '同样两条', cases: [b, a] })); writeFileSync('other.json', JSON.stringify({ words: '另一条', cases: [autoid(2)] }));
  // Through the command line, as the workflow asks: a launch without the three names the whole mind map.
  const said = async (...words: string[]) => JSON.parse((await capturing(() => main(['position', '--state', 'pipeline.json', '--open', 'open-compile.json', ...words], async () => { throw new Error('no standard input'); }))).output).opened.other_cases;
  assert.deepEqual([await said('--scope', 'same.json'), await said('--scope', 'other.json'), await said(), await said('--scope', 'same.json', '--exclude', b), await said('--autoid', a)], [undefined, true, true, true, true]);
});

test('a compile cut into scopes is compared with what its first launch named and not with the slice its record holds, and its next delivery is numbered in the folder of its scope', async () => {
  const [a, b, third] = [autoid(0), autoid(1), autoid(2)];
  // the record of a scope holds its slice (a, b) of the three cases the first launch asked for
  world(null, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, scope: { words: '第 1 个编译范围', cases: [a, b] } });
  const asked = namedCases({});
  const against = async (named: { scope?: string; exclude?: string }, ask?: string) => (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run', asks: named, ...(ask === undefined ? {} : { asked: ask }) })).opened.other_cases;
  writeFileSync('slice.json', JSON.stringify({ words: '这一份', cases: [a, b] }));
  assert.deepEqual([await against({}), await against({ scope: 'slice.json' })], [true, undefined], 'without the first launch to go by, the slice is what the compile was opened for');
  assert.deepEqual([await against({}, asked), await against({ scope: 'slice.json' }, asked), await against({ exclude: third }, asked)], [undefined, true, true], 'with it, a launch that names the whole mind map is the same compile');
  const all = { state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run', asked, cases: [a, b, third] };
  writeFileSync('three.json', JSON.stringify({ words: '全部三条', cases: [third, a, b] }));
  assert.deepEqual([(await position({ ...all, asks: { scope: 'three.json' } })).opened.other_cases, (await position({ ...all, asks: { scope: 'slice.json' } })).opened.other_cases], [undefined, true], 'so is one that names every case of it');
  // deliveries are numbered among the deliveries of the folder of the scope the paths belong to
  mkdirSync('delivery-1'); mkdirSync(join('compile-scopes', '2', 'delivery-1'), { recursive: true }); mkdirSync(join('compile-scopes', '2', 'delivery-2'));
  mkdirSync('delivery-final');
  writeFileSync('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', width: 6, model: 'synthetic-model', recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json', cases: [c(0)] }));
  const next = async (dir?: string) => (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run', ...(dir === undefined ? {} : { dir }) })).state!.delivery.dir;
  assert.deepEqual([await next(), await next(''), await next(join('compile-scopes', '2')), await next(join('compile-scopes', '3'))], ['delivery-2', 'delivery-2', join('compile-scopes', '2', 'delivery-3'), join('compile-scopes', '3', 'delivery-1')]);
});

test('deliveredRoundDirectories keeps only the plan runs since renew, while roundDirectories keeps every plan run', () => {
  const state = {
    plan_dir: join('rework-3', 'plan-run'),
    plan_history: [
      { run: PLAN, dir: 'plan-run' },
      { run: 'run_01planplanplanplanplan02', dir: join('rework-2', 'plan-run') },
      { run: NEXT, dir: join('renew-1', 'plan-run') },
    ],
    renewed: 2,
  };
  assert.deepEqual(roundDirectories(state), ['.', 'rework-2', 'renew-1', 'rework-3']);
  assert.deepEqual(deliveredRoundDirectories(state), ['renew-1', 'rework-3']);
  assert.deepEqual(deliveredRoundDirectories({ plan_dir: state.plan_dir, plan_history: state.plan_history }), ['.', 'rework-2', 'renew-1', 'rework-3']);
});

test('the returns before are the last ones that were read, and the refusal of a merge run says nothing of the one that came after it', async () => {
  world({ cases: [c(0)] });
  const merged = (directory: string, run: string) => { mkdirSync(directory); writeFileSync(join(directory, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: run, workbook: 'src:x', xlsx: 'x', items: 1, opened_at: new Date().toISOString() })); };
  merged('merge-1', MERGE); mkdirSync('returns-1');
  writeFileSync(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', run: MERGE, jobs: [{ outcome: 'not_dispatched', ended: 'done', missing_facts: [], rows: [] }] }));
  const out = async () => batchesOut({ plan_dir: 'plan-run', plan_run: PLAN });
  assert.deepEqual([(await ask()).state!.returns.last, await out()], ['returns-1', []]);
  // A launch was cut off while it wrote the next ones: the list of the jobs is there, and nobody has read what came of them.
  mkdirSync('returns-2'); writeFileSync(join('returns-2', 'jobs.json'), '{}');
  const { returns: cut } = (await ask()).state!;
  assert.deepEqual([cut.last, cut.dir], ['returns-1', 'returns-3']);
  rmSync('returns-2', { recursive: true }); merged('merge-2', NEXT);
  assert.deepEqual([(await ask()).state!.merge.run, await out()], [NEXT, [1]], 'the new run may be on the devices');
});

test('a batch that is merged anew with all its cases has none that its workbook went out without', async () => {
  world({ cases: [c(0), c(1)] });
  const merged = (directory: string, run: string, more: Record<string, unknown> = {}) => { mkdirSync(directory); writeFileSync(join(directory, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: run, workbook: 'src:x', xlsx: 'x', items: 1, ...more })); };
  merged('merge-1', MERGE, { without: [autoid(1)] });
  assert.equal((await ask()).state!.counts.left_over, 1);
  merged('merge-2', NEXT);
  assert.equal((await ask()).state!.counts.left_over, undefined);
});

test('a multi-batch round advances past a batch that stays not_dispatched after relaunch resubmit, waits for it at its end, and blames single-case inconc rows with refusal or diagnostic evidence', async () => {
  const batches = [{ batch: 1, cases: [autoid(0)] }, { batch: 2, cases: [autoid(1)] }, { batch: 3, cases: [autoid(2)] }];
  world({ cases: [c(0), c(1), c(2)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, batches });
  const merged = (directory: string, run: string) => { mkdirSync(directory); writeFileSync(join(directory, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: run, workbook: 'src:x', xlsx: 'x', items: 1 })); };
  merged('merge-1', MERGE);
  returns('returns-1', [{ item: autoid(0), verdict: 'inconc', report_check: { resolved: false }, sessions: { 'diag-32.txt': 'j/cases/a/diag-32.txt' }, syntax_rejected: [] }]);
  merged('merge-1-b2', NEXT);
  mkdirSync('returns-1-b2');
  writeFileSync(join('returns-1-b2', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', ended: 'done', missing_facts: [{ fact: '合成：工程师身份未核实', next_action: '合成：保留未核实' }], rows: [] }] }));
  // Before relaunch resubmit, batch 2 stops as unsent (Decision 219)
  const beforeRelaunch = (await ask()).state!;
  assert.deepEqual([beforeRelaunch.merge.batch, beforeRelaunch.returns.unsent, beforeRelaunch.returns.dir], [2, true, 'returns-2-b2']);
  // After relaunch_resubmit records returns-2-b2 and returns-2-b2 still comes back not_dispatched, position advances to batch 3
  writeFileSync('compile-checkpoint.json', JSON.stringify({ schema: 'compile-checkpoint@1', idempotency: {}, refusals: 0, batch_refusals: {}, verified: 0, counted_refusals: [], stopped_unsent: { [NEXT]: 'returns-2-b2' }, relaunch_resubmits: { [NEXT]: 'returns-2-b2' } }));
  mkdirSync('returns-2-b2');
  writeFileSync(join('returns-2-b2', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', ended: 'done', missing_facts: [{ fact: '合成：工程师身份未核实', next_action: '合成：保留未核实' }], rows: [] }] }));
  const advanced = (await ask()).state!;
  assert.deepEqual([advanced.merge.batch, advanced.returns.unsent, advanced.returns.done, advanced.returns.batches], [3, undefined, null, { all: 3, back: 1 }]);
  // Once batch 3 is back the round waits for batch 2 alone, which was not sent: nothing of it is taken for a return, and its case stays.
  returns('returns-1-b3', [{ item: autoid(2), verdict: 'pass' }]);
  const waits = (await ask()).state!;
  assert.deepEqual([waits.merge.batch, waits.returns.unsent, waits.returns.dir, waits.returns.done, waits.returns.batches], [2, true, 'returns-3-b2', null, { all: 3, back: 2 }]);
  // It is sent at last: batch 1 (inconc + diag-32.txt) is failed=true, the others passed.
  returns('returns-3-b2', [{ item: autoid(1), verdict: 'pass' }]);
  const finished = (await ask()).state!;
  assert.deepEqual([finished.returns.done, finished.returns.batches, finished.returns.passed, finished.returns.all_passed], ['returns-1', { all: 3, back: 3 }, 2, false]);
  assert.deepEqual(finished.returns.rows.map((r) => [r.autoid, r.verdict, r.failed, r.output]), [
    [autoid(0), 'inconc', true, true],
  ]);
});

// A stop of a real compile said that all 173 cases were recomposed. Three of them had stopped before anybody could recompose them, and once they were put aside the same compile said 170.
test('a case that stopped before it had a record does not count as recomposed, and one that stopped at its writer does', async () => {
  const none = { stage: 'stopped', attempts: { recompose: 0, write: 0 } }, state = { plan_run: PLAN, plan_dir: 'plan-run', cases: [c(0, { ...none, stop_kind: 'expectation_missing' }), c(1, { ...none, stop_kind: 'record_task_not_made' }), c(2, { stage: 'stopped', stop_kind: 'plan_refused' }), c(3, { ...none, stop_kind: 'task_not_made', record_accepted: true })] } as unknown as Parameters<typeof howFar>[0];
  world(null);
  assert.equal((await howFar(state, async () => true)).recomposed, 2);
});

test('what is left on the devices is asked about where a fact of the run that was not sent is marked as that, or has the words of a Hub of before the mark', async () => {
  const facts: Array<[{ fact: string; next_action: string; residue?: true }, number]> = [[{ fact: 'synthetic fact', next_action: 'synthetic step', residue: true }, 1], [{ fact: '合成：设备上仍留有残留', next_action: '合成' }, 1], [{ fact: '合成：环境被占用', next_action: '合成' }, 0]];
  for (const [fact, checks] of facts) {
    world({ cases: [c(0)] }, { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, booking: 'run_01bookingbookingbooking0' });
    mkdirSync(join('plan-run', 'sources'), { recursive: true });
    writeFileSync(join('plan-run', 'sources', 'profile.json'), JSON.stringify({ seats: [{ object: 'unit', device: 'unit-a' }] }));
    writeFileSync(join('plan-run', 'sources', 'contract.json'), JSON.stringify({ cleanup: { objects: ['unit'], rules: [{ probe: { read_only: true, command: 'show synthetic' } }] } }));
    mkdirSync('returns-1'); writeFileSync(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', missing_facts: [fact], rows: [] }] }));
    assert.equal((await ask()).state!.residue_checks?.checks.length ?? 0, checks, fact.fact);
  }
});

// In a real folder 138 cases had passed, the run of all cases together was given up, and people read "已经通过 24 条" while each workbook ran once more on its own.
test('a plan that has passed and only runs once more before the delivery counts as passed, until what comes back says otherwise', async () => {
  const state = { plan_run: PLAN, plan_dir: 'plan-run', cases: [c(0, { device_passed: true }), c(1, { device_passed: true }), c(2, { device_passed: true, failed_in: 'returns-1' }), c(3)], whole: { n: 1, from: 0, apart: {}, missed: [], written: [], result: 'none' } } as unknown as Parameters<typeof howFar>[0], far = async () => (await howFar(state, async () => true)).passed;
  world(null);
  assert.equal(await far(), 2);
  // One batch that has passed and runs once more, as after an update: nothing said that it still has to.
  const alone = { ...state, whole: undefined, cases: [c(0, { device_passed: true }), c(1, { device_passed: true })] } as unknown as Parameters<typeof howFar>[0], once = async () => { const { passed, together } = await howFar(alone, async () => true); return [passed, together]; };
  assert.deepEqual(await once(), [2, true]);
  returns('returns-1', [{ item: autoid(0), verdict: 'pass' }, { item: autoid(1), verdict: 'pass' }]);
  assert.deepEqual(await once(), [2, undefined]);
  returns('returns-1', [{ item: autoid(1), verdict: 'fail' }]);
  assert.equal(await far(), 1);
});
